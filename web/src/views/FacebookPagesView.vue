<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Copy,
  ExternalLink,
  Facebook,
  Inbox,
  Loader2,
  Plug,
  RefreshCw,
  Trash2,
  Unplug,
  UserRound,
} from 'lucide-vue-next';
import InfoRow from '@/components/nick/InfoRow.vue';
import NickBody from '@/components/nick/NickBody.vue';
import NickCard from '@/components/nick/NickCard.vue';
import NickPane from '@/components/nick/NickPane.vue';
import NickPicture from '@/components/nick/NickPicture.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageHead from '@/components/page/PageHead.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { getWorkerBaseUrl } from '@/config/firebase';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import {
  FACEBOOK_CALLS_VERSION,
  facebookApi,
  facebookPagePicture,
  WorkerOutdatedError,
  type FacebookStatus,
} from '@/utils/facebookApi';
import { useFacebookInbox } from '@/utils/facebookInbox';
import type { NickEntry, NickMark } from '@/utils/nickEntry';
import { usePickedNick } from '@/utils/pickedNick';
import { formatDateTimeVN } from '@/utils/time';

type Page = FacebookStatus['pages'][number];

// App ID là thông tin công khai (nằm ngay trong link đăng nhập), chỉ App Secret mới phải giữ kín
const DEFAULT_APP_ID = '984331697890218';
/** Dòng đầu danh sách: phần đăng nhập và app Facebook */
const LINK = '__link__';

const route = useRoute();
const router = useRouter();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const toast = useToastStore();
const confirm = useConfirmStore();
const layout = useLayoutStore();
const { scope } = useFacebookInbox();

const busy = ref('');
/** Trang vừa thấy lần đầu, chưa bật */
const fresh = ref<Set<string>>(new Set());
const newPages = computed(
  () => fb.status?.pages.filter((p) => !p.enabled && fresh.value.has(p.id)) || []
);
const configured = computed(() => Boolean(fb.status?.appId && fb.status.hasSecret));
const canCall = computed(() => (fb.status?.version || 0) >= FACEBOOK_CALLS_VERSION);
const cookieNicks = computed(() => personal.accounts.filter((a) => a.hasCookie));
const viaNamesOf = (p: Page): string[] =>
  (p.viaNickIds || []).map((id) => messenger.nickName(id)).filter(Boolean);
const pagesOfNick = (nickId: string): number =>
  (fb.status?.pages || []).filter((p) => p.viaNickIds?.includes(nickId)).length;

const rows = computed<NickEntry[]>(() =>
  (fb.status?.pages || []).map((p) => {
    const api = fb.hasPageApi(p);
    const via = viaNamesOf(p);
    const error = p.enabled && api ? fb.pageErrors[p.id] : '';
    const sub = error
      ? 'Đang lỗi'
      : !p.enabled
        ? fresh.value.has(p.id)
          ? 'Trang mới, chưa bật'
          : 'Chưa bật'
        : api
          ? p.calls
            ? 'Nhận tin và cuộc gọi'
            : 'Đang nhận tin'
          : via.length
            ? `Qua nick ${via[0]}`
            : 'Qua cookie';
    return {
      id: p.id,
      name: p.name,
      sub,
      subTone: error ? 'bad' : !p.enabled && fresh.value.has(p.id) ? 'wait' : 'dim',
      live: p.enabled && !error,
      off: !p.enabled,
      src: facebookPagePicture(p.id),
      find: `${p.id} ${via.join(' ')}`,
    };
  })
);
const { row, current, open, back } = usePickedNick(() => [LINK, ...rows.value.map((r) => r.id)]);
const page = computed(() => fb.status?.pages.find((p) => p.id === current.value));
const entry = computed(() => rows.value.find((r) => r.id === current.value));
const pageHasApi = computed(() => Boolean(page.value && fb.hasPageApi(page.value)));
const pageViaNames = computed(() => (page.value ? viaNamesOf(page.value) : []));
const marks = computed<NickMark[]>(() => {
  const p = page.value;
  if (!p) return [];
  const list: NickMark[] = [];
  if (!p.enabled) list.push({ label: 'Chưa bật', tone: 'mute' });
  else if (pageHasApi.value) {
    list.push(
      fb.pageErrors[p.id]
        ? { label: 'Đang lỗi', tone: 'bad' }
        : { label: 'API đang nhận tin', tone: 'good' }
    );
  } else {
    list.push({ label: 'Đang bật', tone: 'good' });
  }
  if (pageViaNames.value.length || p.hasApi === false) {
    list.push({ label: 'Qua cookie', tone: 'main' });
  }
  if (pageHasApi.value && p.calls) list.push({ label: 'Nhận cuộc gọi', tone: 'main' });
  return list;
});
const linkLine = computed(() => {
  const s = fb.status;
  if (s?.connected) {
    return s.needsReconnect
      ? { text: 'Phải đăng nhập lại API', tone: 'bad' as const }
      : { text: `API ${s.userName}`, tone: 'dim' as const };
  }
  const cookieCount = s?.pages.length || 0;
  return cookieCount
    ? { text: `${cookieCount} Trang từ cookie`, tone: 'dim' as const }
    : { text: 'Chưa kết nối', tone: 'wait' as const };
});

