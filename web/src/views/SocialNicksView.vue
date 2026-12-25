<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  Loader2,
  RotateCcw,
  Trash2,
  UserPlus,
  UserRound,
  X,
} from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import ProxyFields from '@/components/common/ProxyFields.vue';
import SocialLinkLogin from '@/components/social/SocialLinkLogin.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useSocialStore } from '@/stores/social';
import { useToastStore } from '@/stores/toast';
import { useChatPlatform } from '@/utils/chatPlatform';
import type { MessengerPhase } from '@/utils/messengerApi';
import { socialHandle, SOCIALS, type SocialAccount, type SocialId } from '@/utils/socialApi';
import { proxyFormFrom, proxyInput, proxyProblem, proxyUntouched } from '@/utils/proxyForm';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

const props = defineProps<{ platform: SocialId }>();

const info = SOCIALS[props.platform];
const store = useSocialStore(props.platform);
const platform = useChatPlatform(props.platform);
const confirmModal = useConfirmStore();
const toast = useToastStore();

const cookie = ref('');
const note = ref('');
const proxy = ref(proxyFormFrom());
const proxyError = computed(() => (target.value ? '' : proxyProblem(proxy.value)));
/** Khác null = đang đăng nhập lại nick này thay vì thêm nick */
const target = ref<SocialAccount | null>(null);
const submitting = ref(false);
const loginError = ref('');
const loginCard = ref<HTMLElement | null>(null);

/** Nick đang sửa ghi chú và proxy */
const editing = ref<SocialAccount | null>(null);
const editNote = ref('');
const editProxy = ref(proxyFormFrom());
const saving = ref(false);

const unavailable = computed(() => ['outdated', 'error'].includes(store.accountsState));
const phaseOf = (id: string): MessengerPhase => store.states[id]?.phase || 'starting';
const runningCount = computed(
  () => store.accounts.filter((a) => phaseOf(a.id) === 'connected').length
);

onMounted(() => {
  void store.loadAccounts();
});

