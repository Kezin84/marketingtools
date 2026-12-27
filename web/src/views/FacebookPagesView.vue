<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Copy, ExternalLink, Facebook, Loader2, RefreshCw, Unplug } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useToastStore } from '@/stores/toast';
import { getWorkerBaseUrl } from '@/config/firebase';
import {
  FACEBOOK_CALLS_VERSION,
  facebookApi,
  facebookPagePicture,
  type FacebookStatus,
} from '@/utils/facebookApi';
import { formatDateTimeVN } from '@/utils/time';

// App ID là thông tin công khai (nằm ngay trong link đăng nhập), chỉ App Secret mới phải giữ kín
const DEFAULT_APP_ID = '984331697890218';

const route = useRoute();
const router = useRouter();
const fb = useFacebookStore();
const toast = useToastStore();
const confirm = useConfirmStore();

const busy = ref('');
const appId = ref(DEFAULT_APP_ID);
const appSecret = ref('');
const configId = ref('');
const manualToken = ref('');
const showSetup = ref(false);
const picked = ref<Set<string>>(new Set());
/** Trang vừa thấy lần đầu: tick sẵn nhưng chưa lưu */
const fresh = ref<Set<string>>(new Set());

const redirectUri = `${window.location.origin}/facebook/pages`;
const secretUrl = computed(
  () => `https://developers.facebook.com/apps/${encodeURIComponent(appId.value.trim())}/settings/basic/`
);
const configured = computed(() => Boolean(fb.status?.appId && fb.status.hasSecret));
const savedIds = computed(() => fb.enabledPages.map((p) => p.id).sort().join(','));
const dirty = computed(() => [...picked.value].sort().join(',') !== savedIds.value);

watch(
  () => fb.status,
  (s) => {
    if (!s) return;
    appId.value = s.appId || DEFAULT_APP_ID;
    configId.value = s.configId;
    picked.value = new Set(s.pages.filter((p) => p.enabled || fresh.value.has(p.id)).map((p) => p.id));
  },
  { immediate: true }
);

const freshCount = computed(
  () => fb.status?.pages.filter((p) => !p.enabled && picked.value.has(p.id) && fresh.value.has(p.id)).length || 0
);

/** Trang người dùng đã tự tắt trước đó thì để yên, chỉ tick Trang chưa từng có trong danh sách */
function applyPages(next: FacebookStatus, before: FacebookStatus | null): void {
  if (before) {
    const known = new Set(before.pages.map((p) => p.id));
    for (const p of next.pages) if (!known.has(p.id) && !p.enabled) fresh.value.add(p.id);
  }
  fb.applyStatus(next);
}

