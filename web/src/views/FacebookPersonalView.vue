<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  Copy,
  ExternalLink,
  Flag,
  Globe,
  Inbox,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-vue-next';
import ProxyFields from '@/components/common/ProxyFields.vue';
import CredentialFields from '@/components/facebook/CredentialFields.vue';
import FacebookQrLogin from '@/components/facebook/FacebookQrLogin.vue';
import MessengerPin from '@/components/facebook/MessengerPin.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import HowTo from '@/components/nick/HowTo.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import NickBody from '@/components/nick/NickBody.vue';
import NickCard from '@/components/nick/NickCard.vue';
import NickNoteDialog from '@/components/nick/NickNoteDialog.vue';
import NickPane from '@/components/nick/NickPane.vue';
import NickPicture from '@/components/nick/NickPicture.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageHead from '@/components/page/PageHead.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { useAuthStore } from '@/stores/auth';
import {
  facebookApi,
  facebookPersonalAvatarUrl,
  WorkerOutdatedError,
  type FacebookPersonalAccount,
  type FacebookPersonalAuthMethod,
  type FacebookPersonalProxyInput,
} from '@/utils/facebookApi';
import { useFacebookInbox } from '@/utils/facebookInbox';
import { PHASE_LABEL } from '@/utils/messengerApi';
import { useMessengerSwitch } from '@/utils/messengerSwitch';
import type { MoreItem } from '@/utils/moreMenu';
import type { NickEntry, NickMark } from '@/utils/nickEntry';
import { usePickedNick } from '@/utils/pickedNick';
import { proxyFormFrom, proxyInput, proxyProblem } from '@/utils/proxyForm';
import { formatRelativeTime } from '@/utils/time';

const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const authStore = useAuthStore();
const confirmModal = useConfirmStore();
const router = useRouter();
const toast = useToastStore();
const { scope } = useFacebookInbox();
const { enable, disable } = useMessengerSwitch();

onMounted(() => void personal.load());

const STATUS: Record<FacebookPersonalAccount['status'], NickMark> = {
  live: { label: 'Còn đăng nhập', tone: 'good' },
  checkpoint: { label: 'Facebook bắt xác minh', tone: 'wait' },
  expired: { label: 'Hết hạn đăng nhập', tone: 'bad' },
  error: { label: 'Đang lỗi', tone: 'bad' },
};
const filter = ref<'all' | 'live' | 'checkpoint' | 'expired'>('all');
const FILTERS = computed(() => [
  { id: 'all' as const, label: 'Tất cả', count: personal.accounts.length },
  { id: 'live' as const, label: 'Dùng được', count: personal.liveCount },
  { id: 'checkpoint' as const, label: 'Bị xác minh', count: personal.checkpointCount },
  { id: 'expired' as const, label: 'Hết hạn', count: personal.expiredCount },
]);

const all = computed<NickEntry[]>(() =>
  personal.accounts.map((a) => ({
    id: a.id,
    name: a.name,
    sub:
      a.status === 'live'
        ? a.note || (a.proxyEnabled ? 'Có proxy riêng' : 'Chưa có proxy')
        : STATUS[a.status].label,
    subTone: a.status === 'live' ? 'dim' : a.status === 'checkpoint' ? 'wait' : 'bad',
    live: a.status === 'live',
    off: a.status === 'expired' || a.status === 'error',
    src:
      a.hasAvatar && authStore.idToken
        ? facebookPersonalAvatarUrl(a.id, authStore.idToken, personal.avatarVersion)
        : '',
    find: `${a.uid} ${a.username} ${a.note} ${a.proxySummary}`,
  }))
);
const rows = computed(() => {
  if (filter.value === 'all') return all.value;
  const ok = new Set(
    personal.accounts
      .filter((a) => (a.status === 'error' ? 'expired' : a.status) === filter.value)
      .map((a) => a.id)
  );
  return all.value.filter((r) => ok.has(r.id));
});
const { row, current, adding, open, add, back } = usePickedNick(() => all.value.map((r) => r.id));
const acc = computed(() => personal.accounts.find((a) => a.id === current.value));
const entry = computed(() => all.value.find((r) => r.id === current.value));
const inbox = computed(() => messenger.states[current.value]);
const marks = computed<NickMark[]>(() => {
  const a = acc.value;
  if (!a) return [];
  return [
    STATUS[a.status],
    a.proxyEnabled
      ? { label: 'Có proxy riêng', tone: 'main' }
      : { label: 'Chưa có proxy', tone: 'mute' },
    ...(inbox.value ? [{ label: 'Nhận tin nhắn', tone: 'main' } as const] : []),
  ];
});

