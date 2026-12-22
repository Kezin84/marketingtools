<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Archive,
  ArrowLeft,
  BellOff,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileText,
  Film,
  Globe,
  History,
  Image,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Send,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-vue-next';
import ChatTypeIcon from '@/components/common/ChatTypeIcon.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramMediaGrid, { type MediaGridItem } from '@/components/common/TelegramMediaGrid.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import SchedulerAccountRail from '@/components/scheduler/SchedulerAccountRail.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { computeClientNextRunAt, useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type {
  CampaignLogDoc,
  DialogDoc,
  NativeScheduledItem,
  ScheduledCampaignDoc,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { renderTelegramHtmlSafe } from '@/utils/telegramFormat';
import { formatDateTimeVN } from '@/utils/time';

const route = useRoute();
const router = useRouter();
const accountsStore = useAccountsStore();
const authStore = useAuthStore();
const confirmModal = useConfirmStore();
const layoutStore = useLayoutStore();
const mobileAcc = useMobileAccountStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

// Top-level mode & account rail / mobile bottom-sheet selection
const activeTab = computed<'native' | 'recurring'>({
  get: () => mobileAcc.schedulerMode,
  set: (val) => {
    mobileAcc.schedulerMode = val;
  },
});
const selectedAccountId = computed<string>({
  get: () => mobileAcc.schedulerAccountId,
  set: (val) => {
    mobileAcc.schedulerAccountId = val;
  },
});

// Middle list search & filters
const search = ref('');
const folderView = ref<'main' | 'archived' | 'all'>('main');
const dialogFilter = ref<'all' | 'has_scheduled' | 'group' | 'channel' | 'forum' | 'private'>('all');
const campaignFilter = ref<'all' | 'enabled' | 'paused' | 'daily' | 'weekly' | 'interval'>('all');

// Native Scheduled state
const selectedChatId = ref<string>(''); // '' = All synced native items for selectedAccountId
const loadingNative = ref(false);
const busyNativeId = ref<string | null>(null);
const deletingAllNative = ref(false);
const autoSyncedNativeChats = new Set<string>();
const mobileDetailOpen = ref(false);

watch(
  () => mobileAcc.sheetPickTick,
  () => {
    if (!route.path.startsWith('/scheduler')) return;
    if (selectedAccountId.value === 'all') {
      handleSelectAllRecurring();
    } else if (selectedAccountId.value) {
      handleSelectAccount(selectedAccountId.value);
    }
  }
);

// Recurring Campaign state
const selectedCampaignId = ref<string | null>(null);
const busyCampaignId = ref<string | null>(null);
const loadingLogs = ref(false);
const activeLogs = ref<CampaignLogDoc[]>([]);

watch(
  () => accountsStore.orderedAccounts,
  (list) => {
    if (!selectedAccountId.value && list.length > 0) {
      const first = list.find((a) => a.status === 'online') || list[0];
      selectedAccountId.value = first.id;
      accountsStore.watchDialogs(first.id);
      accountsStore.watchNativeScheduled(first.id);
    }
  },
  { immediate: true }
);

watch(
  () => schedulesStore.campaigns,
  (list) => {
    if (activeTab.value === 'recurring' && list.length > 0) {
      if (!selectedCampaignId.value || !list.some((c) => c.id === selectedCampaignId.value)) {
        void selectCampaign(list[0].id);
      }
    }
  },
  { immediate: true }
);

function handleSelectAccount(accountId: string) {
  selectedAccountId.value = accountId;
  selectedChatId.value = '';
  mobileDetailOpen.value = false;
  if (accountId && accountId !== 'all') {
    accountsStore.watchDialogs(accountId);
    accountsStore.watchNativeScheduled(accountId);
  }
}

function handleSelectAllRecurring() {
  activeTab.value = 'recurring';
  selectedAccountId.value = 'all';
  mobileDetailOpen.value = false;
  if (!selectedCampaignId.value && schedulesStore.campaigns.length > 0) {
    void selectCampaign(schedulesStore.campaigns[0].id);
  }
}

function switchTab(tab: 'native' | 'recurring') {
  activeTab.value = tab;
  search.value = '';
  if (tab === 'native' && (!selectedAccountId.value || selectedAccountId.value === 'all')) {
    const first =
      accountsStore.onlineAccounts[0] || accountsStore.orderedAccounts[0];
    if (first) {
      handleSelectAccount(first.id);
    }
  } else if (tab === 'recurring') {
    const firstVisible = filteredCampaigns.value[0] || schedulesStore.campaigns[0];
    if (
      firstVisible &&
      (!selectedCampaignId.value ||
        !filteredCampaigns.value.some((c) => c.id === selectedCampaignId.value))
    ) {
      void selectCampaign(firstVisible.id);
    }
  }
}

const activeAccount = computed(() =>
  selectedAccountId.value && selectedAccountId.value !== 'all'
    ? accountsStore.getAccountById(selectedAccountId.value) || null
    : null
);

// --- NATIVE SCHEDULED COMPUTEDS ---
const accountAllNativeItems = computed<NativeScheduledItem[]>(() => {
  if (!selectedAccountId.value || selectedAccountId.value === 'all') return [];
  return accountsStore.nativeScheduledByAccount[selectedAccountId.value] || [];
});

const nativeCountByChat = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {};
  for (const item of accountAllNativeItems.value) {
    map[item.chatId] = (map[item.chatId] || 0) + 1;
  }
  return map;
});

const rawAccountDialogs = computed<DialogDoc[]>(() => {
  if (!selectedAccountId.value || selectedAccountId.value === 'all') return [];
  return accountsStore.dialogsByAccount[selectedAccountId.value] || [];
});

const archivedSummary = computed(() => {
  const archivedList = rawAccountDialogs.value.filter((d) => Boolean(d.archived));
  return {
    count: archivedList.length,
    previewNames: archivedList
      .slice(0, 3)
      .map((d) => d.title)
      .join(', '),
  };
});

