<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Ban,
  BellOff,
  CheckCheck,
  Loader2,
  MoreHorizontal,
  Layers,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  UserCog,
} from 'lucide-vue-next';
import CustomerChips from '@/components/crm/CustomerChips.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookConversationMenu from '@/components/facebook/FacebookConversationMenu.vue';
import MessengerChatRow from '@/components/facebook/MessengerChatRow.vue';
import ListChips from '@/components/inbox/ListChips.vue';
import ListHead from '@/components/inbox/ListHead.vue';
import TagStrip from '@/components/inbox/TagStrip.vue';
import { useCrmFilter } from '@/utils/crmFilter';
import { crmConvId } from '@/utils/crmTarget';
import { useFacebookInbox } from '@/utils/facebookInbox';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useMessengerStore, type MessengerRow } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { facebookPagePicture, type FacebookConversation } from '@/utils/facebookApi';
import { foldText, type ListChip } from '@/utils/listChips';
import { messengerPreview, PHASE_LABEL } from '@/utils/messengerApi';
import type { MoreItem } from '@/utils/moreMenu';
import { phaseNickState } from '@/utils/nickState';
import { timeAgo } from '@/utils/clock';
import { useHoverIntent } from '@/utils/hoverIntent';
import { plainName } from '@/utils/plainName';
import { useRevealChat } from '@/utils/revealChat';
import { formatDateTimeVN } from '@/utils/time';

const emit = defineEmits<{ manage: [] }>();

const fb = useFacebookStore();
const messenger = useMessengerStore();
/** Sắp bấm vào thì tải sẵn tin */
const hover = useHoverIntent<FacebookConversation>((c) => void fb.warm(c));
const { showPages, showNicks } = useFacebookInbox();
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
const filtering = computed(
  () => tab.value !== 'all' || period.value !== 'any' || crmFilter.on.value
);
const convId = (c: FacebookConversation): string =>
  crmConvId('page', c.pageId, `${c.id}:${c.customerId}`);
const nickConvId = (r: MessengerRow): string => crmConvId('messenger', r.account, r.id);
const crmFilter = useCrmFilter(() => [
  ...folderRows.value.map(convId),
  ...nickRows.value.map(nickConvId),
]);
const crmTag = crmFilter.tag;
const selectCls =
  'h-9 min-w-0 cursor-pointer rounded-full border-0 bg-[#0e1621] px-3 text-[13px] text-slate-100 outline-none focus:ring-1 focus:ring-(--chat-accent)';
const menu = ref<InstanceType<typeof FacebookConversationMenu> | null>(null);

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
  const place = { main: 'bên ngoài', archived: 'Lưu trữ', all: 'bên ngoài và Lưu trữ' }[folder.value];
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
  crmFilter.clear();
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
  const q = foldText(search.value.trim());
  // Đang tìm ở ngoài thì tìm cả trong mục lưu trữ
  const source = q && folder.value === 'main' ? inPage.value : folderRows.value;
  const rows: ListRow[] = [];
  for (const c of source) {
    if (!matchTab(c) || !matchPeriod(c.updatedAt) || !crmFilter.matches(convId(c))) continue;
    if (q && !foldText(`${c.customerName} ${c.lastText} ${crmFilter.text(convId(c))}`).includes(q)) continue;
    rows.push({ key: c.id, at: c.updatedAt, pinned: Boolean(fb.flagsFor(c).pinned), c });
  }
  for (const r of nickRows.value) {
    if (!matchNickTab(r) || !matchPeriod(r.last.ts) || !crmFilter.matches(nickConvId(r))) continue;
    if (q && !foldText(`${r.name} ${messengerPreview(r.last)} ${crmFilter.text(nickConvId(r))}`).includes(q)) continue;
    rows.push({ key: `${r.account}|${r.id}`, at: r.last.ts, pinned: false, r });
  }
  return sort.value === 'oldest'
    ? rows.sort((a, b) => a.at - b.at)
    : rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at);
});