async function run(name: string, fn: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = name;
  try {
    await fn();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}

const saveConfig = () =>
  run('config', async () => {
    fb.applyStatus(
      await facebookApi.saveConfig({
        appId: appId.value.trim(),
        appSecret: appSecret.value.trim(),
        configId: configId.value.trim(),
      })
    );
    appSecret.value = '';
    showSetup.value = false;
    toast.success('Đã lưu thông tin app');
    if (!fb.status?.connected) await fb.openLogin();
  });

const login = () => run('login', () => fb.openLogin());
const grant = () => run('grant', () => fb.openLogin(true));
const permissions = computed(() => [
  { label: 'Đăng bài', ok: Boolean(fb.status?.canPost) },
  { label: 'Bình luận', ok: Boolean(fb.status?.canComment) },
]);

function afterConnect(): void {
  const added = fb.status?.pages.filter((p) => fresh.value.has(p.id)).length || 0;
  const next = added
    ? ` Có ${added} Trang mới đã tick sẵn, bấm Lưu lựa chọn để dùng.`
    : fb.enabledPages.length > 0
      ? ''
      : ' Chọn Trang muốn dùng bên dưới.';
  toast.success(`Đã kết nối nick ${fb.status?.userName}.${next}`);
  void fb.refreshList();
}

const connectToken = () =>
  run('token', async () => {
    const token = manualToken.value.trim();
    manualToken.value = '';
    applyPages(await facebookApi.connectToken(token), fb.status);
    afterConnect();
  });

const refreshPages = () =>
  run('refresh', async () => {
    applyPages(await facebookApi.refreshPages(), fb.status);
    toast.success('Đã cập nhật danh sách Trang');
  });

function toggle(id: string): void {
  const next = new Set(picked.value);
  if (!next.delete(id)) next.add(id);
  else fresh.value.delete(id);
  picked.value = next;
}

const savePages = () =>
  run('pages', async () => {
    const next = await facebookApi.setPages([...picked.value]);
    fresh.value.clear();
    fb.applyStatus(next);
    toast.success(`Đang dùng ${fb.enabledPages.length} Trang`);
    void fb.refreshList();
  });

const canCall = computed(() => (fb.status?.version || 0) >= FACEBOOK_CALLS_VERSION);
async function toggleCalls(page: FacebookStatus['pages'][number]): Promise<void> {
  const on = !page.calls;
  if (on) {
    const ok = await confirm.ask({
      title: `Bật gọi điện cho ${page.name}?`,
      message:
        'Khách gọi cho Trang thì đổ chuông ở SUPER SONAI, không đổ chuông ở Meta Business Suite nữa.',
      detail: 'Phải mở SUPER SONAI thì mới nghe được. Tắt ở đây là chuông trở về Meta như cũ.',
      confirmText: 'Bật gọi điện',
      variant: 'primary',
    });
    if (!ok) return;
  }
  await run(`calls-${page.id}`, async () => {
    fb.applyStatus(await facebookApi.setPageCalls(page.id, on, getWorkerBaseUrl()));
    toast.success(on ? `Đã bật gọi điện cho ${page.name}` : `Đã tắt gọi điện cho ${page.name}`);
  });
}

async function disconnect(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Ngắt kết nối Facebook?',
    message: `SUPER SONAI sẽ ngừng đọc và trả lời tin nhắn của tất cả Trang thuộc nick ${fb.status?.userName}.`,
    detail: 'App cũng bị gỡ khỏi nick Facebook này. Muốn dùng lại thì đăng nhập lại.',
    confirmText: 'Ngắt kết nối',
    variant: 'danger',
  });
  if (!ok) return;
  await run('disconnect', async () => {
    const res = await facebookApi.disconnect();
    fb.applyStatus(res.status);
    if (res.revoked) toast.success('Đã ngắt kết nối Facebook');
    else {
      toast.error(
        'Đã xóa kết nối khỏi SUPER SONAI, nhưng chưa gỡ được app trên Facebook. Hãy tự gỡ trong Cài đặt Facebook > Tiện ích tích hợp cho doanh nghiệp.'
      );
    }
  });
}

async function copyRedirect(): Promise<void> {
  try {
    await navigator.clipboard.writeText(redirectUri);
    toast.success('Đã sao chép');
  } catch {
    toast.error('Không sao chép được, hãy bôi đen rồi chép tay');
  }
}

onMounted(async () => {
  const { code, state, error, error_description: detail } = route.query;
  if (!code && !error) return;
  // Xóa mã đăng nhập khỏi thanh địa chỉ trước khi làm gì khác
  await router.replace({ path: '/facebook/pages' });
  if (error) {
    toast.error(`Facebook chưa cho đăng nhập: ${String(detail || error)}`);
    return;
  }
  await run('login', async () => {
    // Vừa từ Facebook quay về nên web chưa có danh sách cũ, phải hỏi trước khi worker thay bằng danh sách mới
    const before = await facebookApi.status().catch(() => fb.status);
    applyPages(await facebookApi.completeLogin(String(code), String(state || '')), before);
    afterConnect();
  });
});

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:p-5';
const input =
  'mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm';