/** Trang người dùng đã tự tắt trước đó thì để yên, chỉ đánh dấu Trang chưa từng có trong danh sách */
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

/** Bật hoặc tắt vài Trang rồi lưu luôn */
const setPages = (ids: string[], on: boolean): Promise<void> =>
  run(`pages-${ids[0]}`, async () => {
    const next = new Set(fb.enabledPages.map((p) => p.id));
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    fb.applyStatus(await facebookApi.setPages([...next]));
    for (const id of ids) fresh.value.delete(id);
    const name =
      ids.length > 1 ? `${ids.length} Trang` : fb.status?.pages.find((p) => p.id === ids[0])?.name;
    toast.success(`${on ? 'Đã bật' : 'Đã tắt'} ${name}`);
    void fb.refreshList();
  });

const refreshPages = (): Promise<void> =>
  run('refresh', async () => {
    applyPages(await facebookApi.refreshPages(), fb.status);
    toast.success('Đã lấy lại danh sách Trang');
  });

const importFromNick = (nickId: string): Promise<void> =>
  run(`nick-${nickId}`, async () => {
    try {
      const before = fb.status;
      const res = await facebookApi.importNickPages(nickId);
      personal.accounts = res.accounts;
      applyPages(res.status, before);
      if (!res.found) {
        toast.info('Không thấy Trang nào do nick này quản lý');
      } else {
        toast.success(
          `Lấy được ${res.found} Trang${res.added ? `, ${res.added} Trang mới` : ''}`
        );
      }
    } catch (err) {
      throw err instanceof WorkerOutdatedError
        ? new Error('Điện thoại chưa có phần lấy Trang từ nick, hãy cài gói cập nhật mới')
        : err;
    }
  });

