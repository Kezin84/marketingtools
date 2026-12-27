<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  AtSign,
  Ban,
  Bell,
  BellOff,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronRight,
  Eraser,
  Eye,
  EyeOff,
  Info,
  SquarePen,
  Layers,
  Loader2,
  LogOut,
  Mail,
  Megaphone,
  MessageCircle,
  MoreHorizontal,
  PanelLeftClose,
  Pin,
  PinOff,
  Tag,
  Trash2,
  User,
  UserPlus,
  X,
} from 'lucide-vue-next';
import ActiveBadge from '@/components/common/ActiveBadge.vue';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import CustomerChips from '@/components/crm/CustomerChips.vue';
import ChatTypeIcon from '@/components/common/ChatTypeIcon.vue';
import ReadTicks from '@/components/common/ReadTicks.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ListChips from '@/components/inbox/ListChips.vue';
import ListHead from '@/components/inbox/ListHead.vue';
import TagStrip from '@/components/inbox/TagStrip.vue';
import TagBroadcastModal from '@/components/inbox/TagBroadcastModal.vue';
import TelegramProfileModal from '@/components/inbox/TelegramProfileModal.vue';
import { fetchBatchOutboxReadStatus } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useCrmStore } from '@/stores/crm';
import { useInboxStore } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { useTelegramPresenceStore } from '@/stores/telegramPresence';
import { useToastStore } from '@/stores/toast';
import type { ConversationDoc, CrmReminderDoc, MessageReaderItem, OutboxReadStatusItem } from '@/types';
import { crmPlatformOf } from '@/utils/crmTarget';
import { dispatchWorkerCommand } from '@/utils/commands';
import { parseSingleTargetInput } from '@/utils/targetParser';
import { timeAgo } from '@/utils/clock';
import type { ListChip } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import { telegramNickState } from '@/utils/nickState';
import { plainName } from '@/utils/plainName';
import { formatDateTimeVN } from '@/utils/time';

const props = withDefaults(
  defineProps<{
    selectedAccountId?: string;
  }>(),
  {
    selectedAccountId: 'all',
  }
);

const router = useRouter();
const inboxStore = useInboxStore();
const accountsStore = useAccountsStore();
const crmStore = useCrmStore();
const confirmModal = useConfirmStore();
const layoutStore = useLayoutStore();
const toast = useToastStore();
const presence = useTelegramPresenceStore();

const search = ref('');
const folderView = ref<'main' | 'archived' | 'all'>('main');
const activeTab = ref<'all' | 'unread' | 'dm' | 'mention_reply' | 'group'>('all');
const activeTagFilter = ref<string>('all'); // 'all' | '__reminders__' | tagId
const showTagFilterBar = ref(false);
/** Mã nhãn đang lọc, rỗng = không lọc theo nhãn */
const tagFilter = computed({
  get: () =>
    activeTagFilter.value === 'all' || activeTagFilter.value === '__reminders__'
      ? ''
      : activeTagFilter.value,
  set: (id: string) => {
    activeTagFilter.value = id || 'all';
  },
});
const reminderOn = computed(() => activeTagFilter.value === '__reminders__');
const showBroadcastModal = ref(false);

const scopedDueReminders = computed<CrmReminderDoc[]>(() =>
  crmStore.dueReminders.filter(
    (r) => crmPlatformOf(r.convId) === 'telegram' && (props.selectedAccountId === 'all' || r.accountId === props.selectedAccountId)
  )
);

const scopedActiveRemindersCount = computed(() =>
  crmStore.activeReminders.filter(
    (r) => crmPlatformOf(r.convId) === 'telegram' && (props.selectedAccountId === 'all' || r.accountId === props.selectedAccountId)
  ).length
);

function openReminderConversation(rem: CrmReminderDoc) {
  const fallback: ConversationDoc = {
    id: rem.convId,
    accountId: rem.accountId,
    accountNick: rem.accountNick,
    accountColor: rem.accountColor,
    chatId: rem.chatId,
    chatTitle: rem.chatTitle,
    chatUsername: rem.chatUsername ?? null,
    chatType: rem.chatType,
    category: rem.chatType === 'private' ? 'dm' : 'group',
    archived: false,
    hasPhoto: true,
    lastMessageText: rem.note,
    lastMessageSender: rem.chatTitle,
    lastMessageOut: false,
    lastMessageAt: rem.dueAt,
    unreadCount: 0,
    updatedAt: rem.updatedAt,
  };
  if (!inboxStore.conversations.some((c) => c.id === rem.convId)) {
    inboxStore.upsertLocalConversation(fallback);
  }
  inboxStore.selectConversation(rem.convId);
}

function toggleReminderFilter() {
  if (activeTagFilter.value === '__reminders__') {
    activeTagFilter.value = 'all';
  } else {
    activeTagFilter.value = '__reminders__';
    showTagFilterBar.value = false;
  }
}

const TABS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'unread', label: 'Chưa đọc' },
  { id: 'dm', label: 'Riêng' },
  { id: 'group', label: 'Nhóm' },
  { id: 'mention_reply', label: 'Reply/Tag', title: 'Tin trả lời hoặc nhắc tới mình trong nhóm' },
] as const;
const unreadHere = computed(() =>
  props.selectedAccountId === 'all'
    ? inboxStore.totalUnread
    : inboxStore.unreadByAccount[props.selectedAccountId] || 0
);
const chips = computed<ListChip[]>(() => [
  ...TABS.map((t) => ({ ...t, on: activeTab.value === t.id })),
  {
    id: 'tag',
    label: 'Nhãn',
    icon: Tag,
    on: showTagFilterBar.value || Boolean(tagFilter.value),
    title: 'Lọc theo bước và nhãn của khách',
  },
  {
    id: 'due',
    label: 'Có hẹn',
    icon: AlarmClock,
    on: reminderOn.value,
    count: scopedActiveRemindersCount.value,
    title: 'Khách đang có hẹn nhắc',
  },
]);
function pickChip(id: string) {
  if (id === 'due') toggleReminderFilter();
  else if (id === 'tag') {
    // Đang lọc mà bấm lại thì bỏ lọc và đóng
    showTagFilterBar.value = !(showTagFilterBar.value || tagFilter.value);
    if (!showTagFilterBar.value) tagFilter.value = '';
  } else activeTab.value = id as typeof activeTab.value;
}

const head = computed(() => {
  const n = unreadHere.value;
  const sub = n ? `${n} tin chưa đọc` : 'Đã đọc hết';
  if (folderView.value === 'archived') {
    return { title: 'Archive', sub: `${archivedSummary.value.count} cuộc trò chuyện` };
  }
  const acc = activeAccountMeta.value;
  return acc ? { title: acc.nick, sub: telegramNickState(acc).sub } : { title: 'Tin nhắn', sub };
});
const headMenu = computed<MoreItem[]>(() => [
  {
    label: 'Đã xem hết',
    icon: CheckCheck,
    title: 'Đánh dấu đã xem mọi tin chưa đọc trong mục này',
    disabled: markingAllRead.value,
    run: markAllVisibleRead,
  },
  {
    label: 'Gửi tin khách cũ',
    icon: Megaphone,
    title: 'Gửi tin cho khách cũ theo nhãn',
    run: () => {
      showBroadcastModal.value = true;
    },
  },
  {
    label: 'Mục Archive',
    icon: Archive,
    on: folderView.value === 'archived',
    run: () => {
      folderView.value = folderView.value === 'archived' ? 'main' : 'archived';
    },
  },
  {
    label: 'Hiện chung cả Archive',
    icon: Layers,
    on: folderView.value === 'all',
    run: () => {
      folderView.value = folderView.value === 'all' ? 'main' : 'all';
    },
  },
  ...(layoutStore.isDesktop
    ? [
        {
          label: 'Ẩn danh sách tin nhắn',
          icon: PanelLeftClose,
          title: 'Mở rộng khung chat',
          run: () => {
            layoutStore.inboxListOpen = false;
          },
        },
      ]
    : []),
]);

// On-demand open any dialog from synced dialogs (or direct @username / t.me link)
const showOpenDialogModal = ref(false);
const pickerAccountId = ref('');
const pickerSearch = ref('');
const openingDialogId = ref<string | null>(null);
const openingDirectTarget = ref(false);
const markingAllRead = ref(false);

const directTargetMatch = computed(() => parseSingleTargetInput(pickerSearch.value));

// Native Telegram Conversation Context Menu (PC floating menu + Mobile Bottom Sheet)
const activeMenuConv = ref<ConversationDoc | null>(null);
const convMenuMode = ref<'context' | 'sheet'>('context');
const convMenuPos = ref<{ x: number; y: number }>({ x: 0, y: 0 });
const muteDurationsExpanded = ref(false);
const busyMenuConvId = ref<string | null>(null);
const profileModalOpen = ref(false);
const profileModalAccountId = ref('');
const profileModalTarget = ref('');

