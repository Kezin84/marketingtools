<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  AlertTriangle,
  Archive,
  Ban,
  BellOff,
  CheckCheck,
  Flag,
  Loader2,
  MoreHorizontal,
  Pin,
  RefreshCw,
  Search,
  SlidersHorizontal,
  UserCog,
} from 'lucide-vue-next';
import CustomerChips from '@/components/crm/CustomerChips.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookConversationMenu from '@/components/facebook/FacebookConversationMenu.vue';
import MessengerChatRow from '@/components/facebook/MessengerChatRow.vue';
import { crmConvId } from '@/utils/crmTarget';
import { useFacebookInbox } from '@/utils/facebookInbox';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useLayoutStore } from '@/stores/layout';
import { useMessengerStore, type MessengerRow } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { facebookPagePicture, type FacebookConversation } from '@/utils/facebookApi';
import { messengerPreview } from '@/utils/messengerApi';
import { timeAgo } from '@/utils/clock';
import { useHoverIntent } from '@/utils/hoverIntent';
import { plainName } from '@/utils/plainName';
import { formatDateTimeVN } from '@/utils/time';

defineEmits<{ manage: [] }>();

const fb = useFacebookStore();
const messenger = useMessengerStore();
/** Sắp bấm vào thì tải sẵn tin */
const hover = useHoverIntent<FacebookConversation>((c) => void fb.warm(c));
const { scope, showPages, showNicks } = useFacebookInbox();
const layoutStore = useLayoutStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const search = ref('');
type Tab = 'all' | 'waiting' | 'replied' | 'window' | 'pinned' | 'blocked';
type Folder = 'main' | 'archived' | 'all';
const DAY_MS = 24 * 60 * 60_000;
const TABS: Array<{ id: Tab; label: string; title: string; pageOnly?: boolean }> = [
  { id: 'all', label: 'Tất cả', title: 'Mọi cuộc trò chuyện' },
  {
    id: 'waiting',
    label: 'Chưa rep',
    title: 'Khách đang chờ Trang trả lời và tin nick cá nhân chưa đọc',
  },
  { id: 'replied', label: 'Đã rep', title: 'Đã trả lời hoặc đã đánh dấu xử lý' },
  { id: 'window', label: 'Còn 24h', title: 'Khách nhắn Trang trong 24 giờ qua, Facebook còn cho trả lời', pageOnly: true },
  { id: 'pinned', label: 'Đã ghim', title: 'Khách đã ghim', pageOnly: true },
  { id: 'blocked', label: 'Chặn/Spam', title: 'Khách đã chặn hoặc đã chuyển vào spam', pageOnly: true },
];
const tab = ref<Tab>('all');
const folder = ref<Folder>('main');
const period = ref<'any' | 'today' | '7' | '30' | 'older'>('any');
const sort = ref<'newest' | 'oldest'>('newest');
const moreOpen = ref(false);
const extraOn = computed(() => period.value !== 'any' || sort.value !== 'newest');
const filtering = computed(() => tab.value !== 'all' || period.value !== 'any');
const menu = ref<InstanceType<typeof FacebookConversationMenu> | null>(null);

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

// Ghim, lưu trữ, chặn chỉ có ở tin nhắn Trang, nên xem riêng nick cá nhân thì ẩn các mục đó
const tabs = computed(() => (showPages.value ? TABS : TABS.filter((t) => !t.pageOnly)));
watch(showPages, (on) => {
  if (on) return;
  folder.value = 'main';
  if (!tabs.value.some((t) => t.id === tab.value)) tab.value = 'all';
});

const inPage = computed(() =>
  showPages.value
    ? fb.allConversations.filter(
        (c) => fb.selectedPageId === 'all' || c.pageId === fb.selectedPageId
      )
    : []
);
const nickRows = computed(() =>
  showNicks.value && folder.value !== 'archived'
    ? messenger.rows.filter(
        (r) => messenger.selectedAccount === 'all' || r.account === messenger.selectedAccount
      )
    : []
);
const archived = computed(() => inPage.value.filter((c) => fb.flagsFor(c).archived));
const archivedWaiting = computed(() => archived.value.filter(fb.needsReply).length);
const folderRows = computed(() =>
  folder.value === 'archived'
    ? archived.value
    : folder.value === 'all'
      ? inPage.value
      : inPage.value.filter((c) => !fb.flagsFor(c).archived)
);
const waitingInFolder = computed(
  () =>
    folderRows.value.filter(fb.needsReply).length +
    nickRows.value.filter((r) => r.unread > 0 && !r.muted).length
);