const filteredDialogs = computed<DialogDoc[]>(() => {
  const q = search.value.trim().toLowerCase();
  const list = rawAccountDialogs.value.filter((d) => {
    const isArchived = Boolean(d.archived);
    if (!q) {
      if (folderView.value === 'main' && isArchived) return false;
      if (folderView.value === 'archived' && !isArchived) return false;
    }
    if (dialogFilter.value === 'has_scheduled' && !(nativeCountByChat.value[d.id] > 0)) {
      return false;
    }
    if (dialogFilter.value === 'group' && d.type !== 'group' && d.type !== 'supergroup') {
      return false;
    }
    if (dialogFilter.value === 'channel' && d.type !== 'channel') return false;
    if (dialogFilter.value === 'forum' && !d.isForum) return false;
    if (dialogFilter.value === 'private' && d.type !== 'private') return false;
    if (q) {
      const hay = `${d.title} ${d.username || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...list].sort((a, b) => {
    const schedDiff =
      Number((nativeCountByChat.value[b.id] || 0) > 0) -
      Number((nativeCountByChat.value[a.id] || 0) > 0);
    if (schedDiff !== 0) return schedDiff;
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
  });
});

const selectedDialog = computed<DialogDoc | null>(() =>
  rawAccountDialogs.value.find((d) => d.id === selectedChatId.value) || null
);

const visibleNativeItems = computed<NativeScheduledItem[]>(() => {
  const list = accountAllNativeItems.value;
  const filtered = selectedChatId.value
    ? list.filter((i) => i.chatId === selectedChatId.value)
    : list;
  return [...filtered].sort((a, b) => a.scheduleDate - b.scheduleDate);
});

const groupedNativeItems = computed(() => {
  const groups: Array<{ dateKey: string; label: string; items: NativeScheduledItem[] }> = [];
  const map = new Map<string, NativeScheduledItem[]>();
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  const keyOf = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayKey = keyOf(today);
  const tomorrowKey = keyOf(tomorrow);

  for (const item of visibleNativeItems.value) {
    const d = new Date(item.scheduleDate * 1000);
    const dk = keyOf(d);
    let bucket = map.get(dk);
    if (!bucket) {
      bucket = [];
      map.set(dk, bucket);
      const formatted = new Intl.DateTimeFormat('vi-VN', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(d);
      const prefix =
        dk === todayKey ? 'Hôm nay · ' : dk === tomorrowKey ? 'Ngày mai · ' : '';
      groups.push({ dateKey: dk, label: `${prefix}${formatted}`, items: bucket });
    }
    bucket.push(item);
  }
  return groups;
});

function formatCountdown(scheduleUnixSec: number): string {
  const diffMs = scheduleUnixSec * 1000 - Date.now();
  if (diffMs <= 0) return 'Sắp gửi ngay';
  const totalMin = Math.floor(diffMs / 60_000);
  if (totalMin < 60) return `còn ${totalMin} phút`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) return mins > 0 ? `còn ${hours}g ${mins}p` : `còn ${hours} giờ`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `còn ${days} ngày ${remHours}g` : `còn ${days} ngày`;
}

function selectNativeChat(chatId: string) {
  selectedChatId.value = chatId;
  mobileDetailOpen.value = true;
  if (!chatId || !selectedAccountId.value || selectedAccountId.value === 'all') return;
  const cacheKey = `${selectedAccountId.value}__${chatId}`;
  if (!autoSyncedNativeChats.has(cacheKey)) {
    autoSyncedNativeChats.add(cacheKey);
    void refreshNativeScheduled(true);
  }
}

async function refreshNativeScheduled(silentToast = false) {
  if (!selectedAccountId.value || selectedAccountId.value === 'all' || !selectedChatId.value) {
    if (!silentToast) {
      toast.error('Hãy chọn 1 nhóm cụ thể ở cột giữa để đồng bộ lịch hẹn từ Telegram.');
    }
    return;
  }
  const accId = selectedAccountId.value;
  const chatId = selectedChatId.value;
  const dlg = rawAccountDialogs.value.find((d) => d.id === chatId);
  loadingNative.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      count: number;
      items?: NativeScheduledItem[];
    }>(
      'fetch_native_scheduled',
      { chatId, chatTitle: dlg?.title || chatId },
      accId
    );
    if (Array.isArray(res.items)) {
      const existing = accountsStore.nativeScheduledByAccount[accId] || [];
      const others = existing.filter((i) => i.chatId !== chatId);
      accountsStore.nativeScheduledByAccount = {
        ...accountsStore.nativeScheduledByAccount,
        [accId]: [...others, ...res.items].sort((a, b) => a.scheduleDate - b.scheduleDate),
      };
    }
    if (!silentToast) {
      toast.success(`Tìm thấy ${res.count ?? 0} bài đang hẹn giờ trên Telegram cho nhóm này.`);
    }
  } catch (err) {
    autoSyncedNativeChats.delete(`${accId}__${chatId}`);
    if (!silentToast) toast.error((err as Error).message);
  } finally {
    loadingNative.value = false;
  }
}

async function sendNativeNow(item: NativeScheduledItem) {
  busyNativeId.value = item.id;
  try {
    await dispatchWorkerCommand(
      'send_native_now',
      { chatId: item.chatId, messageIds: [item.telegramMsgId] },
      item.accountId
    );
    accountsStore.nativeScheduledByAccount = {
      ...accountsStore.nativeScheduledByAccount,
      [item.accountId]: (accountsStore.nativeScheduledByAccount[item.accountId] || []).filter(
        (x) => x.id !== item.id
      ),
    };
    toast.success('Đã gửi bài hẹn giờ ngay lập tức!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyNativeId.value = null;
  }
}

async function deleteNativeItem(item: NativeScheduledItem) {
  const ok = await confirmModal.ask({
    title: 'Xoá bài hẹn giờ trên Telegram',
    message: `Bạn có chắc muốn xoá bài hẹn giờ #${item.telegramMsgId} trong "${item.chatTitle}"?`,
    detail: 'Bài viết sẽ bị gỡ khỏi hàng đợi Scheduled Messages trên máy chủ Telegram và không thể hoàn tác.',
    confirmText: 'Xoá lịch này',
    variant: 'danger',
  });
  if (!ok) return;
  busyNativeId.value = item.id;
  try {
    await dispatchWorkerCommand(
      'delete_native_scheduled',
      { chatId: item.chatId, messageIds: [item.telegramMsgId] },
      item.accountId
    );
    accountsStore.nativeScheduledByAccount = {
      ...accountsStore.nativeScheduledByAccount,
      [item.accountId]: (accountsStore.nativeScheduledByAccount[item.accountId] || []).filter(
        (x) => x.id !== item.id
      ),
    };
    toast.success('Đã xoá bài hẹn giờ trên Telegram.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyNativeId.value = null;
  }
}

async function deleteAllNativeInSelectedChat() {
  if (!selectedAccountId.value || !selectedChatId.value || visibleNativeItems.value.length === 0) {
    return;
  }
  const count = visibleNativeItems.value.length;
  const chatName = selectedDialog.value?.title || selectedChatId.value;
  const ok = await confirmModal.ask({
    title: `Xoá tất cả ${count} bài hẹn giờ?`,
    message: `Toàn bộ ${count} bài đang hẹn giờ trên Telegram trong "${chatName}" sẽ bị xoá vĩnh viễn.`,
    detail: 'Thao tác này đồng bộ trực tiếp lên server Telegram (Scheduled Messages) và không thể khôi phục.',
    confirmText: `Xoá hết (${count})`,
    variant: 'danger',
  });
  if (!ok) return;
  deletingAllNative.value = true;
  try {
    const ids = visibleNativeItems.value.map((i) => i.telegramMsgId);
    await dispatchWorkerCommand(
      'delete_native_scheduled',
      { chatId: selectedChatId.value, messageIds: ids },
      selectedAccountId.value
    );
    accountsStore.nativeScheduledByAccount = {
      ...accountsStore.nativeScheduledByAccount,
      [selectedAccountId.value]: (
        accountsStore.nativeScheduledByAccount[selectedAccountId.value] || []
      ).filter((x) => x.chatId !== selectedChatId.value),
    };
    toast.success(`Đã xoá toàn bộ ${count} bài hẹn giờ trong "${chatName}".`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    deletingAllNative.value = false;
  }
}

async function deleteAllSyncedNativeForAccount() {
  if (
    !selectedAccountId.value ||
    selectedAccountId.value === 'all' ||
    accountAllNativeItems.value.length === 0
  ) {
    return;
  }
  const accId = selectedAccountId.value;
  const items = accountAllNativeItems.value;
  const groupedMap = new Map<string, number[]>();
  for (const item of items) {
    const arr = groupedMap.get(item.chatId) || [];
    arr.push(item.telegramMsgId);
    groupedMap.set(item.chatId, arr);
  }
  const groups = Array.from(groupedMap.entries()).map(([chatId, messageIds]) => ({
    chatId,
    messageIds,
  }));
  const count = items.length;
  const chatCount = groups.length;
  const accName = activeAccount.value?.nick || accId;

  const ok = await confirmModal.ask({
    title: `Xoá tất cả ${count} bài đã đồng bộ?`,
    message: `Toàn bộ ${count} bài đang hẹn giờ trên Telegram ở ${chatCount} nhóm của tài khoản "${accName}" sẽ bị xoá vĩnh viễn.`,
    detail:
      'Chỉ xoá các bài đã được đồng bộ hiển thị ở mục này (giãn cách an toàn giữa các nhóm để tránh FloodWait). Thao tác đồng bộ trực tiếp lên server Telegram và không thể hoàn tác.',
    confirmText: `Xoá tất cả (${count})`,
    variant: 'danger',
  });
  if (!ok) return;

  deletingAllNative.value = true;
  try {
    const timeoutMs = Math.max(45_000, chatCount * 3_500);
    const res = await dispatchWorkerCommand<{
      deletedCount?: number;
      deletedKeys?: string[];
      failedChats?: Array<{ chatId: string; error: string }>;
    }>('delete_all_native_scheduled', { groups }, accId, timeoutMs);

    const deletedSet = new Set(res.deletedKeys || []);
    accountsStore.nativeScheduledByAccount = {
      ...accountsStore.nativeScheduledByAccount,
      [accId]: (accountsStore.nativeScheduledByAccount[accId] || []).filter(
        (x) => !deletedSet.has(`${x.chatId}__${x.telegramMsgId}`)
      ),
    };

    const deletedCount = res.deletedCount ?? deletedSet.size;
    const failedCount = res.failedChats?.length ?? 0;
    if (failedCount > 0) {
      toast.info(
        `Đã xoá ${deletedCount}/${count} bài hẹn giờ (${failedCount} nhóm gặp lỗi, giữ lại trong danh sách).`
      );
    } else {
      toast.success(`Đã xoá toàn bộ ${deletedCount} bài hẹn giờ đã đồng bộ ở ${chatCount} nhóm.`);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    deletingAllNative.value = false;
  }
}

// --- RECURRING CAMPAIGNS COMPUTEDS & ACTIONS ---
const filteredCampaigns = computed<ScheduledCampaignDoc[]>(() => {
  const q = search.value.trim().toLowerCase();
  return schedulesStore.campaigns.filter((c) => {
    if (
      selectedAccountId.value &&
      selectedAccountId.value !== 'all' &&
      !c.targets.some((t) => t.accountId === selectedAccountId.value)
    ) {
      return false;
    }
    if (campaignFilter.value === 'enabled' && !c.enabled) return false;
    if (campaignFilter.value === 'paused' && c.enabled) return false;
    if (campaignFilter.value === 'daily' && c.mode !== 'daily') return false;
    if (campaignFilter.value === 'weekly' && c.mode !== 'weekly') return false;
    if (campaignFilter.value === 'interval' && c.mode !== 'interval') return false;
    if (q) {
      const targetHay = c.targets.map((t) => t.chatTitle).join(' ');
      const hay = `${c.name} ${targetHay}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

const selectedCampaign = computed<ScheduledCampaignDoc | null>(
  () => schedulesStore.campaigns.find((c) => c.id === selectedCampaignId.value) || null
);

const previewScriptIndex = ref(0);

watch(
  () => selectedCampaignId.value,
  () => {
    previewScriptIndex.value = 0;
  }
);

const selectedCampaignScriptPosts = computed(() => {
  const c = selectedCampaign.value;
  if (!c) return [];
  if (Array.isArray(c.scriptPosts) && c.scriptPosts.length > 0) {
    return c.scriptPosts;
  }
  return [];
});

const selectedCampaignActivePreviewPost = computed(() => {
  const c = selectedCampaign.value;
  if (!c) return null;
  if (selectedCampaignScriptPosts.value.length > 0) {
    const idx = Math.max(
      0,
      Math.min(selectedCampaignScriptPosts.value.length - 1, previewScriptIndex.value)
    );
    return selectedCampaignScriptPosts.value[idx];
  }
  return {
    id: 'single',
    html: c.html,
    attachments: c.attachments || [],
    linkPreview: c.linkPreview,
    silent: c.silent,
    invertMedia: c.invertMedia,
  };
});

const selectedCampaignMediaItems = computed<MediaGridItem[]>(() =>
  (selectedCampaignActivePreviewPost.value?.attachments || []).map((att) => ({
    id: att.id,
    src: buildUploadedMediaUrl(att.filename, authStore.idToken),
    kind: att.kind,
    alt: att.originalName,
    spoiler: att.spoiler,
  }))
);

async function selectCampaign(campaignId: string, openOnMobile = false) {
  selectedCampaignId.value = campaignId;
  if (openOnMobile) mobileDetailOpen.value = true;
  activeLogs.value = schedulesStore.logsByCampaign[campaignId] || [];
  await reloadSelectedCampaignLogs();
}

async function reloadSelectedCampaignLogs() {
  if (!selectedCampaignId.value) return;
  const id = selectedCampaignId.value;
  loadingLogs.value = true;
  try {
    const logs = await schedulesStore.fetchCampaignLogs(id);
    if (selectedCampaignId.value === id) {
      activeLogs.value = logs;
    }
  } catch {
    // Ignore transient log read errors
  } finally {
    loadingLogs.value = false;
  }
}

async function toggleCampaign(c: ScheduledCampaignDoc) {
  const nextEnabled = !c.enabled;
  const nextRunAt = nextEnabled
    ? computeClientNextRunAt({
        mode: c.mode,
        timeOfDay: c.timeOfDay,
        timeSlots: c.timeSlots,
        daysOfWeek: c.daysOfWeek,
        intervalMinutes: c.intervalMinutes,
        startDate: c.startDate,
        endDate: c.endDate,
      })
    : c.nextRunAt;
  if (nextEnabled && nextRunAt === null) {
    toast.error(
      c.endDate
        ? `Lịch "${c.name}" đã quá ngày kết thúc (${formatYmdVN(c.endDate)}).`
        : `Không có khung giờ hợp lệ trong tương lai cho lịch "${c.name}".`
    );
    return;
  }
  await schedulesStore.toggleCampaignEnabled(c.id, nextEnabled, nextRunAt);
  toast.info(nextEnabled ? `Đã kích hoạt lại "${c.name}"` : `Đã tạm dừng "${c.name}"`);
}

async function runCampaignNow(c: ScheduledCampaignDoc) {
  const ok = await confirmModal.ask({
    title: 'Chạy chiến dịch ngay lập tức',
    message: `Gửi ngay chiến dịch "${c.name}" tới ${c.targets.length} nhóm đích?`,
    confirmText: 'Chạy ngay',
    variant: 'primary',
  });
  if (!ok) return;
  busyCampaignId.value = c.id;
  try {
    const res = await dispatchWorkerCommand<{ summary?: string }>('run_campaign_now', {
      campaignId: c.id,
    });
    toast.success(res.summary || 'Đã chạy xong chiến dịch!');
    await reloadSelectedCampaignLogs();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyCampaignId.value = null;
  }
}

async function removeCampaign(c: ScheduledCampaignDoc) {
  const ok = await confirmModal.ask({
    title: 'Xoá lịch lặp định kỳ',
    message: `Bạn có chắc muốn xoá lịch "${c.name}" khỏi hệ thống?`,
    detail: 'Các bài đã đăng trước đó trên Telegram vẫn giữ nguyên, chỉ dừng lịch chạy tự động về sau.',
    confirmText: 'Xoá lịch',
    variant: 'danger',
  });
  if (!ok) return;
  await schedulesStore.deleteCampaign(c.id);
  if (selectedCampaignId.value === c.id) {
    const next = filteredCampaigns.value.find((x) => x.id !== c.id);
    selectedCampaignId.value = next?.id || null;
  }
  toast.success('Đã xoá lịch.');
}

function goToComposer() {
  const query: Record<string, string> = {
    mode: activeTab.value === 'recurring' ? 'recurring_campaign' : 'native_schedule',
  };
  if (selectedAccountId.value && selectedAccountId.value !== 'all') {
    query.accountId = selectedAccountId.value;
    if (activeTab.value === 'native' && selectedChatId.value) {
      query.chatId = selectedChatId.value;
      if (selectedDialog.value?.title) {
        query.chatTitle = selectedDialog.value.title;
      }
    }
  } else if (activeTab.value === 'recurring' && selectedCampaign.value?.targets?.[0]) {
    const firstTarget = selectedCampaign.value.targets[0];
    query.accountId = firstTarget.accountId;
    query.chatId = firstTarget.chatId;
    if (firstTarget.chatTitle) {
      query.chatTitle = firstTarget.chatTitle;
    }
  }
  void router.push({ path: '/composer', query });
}

function formatYmdVN(ymd?: string | null): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [yr, mo, dy] = ymd.split('-');
  return `${dy}/${mo}/${yr}`;
}

function formatCampaignDateRange(c: ScheduledCampaignDoc): string {
  if (!c.startDate && !c.endDate) return '';
  if (c.startDate && c.endDate) return `${formatYmdVN(c.startDate)} → ${formatYmdVN(c.endDate)}`;
  if (c.startDate) return `Từ ${formatYmdVN(c.startDate)}`;
  return `Tới ${formatYmdVN(c.endDate)}`;
}

function formatModeLabel(c: ScheduledCampaignDoc): string {
  const slots =
    Array.isArray(c.timeSlots) && c.timeSlots.length > 0
      ? c.timeSlots
      : [c.timeOfDay || '09:00'];
  const slotText =
    slots.length === 1
      ? `lúc ${slots[0]}`
      : slots.length <= 3
        ? `lúc ${slots.join(', ')}`
        : `${slots.length} khung giờ (${slots[0]}–${slots[slots.length - 1]})`;
  if (c.mode === 'daily') return `Hàng ngày ${slotText}`;
  if (c.mode === 'weekly') {
    const map: Record<number, string> = {
      0: 'CN',
      1: 'T2',
      2: 'T3',
      3: 'T4',
      4: 'T5',
      5: 'T6',
      6: 'T7',
    };
    const days = (c.daysOfWeek || []).map((d) => map[d] || d).join(', ');
    return `Hàng tuần (${days}) ${slotText}`;
  }
  if (c.mode === 'interval') {
    const mins = c.intervalMinutes || 60;
    const intervalLabel = mins >= 60 && mins % 60 === 0 ? `${mins / 60} giờ` : `${mins} phút`;
    return `Mỗi ${intervalLabel}${c.timeOfDay ? ` (từ ${c.timeOfDay})` : ''}`;
  }
  return 'Hẹn 1 lần (Đa nhóm)';
}
</script>

<template>
  <!-- 3-Pane Telegram Console Layout matching InboxView & ComposerView -->
  <div class="flex h-full w-full overflow-hidden bg-slate-950">
    <!-- Pane 1: Desktop Vertical Account Rail (Collapsible + Resizable) -->
    <SchedulerAccountRail
      v-if="!layoutStore.accountRailHidden"
      class="hidden lg:flex"
      :selected-account-id="selectedAccountId"
      :active-mode="activeTab"
      @select="handleSelectAccount"
      @select-all-recurring="handleSelectAllRecurring"
    />
    <PaneResizer
      v-if="!layoutStore.accountRailHidden"
      v-model="layoutStore.accountRailWidth"
      :min="172"
      :max="340"
      :default-width="LAYOUT_DEFAULTS.accountRailWidth"
      :collapsed="layoutStore.accountRailCompact"
      :collapsed-width="72"
      :collapse-threshold="125"
      :expand-threshold="140"
      tooltip="Kéo đổi rộng cột tài khoản · Kéo sát trái để thu gọn avatar · Nhấn đúp để mặc định"
      @collapse="layoutStore.accountRailCompact = true"
      @expand="layoutStore.accountRailCompact = false"
    />

    <!-- Pane 2: Group List (Native) OR Campaigns List (Recurring) (Collapsible + Resizable on PC) -->
    <div
      v-if="!layoutStore.isDesktop || layoutStore.schedulerListOpen"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.schedulerListWidth}px` } : undefined"
      class="h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden bg-slate-900/70 lg:flex lg:flex-none lg:border-r lg:border-slate-800"
      :class="[
        mobileDetailOpen ? 'hidden lg:flex' : 'flex',
        layoutStore.isResizing ? '' : 'lg:transition-[width] lg:duration-150',
      ]"
    >
      <!-- Top Header + Mode Switcher + Search -->
      <div class="space-y-2.5 border-b border-slate-800 bg-slate-900 px-3.5 py-3">
        <div class="flex items-center justify-between gap-1.5">
          <div class="flex min-w-0 items-center gap-1.5">
            <button
              v-if="layoutStore.accountRailHidden"
              type="button"
              class="hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300 lg:inline-flex"
              title="Mở lại cột tài khoản"
              @click="layoutStore.accountRailHidden = false"
            >
              <Users class="h-3.5 w-3.5" />
            </button>
            <button
              v-if="activeTab === 'native' && folderView === 'archived'"
              type="button"
              class="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              title="Quay lại mục Bên ngoài"
              @click="folderView = 'main'"
            >
              <ArrowLeft class="h-4 w-4" />
            </button>
            <h2 class="truncate text-sm font-bold text-white">
              {{
                activeTab === 'recurring'
                  ? activeAccount
                    ? `Lịch lặp · ${activeAccount.nick}`
                    : 'Tất cả lịch lặp'
                  : folderView === 'archived'
                    ? 'Archived Chats'
                    : activeAccount?.nick || 'Lịch hẹn bài'
              }}
            </h2>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              class="flex shrink-0 items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25"
              title="Tạo bài hẹn giờ mới"
              @click="goToComposer"
            >
              <Plus class="h-3.5 w-3.5" />
              <span>Tạo mới</span>
            </button>
            <button
              type="button"
              class="hidden h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white lg:inline-flex"
              title="Đóng cột danh sách lịch hẹn để mở rộng khung chi tiết"
              @click="layoutStore.schedulerListOpen = false"
            >
              <PanelLeftClose class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- 2-Mode Segmented Switcher -->
        <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/80 p-1 text-[11px] font-semibold">
          <button
            type="button"
            class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
            :class="
              activeTab === 'native'
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="switchTab('native')"
          >
            <Clock class="h-3.5 w-3.5 text-sky-400" />
            <span>Telegram Native</span>
          </button>
          <button
            type="button"
            class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
            :class="
              activeTab === 'recurring'
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="switchTab('recurring')"
          >
            <Repeat class="h-3.5 w-3.5 text-emerald-400" />
            <span>Lịch lặp ({{ schedulesStore.campaigns.length }})</span>
          </button>
        </div>

        <!-- Search -->
        <div class="relative">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            v-model="search"
            type="text"
            :placeholder="
              activeTab === 'native'
                ? 'Tìm tên nhóm, kênh cần xem lịch...'
                : 'Tìm tên chiến dịch hoặc nhóm đích...'
            "
            class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-8 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
          />
          <button
            v-if="search"
            type="button"
            class="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-500 hover:text-slate-200"
            @click="search = ''"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <!-- Native Filters -->
        <template v-if="activeTab === 'native'">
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

          <div class="no-scrollbar flex gap-1 overflow-x-auto pb-0.5 text-[11px] font-medium">
            <button
              v-for="t in [
                { id: 'all', label: 'Tất cả' },
                { id: 'has_scheduled', label: `Có lịch (${Object.keys(nativeCountByChat).length})` },
                { id: 'group', label: 'Nhóm' },
                { id: 'channel', label: 'Kênh' },
                { id: 'forum', label: 'Forum' },
                { id: 'private', label: 'DM' },
              ]"
              :key="t.id"
              type="button"
              class="shrink-0 rounded-lg px-2.5 py-1 transition"
              :class="
                dialogFilter === t.id
                  ? 'bg-sky-500 text-white'
                  : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
              "
              @click="dialogFilter = t.id as typeof dialogFilter"
            >
              {{ t.label }}
            </button>
          </div>
        </template>

        <!-- Recurring Filters -->
        <div v-else class="no-scrollbar flex gap-1 overflow-x-auto pb-0.5 text-[11px] font-medium">
          <button
            v-for="t in [
              { id: 'all', label: 'Tất cả' },
              { id: 'enabled', label: 'Đang bật' },
              { id: 'paused', label: 'Tạm dừng' },
              { id: 'daily', label: 'Hàng ngày' },
              { id: 'weekly', label: 'Theo tuần' },
              { id: 'interval', label: 'Định kỳ' },
            ]"
            :key="t.id"
            type="button"
            class="shrink-0 rounded-lg px-2.5 py-1 transition"
            :class="
              campaignFilter === t.id
                ? 'bg-sky-500 text-white'
                : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
            "
            @click="campaignFilter = t.id as typeof campaignFilter"
          >
            {{ t.label }}
          </button>
        </div>
      </div>

      <!-- LIST BODY: Mode 1 — Telegram Native Groups -->
      <div v-if="activeTab === 'native'" class="flex-1 overflow-y-auto">
        <!-- All synced native scheduled items for this account -->
        <button
          type="button"
          class="flex w-full items-center gap-3 border-b border-slate-800 px-3.5 py-2.5 text-left transition"
          :class="
            selectedChatId === ''
              ? 'bg-sky-500/12'
              : 'bg-slate-900/80 hover:bg-slate-800/60'
          "
          @click="selectedChatId = ''; mobileDetailOpen = true"
        >
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
            <CalendarClock class="h-5 w-5" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-bold text-white">Tất cả bài đã đồng bộ</p>
            <p class="mt-0.5 truncate text-[11px] text-slate-400">
              {{ accountAllNativeItems.length }} bài chờ · {{ activeAccount?.nick || '' }}
            </p>
          </div>
          <span
            v-if="accountAllNativeItems.length > 0"
            class="shrink-0 rounded-full bg-sky-500 px-2 py-0.5 text-[10px] font-bold text-white"
          >
            {{ accountAllNativeItems.length }}
          </span>
        </button>

        <!-- Archived Chats shortcut row -->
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
            <p class="text-xs font-bold text-slate-100">Archived Chats</p>
            <p class="mt-0.5 truncate text-[11px] text-slate-400">
              {{ archivedSummary.count }} nhóm · {{ archivedSummary.previewNames }}
            </p>
          </div>
        </button>

        <div
          v-if="filteredDialogs.length === 0"
          class="px-5 py-12 text-center text-xs text-slate-500"
        >
          <Users class="mx-auto mb-2 h-8 w-8 opacity-40" />
          <p class="font-medium text-slate-400">Không có nhóm nào khớp bộ lọc</p>
        </div>

        <button
          v-for="dlg in filteredDialogs"
          :key="dlg.id"
          type="button"
          class="flex w-full items-center gap-3 border-b border-slate-800/60 px-3.5 py-2.5 text-left transition"
          :class="
            selectedChatId === dlg.id
              ? 'bg-sky-500/12'
              : 'hover:bg-slate-800/40'
          "
          @click="selectNativeChat(dlg.id)"
        >
          <div class="relative shrink-0">
            <TelegramAvatar
              :account-id="selectedAccountId"
              :entity-id="dlg.id"
              :has-photo="dlg.hasPhoto !== false"
              :name="dlg.title"
              :fallback-color="activeAccount?.color"
              size="md"
            />
            <span
              v-if="activeAccount"
              class="pointer-events-none absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-slate-900"
              :title="`Nick: ${activeAccount.nick}`"
            >
              <TelegramAvatar
                :account-id="activeAccount.id"
                entity-id="me"
                :has-photo="activeAccount.hasPhoto !== false"
                :name="activeAccount.nick"
                :fallback-color="activeAccount.color"
                size="xxs"
                class="!h-[18px] !w-[18px]"
              />
            </span>
          </div>

          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <Pin v-if="dlg.pinned" class="h-3 w-3 shrink-0 text-sky-400" />
              <ChatTypeIcon :type="dlg.type" :is-forum="dlg.isForum" />
              <p class="truncate text-xs font-semibold text-white">{{ dlg.title }}</p>
            </div>
            <p class="mt-0.5 truncate text-[10px] text-slate-400">
              {{
                dlg.isForum
                  ? 'Forum'
                  : dlg.type === 'channel'
                    ? 'Kênh'
                    : dlg.type === 'private'
                      ? 'DM'
                      : 'Nhóm'
              }}
              <span v-if="dlg.username"> · @{{ dlg.username }}</span>
              <span v-if="dlg.archived && folderView !== 'archived'"> · Archive</span>
            </p>
          </div>

          <span
            v-if="nativeCountByChat[dlg.id]"
            class="shrink-0 rounded-full bg-sky-500 px-2 py-0.5 text-[10px] font-bold text-white"
            title="Số bài đang hẹn giờ trên Telegram"
          >
            {{ nativeCountByChat[dlg.id] }}
          </span>
        </button>
      </div>

      <!-- LIST BODY: Mode 2 — Recurring Campaigns -->
      <div v-else class="flex-1 overflow-y-auto">
        <div
          v-if="filteredCampaigns.length === 0"
          class="px-5 py-12 text-center text-xs text-slate-500"
        >
          <Repeat class="mx-auto mb-2 h-8 w-8 opacity-40" />
          <p class="font-medium text-slate-400">Chưa có lịch định kỳ nào</p>
          <p class="mt-1">
            Vào <b>Soạn & Đăng bài</b> → chọn chế độ <b>Lịch lặp / Đa nhóm</b> để tạo lịch mới.
          </p>
        </div>

        <button
          v-for="c in filteredCampaigns"
          :key="c.id"
          type="button"
          class="flex w-full items-start gap-3 border-b border-slate-800/60 px-3.5 py-3 text-left transition"
          :class="
            selectedCampaignId === c.id
              ? 'bg-sky-500/12'
              : 'hover:bg-slate-800/40'
          "
          @click="selectCampaign(c.id, true)"
        >
          <div
            class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
            :class="
              c.enabled
                ? 'bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30'
                : 'bg-slate-800 text-slate-500'
            "
          >
            <Repeat class="h-4 w-4" />
          </div>

          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <p class="truncate text-xs font-semibold text-white">{{ c.name }}</p>
              <span
                class="h-2 w-2 shrink-0 rounded-full"
                :class="c.enabled ? 'bg-emerald-400' : 'bg-slate-600'"
                :title="c.enabled ? 'Đang bật' : 'Tạm dừng'"
              />
            </div>

            <div class="mt-1 flex flex-wrap items-center gap-1">
              <span class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                {{ formatModeLabel(c) }}
              </span>
              <span class="rounded bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-400">
                {{ c.targets.length }} nhóm
              </span>
            </div>

            <p class="mt-1 truncate text-[10px] text-slate-400">
              Tiếp theo:
              <span class="text-slate-200">
                {{ c.nextRunAt ? formatDateTimeVN(c.nextRunAt) : 'Đã hoàn tất' }}
              </span>
            </p>
          </div>
        </button>
      </div>
    </div>
    <PaneResizer
      v-if="layoutStore.schedulerListOpen"
      v-model="layoutStore.schedulerListWidth"
      :min="240"
      :max="560"
      :default-width="LAYOUT_DEFAULTS.schedulerListWidth"
      :collapse-threshold="160"
      tooltip="Kéo đổi rộng danh sách lịch hẹn · Kéo sát trái để ẩn · Nhấn đúp để mặc định"
      @collapse="layoutStore.schedulerListOpen = false"
    />

    <!-- Pane 3: Main Workspace (mirrors ChatWindow & ComposerView) -->
    <section
      class="h-full min-h-0 min-w-0 flex-1 flex-col bg-slate-950 lg:flex"
      :class="mobileDetailOpen ? 'flex' : 'hidden lg:flex'"
    >
      <!-- ==================== WORKSPACE: NATIVE SCHEDULED ==================== -->
      <template v-if="activeTab === 'native'">
        <!-- Header -->
        <header
          class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3.5 py-3 lg:flex-nowrap lg:gap-3 lg:px-5"
        >
          <div class="flex min-w-0 items-center gap-2 lg:gap-3">
            <div
              v-if="!layoutStore.schedulerListOpen"
              class="hidden shrink-0 items-center gap-1 lg:flex"
            >
              <button
                v-if="layoutStore.accountRailHidden"
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300"
                title="Mở lại cột tài khoản"
                @click="layoutStore.accountRailHidden = false"
              >
                <Users class="h-4 w-4" />
              </button>
              <button
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300"
                title="Mở lại danh sách nhóm & lịch hẹn"
                @click="layoutStore.schedulerListOpen = true"
              >
                <PanelLeftOpen class="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              class="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 active:bg-slate-800 lg:hidden"
              title="Quay lại danh sách nhóm"
              @click="mobileDetailOpen = false"
            >
              <ArrowLeft class="h-5 w-5" />
            </button>
            <TelegramAvatar
              v-if="selectedDialog && activeAccount"
              :account-id="activeAccount.id"
              :entity-id="selectedDialog.id"
              :has-photo="selectedDialog.hasPhoto !== false"
              :name="selectedDialog.title"
              :fallback-color="activeAccount.color"
              size="md"
            />
            <TelegramAvatar
              v-else-if="activeAccount"
              :account-id="activeAccount.id"
              entity-id="me"
              :has-photo="activeAccount.hasPhoto"
              :name="activeAccount.nick"
              :fallback-color="activeAccount.color"
              size="md"
            />
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="truncate text-sm font-bold text-white">
                  {{
                    selectedDialog
                      ? selectedDialog.title
                      : `Lịch Native trên Telegram${activeAccount ? ` · ${activeAccount.nick}` : ''}`
                  }}
                </h1>
                <span class="shrink-0 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300 ring-1 ring-sky-500/30">
                  {{ visibleNativeItems.length }} bài chờ gửi
                </span>
              </div>
              <p class="truncate text-[11px] text-slate-400">
                Đồng bộ 2 chiều với mục Scheduled Messages trên server Telegram · tắt máy tính bài vẫn tự đăng đúng giờ
              </p>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <button
              v-if="selectedChatId"
              type="button"
              :disabled="loadingNative"
              class="flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
              title="Tải lại danh sách bài hẹn giờ từ Telegram cho nhóm này"
              @click="refreshNativeScheduled(false)"
            >
              <RefreshCw class="h-3.5 w-3.5 text-sky-400" :class="loadingNative ? 'animate-spin' : ''" />
              <span>Đồng bộ Telegram</span>
            </button>

            <button
              v-if="selectedChatId && visibleNativeItems.length >= 2"
              type="button"
              :disabled="deletingAllNative"
              class="flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
              title="Xoá toàn bộ bài hẹn giờ trong nhóm này"
              @click="deleteAllNativeInSelectedChat"
            >
              <Loader2 v-if="deletingAllNative" class="h-3.5 w-3.5 animate-spin" />
              <Trash2 v-else class="h-3.5 w-3.5" />
              <span>Xoá hết ({{ visibleNativeItems.length }})</span>
            </button>

            <button
              v-else-if="!selectedChatId && visibleNativeItems.length >= 1"
              type="button"
              :disabled="deletingAllNative"
              class="flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-50"
              title="Xoá toàn bộ bài hẹn giờ đã đồng bộ ở tất cả các nhóm của tài khoản này"
              @click="deleteAllSyncedNativeForAccount"
            >
              <Loader2 v-if="deletingAllNative" class="h-3.5 w-3.5 animate-spin" />
              <Trash2 v-else class="h-3.5 w-3.5" />
              <span>Xoá tất cả ({{ visibleNativeItems.length }})</span>
            </button>

            <button
              type="button"
              class="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-400"
              @click="goToComposer"
            >
              <Plus class="h-3.5 w-3.5" />
              <span>Tạo bài hẹn</span>
            </button>
          </div>
        </header>

        <!-- Native Timeline Stream (mirrors ChatWindow canvas) -->
        <div class="flex-1 overflow-y-auto bg-[#0b121c] p-3.5 lg:p-5">
          <div
            v-if="loadingNative && visibleNativeItems.length === 0"
            class="flex flex-col items-center justify-center gap-2 py-20 text-xs text-slate-400"
          >
            <Loader2 class="h-6 w-6 animate-spin text-sky-400" />
            <span>Đang tải danh sách Scheduled Messages từ Telegram...</span>
          </div>

          <div
            v-else-if="visibleNativeItems.length === 0"
            class="mx-auto flex max-w-md flex-col items-center justify-center py-20 text-center text-slate-500"
          >
            <div class="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-900 ring-1 ring-slate-800">
              <CalendarClock class="h-7 w-7 text-sky-400" />
            </div>
            <h3 class="text-sm font-semibold text-slate-200">
              {{
                selectedDialog
                  ? `Nhóm "${selectedDialog.title}" chưa có bài hẹn giờ nào`
                  : 'Chọn 1 nhóm ở cột giữa để kiểm tra lịch hẹn trên Telegram'
              }}
            </h3>
            <p class="mt-1.5 text-xs leading-relaxed">
              Bấm vào bất kỳ nhóm nào ở danh sách bên trái để tự động tải các bài đang chờ gửi trong mục <b>Scheduled Messages</b> của Telegram, hoặc tạo lịch mới ngay.
            </p>
            <button
              type="button"
              class="mt-4 flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-400"
              @click="goToComposer"
            >
              <Plus class="h-4 w-4" />
              <span>Soạn & Hẹn giờ bài mới</span>
            </button>
          </div>

          <div v-else class="mx-auto max-w-4xl space-y-6">
            <div v-for="group in groupedNativeItems" :key="group.dateKey" class="space-y-3">
              <!-- Telegram-style Date Pill Divider -->
              <div class="flex justify-center">
                <span class="inline-flex items-center gap-1.5 rounded-full bg-slate-900/90 px-3.5 py-1 text-[11px] font-semibold text-slate-300 ring-1 ring-slate-800">
                  <CalendarClock class="h-3.5 w-3.5 text-sky-400" />
                  <span>{{ group.label }} ({{ group.items.length }})</span>
                </span>
              </div>

              <!-- Scheduled Post Bubble Cards -->
              <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div
                  v-for="item in group.items"
                  :key="item.id"
                  class="flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-800 bg-[#182533]/95 shadow"
                >
                  <div class="p-4">
                    <div class="flex items-start justify-between gap-2 border-b border-slate-700/60 pb-2.5">
                      <div class="flex min-w-0 items-center gap-2.5">
                        <TelegramAvatar
                          :account-id="item.accountId"
                          :entity-id="item.chatId"
                          :name="item.chatTitle"
                          :fallback-color="activeAccount?.color"
                          size="sm"
                        />
                        <div class="min-w-0">
                          <p class="truncate text-xs font-bold text-white">{{ item.chatTitle }}</p>
                          <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span class="inline-flex items-center gap-1 font-semibold text-sky-400">
                              <Clock class="h-3 w-3 shrink-0" />
                              <span>{{ formatDateTimeVN(item.scheduleDate, true) }}</span>
                            </span>
                            <span class="text-slate-400">· {{ formatCountdown(item.scheduleDate) }}</span>
                          </div>
                        </div>
                      </div>

                      <div class="flex shrink-0 flex-col items-end gap-1">
                        <span class="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                          #{{ item.telegramMsgId }}
                        </span>
                        <span
                          v-if="item.mediaKind"
                          class="inline-flex items-center gap-1 rounded bg-slate-900/80 px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          <Image v-if="item.mediaKind === 'photo'" class="h-2.5 w-2.5 text-sky-400" />
                          <Film v-else-if="item.mediaKind === 'video'" class="h-2.5 w-2.5 text-sky-400" />
                          <FileText v-else class="h-2.5 w-2.5 text-slate-400" />
                          {{ item.mediaKind }}
                        </span>
                      </div>
                    </div>

                    <div
                      class="tg-html mt-3 max-h-44 overflow-y-auto text-[13px] text-slate-100"
                      v-html="renderTelegramHtmlSafe(item.html || item.snippet)"
                    />
                  </div>

                  <div class="flex items-center justify-end gap-2 border-t border-slate-800/80 bg-slate-900/60 px-4 py-2.5 text-xs">
                    <button
                      type="button"
                      :disabled="busyNativeId === item.id"
                      class="flex items-center gap-1 rounded-lg bg-emerald-500/15 px-3 py-1.5 font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                      @click="sendNativeNow(item)"
                    >
                      <Loader2 v-if="busyNativeId === item.id" class="h-3.5 w-3.5 animate-spin" />
                      <Send v-else class="h-3.5 w-3.5" />
                      <span>Gửi ngay</span>
                    </button>
                    <button
                      type="button"
                      :disabled="busyNativeId === item.id"
                      class="flex items-center gap-1 rounded-lg bg-rose-500/15 px-3 py-1.5 font-semibold text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-50"
                      @click="deleteNativeItem(item)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                      <span>Xoá lịch</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- ==================== WORKSPACE: RECURRING CAMPAIGN DETAIL ==================== -->
      <template v-else>
        <!-- Empty state -->
        <div
          v-if="!selectedCampaign"
          class="flex flex-1 flex-col items-center justify-center bg-[#0b121c] p-8 text-center text-slate-500"
        >
          <div class="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-900 ring-1 ring-slate-800">
            <Repeat class="h-7 w-7 text-emerald-400" />
          </div>
          <h3 class="text-base font-semibold text-slate-200">Chọn một lịch lặp để xem chi tiết & log chạy</h3>
          <p class="mt-1.5 max-w-sm text-xs leading-relaxed">
            Hoặc tạo mới lịch lặp hàng ngày / theo tuần / đa nhóm có giãn cách tự nhiên ở mục <b>Soạn & Đăng bài</b>.
          </p>
          <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              v-if="!layoutStore.schedulerListOpen"
              type="button"
              class="hidden items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 lg:inline-flex"
              @click="layoutStore.schedulerListOpen = true"
            >
              <PanelLeftOpen class="h-4 w-4 text-sky-400" />
              <span>Mở danh sách lịch lặp</span>
            </button>
            <button
              type="button"
              class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-400"
              @click="goToComposer"
            >
              <Plus class="h-4 w-4" />
              <span>Tạo lịch lặp mới</span>
            </button>
          </div>
        </div>

        <template v-else>
          <!-- Campaign Header -->
          <header
            class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3.5 py-3 lg:gap-3 lg:px-5"
          >
            <div class="flex min-w-0 items-center gap-2">
              <div
                v-if="!layoutStore.schedulerListOpen"
                class="hidden shrink-0 items-center gap-1 lg:flex"
              >
                <button
                  v-if="layoutStore.accountRailHidden"
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300"
                  title="Mở lại cột tài khoản"
                  @click="layoutStore.accountRailHidden = false"
                >
                  <Users class="h-4 w-4" />
                </button>
                <button
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300"
                  title="Mở lại danh sách lịch lặp"
                  @click="layoutStore.schedulerListOpen = true"
                >
                  <PanelLeftOpen class="h-4 w-4" />
                </button>
              </div>
              <button
                type="button"
                class="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 active:bg-slate-800 lg:hidden"
                title="Quay lại danh sách lịch lặp"
                @click="mobileDetailOpen = false"
              >
                <ArrowLeft class="h-5 w-5" />
              </button>
              <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="truncate text-sm font-bold text-white">{{ selectedCampaign.name }}</h1>
                <span
                  class="rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                  :class="
                    selectedCampaign.enabled
                      ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                      : 'bg-slate-800 text-slate-400'
                  "
                >
                  {{ selectedCampaign.enabled ? 'Đang bật' : 'Tạm dừng' }}
                </span>
                <span class="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-sky-300">
                  {{ formatModeLabel(selectedCampaign) }}
                </span>
                <span
                  v-if="formatCampaignDateRange(selectedCampaign)"
                  class="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-indigo-300"
                >
                  {{ formatCampaignDateRange(selectedCampaign) }}
                </span>
                <span
                  v-if="selectedCampaignScriptPosts.length > 1"
                  class="rounded-full bg-fuchsia-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-fuchsia-300"
                >
                  Kịch bản {{ selectedCampaignScriptPosts.length }} bài ·
                  {{ selectedCampaign.scriptRotationMode === 'random' ? 'Ngẫu nhiên' : 'Xoay vòng' }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-[11px] text-slate-400">
                Lần chạy tới:
                <strong class="text-slate-200">
                  {{ selectedCampaign.nextRunAt ? formatDateTimeVN(selectedCampaign.nextRunAt) : 'Đã hoàn tất' }}
                </strong>
                · Giãn cách {{ selectedCampaign.delayMinSec }}–{{ selectedCampaign.delayMaxSec }}s
                <span v-if="selectedCampaign.lastRunSummary" class="text-emerald-300">
                  · Gần nhất: {{ selectedCampaign.lastRunSummary }}
                </span>
              </p>
              </div>
            </div>

            <div class="flex shrink-0 flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                class="flex items-center gap-1 rounded-lg border border-slate-700/80 px-3 py-1.5 font-medium text-slate-200 transition hover:bg-slate-800"
                @click="toggleCampaign(selectedCampaign)"
              >
                <Pause v-if="selectedCampaign.enabled" class="h-3.5 w-3.5 text-amber-400" />
                <Play v-else class="h-3.5 w-3.5 text-emerald-400" />
                <span>{{ selectedCampaign.enabled ? 'Tạm dừng' : 'Bật lại' }}</span>
              </button>

              <button
                type="button"
                :disabled="busyCampaignId === selectedCampaign.id"
                class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-3 py-1.5 font-semibold text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25 disabled:opacity-50"
                @click="runCampaignNow(selectedCampaign)"
              >
                <Loader2 v-if="busyCampaignId === selectedCampaign.id" class="h-3.5 w-3.5 animate-spin" />
                <Send v-else class="h-3.5 w-3.5" />
                <span>Chạy ngay</span>
              </button>

              <button
                type="button"
                class="rounded-lg border border-slate-700/80 p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
                title="Xoá lịch định kỳ này"
                @click="removeCampaign(selectedCampaign)"
              >
                <Trash2 class="h-4 w-4" />
              </button>
            </div>
          </header>

          <!-- Campaign Detail Body -->
          <div class="flex-1 overflow-y-auto bg-[#0b121c] p-3.5 lg:p-5">
            <div class="mx-auto max-w-4xl space-y-4">
              <!-- Targets Card -->
              <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
                <h3 class="mb-2.5 text-xs font-bold tracking-wide text-slate-200 uppercase">
                  Danh sách nhóm đích ({{ selectedCampaign.targets.length }})
                </h3>
                <div class="flex flex-wrap gap-2">
                  <div
                    v-for="t in selectedCampaign.targets"
                    :key="`${t.accountId}-${t.chatId}-${t.topMsgId}`"
                    class="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-950/90 py-1 pr-2.5 pl-1.5 text-xs text-slate-200"
                  >
                    <TelegramAvatar
                      :account-id="t.accountId"
                      :entity-id="t.chatId"
                      :name="t.chatTitle"
                      :fallback-color="accountsStore.getAccountById(t.accountId)?.color"
                      size="xs"
                    />
                    <span
                      class="font-semibold"
                      :style="{ color: accountsStore.getAccountById(t.accountId)?.color || '#38bdf8' }"
                    >
                      {{ accountsStore.getAccountById(t.accountId)?.nick || t.accountId }}
                    </span>
                    <span class="text-slate-500">→</span>
                    <span>{{ t.chatTitle }}</span>
                    <span v-if="t.topicTitle" class="text-sky-400">#{{ t.topicTitle }}</span>
                  </div>
                </div>
              </div>

              <!-- Post Content Preview (Telegram Bubble Style) -->
              <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
                <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                      Nội dung bài đăng
                    </h3>
                    <span
                      v-if="selectedCampaignScriptPosts.length > 1"
                      class="rounded-full bg-fuchsia-500/15 px-2 py-0.5 text-[10px] font-semibold text-fuchsia-300"
                    >
                      Đợt tới: Bài {{ ((selectedCampaign.scriptNextIndex || 0) % selectedCampaignScriptPosts.length) + 1 }}/{{ selectedCampaignScriptPosts.length }}
                    </span>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span class="rounded-md bg-slate-950 px-2 py-0.5 text-slate-300 ring-1 ring-slate-800">
                      {{ selectedCampaignActivePreviewPost?.attachments?.length || 0 }} media
                    </span>
                    <span
                      v-if="selectedCampaignActivePreviewPost?.linkPreview"
                      class="inline-flex items-center gap-1 rounded-md bg-sky-500/10 px-2 py-0.5 text-sky-300"
                    >
                      <Globe class="h-2.5 w-2.5" /> Link Preview
                    </span>
                    <span
                      v-if="selectedCampaignActivePreviewPost?.silent"
                      class="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-amber-300"
                    >
                      <BellOff class="h-2.5 w-2.5" /> Im lặng
                    </span>
                  </div>
                </div>

                <!-- Multi-Post Script Switcher Tabs -->
                <div
                  v-if="selectedCampaignScriptPosts.length > 1"
                  class="mb-3 flex flex-wrap items-center gap-1.5"
                >
                  <button
                    v-for="(sp, spIdx) in selectedCampaignScriptPosts"
                    :key="sp.id || spIdx"
                    type="button"
                    class="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                    :class="
                      previewScriptIndex === spIdx
                        ? 'border-fuchsia-400 bg-fuchsia-500/20 text-white'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
                    "
                    @click="previewScriptIndex = spIdx"
                  >
                    {{ sp.label?.trim() || `Bài ${spIdx + 1}` }}
                  </button>
                </div>

                <div class="max-w-md overflow-hidden rounded-2xl bg-[#182533] shadow-inner">
                  <TelegramMediaGrid
                    v-if="selectedCampaignMediaItems.length > 0"
                    :items="selectedCampaignMediaItems"
                    :inline-single-video="false"
                  />
                  <div
                    v-if="selectedCampaignActivePreviewPost?.html || selectedCampaignMediaItems.length === 0"
                    class="tg-html max-h-64 overflow-y-auto p-4 text-[13.5px] text-slate-100"
                    v-html="renderTelegramHtmlSafe(selectedCampaignActivePreviewPost?.html || '(Chỉ gửi ảnh/video đính kèm)')"
                  />
                </div>
              </div>

              <!-- Inline Execution Logs (No popup modal needed!) -->
              <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
                <div class="mb-3 flex items-center justify-between">
                  <div class="flex items-center gap-2">
                    <History class="h-4 w-4 text-sky-400" />
                    <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                      Lịch sử chạy (20 lần gần nhất)
                    </h3>
                  </div>
                  <button
                    type="button"
                    :disabled="loadingLogs"
                    class="flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                    @click="reloadSelectedCampaignLogs"
                  >
                    <RefreshCw class="h-3 w-3" :class="loadingLogs ? 'animate-spin' : ''" />
                    <span>Làm mới log</span>
                  </button>
                </div>

                <div v-if="loadingLogs && activeLogs.length === 0" class="py-8 text-center text-xs text-slate-400">
                  <Loader2 class="mx-auto h-5 w-5 animate-spin text-sky-400" />
                </div>

                <div
                  v-else-if="activeLogs.length === 0"
                  class="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500"
                >
                  Chiến dịch này chưa chạy lần nào. Bấm <b>Chạy ngay</b> ở góc trên để thử hoặc đợi tới giờ hẹn.
                </div>

                <div v-else class="space-y-2.5">
                  <div
                    v-for="log in activeLogs"
                    :key="log.id"
                    class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-semibold text-white">{{ log.summary }}</span>
                      <span class="shrink-0 text-[11px] text-slate-400">
                        {{ formatDateTimeVN(log.startedAt) }}
                      </span>
                    </div>
                    <div class="mt-2 space-y-1">
                      <div
                        v-for="(t, i) in log.targets"
                        :key="i"
                        class="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span class="flex min-w-0 items-center gap-1.5 text-slate-300">
                          <CheckCircle2 v-if="t.status === 'sent'" class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <XCircle v-else class="h-3.5 w-3.5 shrink-0 text-rose-400" />
                          <span class="truncate">{{ t.chatTitle }}</span>
                        </span>
                        <span
                          class="shrink-0"
                          :class="t.status === 'sent' ? 'text-emerald-400' : 'text-rose-400'"
                        >
                          {{ t.status === 'sent' ? 'Đã gửi' : t.error }}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </template>
    </section>
  </div>
</template>