const primary =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50';
const secondary =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 px-3.5 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-4xl space-y-4">
      <header class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 class="text-lg font-bold text-white">Trang &amp; kết nối Facebook</h1>
          <p class="mt-1 text-slate-400">
            Đăng nhập một nick Facebook, SUPER SONAI sẽ lấy các Trang mà nick đó quản lý.
          </p>
        </div>
        <RouterLink to="/facebook/personal" :class="secondary">
          Đăng nhập nick cá nhân (Cookie / Token)
        </RouterLink>
      </header>

      <div v-if="!fb.status" :class="card">
        <p class="font-semibold text-white">
          {{
            fb.loadState === 'outdated'
              ? 'Worker trên điện thoại chưa có phần Facebook'
              : fb.loadState === 'error'
                ? 'Chưa tải được'
                : 'Đang tải...'
          }}
        </p>
        <p v-if="fb.loadState === 'outdated'" class="mt-1 text-slate-400">
          Cập nhật worker lên bản mới rồi bấm Thử lại.
        </p>
        <p v-else-if="fb.loadError" class="mt-1 text-slate-400">{{ fb.loadError }}</p>
        <button
          v-if="fb.loadState === 'outdated' || fb.loadState === 'error'"
          type="button"
          :class="[secondary, 'mt-3']"
          @click="fb.loadStatus()"
        >
          Thử lại
        </button>
      </div>

      <template v-else>
        <!-- Kết nối -->
        <section :class="card">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="min-w-0">
              <h2 class="font-bold text-white">
                {{
                  fb.status.connected ? `Nick ${fb.status.userName}` : 'Chưa đăng nhập Facebook'
                }}
              </h2>
              <p v-if="fb.status.needsReconnect" class="mt-1 text-amber-300">
                Facebook đã hủy phiên này. Hãy đăng nhập lại.
              </p>
              <p v-else-if="fb.status.connected && fb.status.expiresAt" class="mt-1 text-slate-400">
                Phiên của nick hết hạn {{ formatDateTimeVN(fb.status.expiresAt) }}
              </p>
              <p v-else-if="!configured" class="mt-1 text-slate-400">
                Lần đầu cần dán App Secret bên dưới. Từ lần sau chỉ bấm đăng nhập.
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                v-if="configured"
                type="button"
                :disabled="Boolean(busy)"
                :class="fb.status.connected && !fb.status.needsReconnect ? secondary : primary"
                @click="login"
              >
                <Loader2 v-if="busy === 'login'" class="h-4 w-4 animate-spin" />
                <Facebook v-else class="h-4 w-4" />
                {{ fb.status.connected ? 'Đăng nhập lại' : 'Đăng nhập bằng Facebook' }}
              </button>
              <button
                v-if="fb.status.connected"
                type="button"
                :disabled="Boolean(busy)"
                :class="[secondary, 'text-rose-300']"
                @click="disconnect"
              >
                <Unplug class="h-4 w-4" />
                Ngắt kết nối
              </button>
            </div>
          </div>
        </section>

        <!-- Danh sách Trang -->
        <section v-if="fb.status.connected" :class="card">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="font-bold text-white">Trang dùng trong SUPER SONAI</h2>
              <p class="mt-1 text-slate-400">
                Chỉ Trang được bật mới hiện tin nhắn. Đang bật {{ fb.enabledPages.length }}/{{
                  fb.status.pages.length
                }}.
              </p>
            </div>
            <button type="button" :disabled="Boolean(busy)" :class="secondary" @click="refreshPages">
              <RefreshCw class="h-4 w-4" :class="busy === 'refresh' ? 'animate-spin' : ''" />
              Cập nhật danh sách
            </button>
          </div>
          <div class="mt-3 grid gap-2 lg:grid-cols-2">
            <label
              v-for="p in fb.status.pages"
              :key="p.id"
              class="flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition"
              :class="
                picked.has(p.id)
                  ? 'border-blue-500/50 bg-blue-500/10'
                  : 'border-slate-800 hover:bg-slate-800/50'
              "
            >
              <input
                type="checkbox"
                class="h-4.5 w-4.5 shrink-0 accent-blue-600"
                :checked="picked.has(p.id)"
                @change="toggle(p.id)"
              />
              <FacebookAvatar :src="facebookPagePicture(p.id)" :name="p.name" size="sm" />
              <span class="min-w-0 flex-1 break-words font-medium text-slate-100">{{ p.name }}</span>
              <span
                v-if="fresh.has(p.id)"
                class="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300"
              >
                Mới
              </span>
            </label>
          </div>
          <p v-if="freshCount" class="mt-3 text-emerald-300">
            Đã tick sẵn {{ freshCount }} Trang mới. Bỏ tick Trang không dùng rồi bấm Lưu lựa chọn.
          </p>
          <p v-if="fb.status.pages.length === 0" class="mt-3 text-slate-400">
            Nick này chưa cho app quyền với Trang nào. Đăng nhập lại và tick Trang cần dùng.
          </p>
          <button
            v-else
            type="button"
            :disabled="!dirty || Boolean(busy)"
            :class="[primary, 'mt-4']"
            @click="savePages"
          >
            <Loader2 v-if="busy === 'pages'" class="h-4 w-4 animate-spin" />
            Lưu lựa chọn
          </button>
        </section>

        <!-- Gọi điện -->
        <section v-if="fb.status.connected && canCall && fb.enabledPages.length" :class="card">
          <h2 class="font-bold text-white">Gọi điện với khách</h2>
          <p class="mt-1 text-slate-400">
            Nghe khách gọi Trang và gọi lại khách ngay trong khung chat. Muốn gọi khách trước thì khách
            phải bấm đồng ý một lần, dùng được 7 ngày.
          </p>
          <ul class="mt-3 grid gap-2 lg:grid-cols-2">
            <li
              v-for="p in fb.enabledPages"
              :key="p.id"
              class="flex items-center gap-3 rounded-xl border border-slate-800 p-3"
            >
              <FacebookAvatar :src="facebookPagePicture(p.id)" :name="p.name" size="sm" />
              <span class="min-w-0 flex-1 break-words font-medium text-slate-100">{{ p.name }}</span>
              <Loader2 v-if="busy === `calls-${p.id}`" class="h-4 w-4 animate-spin text-slate-400" />
              <button
                type="button"
                role="switch"
                :aria-checked="Boolean(p.calls)"
                :aria-label="`Gọi điện cho ${p.name}`"
                :disabled="Boolean(busy)"
                class="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition disabled:opacity-60"
                :class="p.calls ? 'bg-emerald-600' : 'bg-slate-700'"
                @click="toggleCalls(p)"
              >
                <span
                  class="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform"
                  :class="p.calls ? 'translate-x-5' : ''"
                />
              </button>
            </li>
          </ul>
        </section>

        <!-- Quyền đăng bài, bình luận -->
        <section v-if="fb.status.connected && !fb.postsOutdated" :class="card">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="min-w-0">
              <h2 class="font-bold text-white">Quyền đăng bài và bình luận</h2>
              <p class="mt-1 flex flex-wrap gap-x-4 text-slate-400">
                <span
                  v-for="p in permissions"
                  :key="p.label"
                  :class="p.ok ? 'text-emerald-300' : 'text-amber-300'"
                  >{{ p.label }}: {{ p.ok ? 'đã có' : 'chưa có' }}</span
                >
              </p>
            </div>
            <button
              v-if="permissions.some((p) => !p.ok)"
              type="button"
              :disabled="Boolean(busy)"
              :class="primary"
              @click="grant"
            >
              <Loader2 v-if="busy === 'grant'" class="h-4 w-4 animate-spin" />
              <Facebook v-else class="h-4 w-4" />
              Cấp quyền trên Facebook
            </button>
          </div>
        </section>

        <section v-if="fb.avatarIssue" :class="card">
          <h2 class="font-bold text-white">Chưa lấy được ảnh đại diện khách</h2>
          <p class="mt-1 text-slate-400">
            Facebook chỉ cho xem ảnh khách khi app có "Business Asset User Profile Access". Tin nhắn
            vẫn đọc và trả lời bình thường.
          </p>
          <p class="mt-1 text-xs break-words text-slate-500">{{ fb.avatarIssue }}</p>
          <div class="mt-3 flex flex-wrap gap-2">
            <a
              :href="`https://developers.facebook.com/apps/${encodeURIComponent(fb.status.appId)}/use_cases/`"
              target="_blank"
              rel="noopener noreferrer"
              :class="secondary"
            >
              Mở trang quyền của app
              <ExternalLink class="h-4 w-4" />
            </a>
            <button type="button" :class="secondary" @click="fb.retryAvatars()">Thử lấy lại</button>
          </div>
        </section>

        <!-- Thông tin app -->
        <section :class="card">
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <h2 class="font-bold text-white">Thông tin app Facebook</h2>
              <p v-if="configured" class="mt-1 truncate text-slate-400">
                App ID {{ fb.status.appId }}
              </p>
            </div>
            <button
              v-if="configured"
              type="button"
              :class="secondary"
              :aria-expanded="showSetup"
              @click="showSetup = !showSetup"
            >
              {{ showSetup ? 'Đóng' : 'Sửa' }}
            </button>
          </div>

          <form
            v-if="!configured || showSetup"
            class="mt-4 space-y-4"
            autocomplete="off"
            @submit.prevent="saveConfig"
          >
            <div>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label for="fb-secret" class="font-medium">App Secret</label>
                <a
                  :href="secretUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1.5 font-semibold text-blue-300 hover:text-blue-200"
                >
                  Mở trang lấy App Secret
                  <ExternalLink class="h-4 w-4" />
                </a>
              </div>
              <input
                id="fb-secret"
                v-model="appSecret"
                type="password"
                autocomplete="new-password"
                :required="!fb.status.hasSecret"
                :placeholder="
                  fb.status.hasSecret ? 'Đã lưu, để trống nếu không đổi' : 'Dán App Secret vào đây'
                "
                :class="input"
              />
              <p class="mt-1.5 text-xs text-slate-400">
                Ở trang vừa mở, bấm Hiển thị cạnh "App Secret" rồi chép. Mã được mã hóa và chỉ lưu
                trên điện thoại chạy worker.
              </p>
            </div>

            <details>
              <summary class="cursor-pointer text-slate-300">Cài đặt nâng cao</summary>
              <div class="mt-3 space-y-4">
                <label class="block font-medium">
                  App ID
                  <input v-model="appId" inputmode="numeric" :class="input" />
                </label>
                <label class="block font-medium">
                  Mã cấu hình (Configuration ID)
                  <input v-model="configId" inputmode="numeric" :class="input" />
                  <span class="mt-1 block text-xs font-normal text-slate-400">
                    Chỉ cần khi app dùng "Đăng nhập bằng Facebook cho doanh nghiệp". Không có thì để
                    trống.
                  </span>
                </label>
                <div>
                  <p class="font-medium">Địa chỉ quay lại sau khi đăng nhập</p>
                  <div class="mt-1.5 flex items-center gap-2">
                    <code
                      class="min-w-0 flex-1 rounded-xl bg-slate-950 px-3 py-2.5 text-[13px] break-all text-blue-200"
                      >{{ redirectUri }}</code
                    >
                    <button
                      type="button"
                      :class="secondary"
                      aria-label="Sao chép"
                      @click="copyRedirect"
                    >
                      <Copy class="h-4 w-4" />
                    </button>
                  </div>
                  <p class="mt-1 text-xs text-slate-400">
                    Nếu Facebook báo URL bị chặn, thêm địa chỉ này vào ô "URI chuyển hướng OAuth hợp
                    lệ" của app.
                  </p>
                </div>
              </div>
            </details>

            <button type="submit" :disabled="Boolean(busy)" :class="primary">
              <Loader2 v-if="busy === 'config'" class="h-4 w-4 animate-spin" />
              {{ fb.status.connected ? 'Lưu thông tin app' : 'Lưu và đăng nhập Facebook' }}
            </button>
          </form>

          <details v-if="configured" class="mt-4 border-t border-slate-800 pt-3">
            <summary class="cursor-pointer text-slate-300">
              Nút đăng nhập chưa chạy? Kết nối bằng mã truy cập
            </summary>
            <form class="mt-3 space-y-3" autocomplete="off" @submit.prevent="connectToken">
              <label class="block font-medium">
                Mã của nick (User Token) lấy từ Graph API Explorer
                <input
                  v-model="manualToken"
                  type="password"
                  autocomplete="new-password"
                  required
                  :class="input"
                />
              </label>
              <button type="submit" :disabled="Boolean(busy)" :class="primary">
                <Loader2 v-if="busy === 'token'" class="h-4 w-4 animate-spin" />
                Kết nối
              </button>
            </form>
          </details>
        </section>
      </template>
    </div>
  </div>
</template>