const unseenCount = computed(
  () =>
    folderRows.value.filter(fb.needsReply).length + nickRows.value.filter((r) => r.unread > 0).length
);
const markingAll = ref(false);

async function markAllRead(): Promise<void> {
  const place = { main: 'Bên ngoài', archived: 'Lưu trữ', all: 'Bên ngoài và Lưu trữ' }[folder.value];
  const ok = await confirm.ask({
    title: `Đánh dấu đã xem ${unseenCount.value} cuộc trò chuyện?`,
    message: showPages.value
      ? `Áp dụng cho Trang và nick đang chọn, mục ${place}. Khách của Trang chưa được trả lời cũng ra khỏi mục "Chưa rep".`
      : 'Áp dụng cho nick đang chọn.',
    detail: 'Chỉ xóa số đỏ trên SUPER SONAI, người nhắn không thấy "đã xem". Họ nhắn thêm thì số hiện lại.',
    confirmText: 'Đã xem hết',
  });
  if (!ok || markingAll.value) return;
  markingAll.value = true;
  const jobs = [
    ...folderRows.value.filter(fb.needsReply).map((c) => () => fb.markRead(c, true)),
    ...nickRows.value.filter((r) => r.unread > 0).map((r) => () => messenger.clearUnread(r, true)),
  ];
  const total = jobs.length;
  let failed = 0;
  // Vài lệnh một lúc, đừng dồn hết vào điện thoại
  const next = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) if (!(await job())) failed++;
  };
  await Promise.all([next(), next(), next(), next()]);
  markingAll.value = false;
  if (failed) toast.error(`Còn ${failed}/${total} cuộc trò chuyện chưa đánh dấu được, bấm lại lần nữa`);
  else toast.success(`Đã đánh dấu đã xem ${total} cuộc trò chuyện`);
}

function matchTab(c: FacebookConversation): boolean {
  const f = fb.flagsFor(c);
  switch (tab.value) {
    case 'waiting':
      return fb.needsReply(c);
    case 'replied':
      return !fb.needsReply(c) && !f.blocked && !f.spam;
    case 'window':
      return (
        (c.lastCustomerAt ?? (c.lastFromCustomer ? c.updatedAt : 0)) > Date.now() - DAY_MS &&
        !f.blocked
      );
    case 'pinned':
      return Boolean(f.pinned);
    case 'blocked':
      return Boolean(f.blocked || f.spam);
    default:
      return true;
  }
}

function matchNickTab(r: MessengerRow): boolean {
  if (tab.value === 'waiting') return r.unread > 0;
  if (tab.value === 'replied') return r.last.mine;
  return tab.value === 'all';
}

function matchPeriod(at: number): boolean {
  if (period.value === 'any') return true;
  if (period.value === 'today') return at >= new Date().setHours(0, 0, 0, 0);
  if (period.value === 'older') return at < Date.now() - 30 * DAY_MS;
  return at >= Date.now() - Number(period.value) * DAY_MS;
}

function clearFilters(): void {
  tab.value = 'all';
  period.value = 'any';
  sort.value = 'newest';
}

/** Một dòng là khách của Trang (c) hoặc người nhắn nick cá nhân (r) */
interface ListRow {
  key: string;
  at: number;
  pinned: boolean;
  c?: FacebookConversation;
  r?: MessengerRow;
}

