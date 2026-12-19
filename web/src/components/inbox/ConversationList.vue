<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  Archive,
  ArrowLeft,
  AtSign,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Loader2,
  MessageCircle,
  Pin,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { fetchBatchOutboxReadStatus } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { ConversationDoc, MessageReaderItem, OutboxReadStatusItem } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { formatShortTime } from '@/utils/time';

const props = withDefaults(
  defineProps<{
    selectedAccountId?: string;
  }>(),
  {
    selectedAccountId: 'all',
  }
);

const inboxStore = useInboxStore();
const accountsStore = useAccountsStore();
const toast = useToastStore();

const search = ref('');
const folderView = ref<'main' | 'archived' | 'all'>('main');
const activeTab = ref<'all' | 'unread' | 'dm' | 'mention_reply' | 'group'>('all');

// On-demand open any dialog from synced dialogs
const showOpenDialogModal = ref(false);
const pickerAccountId = ref('');
const pickerSearch = ref('');
const openingDialogId = ref<string | null>(null);
const markingAllRead = ref(false);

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
  const list = accountScopedConvs.value.filter((c) => {
    const isArchived = Boolean(c.archived);
    if (!q) {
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
    if (q) {
      const hay = `${c.chatTitle} ${c.accountNick} ${c.lastMessageText} ${c.lastMessageSender}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Mirror real Telegram order: Pinned chats first, then newest lastMessageAt
  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
  });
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

onBeforeUnmount(() => {
  if (outboxDebounceTimer) window.clearTimeout(outboxDebounceTimer);
  if (outboxPollTimer) window.clearInterval(outboxPollTimer);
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

async function markAllVisibleRead() {
  const accName = activeAccountMeta.value ? activeAccountMeta.value.nick : 'tất cả 11 nick';
  const folderName =
    folderView.value === 'main'
      ? 'mục Bên ngoài'
      : folderView.value === 'archived'
        ? 'mục Archive'
        : 'cả Bên ngoài & Archive';
  if (!confirm(`Đánh dấu ĐÃ XEM TẤT CẢ tin nhắn chưa đọc của ${accName} (${folderName})?`)) {
    return;
  }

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
    toast.success(`Đã đánh dấu đã xem ${res.cleared ?? 0} hội thoại!`);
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
    const res = await dispatchWorkerCommand<{ conversationId: string }>(
      'fetch_history',
      { chatId, limit: 40 },
      pickerAccountId.value
    );
    inboxStore.selectConversation(res.conversationId || `${pickerAccountId.value}__${chatId}`);
    showOpenDialogModal.value = false;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    openingDialogId.value = null;
  }
}
</script>

<template>
  <div class="flex h-full w-84 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70">
    <!-- Top Header + Search -->
    <div class="space-y-2.5 border-b border-slate-800 p-3.5">
      <div class="flex items-center justify-between">
        <div class="flex min-w-0 items-center gap-2">
          <button
            v-if="folderView === 'archived'"
            type="button"
            class="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Quay lại Hộp thư chính"
            @click="folderView = 'main'"
          >
            <ArrowLeft class="h-4 w-4" />
          </button>
          <h2 class="truncate text-sm font-bold text-white">
            {{
              folderView === 'archived'
                ? 'Archived Chats'
                : activeAccountMeta
                  ? activeAccountMeta.nick
                  : 'Tất cả 11 nick'
            }}
          </h2>
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            :disabled="markingAllRead"
            class="flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300 disabled:opacity-50"
            title="Đánh dấu đã xem tất cả tin nhắn chưa đọc trong mục này"
            @click="markAllVisibleRead"
          >
            <Loader2 v-if="markingAllRead" class="h-3.5 w-3.5 animate-spin text-sky-400" />
            <CheckCheck v-else class="h-3.5 w-3.5" />
            <span>Đã xem hết</span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/25"
            title="Tìm mở nhóm/chat từ danh sách đã đồng bộ"
            @click="openDialogPicker"
          >
            <Plus class="h-3.5 w-3.5" />
            <span>Tìm chat</span>
          </button>
        </div>
      </div>

      <div class="relative">
        <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
        <input
          v-model="search"
          type="text"
          placeholder="Tìm khách hàng, nhóm (cả Main & Archive)..."
          class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
        />
      </div>

      <!-- Folder Switcher: Main | Archive | All -->
      <div class="grid grid-cols-3 gap-1 rounded-xl bg-slate-950/80 p-1 text-[11px] font-semibold">
        <button
          type="button"
          class="rounded-lg py-1 transition"
          :class="
            folderView === 'main'
              ? 'bg-slate-800 text-white shadow'
              : 'text-slate-400 hover:text-slate-200'
          "
          @click="folderView = 'main'"
        >
          Bên ngoài
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1 transition"
          :class="
            folderView === 'archived'
              ? 'bg-slate-800 text-white shadow'
              : 'text-slate-400 hover:text-slate-200'
          "
          @click="folderView = 'archived'"
        >
          <Archive class="h-3 w-3" />
          <span>Archive</span>
          <span
            v-if="archivedSummary.count > 0"
            class="rounded-full bg-slate-700 px-1.5 text-[10px] text-slate-200"
          >
            {{ archivedSummary.count }}
          </span>
        </button>
        <button
          type="button"
          class="rounded-lg py-1 transition"
          :class="
            folderView === 'all'
              ? 'bg-slate-800 text-white shadow'
              : 'text-slate-400 hover:text-slate-200'
          "
          @click="folderView = 'all'"
        >
          Tất cả
        </button>
      </div>

      <!-- Category Tabs -->
      <div class="flex gap-1 overflow-x-auto pb-0.5 text-[11px] font-medium">
        <button
          v-for="t in [
            { id: 'all', label: 'Tất cả' },
            { id: 'unread', label: 'Chưa đọc' },
            { id: 'dm', label: 'DM' },
            { id: 'mention_reply', label: 'Reply/Tag' },
            { id: 'group', label: 'Nhóm' },
          ]"
          :key="t.id"
          type="button"
          class="shrink-0 rounded-lg px-2.5 py-1 transition"
          :class="
            activeTab === t.id
              ? 'bg-sky-500 text-white'
              : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
          "
          @click="activeTab = t.id as typeof activeTab"
        >
          {{ t.label }}
        </button>
      </div>
    </div>

    <!-- Conversation List -->
    <div class="flex-1 overflow-y-auto">
      <!-- Archive Mute Quick Toggle Bar when inside Archived Chats -->
      <div
        v-if="folderView === 'archived'"
        class="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/80 px-3.5 py-2 text-[11px]"
      >
        <span class="text-slate-400">Thông báo mục Archive:</span>
        <button
          type="button"
          class="flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition"
          :class="
            inboxStore.notifSettings.muteArchive
              ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/25'
              : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25'
          "
          @click="toggleArchiveNotifications"
        >
          <BellOff v-if="inboxStore.notifSettings.muteArchive" class="h-3 w-3" />
          <Bell v-else class="h-3 w-3" />
          <span>{{ inboxStore.notifSettings.muteArchive ? 'Đang tắt TB Archive' : 'Đang bật TB Archive' }}</span>
        </button>
      </div>

      <!-- Real Telegram-style Archived Chats row at top of Main list -->
      <button
        v-if="folderView === 'main' && !search && archivedSummary.count > 0"
        type="button"
        class="flex w-full items-center gap-3 border-b border-slate-800 bg-slate-900/95 px-3.5 py-2.5 text-left transition hover:bg-slate-800/70"
        @click="folderView = 'archived'"
      >
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-700 text-slate-200">
          <Archive class="h-5 w-5" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-2">
            <span class="flex items-center gap-1.5 text-xs font-bold text-slate-100">
              <span>Archived Chats</span>
              <BellOff
                v-if="inboxStore.notifSettings.muteArchive"
                class="h-3 w-3 text-slate-400"
                title="Đã tắt thông báo mục Archive"
              />
            </span>
          </div>
          <p class="mt-0.5 truncate text-[11px] text-slate-400">
            {{ archivedSummary.count }} cuộc trò chuyện · {{ archivedSummary.previewNames }}
          </p>
        </div>
      </button>

      <div
        v-if="filteredConversations.length === 0"
        class="px-5 py-12 text-center text-xs text-slate-500"
      >
        <MessageCircle class="mx-auto mb-2 h-8 w-8 opacity-40" />
        <p class="font-medium text-slate-400">Chưa có hội thoại nào ở mục này</p>
        <p class="mt-1 leading-relaxed">
          Hãy vào mục <b>Tài khoản</b> đăng nhập OTP và bấm <b>Đồng bộ nhóm</b> — toàn bộ chat bên ngoài, Archive và ảnh đại diện thật từ Telegram sẽ tự hiện đầy đủ tại đây.
        </p>
      </div>

      <button
        v-for="conv in filteredConversations"
        :key="conv.id"
        type="button"
        class="flex w-full items-start gap-3 border-b border-slate-800/60 px-3.5 py-3 text-left transition"
        :class="
          inboxStore.activeConversationId === conv.id
            ? 'bg-sky-500/12'
            : 'hover:bg-slate-800/40'
        "
        @click="inboxStore.selectConversation(conv.id)"
      >
        <!-- Real Telegram Group Photo / User Avatar -->
        <div class="relative shrink-0">
          <TelegramAvatar
            :account-id="conv.accountId"
            :entity-id="conv.chatId"
            :has-photo="conv.hasPhoto !== false"
            :name="conv.chatTitle"
            :fallback-color="conv.accountColor"
            size="md"
          />
          <span
            class="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-slate-900 bg-slate-800 text-slate-200"
          >
            <Users v-if="conv.chatType !== 'private'" class="h-2.5 w-2.5" />
            <MessageCircle v-else class="h-2.5 w-2.5" />
          </span>
        </div>

        <!-- Meta -->
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-2">
            <p class="flex min-w-0 items-center gap-1 truncate text-xs font-semibold text-white">
              <Pin v-if="conv.pinned" class="h-3 w-3 shrink-0 text-sky-400" />
              <span class="truncate">{{ conv.chatTitle }}</span>
              <BellOff
                v-if="conv.muted"
                class="h-3 w-3 shrink-0 text-slate-500"
                title="Đã tắt thông báo"
              />
            </p>
            <span class="shrink-0 text-[10px] text-slate-500">
              {{ formatShortTime(conv.lastMessageAt) }}
            </span>
          </div>

          <div class="mt-0.5 flex flex-wrap items-center gap-1">
            <span
              class="inline-flex max-w-28 items-center gap-1 truncate rounded px-1.5 py-0.5 text-[10px] font-semibold"
              :style="{
                backgroundColor: `${conv.accountColor || '#0ea5e9'}24`,
                color: conv.accountColor || '#38bdf8',
              }"
            >
              {{ conv.accountNick }}
            </span>
            <span
              v-if="conv.archived && folderView !== 'archived'"
              class="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
            >
              <Archive class="h-2.5 w-2.5" />
              Archive
            </span>
            <span
              v-if="conv.category === 'mention_reply'"
              class="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-300"
            >
              <AtSign class="h-2.5 w-2.5" />
              Reply/Tag
            </span>
          </div>

          <div class="mt-1 flex items-center justify-between gap-2">
            <p class="truncate text-xs text-slate-400">
              <span v-if="conv.lastMessageOut" class="text-sky-400">Bạn: </span>
              <span v-else-if="conv.chatType !== 'private' && conv.lastMessageSender" class="text-slate-300">
                {{ conv.lastMessageSender }}:
              </span>
              {{ conv.lastMessageText || '...' }}
            </p>
            <div
              v-if="inboxStore.shouldCountUnread(conv)"
              class="flex shrink-0 items-center gap-1"
            >
              <span
                v-if="conv.unreadMentionsCount && conv.unreadMentionsCount > 0"
                class="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-slate-950"
                title="Có tin nhắn @mention bạn"
              >
                @
              </span>
              <span
                v-if="conv.unreadCount > 0"
                class="rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
              >
                {{ conv.unreadCount }}
              </span>
            </div>
          </div>

          <!-- Seen / Read status + Reader Avatars for Main (Bên ngoài) outgoing chats -->
          <div
            v-if="getMainReadState(conv).show"
            class="mt-1 flex items-center justify-between gap-2"
            :title="getMainReadState(conv).tooltip"
          >
            <div
              v-if="getMainReadState(conv).isRead"
              class="flex min-w-0 items-center gap-1.5 text-[10px] text-sky-400"
            >
              <span class="inline-flex shrink-0 items-center gap-0.5 font-medium">
                <CheckCheck class="h-3 w-3" />
                <span>Đã xem</span>
              </span>
              <div
                v-if="getMainReadState(conv).readers.length > 0"
                class="flex items-center -space-x-1"
              >
                <TelegramAvatar
                  v-for="reader in getMainReadState(conv).readers.slice(0, 4)"
                  :key="reader.id"
                  :account-id="conv.accountId"
                  :entity-id="reader.id"
                  :has-photo="reader.hasPhoto"
                  :name="reader.name"
                  fallback-color="#334155"
                  size="xxs"
                  class="ring-1 ring-slate-900"
                  :title="reader.name"
                />
                <span
                  v-if="getMainReadState(conv).readers.length > 4"
                  class="pl-1.5 text-[9px] font-semibold text-slate-400"
                >
                  +{{ getMainReadState(conv).readers.length - 4 }}
                </span>
              </div>
              <span
                v-if="getMainReadState(conv).readers.length === 1 && conv.chatType !== 'private'"
                class="truncate text-[10px] text-slate-400"
              >
                {{ getMainReadState(conv).readers[0].name }}
              </span>
            </div>

            <div
              v-else
              class="inline-flex items-center gap-0.5 text-[10px] text-slate-500"
            >
              <Check class="h-3 w-3" />
              <span>Đã gửi</span>
            </div>
          </div>
        </div>
      </button>
    </div>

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
          <select
            v-model="pickerAccountId"
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            @change="handlePickerAccountChange"
          >
            <option value="">-- Chọn tài khoản --</option>
            <option v-for="acc in accountsStore.accounts" :key="acc.id" :value="acc.id">
              {{ acc.nick }} ({{ acc.status }})
            </option>
          </select>
          <input
            v-model="pickerSearch"
            type="text"
            placeholder="Lọc tên nhóm / người dùng..."
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>

        <div class="flex-1 overflow-y-auto p-2">
          <p v-if="pickerDialogs.length === 0" class="py-8 text-center text-xs text-slate-500">
            Chưa có danh sách nhóm cho tài khoản này. Vào mục <b>Tài khoản</b> bấm <b>Đồng bộ nhóm</b> trước nhé.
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
                <p class="truncate font-medium text-slate-100">
                  {{ dlg.title }}
                  <span v-if="dlg.archived" class="ml-1 rounded bg-slate-800 px-1 py-0.5 text-[10px] text-slate-400">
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
  </div>
</template>
