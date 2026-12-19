<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Ban,
  Bot,
  Check,
  CheckCheck,
  CheckSquare,
  ExternalLink,
  Filter,
  Loader2,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Plus,
  Radar,
  RefreshCw,
  Reply,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import ChatTypeIcon from '@/components/common/ChatTypeIcon.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramProfileModal from '@/components/inbox/TelegramProfileModal.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import QuickStrikeModal from '@/components/monitor/QuickStrikeModal.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import {
  createDefaultAccountMonitorRule,
  DEFAULT_MONITOR_BOT_TOKEN,
  DEFAULT_MONITOR_BOT_USERNAME,
  normalizeMonitorSettings,
  useMonitorStore,
  type DetectedBotChatItem,
  type DetectedBotInfo,
} from '@/stores/monitor';
import { useToastStore } from '@/stores/toast';
import type {
  ConversationDoc,
  DialogDoc,
  KeywordHitDoc,
  KeywordMonitorAccountRule,
  KeywordMonitorSettingsDoc,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

const router = useRouter();
const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();
const monitorStore = useMonitorStore();
const layoutStore = useLayoutStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

// Mobile 3-tab switcher: feed vs left general/bot config vs right account/group config
const mobileTab = ref<'feed' | 'bot' | 'groups'>('feed');

function serializeSettings(s: KeywordMonitorSettingsDoc): string {
  const norm = normalizeMonitorSettings(s);
  const sortedByAccount: Record<string, KeywordMonitorAccountRule> = {};
  for (const accId of Object.keys(norm.byAccount).sort()) {
    const r = norm.byAccount[accId];
    sortedByAccount[accId] = {
      ...r,
      selectedChatIds: [...r.selectedChatIds].sort(),
      keywords: [...r.keywords],
      excludeKeywords: [...(r.excludeKeywords || [])],
    };
  }
  return JSON.stringify({
    enabled: norm.enabled,
    globalKeywords: norm.globalKeywords,
    globalExcludeKeywords: norm.globalExcludeKeywords,
    dedupeAcrossAccounts: norm.dedupeAcrossAccounts,
    botAlertEnabled: norm.botAlertEnabled,
    botToken: norm.botToken,
    botChatId: norm.botChatId,
    maxHitsStored: norm.maxHitsStored,
    byAccount: sortedByAccount,
  });
}

// Local editable draft of monitor settings (with smart dirty detection!)
const draft = ref<KeywordMonitorSettingsDoc>(normalizeMonitorSettings(monitorStore.settings));
const savedSnapshot = ref<string>(serializeSettings(monitorStore.settings));
const savingSettings = ref(false);

// Bot detection & test state
const detectingBot = ref(false);
const testingBot = ref(false);
const detectedBot = ref<DetectedBotInfo | null>(null);
const detectedChats = ref<DetectedBotChatItem[]>([]);
const botDetectHint = ref('');

// Keyword inputs (positive + negative exclude)
const globalKwInput = ref('');
const globalExcludeInput = ref('');
const accountKwInput = ref('');
const accountExcludeInput = ref('');

// Quick Strike (1-click DM / Reply in Group) modal state
const strikeOpen = ref(false);
const strikeHit = ref<KeywordHitDoc | null>(null);
const strikeMode = ref<'dm' | 'group_reply'>('dm');

function openQuickStrike(hit: KeywordHitDoc, initialMode: 'dm' | 'group_reply') {
  strikeHit.value = hit;
  strikeMode.value = initialMode;
  strikeOpen.value = true;
}

// Per-account config selector
const configAccountId = ref<string>('');
const groupSearch = ref('');
const groupFolderFilter = ref<'all' | 'main' | 'archived' | 'selected'>('all');
const syncingGroups = ref(false);

// Right feed filters & multi-select
const feedAccountFilter = ref<string>('all');
const feedStatusFilter = ref<'all' | 'unread' | 'bot_sent'>('all');
const feedSearch = ref('');
const selectionMode = ref(false);
const selectedHitIds = ref<string[]>([]);
const deletingHits = ref(false);

// Profile viewer modal when clicking a sender
const profileOpen = ref(false);
const profileAccountId = ref('');
const profileTarget = ref('');

const isDirty = computed(() => serializeSettings(draft.value) !== savedSnapshot.value);

// Sync incoming store settings into draft ONLY when user does NOT have unsaved edits
watch(
  () => monitorStore.settings,
  (incoming) => {
    const incomingSerial = serializeSettings(incoming);
    if (!isDirty.value) {
      draft.value = normalizeMonitorSettings(incoming);
      savedSnapshot.value = incomingSerial;
    }
  },
  { deep: true }
);

// Auto-select first available account for the per-account config section
watch(
  () => accountsStore.orderedAccounts,
  (list) => {
    if (!configAccountId.value && list.length > 0) {
      configAccountId.value = list[0].id;
    }
  },
  { immediate: true }
);

// Watch dialogs whenever user switches account in per-account group picker
watch(
  configAccountId,
  (accId) => {
    if (accId) {
      accountsStore.watchDialogs(accId);
    }
    groupSearch.value = '';
  },
  { immediate: true }
);

onMounted(() => {
  void monitorStore.refreshState(false);
  if (configAccountId.value) {
    accountsStore.watchDialogs(configAccountId.value);
  }
});

// Helper: ensure mutable account rule exists in draft.byAccount
function getOrCreateAccountRule(accountId: string): KeywordMonitorAccountRule {
  if (!draft.value.byAccount[accountId]) {
    draft.value.byAccount = {
      ...draft.value.byAccount,
      [accountId]: createDefaultAccountMonitorRule(),
    };
  }
  return draft.value.byAccount[accountId];
}

const activeAccountRule = computed<KeywordMonitorAccountRule>(() => {
  if (!configAccountId.value) return createDefaultAccountMonitorRule();
  return draft.value.byAccount[configAccountId.value] || createDefaultAccountMonitorRule();
});

const activeConfigAccount = computed(() =>
  configAccountId.value ? accountsStore.getAccountById(configAccountId.value) || null : null
);

function updateActiveAccountRule(patch: Partial<KeywordMonitorAccountRule>) {
  if (!configAccountId.value) return;
  const current = getOrCreateAccountRule(configAccountId.value);
  draft.value.byAccount = {
    ...draft.value.byAccount,
    [configAccountId.value]: {
      ...current,
      ...patch,
    },
  };
}

// Per-account status badge map for the config AccountSelectDropdown
const configAccountStatuses = computed<Record<string, { label: string; active: boolean }>>(() => {
  const map: Record<string, { label: string; active: boolean }> = {};
  for (const acc of accountsStore.orderedAccounts) {
    const rule = draft.value.byAccount[acc.id] || createDefaultAccountMonitorRule();
    if (!draft.value.enabled || !rule.enabled) {
      map[acc.id] = { label: 'Tắt', active: false };
    } else if (rule.scopeMode === 'selected_groups') {
      const cnt = rule.selectedChatIds.length;
      map[acc.id] = {
        label: cnt > 0 ? `${cnt} nhóm` : '0 nhóm',
        active: cnt > 0,
      };
    } else {
      map[acc.id] = { label: 'Tất cả nhóm', active: true };
    }
  }
  return map;
});

// Per-account unread/hit count badges for the feed AccountSelectDropdown
const feedAccountStatuses = computed<Record<string, { label: string; active: boolean }>>(() => {
  const counts: Record<string, { total: number; unread: number }> = {};
  for (const h of monitorStore.hits) {
    if (!counts[h.accountId]) counts[h.accountId] = { total: 0, unread: 0 };
    counts[h.accountId].total++;
    if (!h.read) counts[h.accountId].unread++;
  }
  const map: Record<string, { label: string; active: boolean }> = {};
  for (const acc of accountsStore.orderedAccounts) {
    const c = counts[acc.id];
    if (c && c.unread > 0) {
      map[acc.id] = { label: `${c.unread} mới`, active: true };
    } else if (c && c.total > 0) {
      map[acc.id] = { label: `${c.total} tin`, active: false };
    }
  }
  return map;
});

// Group dialogs of the currently configured account (exclude private DMs)
const accountGroupDialogs = computed<DialogDoc[]>(() => {
  if (!configAccountId.value) return [];
  const all = accountsStore.dialogsByAccount[configAccountId.value] || [];
  return all.filter((d) => d.type !== 'private');
});

const selectedChatIdSet = computed(() => new Set(activeAccountRule.value.selectedChatIds));

const filteredAccountGroups = computed<DialogDoc[]>(() => {
  const q = groupSearch.value.trim().toLowerCase();
  const selSet = selectedChatIdSet.value;
  return accountGroupDialogs.value
    .filter((d) => {
      if (groupFolderFilter.value === 'main' && d.archived) return false;
      if (groupFolderFilter.value === 'archived' && !d.archived) return false;
      if (groupFolderFilter.value === 'selected' && !selSet.has(d.id)) return false;
      if (q) {
        const hay = `${d.title} ${d.username || ''} ${d.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aSel = selSet.has(a.id) ? 1 : 0;
      const bSel = selSet.has(b.id) ? 1 : 0;
      if (aSel !== bSel) return bSel - aSel;
      return a.title.localeCompare(b.title);
    });
});

// Keyword helpers
function parseKeywordInput(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function addGlobalKeywords() {
  const incoming = parseKeywordInput(globalKwInput.value);
  if (incoming.length === 0) return;
  const existingLower = new Set(draft.value.globalKeywords.map((k) => k.toLowerCase()));
  const merged = [...draft.value.globalKeywords];
  for (const kw of incoming) {
    if (!existingLower.has(kw.toLowerCase())) {
      existingLower.add(kw.toLowerCase());
      merged.push(kw);
    }
  }
  draft.value.globalKeywords = merged;
  globalKwInput.value = '';
}

function removeGlobalKeyword(kw: string) {
  draft.value.globalKeywords = draft.value.globalKeywords.filter((k) => k !== kw);
}

function addAccountKeywords() {
  if (!configAccountId.value) return;
  const incoming = parseKeywordInput(accountKwInput.value);
  if (incoming.length === 0) return;
  const current = activeAccountRule.value.keywords;
  const existingLower = new Set(current.map((k) => k.toLowerCase()));
  const merged = [...current];
  for (const kw of incoming) {
    if (!existingLower.has(kw.toLowerCase())) {
      existingLower.add(kw.toLowerCase());
      merged.push(kw);
    }
  }
  updateActiveAccountRule({ keywords: merged });
  accountKwInput.value = '';
}

function removeAccountKeyword(kw: string) {
  updateActiveAccountRule({
    keywords: activeAccountRule.value.keywords.filter((k) => k !== kw),
  });
}

function addGlobalExcludeKeywords() {
  const incoming = parseKeywordInput(globalExcludeInput.value);
  if (incoming.length === 0) return;
  const current = draft.value.globalExcludeKeywords || [];
  const existingLower = new Set(current.map((k) => k.toLowerCase()));
  const merged = [...current];
  for (const kw of incoming) {
    if (!existingLower.has(kw.toLowerCase())) {
      existingLower.add(kw.toLowerCase());
      merged.push(kw);
    }
  }
  draft.value.globalExcludeKeywords = merged;
  globalExcludeInput.value = '';
}

function removeGlobalExcludeKeyword(kw: string) {
  draft.value.globalExcludeKeywords = (draft.value.globalExcludeKeywords || []).filter(
    (k) => k !== kw
  );
}

function addAccountExcludeKeywords() {
  if (!configAccountId.value) return;
  const incoming = parseKeywordInput(accountExcludeInput.value);
  if (incoming.length === 0) return;
  const current = activeAccountRule.value.excludeKeywords || [];
  const existingLower = new Set(current.map((k) => k.toLowerCase()));
  const merged = [...current];
  for (const kw of incoming) {
    if (!existingLower.has(kw.toLowerCase())) {
      existingLower.add(kw.toLowerCase());
      merged.push(kw);
    }
  }
  updateActiveAccountRule({ excludeKeywords: merged });
  accountExcludeInput.value = '';
}

function removeAccountExcludeKeyword(kw: string) {
  updateActiveAccountRule({
    excludeKeywords: (activeAccountRule.value.excludeKeywords || []).filter((k) => k !== kw),
  });
}

function toggleGroupSelection(chatId: string) {
  const current = activeAccountRule.value.selectedChatIds;
  const adding = !current.includes(chatId);
  const next = adding
    ? [...current, chatId]
    : current.filter((id) => id !== chatId);
  // Auto-enable scanning for this account when user actively picks a group
  updateActiveAccountRule({
    selectedChatIds: next,
    ...(adding && !activeAccountRule.value.enabled ? { enabled: true } : {}),
  });
}

function selectAllFilteredGroups() {
  const merged = new Set(activeAccountRule.value.selectedChatIds);
  for (const d of filteredAccountGroups.value) {
    merged.add(d.id);
  }
  updateActiveAccountRule({
    selectedChatIds: Array.from(merged),
    ...(merged.size > 0 && !activeAccountRule.value.enabled ? { enabled: true } : {}),
  });
}

// Summary of accounts that currently have keyword scanning enabled
const enabledAccountSummaries = computed(() => {
  return accountsStore.orderedAccounts
    .map((acc) => {
      const rule = draft.value.byAccount[acc.id] || createDefaultAccountMonitorRule();
      return { acc, rule };
    })
    .filter((item) => item.rule.enabled);
});

function clearAccountSelectedGroups() {
  updateActiveAccountRule({ selectedChatIds: [] });
}

async function handleSyncAccountGroups() {
  if (!configAccountId.value) return;
  syncingGroups.value = true;
  try {
    await dispatchWorkerCommand('sync_dialogs', {}, configAccountId.value, 60_000);
    toast.success('Đã đồng bộ lại danh sách nhóm từ Telegram!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    syncingGroups.value = false;
  }
}

function handleDiscardChanges() {
  draft.value = normalizeMonitorSettings(monitorStore.settings);
  savedSnapshot.value = serializeSettings(monitorStore.settings);
  globalKwInput.value = '';
  globalExcludeInput.value = '';
  accountKwInput.value = '';
  accountExcludeInput.value = '';
  toast.info('Đã hoàn tác thay đổi chưa lưu.');
}

async function handleSaveSettings() {
  // Flush any typed but not-yet-entered keywords first
  if (globalKwInput.value.trim()) addGlobalKeywords();
  if (globalExcludeInput.value.trim()) addGlobalExcludeKeywords();
  if (accountKwInput.value.trim()) addAccountKeywords();
  if (accountExcludeInput.value.trim()) addAccountExcludeKeywords();

  savingSettings.value = true;
  try {
    const saved = await monitorStore.saveSettings(draft.value);
    draft.value = normalizeMonitorSettings(saved);
    savedSnapshot.value = serializeSettings(saved);
    toast.success('Đã lưu cấu hình lọc từ khoá & đồng bộ ngay xuống Worker!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingSettings.value = false;
  }
}

async function handleDetectBotChats() {
  const token = (draft.value.botToken || DEFAULT_MONITOR_BOT_TOKEN).trim();
  if (!token) {
    toast.error('Hãy nhập Bot Token trước.');
    return;
  }
  detectingBot.value = true;
  botDetectHint.value = '';
  try {
    const res = await monitorStore.detectBotChats(token);
    detectedBot.value = res.bot;
    detectedChats.value = res.chats;
    if (res.chats.length === 0) {
      const handle = res.bot?.username ? `@${res.bot.username}` : `@${DEFAULT_MONITOR_BOT_USERNAME}`;
      botDetectHint.value = `Bot ${handle} chưa thấy tin nhắn nào. Hãy bấm mở ${handle} trên Telegram → bấm Start (/start) rồi bấm lại "Tự lấy Chat ID"!`;
      toast.info(`Hãy nhắn /start cho ${handle} trên Telegram trước rồi bấm lại.`);
    } else {
      if (!draft.value.botChatId && res.chats[0]) {
        draft.value.botChatId = res.chats[0].id;
      }
      toast.success(`Tìm thấy ${res.chats.length} cuộc trò chuyện với Bot! Chọn Chat ID bên dưới rồi bấm Lưu.`);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    detectingBot.value = false;
  }
}

function pickDetectedBotChat(chatId: string) {
  draft.value.botChatId = chatId;
}

async function handleTestBotAlert() {
  const token = (draft.value.botToken || DEFAULT_MONITOR_BOT_TOKEN).trim();
  const chatId = draft.value.botChatId.trim();
  if (!token || !chatId) {
    toast.error('Hãy điền đủ Bot Token và Chat ID (hoặc bấm Tự lấy Chat ID) trước khi gửi thử.');
    return;
  }
  testingBot.value = true;
  try {
    await monitorStore.testBotAlert(token, chatId);
    toast.success('Đã gửi tin nhắn thử tới Bot Telegram thành công! Kiểm tra Telegram nhé.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    testingBot.value = false;
  }
}

// Effective summary for empty states & status banner
const totalConfiguredKeywords = computed(() => {
  const set = new Set(draft.value.globalKeywords.map((k) => k.toLowerCase()));
  for (const rule of Object.values(draft.value.byAccount)) {
    for (const k of rule.keywords || []) set.add(k.toLowerCase());
  }
  return set.size;
});

const activeBotHandle = computed(
  () => detectedBot.value?.username || DEFAULT_MONITOR_BOT_USERNAME
);

// Filtered Hit Feed
const filteredHits = computed<KeywordHitDoc[]>(() => {
  const q = feedSearch.value.trim().toLowerCase();
  return monitorStore.hits.filter((h) => {
    if (feedAccountFilter.value !== 'all' && h.accountId !== feedAccountFilter.value) {
      return false;
    }
    if (feedStatusFilter.value === 'unread' && h.read) return false;
    if (feedStatusFilter.value === 'bot_sent' && !h.botAlertSent) return false;
    if (q) {
      const hay = `${h.text} ${h.matchedKeywords.join(' ')} ${h.chatTitle} ${h.senderName} ${h.senderUsername || ''} ${h.accountNick}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

function toggleSelectHit(id: string) {
  if (selectedHitIds.value.includes(id)) {
    selectedHitIds.value = selectedHitIds.value.filter((x) => x !== id);
  } else {
    selectedHitIds.value = [...selectedHitIds.value, id];
  }
}

function toggleSelectionMode() {
  selectionMode.value = !selectionMode.value;
  if (!selectionMode.value) {
    selectedHitIds.value = [];
  }
}

function selectAllFilteredHits() {
  const filteredIds = filteredHits.value.map((h) => h.id);
  const allSelected =
    filteredIds.length > 0 && filteredIds.every((id) => selectedHitIds.value.includes(id));
  if (allSelected) {
    selectedHitIds.value = [];
  } else {
    selectedHitIds.value = filteredIds;
  }
}

async function handleDeleteSingleHit(hit: KeywordHitDoc) {
  try {
    await monitorStore.deleteHits({ ids: [hit.id] });
    selectedHitIds.value = selectedHitIds.value.filter((x) => x !== hit.id);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function handleDeleteSelectedHits() {
  if (selectedHitIds.value.length === 0) return;
  const count = selectedHitIds.value.length;
  const ok = await confirmModal.ask({
    title: `Xoá ${count} tin nhắn đã chọn?`,
    message: 'Các tin này sẽ bị xoá khỏi danh sách Lọc từ khoá (tin gốc trên Telegram không bị ảnh hưởng).',
    confirmText: `Xoá (${count})`,
    variant: 'danger',
  });
  if (!ok) return;

  deletingHits.value = true;
  try {
    await monitorStore.deleteHits({ ids: [...selectedHitIds.value] });
    selectedHitIds.value = [];
    selectionMode.value = false;
    toast.success(`Đã xoá ${count} tin nhắn khỏi bộ lọc.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    deletingHits.value = false;
  }
}

async function handleDeleteAccountHits() {
  if (feedAccountFilter.value === 'all') return;
  const acc = accountsStore.getAccountById(feedAccountFilter.value);
  const accName = acc?.nick || feedAccountFilter.value;
  const count = monitorStore.hits.filter((h) => h.accountId === feedAccountFilter.value).length;
  if (count === 0) return;

  const ok = await confirmModal.ask({
    title: `Xoá toàn bộ ${count} tin của "${accName}"?`,
    message: 'Thao tác này chỉ dọn danh sách bộ lọc để tránh đầy, tin nhắn gốc trên Telegram giữ nguyên.',
    confirmText: `Xoá ${count} tin`,
    variant: 'danger',
  });
  if (!ok) return;

  deletingHits.value = true;
  try {
    await monitorStore.deleteHits({ accountId: feedAccountFilter.value });
    selectedHitIds.value = [];
    toast.success(`Đã dọn sạch ${count} tin của ${accName}.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    deletingHits.value = false;
  }
}

async function handleClearAllHits() {
  const total = monitorStore.hits.length;
  if (total === 0) return;
  const ok = await confirmModal.ask({
    title: `Xoá tất cả ${total} tin nhắn khớp từ khoá?`,
    message: 'Toàn bộ lịch sử bộ lọc sẽ được dọn sạch để tránh đầy. Tin nhắn gốc trên Telegram không bị ảnh hưởng.',
    confirmText: 'Xoá tất cả',
    variant: 'danger',
  });
  if (!ok) return;

  deletingHits.value = true;
  try {
    await monitorStore.deleteHits({ clearAll: true });
    selectedHitIds.value = [];
    selectionMode.value = false;
    toast.success('Đã dọn sạch toàn bộ danh sách tin khớp từ khoá.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    deletingHits.value = false;
  }
}

async function handleMarkAllRead() {
  if (monitorStore.unreadCount === 0) return;
  await monitorStore.markRead({ all: true });
  toast.success('Đã đánh dấu toàn bộ tin khớp là đã xem.');
}

// Jump straight to the EXACT message inside Inbox ChatWindow!
async function handleJumpToHit(hit: KeywordHitDoc) {
  if (selectionMode.value) {
    toggleSelectHit(hit.id);
    return;
  }
  if (!hit.read) {
    void monitorStore.markRead({ ids: [hit.id] });
  }

  const convId = `${hit.accountId}__${hit.chatId}`;
  const fallbackConv: ConversationDoc = {
    id: convId,
    accountId: hit.accountId,
    accountNick: hit.accountNick,
    accountColor: hit.accountColor,
    chatId: hit.chatId,
    chatTitle: hit.chatTitle,
    chatUsername: hit.chatUsername || null,
    chatType: hit.chatType,
    category: hit.chatType === 'private' ? 'dm' : 'group',
    archived: Boolean(hit.archived),
    hasPhoto: true,
    lastMessageText: hit.text.slice(0, 160),
    lastMessageSender: hit.senderName,
    lastMessageOut: false,
    lastMessageAt: hit.createdAt,
    lastMessageId: hit.telegramMsgId,
    unreadCount: 0,
    updatedAt: hit.createdAt,
  };

  inboxStore.openConversationAtMessage(convId, hit.telegramMsgId, fallbackConv);
  await router.push({
    path: '/inbox',
    query: { conv: convId, msgId: String(hit.telegramMsgId) },
  });
}

function openSenderProfile(hit: KeywordHitDoc) {
  const target = hit.senderUsername ? `@${hit.senderUsername}` : hit.senderId || '';
  if (!target) return;
  profileAccountId.value = hit.accountId;
  profileTarget.value = target;
  profileOpen.value = true;
}

function buildTelegramDirectLink(hit: KeywordHitDoc): string | null {
  if (hit.chatUsername) {
    return `https://t.me/${hit.chatUsername.replace(/^@/, '')}/${hit.telegramMsgId}`;
  }
  if (hit.chatId.startsWith('-100')) {
    const internalId = hit.chatId.slice(4);
    if (/^\d+$/.test(internalId)) {
      return `https://t.me/c/${internalId}/${hit.telegramMsgId}`;
    }
  }
  return null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedText(text: string, matchedKeywords: string[]): string {
  const safe = escapeHtml(text || '');
  if (!safe || !matchedKeywords || matchedKeywords.length === 0) return safe;

  const sorted = Array.from(new Set(matchedKeywords.filter(Boolean)))
    .sort((a, b) => b.length - a.length)
    .map((k) => escapeRegex(escapeHtml(k)));
  if (sorted.length === 0) return safe;

  const re = new RegExp(`(${sorted.join('|')})`, 'gi');
  return safe.replace(
    re,
    '<mark class="rounded bg-amber-400/25 px-1 py-0.5 font-semibold text-amber-200 ring-1 ring-amber-400/35">$1</mark>'
  );
}
</script>

<template>
  <div class="flex h-full w-full flex-col overflow-hidden bg-slate-950 lg:flex-row">
    <!-- Mobile Top 3-Tab Bar (Feed vs Bot/KW vs Account/Groups) -->
    <div
      class="flex shrink-0 items-center gap-1.5 border-b border-slate-800 bg-slate-900/95 px-3 py-2 lg:hidden"
      style="padding-top: max(0.5rem, env(safe-area-inset-top))"
    >
      <button
        type="button"
        class="flex flex-1 items-center justify-center gap-1 rounded-xl py-2 text-xs font-semibold transition"
        :class="
          mobileTab === 'feed'
            ? 'bg-sky-500 text-white shadow shadow-sky-500/20'
            : 'bg-slate-800/80 text-slate-300'
        "
        @click="mobileTab = 'feed'"
      >
        <Radar class="h-3.5 w-3.5" />
        <span>Tin khớp</span>
        <span
          v-if="monitorStore.hits.length > 0"
          class="rounded-full px-1.5 py-0.2 text-[10px] font-bold"
          :class="mobileTab === 'feed' ? 'bg-white/20 text-white' : 'bg-slate-700 text-slate-200'"
        >
          {{ monitorStore.hits.length }}
        </span>
      </button>

      <button
        type="button"
        class="relative flex flex-1 items-center justify-center gap-1 rounded-xl py-2 text-xs font-semibold transition"
        :class="
          mobileTab === 'bot'
            ? 'bg-sky-500 text-white shadow shadow-sky-500/20'
            : 'bg-slate-800/80 text-slate-300'
        "
        @click="mobileTab = 'bot'"
      >
        <SlidersHorizontal class="h-3.5 w-3.5" />
        <span>Bot & KW</span>
      </button>

      <button
        type="button"
        class="relative flex flex-1 items-center justify-center gap-1 rounded-xl py-2 text-xs font-semibold transition"
        :class="
          mobileTab === 'groups'
            ? 'bg-sky-500 text-white shadow shadow-sky-500/20'
            : 'bg-slate-800/80 text-slate-300'
        "
        @click="mobileTab = 'groups'"
      >
        <Users class="h-3.5 w-3.5" />
        <span>Nhóm ({{ enabledAccountSummaries.length }})</span>
      </button>
    </div>

    <!-- ==================== LEFT PANE (CỘT 1): BOT & GLOBAL KEYWORDS ==================== -->
    <aside
      v-if="!layoutStore.isDesktop || layoutStore.monitorListOpen"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.monitorListWidth}px` } : undefined"
      class="min-h-0 w-full shrink-0 flex-col border-r border-slate-800 bg-slate-900/75 lg:flex"
      :class="[
        mobileTab === 'bot' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex',
        layoutStore.isResizing ? '' : 'lg:transition-[width] lg:duration-150',
      ]"
    >
      <!-- Left Sticky Header -->
      <div class="shrink-0 border-b border-slate-800 bg-slate-900/90 px-3.5 py-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <Radar class="h-4.5 w-4.5" />
            </div>
            <div class="min-w-0">
              <h2 class="truncate text-sm font-bold text-white">Bot & Từ khoá chung</h2>
              <p class="truncate text-[11px] text-slate-400">
                Cảnh báo Telegram · Lọc dùng chung
              </p>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <!-- Master Enable Switch -->
            <button
              type="button"
              role="switch"
              :aria-checked="draft.enabled"
              :title="draft.enabled ? 'Đang bật quét từ khoá' : 'Đang tạm tắt quét từ khoá'"
              class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
              :class="draft.enabled ? 'bg-emerald-500' : 'bg-slate-700'"
              @click="draft.enabled = !draft.enabled"
            >
              <span
                class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                :class="draft.enabled ? 'translate-x-5.5' : 'translate-x-1'"
              />
            </button>

            <button
              type="button"
              class="hidden h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white lg:inline-flex"
              title="Thu gọn cột Bot & Từ khoá chung"
              @click="layoutStore.monitorListOpen = false"
            >
              <PanelLeftClose class="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <!-- Scrollable Left Pane Body -->
      <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        <!-- 1. Telegram Alert Bot Card -->
        <section class="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2">
              <Bot class="h-4 w-4 shrink-0 text-sky-400" />
              <div class="min-w-0">
                <p class="truncate font-bold text-slate-100">Bot Telegram cảnh báo</p>
                <a
                  :href="`https://t.me/${activeBotHandle}`"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:underline"
                >
                  <span>@{{ activeBotHandle }}</span>
                  <ExternalLink class="h-2.5 w-2.5" />
                </a>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="draft.botAlertEnabled"
              class="relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors"
              :class="draft.botAlertEnabled ? 'bg-sky-500' : 'bg-slate-700'"
              @click="draft.botAlertEnabled = !draft.botAlertEnabled"
            >
              <span
                class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
                :class="draft.botAlertEnabled ? 'translate-x-5' : 'translate-x-1'"
              />
            </button>
          </div>

          <div v-if="draft.botAlertEnabled" class="space-y-2">
            <div>
              <label class="mb-1 block text-[10.5px] font-medium text-slate-400">
                Bot Token từ @BotFather
              </label>
              <input
                v-model="draft.botToken"
                type="text"
                placeholder="1234567890:AAH_token_tu_BotFather..."
                class="w-full rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label class="mb-1 block text-[10.5px] font-medium text-slate-400">
                Chat ID nhận thông báo (cá nhân hoặc nhóm nhận tin)
              </label>
              <div class="flex gap-1.5">
                <input
                  v-model="draft.botChatId"
                  type="text"
                  placeholder="VD: 123456789 hoặc -100..."
                  class="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  :disabled="testingBot || !draft.botChatId.trim()"
                  class="flex shrink-0 items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-40"
                  title="Gửi 1 tin nhắn thử tới Chat ID này"
                  @click="handleTestBotAlert"
                >
                  <Loader2 v-if="testingBot" class="h-3 w-3 animate-spin" />
                  <Send v-else class="h-3 w-3" />
                  <span>Thử</span>
                </button>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                :disabled="detectingBot"
                class="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
                @click="handleDetectBotChats"
              >
                <Loader2 v-if="detectingBot" class="h-3 w-3 animate-spin" />
                <Sparkles v-else class="h-3 w-3" />
                <span>Tự lấy Chat ID từ Bot</span>
              </button>

              <a
                :href="`https://t.me/${activeBotHandle}`"
                target="_blank"
                rel="noopener noreferrer"
                class="flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                <span>Mở Bot</span>
                <ExternalLink class="h-3 w-3" />
              </a>
            </div>

            <!-- Detected Bot Chats 1-Click Picker -->
            <div v-if="detectedChats.length > 0" class="space-y-1 rounded-xl border border-sky-500/25 bg-sky-500/5 p-2">
              <p class="text-[10.5px] font-semibold text-sky-300">
                Chọn Chat ID vừa nhắn với Bot:
              </p>
              <button
                v-for="ch in detectedChats"
                :key="ch.id"
                type="button"
                class="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition"
                :class="
                  draft.botChatId === ch.id
                    ? 'bg-sky-500/20 text-white ring-1 ring-sky-500/40'
                    : 'bg-slate-900/80 text-slate-300 hover:bg-slate-800'
                "
                @click="pickDetectedBotChat(ch.id)"
              >
                <span class="truncate font-medium">
                  {{ ch.title }}
                  <span v-if="ch.username" class="text-slate-400">(@{{ ch.username }})</span>
                </span>
                <span class="shrink-0 font-mono text-[10px] text-sky-300">{{ ch.id }}</span>
              </button>
            </div>

            <p
              v-else-if="botDetectHint"
              class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-200"
            >
              {{ botDetectHint }}
            </p>
            <p
              v-else-if="!draft.botChatId.trim()"
              class="text-[10.5px] leading-relaxed text-amber-300/90"
            >
              Mẹo: Nhấn <b>Mở Bot</b> → bấm <b>Start (/start)</b> trên Telegram → quay lại bấm <b>Tự lấy Chat ID từ Bot</b> là xong!
            </p>
          </div>
        </section>

        <!-- 2. Global Shared Keywords Card -->
        <section class="space-y-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
          <div class="flex items-center justify-between">
            <p class="font-bold text-slate-100">Từ khoá dùng chung</p>
            <span class="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
              {{ draft.globalKeywords.length }} từ
            </span>
          </div>
          <p class="text-[10.5px] leading-relaxed text-slate-400">
            Áp dụng cho mọi tài khoản có bật "Gộp từ khoá chung" (không phân biệt hoa/thường).
          </p>

          <div class="flex gap-1.5">
            <input
              v-model="globalKwInput"
              type="text"
              placeholder="VD: đi chợ, giao hàng, ship, tìm mua..."
              class="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
              @keydown.enter.prevent="addGlobalKeywords"
            />
            <button
              type="button"
              class="flex shrink-0 items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-slate-700"
              @click="addGlobalKeywords"
            >
              <Plus class="h-3.5 w-3.5" />
              <span>Thêm</span>
            </button>
          </div>

          <div v-if="draft.globalKeywords.length > 0" class="flex flex-wrap gap-1.5 pt-1">
            <span
              v-for="kw in draft.globalKeywords"
              :key="kw"
              class="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200 ring-1 ring-amber-500/30"
            >
              <span>{{ kw }}</span>
              <button
                type="button"
                class="rounded-full p-0.5 text-amber-300/70 hover:bg-amber-500/25 hover:text-white"
                @click="removeGlobalKeyword(kw)"
              >
                <X class="h-2.5 w-2.5" />
              </button>
            </span>
          </div>
        </section>

        <!-- 3. Global Exclude (Negative) Keywords Card -->
        <section class="space-y-2 rounded-2xl border border-rose-500/25 bg-slate-950/70 p-3">
          <div class="flex items-center justify-between">
            <p class="flex items-center gap-1.5 font-bold text-rose-200">
              <Ban class="h-3.5 w-3.5 text-rose-400" />
              <span>Từ khoá loại trừ (lọc rác)</span>
            </p>
            <span class="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
              {{ (draft.globalExcludeKeywords || []).length }} từ
            </span>
          </div>
          <p class="text-[10.5px] leading-relaxed text-slate-400">
            Bỏ qua tin chứa các từ này để lọc bài quảng cáo đối thủ / tuyển dụng (VD: tuyển, sale app, nhận đi chợ, liên hệ @).
          </p>

          <div class="flex gap-1.5">
            <input
              v-model="globalExcludeInput"
              type="text"
              placeholder="VD: tuyển, sale app, nhận ship, liên hệ @..."
              class="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-rose-500"
              @keydown.enter.prevent="addGlobalExcludeKeywords"
            />
            <button
              type="button"
              class="flex shrink-0 items-center gap-1 rounded-xl bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/25"
              @click="addGlobalExcludeKeywords"
            >
              <Plus class="h-3.5 w-3.5" />
              <span>Loại</span>
            </button>
          </div>

          <div v-if="(draft.globalExcludeKeywords || []).length > 0" class="flex flex-wrap gap-1.5 pt-1">
            <span
              v-for="kw in draft.globalExcludeKeywords"
              :key="kw"
              class="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-200 ring-1 ring-rose-500/30"
            >
              <span>− {{ kw }}</span>
              <button
                type="button"
                class="rounded-full p-0.5 text-rose-300/70 hover:bg-rose-500/25 hover:text-white"
                @click="removeGlobalExcludeKeyword(kw)"
              >
                <X class="h-2.5 w-2.5" />
              </button>
            </span>
          </div>
        </section>

        <!-- 4. Dedupe Across Accounts + Storage Retention -->
        <section class="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="flex items-center gap-1.5 font-semibold text-slate-100">
                <ShieldCheck class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Chống báo trùng nhiều acc</span>
              </p>
              <p class="mt-0.5 text-[10.5px] leading-relaxed text-slate-400">
                Nhiều nick cùng ở 1 nhóm thì chỉ ghi nhận & báo Bot 1 lần duy nhất.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="draft.dedupeAcrossAccounts"
              class="relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors"
              :class="draft.dedupeAcrossAccounts ? 'bg-emerald-500' : 'bg-slate-700'"
              @click="draft.dedupeAcrossAccounts = !draft.dedupeAcrossAccounts"
            >
              <span
                class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
                :class="draft.dedupeAcrossAccounts ? 'translate-x-5' : 'translate-x-1'"
              />
            </button>
          </div>

          <div class="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5">
            <div>
              <p class="font-semibold text-slate-200">Giới hạn lưu tối đa</p>
              <p class="text-[10.5px] text-slate-400">Tự xoá tin cũ nhất khi vượt mức</p>
            </div>
            <select
              v-model.number="draft.maxHitsStored"
              class="rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-100 outline-none focus:border-sky-500"
            >
              <option :value="200">200 tin</option>
              <option :value="500">500 tin</option>
              <option :value="1000">1000 tin</option>
            </select>
          </div>
        </section>
      </div>
    </aside>

    <!-- Desktop Drag Resizer (Left Pane) -->
    <PaneResizer
      v-if="layoutStore.monitorListOpen"
      v-model="layoutStore.monitorListWidth"
      :min="250"
      :max="480"
      :default-width="LAYOUT_DEFAULTS.monitorListWidth"
      :collapse-threshold="170"
      tooltip="Kéo đổi rộng cột Bot & Từ khoá chung · Kéo sát trái để ẩn · Nhấn đúp để mặc định"
      @collapse="layoutStore.monitorListOpen = false"
    />

    <!-- ==================== CENTER MAIN PANE: MATCHED KEYWORD MESSAGES FEED ==================== -->
    <section
      class="min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-950 lg:flex"
      :class="mobileTab === 'feed' ? 'flex' : 'hidden lg:flex'"
    >
      <!-- Sticky Top Workspace Header -->
      <header class="shrink-0 border-b border-slate-800 bg-slate-900/90 px-3.5 py-2.5 lg:px-5 lg:py-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2.5">
            <button
              v-if="!layoutStore.monitorListOpen"
              type="button"
              class="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300 lg:inline-flex"
              title="Mở lại cột cấu hình lọc từ khoá"
              @click="layoutStore.monitorListOpen = true"
            >
              <PanelLeftOpen class="h-4 w-4" />
            </button>

            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="truncate text-sm font-bold text-white lg:text-base">
                  Tin nhắn khớp từ khoá
                </h1>
                <span class="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
                  {{ filteredHits.length }}/{{ monitorStore.hits.length }}
                </span>
                <span
                  v-if="monitorStore.unreadCount > 0"
                  class="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-300 ring-1 ring-amber-500/35"
                >
                  {{ monitorStore.unreadCount }} mới
                </span>
                <span
                  class="hidden items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold sm:inline-flex"
                  :class="
                    monitorStore.settings.enabled
                      ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                      : 'bg-slate-800 text-slate-400'
                  "
                >
                  <span
                    class="h-1.5 w-1.5 rounded-full"
                    :class="monitorStore.settings.enabled ? 'animate-pulse bg-emerald-400' : 'bg-slate-500'"
                  />
                  {{ monitorStore.settings.enabled ? 'Đang quét realtime' : 'Đang tạm tắt' }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-[11px] text-slate-400">
                Bấm vào bất kỳ tin nhắn nào để nhảy thẳng tới đúng vị trí tin đó trong Hộp thư.
              </p>
            </div>
          </div>

          <!-- Header Actions -->
          <div class="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              v-if="monitorStore.unreadCount > 0"
              type="button"
              class="flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              title="Đánh dấu tất cả tin đã xem"
              @click="handleMarkAllRead"
            >
              <CheckCheck class="h-3.5 w-3.5 text-sky-400" />
              <span class="hidden sm:inline">Đã xem hết</span>
            </button>

            <button
              v-if="monitorStore.hits.length > 0"
              type="button"
              class="flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
              :class="
                selectionMode
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                  : 'border-slate-700/80 text-slate-200 hover:bg-slate-800'
              "
              @click="toggleSelectionMode"
            >
              <CheckSquare class="h-3.5 w-3.5" />
              <span>{{ selectionMode ? 'Xong' : 'Chọn nhiều' }}</span>
            </button>

            <button
              v-if="monitorStore.hits.length > 0 && !selectionMode"
              type="button"
              :disabled="deletingHits"
              class="flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
              title="Dọn sạch toàn bộ tin khớp để tránh đầy"
              @click="handleClearAllHits"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span class="hidden sm:inline">Xoá tất cả</span>
            </button>

            <button
              type="button"
              :disabled="monitorStore.loading"
              class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
              title="Làm mới danh sách từ Worker"
              @click="monitorStore.refreshState(true)"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="monitorStore.loading ? 'animate-spin text-sky-400' : ''" />
            </button>

            <button
              v-if="!layoutStore.monitorRightOpen"
              type="button"
              class="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300 lg:inline-flex"
              title="Mở lại cột Nhóm & Account bên phải"
              @click="layoutStore.monitorRightOpen = true"
            >
              <PanelRightOpen class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Multi-Select Action Strip -->
        <div
          v-if="selectionMode"
          class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs"
        >
          <div class="flex items-center gap-2">
            <span class="font-semibold text-sky-200">
              Đã chọn {{ selectedHitIds.length }} tin
            </span>
            <button
              type="button"
              class="rounded-lg bg-slate-900/80 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-slate-800"
              @click="selectAllFilteredHits"
            >
              {{
                filteredHits.length > 0 &&
                filteredHits.every((h) => selectedHitIds.includes(h.id))
                  ? 'Bỏ chọn hết'
                  : `Chọn hết (${filteredHits.length})`
              }}
            </button>
          </div>

          <button
            type="button"
            :disabled="selectedHitIds.length === 0 || deletingHits"
            class="flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1 text-xs font-bold text-white transition hover:bg-rose-400 disabled:opacity-40"
            @click="handleDeleteSelectedHits"
          >
            <Loader2 v-if="deletingHits" class="h-3.5 w-3.5 animate-spin" />
            <Trash2 v-else class="h-3.5 w-3.5" />
            <span>Xoá đã chọn ({{ selectedHitIds.length }})</span>
          </button>
        </div>

        <!-- Filter & Search Bar -->
        <div class="mt-2.5 flex flex-wrap items-center gap-2">
          <div class="w-full sm:w-56">
            <AccountSelectDropdown
              v-model="feedAccountFilter"
              :top-option="{
                value: 'all',
                label: 'Tất cả tài khoản',
                subtitle: `${monitorStore.hits.length} tin khớp từ khoá`,
                badge: monitorStore.unreadCount > 0 ? `${monitorStore.unreadCount} mới` : null,
                badgeActive: monitorStore.unreadCount > 0,
              }"
              :status-by-account="feedAccountStatuses"
            />
          </div>

          <div class="relative min-w-44 flex-1">
            <Search class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              v-model="feedSearch"
              type="text"
              placeholder="Tìm nội dung, từ khoá, nhóm, người nhắn..."
              class="w-full rounded-xl border border-slate-700 bg-slate-950 py-1.5 pr-8 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
            />
            <button
              v-if="feedSearch"
              type="button"
              class="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-slate-500 hover:text-white"
              @click="feedSearch = ''"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
            <button
              v-for="f in [
                { id: 'all', label: 'Tất cả' },
                { id: 'unread', label: `Chưa xem (${monitorStore.unreadCount})` },
                { id: 'bot_sent', label: 'Đã báo Bot' },
              ]"
              :key="f.id"
              type="button"
              class="rounded-lg px-2.5 py-1 font-medium transition"
              :class="
                feedStatusFilter === f.id
                  ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/35'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="feedStatusFilter = f.id as 'all' | 'unread' | 'bot_sent'"
            >
              {{ f.label }}
            </button>
          </div>

          <button
            v-if="feedAccountFilter !== 'all' && filteredHits.length > 0"
            type="button"
            class="flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/20"
            @click="handleDeleteAccountHits"
          >
            <Trash2 class="h-3 w-3" />
            <span>Xoá tin acc này</span>
          </button>
        </div>
      </header>

      <!-- Scrollable Hit Feed Canvas -->
      <div class="flex-1 overflow-y-auto bg-[#0b121c] p-3 lg:p-5">
        <!-- Empty State: No Keywords Configured Yet -->
        <div
          v-if="monitorStore.hits.length === 0 && totalConfiguredKeywords === 0"
          class="mx-auto mt-10 max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-6 text-center"
        >
          <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
            <Radar class="h-6 w-6" />
          </div>
          <h3 class="mt-3 text-sm font-bold text-white">Chưa cài từ khoá cần lọc</h3>
          <p class="mt-1.5 text-xs leading-relaxed text-slate-400">
            Thêm từ khoá dùng chung hoặc từ khoá + nhóm chỉ định theo từng tài khoản, kết nối Bot
            <b class="text-sky-300">@{{ activeBotHandle }}</b> rồi bấm <b>Lưu cấu hình</b>. Mọi tin nhắn khớp sẽ hiện ngay tại đây và báo sang Bot!
          </p>
          <button
            type="button"
            class="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-sky-400 lg:hidden"
            @click="mobileTab = 'bot'"
          >
            <SlidersHorizontal class="h-3.5 w-3.5" />
            <span>Mở cấu hình ngay</span>
          </button>
        </div>

        <!-- Empty State: Active Scanning, Waiting for Matches -->
        <div
          v-else-if="filteredHits.length === 0"
          class="mx-auto mt-10 max-w-md rounded-2xl border border-slate-800 bg-slate-900/75 p-6 text-center"
        >
          <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
            <Filter class="h-5 w-5" />
          </div>
          <h3 class="mt-3 text-sm font-bold text-white">
            {{
              monitorStore.hits.length === 0
                ? 'Đang lắng nghe tin nhắn khớp từ khoá...'
                : 'Không có tin nào khớp bộ lọc đang chọn'
            }}
          </h3>
          <p class="mt-1.5 text-xs leading-relaxed text-slate-400">
            {{
              monitorStore.hits.length === 0
                ? `Hệ thống đang quét realtime ${totalConfiguredKeywords} từ khoá (kể cả trong nhóm đã tắt tiếng). Khi có khách nhắn khớp, tin nhắn sẽ xuất hiện ngay tại đây và bắn sang Bot Telegram.`
                : 'Thử xoá ô tìm kiếm hoặc chọn "Tất cả tài khoản" để xem toàn bộ tin đã bắt.'
            }}
          </p>
        </div>

        <!-- Hit Cards Feed -->
        <div v-else class="mx-auto max-w-4xl space-y-3">
          <article
            v-for="hit in filteredHits"
            :key="hit.id"
            class="group relative cursor-pointer overflow-hidden rounded-2xl border p-3.5 transition lg:p-4"
            :class="[
              selectedHitIds.includes(hit.id)
                ? 'border-sky-500/60 bg-sky-500/10 ring-1 ring-sky-500/30'
                : !hit.read
                  ? 'border-sky-500/35 bg-slate-900/95 hover:border-sky-400/60 hover:bg-slate-900'
                  : 'border-slate-800/90 bg-slate-900/75 hover:border-slate-700 hover:bg-slate-900/95',
            ]"
            @click="handleJumpToHit(hit)"
          >
            <!-- Unread Left Accent Indicator -->
            <span
              v-if="!hit.read"
              class="absolute top-3 bottom-3 left-0 w-1 rounded-r-full bg-sky-400"
            />

            <div class="flex items-start gap-3">
              <!-- Multi-Select Checkbox -->
              <button
                v-if="selectionMode"
                type="button"
                class="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition"
                :class="
                  selectedHitIds.includes(hit.id)
                    ? 'border-sky-400 bg-sky-500 text-white'
                    : 'border-slate-600 bg-slate-950 text-transparent'
                "
                @click.stop="toggleSelectHit(hit.id)"
              >
                <Check class="h-3 w-3 stroke-[3]" />
              </button>

              <!-- Group Avatar + Mini Account Avatar Badge -->
              <div class="relative shrink-0">
                <TelegramAvatar
                  :account-id="hit.accountId"
                  :entity-id="hit.chatId"
                  :has-photo="true"
                  :name="hit.chatTitle"
                  fallback-color="#334155"
                  size="md"
                />
                <div
                  class="absolute -right-1 -bottom-1 rounded-full ring-2 ring-slate-900"
                  :title="`Tài khoản: ${hit.accountNick}`"
                >
                  <TelegramAvatar
                    :account-id="hit.accountId"
                    entity-id="me"
                    :has-photo="accountsStore.getAccountById(hit.accountId)?.hasPhoto !== false"
                    :name="hit.accountNick"
                    :fallback-color="hit.accountColor"
                    size="xxs"
                  />
                </div>
              </div>

              <!-- Card Main Content -->
              <div class="min-w-0 flex-1 space-y-2">
                <!-- Row 1: Group Title + Account Badge + Time + Delete -->
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <ChatTypeIcon :type="hit.chatType" :is-forum="hit.isForum" size="sm" />
                      <h3 class="truncate text-sm font-bold text-white">
                        {{ hit.chatTitle }}
                      </h3>
                      <span
                        class="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                        :style="{
                          backgroundColor: `${hit.accountColor}22`,
                          color: hit.accountColor,
                        }"
                      >
                        {{ hit.accountNick }}
                      </span>
                      <span
                        v-if="hit.archived"
                        class="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400"
                      >
                        <Archive class="h-2.5 w-2.5" />
                        Archive
                      </span>
                    </div>

                    <!-- Sender Row (click to view Telegram Profile) -->
                    <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <button
                        type="button"
                        class="inline-flex items-center gap-1.5 rounded-full bg-slate-950/80 py-0.5 pr-2 pl-0.5 text-slate-200 ring-1 ring-slate-800 transition hover:border-sky-500/40 hover:text-sky-300"
                        title="Xem hồ sơ Telegram người nhắn"
                        @click.stop="openSenderProfile(hit)"
                      >
                        <TelegramAvatar
                          v-if="hit.senderId"
                          :account-id="hit.accountId"
                          :entity-id="hit.senderId"
                          :has-photo="hit.senderHasPhoto !== false"
                          :name="hit.senderName"
                          fallback-color="#334155"
                          size="xxs"
                        />
                        <span class="max-w-44 truncate font-semibold">{{ hit.senderName }}</span>
                        <span v-if="hit.senderUsername" class="text-[11px] text-sky-400">
                          @{{ hit.senderUsername }}
                        </span>
                      </button>

                      <span class="text-[11px] text-slate-500" :title="formatDateTimeVN(hit.createdAt)">
                        {{ formatRelativeTime(hit.createdAt) }}
                      </span>
                      <span class="font-mono text-[10px] text-slate-600">
                        #{{ hit.telegramMsgId }}
                      </span>
                    </div>
                  </div>

                  <!-- Quick Delete Single Hit Button -->
                  <button
                    type="button"
                    class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-400"
                    title="Xoá tin này khỏi danh sách lọc"
                    @click.stop="handleDeleteSingleHit(hit)"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </button>
                </div>

                <!-- Row 2: Matched Keyword Chips -->
                <div class="flex flex-wrap items-center gap-1.5">
                  <span
                    v-for="kw in hit.matchedKeywords"
                    :key="kw"
                    class="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-500/30"
                  >
                    <span># {{ kw }}</span>
                  </span>
                  <span
                    v-if="hit.mediaKind"
                    class="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[10.5px] text-slate-300"
                  >
                    <Paperclip class="h-3 w-3 text-sky-400" />
                    <span>{{ hit.mediaKind }}</span>
                  </span>
                </div>

                <!-- Row 3: Highlighted Message Snippet Bubble -->
                <div
                  class="rounded-xl bg-[#182533] px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words text-slate-100 ring-1 ring-slate-800/80"
                  v-html="renderHighlightedText(hit.text, hit.matchedKeywords)"
                />

                <!-- Row 4: Footer (Bot Status + Jump to Exact Message CTA) -->
                <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div class="flex items-center gap-2 text-[11px]">
                    <span
                      v-if="hit.botAlertSent"
                      class="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-300 ring-1 ring-emerald-500/25"
                    >
                      <Check class="h-3 w-3" />
                      <span>Đã báo sang Bot</span>
                    </span>
                    <span
                      v-else-if="hit.botAlertError"
                      class="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 font-medium text-rose-300 ring-1 ring-rose-500/25"
                      :title="hit.botAlertError"
                    >
                      <AlertTriangle class="h-3 w-3" />
                      <span class="max-w-52 truncate">Lỗi Bot: {{ hit.botAlertError }}</span>
                    </span>
                    <span
                      v-else
                      class="inline-flex items-center gap-1 text-slate-500"
                    >
                      <Bot class="h-3 w-3" />
                      <span>Chưa gửi Bot</span>
                    </span>
                  </div>

                  <div class="flex flex-wrap items-center gap-1.5">
                    <button
                      v-if="hit.senderId || hit.senderUsername"
                      type="button"
                      class="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-300 ring-1 ring-emerald-500/35 transition hover:bg-emerald-500 hover:text-slate-950"
                      title="Nhắn riêng (DM) ngay cho người này (chọn acc & mẫu tin nhanh)"
                      @click.stop="openQuickStrike(hit, 'dm')"
                    >
                      <MessageCircle class="h-3.5 w-3.5" />
                      <span>DM khách</span>
                    </button>

                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-lg bg-indigo-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-indigo-300 ring-1 ring-indigo-500/35 transition hover:bg-indigo-500 hover:text-white"
                      title="Trả lời trực tiếp vào tin nhắn này trong nhóm"
                      @click.stop="openQuickStrike(hit, 'group_reply')"
                    >
                      <Reply class="h-3.5 w-3.5" />
                      <span>Reply nhóm</span>
                    </button>

                    <a
                      v-if="buildTelegramDirectLink(hit)"
                      :href="buildTelegramDirectLink(hit)!"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                      title="Mở trực tiếp trên app Telegram"
                      @click.stop
                    >
                      <span>Telegram</span>
                      <ExternalLink class="h-3 w-3" />
                    </a>

                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-sky-300 ring-1 ring-sky-500/35 transition hover:bg-sky-500 hover:text-white"
                      @click.stop="handleJumpToHit(hit)"
                    >
                      <span>Đi tới tin</span>
                      <ArrowUpRight class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>

    <!-- Desktop Drag Resizer (Right Pane: Account & Groups) -->
    <PaneResizer
      v-if="layoutStore.monitorRightOpen"
      v-model="layoutStore.monitorRightWidth"
      side="left"
      :min="260"
      :max="520"
      :default-width="LAYOUT_DEFAULTS.monitorRightWidth"
      :collapse-threshold="180"
      tooltip="Kéo đổi rộng cột Nhóm & Account · Kéo sát phải để ẩn · Nhấn đúp để mặc định"
      @collapse="layoutStore.monitorRightOpen = false"
    />

    <!-- ==================== RIGHT PANE (CỘT 2): PER-ACCOUNT GROUP & KEYWORD RULES ==================== -->
    <aside
      v-if="!layoutStore.isDesktop || layoutStore.monitorRightOpen"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.monitorRightWidth}px` } : undefined"
      class="min-h-0 w-full shrink-0 flex-col border-l border-slate-800 bg-slate-900/75 lg:flex"
      :class="[
        mobileTab === 'groups' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex',
        layoutStore.isResizing ? '' : 'lg:transition-[width] lg:duration-150',
      ]"
    >
      <!-- Right Sticky Header -->
      <div class="shrink-0 border-b border-slate-800 bg-slate-900/90 px-3.5 py-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
              <Users class="h-4 w-4" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <h2 class="truncate text-sm font-bold text-white">Nhóm & Account</h2>
                <span
                  class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                  :class="
                    enabledAccountSummaries.length > 0
                      ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                      : 'bg-slate-800 text-slate-400'
                  "
                >
                  {{ enabledAccountSummaries.length }}/{{ accountsStore.orderedAccounts.length }}
                </span>
              </div>
              <p class="truncate text-[11px] text-slate-400">
                Chọn nhóm chỉ định & từ khoá riêng theo nick
              </p>
            </div>
          </div>

          <button
            type="button"
            class="hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white lg:inline-flex"
            title="Thu gọn cột Nhóm & Account"
            @click="layoutStore.monitorRightOpen = false"
          >
            <PanelRightClose class="h-4 w-4" />
          </button>
        </div>
      </div>

      <!-- Right Pane Full-Height Account & Group Config Body -->
      <div class="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto p-3 text-xs">
        <!-- Quick Pills of Currently Enabled Accounts -->
        <div v-if="enabledAccountSummaries.length > 0" class="flex flex-wrap gap-1">
          <button
            v-for="item in enabledAccountSummaries"
            :key="item.acc.id"
            type="button"
            class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition"
            :class="
              configAccountId === item.acc.id
                ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50'
                : 'bg-slate-950 text-slate-300 ring-1 ring-slate-800 hover:bg-slate-800'
            "
            @click="configAccountId = item.acc.id"
          >
            <span
              class="h-1.5 w-1.5 rounded-full"
              :style="{ backgroundColor: item.acc.color }"
            />
            <span class="max-w-28 truncate">{{ item.acc.nick }}</span>
            <span class="text-[9.5px] text-slate-400">
              ({{
                item.rule.scopeMode === 'all_groups'
                  ? 'Tất cả'
                  : `${item.rule.selectedChatIds.length} nhóm`
              }})
            </span>
          </button>
        </div>

        <AccountSelectDropdown
          v-model="configAccountId"
          placeholder="Chọn tài khoản Telegram..."
          :status-by-account="configAccountStatuses"
        />

        <div
          v-if="activeConfigAccount"
          class="flex min-h-0 flex-1 flex-col space-y-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-3"
        >
          <!-- Account Rule Switches -->
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-slate-200">
                Bật quét cho {{ activeConfigAccount.nick }}
              </span>
              <button
                type="button"
                role="switch"
                :aria-checked="activeAccountRule.enabled"
                class="relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                :class="activeAccountRule.enabled ? 'bg-emerald-500' : 'bg-slate-700'"
                @click="updateActiveAccountRule({ enabled: !activeAccountRule.enabled })"
              >
                <span
                  class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
                  :class="activeAccountRule.enabled ? 'translate-x-5' : 'translate-x-1'"
                />
              </button>
            </div>

            <div class="grid grid-cols-1 gap-1.5 text-[11px] text-slate-300">
              <label class="flex cursor-pointer items-center justify-between rounded-xl bg-slate-900/80 px-2.5 py-1.5">
                <span>Gộp thêm từ khoá dùng chung</span>
                <input
                  type="checkbox"
                  :checked="activeAccountRule.useGlobalKeywords"
                  class="h-3.5 w-3.5 accent-sky-500"
                  @change="
                    updateActiveAccountRule({
                      useGlobalKeywords: !activeAccountRule.useGlobalKeywords,
                    })
                  "
                />
              </label>

              <label class="flex cursor-pointer items-center justify-between rounded-xl bg-slate-900/80 px-2.5 py-1.5">
                <span>Bỏ qua nhóm trong Archive</span>
                <input
                  type="checkbox"
                  :checked="activeAccountRule.skipArchived"
                  class="h-3.5 w-3.5 accent-sky-500"
                  @change="
                    updateActiveAccountRule({
                      skipArchived: !activeAccountRule.skipArchived,
                    })
                  "
                />
              </label>

              <label class="flex cursor-pointer items-center justify-between rounded-xl bg-slate-900/80 px-2.5 py-1.5">
                <span>Bỏ qua Bot & tin của 11 acc mình</span>
                <input
                  type="checkbox"
                  :checked="activeAccountRule.skipOwnMessages && activeAccountRule.skipBots"
                  class="h-3.5 w-3.5 accent-sky-500"
                  @change="
                    updateActiveAccountRule({
                      skipOwnMessages: !(
                        activeAccountRule.skipOwnMessages && activeAccountRule.skipBots
                      ),
                      skipBots: !(
                        activeAccountRule.skipOwnMessages && activeAccountRule.skipBots
                      ),
                    })
                  "
                />
              </label>
            </div>
          </div>

          <!-- Per-Account Specific Keywords -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between">
              <label class="text-[11px] font-semibold text-slate-300">
                Từ khoá riêng cho {{ activeConfigAccount.nick }}
              </label>
              <span class="text-[10px] text-slate-500">
                {{ activeAccountRule.keywords.length }} từ riêng
              </span>
            </div>
            <div class="flex gap-1.5">
              <input
                v-model="accountKwInput"
                type="text"
                placeholder="Thêm từ khoá riêng cho nick này..."
                class="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                @keydown.enter.prevent="addAccountKeywords"
              />
              <button
                type="button"
                class="flex shrink-0 items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-slate-700"
                @click="addAccountKeywords"
              >
                <Plus class="h-3.5 w-3.5" />
                <span>Thêm</span>
              </button>
            </div>
            <div v-if="activeAccountRule.keywords.length > 0" class="flex flex-wrap gap-1.5 pt-0.5">
              <span
                v-for="kw in activeAccountRule.keywords"
                :key="kw"
                class="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-200 ring-1 ring-sky-500/30"
              >
                <span>{{ kw }}</span>
                <button
                  type="button"
                  class="rounded-full p-0.5 text-sky-300/70 hover:bg-sky-500/25 hover:text-white"
                  @click="removeAccountKeyword(kw)"
                >
                  <X class="h-2.5 w-2.5" />
                </button>
              </span>
            </div>
          </div>

          <!-- Per-Account Exclude (Negative) Keywords -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between">
              <label class="text-[11px] font-semibold text-rose-300">
                Từ khoá loại trừ riêng của nick này
              </label>
              <span class="text-[10px] text-slate-500">
                {{ (activeAccountRule.excludeKeywords || []).length }} từ loại
              </span>
            </div>
            <div class="flex gap-1.5">
              <input
                v-model="accountExcludeInput"
                type="text"
                placeholder="Loại trừ riêng cho nick này..."
                class="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-rose-500"
                @keydown.enter.prevent="addAccountExcludeKeywords"
              />
              <button
                type="button"
                class="flex shrink-0 items-center gap-1 rounded-xl bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/25"
                @click="addAccountExcludeKeywords"
              >
                <Plus class="h-3.5 w-3.5" />
                <span>Loại</span>
              </button>
            </div>
            <div v-if="(activeAccountRule.excludeKeywords || []).length > 0" class="flex flex-wrap gap-1.5 pt-0.5">
              <span
                v-for="kw in activeAccountRule.excludeKeywords"
                :key="kw"
                class="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-200 ring-1 ring-rose-500/30"
              >
                <span>− {{ kw }}</span>
                <button
                  type="button"
                  class="rounded-full p-0.5 text-rose-300/70 hover:bg-rose-500/25 hover:text-white"
                  @click="removeAccountExcludeKeyword(kw)"
                >
                  <X class="h-2.5 w-2.5" />
                </button>
              </span>
            </div>
          </div>

          <!-- Target Groups Scope Picker -->
          <div class="flex min-h-0 flex-1 flex-col space-y-2">
            <label class="block text-[11px] font-semibold text-slate-300">
              Phạm vi nhóm quét của nick này
            </label>

            <div class="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1">
              <button
                type="button"
                class="rounded-lg py-1.5 text-[11px] font-semibold transition"
                :class="
                  activeAccountRule.scopeMode === 'all_groups'
                    ? 'bg-sky-500 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="updateActiveAccountRule({ scopeMode: 'all_groups' })"
              >
                Tất cả nhóm
              </button>
              <button
                type="button"
                class="rounded-lg py-1.5 text-[11px] font-semibold transition"
                :class="
                  activeAccountRule.scopeMode === 'selected_groups'
                    ? 'bg-sky-500 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="updateActiveAccountRule({ scopeMode: 'selected_groups' })"
              >
                Nhóm chỉ định ({{ activeAccountRule.selectedChatIds.length }})
              </button>
            </div>

            <!-- Searchable Multi-Select Group Checklist -->
            <div
              v-if="activeAccountRule.scopeMode === 'selected_groups'"
              class="flex min-h-0 flex-1 flex-col space-y-2 rounded-xl border border-slate-800 bg-slate-900/70 p-2"
            >
              <div class="flex items-center gap-1.5">
                <div class="relative min-w-0 flex-1">
                  <Search class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    v-model="groupSearch"
                    type="text"
                    placeholder="Tìm nhóm để chọn..."
                    class="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pr-2 pl-7 text-[11px] text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                  />
                </div>
                <button
                  type="button"
                  :disabled="syncingGroups"
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300 transition hover:bg-slate-800 hover:text-sky-300 disabled:opacity-50"
                  title="Đồng bộ lại danh sách nhóm của nick này"
                  @click="handleSyncAccountGroups"
                >
                  <RefreshCw class="h-3.5 w-3.5" :class="syncingGroups ? 'animate-spin text-sky-400' : ''" />
                </button>
              </div>

              <!-- Folder + Quick Select Actions -->
              <div class="flex flex-wrap items-center justify-between gap-1 text-[10.5px]">
                <div class="flex items-center gap-1">
                  <button
                    v-for="tab in [
                      { id: 'all', label: 'Tất cả' },
                      { id: 'main', label: 'Ngoài' },
                      { id: 'archived', label: 'Archive' },
                      { id: 'selected', label: `Đã chọn (${activeAccountRule.selectedChatIds.length})` },
                    ]"
                    :key="tab.id"
                    type="button"
                    class="rounded-md px-1.5 py-0.5 font-medium transition"
                    :class="
                      groupFolderFilter === tab.id
                        ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                        : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    "
                    @click="groupFolderFilter = tab.id as 'all' | 'main' | 'archived' | 'selected'"
                  >
                    {{ tab.label }}
                  </button>
                </div>

                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    class="font-medium text-sky-400 hover:underline"
                    @click="selectAllFilteredGroups"
                  >
                    Chọn hết
                  </button>
                  <button
                    v-if="activeAccountRule.selectedChatIds.length > 0"
                    type="button"
                    class="font-medium text-rose-400 hover:underline"
                    @click="clearAccountSelectedGroups"
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>

              <!-- Scrollable Group Rows (fills remaining pane height on PC!) -->
              <div class="min-h-44 flex-1 space-y-1 overflow-y-auto pr-0.5">
                <div
                  v-if="filteredAccountGroups.length === 0"
                  class="py-6 text-center text-[11px] text-slate-500"
                >
                  {{
                    accountGroupDialogs.length === 0
                      ? 'Chưa có danh sách nhóm. Bấm nút đồng bộ ở góc phải để tải.'
                      : 'Không có nhóm nào khớp bộ lọc.'
                  }}
                </div>

                <button
                  v-for="dlg in filteredAccountGroups"
                  :key="dlg.id"
                  type="button"
                  class="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition"
                  :class="
                    selectedChatIdSet.has(dlg.id)
                      ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-500/35'
                      : 'hover:bg-slate-800/70'
                  "
                  @click="toggleGroupSelection(dlg.id)"
                >
                  <TelegramAvatar
                    :account-id="activeConfigAccount.id"
                    :entity-id="dlg.id"
                    :has-photo="dlg.hasPhoto !== false"
                    :name="dlg.title"
                    fallback-color="#334155"
                    size="xs"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1">
                      <ChatTypeIcon :type="dlg.type" :is-forum="dlg.isForum" size="xs" />
                      <span class="truncate text-[11.5px] font-semibold text-slate-100">
                        {{ dlg.title }}
                      </span>
                    </div>
                    <div class="flex items-center gap-1.5 text-[10px] text-slate-400">
                      <span v-if="dlg.username" class="truncate">@{{ dlg.username }}</span>
                      <span
                        v-if="dlg.archived"
                        class="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1 text-[9.5px] text-slate-400"
                      >
                        <Archive class="h-2.5 w-2.5" />
                        Archive
                      </span>
                    </div>
                  </div>
                  <span
                    class="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition"
                    :class="
                      selectedChatIdSet.has(dlg.id)
                        ? 'border-sky-400 bg-sky-500 text-white'
                        : 'border-slate-600 bg-slate-950 text-transparent'
                    "
                  >
                    <Check class="h-3 w-3 stroke-[3]" />
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </aside>

    <!-- Floating Bottom-Right Save Dock (ONLY appears when there are unsaved changes!) -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="translate-y-3 opacity-0 scale-95"
        enter-to-class="translate-y-0 opacity-100 scale-100"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="translate-y-0 opacity-100 scale-100"
        leave-to-class="translate-y-2 opacity-0 scale-95"
      >
        <div
          v-if="isDirty"
          class="fixed right-3 bottom-20 z-40 flex items-center gap-2.5 rounded-2xl border border-sky-500/40 bg-slate-900/95 px-3.5 py-2.5 shadow-2xl shadow-black/70 ring-1 ring-white/5 backdrop-blur-md lg:right-5 lg:bottom-5"
        >
          <div class="flex items-center gap-2 pr-1">
            <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-400" />
            <span class="hidden text-xs font-medium text-slate-200 sm:inline">
              Có thay đổi chưa lưu
            </span>
          </div>

          <button
            type="button"
            :disabled="savingSettings"
            class="flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white disabled:opacity-50"
            title="Hoàn tác về cấu hình đang lưu"
            @click="handleDiscardChanges"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Huỷ</span>
          </button>

          <button
            type="button"
            :disabled="savingSettings"
            class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-lg shadow-sky-500/25 transition hover:bg-sky-400 disabled:opacity-50"
            @click="handleSaveSettings"
          >
            <Loader2 v-if="savingSettings" class="h-3.5 w-3.5 animate-spin" />
            <Save v-else class="h-3.5 w-3.5" />
            <span>Lưu cấu hình</span>
          </button>
        </div>
      </Transition>
    </Teleport>

    <!-- Quick Strike (1-Click DM Customer / Reply in Group) Modal -->
    <QuickStrikeModal
      :open="strikeOpen"
      :hit="strikeHit"
      :initial-mode="strikeMode"
      @close="strikeOpen = false"
    />

    <!-- Sender Telegram Profile Modal -->
    <TelegramProfileModal
      :open="profileOpen"
      :account-id="profileAccountId"
      :target="profileTarget"
      @close="profileOpen = false"
      @navigate-target="(next) => (profileTarget = next)"
    />
  </div>
</template>