const visible = computed(() => {
  const q = normalize(search.value.trim());
  // Đang tìm ở ngoài thì tìm cả trong mục lưu trữ
  const source = q && folder.value === 'main' ? inPage.value : folderRows.value;
  const rows: ListRow[] = [];
  for (const c of source) {
    if (!matchTab(c) || !matchPeriod(c.updatedAt)) continue;
    if (q && !normalize(`${c.customerName} ${c.lastText}`).includes(q)) continue;
    rows.push({ key: c.id, at: c.updatedAt, pinned: Boolean(fb.flagsFor(c).pinned), c });
  }
  for (const r of nickRows.value) {
    if (!matchNickTab(r) || !matchPeriod(r.last.ts)) continue;
    if (q && !normalize(`${r.name} ${messengerPreview(r.last)}`).includes(q)) continue;
    rows.push({ key: `${r.account}|${r.id}`, at: r.last.ts, pinned: false, r });
  }
  return sort.value === 'oldest'
    ? rows.sort((a, b) => a.at - b.at)
    : rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at);
});

const LONG_PRESS_MS = 420;
let pressTimer: number | null = null;
let pressAt = { x: 0, y: 0 };
let ignoreClickUntil = 0;

function cancelPress(): void {
  if (pressTimer) window.clearTimeout(pressTimer);
  pressTimer = null;
}
function onTouchStart(e: TouchEvent, c: FacebookConversation): void {
  cancelPress();
  const t = e.touches[0];
  if (!t) return;
  pressAt = { x: t.clientX, y: t.clientY };
  pressTimer = window.setTimeout(() => {
    pressTimer = null;
    ignoreClickUntil = Date.now() + 450;
    navigator.vibrate?.(15);
    menu.value?.open(c, pressAt.x, pressAt.y);
  }, LONG_PRESS_MS);
}
function onTouchMove(e: TouchEvent): void {
  const t = e.touches[0];
  if (t && Math.hypot(t.clientX - pressAt.x, t.clientY - pressAt.y) > 10) cancelPress();
}
function onRowClick(c: FacebookConversation): void {
  if (Date.now() >= ignoreClickUntil) fb.select(c.id);
}
function openFromDots(e: MouseEvent, c: FacebookConversation): void {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  menu.value?.open(c, r.right + 6, r.top);
}
onBeforeUnmount(cancelPress);

const slowSeconds = computed(() => Math.max(0, ...Object.values(fb.slowPages)));

const loading = computed(
  () =>
    (showPages.value && fb.listLoading && fb.allConversations.length === 0) ||
    (showNicks.value &&
      messenger.enabledIds.some((id) =>
        ['starting', 'connecting'].includes(messenger.states[id].phase)
      ))
);
const nickTroubles = computed(() =>
  messenger.enabledIds
    .filter((id) => ['logged_out', 'error'].includes(messenger.states[id].phase))
    .map((id) => ({ id, name: messenger.nickName(id), error: messenger.states[id].error }))
);
/** Trang hỏng mà vẫn còn nick cá nhân dùng được thì chỉ báo ở đây, không che cả hộp thư */
const pagesTrouble = computed(() => {
  if (fb.status?.connected && fb.status.needsReconnect) {
    return 'Facebook đã hủy phiên kết nối. Bấm để đăng nhập lại.';
  }
  return fb.loadState === 'error' ? fb.loadError : '';
});

const errorRows = computed(() =>
  fb.enabledPages
    .filter((p) => fb.pageErrors[p.id])
    .map((p) => ({ id: p.id, name: p.name, error: fb.pageErrors[p.id] }))
);
</script>