/** Thêm nick, hoặc đăng nhập lại nick đã có */
type LoginMode = 'qr' | FacebookPersonalAuthMethod;
const MODES = [
  { id: 'qr', label: 'Mã QR' },
  { id: 'cookie', label: 'Cookie' },
  { id: 'token', label: 'Token' },
  { id: 'both', label: 'Cả hai' },
];
const mode = ref<LoginMode>('qr');
const target = ref<FacebookPersonalAccount | null>(null);
const cookie = ref('');
const token = ref('');
const note = ref('');
const agent = ref('');
const proxy = ref(proxyFormFrom());
const qrBusy = ref(false);
const submitting = ref(false);
const loginError = ref('');
const here = navigator.userAgent;
const loginOpen = computed(() => adding.value || !acc.value);
const proxyError = computed(() => (target.value ? '' : proxyProblem(proxy.value)));
const canSubmit = computed(
  () =>
    !submitting.value &&
    !proxyError.value &&
    (mode.value === 'token' || Boolean(cookie.value.trim())) &&
    (mode.value === 'cookie' || Boolean(token.value.trim()))
);

function openLogin(a: FacebookPersonalAccount | null): void {
  target.value = a;
  mode.value = a?.hasToken && !a.hasCookie ? 'token' : 'qr';
  cookie.value = '';
  token.value = '';
  loginError.value = '';
  add();
}
function finished(a: FacebookPersonalAccount, updated: boolean): void {
  toast.success(updated ? `Đã đăng nhập lại ${a.name}` : `Đã thêm nick ${a.name}`);
  cookie.value = '';
  token.value = '';
  note.value = '';
  agent.value = '';
  proxy.value = proxyFormFrom();
  target.value = null;
  row.value = a.id;
}
async function submit(): Promise<void> {
  if (mode.value === 'qr' || !canSubmit.value) return;
  submitting.value = true;
  loginError.value = '';
  try {
    const { account, updated } = await personal.login({
      mode: mode.value,
      cookie: mode.value === 'token' ? undefined : cookie.value,
      token: mode.value === 'cookie' ? undefined : token.value,
      ...(target.value
        ? { accountId: target.value.id }
        : {
            note: note.value.trim() || undefined,
            userAgent: agent.value.trim() || undefined,
            // Không bật thì bỏ trống: nick đã lưu giữ nguyên proxy cũ, muốn gỡ thì vào phần Proxy
            proxy: proxyInput(proxy.value) ?? undefined,
          }),
    });
    finished(account, updated);
  } catch (err) {
    loginError.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

const busy = ref<Record<string, string>>({});
async function withBusy(id: string, name: string, work: () => Promise<void>): Promise<void> {
  if (busy.value[id]) return;
  busy.value = { ...busy.value, [id]: name };
  try {
    await work();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    const next = { ...busy.value };
    delete next[id];
    busy.value = next;
  }
}
const check = (a: FacebookPersonalAccount): Promise<void> =>
  withBusy(a.id, 'check', async () => {
    const now = await personal.check(a.id);
    if (now.status === 'live') {
      toast.success(`${now.name} dùng bình thường${now.lastError ? ` (${now.lastError})` : ''}`);
    } else if (now.status === 'checkpoint') toast.error(`Facebook đang bắt ${now.name} xác minh`);
    else toast.error(now.lastError || `${now.name} đã hết hạn đăng nhập`);
  });
const managedPagesOf = (nickId: string): number =>
  (fb.status?.pages || []).filter((p) => p.viaNickIds?.includes(nickId)).length;
const importPages = (a: FacebookPersonalAccount): Promise<void> =>
  withBusy(a.id, 'pages', async () => {
    try {
      const res = await facebookApi.importNickPages(a.id);
      personal.accounts = res.accounts;
      fb.applyStatus(res.status);
      if (!res.found) toast.info('Không thấy Trang nào do nick này quản lý');
      else
        toast.success(
          `Lấy được ${res.found} Trang${res.added ? `, ${res.added} Trang mới` : ''}. Mở mục Trang và kết nối để bật.`
        );
    } catch (err) {
      throw err instanceof WorkerOutdatedError
        ? new Error('Điện thoại chưa có phần lấy Trang từ nick, hãy cài gói cập nhật mới')
        : err;
    }
  });
async function checkAll(): Promise<void> {
  try {
    const { checked, skipped } = await personal.checkAll();
    toast.success(
      `Đã kiểm tra ${checked} nick${skipped ? `, bỏ qua ${skipped} nick vừa kiểm tra` : ''}: ${personal.liveCount}/${personal.accounts.length} dùng được`
    );
  } catch (err) {
    toast.error((err as Error).message);
  }
}

const editing = ref(false);
async function save(patch: {
  note: string;
  userAgent?: string;
  proxy?: FacebookPersonalProxyInput | null;
}): Promise<void> {
  if (!acc.value) return;
  await personal.updateMeta(acc.value.id, patch);
  toast.success(`Đã lưu ${acc.value?.name || 'nick'}`);
}

async function clearSecret(a: FacebookPersonalAccount, kind: 'cookie' | 'token'): Promise<void> {
  const [gone, kept] = kind === 'cookie' ? ['cookie', 'Access Token'] : ['Access Token', 'cookie'];
  const ok = await confirmModal.ask({
    title: `Gỡ ${gone} khỏi ${a.name}?`,
    message: `Nick vẫn giữ ${kept} đang có.`,
    confirmText: 'Gỡ',
    variant: 'danger',
  });
  if (!ok) return;
  await withBusy(a.id, 'clear', async () => {
    await personal.updateMeta(
      a.id,
      kind === 'cookie' ? { clearCookie: true } : { clearToken: true }
    );
    toast.success(`Đã gỡ ${gone}`);
  });
}

async function remove(a: FacebookPersonalAccount): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá ${a.name} khỏi app?`,
    message: 'App sẽ quên cookie, token và proxy của nick này.',
    detail: 'Nick trên Facebook không bị ảnh hưởng.',
    confirmText: 'Xoá khỏi app',
    variant: 'danger',
  });
  if (!ok) return;
  await withBusy(a.id, 'delete', async () => {
    await personal.remove(a.id);
    void fb.loadStatus();
    toast.success(`Đã xoá ${a.name}`);
    back();
  });
}

async function copyUid(uid: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(uid);
    toast.success('Đã sao chép mã số');
  } catch {
    toast.error('Không sao chép được');
  }
}

function openInbox(): void {
  scope.value = `nick:${current.value}`;
  void router.push('/facebook');
}
const menu = computed<MoreItem[]>(() => [
  {
    label: 'Mở trang cá nhân',
    icon: ExternalLink,
    run: () => window.open(acc.value?.profileUrl, '_blank', 'noopener'),
    disabled: !acc.value?.profileUrl,
  },
  { label: 'Trang Facebook', icon: Flag, to: '/facebook/pages' },
]);
</script>

<template>
  <PageGate
    v-if="personal.loadState === 'outdated' || personal.loadState === 'error'"
    :title="
      personal.loadState === 'outdated'
        ? 'Điện thoại chưa có phần nick cá nhân'
        : 'Chưa kết nối được điện thoại'
    "
    :text="
      personal.loadState === 'outdated' ? 'Cài gói cập nhật mới rồi bấm Thử lại.' : personal.loadError
    "
  >
    <button type="button" class="pbtn is-main" @click="personal.load()">Thử lại</button>
  </PageGate>
  <PageGate v-else-if="personal.loadState !== 'ready' && !personal.accounts.length" loading />
  <PageColumns v-else :open="open">
    <template #list>
      <NickPane
        v-model="row"
        title="Nick Facebook"
        :sub="
          personal.checkAllProgress
            ? `Đang kiểm tra ${personal.checkAllProgress.done}/${personal.checkAllProgress.total}`
            : `${personal.liveCount}/${personal.accounts.length} dùng được`
        "
        :rows="rows"
        :ready="filter === 'all'"
        @add="openLogin(null)"
      >
        <template v-if="personal.accounts.length > 1" #actions>
          <button
            type="button"
            class="icon-btn"
            title="Kiểm tra lần lượt mọi nick, cách nhau 3 giây"
            aria-label="Kiểm tra lần lượt mọi nick"
            :disabled="personal.checkAllProgress !== null"
            @click="checkAll"
          >
            <RefreshCw
              class="h-4.5 w-4.5"
              :class="personal.checkAllProgress ? 'animate-spin' : ''"
            />
          </button>
        </template>
        <template v-if="personal.accounts.length > 3" #filters>
          <div class="no-scrollbar flex gap-1.5 overflow-x-auto px-3 pb-2.5">
            <button
              v-for="f in FILTERS"
              :key="f.id"
              type="button"
              class="chip"
              :class="filter === f.id ? 'is-on' : ''"
              :aria-pressed="filter === f.id"
              @click="filter = f.id"
            >
              {{ f.label }} <span class="opacity-75">{{ f.count }}</span>
            </button>
          </div>
        </template>
        <template #end="{ nick }">
          <Loader2 v-if="messenger.busy[nick.id]" class="mx-3 h-4.5 w-4.5 shrink-0 animate-spin" />
          <SwitchToggle
            v-else
            :model-value="Boolean(messenger.states[nick.id])"
            :label="`Nhận tin nhắn của ${nick.name}`"
            :disabled="messenger.loadState !== 'ready'"
            @update:model-value="$event ? enable(nick.id) : disable(nick.id)"
          />
        </template>
        <template #foot>
          <p class="text-[13px] text-[#93a3b4]">Nút gạt: nhận tin nhắn của nick đó vào app.</p>
        </template>
      </NickPane>
    </template>

    <template v-if="loginOpen">
      <PageHead
        :title="target ? `Đăng nhập lại ${target.name}` : 'Thêm nick Facebook'"
        sub="Quét mã QR là dễ nhất"
        back
        @back="back"
      >
        <button v-if="acc" type="button" class="pbtn" :disabled="submitting" @click="back">
          Huỷ
        </button>
      </PageHead>
      <NickBody wide>
        <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-[1fr_300px]">
          <form class="pcard space-y-4 self-start" autocomplete="off" @submit.prevent="submit">
            <SegTabs
              :model-value="mode"
              :tabs="MODES"
              label="Cách đăng nhập"
              @update:model-value="mode = $event as LoginMode"
            />
            <FacebookQrLogin
              v-if="mode === 'qr'"
              :key="target?.id || 'new'"
              v-model:busy="qrBusy"
              :account-id="target?.id"
              :note="target ? undefined : note"
              :proxy="target ? undefined : (proxyInput(proxy) ?? undefined)"
              :blocked="proxyError"
              @done="finished($event, Boolean(target))"
            />
            <CredentialFields v-else v-model:cookie="cookie" v-model:token="token" :mode="mode" />
            <template v-if="!target">
              <label class="block text-[13px] text-[#93a3b4]">
                Ghi chú, bỏ trống cũng được
                <input
                  v-model="note"
                  type="text"
                  maxlength="120"
                  :disabled="mode === 'qr' && qrBusy"
                  placeholder="Ví dụ: nick bán hàng"
                  class="field mt-1.5"
                />
              </label>
              <ProxyFields v-model="proxy" :disabled="mode === 'qr' && qrBusy" />
              <div v-if="mode !== 'qr'">
                <div class="flex items-center justify-between gap-2 text-[13px] text-[#93a3b4]">
                  <label for="fb-agent">Trình duyệt giả làm (User-Agent)</label>
                  <button
                    type="button"
                    class="cursor-pointer font-semibold text-(--chat-tick) hover:underline"
                    @click="agent = here"
                  >
                    Lấy của máy này
                  </button>
                </div>
                <input
                  id="fb-agent"
                  v-model="agent"
                  type="text"
                  maxlength="400"
                  placeholder="Để trống thì dùng Chrome trên máy tính"
                  class="field mt-1.5"
                />
              </div>
            </template>
            <template v-if="mode !== 'qr'">
              <p
                v-if="loginError"
                role="alert"
                class="rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[#ffb4a8]"
              >
                {{ loginError }}
              </p>
              <button type="submit" class="pbtn is-main w-full" :disabled="!canSubmit">
                <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
                {{ submitting ? 'Đang hỏi Facebook' : 'Đăng nhập' }}
              </button>
            </template>
          </form>

          <HowTo v-if="mode === 'qr'" title="Cách đăng nhập">
            <li>Bấm <b class="text-white">Hiện mã QR</b>.</li>
            <li>Dùng camera của điện thoại đang vào sẵn nick đó quét mã.</li>
            <li>Điện thoại hỏi mã thì nhập mã hiện cạnh hình.</li>
            <li>Bấm đồng ý đăng nhập rồi chờ vài giây.</li>
            <template #note>
              <p>Nick đã có trong danh sách thì mở nick đó, bấm Đăng nhập lại để giữ đúng proxy.</p>
            </template>
          </HowTo>
          <HowTo v-else title="Để ít bị bắt xác minh">
            <li>
              Lấy đủ cookie bằng tiện ích <b class="text-white">Cookie-Editor</b>: bấm Export, chọn
              JSON.
            </li>
            <li>Lấy xong thì đóng trang, đừng bấm đăng xuất.</li>
            <li>Từ 2 nick trở lên thì mỗi nick nên có proxy riêng, cùng nước với nick.</li>
            <li v-if="!target">
              Lấy cookie ngay trên trình duyệt này thì bấm
              <b class="text-white">Lấy của máy này</b> ở ô User-Agent.
            </li>
            <template #note>
              <p>Có proxy thì cả cookie và token đều đi qua proxy đó.</p>
            </template>
          </HowTo>
        </div>
      </NickBody>
    </template>

    <template v-else-if="acc && entry">
      <PageHead
        :title="acc.name"
        :sub="
          [acc.username && `@${acc.username}`, STATUS[acc.status].label.toLowerCase()]
            .filter(Boolean)
            .join(', ')
        "
        back
        @back="back"
      >
        <template #lead><NickPicture :nick="entry" /></template>
        <button v-if="inbox" type="button" class="pbtn" @click="openInbox">
          <Inbox class="h-4 w-4" /> <span class="max-sm:hidden">Mở tin nhắn</span>
        </button>
        <MoreMenu :items="menu" />
      </PageHead>
      <NickBody>
        <NickCard :nick="entry" line="" :marks="marks" :note="acc.note">
          <template #line>
            <span v-if="acc.username">@{{ acc.username }} · </span>
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1 hover:text-white"
              title="Sao chép mã số"
              @click="copyUid(acc.uid)"
            >
              Mã số {{ acc.uid }} <Copy class="h-3.5 w-3.5" />
            </button>
          </template>
          <button
            type="button"
            class="pbtn"
            :class="acc.status === 'live' ? '' : 'is-main'"
            @click="openLogin(acc)"
          >
            <KeyRound class="h-4 w-4" /> Đăng nhập lại
          </button>
        </NickCard>
        <p
          v-if="acc.lastError"
          class="rounded-2xl px-4 py-3 break-words"
          :class="entry.off ? 'bg-[#a03434]/30 text-[#ffb4a8]' : 'bg-[#8a5d10]/30 text-[#ffd685]'"
        >
          {{ acc.lastError }}
        </p>

        <section class="pcard">
          <InfoRow
            title="Tin nhắn Messenger"
            :sub="
              inbox ? inbox.error || PHASE_LABEL[inbox.phase] : 'Chưa nhận tin nhắn của nick này'
            "
            :tone="
              inbox && ['logged_out', 'error'].includes(inbox.phase)
                ? 'bad'
                : inbox?.phase === 'connected'
                  ? 'good'
                  : 'dim'
            "
          >
            <Loader2 v-if="messenger.busy[acc.id]" class="h-5 w-5 animate-spin" />
            <template v-else>
              <button
                v-if="inbox && ['logged_out', 'error'].includes(inbox.phase)"
                type="button"
                class="pbtn is-main"
                @click="enable(acc.id)"
              >
                Nối lại
              </button>
              <button
                v-if="inbox && !inbox.history && messenger.pinFor !== acc.id"
                type="button"
                class="pbtn"
                @click="messenger.pinFor = acc.id"
              >
                Đọc tin mã hoá cũ
              </button>
              <SwitchToggle
                :model-value="Boolean(inbox)"
                label="Nhận tin nhắn của nick này"
                :disabled="messenger.loadState !== 'ready'"
                @update:model-value="$event ? enable(acc.id) : disable(acc.id)"
              />
            </template>
            <template v-if="inbox && !inbox.history && messenger.pinFor === acc.id" #more>
              <MessengerPin :id="acc.id" />
            </template>
          </InfoRow>
          <InfoRow
            v-if="acc.hasCookie"
            title="Trang Facebook của nick"
            :sub="
              managedPagesOf(acc.id)
                ? `Đã lấy ${managedPagesOf(acc.id)} Trang. Mở mục Trang và kết nối để bật dùng.`
                : 'Lấy danh sách Trang nick này quản lý mà không cần API'
            "
          >
            <button
              type="button"
              class="pbtn"
              :disabled="Boolean(busy[acc.id]) || acc.status !== 'live'"
              @click="importPages(acc)"
            >
              <Loader2 v-if="busy[acc.id] === 'pages'" class="h-4 w-4 animate-spin" />
              <Flag v-else class="h-4 w-4" />
              {{ managedPagesOf(acc.id) ? 'Cập nhật Trang' : 'Lấy Trang' }}
            </button>
          </InfoRow>
          <InfoRow
            title="Kiểm tra nick"
            :sub="
              acc.lastCheckedAt
                ? `Kiểm tra lần cuối ${formatRelativeTime(acc.lastCheckedAt).toLowerCase()}`
                : 'Chưa kiểm tra lần nào'
            "
          >
            <button
              type="button"
              class="pbtn"
              :disabled="Boolean(busy[acc.id])"
              @click="check(acc)"
            >
              <RefreshCw class="h-4 w-4" :class="busy[acc.id] === 'check' ? 'animate-spin' : ''" />
              Kiểm tra
            </button>
          </InfoRow>
          <InfoRow
            title="Proxy"
            :sub="
              acc.proxyEnabled
                ? acc.proxySummary
                : personal.directIpCount > 1
                  ? `${personal.directIpCount} nick đang dùng chung một mạng, dễ bị Facebook bắt xác minh cùng lúc`
                  : 'Đang dùng chung mạng của điện thoại'
            "
            :tone="!acc.proxyEnabled && personal.directIpCount > 1 ? 'wait' : 'dim'"
          >
            <button type="button" class="pbtn" @click="editing = true">
              <Globe class="h-4 w-4" /> {{ acc.proxyEnabled ? 'Đổi proxy' : 'Gắn proxy' }}
            </button>
          </InfoRow>
          <InfoRow title="Ghi chú và trình duyệt giả làm" :sub="acc.note || 'Chưa ghi gì'">
            <button type="button" class="pbtn" @click="editing = true">
              <Pencil class="h-4 w-4" /> Sửa
            </button>
          </InfoRow>
        </section>

        <section class="pcard">
          <InfoRow
            title="Cookie"
            :sub="
              !acc.hasCookie
                ? 'Chưa có'
                : acc.missingDeviceCookies?.length
                  ? `Đang dùng, thiếu ${acc.missingDeviceCookies.join(', ')}. Nên đăng nhập lại bằng cookie đủ.`
                  : 'Đang dùng, đủ thông tin'
            "
            :tone="acc.hasCookie && acc.missingDeviceCookies?.length ? 'wait' : 'dim'"
          >
            <button
              v-if="acc.hasCookie && acc.hasToken"
              type="button"
              class="pbtn"
              :disabled="Boolean(busy[acc.id])"
              @click="clearSecret(acc, 'cookie')"
            >
              Gỡ
            </button>
          </InfoRow>
          <InfoRow
            title="Access Token"
            :sub="
              acc.hasToken
                ? ['Đang dùng', acc.tokenAppName && `của app ${acc.tokenAppName}`]
                    .filter(Boolean)
                    .join(', ')
                : 'Chưa có, không bắt buộc'
            "
          >
            <button
              v-if="acc.hasCookie && acc.hasToken"
              type="button"
              class="pbtn"
              :disabled="Boolean(busy[acc.id])"
              @click="clearSecret(acc, 'token')"
            >
              Gỡ
            </button>
          </InfoRow>
        </section>

        <div class="flex justify-end">
          <button
            type="button"
            class="pbtn is-bad"
            :disabled="Boolean(busy[acc.id])"
            @click="remove(acc)"
          >
            <Loader2 v-if="busy[acc.id] === 'delete'" class="h-4 w-4 animate-spin" />
            <Trash2 v-else class="h-4 w-4" /> Xoá khỏi app
          </button>
        </div>
      </NickBody>
      <NickNoteDialog
        v-if="editing"
        :key="acc.id"
        :name="acc.name"
        :note="acc.note"
        :proxy-summary="acc.proxyEnabled ? acc.proxySummary : ''"
        :saved="{ id: acc.id, username: acc.proxyUsername }"
        :user-agent="acc.userAgent || ''"
        :save="save"
        @close="editing = false"
      />
    </template>
  </PageColumns>
</template>