let rowLongPressTimer: number | null = null;
let rowLongPressOrigin: { x: number; y: number } | null = null;
let suppressNextRowClickUntil = 0;

function closeConvMenu() {
  activeMenuConv.value = null;
  muteDurationsExpanded.value = false;
}

function isConvForum(conv: ConversationDoc): boolean {
  const list = accountsStore.dialogsByAccount[conv.accountId] || [];
  return Boolean(list.find((d) => d.id === conv.chatId)?.isForum);
}

function getConvWatchInbox(conv: ConversationDoc): boolean {
  const dialogs = accountsStore.dialogsByAccount[conv.accountId] || [];
  const dlg = dialogs.find((d) => d.id === conv.chatId);
  return Boolean(dlg?.watchInbox);
}

function computeConvMenuPos(clientX: number, clientY: number) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const menuW = 264;
  const menuH = 440;
  const pad = 12;
  return {
    x: Math.max(pad, Math.min(clientX, vw - menuW - pad)),
    y: Math.max(pad, Math.min(clientY, vh - menuH - pad)),
  };
}

function openConvMenu(
  conv: ConversationDoc,
  pos?: { x: number; y: number },
  forceSheet = false
) {
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 1024;
  muteDurationsExpanded.value = false;
  if (conv.chatType !== 'private') {
    accountsStore.watchDialogs(conv.accountId);
  }
  if (forceSheet || isMobile) {
    convMenuMode.value = 'sheet';
  } else {
    convMenuMode.value = 'context';
    convMenuPos.value = computeConvMenuPos(pos?.x ?? 220, pos?.y ?? 200);
  }
  activeMenuConv.value = conv;
}

function handleConvRowClick(conv: ConversationDoc) {
  if (Date.now() < suppressNextRowClickUntil) return;
  inboxStore.selectConversation(conv.id);
}

function handleConvContextMenu(ev: MouseEvent, conv: ConversationDoc) {
  ev.preventDefault();
  openConvMenu(conv, { x: ev.clientX, y: ev.clientY });
}

function handleConvMouseDown(ev: MouseEvent) {
  if (ev.button === 1) ev.preventDefault();
}

function handleConvAuxClick(ev: MouseEvent, conv: ConversationDoc) {
  if (ev.button !== 1) return;
  ev.preventDefault();
  openConvMenu(conv, { x: ev.clientX, y: ev.clientY });
}

function openConvMenuFromDot(ev: MouseEvent, conv: ConversationDoc) {
  ev.stopPropagation();
  const rect = (ev.currentTarget as HTMLElement | null)?.getBoundingClientRect();
  const x = rect ? rect.right + 6 : ev.clientX;
  const y = rect ? rect.top : ev.clientY;
  openConvMenu(conv, { x, y });
}

function cancelRowLongPress() {
  if (rowLongPressTimer) {
    window.clearTimeout(rowLongPressTimer);
    rowLongPressTimer = null;
  }
  rowLongPressOrigin = null;
}

function handleConvTouchStart(ev: TouchEvent, conv: ConversationDoc) {
  cancelRowLongPress();
  const touch = ev.touches[0];
  if (!touch) return;
  rowLongPressOrigin = { x: touch.clientX, y: touch.clientY };
  rowLongPressTimer = window.setTimeout(() => {
    rowLongPressTimer = null;
    suppressNextRowClickUntil = Date.now() + 450;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(15);
    }
    openConvMenu(conv, { x: touch.clientX, y: touch.clientY }, true);
  }, 420);
}

function handleConvTouchMove(ev: TouchEvent) {
  if (!rowLongPressTimer || !rowLongPressOrigin) return;
  const touch = ev.touches[0];
  if (!touch) return;
  if (
    Math.abs(touch.clientX - rowLongPressOrigin.x) > 10 ||
    Math.abs(touch.clientY - rowLongPressOrigin.y) > 10
  ) {
    cancelRowLongPress();
  }
}

function handleConvMenuKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && activeMenuConv.value) {
    closeConvMenu();
  }
}

async function runConvMute(conv: ConversationDoc, muted: boolean, durationSec: number | null = null, label = '') {
  closeConvMenu();
  busyMenuConvId.value = conv.id;
  const prevMuted = Boolean(conv.muted);
  inboxStore.patchLocalConversation(conv.id, { muted });
  try {
    await dispatchWorkerCommand(
      'mute_chat',
      { chatId: conv.chatId, muted, muteDurationSec: durationSec },
      conv.accountId
    );
    toast.success(
      muted
        ? `Đã tắt thông báo "${conv.chatTitle}"${label ? ` (${label})` : ''}.`
        : `Đã bật lại thông báo cho "${conv.chatTitle}".`
    );
  } catch (err) {
    inboxStore.patchLocalConversation(conv.id, { muted: prevMuted });
    toast.error((err as Error).message);
  } finally {
    busyMenuConvId.value = null;
  }
}