const listBox = ref<HTMLElement | null>(null);
useRevealChat(listBox, {
  platforms: ['page', 'messenger'],
  show: (t) => {
    const conv = t.platform === 'page' && fb.allConversations.find((c) => c.id === t.chat);
    folder.value = conv && fb.flagsFor(conv).archived ? 'archived' : 'main';
    tab.value = 'all';
    period.value = 'any';
    search.value = '';
    crmFilter.clear();
  },
  ready: (t) =>
    t.platform === 'page'
      ? fb.activeId === t.chat
      : messenger.activeKey === `${t.account}|${t.chat}`,
});

const head = computed(() => {
  const n = waitingInFolder.value;
  const sub = n ? `${n} cuộc chưa trả lời` : 'Đã trả lời hết';
  if (folder.value === 'archived') return { title: 'Lưu trữ', sub };
  if (messenger.selectedAccount !== 'all') {
    const phase = messenger.states[messenger.selectedAccount]?.phase;
    return {
      title: messenger.nickName(messenger.selectedAccount),
      sub: phase && phaseNickState(phase).off ? PHASE_LABEL[phase] : sub,
    };
  }
  const page = fb.enabledPages.find((p) => p.id === fb.selectedPageId);
  return { title: page?.name || 'Tin nhắn', sub: page && fb.pageErrors[page.id] ? 'Đang lỗi' : sub };
});
const chips = computed<ListChip[]>(() => [
  ...tabs.value.map((t) => ({
    id: t.id,
    label: t.label,
    title: t.title,
    on: tab.value === t.id,
    count: t.id === 'waiting' ? waitingInFolder.value : 0,
  })),
  ...crmFilter.chips.value,
]);
function pickChip(id: string): void {
  if (!crmFilter.pick(id)) tab.value = id as Tab;
}
const headMenu = computed<MoreItem[]>(() => [
  {
    label: 'Đã xem hết',
    icon: CheckCheck,
    title: 'Đánh dấu đã xem mọi cuộc trò chuyện trong mục này',
    disabled: markingAll.value || unseenCount.value === 0,
    run: markAllRead,
  },
  ...(showPages.value
    ? [
        {
          label: 'Mục lưu trữ',
          icon: Archive,
          on: folder.value === 'archived',
          run: () => {
            folder.value = folder.value === 'archived' ? 'main' : 'archived';
          },
        },
        {
          label: 'Hiện chung cả lưu trữ',
          icon: Layers,
          on: folder.value === 'all',
          run: () => {
            folder.value = folder.value === 'all' ? 'main' : 'all';
          },
        },
      ]
    : []),
  {
    label: 'Bật, tắt nick cá nhân',
    icon: UserCog,
    title: 'Bật, tắt nick cá nhân và nhập mã PIN',
    run: () => emit('manage'),
  },
]);

const LONG_PRESS_MS = 420;
let pressTimer: number | null = null;
let pressAt = { x: 0, y: 0 };
let ignoreClickUntil = 0;
let longPressed = false;