async function removeCookiePage(p: Page): Promise<void> {
  const ok = await confirm.ask({
    title: `Xoá Trang ${p.name} khỏi danh sách?`,
    message: 'Chỉ xoá khỏi SUPER SONAI, Trang trên Facebook không bị ảnh hưởng.',
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (!ok) return;
  await run(`remove-${p.id}`, async () => {
    fb.applyStatus(await facebookApi.removeCookiePage(p.id));
    fresh.value.delete(p.id);
    toast.success(`Đã xoá ${p.name}`);
    row.value = LINK;
  });
}

async function toggleCalls(p: Page): Promise<void> {
  const on = !p.calls;
  if (on) {
    const ok = await confirm.ask({
      title: `Nhận cuộc gọi của ${p.name}?`,
      message:
        'Khách gọi cho Trang thì đổ chuông ở SUPER SONAI, không đổ chuông ở Meta Business Suite nữa.',
      detail: 'Phải mở SUPER SONAI thì mới nghe được. Tắt ở đây là chuông trở về Meta như cũ.',
      confirmText: 'Bật',
      variant: 'primary',
    });
    if (!ok) return;
  }
  await run(`calls-${p.id}`, async () => {
    fb.applyStatus(await facebookApi.setPageCalls(p.id, on, getWorkerBaseUrl()));
    toast.success(on ? `${p.name} đã nhận cuộc gọi` : `${p.name} không nhận cuộc gọi nữa`);
  });
}

/* Đăng nhập và thông tin app */
const appId = ref(fb.status?.appId || DEFAULT_APP_ID);
const configId = ref(fb.status?.configId || '');
const appSecret = ref('');
const manualToken = ref('');
const showSetup = ref(false);
const redirectUri = `${window.location.origin}/facebook/pages`;
const secretUrl = computed(
  () =>
    `https://developers.facebook.com/apps/${encodeURIComponent(appId.value.trim())}/settings/basic/`
);
function openSetup(): void {
  appId.value = fb.status?.appId || DEFAULT_APP_ID;
  configId.value = fb.status?.configId || '';
  showSetup.value = !showSetup.value;
}

const login = (): Promise<void> => run('login', () => fb.openLogin());
const grant = (): Promise<void> => run('grant', () => fb.openLogin(true));

const saveConfig = (): Promise<void> =>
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

function afterConnect(): void {
  const added = newPages.value.length;
  toast.success(
    `Đã kết nối nick ${fb.status?.userName}.${added ? ` Có ${added} Trang mới, gạt nút để bật.` : ''}`
  );
  void fb.refreshList();
}
const connectToken = (): Promise<void> =>
  run('token', async () => {
    const token = manualToken.value.trim();
    manualToken.value = '';
    applyPages(await facebookApi.connectToken(token), fb.status);
    afterConnect();
  });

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
        'Đã xoá kết nối khỏi SUPER SONAI, nhưng chưa gỡ được app trên Facebook. Hãy tự gỡ trong Cài đặt Facebook > Tiện ích tích hợp cho doanh nghiệp.'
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
  void personal.load(personal.loadState === 'ready');
  const { code, state, error, error_description: detail } = route.query;
  if (!code && !error) return;
  // Xoá mã đăng nhập khỏi thanh địa chỉ trước khi làm gì khác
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

function openInbox(): void {
  scope.value = `page:${current.value}`;
  void router.push('/facebook');
}
</script>

<template>
  <PageGate
    v-if="!fb.status"
    :loading="fb.loadState !== 'outdated' && fb.loadState !== 'error'"
    :title="
      fb.loadState === 'outdated'
        ? 'Điện thoại chưa có phần Facebook'
        : 'Chưa kết nối được điện thoại'
    "
    :text="fb.loadState === 'outdated' ? 'Cài gói cập nhật mới rồi bấm Thử lại.' : fb.loadError"
  >
    <button type="button" class="pbtn is-main" @click="fb.loadStatus()">Thử lại</button>
  </PageGate>
  <PageColumns v-else :open="open">
    <template #list>
      <NickPane
        v-model="row"
        title="Trang Facebook"
        :sub="`${fb.enabledPages.length}/${rows.length} Trang đang bật`"
        :rows="rows"
        add-label="Thêm Trang từ nick cookie hoặc API"
        @add="row = LINK"
      >
        <template v-if="fb.status.connected" #actions>
          <button
            type="button"
            class="icon-btn"
            title="Lấy lại danh sách Trang"
            aria-label="Lấy lại danh sách Trang"
            :disabled="Boolean(busy)"
            @click="refreshPages"
          >
            <RefreshCw class="h-4.5 w-4.5" :class="busy === 'refresh' ? 'animate-spin' : ''" />
          </button>
        </template>
        <template #before>
          <ListRow
            title="Kết nối Facebook"
            :sub="linkLine.text"
            :sub-tone="linkLine.tone"
            :icon="Plug"
            :tone="linkLine.tone === 'dim' ? 'main' : linkLine.tone"
            :on="layout.isDesktop && current === LINK"
            @click="row = LINK"
          />
        </template>
        <template #end="{ nick }">
          <Loader2
            v-if="busy === `pages-${nick.id}`"
            class="mx-3 h-4.5 w-4.5 shrink-0 animate-spin"
          />
          <SwitchToggle
            v-else
            :model-value="nick.live || !nick.off"
            :label="`Dùng ${nick.name}`"
            :disabled="Boolean(busy)"
            @update:model-value="setPages([nick.id], $event)"
          />
        </template>
        <template #empty>
          <p v-if="fb.status.connected" class="px-4 py-8 text-center text-sm text-[#93a3b4]">
            Nick này chưa cho app quyền với Trang nào. Đăng nhập lại và chọn Trang cần dùng.
          </p>
        </template>
        <template #foot>
          <button
            v-if="newPages.length"
            type="button"
            class="pbtn is-main mb-2 w-full"
            :disabled="Boolean(busy)"
            @click="
              setPages(
                newPages.map((p) => p.id),
                true
              )
            "
          >
            Bật {{ newPages.length }} Trang mới
          </button>
          <RouterLink to="/facebook/personal" class="pbtn w-full">
            <UserRound class="h-4 w-4" /> Nick cá nhân
          </RouterLink>
        </template>
      </NickPane>
    </template>

    <!-- Một Trang -->
    <template v-if="page && entry">
      <PageHead :title="page.name" :sub="entry.sub" back @back="back">
        <template #lead><NickPicture :nick="entry" /></template>
        <button v-if="page.enabled && pageHasApi" type="button" class="pbtn" @click="openInbox">
          <Inbox class="h-4 w-4" /> <span class="max-sm:hidden">Mở tin nhắn</span>
        </button>
      </PageHead>
      <NickBody>
        <NickCard :nick="entry" :line="`Mã số ${page.id}`" :marks="marks">
          <a
            :href="`https://www.facebook.com/${page.id}`"
            target="_blank"
            rel="noopener noreferrer"
            class="pbtn"
          >
            <ExternalLink class="h-4 w-4" /> Mở trên Facebook
          </a>
        </NickCard>
        <p
          v-if="page.enabled && pageHasApi && fb.pageErrors[page.id]"
          class="rounded-2xl bg-[#a03434]/30 px-4 py-3 break-words text-[#ffb4a8]"
        >
          {{ fb.pageErrors[page.id] }}
        </p>
        <section class="pcard">
          <InfoRow
            title="Dùng Trang này"
            :sub="
              !page.enabled
                ? 'Đang tắt, Trang không hiện ở các mục đăng bài và tương tác'
                : pageHasApi
                  ? 'Tin nhắn, bình luận của Trang vào app và đăng bài được'
                  : 'Dùng được cho đăng tường, đọc và trả lời bình luận, đăng nhóm, bình luận dạo, thả cảm xúc và up bài. Hộp thư tin nhắn Trang cần kết nối API.'
            "
          >
            <SwitchToggle
              :model-value="page.enabled"
              label="Dùng Trang này"
              :disabled="Boolean(busy)"
              @update:model-value="setPages([page.id], $event)"
            />
          </InfoRow>
          <InfoRow
            v-if="pageViaNames.length"
            title="Nick quản lý bằng cookie"
            :sub="pageViaNames.join(', ')"
          >
            <RouterLink to="/facebook/personal" class="pbtn">
              <UserRound class="h-4 w-4" /> Xem nick
            </RouterLink>
          </InfoRow>
          <InfoRow
            v-if="canCall && page.enabled && pageHasApi"
            title="Gọi điện với khách"
            sub="Khách gọi Trang thì nghe trong khung chat. Muốn gọi khách trước thì khách phải đồng ý một lần, dùng được 7 ngày."
          >
            <Loader2 v-if="busy === `calls-${page.id}`" class="h-5 w-5 animate-spin" />
            <SwitchToggle
              v-else
              :model-value="Boolean(page.calls)"
              :label="`Gọi điện cho ${page.name}`"
              :disabled="Boolean(busy)"
              @update:model-value="toggleCalls(page)"
            />
          </InfoRow>
        </section>
        <div v-if="page.hasApi === false" class="flex justify-end">
          <button
            type="button"
            class="pbtn is-bad"
            :disabled="Boolean(busy)"
            @click="removeCookiePage(page)"
          >
            <Trash2 class="h-4 w-4" /> Xoá Trang này
          </button>
        </div>
      </NickBody>
    </template>

    <!-- Kết nối -->
    <template v-else>
      <PageHead title="Kết nối Facebook" :sub="linkLine.text" back @back="back" />
      <NickBody>
        <section class="pcard">
          <InfoRow
            title="Lấy Trang từ nick cá nhân (Cookie)"
            sub="Không cần tạo app API. Trang lấy từ nick cookie dùng được cho đăng tường, đọc và trả lời bình luận, đăng nhóm, bình luận dạo, thả cảm xúc và up bài. Trùng với Trang API sẽ tự gộp chung."
          >
            <RouterLink v-if="!cookieNicks.length" to="/facebook/personal" class="pbtn is-main">
              <UserRound class="h-4 w-4" /> Thêm nick cá nhân
            </RouterLink>
          </InfoRow>
          <InfoRow
            v-for="nick in cookieNicks"
            :key="nick.id"
            :title="messenger.nickName(nick.id)"
            :sub="
              nick.status !== 'live'
                ? 'Nick đang lỗi hoặc hết hạn, cần kiểm tra lại'
                : pagesOfNick(nick.id)
                  ? `Đang quản lý ${pagesOfNick(nick.id)} Trang`
                  : 'Chưa lấy danh sách Trang'
            "
            :tone="nick.status !== 'live' ? 'wait' : 'dim'"
          >
            <button
              type="button"
              class="pbtn"
              :class="pagesOfNick(nick.id) ? '' : 'is-main'"
              :disabled="Boolean(busy) || nick.status !== 'live'"
              @click="importFromNick(nick.id)"
            >
              <Loader2 v-if="busy === `nick-${nick.id}`" class="h-4 w-4 animate-spin" />
              <RefreshCw v-else class="h-4 w-4" />
              {{ pagesOfNick(nick.id) ? 'Cập nhật Trang' : 'Lấy Trang' }}
            </button>
          </InfoRow>
        </section>

        <section class="pcard">
          <InfoRow
            :title="fb.status.connected ? `Nick ${fb.status.userName}` : 'Chưa đăng nhập Facebook'"
            :tone="fb.status.needsReconnect ? 'bad' : 'dim'"
            :sub="
              fb.status.needsReconnect
                ? 'Facebook đã huỷ phiên này, hãy đăng nhập lại'
                : fb.status.connected
                  ? fb.status.expiresAt
                    ? `Phiên hết hạn ${formatDateTimeVN(fb.status.expiresAt)}`
                    : 'Đang dùng bình thường'
                  : configured
                    ? 'Đăng nhập một nick, app lấy các Trang mà nick đó quản lý'
                    : 'Lần đầu cần dán App Secret bên dưới, lần sau chỉ bấm đăng nhập'
            "
          >
            <button
              v-if="configured"
              type="button"
              class="pbtn"
              :class="fb.status.connected && !fb.status.needsReconnect ? '' : 'is-main'"
              :disabled="Boolean(busy)"
              @click="login"
            >
              <Loader2 v-if="busy === 'login'" class="h-4 w-4 animate-spin" />
              <Facebook v-else class="h-4 w-4" />
              {{ fb.status.connected ? 'Đăng nhập lại' : 'Đăng nhập Facebook' }}
            </button>
          </InfoRow>
          <InfoRow
            v-if="fb.status.connected && !fb.postsOutdated"
            title="Quyền đăng bài và bình luận"
            :sub="`Đăng bài: ${fb.status.canPost ? 'đã có' : 'chưa có'}. Bình luận: ${fb.status.canComment ? 'đã có' : 'chưa có'}.`"
            :tone="fb.status.canPost && fb.status.canComment ? 'dim' : 'wait'"
          >
            <button
              v-if="!fb.status.canPost || !fb.status.canComment"
              type="button"
              class="pbtn is-main"
              :disabled="Boolean(busy)"
              @click="grant"
            >
              <Loader2 v-if="busy === 'grant'" class="h-4 w-4 animate-spin" />
              <Facebook v-else class="h-4 w-4" /> Cấp quyền
            </button>
          </InfoRow>
          <InfoRow v-if="fb.avatarIssue" title="Chưa lấy được ảnh khách" tone="wait">
            <template #sub>
              App chưa có quyền "Business Asset User Profile Access". Tin nhắn vẫn đọc và trả lời
              bình thường.
              <span class="mt-1 block text-xs text-[#7f8fa0]">{{ fb.avatarIssue }}</span>
            </template>
            <a
              :href="`https://developers.facebook.com/apps/${encodeURIComponent(fb.status.appId)}/use_cases/`"
              target="_blank"
              rel="noopener noreferrer"
              class="pbtn"
            >
              <ExternalLink class="h-4 w-4" /> Mở trang quyền
            </a>
            <button type="button" class="pbtn" @click="fb.retryAvatars()">Thử lại</button>
          </InfoRow>
          <InfoRow
            title="App Facebook"
            :sub="configured ? `App ID ${fb.status.appId}` : 'Chưa có App Secret'"
          >
            <button
              v-if="configured"
              type="button"
              class="pbtn"
              :aria-expanded="showSetup"
              @click="openSetup"
            >
              {{ showSetup ? 'Đóng' : 'Sửa' }}
            </button>
            <template v-if="!configured || showSetup" #more>
              <form class="mt-3 space-y-4" autocomplete="off" @submit.prevent="saveConfig">
                <div>
                  <div
                    class="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#93a3b4]"
                  >
                    <label for="fb-secret">App Secret</label>
                    <a
                      :href="secretUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1.5 font-semibold text-(--chat-tick) hover:underline"
                    >
                      Mở trang lấy App Secret <ExternalLink class="h-3.5 w-3.5" />
                    </a>
                  </div>
                  <input
                    id="fb-secret"
                    v-model="appSecret"
                    type="password"
                    autocomplete="new-password"
                    :required="!fb.status.hasSecret"
                    :placeholder="
                      fb.status.hasSecret
                        ? 'Đã lưu, để trống nếu không đổi'
                        : 'Dán App Secret vào đây'
                    "
                    class="field mt-1.5"
                  />
                  <p class="mt-1.5 text-[13px] text-[#93a3b4]">
                    Ở trang vừa mở, bấm Hiển thị cạnh "App Secret" rồi chép. Mã được khoá lại và chỉ
                    nằm trên điện thoại.
                  </p>
                </div>
                <details>
                  <summary class="cursor-pointer text-slate-300">Phần ít khi phải đổi</summary>
                  <div class="mt-3 space-y-4">
                    <label class="block text-[13px] text-[#93a3b4]">
                      App ID
                      <input v-model="appId" inputmode="numeric" class="field mt-1.5" />
                    </label>
                    <label class="block text-[13px] text-[#93a3b4]">
                      Mã cấu hình (Configuration ID)
                      <input v-model="configId" inputmode="numeric" class="field mt-1.5" />
                      <span class="mt-1.5 block">
                        Chỉ cần khi app dùng "Đăng nhập bằng Facebook cho doanh nghiệp". Không có
                        thì để trống.
                      </span>
                    </label>
                    <div class="text-[13px] text-[#93a3b4]">
                      <p>Địa chỉ quay lại sau khi đăng nhập</p>
                      <div class="mt-1.5 flex items-center gap-2">
                        <code class="field !text-[13px] break-all">{{ redirectUri }}</code>
                        <button
                          type="button"
                          class="icon-btn"
                          title="Sao chép"
                          aria-label="Sao chép"
                          @click="copyRedirect"
                        >
                          <Copy class="h-4.5 w-4.5" />
                        </button>
                      </div>
                      <p class="mt-1.5">
                        Nếu Facebook báo URL bị chặn, thêm địa chỉ này vào ô "URI chuyển hướng OAuth
                        hợp lệ" của app.
                      </p>
                    </div>
                  </div>
                </details>
                <button type="submit" class="pbtn is-main" :disabled="Boolean(busy)">
                  <Loader2 v-if="busy === 'config'" class="h-4 w-4 animate-spin" />
                  {{ fb.status.connected ? 'Lưu' : 'Lưu và đăng nhập Facebook' }}
                </button>
              </form>
            </template>
          </InfoRow>
        </section>

        <details v-if="configured" class="pcard">
          <summary class="cursor-pointer text-slate-300">
            Nút đăng nhập không chạy? Kết nối bằng mã truy cập
          </summary>
          <form class="mt-3 space-y-3" autocomplete="off" @submit.prevent="connectToken">
            <label class="block text-[13px] text-[#93a3b4]">
              Mã của nick (User Token) lấy từ Graph API Explorer
              <input
                v-model="manualToken"
                type="password"
                autocomplete="new-password"
                required
                class="field mt-1.5"
              />
            </label>
            <button type="submit" class="pbtn is-main" :disabled="Boolean(busy)">
              <Loader2 v-if="busy === 'token'" class="h-4 w-4 animate-spin" /> Kết nối
            </button>
          </form>
        </details>

        <div v-if="fb.status.connected" class="flex justify-end">
          <button type="button" class="pbtn is-bad" :disabled="Boolean(busy)" @click="disconnect">
            <Unplug class="h-4 w-4" /> Ngắt kết nối
          </button>
        </div>
      </NickBody>
    </template>
  </PageColumns>
</template>