async function handleConvMenuAction(
  action:
    | 'profile'
    | 'peek'
    | 'toggle_read'
    | 'toggle_pin'
    | 'toggle_archive'
    | 'toggle_watch'
    | 'schedule_post'
    | 'clear_history'
    | 'block_user'
    | 'delete_or_leave'
) {
  const conv = activeMenuConv.value;
  if (!conv) return;
  closeConvMenu();

  if (action === 'profile') {
    profileModalAccountId.value = conv.accountId;
    profileModalTarget.value = conv.chatUsername ? `@${conv.chatUsername}` : conv.chatId;
    profileModalOpen.value = true;
    return;
  }

  if (action === 'peek') {
    inboxStore.peekConversation(conv.id);
    return;
  }

  if (action === 'schedule_post') {
    void router.push({
      path: '/composer',
      query: {
        accountId: conv.accountId,
        chatId: conv.chatId,
        chatTitle: conv.chatTitle,
        mode: 'native_schedule',
      },
    });
    return;
  }

  if (action === 'toggle_read') {
    inboxStore.dropKeptUnread(conv.id);
    const markAsUnread = conv.unreadCount === 0;
    busyMenuConvId.value = conv.id;
    // Đang mở thì số chưa đọc bị xóa ngay, nên phải đóng trước
    if (markAsUnread && inboxStore.activeConversationId === conv.id) {
      inboxStore.selectConversation(null);
    }
    inboxStore.patchLocalConversation(conv.id, { unreadCount: markAsUnread ? 1 : 0 });
    try {
      if (markAsUnread) {
        await dispatchWorkerCommand(
          'mark_unread',
          { chatId: conv.chatId, unread: true },
          conv.accountId
        );
        toast.info(`Đã đánh dấu chưa đọc "${conv.chatTitle}".`);
      } else {
        await dispatchWorkerCommand('mark_read', { chatId: conv.chatId }, conv.accountId);
        toast.success(`Đã đánh dấu đã đọc "${conv.chatTitle}".`);
      }
    } catch (err) {
      inboxStore.patchLocalConversation(conv.id, { unreadCount: conv.unreadCount });
      toast.error((err as Error).message);
    } finally {
      busyMenuConvId.value = null;
    }
    return;
  }

  if (action === 'toggle_pin') {
    const nextPinned = !conv.pinned;
    busyMenuConvId.value = conv.id;
    inboxStore.patchLocalConversation(conv.id, {
      pinned: nextPinned,
      pinnedOrder: nextPinned ? -Date.now() : null,
    });
    try {
      await dispatchWorkerCommand(
        'pin_chat',
        { chatId: conv.chatId, pinned: nextPinned },
        conv.accountId
      );
      toast.success(
        nextPinned ? `Đã ghim "${conv.chatTitle}" lên đầu.` : `Đã bỏ ghim "${conv.chatTitle}".`
      );
    } catch (err) {
      inboxStore.patchLocalConversation(conv.id, {
        pinned: Boolean(conv.pinned),
        pinnedOrder: conv.pinnedOrder ?? null,
      });
      toast.error((err as Error).message);
    } finally {
      busyMenuConvId.value = null;
    }
    return;
  }

  if (action === 'toggle_archive') {
    const nextArchived = !conv.archived;
    busyMenuConvId.value = conv.id;
    inboxStore.patchLocalConversation(conv.id, {
      archived: nextArchived,
      folderId: nextArchived ? 1 : 0,
    });
    try {
      await dispatchWorkerCommand(
        'archive_chat',
        { chatId: conv.chatId, archived: nextArchived },
        conv.accountId
      );
      toast.success(
        nextArchived
          ? `Đã đưa "${conv.chatTitle}" vào Archive.`
          : `Đã đưa "${conv.chatTitle}" ra khỏi Archive.`
      );
    } catch (err) {
      inboxStore.patchLocalConversation(conv.id, {
        archived: Boolean(conv.archived),
        folderId: conv.archived ? 1 : 0,
      });
      toast.error((err as Error).message);
    } finally {
      busyMenuConvId.value = null;
    }
    return;
  }

  if (action === 'toggle_watch') {
    const nextWatch = !getConvWatchInbox(conv);
    busyMenuConvId.value = conv.id;
    try {
      await dispatchWorkerCommand(
        'set_watch_inbox',
        { chatId: conv.chatId, watchInbox: nextWatch },
        conv.accountId
      );
      toast.success(
        nextWatch
          ? `Đã bật theo dõi Inbox cho "${conv.chatTitle}".`
          : `Đã tắt theo dõi Inbox cho "${conv.chatTitle}".`
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      busyMenuConvId.value = null;
    }
    return;
  }

  if (action === 'clear_history') {
    let revoke = false;
    if (conv.chatType === 'private') {
      const res = await confirmModal.askWithChoice({
        title: 'Xoá lịch sử tin nhắn',
        message: `Xoá toàn bộ lịch sử tin nhắn với "${conv.chatTitle}"?`,
        confirmText: 'Xoá lịch sử',
        variant: 'danger',
        defaultChoice: 'me',
        choices: [
          {
            value: 'me',
            label: 'Chỉ xoá 1 bên (phía mình)',
            description: 'Chỉ dọn sạch phía tài khoản bạn, đối phương vẫn giữ tin nhắn.',
          },
          {
            value: 'both',
            label: 'Xoá cho cả 2 bên',
            description: `Xoá sạch toàn bộ lịch sử trò chuyện phía cả bạn và ${conv.chatTitle}.`,
          },
        ],
      });
      if (!res.confirmed) return;
      revoke = res.choice === 'both';
    } else {
      const ok = await confirmModal.ask({
        title: 'Xoá lịch sử tin nhắn',
        message: `Xoá toàn bộ lịch sử tin nhắn trong "${conv.chatTitle}" ở phía tài khoản của bạn?`,
        confirmText: 'Xoá lịch sử',
        variant: 'danger',
      });
      if (!ok) return;
    }

    busyMenuConvId.value = conv.id;
    try {
      await dispatchWorkerCommand(
        'clear_chat_history',
        { chatId: conv.chatId, revoke },
        conv.accountId
      );
      inboxStore.clearLocalMessages(conv.id);
      toast.success(
        revoke
          ? `Đã xoá lịch sử trò chuyện với "${conv.chatTitle}" cho cả 2 bên.`
          : `Đã xoá lịch sử trò chuyện với "${conv.chatTitle}".`
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      busyMenuConvId.value = null;
    }
    return;
  }

  if (action === 'block_user') {
    const ok = await confirmModal.ask({
      title: 'Chặn người dùng trên Telegram',
      message: `Bạn có chắc muốn chặn "${conv.chatTitle}"?`,
      detail: 'Người này sẽ không thể nhắn tin hay gọi cho nick Telegram này nữa.',
      confirmText: 'Chặn người dùng',
      variant: 'danger',
    });
    if (!ok) return;

    busyMenuConvId.value = conv.id;
    try {
      await dispatchWorkerCommand(
        'block_user',
        { chatId: conv.chatId, blocked: true },
        conv.accountId
      );
      toast.success(`Đã chặn "${conv.chatTitle}" trên Telegram.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      busyMenuConvId.value = null;
    }
    return;
  }

  if (action === 'delete_or_leave') {
    let revoke = false;
    if (conv.chatType === 'private') {
      const res = await confirmModal.askWithChoice({
        title: 'Xoá cuộc trò chuyện',
        message: `Xoá cuộc trò chuyện với "${conv.chatTitle}" khỏi Telegram?`,
        confirmText: 'Xoá cuộc trò chuyện',
        variant: 'danger',
        defaultChoice: 'me',
        choices: [
          {
            value: 'me',
            label: 'Chỉ xoá 1 bên (phía mình)',
            description: 'Gỡ cuộc trò chuyện khỏi nick của bạn, đối phương vẫn còn tin nhắn.',
          },
          {
            value: 'both',
            label: 'Xoá cho cả 2 bên',
            description: `Xoá sạch toàn bộ cuộc trò chuyện ở cả phía bạn và ${conv.chatTitle}.`,
          },
        ],
      });
      if (!res.confirmed) return;
      revoke = res.choice === 'both';
    } else {
      const kindLabel = conv.chatType === 'channel' ? 'kênh' : 'nhóm';
      const ok = await confirmModal.ask({
        title: `Rời ${kindLabel} trên Telegram`,
        message: `Bạn có chắc muốn rời khỏi ${kindLabel} "${conv.chatTitle}"?`,
        detail: `Tài khoản ${accountsStore.getAccountById(conv.accountId)?.nick || conv.accountNick} sẽ rời khỏi ${kindLabel} này ngay lập tức.`,
        confirmText: conv.chatType === 'channel' ? 'Rời kênh' : 'Rời nhóm',
        variant: 'danger',
      });
      if (!ok) return;
    }

    busyMenuConvId.value = conv.id;
    try {
      const res = await dispatchWorkerCommand<{ action?: string }>(
        'delete_or_leave_chat',
        { chatId: conv.chatId, revoke },
        conv.accountId
      );
      inboxStore.removeLocalConversation(conv.id);
      toast.success(
        res.action === 'left'
          ? `Đã rời khỏi "${conv.chatTitle}".`
          : revoke
            ? `Đã xoá cuộc trò chuyện "${conv.chatTitle}" cho cả 2 bên.`
            : `Đã xoá cuộc trò chuyện "${conv.chatTitle}".`
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      busyMenuConvId.value = null;
    }
  }
}

// Live outbox "Đã xem" + reader avatars cache for Main (Bên ngoài) outgoing chats
const outboxStatusMap = ref<Record<string, OutboxReadStatusItem>>({});
let outboxDebounceTimer: number | null = null;
let outboxPollTimer: number | null = null;

watch(
  () => props.selectedAccountId,
  (accId) => {
    if (accId && accId !== 'all') {
      inboxStore.watchAccountConversations(accId);
    }
  },
  { immediate: true }
);

const activeAccountMeta = computed(() =>
  props.selectedAccountId !== 'all'
    ? accountsStore.getAccountById(props.selectedAccountId) || null
    : null
);

// Conversations scoped by selected account (uses full per-account listener so zero chats are ever truncated)
const accountScopedConvs = computed(() => {
  if (props.selectedAccountId === 'all') {
    return inboxStore.conversations;
  }
  return (
    inboxStore.conversationsByAccount[props.selectedAccountId] ||
    inboxStore.conversations.filter((c) => c.accountId === props.selectedAccountId)
  );
});

const archivedSummary = computed(() => {
  const archivedList = accountScopedConvs.value.filter((c) => Boolean(c.archived));
  const previewNames = archivedList
    .slice(0, 3)
    .map((c) => c.chatTitle)
    .join(', ');
  return {
    count: archivedList.length,
    previewNames,
  };
});

const filteredConversations = computed(() => {
  const q = search.value.trim().toLowerCase();
  const hasTagFilter = activeTagFilter.value !== 'all';
  const list = accountScopedConvs.value.filter((c) => {
    const isArchived = Boolean(c.archived);
    if (!q && !hasTagFilter) {
      if (folderView.value === 'main' && isArchived) return false;
      if (folderView.value === 'archived' && !isArchived) return false;
    }
    if (activeTab.value === 'unread' && !(c.unreadCount > 0 && inboxStore.shouldCountUnread(c))) {
      return false;
    }
    if (activeTab.value === 'dm' && c.chatType !== 'private') return false;
    if (activeTab.value === 'mention_reply' && c.category !== 'mention_reply' && !(c.unreadMentionsCount && c.unreadMentionsCount > 0)) {
      return false;
    }
    if (activeTab.value === 'group' && c.chatType === 'private') return false;

    const crmCust = crmStore.getCustomer(c.id);
    if (activeTagFilter.value === '__reminders__') {
      if (crmStore.getConvReminders(c.id).length === 0) return false;
    } else if (activeTagFilter.value !== 'all') {
      if (!crmCust || !crmCust.tags.includes(activeTagFilter.value)) return false;
    }

    if (q) {
      const crmTagsText = crmStore
        .getCustomerTags(c.id)
        .map((t) => t.label)
        .join(' ');
      const hay = `${c.chatTitle} ${c.accountNick} ${c.lastMessageText} ${c.lastMessageSender} ${crmCust?.phone || ''} ${crmCust?.address || ''} ${crmCust?.note || ''} ${crmTagsText}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Mirror real Telegram order:
  // 1. Pinned chats ALWAYS stay strictly above unpinned chats (regardless of new unpinned messages!)
  // 2. Between two Pinned chats: preserve fixed Telegram pinnedOrder so pinned rows don't jump around
  // 3. Between two Unpinned chats: newest lastMessageAt first
  return [...list].sort((a, b) => {
    const aPin = Boolean(a.pinned);
    const bPin = Boolean(b.pinned);
    if (aPin !== bPin) return bPin ? 1 : -1;

    if (aPin && bPin) {
      const aHasOrder = typeof a.pinnedOrder === 'number';
      const bHasOrder = typeof b.pinnedOrder === 'number';
      if (aHasOrder && bHasOrder && a.pinnedOrder !== b.pinnedOrder) {
        return a.pinnedOrder! - b.pinnedOrder!;
      }
      if (aHasOrder !== bHasOrder) return aHasOrder ? -1 : 1;
    }

    return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
  });
});

const CONV_PAGE_SIZE = 35;
const visibleConvLimit = ref(CONV_PAGE_SIZE);
const convListScrollRef = ref<HTMLDivElement | null>(null);

const displayedConversations = computed(() =>
  filteredConversations.value.slice(0, visibleConvLimit.value)
);

watch(displayedConversations, (list) => (presence.listed = list), { immediate: true });

const hasMoreConversations = computed(
  () => visibleConvLimit.value < filteredConversations.value.length
);

function loadMoreConversations() {
  if (hasMoreConversations.value) {
    visibleConvLimit.value += CONV_PAGE_SIZE;
  }
}

function handleConvListScroll() {
  const el = convListScrollRef.value;
  if (!el || !hasMoreConversations.value) return;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 280) {
    loadMoreConversations();
  }
}

watch(
  [() => props.selectedAccountId, folderView, activeTab, activeTagFilter, search],
  () => {
    visibleConvLimit.value = CONV_PAGE_SIZE;
    if (convListScrollRef.value) {
      convListScrollRef.value.scrollTop = 0;
    }
  }
);

const lastPinnedIndex = computed(() => {
  let idx = -1;
  const list = displayedConversations.value;
  for (let i = 0; i < list.length; i++) {
    if (list[i].pinned) idx = i;
    else break;
  }
  return idx;
});

// Outgoing conversations in Main (Bên ngoài) eligible for live read-receipts + reader avatars
const visibleMainOutgoingConvs = computed(() =>
  filteredConversations.value
    .filter((c) => !c.archived && c.lastMessageOut)
    .slice(0, 25)
);

const visibleMainOutgoingKey = computed(() =>
  visibleMainOutgoingConvs.value
    .map((c) => `${c.id}:${c.lastMessageId || c.lastMessageAt}`)
    .join('|')
);

async function refreshMainOutboxReadStatus() {
  if (folderView.value === 'archived') return;
  const targets = visibleMainOutgoingConvs.value;
  if (targets.length === 0) return;

  const statuses = await fetchBatchOutboxReadStatus(
    targets.map((c) => ({
      accountId: c.accountId,
      chatId: c.chatId,
      lastMessageId: c.lastMessageId ?? null,
      chatType: c.chatType,
    }))
  );
  if (Object.keys(statuses).length > 0) {
    outboxStatusMap.value = {
      ...outboxStatusMap.value,
      ...statuses,
    };
  }
}

watch(
  [visibleMainOutgoingKey, folderView],
  () => {
    if (outboxDebounceTimer) window.clearTimeout(outboxDebounceTimer);
    if (folderView.value === 'archived') return;
    outboxDebounceTimer = window.setTimeout(() => {
      void refreshMainOutboxReadStatus();
    }, 250);
  },
  { immediate: true }
);

outboxPollTimer = window.setInterval(() => {
  if (!document.hidden && folderView.value !== 'archived') {
    void refreshMainOutboxReadStatus();
  }
}, 25_000);

onMounted(() => {
  window.addEventListener('keydown', handleConvMenuKeydown);
});

onBeforeUnmount(() => {
  if (outboxDebounceTimer) window.clearTimeout(outboxDebounceTimer);
  if (outboxPollTimer) window.clearInterval(outboxPollTimer);
  cancelRowLongPress();
  window.removeEventListener('keydown', handleConvMenuKeydown);
});

function getMainReadState(conv: ConversationDoc): {
  show: boolean;
  isRead: boolean;
  readers: MessageReaderItem[];
  tooltip: string;
} {
  if (conv.archived || !conv.lastMessageOut) {
    return { show: false, isRead: false, readers: [], tooltip: '' };
  }
  const live = outboxStatusMap.value[conv.id];
  const isRead =
    live !== undefined
      ? live.isRead
      : Boolean(
          conv.lastMessageRead ||
            (conv.lastMessageId &&
              conv.readOutboxMaxId &&
              conv.readOutboxMaxId >= conv.lastMessageId)
        );

  let readers: MessageReaderItem[] = [];
  if (isRead) {
    if (live && live.readers.length > 0) {
      readers = live.readers;
    } else if (conv.chatType === 'private') {
      readers = [
        {
          id: conv.chatId,
          name: conv.chatTitle,
          username: conv.chatUsername || null,
          hasPhoto: conv.hasPhoto !== false,
          readAt: null,
        },
      ];
    }
  }

  const tooltip = isRead
    ? readers.length > 0
      ? `Đã xem bởi: ${readers.map((r) => r.name).join(', ')}`
      : 'Đã xem'
    : 'Đã gửi (chưa xem)';

  return { show: true, isRead, readers, tooltip };
}

const nickOf = (conv: ConversationDoc): string =>
  plainName(accountsStore.getAccountById(conv.accountId)?.nick || conv.accountNick);
/** Chat riêng chỉ có một người xem, hai dấu tick là đủ */
const groupReaders = (conv: ConversationDoc): MessageReaderItem[] =>
  conv.chatType === 'private' ? [] : getMainReadState(conv).readers;
const hasFooter = (conv: ConversationDoc): boolean =>
  props.selectedAccountId === 'all' ||
  Boolean(conv.archived && folderView.value !== 'archived') ||
  conv.category === 'mention_reply' ||
  groupReaders(conv).length > 0;

const pickerDialogs = computed(() => {
  if (!pickerAccountId.value) return [];
  const list = accountsStore.dialogsByAccount[pickerAccountId.value] || [];
  const q = pickerSearch.value.trim().toLowerCase();
  const filtered = q
    ? list.filter(
        (d) =>
          d.title.toLowerCase().includes(q) ||
          (d.username || '').toLowerCase().includes(q)
      )
    : list;
  return [...filtered].sort((a, b) => {
    const archDiff = Number(Boolean(a.archived)) - Number(Boolean(b.archived));
    if (archDiff !== 0) return archDiff;
    return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
  });
});

function openDialogPicker() {
  const preferred =
    props.selectedAccountId !== 'all'
      ? accountsStore.getAccountById(props.selectedAccountId)
      : accountsStore.onlineAccounts[0] || accountsStore.accounts[0];
  pickerAccountId.value = preferred?.id || '';
  if (pickerAccountId.value) {
    accountsStore.watchDialogs(pickerAccountId.value);
  }
  pickerSearch.value = '';
  showOpenDialogModal.value = true;
}

function handlePickerAccountChange() {
  if (pickerAccountId.value) {
    accountsStore.watchDialogs(pickerAccountId.value);
  }
}

async function toggleArchiveNotifications() {
  const next = !inboxStore.notifSettings.muteArchive;
  await inboxStore.saveNotificationSettings({
    muteArchive: next,
    ...(next ? { notifyArchivedDm: false, notifyArchivedGroups: false } : {}),
  });
  toast.info(
    next
      ? 'Đã tắt toàn bộ thông báo của mục Archive.'
      : 'Đã bật lại thông báo cho mục Archive.'
  );
}

function toggleStealthRead() {
  inboxStore.stealthRead = !inboxStore.stealthRead;
  toast.info(
    inboxStore.stealthRead
      ? 'Đã bật xem ẩn: mở tin khách không báo "đã xem" cho tới khi bạn rep hoặc tự đánh dấu.'
      : 'Đã tắt xem ẩn: mở tin là khách thấy "đã xem" như bình thường.'
  );
}

async function markAllVisibleRead() {
  const accName = activeAccountMeta.value ? activeAccountMeta.value.nick : 'tất cả nick';
  const folderName =
    folderView.value === 'main'
      ? 'mục Bên ngoài'
      : folderView.value === 'archived'
        ? 'mục Archive'
        : 'cả Bên ngoài & Archive';
  const ok = await confirmModal.ask({
    title: 'Đánh dấu đã xem tất cả',
    message: `Đánh dấu ĐÃ XEM toàn bộ tin nhắn chưa đọc của ${accName} (${folderName})?`,
    detail: 'Trạng thái đã đọc sẽ đồng bộ trực tiếp lên Telegram.',
    confirmText: 'Đã xem hết',
    variant: 'primary',
  });
  if (!ok) return;

  inboxStore.dropKeptUnread();
  markingAllRead.value = true;
  try {
    const res = await dispatchWorkerCommand<{ cleared?: number }>(
      'mark_all_read',
      {
        accountId: props.selectedAccountId,
        folder: folderView.value,
        syncTelegram: true,
      },
      props.selectedAccountId === 'all' ? undefined : props.selectedAccountId
    );
    toast.success(`Đã đánh dấu đã xem ${res.cleared ?? 0} cuộc trò chuyện!`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    markingAllRead.value = false;
  }
}

async function openDialogInInbox(chatId: string) {
  if (!pickerAccountId.value) return;
  openingDialogId.value = chatId;
  try {
    const res = await dispatchWorkerCommand<{
      conversationId: string;
      conversation?: ConversationDoc;
    }>(
      'fetch_history',
      { chatId, limit: 25 },
      pickerAccountId.value
    );
    if (res.conversation) {
      inboxStore.upsertLocalConversation(res.conversation);
    }
    inboxStore.selectConversation(res.conversationId || `${pickerAccountId.value}__${chatId}`);
    showOpenDialogModal.value = false;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    openingDialogId.value = null;
  }
}

async function openDirectTargetInInbox() {
  if (!pickerAccountId.value || !directTargetMatch.value) return;
  openingDirectTarget.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      conversationId: string;
      conversation?: ConversationDoc;
    }>(
      'open_chat_by_target',
      { target: directTargetMatch.value.normalizedTarget, limit: 25 },
      pickerAccountId.value,
      25_000
    );
    if (res.conversation) {
      inboxStore.upsertLocalConversation(res.conversation);
    }
    if (res.conversationId) {
      inboxStore.selectConversation(res.conversationId);
    }
    showOpenDialogModal.value = false;
    toast.success(`Đã mở cuộc trò chuyện với ${directTargetMatch.value.normalizedTarget}.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    openingDirectTarget.value = false;
  }
}
</script>

<template>
  <div
    class="flex h-full w-full min-w-0 shrink-0 flex-col overflow-hidden border-r border-black/30 bg-[#17212b]"
  >
    <ListHead v-model:search="search" :title="head.title" :sub="head.sub" :menu="headMenu" rail>
      <template v-if="folderView === 'archived'" #lead>
        <button
          type="button"
          class="icon-btn mr-1 -ml-2.5"
          title="Quay lại danh sách"
          aria-label="Quay lại danh sách"
          @click="folderView = 'main'"
        >
          <ArrowLeft class="h-5 w-5" />
        </button>
      </template>
      <template #actions>
        <button
          type="button"
          role="switch"
          aria-label="Xem ẩn"
          :aria-checked="inboxStore.stealthRead"
          class="icon-btn"
          :class="inboxStore.stealthRead ? 'is-on' : ''"
          :title="
            inboxStore.stealthRead
              ? 'Đang xem ẩn: mở tin không báo đã xem. Bấm để tắt.'
              : 'Bật xem ẩn: mở tin mà khách không thấy đã xem'
          "
          @click="toggleStealthRead"
        >
          <EyeOff v-if="inboxStore.stealthRead" class="h-4.5 w-4.5" />
          <Eye v-else class="h-4.5 w-4.5" />
        </button>
        <button
          type="button"
          class="icon-btn"
          title="Tìm chat hoặc nhắn người mới"
          aria-label="Tìm chat"
          @click="openDialogPicker"
        >
          <SquarePen class="h-4.5 w-4.5" />
        </button>
      </template>
      <ListChips :chips="chips" @pick="pickChip" />
      <TagStrip
        v-if="showTagFilterBar || tagFilter"
        v-model="tagFilter"
        :count="(id) => crmStore.countCustomersByTag(id, selectedAccountId)"
      />
    </ListHead>

    <!-- Due Follow-Up Reminders Banner -->
    <div
      v-if="scopedDueReminders.length > 0"
      class="mx-2 mb-2 shrink-0 space-y-1 rounded-xl bg-amber-500/10 p-2 text-xs"
    >
      <p class="flex items-center gap-1.5 px-1 font-bold text-amber-200">
        <AlarmClock class="h-3.5 w-3.5 text-amber-300" />
        {{ scopedDueReminders.length }} khách tới giờ hẹn
      </p>
      <div
        v-for="rem in scopedDueReminders.slice(0, 3)"
        :key="rem.id"
        class="flex items-center justify-between gap-2 rounded-lg bg-[#0e1621]/70 px-2.5 py-1.5"
      >
        <button
          type="button"
          class="min-w-0 flex-1 cursor-pointer text-left"
          @click="openReminderConversation(rem)"
        >
          <p class="truncate font-semibold text-white">
            {{ rem.chatTitle }}
            <span class="font-normal text-slate-400">· {{ formatDateTimeVN(rem.dueAt) }}</span>
          </p>
          <p class="truncate text-amber-100/80">{{ rem.note }}</p>
        </button>
        <button
          type="button"
          class="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300 transition hover:bg-emerald-500 hover:text-slate-950"
          title="Đánh dấu đã chăm xong"
          @click="crmStore.markReminderDone(rem.id)"
        >
          <Check class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Conversation List -->
    <div
      ref="convListScrollRef"
      class="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
      @scroll.passive="handleConvListScroll"
    >
      <!-- Archive Mute Quick Toggle Bar when inside Archived Chats -->
      <div
        v-if="folderView === 'archived'"
        class="mb-1 flex items-center justify-between gap-2 rounded-xl bg-[#0e1621] py-1.5 pr-1.5 pl-3 text-xs"
      >
        <span class="text-[#93a3b4]">Thông báo mục Archive</span>
        <button
          type="button"
          class="chip"
          :class="inboxStore.notifSettings.muteArchive ? '' : 'is-on'"
          :aria-pressed="!inboxStore.notifSettings.muteArchive"
          @click="toggleArchiveNotifications"
        >
          <BellOff v-if="inboxStore.notifSettings.muteArchive" class="h-3 w-3" />
          <Bell v-else class="h-3 w-3" />
          <span>{{ inboxStore.notifSettings.muteArchive ? 'Đang tắt' : 'Đang bật' }}</span>
        </button>
      </div>

      <!-- Real Telegram-style Archived Chats row at top of Main list -->
      <button
        v-if="folderView === 'main' && !search && activeTab === 'all' && !tagFilter && !reminderOn && archivedSummary.count > 0"
        type="button"
        class="side-row flex w-full items-center gap-3 px-2.5 py-[9px]"
        @click="folderView = 'archived'"
      >
        <span
          class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#3a4a5a] text-white"
        >
          <Archive class="h-5 w-5" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center gap-1.5 text-[14.5px] font-semibold">
            Archive
            <BellOff
              v-if="inboxStore.notifSettings.muteArchive"
              class="h-3 w-3 text-(--dim)"
              aria-label="Đã tắt thông báo mục Archive"
            />
          </span>
          <span class="mt-0.5 block truncate text-[13.5px] text-(--dim)">
            {{ archivedSummary.count }} cuộc trò chuyện · {{ archivedSummary.previewNames }}
          </span>
        </span>
      </button>

      <div
        v-if="filteredConversations.length === 0"
        class="px-5 py-12 text-center text-[13px] text-[#93a3b4]"
      >
        <MessageCircle class="mx-auto mb-2 h-8 w-8 opacity-40" />
        <p class="font-medium text-slate-300">Chưa có cuộc trò chuyện nào ở mục này</p>
        <p v-if="accountScopedConvs.length === 0" class="mt-1 leading-relaxed">
          Vào mục <b>Nick Telegram</b> đăng nhập rồi bấm <b>Đồng bộ nhóm</b>, tin nhắn sẽ hiện ở đây.
        </p>
      </div>

      <div
        v-for="(conv, convIdx) in displayedConversations"
        :key="conv.id"
        role="button"
        tabindex="0"
        class="side-row group relative flex w-full items-center gap-3 px-2.5 py-[9px] select-none"
        :class="[
          convIdx === lastPinnedIndex && lastPinnedIndex < displayedConversations.length - 1
            ? 'mb-2.5 after:absolute after:inset-x-2.5 after:-bottom-[5.5px] after:h-px after:bg-white/10'
            : '',
          inboxStore.activeConversationId === conv.id
            ? 'is-on'
            : activeMenuConv?.id === conv.id
              ? 'is-held'
              : '',
        ]"
        @click="handleConvRowClick(conv)"
        @keydown.enter.prevent="handleConvRowClick(conv)"
        @contextmenu="handleConvContextMenu($event, conv)"
        @mousedown="handleConvMouseDown"
        @auxclick="handleConvAuxClick($event, conv)"
        @touchstart.passive="handleConvTouchStart($event, conv)"
        @touchmove.passive="handleConvTouchMove"
        @touchend="cancelRowLongPress"
        @touchcancel="cancelRowLongPress"
      >
        <!-- Real Telegram Group Photo / User Avatar -->
        <div class="relative shrink-0">
          <TelegramAvatar
            :account-id="conv.accountId"
            :entity-id="conv.chatId"
            :has-photo="conv.hasPhoto !== false"
            :name="conv.chatTitle"
            :fallback-color="conv.accountColor"
            size="lg"
          />
          <ActiveBadge :online="presence.of(conv.id)?.on" :at="presence.lastActive(conv.id)" />
        </div>

        <!-- Meta -->
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-1.5">
            <p class="flex min-w-0 items-center gap-1.5 truncate text-[14.5px] font-semibold">
              <Pin v-if="conv.pinned" class="h-3 w-3 shrink-0 text-(--hi)" />
              <ChatTypeIcon
                v-if="conv.chatType !== 'private'"
                class="!text-(--dim)"
                :type="conv.chatType" :is-forum="isConvForum(conv)" />
              <span class="truncate">{{ conv.chatTitle }}</span>
              <BellOff
                v-if="conv.muted"
                class="h-3 w-3 shrink-0 text-(--dim)"
                title="Đã tắt thông báo"
              />
            </p>
            <div class="flex shrink-0 items-center gap-1">
              <Loader2 v-if="busyMenuConvId === conv.id" class="h-3.5 w-3.5 animate-spin text-sky-400" />
              <span
                class="flex items-center gap-1 text-xs whitespace-nowrap text-(--dim) transition lg:group-hover:opacity-0"
                :class="activeMenuConv?.id === conv.id ? 'lg:opacity-0' : ''"
              >
                <ReadTicks
                  v-if="getMainReadState(conv).show"
                  :seen="getMainReadState(conv).isRead"
                  :title="getMainReadState(conv).tooltip"
                />
                <span :title="formatDateTimeVN(conv.lastMessageAt)">{{ timeAgo(conv.lastMessageAt) }}</span>
              </span>
              <button
                type="button"
                class="flex h-6 w-6 items-center cursor-pointer justify-center rounded-lg text-(--dim) transition hover:bg-white/10 hover:text-white lg:absolute lg:top-2 lg:right-2.5 lg:opacity-0 lg:group-hover:opacity-100"
                :class="activeMenuConv?.id === conv.id ? '!opacity-100 bg-white/10 text-white' : ''"
                title="Tuỳ chọn cuộc trò chuyện (hoặc chuột phải / chuột giữa)"
                @click="openConvMenuFromDot($event, conv)"
              >
                <MoreHorizontal class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div class="mt-0.5 flex min-h-[22px] items-center justify-between gap-2">
            <p v-if="presence.of(conv.id)?.typing" class="min-w-0 flex-1 truncate text-[13.5px] text-emerald-400">
              Đang nhập...
            </p>
            <p
              v-else
              class="min-w-0 flex-1 truncate text-[13.5px]"
              :class="conv.unreadCount > 0 ? 'text-[#dbe4ec]' : 'text-(--dim)'"
            >
              <span v-if="conv.lastMessageOut" class="text-(--hi)">Bạn: </span>
              <span v-else-if="conv.chatType !== 'private' && conv.lastMessageSender" class="text-(--hi)">
                {{ conv.lastMessageSender }}:
              </span>
              {{ conv.lastMessageText || '...' }}
            </p>
            <!-- Đang xem một nick thì khỏi cần dòng tên nick, bước của khách lên đây -->
            <CustomerChips v-if="selectedAccountId !== 'all'" :conv-id="conv.id" />
            <span
              v-if="conv.unreadMentionsCount && inboxStore.shouldCountUnread(conv)"
              class="count"
              title="Có tin nhắc tới bạn"
              >@</span
            >
            <span
              v-if="conv.unreadCount > 0"
              class="count"
              :class="inboxStore.shouldCountUnread(conv) ? '' : 'is-mute'"
              >{{ conv.unreadCount > 999 ? '999+' : conv.unreadCount }}</span
            >
          </div>

          <div v-if="hasFooter(conv)" class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-(--dim)">
            <span
              v-if="selectedAccountId === 'all'"
              class="flex max-w-40 min-w-0 items-center gap-1.5"
              :title="`Nick: ${nickOf(conv)}`"
            >
              <TelegramAvatar
                :account-id="conv.accountId"
                entity-id="me"
                :has-photo="accountsStore.getAccountById(conv.accountId)?.hasPhoto !== false"
                :name="nickOf(conv)"
                :fallback-color="conv.accountColor"
                size="xxs"
                class="!h-[15px] !w-[15px]"
              />
              <span class="truncate">{{ nickOf(conv) }}</span>
            </span>
            <span
              v-if="conv.archived && folderView !== 'archived'"
              class="inline-flex items-center gap-1"
            >
              <Archive class="h-2.5 w-2.5" />
              Archive
            </span>
            <span
              v-if="conv.category === 'mention_reply'"
              class="inline-flex items-center gap-0.5"
            >
              <AtSign class="h-2.5 w-2.5" />
              Reply/Tag
            </span>
            <template v-if="selectedAccountId === 'all'">
              <span
                v-for="tag in crmStore.getCustomerTags(conv.id).slice(0, 3)"
                :key="tag.id"
                class="side-chip rounded-full px-2 py-0.5 text-[11px] leading-4 font-semibold"
                :style="{ backgroundColor: `${tag.color}24`, color: tag.color }"
              >
                {{ tag.label }}
              </span>
              <span
                v-if="crmStore.getConvReminders(conv.id).length > 0"
                class="side-chip flex items-center gap-1 rounded-full text-[11px] leading-4 font-semibold"
                :class="
                  crmStore.getConvDueCount(conv.id) > 0
                    ? 'bg-rose-500/20 px-1.5 py-0.5 text-rose-300'
                    : 'text-amber-300'
                "
                :title="crmStore.getConvReminders(conv.id)[0]?.note"
              >
                <AlarmClock class="h-3 w-3" />
                {{ crmStore.getConvDueCount(conv.id) > 0 ? 'Đến hẹn' : 'Có hẹn' }}
              </span>
            </template>
            <span
              v-if="groupReaders(conv).length > 0"
              class="ml-auto flex shrink-0 items-center -space-x-1"
              :title="getMainReadState(conv).tooltip"
            >
              <TelegramAvatar
                v-for="reader in groupReaders(conv).slice(0, 4)"
                :key="reader.id"
                :account-id="conv.accountId"
                :entity-id="reader.id"
                :has-photo="reader.hasPhoto"
                :name="reader.name"
                fallback-color="#334155"
                size="xxs"
                class="ring-1 ring-(--row-bg)"
              />
              <span
                v-if="groupReaders(conv).length > 4"
                class="pl-1.5 text-[11px] font-semibold"
              >
                +{{ groupReaders(conv).length - 4 }}
              </span>
            </span>
          </div>
        </div>
      </div>

      <!-- Progressive Lazy-Load Footer for Long Conversation Lists -->
      <div
        v-if="hasMoreConversations"
        class="flex items-center justify-center py-3"
      >
        <button
          type="button"
          class="chip"
          @click="loadMoreConversations"
        >
          Xem thêm ({{ displayedConversations.length }}/{{ filteredConversations.length }})
        </button>
      </div>
    </div>

    <!-- Native Telegram Conversation Options Menu: PC Floating Context Menu + Mobile Bottom Sheet -->
    <Teleport to="body">
      <!-- PC Floating Context Menu -->
      <div
        v-if="activeMenuConv && convMenuMode === 'context'"
        class="fixed inset-0 z-50"
        @click="closeConvMenu"
        @contextmenu.prevent="closeConvMenu"
      >
        <div
          class="fixed w-[264px] overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/95 p-1.5 text-xs font-medium shadow-2xl backdrop-blur-md"
          :style="{ left: `${convMenuPos.x}px`, top: `${convMenuPos.y}px` }"
          @click.stop
        >
          <!-- Mini Chat Header -->
          <div class="mb-1 flex items-center gap-2 border-b border-slate-800 px-2.5 py-2">
            <TelegramAvatar
              :account-id="activeMenuConv.accountId"
              :entity-id="activeMenuConv.chatId"
              :has-photo="activeMenuConv.hasPhoto !== false"
              :name="activeMenuConv.chatTitle"
              :fallback-color="activeMenuConv.accountColor"
              size="xs"
            />
            <div class="min-w-0 flex-1">
              <p class="truncate text-xs font-bold text-white">{{ activeMenuConv.chatTitle }}</p>
              <p class="truncate text-[10px] text-slate-400">
                {{
                  activeMenuConv.chatType === 'private'
                    ? 'Tin nhắn riêng (DM)'
                    : activeMenuConv.chatType === 'channel'
                      ? 'Kênh Telegram'
                      : 'Nhóm Telegram'
                }}
                · {{ accountsStore.getAccountById(activeMenuConv.accountId)?.nick || activeMenuConv.accountNick }}
              </p>
            </div>
          </div>

          <div class="space-y-0.5">
            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleConvMenuAction('profile')"
            >
              <User v-if="activeMenuConv.chatType === 'private'" class="h-4 w-4 text-sky-400" />
              <Info v-else class="h-4 w-4 text-sky-400" />
              <span>{{ activeMenuConv.chatType === 'private' ? 'Xem hồ sơ người dùng' : 'Thông tin nhóm / kênh' }}</span>
            </button>

            <button
              v-if="activeMenuConv.unreadCount > 0"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleConvMenuAction('peek')"
            >
              <EyeOff class="h-4 w-4 text-amber-300" />
              <span>Xem trước, không báo đã xem</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleConvMenuAction('toggle_read')"
            >
              <CheckCheck v-if="activeMenuConv.unreadCount > 0" class="h-4 w-4 text-emerald-400" />
              <Mail v-else class="h-4 w-4 text-sky-400" />
              <span>{{ activeMenuConv.unreadCount > 0 ? 'Đánh dấu đã đọc' : 'Đánh dấu chưa đọc' }}</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleConvMenuAction('toggle_pin')"
            >
              <PinOff v-if="activeMenuConv.pinned" class="h-4 w-4 text-sky-400" />
              <Pin v-else class="h-4 w-4 text-slate-300" />
              <span>{{ activeMenuConv.pinned ? 'Bỏ ghim cuộc trò chuyện' : 'Ghim lên đầu' }}</span>
            </button>

            <!-- Mute / Unmute with Quick Duration Pills -->
            <button
              v-if="activeMenuConv.muted"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="runConvMute(activeMenuConv, false)"
            >
              <Bell class="h-4 w-4 text-emerald-400" />
              <span>Bật lại thông báo</span>
            </button>
            <template v-else>
              <button
                type="button"
                class="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
                @click="muteDurationsExpanded = !muteDurationsExpanded"
              >
                <span class="flex items-center gap-2.5">
                  <BellOff class="h-4 w-4 text-amber-400" />
                  <span>Tắt thông báo</span>
                </span>
                <ChevronRight
                  class="h-3.5 w-3.5 text-slate-400 transition-transform"
                  :class="muteDurationsExpanded ? 'rotate-90' : ''"
                />
              </button>
              <div
                v-if="muteDurationsExpanded"
                class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/80 p-1.5 text-[11px]"
              >
                <button
                  type="button"
                  class="rounded-lg bg-slate-800/80 px-2 py-1.5 text-slate-200 transition hover:bg-sky-500/20 hover:text-sky-300"
                  @click="runConvMute(activeMenuConv, true, 3600, '1 giờ')"
                >
                  Tắt 1 giờ
                </button>
                <button
                  type="button"
                  class="rounded-lg bg-slate-800/80 px-2 py-1.5 text-slate-200 transition hover:bg-sky-500/20 hover:text-sky-300"
                  @click="runConvMute(activeMenuConv, true, 28800, '8 giờ')"
                >
                  Tắt 8 giờ
                </button>
                <button
                  type="button"
                  class="rounded-lg bg-slate-800/80 px-2 py-1.5 text-slate-200 transition hover:bg-sky-500/20 hover:text-sky-300"
                  @click="runConvMute(activeMenuConv, true, 172800, '2 ngày')"
                >
                  Tắt 2 ngày
                </button>
                <button
                  type="button"
                  class="rounded-lg bg-rose-500/15 px-2 py-1.5 font-semibold text-rose-300 transition hover:bg-rose-500/25"
                  @click="runConvMute(activeMenuConv, true, null, 'vĩnh viễn')"
                >
                  Tắt vĩnh viễn
                </button>
              </div>
            </template>

            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleConvMenuAction('toggle_archive')"
            >
              <ArchiveRestore v-if="activeMenuConv.archived" class="h-4 w-4 text-amber-300" />
              <Archive v-else class="h-4 w-4 text-slate-300" />
              <span>{{ activeMenuConv.archived ? 'Đưa ra ngoài (Unarchive)' : 'Lưu trữ (Archive)' }}</span>
            </button>

            <button
              v-if="activeMenuConv.chatType !== 'private'"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleConvMenuAction('toggle_watch')"
            >
              <EyeOff v-if="getConvWatchInbox(activeMenuConv)" class="h-4 w-4 text-amber-400" />
              <Eye v-else class="h-4 w-4 text-emerald-400" />
              <span>{{ getConvWatchInbox(activeMenuConv) ? 'Tắt theo dõi Inbox nhóm' : 'Bật theo dõi Inbox nhóm' }}</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleConvMenuAction('schedule_post')"
            >
              <CalendarClock class="h-4 w-4 text-indigo-400" />
              <span>Soạn & Hẹn giờ bài vào đây</span>
            </button>

            <div class="my-1 border-t border-slate-800" />

            <button
              v-if="activeMenuConv.chatType === 'private' || activeMenuConv.chatType === 'group'"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-amber-300 transition hover:bg-amber-500/10"
              @click="handleConvMenuAction('clear_history')"
            >
              <Eraser class="h-4 w-4" />
              <span>Xoá lịch sử tin nhắn</span>
            </button>

            <button
              v-if="activeMenuConv.chatType === 'private'"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-rose-400 transition hover:bg-rose-500/10"
              @click="handleConvMenuAction('block_user')"
            >
              <Ban class="h-4 w-4" />
              <span>Chặn người dùng</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-rose-400 transition hover:bg-rose-500/15"
              @click="handleConvMenuAction('delete_or_leave')"
            >
              <Trash2 v-if="activeMenuConv.chatType === 'private'" class="h-4 w-4" />
              <LogOut v-else class="h-4 w-4" />
              <span>
                {{
                  activeMenuConv.chatType === 'private'
                    ? 'Xoá cuộc trò chuyện'
                    : activeMenuConv.chatType === 'channel'
                      ? 'Rời kênh'
                      : 'Rời nhóm'
                }}
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- Mobile Bottom Action Sheet (Long-Press or ⋯ button on < lg) -->
      <div
        v-else-if="activeMenuConv && convMenuMode === 'sheet'"
        class="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-xs"
        @click.self="closeConvMenu"
      >
        <div
          class="w-full rounded-t-3xl border-t border-slate-700/80 bg-slate-900 px-4 pt-2.5 shadow-2xl"
          style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
        >
          <div class="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-700" />

          <!-- Header Preview -->
          <div class="mb-3 flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/80 p-3">
            <TelegramAvatar
              :account-id="activeMenuConv.accountId"
              :entity-id="activeMenuConv.chatId"
              :has-photo="activeMenuConv.hasPhoto !== false"
              :name="activeMenuConv.chatTitle"
              :fallback-color="activeMenuConv.accountColor"
              size="md"
            />
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-bold text-white">{{ activeMenuConv.chatTitle }}</p>
              <p class="mt-0.5 truncate text-[11px] text-slate-400">
                {{
                  activeMenuConv.chatType === 'private'
                    ? 'Tin nhắn riêng (DM)'
                    : activeMenuConv.chatType === 'channel'
                      ? 'Kênh Telegram'
                      : 'Nhóm Telegram'
                }}
                · {{ accountsStore.getAccountById(activeMenuConv.accountId)?.nick || activeMenuConv.accountNick }}
              </p>
            </div>
          </div>

          <div class="max-h-[60vh] divide-y divide-slate-800/80 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-950/70 text-sm">
            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleConvMenuAction('profile')"
            >
              <User v-if="activeMenuConv.chatType === 'private'" class="h-4 w-4 text-sky-400" />
              <Info v-else class="h-4 w-4 text-sky-400" />
              <span>{{ activeMenuConv.chatType === 'private' ? 'Xem hồ sơ người dùng' : 'Thông tin nhóm / kênh' }}</span>
            </button>

            <button
              v-if="activeMenuConv.unreadCount > 0"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleConvMenuAction('peek')"
            >
              <EyeOff class="h-4 w-4 text-amber-300" />
              <span>Xem trước, không báo đã xem</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleConvMenuAction('toggle_read')"
            >
              <CheckCheck v-if="activeMenuConv.unreadCount > 0" class="h-4 w-4 text-emerald-400" />
              <Mail v-else class="h-4 w-4 text-sky-400" />
              <span>{{ activeMenuConv.unreadCount > 0 ? 'Đánh dấu đã đọc' : 'Đánh dấu chưa đọc' }}</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleConvMenuAction('toggle_pin')"
            >
              <PinOff v-if="activeMenuConv.pinned" class="h-4 w-4 text-sky-400" />
              <Pin v-else class="h-4 w-4 text-slate-300" />
              <span>{{ activeMenuConv.pinned ? 'Bỏ ghim cuộc trò chuyện' : 'Ghim lên đầu' }}</span>
            </button>

            <button
              v-if="activeMenuConv.muted"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="runConvMute(activeMenuConv, false)"
            >
              <Bell class="h-4 w-4 text-emerald-400" />
              <span>Bật lại thông báo</span>
            </button>
            <div v-else class="px-4 py-3">
              <div class="mb-2 flex items-center gap-3 text-slate-100">
                <BellOff class="h-4 w-4 text-amber-400" />
                <span>Tắt thông báo</span>
              </div>
              <div class="grid grid-cols-4 gap-1.5 text-xs">
                <button
                  type="button"
                  class="rounded-xl bg-slate-800 py-2 font-medium text-slate-200 active:bg-sky-500/25"
                  @click="runConvMute(activeMenuConv, true, 3600, '1 giờ')"
                >
                  1 giờ
                </button>
                <button
                  type="button"
                  class="rounded-xl bg-slate-800 py-2 font-medium text-slate-200 active:bg-sky-500/25"
                  @click="runConvMute(activeMenuConv, true, 28800, '8 giờ')"
                >
                  8 giờ
                </button>
                <button
                  type="button"
                  class="rounded-xl bg-slate-800 py-2 font-medium text-slate-200 active:bg-sky-500/25"
                  @click="runConvMute(activeMenuConv, true, 172800, '2 ngày')"
                >
                  2 ngày
                </button>
                <button
                  type="button"
                  class="rounded-xl bg-rose-500/20 py-2 font-semibold text-rose-300 active:bg-rose-500/30"
                  @click="runConvMute(activeMenuConv, true, null, 'vĩnh viễn')"
                >
                  Tắt hẳn
                </button>
              </div>
            </div>

            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleConvMenuAction('toggle_archive')"
            >
              <ArchiveRestore v-if="activeMenuConv.archived" class="h-4 w-4 text-amber-300" />
              <Archive v-else class="h-4 w-4 text-slate-300" />
              <span>{{ activeMenuConv.archived ? 'Đưa ra ngoài (Unarchive)' : 'Lưu trữ (Archive)' }}</span>
            </button>

            <button
              v-if="activeMenuConv.chatType !== 'private'"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleConvMenuAction('toggle_watch')"
            >
              <EyeOff v-if="getConvWatchInbox(activeMenuConv)" class="h-4 w-4 text-amber-400" />
              <Eye v-else class="h-4 w-4 text-emerald-400" />
              <span>{{ getConvWatchInbox(activeMenuConv) ? 'Tắt theo dõi Inbox nhóm' : 'Bật theo dõi Inbox nhóm' }}</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleConvMenuAction('schedule_post')"
            >
              <CalendarClock class="h-4 w-4 text-indigo-400" />
              <span>Soạn & Hẹn giờ bài vào đây</span>
            </button>

            <button
              v-if="activeMenuConv.chatType === 'private' || activeMenuConv.chatType === 'group'"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-amber-300 active:bg-amber-500/10"
              @click="handleConvMenuAction('clear_history')"
            >
              <Eraser class="h-4 w-4" />
              <span>Xoá lịch sử tin nhắn</span>
            </button>

            <button
              v-if="activeMenuConv.chatType === 'private'"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-rose-400 active:bg-rose-500/10"
              @click="handleConvMenuAction('block_user')"
            >
              <Ban class="h-4 w-4" />
              <span>Chặn người dùng</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-rose-400 active:bg-rose-500/15"
              @click="handleConvMenuAction('delete_or_leave')"
            >
              <Trash2 v-if="activeMenuConv.chatType === 'private'" class="h-4 w-4" />
              <LogOut v-else class="h-4 w-4" />
              <span>
                {{
                  activeMenuConv.chatType === 'private'
                    ? 'Xoá cuộc trò chuyện'
                    : activeMenuConv.chatType === 'channel'
                      ? 'Rời kênh'
                      : 'Rời nhóm'
                }}
              </span>
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Profile Viewer launched directly from Conversation List options -->
    <TelegramProfileModal
      v-if="profileModalAccountId"
      :open="profileModalOpen"
      :account-id="profileModalAccountId"
      :target="profileModalTarget"
      :allow-tag="false"
      @close="profileModalOpen = false"
      @navigate-target="(next) => { profileModalTarget = next; }"
    />

    <!-- Modal: Open any synced dialog on demand -->
    <div
      v-if="showOpenDialogModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      @click.self="showOpenDialogModal = false"
    >
      <div class="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div class="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
          <h3 class="text-sm font-bold text-white">Tìm nhanh nhóm / chat từ Telegram</h3>
          <button type="button" class="text-slate-400 hover:text-white" @click="showOpenDialogModal = false">
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="space-y-2.5 border-b border-slate-800 p-3.5 text-xs">
          <AccountSelectDropdown
            v-model="pickerAccountId"
            placeholder="-- Chọn tài khoản Telegram --"
            :show-online-badge="true"
            @change="handlePickerAccountChange"
          />
          <input
            v-model="pickerSearch"
            type="text"
            placeholder="Lọc tên nhóm / người dùng hoặc nhập @username, link t.me/..."
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            @keydown.enter.prevent="directTargetMatch && openDirectTargetInInbox()"
          />
          <button
            v-if="directTargetMatch"
            type="button"
            :disabled="!pickerAccountId || openingDirectTarget"
            class="flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-3 py-2 text-left text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-50"
            @click="openDirectTargetInInbox"
          >
            <span class="flex min-w-0 items-center gap-2">
              <UserPlus class="h-4 w-4 shrink-0 text-emerald-400" />
              <span class="truncate">
                Mở cuộc trò chuyện trực tiếp với <b class="font-mono text-white">{{ directTargetMatch.normalizedTarget }}</b>
              </span>
            </span>
            <Loader2 v-if="openingDirectTarget" class="h-4 w-4 shrink-0 animate-spin text-emerald-300" />
            <span v-else class="shrink-0 text-[11px] text-emerald-300">Mở ngay</span>
          </button>
        </div>

        <div class="flex-1 overflow-y-auto p-2">
          <p v-if="pickerDialogs.length === 0 && !directTargetMatch" class="py-8 text-center text-xs text-slate-500">
            Chưa có danh sách nhóm khớp từ khoá. Bạn có thể nhập <b>@username</b> hoặc dán link <b>t.me/...</b> ở trên để mở chat mới ngay.
          </p>
          <button
            v-for="dlg in pickerDialogs"
            :key="dlg.id"
            type="button"
            class="flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs hover:bg-slate-800"
            :disabled="openingDialogId === dlg.id"
            @click="openDialogInInbox(dlg.id)"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <TelegramAvatar
                :account-id="pickerAccountId"
                :entity-id="dlg.id"
                :has-photo="dlg.hasPhoto !== false"
                :name="dlg.title"
                size="sm"
              />
              <div class="min-w-0">
                <p class="flex items-center gap-1.5 truncate font-medium text-slate-100">
                  <ChatTypeIcon :type="dlg.type" :is-forum="dlg.isForum" />
                  <span class="truncate">{{ dlg.title }}</span>
                  <span v-if="dlg.archived" class="ml-1 shrink-0 rounded bg-slate-800 px-1 py-0.5 text-[10px] text-slate-400">
                    Archive
                  </span>
                </p>
                <p class="text-[11px] text-slate-500">
                  {{ dlg.type }} {{ dlg.username ? `· @${dlg.username}` : '' }}
                </p>
              </div>
            </div>
            <Loader2 v-if="openingDialogId === dlg.id" class="h-4 w-4 animate-spin text-sky-400" />
            <span v-else class="text-[11px] text-sky-400">Mở</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Remarketing / Broadcast by CRM Tag Modal -->
    <TagBroadcastModal
      :open="showBroadcastModal"
      :initial-account-id="selectedAccountId"
      :initial-tag-id="
        activeTagFilter !== 'all' && activeTagFilter !== '__reminders__'
          ? activeTagFilter
          : undefined
      "
      @close="showBroadcastModal = false"
    />
  </div>
</template>