function cancelPress(): void {
  if (pressTimer) window.clearTimeout(pressTimer);
  pressTimer = null;
}
/** Nhả tay sau khi nhấn giữ: chặn cú bấm đi kèm, không thì bảng vừa mở đã đóng */
function onTouchEnd(e: TouchEvent): void {
  cancelPress();
  if (longPressed && e.cancelable) e.preventDefault();
  longPressed = false;
}
function onTouchStart(e: TouchEvent, c: FacebookConversation): void {
  cancelPress();
  longPressed = false;
  const t = e.touches[0];
  if (!t) return;
  pressAt = { x: t.clientX, y: t.clientY };
  pressTimer = window.setTimeout(() => {
    pressTimer = null;
    longPressed = true;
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
  <section class="flex h-full min-h-0 w-full min-w-0 flex-col border-r border-black/30 bg-[#17212b]">
    <ListHead v-model:search="search" :title="head.title" :sub="head.sub" :menu="headMenu" rail>
      <template v-if="folder === 'archived'" #lead>
        <button
          type="button"
          class="icon-btn mr-1 -ml-2.5"
          title="Quay lại danh sách"
          aria-label="Quay lại danh sách"
          @click="folder = 'main'"
        >
          <ArrowLeft class="h-5 w-5" />
        </button>
      </template>
      <template #actions>
        <button
          v-if="showPages"
          type="button"
          class="icon-btn"
          title="Tải lại danh sách"
          aria-label="Tải lại danh sách"
          @click="fb.refreshList()"
        >
          <RefreshCw class="h-4.5 w-4.5" :class="fb.listLoading ? 'animate-spin' : ''" />
        </button>
        <button
          type="button"
          class="icon-btn"
          :class="moreOpen || extraOn ? 'is-on' : ''"
          title="Lọc theo thời gian, sắp xếp"
          aria-label="Lọc theo thời gian, sắp xếp"
          :aria-expanded="moreOpen"
          @click="moreOpen = !moreOpen"
        >
          <SlidersHorizontal class="h-4.5 w-4.5" />
        </button>
      </template>
      <div v-if="moreOpen" class="grid grid-cols-2 gap-2 px-3 pb-2.5">
        <select v-model="period" aria-label="Thời gian" :class="selectCls">
          <option value="any">Mọi thời gian</option>
          <option value="today">Hôm nay</option>
          <option value="7">7 ngày qua</option>
          <option value="30">30 ngày qua</option>
          <option value="older">Cũ hơn 30 ngày</option>
        </select>
        <select v-model="sort" aria-label="Sắp xếp" :class="selectCls">
          <option value="newest">Mới nhất trước</option>
          <option value="oldest">Cũ nhất trước</option>
        </select>
      </div>
      <ListChips :chips="chips" @pick="pickChip" />
      <TagStrip v-if="crmFilter.tagsOpen.value" v-model="crmTag" />
    </ListHead>

    <div ref="listBox" class="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      <p
        v-if="fb.workerOutdated"
        class="mb-2 rounded-xl bg-sky-500/12 p-2.5 text-xs text-sky-200"
      >
        Điện thoại đang chạy bản cũ nên chưa có số tin, thông báo và tin đến ngay. Cài bản
        mới là có.
      </p>
      <p
        v-else-if="slowSeconds"
        class="mb-2 rounded-xl bg-amber-500/12 p-2.5 text-xs text-amber-200"
      >
        Sắp hết lượt gọi Facebook cho phép nên tin mới có thể hiện chậm khoảng
        {{ Math.ceil(slowSeconds / 60) }} phút.
      </p>
      <RouterLink
        v-if="pagesTrouble"
        to="/facebook/pages"
        class="mb-2 flex gap-2 rounded-xl bg-amber-500/12 p-2.5 text-xs text-amber-200"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" />
        <span class="min-w-0 break-words"><b>Trang:</b> {{ pagesTrouble }}</span>
      </RouterLink>
      <button
        v-for="t in nickTroubles"
        :key="t.id"
        type="button"
        class="mb-2 flex w-full cursor-pointer gap-2 rounded-xl bg-amber-500/12 p-2.5 text-left text-xs text-amber-200"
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
        class="mb-2 flex gap-2 rounded-xl bg-amber-500/12 p-2.5 text-xs text-amber-200"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" />
        <p class="min-w-0 break-words">
          <b>{{ row.name }}:</b> {{ row.error }}
        </p>
      </div>

      <button
        v-if="archived.length && folder === 'main' && !search && tab === 'all' && !crmFilter.on.value"
        type="button"
        class="side-row flex w-full items-center gap-3 px-2.5 py-[9px]"
        @click="folder = 'archived'"
      >
        <span
          class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#3a4a5a] text-white"
        >
          <Archive class="h-5 w-5" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block text-[14.5px] font-semibold">Lưu trữ</span>
          <span class="mt-0.5 block truncate text-[13.5px] text-(--dim)"
            >{{ archived.length }} cuộc trò chuyện</span
          >
        </span>
        <span
          v-if="archivedWaiting"
          class="count is-mute"
          :title="`${archivedWaiting} khách trong đây đang chờ trả lời`"
          >{{ archivedWaiting }}</span
        >
      </button>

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
          data-chat="page"
          class="side-row group relative flex items-center select-none"
          :class="fb.activeId === c.id ? 'is-on' : ''"
          style="-webkit-touch-callout: none"
          @contextmenu.prevent="menu?.open(c, $event.clientX, $event.clientY)"
          @pointerenter="hover.enter($event, c)"
          @pointerleave="hover.leave"
          @touchstart.passive="onTouchStart($event, c)"
          @touchmove.passive="onTouchMove"
          @touchend="onTouchEnd"
          @touchcancel="cancelPress"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-2.5 py-[9px] text-left"
            @click="onRowClick(c)"
          >
            <FacebookAvatar :src="fb.avatars[c.customerId]" :name="c.customerName" size="lg" />
            <span class="min-w-0 flex-1">
              <span class="flex items-center justify-between gap-1.5">
                <span class="flex min-w-0 items-center gap-1">
                  <span class="truncate text-[14.5px] font-semibold">{{ c.customerName }}</span>
                  <Ban
                    v-if="fb.flagsFor(c).blocked"
                    class="h-3 w-3 shrink-0 text-rose-400"
                    aria-label="Đã chặn"
                  />
                  <BellOff
                    v-if="fb.isMuted(c)"
                    class="h-3 w-3 shrink-0 text-(--dim)"
                    aria-label="Đang tắt thông báo"
                  />
                  <Pin
                    v-if="fb.flagsFor(c).pinned"
                    class="h-3 w-3 shrink-0 text-(--hi)"
                    aria-label="Đã ghim"
                  />
                </span>
                <span
                  class="mr-6 shrink-0 text-xs text-(--dim) transition lg:mr-0 lg:group-has-[:focus-visible]:opacity-0 lg:group-hover:opacity-0"
                  :title="formatDateTimeVN(c.updatedAt)"
                  >{{ timeAgo(c.updatedAt) }}</span
                >
              </span>
              <span class="mt-0.5 flex min-h-[22px] items-center justify-between gap-2">
                <span
                  class="min-w-0 flex-1 truncate text-[13.5px]"
                  :class="c.lastFromCustomer ? 'text-[#dbe4ec]' : 'text-(--dim)'"
                >
                  <span v-if="!c.lastFromCustomer" class="text-(--hi)">Bạn: </span>{{ c.lastText }}
                </span>
                <CustomerChips v-if="fb.selectedPageId !== 'all'" :conv-id="convId(c)" />
                <span
                  v-if="fb.flagsFor(c).spam"
                  class="side-chip shrink-0 rounded-full bg-slate-700 px-2 py-0.5 text-[11px] leading-4 font-semibold text-slate-200"
                >
                  Spam
                </span>
                <span
                  v-else-if="fb.needsReply(c) && !fb.isUnseen(c)"
                  class="count is-dot is-mute"
                  title="Đã xem, chưa trả lời"
                />
                <span
                  v-else-if="fb.needsReply(c)"
                  class="count"
                  :class="[
                    fb.waitingLabel(c) ? '' : 'is-dot',
                    fb.isMuted(c) || fb.flagsFor(c).archived ? 'is-mute' : '',
                  ]"
                  title="Số tin khách chờ trả lời"
                >
                  {{ fb.waitingLabel(c) }}
                </span>
              </span>
              <span
                v-if="fb.selectedPageId === 'all'"
                class="mt-0.5 flex items-center gap-1.5 text-xs text-(--dim)"
              >
                <FacebookAvatar :src="facebookPagePicture(c.pageId)" :name="c.pageName" size="tiny" />
                <span class="truncate" :title="`Trang: ${plainName(c.pageName)}`">
                  {{ plainName(c.pageName) }}
                </span>
                <CustomerChips :conv-id="convId(c)" />
              </span>
            </span>
          </button>
          <button
            v-if="fb.needsReply(c)"
            type="button"
            class="absolute top-2 right-9 hidden h-6 w-7 cursor-pointer items-center justify-center rounded-lg bg-(--row-bg) text-(--hi) opacity-0 transition hover:brightness-125 lg:flex lg:group-has-[:focus-visible]:opacity-100 lg:group-hover:opacity-100"
            title="Đánh dấu đã xem, khách không biết"
            :aria-label="`Đánh dấu đã xem ${c.customerName}`"
            @click="fb.markRead(c)"
          >
            <CheckCheck class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="absolute top-0.5 right-0.5 flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-(--dim) transition hover:text-white lg:top-2 lg:right-1.5 lg:h-6 lg:w-7 lg:bg-(--row-bg) lg:opacity-0 lg:group-has-[:focus-visible]:opacity-100 lg:group-hover:opacity-100"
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