async function submit(): Promise<void> {
  if (submitting.value || !cookie.value.trim() || proxyError.value) return;
  submitting.value = true;
  loginError.value = '';
  try {
    const acc = await store.login({
      id: target.value?.id || '',
      cookie: cookie.value,
      ...(target.value ? {} : { note: note.value, proxy: proxyInput(proxy.value) }),
    });
    toast.success(`Đã đăng nhập xong${acc.username ? ` ${acc.name}` : ''}, tin nhắn đang tải về`);
    cookie.value = '';
    note.value = '';
    proxy.value = proxyFormFrom();
    target.value = null;
  } catch (err) {
    loginError.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

function linked(acc: SocialAccount): void {
  toast.success(`Đã đăng nhập xong ${acc.name}, tin nhắn đang tải về`);
  target.value = null;
}

async function startUpdate(acc: SocialAccount | null): Promise<void> {
  target.value = acc;
  cookie.value = '';
  loginError.value = '';
  if (!acc) return;
  await nextTick();
  loginCard.value?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function startEdit(acc: SocialAccount): void {
  editing.value = acc;
  editNote.value = acc.note;
  editProxy.value = proxyFormFrom(acc.proxySummary);
}

async function saveEdit(): Promise<void> {
  const acc = editing.value;
  if (!acc || saving.value || proxyProblem(editProxy.value)) return;
  saving.value = true;
  try {
    await store.update(acc.id, {
      note: editNote.value,
      // Đổi proxy là worker nối lại nick, nên không sửa thì không gửi
      ...(proxyUntouched(editProxy.value) ? {} : { proxy: proxyInput(editProxy.value) }),
    });
    editing.value = null;
    toast.success(`Đã lưu cấu hình ${acc.name}`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

async function reconnect(acc: SocialAccount): Promise<void> {
  try {
    await store.reconnect(acc.id);
    toast.success(`Đang nối lại ${acc.name}`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function remove(acc: SocialAccount): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xóa nick ${acc.name}?`,
    message: 'Phiên đăng nhập và tin nhắn đã lưu của nick này sẽ bị xóa khỏi SUPER SONAI.',
    detail: info.linked
      ? `Điện thoại sẽ tự gỡ SUPER SONAI khỏi Thiết bị đã liên kết. Tin nhắn trên ${info.name} vẫn còn.`
      : `Nick và tin nhắn trên ${info.name} không bị ảnh hưởng.`,
    confirmText: 'Xóa nick',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await store.removeAccount(acc.id);
    if (target.value?.id === acc.id) void startUpdate(null);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

const STATUS: Record<MessengerPhase, { label: string; cls: string }> = {
  connected: { label: 'Đang chạy', cls: 'bg-emerald-500/15 text-emerald-300' },
  starting: { label: 'Đang nối', cls: 'bg-sky-500/15 text-sky-300' },
  connecting: { label: 'Đang nối', cls: 'bg-sky-500/15 text-sky-300' },
  logged_out: { label: 'Hết hạn', cls: 'bg-rose-500/15 text-rose-300' },
  error: { label: 'Đang lỗi', cls: 'bg-amber-500/15 text-amber-300' },
};

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:p-5';
const inputCls =
  'mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const primaryBtn =
  'inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-default disabled:opacity-50';
const secondaryBtn =
  'inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-default disabled:opacity-50';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-5xl space-y-5">
      <header>
        <h1 class="text-lg font-bold text-white">Nick {{ info.name }}</h1>
        <p class="mt-1 text-slate-400">
          {{ info.linked ? 'Quét mã QR giống WhatsApp Web' : 'Đăng nhập bằng cookie' }}. Xong là tin
          nhắn của nick tự chạy về trang Tin nhắn.
        </p>
      </header>

      <div v-if="unavailable" :class="card">
        <p class="font-semibold text-white">
          {{
            store.accountsState === 'outdated'
              ? `Worker trên điện thoại chưa có phần ${info.name}`
              : 'Chưa kết nối được worker'
          }}
        </p>
        <p class="mt-1 text-slate-400">
          {{
            store.accountsState === 'outdated'
              ? 'Cài bản worker mới rồi bấm Thử lại.'
              : store.accountsError
          }}
        </p>
        <button type="button" :class="[secondaryBtn, 'mt-3']" @click="store.loadAccounts()">
          Thử lại
        </button>
      </div>

      <template v-else>
        <div v-if="info.linked" ref="loginCard">
          <SocialLinkLogin
            :key="target?.id || 'new'"
            :platform="props.platform"
            :target="target"
            @done="linked"
            @cancel="startUpdate(null)"
          />
        </div>
        <section
          v-else
          ref="loginCard"
          :class="card"
          class="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_320px]"
        >
          <form @submit.prevent="submit">
            <h2 class="font-bold text-white">
              {{ target ? `Đăng nhập lại ${target.name}` : 'Thêm nick' }}
            </h2>
            <label class="mt-3 block font-medium" for="social-cookie">Cookie {{ info.name }}</label>
            <textarea
              id="social-cookie"
              v-model="cookie"
              rows="6"
              spellcheck="false"
              autocomplete="off"
              autocapitalize="off"
              placeholder="Dán đoạn vừa copy vào đây"
              :class="[inputCls, 'resize-y font-mono break-all']"
            />
            <template v-if="!target">
              <label class="mt-3 block font-medium" for="social-note"
                >Ghi chú (không bắt buộc)</label
              >
              <input
                id="social-note"
                v-model="note"
                type="text"
                maxlength="120"
                placeholder="Ví dụ: nick bán hàng"
                :class="inputCls"
              />
              <ProxyFields v-model="proxy" :disabled="submitting" class="mt-4" />
            </template>

            <p
              v-if="loginError"
              role="alert"
              class="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200"
            >
              {{ loginError }}
            </p>
            <div class="mt-4 flex flex-wrap gap-2">
              <button
                type="submit"
                :disabled="submitting || !cookie.trim() || Boolean(proxyError)"
                :class="primaryBtn"
              >
                <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
                <UserPlus v-else class="h-4 w-4" />
                {{ submitting ? 'Đang đăng nhập...' : 'Đăng nhập' }}
              </button>
              <button
                v-if="target"
                type="button"
                :disabled="submitting"
                :class="secondaryBtn"
                @click="startUpdate(null)"
              >
                Thôi, không đăng nhập lại
              </button>
            </div>
          </form>

          <aside class="rounded-xl bg-slate-950/70 p-4 text-slate-300">
            <h3 class="font-semibold text-white">Cách lấy cookie trên máy tính</h3>
            <ol class="mt-2 list-decimal space-y-1.5 pl-4.5 marker:text-slate-500">
              <li>
                Mở
                <a
                  :href="`https://www.${info.site}`"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-blue-300 underline"
                  >{{ info.site }}</a
                >
                bằng Chrome và đăng nhập nick.
              </li>
              <li>Cài tiện ích <b class="text-white">Cookie-Editor</b> cho Chrome.</li>
              <li>
                Đứng ở trang {{ info.site }}, bấm biểu tượng Cookie-Editor, chọn
                <b class="text-white">Export</b> rồi <b class="text-white">JSON</b>.
              </li>
              <li>Dán vào ô Cookie {{ info.name }}.</li>
            </ol>
            <p class="mt-3 text-slate-400">
              Lấy xong thì đóng trang, đừng bấm đăng xuất. Đăng xuất là cookie hỏng.
            </p>
            <p class="mt-2 text-amber-200/90">
              {{ info.name }} không hỗ trợ chính thức cách đăng nhập này và có thể khóa nick. Nên
              thử bằng nick phụ trước.
            </p>
          </aside>
        </section>

        <section class="space-y-3">
          <h2 class="text-base font-bold text-white">
            Nick đã thêm
            <span v-if="store.accounts.length" class="font-normal text-slate-400">
              {{ runningCount }}/{{ store.accounts.length }} đang chạy
            </span>
          </h2>

          <div
            v-if="store.accountsState !== 'ready' && !store.accounts.length"
            :class="card"
            class="flex items-center justify-center gap-2 text-slate-400"
          >
            <Loader2 class="h-4 w-4 animate-spin" /> Đang tải...
          </div>
          <div v-else-if="!store.accounts.length" :class="card" class="py-8 text-center">
            <UserRound class="mx-auto h-8 w-8 text-slate-600" />
            <p class="mt-2 text-slate-400">Chưa có nick {{ info.name }} nào.</p>
          </div>

          <ul v-else class="grid grid-cols-1 gap-3 md:grid-cols-2">
            <li
              v-for="acc in store.accounts"
              :key="acc.id"
              class="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/80 p-4"
            >
              <div class="flex items-center gap-3">
                <AccountPicture :src="platform.nickAvatar(acc.id)" :name="acc.name" />
                <div class="min-w-0 flex-1">
                  <p class="truncate font-bold text-white" :title="acc.name">{{ acc.name }}</p>
                  <p class="truncate text-xs text-slate-400">
                    {{ socialHandle(props.platform, acc.username) || `UID ${acc.uid}` }}
                  </p>
                </div>
                <span
                  class="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                  :class="STATUS[phaseOf(acc.id)].cls"
                >
                  <CheckCircle2 v-if="phaseOf(acc.id) === 'connected'" class="h-3 w-3" />
                  <Loader2
                    v-else-if="['starting', 'connecting'].includes(phaseOf(acc.id))"
                    class="h-3 w-3 animate-spin"
                  />
                  <AlertTriangle v-else class="h-3 w-3" />
                  {{ STATUS[phaseOf(acc.id)].label }}
                </span>
              </div>

              <p
                v-if="acc.note"
                class="mt-2.5 rounded-xl bg-blue-500/10 px-3 py-1.5 text-xs font-medium break-words text-blue-200 ring-1 ring-blue-500/20"
              >
                {{ acc.note }}
              </p>

              <div class="mt-3 space-y-2 rounded-xl bg-slate-950/70 p-3 text-xs">
                <div class="flex items-center justify-between gap-2">
                  <span class="flex shrink-0 items-center gap-1.5 text-slate-400">
                    <Globe class="h-3.5 w-3.5 text-emerald-400" />
                    Proxy
                  </span>
                  <span
                    class="truncate font-mono text-[11px]"
                    :class="acc.proxySummary ? 'text-emerald-300' : 'text-slate-500'"
                    :title="acc.proxySummary || 'Đang dùng IP trực tiếp của máy chạy Worker'"
                  >
                    {{ acc.proxySummary || 'IP trực tiếp (Worker)' }}
                  </span>
                </div>
                <div
                  class="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2 text-[11px] text-slate-500"
                >
                  <span>Đăng nhập:</span>
                  <span :title="formatDateTimeVN(acc.cookieUpdatedAt)">
                    {{ formatRelativeTime(acc.cookieUpdatedAt) }}
                  </span>
                </div>
              </div>
              <p
                v-if="store.states[acc.id]?.error"
                class="mt-2 rounded-xl px-3 py-2 text-xs"
                :class="STATUS[phaseOf(acc.id) === 'connected' ? 'error' : phaseOf(acc.id)].cls"
              >
                {{ store.states[acc.id].error }}
              </p>

              <div class="mt-auto flex flex-wrap items-center gap-2 pt-3">
                <button
                  type="button"
                  :disabled="store.reconnecting !== '' || submitting"
                  :class="secondaryBtn"
                  @click="reconnect(acc)"
                >
                  <Loader2 v-if="store.reconnecting === acc.id" class="h-4 w-4 animate-spin" />
                  <RotateCcw v-else class="h-4 w-4" />
                  Nối lại
                </button>
                <button
                  type="button"
                  :disabled="submitting"
                  :class="secondaryBtn"
                  @click="startUpdate(acc)"
                >
                  Đăng nhập lại
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-xl border border-slate-700 p-2.5 transition hover:bg-slate-800"
                  :class="
                    acc.proxySummary
                      ? 'text-emerald-300 hover:text-emerald-200'
                      : 'text-slate-300 hover:text-emerald-300'
                  "
                  title="Cấu hình Proxy riêng & ghi chú"
                  :aria-label="`Cấu hình Proxy và ghi chú của ${acc.name}`"
                  @click="startEdit(acc)"
                >
                  <Globe class="h-4 w-4" />
                </button>
                <button
                  type="button"
                  class="ml-auto cursor-pointer rounded-xl p-2 text-slate-400 hover:bg-rose-500/10 hover:text-rose-300"
                  :aria-label="`Xóa nick ${acc.name}`"
                  title="Xóa nick"
                  @click="remove(acc)"
                >
                  <Trash2 class="h-4 w-4" />
                </button>
              </div>
            </li>
          </ul>
        </section>
      </template>
    </div>

    <Teleport to="body">
      <div
        v-if="editing"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 text-sm text-slate-200 backdrop-blur-xs"
        @click.self="editing = null"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="social-edit-title"
          class="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700/80 bg-slate-900 p-5 shadow-2xl"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <h3 id="social-edit-title" class="truncate text-base font-bold text-white">
                Cấu hình nick · {{ editing.name }}
              </h3>
              <p class="mt-0.5 font-mono text-xs text-slate-400">
                {{ socialHandle(props.platform, editing.username) || `UID ${editing.uid}` }}
              </p>
            </div>
            <button
              type="button"
              aria-label="Đóng"
              class="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              @click="editing = null"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <form class="mt-4 space-y-4" autocomplete="off" @submit.prevent="saveEdit">
            <ProxyFields
              v-model="editProxy"
              :disabled="saving"
              label="Bật Proxy riêng cho nick này"
            />
            <div>
              <label class="block text-xs font-medium text-slate-300" for="social-edit-note"
                >Ghi chú / Tên gợi nhớ</label
              >
              <input
                id="social-edit-note"
                v-model="editNote"
                type="text"
                maxlength="120"
                placeholder="VD: Nick chính, Nick bán hàng..."
                :class="inputCls"
              />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" :class="secondaryBtn" @click="editing = null">Huỷ</button>
              <button
                type="submit"
                :disabled="saving || Boolean(proxyProblem(editProxy))"
                :class="primaryBtn"
              >
                <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
                Lưu thay đổi
              </button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>
  </div>
</template>