<template>
  <section class="flex h-full min-h-0 w-full flex-col bg-slate-900/60">
    <header class="shrink-0 space-y-2.5 border-b border-slate-800/80 p-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-1.5">
          <button
            v-if="layoutStore.accountRailHidden"
            type="button"
            class="hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300 lg:inline-flex"
            title="Mở lại cột Trang và nick"
            aria-label="Mở lại cột Trang và nick"
            @click="layoutStore.accountRailHidden = false"
          >
            <Flag class="h-3.5 w-3.5" />
          </button>
          <h2 class="truncate text-sm font-bold text-white">Hộp thư Facebook</h2>
        </div>
        <button
          type="button"
          :disabled="markingAll || unseenCount === 0"
          class="ml-auto flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-700/80 px-2 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300 disabled:pointer-events-none disabled:opacity-40"
          title="Đánh dấu đã xem mọi cuộc trò chuyện trong mục này"
          @click="markAllRead"
        >
          <Loader2 v-if="markingAll" class="h-3.5 w-3.5 animate-spin" />
          <CheckCheck v-else class="h-3.5 w-3.5" />
          Đã xem hết
        </button>
        <button
          type="button"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
          title="Bật, tắt nick cá nhân và nhập mã PIN"
          aria-label="Bật, tắt nick cá nhân và nhập mã PIN"
          @click="$emit('manage')"
        >
          <UserCog class="h-4 w-4" />
        </button>
        <button
          v-if="showPages"
          type="button"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
          title="Tải lại danh sách"
          aria-label="Tải lại danh sách"
          @click="fb.refreshList()"
        >
          <RefreshCw class="h-4 w-4" :class="fb.listLoading ? 'animate-spin' : ''" />
        </button>
      </div>
      <select
        v-model="scope"
        aria-label="Chọn Trang hoặc nick"
        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-[13px] text-slate-100 outline-none focus:border-blue-500"
        :class="layoutStore.accountRailHidden ? '' : 'lg:hidden'"
      >
        <option value="all">Tất cả Trang và nick</option>
        <optgroup v-if="fb.enabledPages.length" label="Trang">
          <option v-for="p in fb.enabledPages" :key="p.id" :value="`page:${p.id}`">
            {{ p.name }}
          </option>
        </optgroup>
        <optgroup v-if="messenger.enabledIds.length" label="Nick cá nhân">
          <option v-for="id in messenger.enabledIds" :key="id" :value="`nick:${id}`">
            {{ messenger.nickName(id) }}
          </option>
        </optgroup>
      </select>
      <div class="flex items-center gap-2">
        <label
          class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 focus-within:border-blue-500"
        >
          <Search class="h-4 w-4 shrink-0 text-slate-500" />
          <input
            v-model="search"
            type="search"
            placeholder="Tìm tên, nội dung..."
            class="w-full min-w-0 bg-transparent text-[13px] text-slate-100 outline-none placeholder:text-slate-500"
          />
        </label>
        <button
          type="button"
          class="relative flex w-9 shrink-0 items-center justify-center self-stretch rounded-xl border transition"
          :class="
            moreOpen || extraOn
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
              : 'border-slate-700 text-slate-300 hover:bg-slate-800'
          "
          title="Lọc theo thời gian, sắp xếp"
          aria-label="Lọc theo thời gian, sắp xếp"
          :aria-expanded="moreOpen"
          @click="moreOpen = !moreOpen"
        >
          <SlidersHorizontal class="h-4 w-4" />
          <span v-if="extraOn" class="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-sky-400" />
        </button>
      </div>
      <div v-if="moreOpen" class="grid grid-cols-2 gap-2">
        <select
          v-model="period"
          aria-label="Thời gian"
          class="min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
        >
          <option value="any">Mọi thời gian</option>
          <option value="today">Hôm nay</option>
          <option value="7">7 ngày qua</option>
          <option value="30">30 ngày qua</option>
          <option value="older">Cũ hơn 30 ngày</option>
        </select>
        <select
          v-model="sort"
          aria-label="Sắp xếp"
          class="min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
        >
          <option value="newest">Mới nhất trước</option>
          <option value="oldest">Cũ nhất trước</option>
        </select>
      </div>

      <div
        v-if="showPages"
        class="grid grid-cols-3 gap-1 rounded-xl bg-slate-950/80 p-1 text-[11px] font-semibold"
      >
        <button
          v-for="f in [
            { id: 'main', label: 'Bên ngoài' },
            { id: 'archived', label: 'Lưu trữ' },
            { id: 'all', label: 'Tất cả' },
          ]"
          :key="f.id"
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1 transition"
          :class="
            folder === f.id
              ? 'bg-slate-800 text-white shadow'
              : 'text-slate-400 hover:text-slate-200'
          "
          :aria-pressed="folder === f.id"
          @click="folder = f.id as Folder"
        >
          <Archive v-if="f.id === 'archived'" class="h-3 w-3" />
          {{ f.label }}
          <span
            v-if="f.id === 'archived' && archived.length"
            class="rounded-full px-1.5 text-[10px]"
            :class="archivedWaiting ? 'bg-sky-500 text-white' : 'bg-slate-700 text-slate-200'"
            :title="archivedWaiting ? `${archivedWaiting} khách trong đây đang chờ trả lời` : ''"
          >
            {{ archived.length }}
          </span>
        </button>
      </div>

      <div class="flex flex-wrap gap-1 text-[11px] font-medium">
        <button
          v-for="t in tabs"
          :key="t.id"
          type="button"
          class="shrink-0 rounded-lg px-2.5 py-1 transition"
          :class="
            tab === t.id
              ? 'bg-sky-500 text-white'
              : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
          "
          :title="t.title"
          :aria-pressed="tab === t.id"
          @click="tab = t.id"
        >
          {{ t.label }}{{ t.id === 'waiting' && waitingInFolder ? ` ${waitingInFolder}` : '' }}
        </button>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <p
        v-if="fb.workerOutdated"
        class="m-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5 text-xs text-sky-200"
      >
        Worker trên điện thoại đang chạy bản cũ nên chưa có số tin, thông báo và tin đến ngay. Cài bản
        mới là có.
      </p>
      <p
        v-else-if="slowSeconds"
        class="m-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200"
      >
        Sắp hết lượt gọi Facebook cho phép nên tin mới có thể hiện chậm khoảng
        {{ Math.ceil(slowSeconds / 60) }} phút.
      </p>
      <RouterLink
        v-if="pagesTrouble"
        to="/facebook/pages"
        class="m-2 flex gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" />
        <span class="min-w-0 break-words"><b>Trang:</b> {{ pagesTrouble }}</span>
      </RouterLink>
      <button
        v-for="t in nickTroubles"
        :key="t.id"
        type="button"
        class="m-2 flex w-[calc(100%-1rem)] gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-left text-xs text-amber-200"
        @click="$emit('manage')"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" />
        <span class="min-w-0 break-words"
          ><b>Nick {{ t.name }}:</b> {{ t.error || 'Mất kết nối' }}</span
        >
      </button>
      <div
        v-for="row in errorRows"
        :key="row.id"
        class="m-2 flex gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" />
        <p class="min-w-0 break-words">
          <b>{{ row.name }}:</b> {{ row.error }}
        </p>
      </div>

      <template v-for="{ key, c, r } in visible" :key="key">
        <MessengerChatRow
          v-if="r"
          :row="r"
          :hide-nick="messenger.selectedAccount !== 'all'"
          :online="messenger.isOnline(r.account, r.id)"
          :typing="messenger.isTyping(r.account, r.id)"
        />
        <div
          v-else-if="c"
          class="group relative flex items-center border-b border-slate-800/60 transition select-none"
          :class="fb.activeId === c.id ? 'bg-sky-500/12' : 'hover:bg-slate-800/40'"
          style="-webkit-touch-callout: none"
          @contextmenu.prevent="menu?.open(c, $event.clientX, $event.clientY)"
          @pointerenter="hover.enter($event, c)"
          @pointerleave="hover.leave"
          @touchstart.passive="onTouchStart($event, c)"
          @touchmove.passive="onTouchMove"
          @touchend="cancelPress"
          @touchcancel="cancelPress"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer items-start gap-3 py-3 pl-3.5 text-left lg:pr-3.5"
            @click="onRowClick(c)"
          >
            <FacebookAvatar :src="fb.avatars[c.customerId]" :name="c.customerName" />
            <span class="min-w-0 flex-1">
              <span class="flex items-center justify-between gap-1.5">
                <span class="flex min-w-0 items-center gap-1">
                  <span class="truncate text-[13px] font-semibold text-white">{{ c.customerName }}</span>
                  <Ban
                    v-if="fb.flagsFor(c).blocked"
                    class="h-3 w-3 shrink-0 text-rose-400"
                    aria-label="Đã chặn"
                  />
                  <BellOff
                    v-if="fb.isMuted(c)"
                    class="h-3 w-3 shrink-0 text-slate-400"
                    aria-label="Đang tắt thông báo"
                  />
                  <Pin
                    v-if="fb.flagsFor(c).pinned"
                    class="h-3 w-3 shrink-0 text-sky-400"
                    aria-label="Đã ghim"
                  />
                </span>
                <span
                  class="shrink-0 text-[10px] text-slate-400 transition lg:group-has-[:focus-visible]:opacity-0 lg:group-hover:opacity-0"
                  :title="formatDateTimeVN(c.updatedAt)"
                  >{{ timeAgo(c.updatedAt) }}</span
                >
              </span>
              <span class="mt-1 flex items-center justify-between gap-2">
                <span
                  class="min-w-0 truncate text-xs"
                  :class="c.lastFromCustomer ? 'text-slate-200' : 'text-slate-400'"
                >
                  <span v-if="!c.lastFromCustomer" class="text-sky-400">Bạn: </span>{{ c.lastText }}
                </span>
                <span
                  v-if="fb.flagsFor(c).spam"
                  class="shrink-0 rounded-full bg-slate-700 px-1.5 py-0.5 text-[10px] font-bold text-slate-200"
                >
                  Spam
                </span>
                <span
                  v-else-if="fb.needsReply(c)"
                  class="flex shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                  :class="[
                    fb.waitingLabel(c) ? 'h-[18px] min-w-[18px] px-1.5' : 'h-2.5 w-2.5',
                    fb.isMuted(c) || fb.flagsFor(c).archived ? 'bg-slate-600' : 'bg-red-500',
                  ]"
                  title="Số tin khách chờ trả lời"
                >
                  {{ fb.waitingLabel(c) }}
                </span>
              </span>
              <span class="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-400 empty:hidden">
                <template v-if="fb.selectedPageId === 'all'">
                  <FacebookAvatar :src="facebookPagePicture(c.pageId)" :name="c.pageName" size="tiny" />
                  <span class="truncate" :title="`Trang: ${plainName(c.pageName)}`">
                    {{ plainName(c.pageName) }}
                  </span>
                </template>
                <CustomerChips :conv-id="crmConvId('page', c.pageId, `${c.id}:${c.customerId}`)" />
              </span>
            </span>
          </button>
          <button
            v-if="fb.needsReply(c)"
            type="button"
            class="flex h-9 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-emerald-300 transition hover:bg-slate-700 lg:absolute lg:top-2 lg:right-9 lg:h-6 lg:w-7 lg:bg-slate-800 lg:opacity-0 lg:group-has-[:focus-visible]:opacity-100 lg:group-hover:opacity-100"
            title="Đánh dấu đã xem, khách không biết"
            :aria-label="`Đánh dấu đã xem ${c.customerName}`"
            @click="fb.markRead(c)"
          >
            <CheckCheck class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="mr-1 flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-700 hover:text-white lg:absolute lg:top-2 lg:right-1.5 lg:mr-0 lg:h-6 lg:w-7 lg:opacity-0 lg:group-has-[:focus-visible]:opacity-100 lg:group-hover:opacity-100"
            title="Tuỳ chọn (hoặc chuột phải)"
            :aria-label="`Tuỳ chọn cho ${c.customerName}`"
            @click="openFromDots($event, c)"
          >
            <MoreHorizontal class="h-4 w-4" />
          </button>
        </div>
      </template>

      <p v-if="visible.length === 0" class="p-6 text-center text-xs text-slate-400">
        {{
          loading
            ? 'Đang tải tin nhắn...'
            : search || filtering
              ? 'Không có cuộc trò chuyện nào khớp trong số đã tải.'
              : folder === 'archived'
                ? 'Mục lưu trữ đang trống.'
                : 'Chưa có tin nhắn nào.'
        }}
        <button
          v-if="filtering"
          type="button"
          class="mx-auto mt-2 block font-semibold text-sky-300 hover:underline"
          @click="clearFilters"
        >
          Bỏ lọc
        </button>
      </p>

      <button
        v-if="showPages && fb.canLoadMore"
        type="button"
        :disabled="fb.loadingMore"
        class="flex w-full items-center justify-center gap-2 p-3 text-xs font-semibold text-blue-300 hover:bg-slate-800/50 disabled:opacity-60"
        @click="fb.loadMore()"
      >
        <Loader2 v-if="fb.loadingMore" class="h-4 w-4 animate-spin" />
        Tải thêm cuộc trò chuyện cũ
      </button>
    </div>
    <FacebookConversationMenu ref="menu" />
  </section>
</template>
