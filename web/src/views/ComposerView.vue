<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  CalendarClock,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Eye,
  FileText,
  Hash,
  HelpCircle,
  Info,
  Layers,
  Loader2,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  PenSquare,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Search,
  Send,
  Shield,
  Shuffle,
  StopCircle,
  Timer,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ComposerAccountRail from '@/components/composer/ComposerAccountRail.vue';
import TargetDialogList from '@/components/composer/TargetDialogList.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import TelegramPreview from '@/components/composer/TelegramPreview.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { computeClientNextRunAt, useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type {
  CampaignTarget,
  MediaAttachment,
  PostingScriptAccountData,
  PostingScriptDoc,
  PostScriptItem,
  PostTemplateDoc,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import {
  addDaysToYmd,
  buildSchedulePreviewLabel,
  cloneComposerDraft,
  cloneScriptPost,
  copyScheduleSettings,
  createDefaultComposerDraft,
  createEmptyScriptPost,
  describePostingScriptSchedule,
  diffDaysInclusive,
  draftHasContent,
  draftToPostingScriptData,
  formatYmdVN,
  generateNativeBatchSlotsForDraft,
  getDraftBatchIntervalDailyTimes,
  getDraftBatchRepeatStepMinutes,
  getDraftRecurringEffectiveTimeSlots,
  getDraftRecurringIntervalMinutes,
  getDraftRecurringSlotGeneratedTimes,
  getValidDraftPosts,
  parseLocalYmd,
  pickScriptPostForIndex,
  postItemHasContent,
  postingScriptDataToDraft,
  todayLocalDateInput,
  type ComposerDraftConfig,
  type NativeBatchSlot,
} from '@/utils/composerDraft';
import { extractPlainText, getTelegramCharLimit } from '@/utils/telegramFormat';
import { toLocalDateTimeInput } from '@/utils/time';

const route = useRoute();
const accountsStore = useAccountsStore();
const confirmModal = useConfirmStore();
const layoutStore = useLayoutStore();
const mobileAcc = useMobileAccountStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

// Active left-rail / mobile-bottom-sheet account selection ("__selected__" or accountId)
const selectedAccountId = computed({
  get: () => mobileAcc.composerAccountId,
  set: (val: string) => {
    mobileAcc.composerAccountId = val;
  },
});

// Multi-account selected targets
const targets = ref<CampaignTarget[]>([]);

// Shared vs Per-Account Drafts (each nick can have its own multi-post script & schedule!)
const contentScope = ref<'shared' | 'per_account'>('shared');
const perAccountFallback = ref<'shared' | 'skip'>('shared');
const sharedDraft = reactive<ComposerDraftConfig>(createDefaultComposerDraft());
const accountDrafts = reactive<Record<string, ComposerDraftConfig>>({});

function ensureAccountDraft(accId: string): ComposerDraftConfig {
  if (!accountDrafts[accId]) {
    accountDrafts[accId] = createDefaultComposerDraft();
  }
  return accountDrafts[accId];
}

const targetedAccountIds = computed<string[]>(() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of targets.value) {
    if (!seen.has(t.accountId)) {
      seen.add(t.accountId);
      out.push(t.accountId);
    }
  }
  return out;
});

const editingAccountId = computed<string>(() => {
  if (selectedAccountId.value && selectedAccountId.value !== '__selected__') {
    return selectedAccountId.value;
  }
  return (
    targetedAccountIds.value[0] ||
    accountsStore.onlineAccounts[0]?.id ||
    accountsStore.orderedAccounts[0]?.id ||
    ''
  );
});

const isEditingPerAccount = computed(
  () => contentScope.value === 'per_account' && Boolean(editingAccountId.value)
);

const editingAccount = computed(() =>
  editingAccountId.value ? accountsStore.getAccountById(editingAccountId.value) || null : null
);

const activeDraft = computed<ComposerDraftConfig>(() =>
  isEditingPerAccount.value ? ensureAccountDraft(editingAccountId.value) : sharedDraft
);

const activePost = computed<PostScriptItem>(() => {
  const d = activeDraft.value;
  if (!d.posts || d.posts.length === 0) {
    d.posts = [createEmptyScriptPost()];
    d.activePostIndex = 0;
  }
  const idx = Math.max(0, Math.min(d.posts.length - 1, d.activePostIndex));
  if (idx !== d.activePostIndex) d.activePostIndex = idx;
  return d.posts[idx];
});

const activeValidPosts = computed<PostScriptItem[]>(() => getValidDraftPosts(activeDraft.value));

const editorRenderKey = computed(
  () =>
    `${contentScope.value}__${isEditingPerAccount.value ? editingAccountId.value : 'shared'}__${activePost.value.id}`
);

const configuredAccountIds = computed<string[]>(() =>
  Object.entries(accountDrafts)
    .filter(([, d]) => draftHasContent(d))
    .map(([id]) => id)
);

const scriptBadgeByAccount = computed<
  Record<string, { postsCount: number; scriptsCount: number }>
>(() => {
  const map: Record<string, { postsCount: number; scriptsCount: number }> = {};
  for (const s of schedulesStore.postingScripts) {
    if (s.accountId) {
      if (!map[s.accountId]) map[s.accountId] = { postsCount: 0, scriptsCount: 0 };
      map[s.accountId].scriptsCount += 1;
    }
  }
  if (contentScope.value === 'per_account') {
    for (const [accId, d] of Object.entries(accountDrafts)) {
      const validCount = getValidDraftPosts(d).length;
      if (validCount > 0) {
        if (!map[accId]) map[accId] = { postsCount: 0, scriptsCount: 0 };
        map[accId].postsCount = validCount;
      }
    }
  }
  return map;
});

function accountHasCustomContent(accId: string): boolean {
  return Boolean(accId && draftHasContent(accountDrafts[accId]));
}

// Active Post v-model proxies (seamless reactivity with TelegramEditor & TelegramPreview)
const html = computed<string>({
  get: () => activePost.value.html,
  set: (v) => {
    activePost.value.html = v;
  },
});
const attachments = computed<MediaAttachment[]>({
  get: () => activePost.value.attachments,
  set: (v) => {
    activePost.value.attachments = v;
  },
});
const linkPreview = computed<boolean>({
  get: () => activePost.value.linkPreview,
  set: (v) => {
    activePost.value.linkPreview = v;
  },
});
const silent = computed<boolean>({
  get: () => activePost.value.silent,
  set: (v) => {
    activePost.value.silent = v;
  },
});
const invertMedia = computed<boolean>({
  get: () => activePost.value.invertMedia,
  set: (v) => {
    activePost.value.invertMedia = v;
  },
});

// Active Draft v-model proxies (mode, schedule, intervals, dates, playbook)
const dispatchMode = computed({
  get: () => activeDraft.value.dispatchMode,
  set: (v) => {
    activeDraft.value.dispatchMode = v;
  },
});
const nativeSubMode = computed({
  get: () => activeDraft.value.nativeSubMode,
  set: (v) => {
    activeDraft.value.nativeSubMode = v;
  },
});
const nativeDateTime = computed({
  get: () => activeDraft.value.nativeDateTime,
  set: (v) => {
    activeDraft.value.nativeDateTime = v;
  },
});
const nativeRepeatSec = computed({
  get: () => activeDraft.value.nativeRepeatSec,
  set: (v) => {
    activeDraft.value.nativeRepeatSec = v;
  },
});
const batchTimeMode = computed({
  get: () => activeDraft.value.batchTimeMode,
  set: (v) => {
    activeDraft.value.batchTimeMode = v;
  },
});
const batchTimes = computed({
  get: () => activeDraft.value.batchTimes,
  set: (v) => {
    activeDraft.value.batchTimes = v;
  },
});
const batchIntervalStartTime = computed({
  get: () => activeDraft.value.batchIntervalStartTime,
  set: (v) => {
    activeDraft.value.batchIntervalStartTime = v;
  },
});
const batchIntervalEndTime = computed({
  get: () => activeDraft.value.batchIntervalEndTime,
  set: (v) => {
    activeDraft.value.batchIntervalEndTime = v;
  },
});
const batchRepeatValue = computed({
  get: () => activeDraft.value.batchRepeatValue,
  set: (v) => {
    activeDraft.value.batchRepeatValue = v;
  },
});
const batchRepeatUnit = computed({
  get: () => activeDraft.value.batchRepeatUnit,
  set: (v) => {
    activeDraft.value.batchRepeatUnit = v;
  },
});
const batchIntervalContinuous = computed({
  get: () => activeDraft.value.batchIntervalContinuous,
  set: (v) => {
    activeDraft.value.batchIntervalContinuous = v;
  },
});
const batchStartDate = computed({
  get: () => activeDraft.value.batchStartDate,
  set: (v) => {
    activeDraft.value.batchStartDate = v;
  },
});
const batchEndDate = computed({
  get: () => activeDraft.value.batchEndDate,
  set: (v) => {
    activeDraft.value.batchEndDate = v;
  },
});
const batchDaysCount = computed({
  get: () => activeDraft.value.batchDaysCount,
  set: (v) => {
    activeDraft.value.batchDaysCount = v;
  },
});
const batchJitterMin = computed({
  get: () => activeDraft.value.batchJitterMin,
  set: (v) => {
    activeDraft.value.batchJitterMin = v;
  },
});
const excludedSlotKeys = computed({
  get: () => activeDraft.value.excludedSlotKeys,
  set: (v) => {
    activeDraft.value.excludedSlotKeys = v;
  },
});
const campaignName = computed({
  get: () => activeDraft.value.campaignName,
  set: (v) => {
    activeDraft.value.campaignName = v;
  },
});
const recurringType = computed({
  get: () => activeDraft.value.recurringType,
  set: (v) => {
    activeDraft.value.recurringType = v;
  },
});
const recurringSlotMode = computed({
  get: () => activeDraft.value.recurringSlotMode,
  set: (v) => {
    activeDraft.value.recurringSlotMode = v;
  },
});
const timeOfDay = computed({
  get: () => activeDraft.value.timeOfDay,
  set: (v) => {
    activeDraft.value.timeOfDay = v;
  },
});
const recurringMultiTimes = computed({
  get: () => activeDraft.value.recurringMultiTimes,
  set: (v) => {
    activeDraft.value.recurringMultiTimes = v;
  },
});
const recurringSlotStartTime = computed({
  get: () => activeDraft.value.recurringSlotStartTime,
  set: (v) => {
    activeDraft.value.recurringSlotStartTime = v;
  },
});
const recurringSlotEndTime = computed({
  get: () => activeDraft.value.recurringSlotEndTime,
  set: (v) => {
    activeDraft.value.recurringSlotEndTime = v;
  },
});
const recurringSlotRepeatValue = computed({
  get: () => activeDraft.value.recurringSlotRepeatValue,
  set: (v) => {
    activeDraft.value.recurringSlotRepeatValue = v;
  },
});
const recurringSlotRepeatUnit = computed({
  get: () => activeDraft.value.recurringSlotRepeatUnit,
  set: (v) => {
    activeDraft.value.recurringSlotRepeatUnit = v;
  },
});
const daysOfWeek = computed({
  get: () => activeDraft.value.daysOfWeek,
  set: (v) => {
    activeDraft.value.daysOfWeek = v;
  },
});
const recurringIntervalValue = computed({
  get: () => activeDraft.value.recurringIntervalValue,
  set: (v) => {
    activeDraft.value.recurringIntervalValue = v;
  },
});
const recurringIntervalUnit = computed({
  get: () => activeDraft.value.recurringIntervalUnit,
  set: (v) => {
    activeDraft.value.recurringIntervalUnit = v;
  },
});
const recurringIntervalStartTime = computed({
  get: () => activeDraft.value.recurringIntervalStartTime,
  set: (v) => {
    activeDraft.value.recurringIntervalStartTime = v;
  },
});
const recurringStartDate = computed({
  get: () => activeDraft.value.recurringStartDate,
  set: (v) => {
    activeDraft.value.recurringStartDate = v;
  },
});
const recurringEndDate = computed({
  get: () => activeDraft.value.recurringEndDate,
  set: (v) => {
    activeDraft.value.recurringEndDate = v;
  },
});
const onceMultiDateTime = computed({
  get: () => activeDraft.value.onceMultiDateTime,
  set: (v) => {
    activeDraft.value.onceMultiDateTime = v;
  },
});
const delayMinSec = computed({
  get: () => activeDraft.value.delayMinSec,
  set: (v) => {
    activeDraft.value.delayMinSec = v;
  },
});
const delayMaxSec = computed({
  get: () => activeDraft.value.delayMaxSec,
  set: (v) => {
    activeDraft.value.delayMaxSec = v;
  },
});
const nowDelayMinSec = computed({
  get: () => activeDraft.value.nowDelayMinSec,
  set: (v) => {
    activeDraft.value.nowDelayMinSec = v;
  },
});
const nowDelayMaxSec = computed({
  get: () => activeDraft.value.nowDelayMaxSec,
  set: (v) => {
    activeDraft.value.nowDelayMaxSec = v;
  },
});
const showModeCompare = ref(false);
const customBatchTime = ref('09:00');
const customRecurringTime = ref('09:00');

// Saved Posting Scripts (Kịch bản đăng bài: nhóm đích + lịch hẹn + bài viết theo từng nick)
const activePostingScriptId = ref<string | null>(null);
const postingScriptFilter = ref<'account' | 'all'>('account');
const showSavePostingScript = ref(false);
const newPostingScriptName = ref('');
const newPostingScriptAccountScope = ref<'current' | 'all'>('current');
const savingPostingScript = ref(false);

const activePostingScript = computed<PostingScriptDoc | null>(() => {
  if (!activePostingScriptId.value) return null;
  return (
    schedulesStore.postingScripts.find((s) => s.id === activePostingScriptId.value) || null
  );
});

const currentNickPostingScriptsCount = computed(() => {
  const accId = editingAccountId.value;
  if (!accId) return 0;
  return schedulesStore.postingScripts.filter(
    (s) => s.accountId === accId || s.targets.some((t) => t.accountId === accId)
  ).length;
});

const visiblePostingScripts = computed<PostingScriptDoc[]>(() => {
  const all = schedulesStore.postingScripts;
  if (postingScriptFilter.value === 'all' || !editingAccountId.value) return all;
  const accId = editingAccountId.value;
  return all.filter(
    (s) =>
      s.accountId === accId ||
      (!s.accountId && s.targets.some((t) => t.accountId === accId))
  );
});

function buildCurrentPostingScriptPayload(
  name: string,
  accountId: string | null
): Omit<PostingScriptDoc, 'id' | 'kind' | 'updatedAt'> {
  const scopedTargets =
    accountId && contentScope.value === 'shared'
      ? targets.value.filter((t) => t.accountId === accountId)
      : [...targets.value];
  const effectiveTargets = scopedTargets.length > 0 ? scopedTargets : [...targets.value];

  const perAccData: Record<string, PostingScriptAccountData> = {};
  if (contentScope.value === 'per_account') {
    for (const [aid, d] of Object.entries(accountDrafts)) {
      if (draftHasContent(d) || effectiveTargets.some((t) => t.accountId === aid)) {
        perAccData[aid] = draftToPostingScriptData(d);
      }
    }
  }

  return {
    name: name.trim(),
    accountId,
    contentScope: contentScope.value,
    perAccountFallback: perAccountFallback.value,
    targets: effectiveTargets,
    sharedData: draftToPostingScriptData(
      accountId && contentScope.value === 'per_account' && accountDrafts[accountId]
        ? accountDrafts[accountId]
        : sharedDraft
    ),
    ...(Object.keys(perAccData).length > 0 ? { perAccountData: perAccData } : {}),
  };
}

function openSavePostingScriptDrawer() {
  showSavePostingScript.value = !showSavePostingScript.value;
  if (showSavePostingScript.value) {
    newPostingScriptAccountScope.value =
      uniqueAccountCount.value <= 1 && editingAccountId.value ? 'current' : 'all';
    if (!newPostingScriptName.value.trim()) {
      const nickPrefix =
        newPostingScriptAccountScope.value === 'current' && editingAccount.value
          ? `${editingAccount.value.nick} - `
          : '';
      const groupHint =
        targets.value.length > 0 ? `${targets.value.length} nhóm` : 'Kịch bản đăng bài';
      newPostingScriptName.value = `${nickPrefix}${groupHint}`;
    }
  }
}

async function saveNewPostingScript() {
  const name = newPostingScriptName.value.trim();
  if (!name) {
    toast.error('Hãy nhập tên cho kịch bản đăng bài.');
    return;
  }
  if (targets.value.length === 0 && !draftHasContent(activeDraft.value)) {
    toast.error('Hãy chọn nhóm đích hoặc soạn bài trước khi lưu kịch bản.');
    return;
  }
  savingPostingScript.value = true;
  try {
    const accId =
      newPostingScriptAccountScope.value === 'current' && editingAccountId.value
        ? editingAccountId.value
        : null;
    const payload = buildCurrentPostingScriptPayload(name, accId);
    const id = await schedulesStore.savePostingScript(payload);
    activePostingScriptId.value = id;
    newPostingScriptName.value = '';
    showSavePostingScript.value = false;
    toast.success(
      `Đã lưu kịch bản "${name}" (${payload.targets.length} nhóm đích + lịch đăng)!`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingPostingScript.value = false;
  }
}

async function updateActivePostingScript() {
  const cur = activePostingScript.value;
  if (!cur) return;
  savingPostingScript.value = true;
  try {
    const payload = buildCurrentPostingScriptPayload(cur.name, cur.accountId ?? null);
    await schedulesStore.savePostingScript(payload, cur.id);
    toast.success(`Đã cập nhật kịch bản "${cur.name}" (${payload.targets.length} nhóm)!`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingPostingScript.value = false;
  }
}

function applyPostingScript(script: PostingScriptDoc, scheduleAndTargetsOnly = false) {
  // 1. Restore target groups / channels / topics
  const restoredTargets = (script.targets || []).map((t) => ({ ...t }));
  if (restoredTargets.length > 0) {
    targets.value = restoredTargets;
  }

  // 2. Restore schedule (and posts unless scheduleAndTargetsOnly)
  if (script.contentScope === 'per_account' && script.perAccountData) {
    contentScope.value = 'per_account';
    perAccountFallback.value = script.perAccountFallback || 'shared';
    const keepSharedPosts = scheduleAndTargetsOnly ? sharedDraft.posts : undefined;
    Object.assign(sharedDraft, postingScriptDataToDraft(script.sharedData, keepSharedPosts));
    for (const [accId, data] of Object.entries(script.perAccountData)) {
      const keepOwn =
        scheduleAndTargetsOnly && accountDrafts[accId] ? accountDrafts[accId].posts : undefined;
      accountDrafts[accId] = postingScriptDataToDraft(data, keepOwn);
    }
  } else {
    contentScope.value = 'shared';
    const keepPosts = scheduleAndTargetsOnly ? sharedDraft.posts : undefined;
    Object.assign(sharedDraft, postingScriptDataToDraft(script.sharedData, keepPosts));
  }

  // Focus the script's account so dialogs list matches immediately
  const focusAcc = script.accountId || restoredTargets[0]?.accountId;
  if (focusAcc) {
    selectedAccountId.value = focusAcc;
    accountsStore.watchDialogs(focusAcc);
  }

  activePostingScriptId.value = script.id;
  toast.success(
    scheduleAndTargetsOnly
      ? `Đã áp nhóm đích (${restoredTargets.length}) & lịch từ kịch bản "${script.name}" (giữ nguyên bài đang soạn).`
      : `Đã nạp kịch bản "${script.name}" (${restoredTargets.length} nhóm đích + lịch + nội dung)!`
  );
}

async function removePostingScript(script: PostingScriptDoc) {
  const ok = await confirmModal.ask({
    title: 'Xoá kịch bản đăng bài',
    message: `Xoá kịch bản "${script.name}"? Các lịch hẹn đã đẩy trước đó vẫn giữ nguyên.`,
    confirmText: 'Xoá kịch bản',
    variant: 'danger',
  });
  if (!ok) return;
  await schedulesStore.deletePostingScript(script.id);
  if (activePostingScriptId.value === script.id) {
    activePostingScriptId.value = null;
  }
  toast.info(`Đã xoá kịch bản "${script.name}".`);
}

const batchPresetTimes = [
  '07:30',
  '08:30',
  '10:00',
  '11:30',
  '12:00',
  '14:00',
  '16:00',
  '18:00',
  '20:00',
  '21:30',
] as const;
const intervalStepPresets = [
  { label: '15 phút', value: 15, unit: 'minutes' as const },
  { label: '30 phút', value: 30, unit: 'minutes' as const },
  { label: '45 phút', value: 45, unit: 'minutes' as const },
  { label: '1 giờ', value: 1, unit: 'hours' as const },
  { label: '2 giờ', value: 2, unit: 'hours' as const },
  { label: '3 giờ', value: 3, unit: 'hours' as const },
  { label: '4 giờ', value: 4, unit: 'hours' as const },
  { label: '6 giờ', value: 6, unit: 'hours' as const },
] as const;
const batchDayPresets = [
  { days: 1, label: 'Hôm nay (1 ngày)' },
  { days: 3, label: '3 ngày' },
  { days: 5, label: '5 ngày' },
  { days: 7, label: '7 ngày' },
  { days: 14, label: '14 ngày' },
  { days: 30, label: '30 ngày' },
] as const;

const batchProgress = ref<{ done: number; total: number; ok: number; failed: number } | null>(null);
const batchCancelRequested = ref(false);

const batchRepeatStepMinutes = computed(() => getDraftBatchRepeatStepMinutes(activeDraft.value));

const batchRepeatIntervalLabel = computed(() => {
  const mins = batchRepeatStepMinutes.value;
  return mins >= 60 && mins % 60 === 0 ? `${mins / 60} giờ` : `${mins} phút`;
});

const batchIntervalDailyTimes = computed<string[]>(() =>
  getDraftBatchIntervalDailyTimes(activeDraft.value)
);

const recurringSlotGeneratedTimes = computed<string[]>(() =>
  getDraftRecurringSlotGeneratedTimes(activeDraft.value)
);

const recurringEffectiveTimeSlots = computed<string[]>(() =>
  getDraftRecurringEffectiveTimeSlots(activeDraft.value)
);

// Immediate send anti-spam pacing state
const nowDelayPresets = [
  { label: 'Gửi liền (0s)', min: 0, max: 0 },
  { label: 'Nhanh (3–6s)', min: 3, max: 6 },
  { label: 'An toàn (8–15s)', min: 8, max: 15 },
  { label: 'Chậm sạch (20–40s)', min: 20, max: 40 },
  { label: 'Cực chậm (45–90s)', min: 45, max: 90 },
] as const;
const nowSendProgress = ref<{
  done: number;
  total: number;
  ok: number;
  failed: number;
  currentTitle: string;
  waitingSec: number;
} | null>(null);
const nowCancelRequested = ref(false);

const activeTargetCountForEstimate = computed(() => {
  if (isEditingPerAccount.value) {
    return targets.value.filter((t) => t.accountId === editingAccountId.value).length;
  }
  return targets.value.length;
});

const nowEstimatedDurationLabel = computed(() => {
  const n = activeTargetCountForEstimate.value;
  if (n <= 1) return '';
  const minS = Math.max(0, Number(nowDelayMinSec.value) || 0);
  const maxS = Math.max(minS, Number(nowDelayMaxSec.value) || minS);
  if (maxS === 0) return 'Gửi liên tiếp không chờ (chỉ nên dùng dưới 3 nhóm)';
  const totalMinSec = (n - 1) * minS;
  const totalMaxSec = (n - 1) * maxS;
  const fmt = (sec: number) =>
    sec >= 60 ? `${(sec / 60).toFixed(1)} phút` : `${sec} giây`;
  return minS === maxS
    ? `Ước tính gửi ${n} đích trong khoảng ${fmt(totalMinSec)}`
    : `Ước tính gửi ${n} đích trong khoảng ${fmt(totalMinSec)} – ${fmt(totalMaxSec)}`;
});

// Templates & Inspector UI state
const templateTitle = ref('');
const templateCategory = ref('Menu / Giới thiệu');
const templateSaveForAccount = ref(false);
const templateFilterScope = ref<'all' | 'account'>('all');
const templateSearch = ref('');
const showSaveTemplate = ref(false);
const inspectorOpen = computed({
  get: () => layoutStore.composerInspectorOpen,
  set: (val: boolean) => {
    layoutStore.composerInspectorOpen = val;
  },
});
const mobileInspectorOpen = ref(false);
const inspectorTab = ref<'preview' | 'templates'>('preview');
const mobileTab = ref<'targets' | 'compose' | 'preview'>(
  typeof route.query.chatId === 'string' && route.query.chatId ? 'compose' : 'targets'
);
const submitting = ref(false);

const selectedCountByAccount = computed(() => {
  const map: Record<string, number> = {};
  for (const t of targets.value) {
    map[t.accountId] = (map[t.accountId] || 0) + 1;
  }
  return map;
});

watch(
  [() => targets.value.length, selectedCountByAccount],
  ([total, byAcc]) => {
    mobileAcc.composerTargetCountTotal = total;
    mobileAcc.composerTargetCountByAccount = byAcc;
  },
  { immediate: true }
);

watch(
  () => mobileAcc.sheetPickTick,
  () => {
    if (!route.path.startsWith('/composer')) return;
    if (selectedAccountId.value && selectedAccountId.value !== '__selected__') {
      accountsStore.watchDialogs(selectedAccountId.value);
    }
    mobileTab.value = 'targets';
  }
);

const quickNativePresets = [
  { id: '15m', label: '+15 phút' },
  { id: '30m', label: '+30 phút' },
  { id: '1h', label: '+1 giờ' },
  { id: '12:00', label: '12:00' },
  { id: '18:00', label: '18:00' },
  { id: '20:00', label: '20:00' },
  { id: 'tomorrow_08', label: '08:00 mai' },
] as const;

type QuickNativePreset = (typeof quickNativePresets)[number]['id'];

const weekDays = [
  { val: 1, label: 'T2' },
  { val: 2, label: 'T3' },
  { val: 3, label: 'T4' },
  { val: 4, label: 'T5' },
  { val: 5, label: 'T6' },
  { val: 6, label: 'T7' },
  { val: 0, label: 'CN' },
];

function applyComposerRoutePreset() {
  const qAcc = typeof route.query.accountId === 'string' ? route.query.accountId.trim() : '';
  const qChat = typeof route.query.chatId === 'string' ? route.query.chatId.trim() : '';
  const qTitle = typeof route.query.chatTitle === 'string' ? route.query.chatTitle.trim() : '';
  const qMode = typeof route.query.mode === 'string' ? route.query.mode.trim() : '';

  if (qMode === 'native_schedule' || qMode === 'recurring_campaign' || qMode === 'now') {
    dispatchMode.value = qMode;
  }

  if (qAcc) {
    selectedAccountId.value = qAcc;
    accountsStore.watchDialogs(qAcc);

    if (qChat) {
      mobileTab.value = 'compose';
      const dialogs = accountsStore.dialogsByAccount[qAcc] || [];
      const dlg = dialogs.find((d) => d.id === qChat);
      const firstTopic = dlg?.isForum && dlg.topics.length > 0 ? dlg.topics[0] : null;
      const presetTarget: CampaignTarget = {
        accountId: qAcc,
        chatId: qChat,
        chatTitle: dlg?.title || qTitle || qChat,
        topMsgId: firstTopic?.id ?? null,
        topicTitle: firstTopic?.title ?? null,
      };
      const alreadyHas = targets.value.some(
        (t) => t.accountId === qAcc && t.chatId === qChat
      );
      if (!alreadyHas) {
        targets.value = [presetTarget];
      }
    }
  }
}

watch(
  () => [route.query.accountId, route.query.chatId, route.query.chatTitle, route.query.mode],
  () => {
    applyComposerRoutePreset();
  },
  { immediate: true }
);

// Update deep-linked target title / forum topic once dialogs finish loading from Firestore
watch(
  () =>
    selectedAccountId.value && selectedAccountId.value !== '__selected__'
      ? accountsStore.dialogsByAccount[selectedAccountId.value]
      : undefined,
  (dialogs) => {
    const qAcc = typeof route.query.accountId === 'string' ? route.query.accountId.trim() : '';
    const qChat = typeof route.query.chatId === 'string' ? route.query.chatId.trim() : '';
    if (!qAcc || !qChat || !dialogs || dialogs.length === 0) return;
    const dlg = dialogs.find((d) => d.id === qChat);
    if (!dlg) return;
    const idx = targets.value.findIndex((t) => t.accountId === qAcc && t.chatId === qChat);
    if (idx >= 0) {
      const curr = targets.value[idx];
      const firstTopic =
        !curr.topMsgId && dlg.isForum && dlg.topics.length > 0 ? dlg.topics[0] : null;
      targets.value[idx] = {
        ...curr,
        chatTitle: dlg.title,
        ...(firstTopic ? { topMsgId: firstTopic.id, topicTitle: firstTopic.title } : {}),
      };
    }
  }
);

watch(
  () => accountsStore.orderedAccounts,
  (list) => {
    if (!selectedAccountId.value && list.length > 0) {
      const first = list.find((a) => a.status === 'online') || list[0];
      selectedAccountId.value = first.id;
      accountsStore.watchDialogs(first.id);
    }
  },
  { immediate: true }
);

function handleSelectAccount(accountId: string) {
  selectedAccountId.value = accountId;
  if (accountId && accountId !== '__selected__') {
    accountsStore.watchDialogs(accountId);
  }
}

function targetKey(t: CampaignTarget): string {
  return `${t.accountId}__${t.chatId}__${t.topMsgId ?? ''}`;
}

function toggleTarget(target: CampaignTarget) {
  const key = targetKey(target);
  const idx = targets.value.findIndex((t) => targetKey(t) === key);
  if (idx >= 0) {
    targets.value.splice(idx, 1);
  } else {
    targets.value.push(target);
  }
}

function addTargets(list: CampaignTarget[]) {
  const existing = new Set(targets.value.map(targetKey));
  for (const t of list) {
    const k = targetKey(t);
    if (!existing.has(k)) {
      targets.value.push(t);
      existing.add(k);
    }
  }
}

function removeTarget(target: CampaignTarget) {
  const key = targetKey(target);
  targets.value = targets.value.filter((t) => targetKey(t) !== key);
}

function clearAccountTargets(accountId: string) {
  targets.value = targets.value.filter((t) => t.accountId !== accountId);
}

function clearAllTargets() {
  targets.value = [];
}

const uniqueAccountCount = computed(() => targetedAccountIds.value.length);

const primaryTarget = computed(() => {
  if (isEditingPerAccount.value) {
    return (
      targets.value.find((t) => t.accountId === editingAccountId.value) ||
      targets.value[0] ||
      null
    );
  }
  return targets.value[0] || null;
});

const previewSender = computed(() => {
  const accId = isEditingPerAccount.value
    ? editingAccountId.value
    : primaryTarget.value?.accountId ||
      (selectedAccountId.value !== '__selected__' ? selectedAccountId.value : '');
  return (
    accountsStore.getAccountById(accId) ||
    accountsStore.onlineAccounts[0] ||
    accountsStore.orderedAccounts[0] ||
    null
  );
});

const plainLength = computed(() => extractPlainText(html.value).length);
const charLimit = computed(() =>
  getTelegramCharLimit(attachments.value.length > 0, Boolean(previewSender.value?.isPremium))
);
const isOverLimit = computed(() => plainLength.value > charLimit.value);

// Multi-Post Script Actions
function addPostToScript() {
  const d = activeDraft.value;
  d.posts.push(createEmptyScriptPost());
  d.activePostIndex = d.posts.length - 1;
}

function duplicateActiveScriptPost() {
  const d = activeDraft.value;
  const copy = cloneScriptPost(activePost.value, true);
  if (copy.label) copy.label = `${copy.label} (bản sao)`;
  d.posts.splice(d.activePostIndex + 1, 0, copy);
  d.activePostIndex += 1;
  toast.info(`Đã nhân bản thành Bài ${d.activePostIndex + 1}.`);
}

function moveActiveScriptPost(delta: -1 | 1) {
  const d = activeDraft.value;
  const idx = d.activePostIndex;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= d.posts.length) return;
  const [item] = d.posts.splice(idx, 1);
  d.posts.splice(nextIdx, 0, item);
  d.activePostIndex = nextIdx;
}

function removeScriptPost(idx: number) {
  const d = activeDraft.value;
  if (d.posts.length <= 1) return;
  d.posts.splice(idx, 1);
  d.activePostIndex = Math.max(0, Math.min(d.posts.length - 1, d.activePostIndex));
}

// Per-Account Draft Helpers
function copySharedToEditingAccount() {
  if (!editingAccountId.value) return;
  accountDrafts[editingAccountId.value] = cloneComposerDraft(sharedDraft);
  toast.info(
    `Đã chép nội dung & lịch từ bản Chung sang nick ${editingAccount.value?.nick || editingAccountId.value}.`
  );
}

function applyScheduleToAllTargetedAccounts() {
  const src = activeDraft.value;
  const ids = targetedAccountIds.value.filter((id) => id !== editingAccountId.value);
  if (ids.length === 0) {
    toast.info('Hãy chọn nhóm đích của các nick khác trước để áp lịch.');
    return;
  }
  for (const id of ids) {
    const dst = ensureAccountDraft(id);
    copyScheduleSettings(src, dst);
  }
  toast.success(`Đã áp chế độ & lịch hẹn cho ${ids.length} nick khác!`);
}

function clearEditingAccountDraft() {
  if (!editingAccountId.value) return;
  accountDrafts[editingAccountId.value] = createDefaultComposerDraft();
  toast.info(`Đã xoá bản soạn riêng của nick ${editingAccount.value?.nick || editingAccountId.value}.`);
}

// Native Batch Slots Preview
const generatedBatchSlotsResult = computed(() =>
  generateNativeBatchSlotsForDraft(activeDraft.value)
);

const generatedBatchSlots = computed<NativeBatchSlot[]>(
  () => generatedBatchSlotsResult.value.slots
);

const batchSlotsTruncated = computed(() => generatedBatchSlotsResult.value.truncated);

const totalBatchNativeJobs = computed(
  () => generatedBatchSlots.value.length * activeTargetCountForEstimate.value
);

function onBatchStartDateChange(newStart: string) {
  if (!newStart || !parseLocalYmd(newStart)) return;
  batchStartDate.value = newStart;
  if (batchEndDate.value && batchEndDate.value >= newStart) {
    const diff = diffDaysInclusive(newStart, batchEndDate.value);
    if (diff > 100) {
      batchDaysCount.value = 100;
      batchEndDate.value = addDaysToYmd(newStart, 99);
    } else {
      batchDaysCount.value = Math.max(1, diff);
    }
  } else {
    const keepDays = Math.min(100, Math.max(1, Number(batchDaysCount.value || 1)));
    batchDaysCount.value = keepDays;
    batchEndDate.value = addDaysToYmd(newStart, keepDays - 1);
  }
}

function onBatchEndDateChange(newEnd: string) {
  if (!newEnd || !parseLocalYmd(newEnd)) return;
  if (batchStartDate.value && newEnd < batchStartDate.value) {
    batchEndDate.value = batchStartDate.value;
    batchDaysCount.value = 1;
    return;
  }
  const diff = diffDaysInclusive(batchStartDate.value, newEnd);
  if (diff > 100) {
    batchDaysCount.value = 100;
    batchEndDate.value = addDaysToYmd(batchStartDate.value, 99);
    toast.info('Giới hạn tối đa 100 ngày cho mỗi đợt đẩy lịch Native Telegram.');
  } else {
    batchEndDate.value = newEnd;
    batchDaysCount.value = Math.max(1, diff);
  }
}

function applyBatchDaysCount(days: number) {
  const clamped = Math.min(100, Math.max(1, Math.floor(Number(days) || 1)));
  batchDaysCount.value = clamped;
  if (batchStartDate.value) {
    batchEndDate.value = addDaysToYmd(batchStartDate.value, clamped - 1);
  }
}

function switchToNativeIntervalBatch() {
  if (nativeDateTime.value && nativeDateTime.value.includes('T')) {
    const [datePart, timePart] = nativeDateTime.value.split('T');
    if (parseLocalYmd(datePart)) {
      onBatchStartDateChange(datePart);
    }
    if (timePart && /^\d{2}:\d{2}/.test(timePart)) {
      batchIntervalStartTime.value = timePart.slice(0, 5);
    }
  }
  nativeSubMode.value = 'batch';
  batchTimeMode.value = 'interval';
}

function copyBatchIntervalTimesToManual() {
  if (batchIntervalDailyTimes.value.length === 0) return;
  batchTimes.value = [...batchIntervalDailyTimes.value];
  batchTimeMode.value = 'manual';
  toast.info(`Đã chuyển ${batchTimes.value.length} khung giờ sang chế độ chỉnh tay.`);
}

function toggleBatchTime(t: string) {
  if (batchTimes.value.includes(t)) {
    batchTimes.value = batchTimes.value.filter((x) => x !== t);
  } else {
    batchTimes.value = [...batchTimes.value, t].sort();
  }
}

function addCustomBatchTime() {
  const clean = customBatchTime.value.trim();
  if (!/^\d{2}:\d{2}$/.test(clean)) return;
  if (!batchTimes.value.includes(clean)) {
    batchTimes.value = [...batchTimes.value, clean].sort();
  }
}

function toggleRecurringMultiTime(t: string) {
  if (recurringMultiTimes.value.includes(t)) {
    recurringMultiTimes.value = recurringMultiTimes.value.filter((x) => x !== t);
  } else {
    recurringMultiTimes.value = [...recurringMultiTimes.value, t].sort();
  }
}

function addCustomRecurringTime() {
  const clean = customRecurringTime.value.trim();
  if (!/^\d{2}:\d{2}$/.test(clean)) return;
  if (!recurringMultiTimes.value.includes(clean)) {
    recurringMultiTimes.value = [...recurringMultiTimes.value, clean].sort();
  }
}

function onRecurringStartDateChange(newStart: string) {
  recurringStartDate.value = newStart;
  if (newStart && recurringEndDate.value && recurringEndDate.value < newStart) {
    recurringEndDate.value = newStart;
  }
}

function onRecurringEndDateChange(newEnd: string) {
  if (!newEnd) {
    recurringEndDate.value = '';
    return;
  }
  if (recurringStartDate.value && newEnd < recurringStartDate.value) {
    recurringEndDate.value = recurringStartDate.value;
    return;
  }
  recurringEndDate.value = newEnd;
}

function applyRecurringEndDaysPreset(days: number | null) {
  if (days === null) {
    recurringEndDate.value = '';
    return;
  }
  const base = recurringStartDate.value || todayLocalDateInput();
  if (!recurringStartDate.value) recurringStartDate.value = base;
  recurringEndDate.value = addDaysToYmd(base, Math.max(1, days) - 1);
}

function excludeBatchSlot(key: string) {
  if (!excludedSlotKeys.value.includes(key)) {
    excludedSlotKeys.value = [...excludedSlotKeys.value, key];
  }
}

function restoreExcludedSlots() {
  excludedSlotKeys.value = [];
}

const previewScheduleLabel = computed(() => buildSchedulePreviewLabel(activeDraft.value));

const filteredTemplates = computed(() => {
  const q = templateSearch.value.trim().toLowerCase();
  const focusAcc = editingAccountId.value;
  return schedulesStore.templates.filter((tpl) => {
    if (templateFilterScope.value === 'account' && focusAcc) {
      if (tpl.accountId !== focusAcc) return false;
    }
    if (!q) return true;
    const scriptHay = (tpl.scriptPosts || []).map((p) => extractPlainText(p.html)).join(' ');
    const hay = `${tpl.title} ${tpl.category} ${extractPlainText(tpl.html)} ${scriptHay}`.toLowerCase();
    return hay.includes(q);
  });
});

function applyQuickNativeTime(preset: QuickNativePreset) {
  const now = new Date();
  let targetDate = new Date(now);
  if (preset === '15m') {
    targetDate = new Date(now.getTime() + 15 * 60_000);
  } else if (preset === '30m') {
    targetDate = new Date(now.getTime() + 30 * 60_000);
  } else if (preset === '1h') {
    targetDate = new Date(now.getTime() + 60 * 60_000);
  } else if (preset === 'tomorrow_08') {
    targetDate.setDate(targetDate.getDate() + 1);
    targetDate.setHours(8, 0, 0, 0);
  } else {
    const [hh, mm] = preset.split(':').map(Number);
    targetDate.setHours(hh, mm, 0, 0);
    if (targetDate.getTime() <= now.getTime() + 60_000) {
      targetDate.setDate(targetDate.getDate() + 1);
    }
  }
  nativeDateTime.value = toLocalDateTimeInput(targetDate);
}

function toggleDay(day: number) {
  if (daysOfWeek.value.includes(day)) {
    daysOfWeek.value = daysOfWeek.value.filter((d) => d !== day);
  } else {
    daysOfWeek.value = [...daysOfWeek.value, day];
  }
}

function openInspectorTab(tab: 'preview' | 'templates') {
  inspectorTab.value = tab;
  inspectorOpen.value = true;
  if (window.innerWidth < 1280) {
    mobileInspectorOpen.value = true;
  }
}

function toggleInspector() {
  if (window.innerWidth < 1280) {
    mobileInspectorOpen.value = !mobileInspectorOpen.value;
  } else {
    inspectorOpen.value = !inspectorOpen.value;
  }
}

async function resetDraft() {
  if (!draftHasContent(activeDraft.value)) return;
  const ok = await confirmModal.ask({
    title: 'Xoá bản nháp đang soạn',
    message: isEditingPerAccount.value
      ? `Xoá toàn bộ bài đang soạn cho nick "${editingAccount.value?.nick || editingAccountId.value}"?`
      : 'Xoá toàn bộ nội dung văn bản và ảnh/video trong kịch bản bài đang soạn?',
    confirmText: 'Xoá nháp',
    variant: 'warning',
  });
  if (!ok) return;
  activeDraft.value.posts = [createEmptyScriptPost()];
  activeDraft.value.activePostIndex = 0;
  toast.info('Đã làm mới khung soạn bài.');
}

interface ResolvedDispatchUnit {
  accountId: string | null;
  accountNick: string;
  draft: ComposerDraftConfig;
  posts: PostScriptItem[];
  targets: CampaignTarget[];
}

function resolveDispatchUnits(): { units: ResolvedDispatchUnit[]; skippedNicks: string[] } {
  const skippedNicks: string[] = [];

  if (contentScope.value === 'shared') {
    const validShared = getValidDraftPosts(sharedDraft);
    return {
      units: [
        {
          accountId: null,
          accountNick: 'Tất cả nick',
          draft: sharedDraft,
          posts: validShared,
          targets: [...targets.value],
        },
      ],
      skippedNicks,
    };
  }

  // Per-account mode: resolve each targeted account's own draft (or fallback)
  const units: ResolvedDispatchUnit[] = [];
  for (const accId of targetedAccountIds.value) {
    const accTargets = targets.value.filter((t) => t.accountId === accId);
    const accNick = accountsStore.getAccountById(accId)?.nick || accId;
    const own = accountDrafts[accId];
    if (own && draftHasContent(own)) {
      units.push({
        accountId: accId,
        accountNick: accNick,
        draft: own,
        posts: getValidDraftPosts(own),
        targets: accTargets,
      });
    } else if (perAccountFallback.value === 'shared' && draftHasContent(sharedDraft)) {
      units.push({
        accountId: accId,
        accountNick: accNick,
        draft: sharedDraft,
        posts: getValidDraftPosts(sharedDraft),
        targets: accTargets,
      });
    } else {
      skippedNicks.push(accNick);
    }
  }
  return { units, skippedNicks };
}

const submitButtonMode = computed<'mixed' | 'recurring' | 'native_batch' | 'native_single' | 'now'>(() => {
  if (contentScope.value === 'per_account' && targetedAccountIds.value.length > 1) {
    const { units } = resolveDispatchUnits();
    if (units.length > 1) {
      const modes = new Set(
        units.map((u) =>
          u.draft.dispatchMode === 'native_schedule'
            ? `native_${u.draft.nativeSubMode}`
            : u.draft.dispatchMode
        )
      );
      if (modes.size > 1) return 'mixed';
    }
  }
  if (dispatchMode.value === 'recurring_campaign') return 'recurring';
  if (dispatchMode.value === 'native_schedule' && nativeSubMode.value === 'batch') return 'native_batch';
  if (dispatchMode.value === 'native_schedule') return 'native_single';
  return 'now';
});

async function handleSubmit() {
  if (targets.value.length === 0) {
    toast.error('Hãy tích chọn ít nhất 1 nhóm/kênh ở cột danh sách bên trái.');
    return;
  }

  const { units, skippedNicks } = resolveDispatchUnits();
  if (units.length === 0) {
    toast.error(
      contentScope.value === 'per_account'
        ? 'Chưa có nick nào trong danh sách đích được soạn nội dung bài viết.'
        : 'Hãy nhập nội dung bài viết hoặc đính kèm ảnh/video.'
    );
    return;
  }

  // Pre-validate every unit before executing any command
  for (const unit of units) {
    if (unit.posts.length === 0) {
      toast.error(`Nick "${unit.accountNick}" chưa có nội dung bài viết hoặc ảnh/video.`);
      return;
    }
    const acc = unit.accountId
      ? accountsStore.getAccountById(unit.accountId)
      : previewSender.value;
    const isPrem = Boolean(acc?.isPremium);
    for (let pi = 0; pi < unit.posts.length; pi++) {
      const p = unit.posts[pi];
      const len = extractPlainText(p.html).length;
      const limit = getTelegramCharLimit(p.attachments.length > 0, isPrem);
      if (len > limit) {
        toast.error(
          `${unit.accountNick} — Bài ${pi + 1} vượt quá giới hạn ${limit} ký tự (${len}/${limit}).`
        );
        return;
      }
    }

    const d = unit.draft;
    if (d.dispatchMode === 'recurring_campaign') {
      const isDW = d.recurringType === 'daily' || d.recurringType === 'weekly';
      if (isDW && getDraftRecurringEffectiveTimeSlots(d).length === 0) {
        toast.error(`${unit.accountNick}: hãy chọn ít nhất 1 khung giờ đăng hợp lệ trong ngày.`);
        return;
      }
      if (d.recurringType === 'weekly' && d.daysOfWeek.length === 0) {
        toast.error(`${unit.accountNick}: hãy chọn ít nhất 1 thứ trong tuần.`);
        return;
      }
      if (
        d.recurringType !== 'once_multi' &&
        d.recurringStartDate &&
        d.recurringEndDate &&
        d.recurringEndDate < d.recurringStartDate
      ) {
        toast.error(`${unit.accountNick}: Tới ngày phải lớn hơn hoặc bằng Từ ngày.`);
        return;
      }
    } else if (d.dispatchMode === 'native_schedule' && d.nativeSubMode === 'batch') {
      const { slots, truncated } = generateNativeBatchSlotsForDraft(d);
      if (slots.length === 0) {
        toast.error(
          `${unit.accountNick}: chưa có khung giờ Native Telegram hợp lệ trong tương lai.`
        );
        return;
      }
      if (slots.length > 100 || truncated) {
        toast.error(
          `${unit.accountNick}: Telegram giới hạn tối đa 100 bài hẹn giờ trên mỗi nhóm (đang tạo ${slots.length}${truncated ? '+' : ''}).`
        );
        return;
      }
    } else if (d.dispatchMode === 'native_schedule') {
      const ms = new Date(d.nativeDateTime).getTime();
      if (!Number.isFinite(ms) || ms <= Date.now() + 20_000) {
        toast.error(
          `${unit.accountNick}: thời gian hẹn giờ Telegram Native phải lớn hơn hiện tại ít nhất 1 phút.`
        );
        return;
      }
    }
  }

  submitting.value = true;
  try {
    const directUnits = units;
    const summaryParts: string[] = [];
    const errors: string[] = [];
    let anyCancelled = false;

    // 1. Direct Recurring Campaigns
    const recurringUnits = directUnits.filter((u) => u.draft.dispatchMode === 'recurring_campaign');
    let savedRecurringCount = 0;
    for (const unit of recurringUnits) {
      const d = unit.draft;
      const isDW = d.recurringType === 'daily' || d.recurringType === 'weekly';
      const effectiveSlots = isDW ? getDraftRecurringEffectiveTimeSlots(d) : undefined;
      const effectiveTimeOfDay = isDW
        ? effectiveSlots?.[0] || d.timeOfDay
        : d.recurringType === 'interval'
          ? d.recurringIntervalStartTime || undefined
          : undefined;
      const effectiveIntervalMin = getDraftRecurringIntervalMinutes(d);
      const startDateVal = d.recurringType !== 'once_multi' ? d.recurringStartDate || null : null;
      const endDateVal = d.recurringType !== 'once_multi' ? d.recurringEndDate || null : null;

      const nextRunAt = computeClientNextRunAt({
        mode: d.recurringType,
        onceDateTimeIso: d.onceMultiDateTime,
        timeOfDay: effectiveTimeOfDay,
        timeSlots: effectiveSlots,
        daysOfWeek: d.daysOfWeek,
        intervalMinutes: effectiveIntervalMin,
        startDate: startDateVal,
        endDate: endDateVal,
      });

      if (nextRunAt === null) {
        errors.push(
          `${unit.accountNick}: không có thời điểm chạy hợp lệ trong khoảng Từ ngày → Tới ngày.`
        );
        continue;
      }

      const firstPost = unit.posts[0];
      const defaultName =
        contentScope.value === 'per_account'
          ? `[${unit.accountNick}] ${unit.targets[0].chatTitle}${unit.targets.length > 1 ? ` (+${unit.targets.length - 1})` : ''}`
          : `Lịch ${unit.targets[0].chatTitle}${unit.targets.length > 1 ? ` (+${unit.targets.length - 1})` : ''}`;

      await schedulesStore.saveCampaign({
        name: d.campaignName.trim() || defaultName,
        mode: d.recurringType,
        enabled: true,
        html: firstPost.html,
        attachments: firstPost.attachments,
        linkPreview: firstPost.linkPreview,
        silent: firstPost.silent,
        invertMedia: firstPost.invertMedia,
        ...(unit.posts.length > 1
          ? {
              scriptPosts: unit.posts.map((p) => cloneScriptPost(p)),
              scriptRotationMode: d.scriptRotationMode,
              scriptNextIndex: 0,
            }
          : {}),
        targets: unit.targets,
        ...(effectiveTimeOfDay ? { timeOfDay: effectiveTimeOfDay } : {}),
        ...(effectiveSlots && effectiveSlots.length > 0 ? { timeSlots: effectiveSlots } : {}),
        daysOfWeek: d.daysOfWeek,
        intervalMinutes: effectiveIntervalMin,
        startDate: startDateVal,
        endDate: endDateVal,
        timezone: 'Asia/Ho_Chi_Minh',
        delayMinSec: Math.max(2, Number(d.delayMinSec || 10)),
        delayMaxSec: Math.max(Number(d.delayMinSec || 10), Number(d.delayMaxSec || 30)),
        nextRunAt,
      });
      savedRecurringCount++;
    }
    if (savedRecurringCount > 0) {
      summaryParts.push(`đã tạo ${savedRecurringCount} lịch định kỳ / đa nhóm`);
    }

    // 3. Direct Native Batch Schedule (with Multi-Post Script rotation per slot!)
    const batchUnits = directUnits.filter(
      (u) => u.draft.dispatchMode === 'native_schedule' && u.draft.nativeSubMode === 'batch'
    );
    if (batchUnits.length > 0) {
      const jobs: Array<{
        target: CampaignTarget;
        slot: NativeBatchSlot;
        post: PostScriptItem;
        jitterMin: number;
      }> = [];
      for (const unit of batchUnits) {
        const { slots } = generateNativeBatchSlotsForDraft(unit.draft);
        for (let slotIdx = 0; slotIdx < slots.length; slotIdx++) {
          const slot = slots[slotIdx];
          const { post } = pickScriptPostForIndex(
            unit.posts,
            slotIdx,
            unit.draft.scriptRotationMode
          );
          for (const target of unit.targets) {
            jobs.push({
              target,
              slot,
              post,
              jitterMin: Math.max(0, Number(unit.draft.batchJitterMin || 0)),
            });
          }
        }
      }

      batchCancelRequested.value = false;
      batchProgress.value = { done: 0, total: jobs.length, ok: 0, failed: 0 };
      const minAllowedUnix = Math.floor((Date.now() + 60_000) / 1000);
      const uniqueRefreshPairs = new Map<string, CampaignTarget>();

      for (let i = 0; i < jobs.length; i++) {
        if (batchCancelRequested.value) {
          anyCancelled = true;
          break;
        }
        const { target, slot, post, jitterMin } = jobs[i];
        uniqueRefreshPairs.set(`${target.accountId}__${target.chatId}`, target);
        const jitterRangeMs = jitterMin * 60_000;
        const jitterOffset =
          jitterRangeMs > 0 ? Math.round((Math.random() * 2 - 1) * jitterRangeMs) : 0;
        const scheduleUnix = Math.max(
          minAllowedUnix,
          Math.floor((slot.dateMs + jitterOffset) / 1000)
        );

        try {
          await dispatchWorkerCommand(
            'send_post',
            {
              chatId: target.chatId,
              chatTitle: target.chatTitle,
              html: post.html,
              attachments: post.attachments,
              linkPreview: post.linkPreview,
              silent: post.silent,
              invertMedia: post.invertMedia,
              topMsgId: target.topMsgId ?? null,
              scheduleDate: scheduleUnix,
              scheduleRepeatPeriod: null,
              skipNativeRefresh: true,
            },
            target.accountId
          );
          batchProgress.value.ok += 1;
        } catch (err) {
          batchProgress.value.failed += 1;
          if (errors.length < 5) {
            errors.push(`${target.chatTitle} (${slot.label}): ${(err as Error).message}`);
          }
        }
        batchProgress.value.done = i + 1;

        if (i < jobs.length - 1 && !batchCancelRequested.value) {
          await new Promise((r) => setTimeout(r, 850));
        }
      }

      for (const t of uniqueRefreshPairs.values()) {
        dispatchWorkerCommand(
          'fetch_native_scheduled',
          { chatId: t.chatId, chatTitle: t.chatTitle },
          t.accountId
        ).catch(() => undefined);
      }

      if (batchProgress.value.ok > 0) {
        summaryParts.push(
          `đã đẩy ${batchProgress.value.ok}/${batchProgress.value.total} lịch hẹn vào Telegram Scheduled Messages`
        );
      }
    }

    // 4. Direct Native Single Schedule OR Immediate Send (with multi-post rotation across targets)
    const singleOrNowUnits = directUnits.filter(
      (u) =>
        u.draft.dispatchMode === 'now' ||
        (u.draft.dispatchMode === 'native_schedule' && u.draft.nativeSubMode === 'single')
    );

    if (singleOrNowUnits.length > 0) {
      const sendJobs: Array<{
        target: CampaignTarget;
        post: PostScriptItem;
        scheduleUnix: number | null;
        repeatSec: number | null;
        pacingMin: number;
        pacingMax: number;
      }> = [];

      for (const unit of singleOrNowUnits) {
        const d = unit.draft;
        const scheduleUnix =
          d.dispatchMode === 'native_schedule'
            ? Math.floor(new Date(d.nativeDateTime).getTime() / 1000)
            : null;
        const repeatSec =
          scheduleUnix && d.nativeRepeatSec > 0 ? d.nativeRepeatSec : null;
        const pacingMin = Math.max(0, Math.min(600, Math.floor(Number(d.nowDelayMinSec) || 0)));
        const pacingMax = Math.max(
          pacingMin,
          Math.min(900, Math.floor(Number(d.nowDelayMaxSec) || pacingMin))
        );

        for (let ti = 0; ti < unit.targets.length; ti++) {
          const { post } = pickScriptPostForIndex(unit.posts, ti, d.scriptRotationMode);
          sendJobs.push({
            target: unit.targets[ti],
            post,
            scheduleUnix,
            repeatSec,
            pacingMin,
            pacingMax,
          });
        }
      }

      const hasImmediateMulti =
        sendJobs.some((j) => j.scheduleUnix === null) && sendJobs.length > 1;
      if (hasImmediateMulti) {
        nowCancelRequested.value = false;
        nowSendProgress.value = {
          done: 0,
          total: sendJobs.length,
          ok: 0,
          failed: 0,
          currentTitle: sendJobs[0]?.target.chatTitle || '',
          waitingSec: 0,
        };
      }

      let okSingleNow = 0;
      for (let i = 0; i < sendJobs.length; i++) {
        if (hasImmediateMulti && nowCancelRequested.value) {
          anyCancelled = true;
          break;
        }
        const job = sendJobs[i];
        if (nowSendProgress.value) {
          nowSendProgress.value.currentTitle = job.target.chatTitle;
          nowSendProgress.value.waitingSec = 0;
        }

        try {
          await dispatchWorkerCommand(
            'send_post',
            {
              chatId: job.target.chatId,
              chatTitle: job.target.chatTitle,
              html: job.post.html,
              attachments: job.post.attachments,
              linkPreview: job.post.linkPreview,
              silent: job.post.silent,
              invertMedia: job.post.invertMedia,
              topMsgId: job.target.topMsgId ?? null,
              scheduleDate: job.scheduleUnix,
              scheduleRepeatPeriod: job.repeatSec,
            },
            job.target.accountId
          );
          okSingleNow++;
          if (nowSendProgress.value) nowSendProgress.value.ok = okSingleNow;
        } catch (err) {
          if (errors.length < 6) {
            errors.push(`${job.target.chatTitle}: ${(err as Error).message}`);
          }
          if (nowSendProgress.value) nowSendProgress.value.failed += 1;
        }

        if (nowSendProgress.value) {
          nowSendProgress.value.done = i + 1;
        }

        if (hasImmediateMulti && job.scheduleUnix === null && i < sendJobs.length - 1 && !nowCancelRequested.value) {
          const waitSec =
            job.pacingMax > job.pacingMin
              ? job.pacingMin + Math.floor(Math.random() * (job.pacingMax - job.pacingMin + 1))
              : job.pacingMin;
          for (let remain = waitSec; remain > 0; remain--) {
            if (nowCancelRequested.value) break;
            if (nowSendProgress.value) {
              nowSendProgress.value.waitingSec = remain;
              nowSendProgress.value.currentTitle = sendJobs[i + 1]?.target.chatTitle || '';
            }
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      }

      if (okSingleNow > 0) {
        const allScheduled = sendJobs.every((j) => j.scheduleUnix !== null);
        summaryParts.push(
          allScheduled
            ? `đã đẩy ${okSingleNow}/${sendJobs.length} bài hẹn giờ lên server Telegram`
            : `đã đăng ${okSingleNow}/${sendJobs.length} bài thành công`
        );
      }
    }

    if (summaryParts.length > 0) {
      const skippedText =
        skippedNicks.length > 0 ? ` (bỏ qua ${skippedNicks.length} nick chưa soạn riêng)` : '';
      toast.success(
        `${anyCancelled ? 'Đã dừng giữa chừng — ' : 'Hoàn tất: '}${summaryParts.join('; ')}${skippedText}!`
      );
    }

    if (errors.length === 0 && !anyCancelled && summaryParts.length > 0) {
      if (contentScope.value === 'shared') {
        sharedDraft.posts = [createEmptyScriptPost()];
        sharedDraft.activePostIndex = 0;
        sharedDraft.campaignName = '';
      }
    }

    if (errors.length > 0) {
      toast.error(errors.join(' | '));
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
    batchProgress.value = null;
    batchCancelRequested.value = false;
    nowSendProgress.value = null;
    nowCancelRequested.value = false;
  }
}

async function saveAsTemplate() {
  if (!templateTitle.value.trim()) {
    toast.error('Hãy nhập tên mẫu bài.');
    return;
  }
  const validPosts = activeValidPosts.value;
  const firstPost = validPosts[0] || activePost.value;
  await schedulesStore.saveTemplate({
    title: templateTitle.value.trim(),
    category: templateCategory.value.trim() || 'Chung',
    accountId: templateSaveForAccount.value && editingAccountId.value ? editingAccountId.value : null,
    html: firstPost.html,
    attachments: firstPost.attachments,
    linkPreview: firstPost.linkPreview,
    silent: firstPost.silent,
    invertMedia: firstPost.invertMedia,
    ...(validPosts.length > 1
      ? {
          scriptPosts: validPosts.map((p) => cloneScriptPost(p)),
          scriptRotationMode: activeDraft.value.scriptRotationMode,
        }
      : {}),
  });
  templateTitle.value = '';
  showSaveTemplate.value = false;
  toast.success(
    validPosts.length > 1
      ? `Đã lưu mẫu kịch bản (${validPosts.length} bài).`
      : 'Đã lưu mẫu bài viết.'
  );
}

function loadTemplate(tpl: PostTemplateDoc, appendAsNewPost = false) {
  const d = activeDraft.value;
  if (appendAsNewPost) {
    const incoming: PostScriptItem[] =
      Array.isArray(tpl.scriptPosts) && tpl.scriptPosts.length > 0
        ? tpl.scriptPosts.map((p) => cloneScriptPost(p, true))
        : [
            {
              ...createEmptyScriptPost(tpl.title),
              html: tpl.html,
              attachments: [...(tpl.attachments || [])],
              linkPreview: tpl.linkPreview !== false,
              silent: Boolean(tpl.silent),
              invertMedia: Boolean(tpl.invertMedia),
            },
          ];
    d.posts.push(...incoming);
    d.activePostIndex = d.posts.length - 1;
    toast.info(`Đã thêm ${incoming.length} bài từ mẫu "${tpl.title}" vào kịch bản.`);
  } else if (Array.isArray(tpl.scriptPosts) && tpl.scriptPosts.length > 0) {
    d.posts = tpl.scriptPosts.map((p) => cloneScriptPost(p, true));
    d.activePostIndex = 0;
    if (tpl.scriptRotationMode) d.scriptRotationMode = tpl.scriptRotationMode;
    toast.info(`Đã nạp trọn kịch bản "${tpl.title}" (${d.posts.length} bài).`);
  } else {
    activePost.value.html = tpl.html;
    activePost.value.attachments = [...(tpl.attachments || [])];
    activePost.value.linkPreview = tpl.linkPreview !== false;
    activePost.value.silent = Boolean(tpl.silent);
    activePost.value.invertMedia = Boolean(tpl.invertMedia);
    toast.info(`Đã nạp mẫu "${tpl.title}"`);
  }
  mobileInspectorOpen.value = false;
  if (mobileTab.value === 'preview') {
    mobileTab.value = 'compose';
  }
}
</script>

<template>
  <!-- 3-Pane Console Layout matching InboxView (Mobile: 3-Tab Workflow) -->
  <div class="flex h-full w-full flex-col overflow-hidden bg-slate-950 lg:flex-row">
    <!-- Mobile Top 3-Tab Switcher -->
    <div
      class="shrink-0 border-b border-slate-800 bg-slate-900 px-3 py-2.5 lg:hidden"
    >
      <div class="grid grid-cols-3 gap-1 rounded-xl bg-slate-950/90 p-1 text-[11px] font-semibold">
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="
            mobileTab === 'targets'
              ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
              : 'text-slate-400 active:text-slate-200'
          "
          @click="mobileTab = 'targets'"
        >
          <Users class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">Nhóm ({{ targets.length }})</span>
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="
            mobileTab === 'compose'
              ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
              : 'text-slate-400 active:text-slate-200'
          "
          @click="mobileTab = 'compose'"
        >
          <PenSquare class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">Soạn & Hẹn</span>
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="
            mobileTab === 'preview'
              ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
              : 'text-slate-400 active:text-slate-200'
          "
          @click="mobileTab = 'preview'"
        >
          <Eye class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">Xem trước</span>
        </button>
      </div>
    </div>

    <!-- Pane 1: Desktop Vertical Account Rail (Collapsible + Resizable) -->
    <ComposerAccountRail
      v-if="!layoutStore.accountRailHidden"
      class="hidden lg:flex"
      :selected-account-id="selectedAccountId"
      :targets="targets"
      :script-badge-by-account="scriptBadgeByAccount"
      @select="handleSelectAccount"
      @clear-targets="clearAllTargets"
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

    <!-- Pane 2: Multi-Select Group / Channel / Forum Picker (Collapsible + Resizable on PC) -->
    <div
      v-if="!layoutStore.isDesktop || layoutStore.composerListOpen"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.composerListWidth}px` } : undefined"
      class="min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden lg:flex lg:flex-none"
      :class="[
        mobileTab === 'targets' ? 'flex' : 'hidden lg:flex',
        layoutStore.isResizing ? '' : 'lg:transition-[width] lg:duration-150',
      ]"
    >
      <TargetDialogList
        class="min-h-0 flex-1"
        :selected-account-id="selectedAccountId"
        :targets="targets"
        @toggle-target="toggleTarget"
        @add-targets="addTargets"
        @remove-target="removeTarget"
        @clear-account-targets="clearAccountTargets"
        @clear-all-targets="clearAllTargets"
      />

      <!-- Mobile Sticky Next Step Bar on Targets Tab -->
      <div class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-3.5 py-2.5 lg:hidden">
        <span class="text-xs font-medium text-slate-300">
          Đã chọn <b class="text-sky-300">{{ targets.length }} đích</b>
          <span v-if="uniqueAccountCount > 0" class="text-slate-500"> ({{ uniqueAccountCount }} nick)</span>
        </span>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-white shadow active:bg-sky-400"
          @click="mobileTab = 'compose'"
        >
          <span>Tiếp tục soạn bài</span>
          <ArrowRight class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
    <PaneResizer
      v-if="layoutStore.composerListOpen"
      v-model="layoutStore.composerListWidth"
      :min="240"
      :max="560"
      :default-width="LAYOUT_DEFAULTS.composerListWidth"
      :collapse-threshold="160"
      tooltip="Kéo đổi rộng cột chọn nhóm đích · Kéo sát trái để ẩn · Nhấn đúp để mặc định"
      @collapse="layoutStore.composerListOpen = false"
    />

    <!-- Pane 3: Main Compose Workspace (mirrors ChatWindow) -->
    <section
      class="min-h-0 min-w-0 flex-1 flex-col bg-slate-950 lg:flex lg:h-full"
      :class="mobileTab === 'targets' ? 'hidden lg:flex' : 'flex'"
    >
      <!-- Top Header Bar -->
      <header
        class="shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3.5 py-2.5 lg:flex lg:gap-3 lg:px-5 lg:py-3"
        :class="mobileTab === 'preview' ? 'hidden lg:flex' : 'flex'"
      >
        <div class="flex min-w-0 items-center gap-2.5 lg:gap-3">
          <div
            v-if="!layoutStore.composerListOpen"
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
              title="Mở lại cột chọn nhóm đích"
              @click="layoutStore.composerListOpen = true"
            >
              <PanelLeftOpen class="h-4 w-4" />
            </button>
          </div>
          <TelegramAvatar
            v-if="previewSender"
            :account-id="previewSender.id"
            entity-id="me"
            :has-photo="previewSender.hasPhoto"
            :name="previewSender.nick"
            :fallback-color="previewSender.color"
            size="md"
          />
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="truncate text-sm font-bold text-white">Soạn & Đăng bài</h1>

              <button
                type="button"
                class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold transition"
                :class="
                  targets.length > 0
                    ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/25'
                    : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                "
                title="Xem danh sách nhóm đích đã chọn"
                @click="handleSelectAccount('__selected__'); mobileTab = 'targets'"
              >
                {{
                  targets.length > 0
                    ? `${targets.length} đích · ${uniqueAccountCount} nick`
                    : 'Chưa chọn nhóm đích'
                }}
              </button>

              <span
                v-if="contentScope === 'per_account'"
                class="hidden shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30 sm:inline-flex"
              >
                Riêng từng nick ({{ configuredAccountIds.length }})
              </span>

              <span
                v-if="activeDraft.posts.length > 1"
                class="hidden shrink-0 rounded-full bg-fuchsia-500/15 px-2 py-0.5 text-[10px] font-semibold text-fuchsia-300 sm:inline-flex"
              >
                Xoay vòng {{ activeDraft.posts.length }} bài
              </span>

              <span
                v-if="activePostingScript"
                class="hidden shrink-0 rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] font-semibold text-violet-200 ring-1 ring-violet-500/35 sm:inline-flex"
              >
                Đang dùng: {{ activePostingScript.name }}
              </span>

              <span
                class="hidden shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold sm:inline-flex"
                :class="
                  dispatchMode === 'native_schedule'
                    ? 'bg-indigo-500/15 text-indigo-300'
                    : dispatchMode === 'recurring_campaign'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-amber-500/15 text-amber-300'
                "
              >
                {{
                  dispatchMode === 'native_schedule'
                    ? 'Telegram Native'
                    : dispatchMode === 'recurring_campaign'
                      ? 'Lịch lặp / Đa nhóm'
                      : 'Đăng ngay'
                }}
              </span>
            </div>

            <p class="hidden truncate text-[11px] text-slate-400 lg:block">
              Chọn nhóm ở cột giữa · soạn chuẩn MTProto · dán ảnh Ctrl+V hoặc kéo thả Album tối đa 10 tệp
            </p>
          </div>
        </div>

        <!-- Header Actions Toolbar -->
        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            class="hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition lg:flex"
            :class="
              inspectorTab === 'templates' && (inspectorOpen || mobileInspectorOpen)
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
            "
            @click="openInspectorTab('templates')"
          >
            <FileText class="h-3.5 w-3.5" />
            <span class="hidden sm:inline">Bài mẫu</span>
            <span class="rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">
              {{ schedulesStore.templates.length }}
            </span>
          </button>

          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
            :class="
              showSaveTemplate
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
            "
            @click="showSaveTemplate = !showSaveTemplate"
          >
            <BookmarkPlus class="h-3.5 w-3.5 text-sky-400" />
            <span>Lưu mẫu</span>
          </button>

          <button
            type="button"
            class="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-35"
            title="Xoá nháp hiện tại"
            :disabled="!draftHasContent(activeDraft)"
            @click="resetDraft"
          >
            <RotateCcw class="h-4 w-4" />
          </button>

          <button
            type="button"
            class="hidden items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition lg:flex"
            :class="
              inspectorOpen
                ? 'border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20'
                : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
            "
            :title="inspectorOpen ? 'Ẩn khung Xem trước / Bài mẫu' : 'Hiện khung Xem trước / Bài mẫu'"
            @click="toggleInspector"
          >
            <PanelRightClose v-if="inspectorOpen" class="hidden h-4 w-4 xl:block" />
            <PanelRightOpen v-else class="hidden h-4 w-4 xl:block" />
            <Eye class="h-4 w-4 xl:hidden" />
            <span class="hidden sm:inline">Xem trước</span>
          </button>
        </div>
      </header>

      <!-- Inline Save Template Drawer (mirrors ChatWindow note box) -->
      <div
        v-if="showSaveTemplate"
        class="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/95 px-5 py-2.5 text-xs"
      >
        <input
          v-model="templateTitle"
          type="text"
          :placeholder="
            activeValidPosts.length > 1
              ? `Tên bộ kịch bản ${activeValidPosts.length} bài (VD: Kịch bản sáng-trưa-tối)...`
              : 'Tên mẫu bài (VD: Menu trưa SA Kitchen)...'
          "
          class="min-w-52 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
          @keydown.enter.prevent="saveAsTemplate"
        />
        <input
          v-model="templateCategory"
          type="text"
          placeholder="Danh mục"
          class="w-36 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
          @keydown.enter.prevent="saveAsTemplate"
        />
        <label
          v-if="editingAccount"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-300"
          title="Gắn mẫu này riêng cho tài khoản đang chọn"
        >
          <input
            v-model="templateSaveForAccount"
            type="checkbox"
            class="h-3.5 w-3.5 accent-emerald-500"
          />
          <span>Riêng nick {{ editingAccount.nick }}</span>
        </label>
        <span
          v-if="activeValidPosts.length > 1"
          class="rounded-full bg-fuchsia-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-fuchsia-300"
        >
          Lưu trọn {{ activeValidPosts.length }} bài
        </span>
        <button
          type="button"
          class="rounded-xl bg-sky-500 px-3.5 py-1.5 font-semibold text-white hover:bg-sky-400"
          @click="saveAsTemplate"
        >
          Lưu mẫu
        </button>
        <button
          type="button"
          class="rounded-lg p-1 text-slate-400 hover:text-white"
          @click="showSaveTemplate = false"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <!-- Selected Targets Quick Strip -->
      <div
        v-if="targets.length > 0"
        class="shrink-0 items-center gap-2 border-b border-slate-800/80 bg-slate-950/90 px-3.5 py-2 lg:flex lg:px-5"
        :class="mobileTab === 'preview' ? 'hidden lg:flex' : 'flex'"
      >
        <span class="shrink-0 text-[11px] font-semibold text-slate-400">
          Gửi tới ({{ targets.length }}):
        </span>
        <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
          <div
            v-for="t in targets"
            :key="targetKey(t)"
            class="flex shrink-0 items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 py-0.5 pr-1.5 pl-1 text-[11px] text-sky-200"
          >
            <TelegramAvatar
              :account-id="t.accountId"
              :entity-id="t.chatId"
              :name="t.chatTitle"
              :fallback-color="accountsStore.getAccountById(t.accountId)?.color"
              size="xs"
            />
            <span
              class="max-w-20 truncate font-semibold"
              :style="{ color: accountsStore.getAccountById(t.accountId)?.color || '#38bdf8' }"
            >
              {{ accountsStore.getAccountById(t.accountId)?.nick }}
            </span>
            <span class="text-slate-500">→</span>
            <span class="max-w-36 truncate text-slate-100">{{ t.chatTitle }}</span>
            <span v-if="t.topicTitle" class="inline-flex items-center text-sky-400">
              <Hash class="h-2.5 w-2.5" />{{ t.topicTitle }}
            </span>
            <button
              type="button"
              class="rounded-full p-0.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
              title="Gỡ đích này"
              @click="removeTarget(t)"
            >
              <X class="h-3 w-3" />
            </button>
          </div>
        </div>
        <button
          type="button"
          class="shrink-0 text-[11px] font-medium text-slate-500 transition hover:text-rose-400"
          @click="clearAllTargets"
        >
          Xoá hết
        </button>
      </div>

      <!-- Main Body: Scrollable Editor + Docked Right Inspector (Mobile: Preview Tab view) -->
      <div class="relative flex min-h-0 flex-1 overflow-hidden">
        <!-- Mobile Dedicated Preview & Templates Tab View (< lg) -->
        <div
          v-if="mobileTab === 'preview'"
          class="flex min-h-0 flex-1 flex-col bg-slate-900/50 lg:hidden"
        >
          <div class="shrink-0 border-b border-slate-800 p-2.5">
            <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                :class="inspectorTab === 'preview' ? 'bg-slate-800 text-white shadow' : 'text-slate-400'"
                @click="inspectorTab = 'preview'"
              >
                <Eye class="h-3.5 w-3.5 text-sky-400" />
                <span>Xem trước Telegram</span>
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                :class="inspectorTab === 'templates' ? 'bg-slate-800 text-white shadow' : 'text-slate-400'"
                @click="inspectorTab = 'templates'"
              >
                <FileText class="h-3.5 w-3.5 text-sky-400" />
                <span>Bài mẫu ({{ schedulesStore.templates.length }})</span>
              </button>
            </div>
          </div>

          <div v-if="inspectorTab === 'preview'" class="min-h-0 flex-1">
            <TelegramPreview
              :html="html"
              :attachments="attachments"
              :sender-account-id="previewSender?.id"
              :sender-name="previewSender?.nick"
              :sender-color="previewSender?.color"
              :sender-has-photo="previewSender?.hasPhoto"
              :target-chat-id="primaryTarget?.chatId"
              :target-title="primaryTarget?.chatTitle"
              :target-topic="primaryTarget?.topicTitle"
              :link-preview="linkPreview"
              :silent="silent"
              :invert-media="invertMedia"
              :scheduled-label="previewScheduleLabel"
              :full-height="true"
            />
          </div>

          <div v-else class="flex min-h-0 flex-1 flex-col">
            <div class="border-b border-slate-800 p-3">
              <div class="relative">
                <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  v-model="templateSearch"
                  type="text"
                  placeholder="Tìm kiếm bài mẫu..."
                  class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                />
              </div>
            </div>
            <div class="flex-1 space-y-2 overflow-y-auto p-3">
              <div
                v-if="filteredTemplates.length === 0"
                class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500"
              >
                <FileText class="mx-auto mb-2 h-7 w-7 opacity-40" />
                <p class="font-medium text-slate-400">Chưa có bài mẫu nào</p>
              </div>
              <div
                v-for="tpl in filteredTemplates"
                :key="tpl.id"
                class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
              >
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <p class="truncate font-semibold text-slate-100">{{ tpl.title }}</p>
                    <p class="mt-0.5 text-[10px] text-slate-400">
                      {{ tpl.category }} · {{ tpl.attachments?.length || 0 }} media
                    </p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300"
                      @click="loadTemplate(tpl)"
                    >
                      <Check class="h-3 w-3" />
                      <span>Dùng</span>
                    </button>
                    <button
                      type="button"
                      class="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                      title="Xoá bài mẫu"
                      @click="schedulesStore.deleteTemplate(tpl.id)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p
                  v-if="extractPlainText(tpl.html)"
                  class="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-400"
                >
                  {{ extractPlainText(tpl.html) }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <!-- Editor & Dispatch Settings -->
        <div
          class="min-w-0 flex-1 overflow-y-auto p-3.5 lg:block lg:p-5"
          :class="mobileTab === 'preview' ? 'hidden lg:block' : 'block'"
        >
          <div class="mx-auto max-w-4xl space-y-4">
            <!-- Saved Posting Scripts Bar (Kịch bản đã lưu: Nhóm đích + Lịch đăng + Bài theo nick) -->
            <div class="space-y-2.5 rounded-2xl border border-violet-500/25 bg-slate-900/80 p-3.5 text-xs">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="space-y-0.5">
                  <div class="flex flex-wrap items-center gap-2">
                    <div class="flex items-center gap-1.5 font-bold text-white">
                      <BookmarkCheck class="h-4 w-4 text-violet-400" />
                      <span>Kịch bản đã lưu (Nhóm + Lịch)</span>
                    </div>
                    <div class="inline-flex rounded-lg bg-slate-950 p-0.5 text-[10.5px] font-semibold ring-1 ring-slate-800">
                      <button
                        type="button"
                        class="rounded-md px-2 py-0.5 transition"
                        :class="
                          postingScriptFilter === 'account'
                            ? 'bg-violet-500/25 text-violet-200'
                            : 'text-slate-400 hover:text-slate-200'
                        "
                        @click="postingScriptFilter = 'account'"
                      >
                        {{ editingAccount ? `Của ${editingAccount.nick}` : 'Nick này' }} ({{ currentNickPostingScriptsCount }})
                      </button>
                      <button
                        type="button"
                        class="rounded-md px-2 py-0.5 transition"
                        :class="
                          postingScriptFilter === 'all'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        "
                        @click="postingScriptFilter = 'all'"
                      >
                        Tất cả ({{ schedulesStore.postingScripts.length }})
                      </button>
                    </div>
                  </div>
                  <p class="text-[11px] text-slate-400">
                    Lưu sẵn <b class="text-slate-300">danh sách nhóm hay đăng + giờ hẹn</b> của nick để lần sau bấm 1 cái là điền sẵn, không phải chọn lại từ đầu.
                  </p>
                </div>

                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    v-if="activePostingScript"
                    type="button"
                    :disabled="savingPostingScript"
                    class="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/35 transition hover:bg-emerald-500/25 disabled:opacity-50"
                    :title="`Ghi đè nhóm đích, lịch & bài hiện tại vào kịch bản '${activePostingScript.name}'`"
                    @click="updateActivePostingScript"
                  >
                    <Loader2 v-if="savingPostingScript" class="h-3 w-3 animate-spin" />
                    <Save v-else class="h-3 w-3" />
                    <span>Lưu đè "{{ activePostingScript.name }}"</span>
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg bg-violet-500/20 px-2.5 py-1 text-[11px] font-semibold text-violet-200 ring-1 ring-violet-500/40 transition hover:bg-violet-500/30"
                    @click="openSavePostingScriptDrawer"
                  >
                    <Plus class="h-3 w-3" />
                    <span>Lưu cấu hình hiện tại</span>
                  </button>
                </div>
              </div>

              <!-- Inline Save New Posting Script Box -->
              <div
                v-if="showSavePostingScript"
                class="space-y-2 rounded-xl border border-violet-500/35 bg-slate-950/90 p-2.5"
              >
                <p class="text-[10.5px] text-violet-200/90">
                  Sẽ lưu lại: <b>{{ targets.length }} nhóm đích</b> đang tích + <b>chế độ &amp; giờ hẹn</b> bên dưới + <b>nội dung bài</b> đang soạn.
                </p>
                <div class="flex flex-wrap items-center gap-2">
                  <input
                    v-model="newPostingScriptName"
                    type="text"
                    placeholder="Đặt tên dễ nhớ (VD: SA Kitchen - 15 nhóm chợ, đăng mỗi 2h)..."
                    class="min-w-52 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-500"
                    @keydown.enter.prevent="saveNewPostingScript"
                  />
                  <select
                    v-model="newPostingScriptAccountScope"
                    class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 outline-none focus:border-violet-500"
                  >
                    <option v-if="editingAccount" value="current">
                      Lưu riêng cho nick {{ editingAccount.nick }}
                    </option>
                    <option value="all">Lưu chung (nhiều nick)</option>
                  </select>
                  <button
                    type="button"
                    :disabled="savingPostingScript"
                    class="inline-flex items-center gap-1 rounded-lg bg-violet-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-400 disabled:opacity-50"
                    @click="saveNewPostingScript"
                  >
                    <Loader2 v-if="savingPostingScript" class="h-3.5 w-3.5 animate-spin" />
                    <Save v-else class="h-3.5 w-3.5" />
                    <span>Lưu lại</span>
                  </button>
                  <button
                    type="button"
                    class="rounded-lg p-1 text-slate-400 hover:text-white"
                    @click="showSavePostingScript = false"
                  >
                    <X class="h-4 w-4" />
                  </button>
                </div>
              </div>

              <!-- Saved Posting Scripts List -->
              <div
                v-if="visiblePostingScripts.length === 0"
                class="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-3 py-2 text-[11px] leading-relaxed text-slate-400"
              >
                Chưa có kịch bản nào{{ postingScriptFilter === 'account' && editingAccount ? ` cho nick ${editingAccount.nick}` : '' }}.
                <span class="text-slate-300">Cách dùng:</span>
                <b>(1)</b> Tích chọn các nhóm bên trái → <b>(2)</b> Chọn lịch đăng bên dưới → <b>(3)</b> Bấm <b class="text-violet-300">Lưu cấu hình hiện tại</b>.
                Lần sau chỉ cần bấm 1 cái là điền sẵn đúng nhóm &amp; đúng giờ!
              </div>

              <div v-else class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div
                  v-for="sc in visiblePostingScripts"
                  :key="sc.id"
                  class="flex flex-col justify-between gap-2 rounded-xl border p-2.5 transition"
                  :class="
                    activePostingScriptId === sc.id
                      ? 'border-violet-400/70 bg-violet-500/12 ring-1 ring-inset ring-violet-400/25'
                      : 'border-slate-800 bg-slate-950/75 hover:border-slate-700'
                  "
                >
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <p class="truncate text-xs font-bold text-white">{{ sc.name }}</p>
                        <span
                          v-if="sc.accountId"
                          class="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-300"
                        >
                          {{ accountsStore.getAccountById(sc.accountId)?.nick || sc.accountId }}
                        </span>
                        <span
                          v-else
                          class="rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-sky-300"
                        >
                          Nhiều nick
                        </span>
                      </div>
                      <p class="mt-0.5 truncate text-[10.5px] text-slate-400">
                        <b class="text-sky-300">{{ sc.targets?.length || 0 }} nhóm</b>
                        <template v-if="sc.sharedData?.posts && sc.sharedData.posts.length > 1">
                          · <b class="text-fuchsia-300">{{ sc.sharedData.posts.length }} bài xoay vòng</b>
                        </template>
                        <template v-if="sc.contentScope === 'per_account'">
                          · <b class="text-emerald-300">Mỗi nick 1 bài</b>
                        </template>
                        · {{ describePostingScriptSchedule(sc) }}
                      </p>
                    </div>
                    <button
                      type="button"
                      class="shrink-0 rounded-md p-1 text-slate-500 transition hover:bg-slate-800 hover:text-rose-400"
                      title="Xoá kịch bản này"
                      @click="removePostingScript(sc)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div class="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      class="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-violet-500/20 px-2.5 py-1 text-[10.5px] font-semibold text-violet-200 transition hover:bg-violet-500/30"
                      title="Điền sẵn toàn bộ: Nhóm đích + Lịch đăng + Nội dung bài đã lưu"
                      @click="applyPostingScript(sc, false)"
                    >
                      <Check class="h-3 w-3" />
                      <span>Dùng hết (Nhóm + Lịch + Bài)</span>
                    </button>
                    <button
                      type="button"
                      class="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[10.5px] font-semibold text-sky-300 transition hover:border-sky-500/50 hover:bg-sky-500/10"
                      title="Chỉ chọn lại danh sách Nhóm & Giờ hẹn, giữ nguyên bài mới bạn đang viết"
                      @click="applyPostingScript(sc, true)"
                    >
                      <CalendarClock class="h-3 w-3" />
                      <span>Chỉ lấy Nhóm &amp; Lịch</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- Scope Bar: Chung 1 bài vs Riêng từng nick -->
            <div class="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/75 p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    class="flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition"
                    :class="
                      contentScope === 'shared'
                        ? 'bg-sky-500 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    "
                    @click="contentScope = 'shared'"
                  >
                    <Layers class="h-3.5 w-3.5" />
                    <span>Chung 1 bài</span>
                  </button>
                  <button
                    type="button"
                    class="flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition"
                    :class="
                      contentScope === 'per_account'
                        ? 'bg-emerald-500 text-slate-950 shadow'
                        : 'text-slate-400 hover:text-white'
                    "
                    @click="contentScope = 'per_account'"
                  >
                    <UserCheck class="h-3.5 w-3.5" />
                    <span>Riêng từng nick ({{ configuredAccountIds.length }})</span>
                  </button>
                </div>

                <div
                  v-if="contentScope === 'per_account'"
                  class="flex flex-wrap items-center gap-1.5 text-[11px]"
                >
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 font-semibold text-sky-300 transition hover:border-sky-500/60"
                    title="Sao chép toàn bộ bài & lịch từ bản Chung vào nick đang chọn"
                    @click="copySharedToEditingAccount"
                  >
                    <Copy class="h-3 w-3" />
                    <span>Chép từ bài chung</span>
                  </button>
                  <button
                    v-if="targetedAccountIds.length > 1"
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                    title="Sao chép chế độ & giờ hẹn của nick này cho các nick khác đang chọn nhóm"
                    @click="applyScheduleToAllTargetedAccounts"
                  >
                    <CalendarClock class="h-3 w-3" />
                    <span>Áp lịch cho {{ targetedAccountIds.length - 1 }} nick khác</span>
                  </button>
                  <button
                    v-if="accountHasCustomContent(editingAccountId)"
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-1 font-semibold text-rose-300 hover:bg-rose-500/20"
                    @click="clearEditingAccountDraft"
                  >
                    <Trash2 class="h-3 w-3" />
                    <span>Xoá bản riêng</span>
                  </button>
                  <select
                    v-model="perAccountFallback"
                    class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[10.5px] text-slate-200 outline-none focus:border-emerald-500"
                    title="Cách xử lý nick đã chọn nhóm nhưng chưa soạn bài riêng"
                  >
                    <option value="shared">Nick chưa soạn riêng: Dùng bài chung</option>
                    <option value="skip">Nick chưa soạn riêng: Tự bỏ qua</option>
                  </select>
                </div>

                <span v-else class="text-[11px] text-slate-400">
                  Mọi nick đang chọn nhóm sẽ đăng cùng bài &amp; lịch này. Bấm <b class="text-emerald-300">Riêng từng nick</b> nếu muốn mỗi nick đăng khác nhau.
                </span>
              </div>

              <!-- Active Per-Account Editing Strip & Quick Nick Switcher -->
              <div
                v-if="isEditingPerAccount"
                class="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-3 py-2 text-[11px]"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-2">
                    <TelegramAvatar
                      :account-id="editingAccountId"
                      entity-id="me"
                      :has-photo="editingAccount?.hasPhoto"
                      :name="editingAccount?.nick || editingAccountId"
                      :fallback-color="editingAccount?.color"
                      size="xs"
                    />
                    <span class="truncate text-emerald-200">
                      Đang soạn bài &amp; lịch riêng cho nick
                      <strong class="text-white">{{ editingAccount?.nick || editingAccountId }}</strong>
                    </span>
                    <span
                      class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                      :class="
                        accountHasCustomContent(editingAccountId)
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      "
                    >
                      {{
                        accountHasCustomContent(editingAccountId)
                          ? `Đã soạn (${activeValidPosts.length} bài)`
                          : 'Chưa soạn riêng'
                      }}
                    </span>
                  </div>
                  <span class="text-[10.5px] text-slate-400">
                    Bấm nick bên dưới hoặc ở cột trái để chuyển nhanh
                  </span>
                </div>

                <!-- Quick Nick Switcher Pills (Targeted accounts + configured accounts) -->
                <div
                  v-if="targetedAccountIds.length > 0 || configuredAccountIds.length > 0"
                  class="flex flex-wrap items-center gap-1.5"
                >
                  <button
                    v-for="accId in [...new Set([...targetedAccountIds, ...configuredAccountIds, editingAccountId].filter(Boolean))]"
                    :key="accId"
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px] font-semibold transition"
                    :class="
                      editingAccountId === accId
                        ? 'border-emerald-400 bg-emerald-500/20 text-white ring-1 ring-emerald-400/30'
                        : 'border-slate-800 bg-slate-950/80 text-slate-300 hover:border-slate-700 hover:text-white'
                    "
                    @click="handleSelectAccount(accId)"
                  >
                    <span
                      class="h-2 w-2 rounded-full"
                      :class="accountHasCustomContent(accId) ? 'bg-emerald-400' : 'bg-slate-600'"
                    />
                    <span class="max-w-28 truncate">{{ accountsStore.getAccountById(accId)?.nick || accId }}</span>
                    <span
                      v-if="selectedCountByAccount[accId]"
                      class="rounded bg-sky-500/20 px-1 text-[9.5px] text-sky-300"
                    >
                      {{ selectedCountByAccount[accId] }} nhóm
                    </span>
                    <span
                      v-if="accountDrafts[accId] && getValidDraftPosts(accountDrafts[accId]).length > 1"
                      class="rounded bg-fuchsia-500/20 px-1 text-[9.5px] text-fuchsia-300"
                    >
                      {{ getValidDraftPosts(accountDrafts[accId]).length }} bài
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Multi-Post Rotation Strip (Xoay vòng nhiều bài) -->
            <div class="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-xs">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span class="mr-0.5 text-[11px] font-bold text-slate-200">
                    Bài đăng:
                  </span>
                  <button
                    v-for="(post, idx) in activeDraft.posts"
                    :key="post.id"
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                    :class="
                      activeDraft.activePostIndex === idx
                        ? 'border-sky-400 bg-sky-500/20 text-white ring-1 ring-sky-400/30'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    "
                    @click="activeDraft.activePostIndex = idx"
                  >
                    <span
                      class="h-1.5 w-1.5 rounded-full"
                      :class="postItemHasContent(post) ? 'bg-emerald-400' : 'bg-slate-600'"
                    />
                    <span class="max-w-28 truncate">{{ post.label?.trim() || `Bài ${idx + 1}` }}</span>
                    <span
                      v-if="post.attachments.length > 0"
                      class="rounded bg-slate-800 px-1 text-[9.5px] text-sky-300"
                    >
                      {{ post.attachments.length }} tệp
                    </span>
                    <span
                      v-if="activeDraft.posts.length > 1"
                      role="button"
                      class="ml-0.5 rounded p-0.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      title="Xoá bài này"
                      @click.stop="removeScriptPost(idx)"
                    >
                      <X class="h-3 w-3" />
                    </span>
                  </button>

                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-dashed border-sky-500/50 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/20"
                    title="Thêm Bài 2, Bài 3... để mỗi khung giờ / nhóm tự đổi sang nội dung khác"
                    @click="addPostToScript"
                  >
                    <Plus class="h-3 w-3" />
                    <span>Thêm bài xoay vòng</span>
                  </button>

                  <span
                    v-if="activeDraft.posts.length === 1"
                    class="hidden text-[10.5px] text-slate-500 xl:inline"
                  >
                    (Thêm nhiều bài nếu muốn mỗi giờ tự đổi nội dung khác nhau)
                  </span>
                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/80 px-2 py-1 text-[10.5px] font-medium text-slate-300 hover:border-slate-700 hover:text-white"
                    title="Tạo thêm 1 bài giống bài này để sửa nhanh thành phiên bản khác"
                    @click="duplicateActiveScriptPost"
                  >
                    <Copy class="h-3 w-3" />
                    <span>Nhân bản</span>
                  </button>
                  <template v-if="activeDraft.posts.length > 1">
                    <button
                      type="button"
                      class="rounded-lg border border-slate-800 bg-slate-950/80 p-1 text-slate-400 hover:text-white disabled:opacity-30"
                      title="Đưa bài này lên trước"
                      :disabled="activeDraft.activePostIndex === 0"
                      @click="moveActiveScriptPost(-1)"
                    >
                      <ArrowLeft class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      class="rounded-lg border border-slate-800 bg-slate-950/80 p-1 text-slate-400 hover:text-white disabled:opacity-30"
                      title="Đưa bài này ra sau"
                      :disabled="activeDraft.activePostIndex >= activeDraft.posts.length - 1"
                      @click="moveActiveScriptPost(1)"
                    >
                      <ArrowRight class="h-3.5 w-3.5" />
                    </button>
                  </template>
                </div>
              </div>

              <!-- Extra Script Rotation Controls when >= 2 posts -->
              <div
                v-if="activeDraft.posts.length > 1"
                class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2 text-[11px]"
              >
                <div class="flex flex-wrap items-center gap-2">
                  <input
                    v-model="activePost.label"
                    type="text"
                    :placeholder="`Đặt tên ngắn cho Bài ${activeDraft.activePostIndex + 1} (vd: Bài sáng, Bài trưa)...`"
                    class="w-60 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                  />
                  <div class="inline-flex rounded-lg bg-slate-950 p-0.5 text-[10.5px] font-semibold ring-1 ring-slate-800">
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition"
                      :class="
                        activeDraft.scriptRotationMode === 'round_robin'
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="activeDraft.scriptRotationMode = 'round_robin'"
                    >
                      <Repeat class="h-3 w-3" />
                      <span>Đăng lần lượt (Bài 1 → Bài 2...)</span>
                    </button>
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition"
                      :class="
                        activeDraft.scriptRotationMode === 'random'
                          ? 'bg-fuchsia-500/20 text-fuchsia-200'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="activeDraft.scriptRotationMode = 'random'"
                    >
                      <Shuffle class="h-3 w-3" />
                      <span>Chọn ngẫu nhiên</span>
                    </button>
                  </div>
                </div>

                <span class="text-[10.5px] text-slate-400">
                  <template v-if="dispatchMode === 'native_schedule' && nativeSubMode === 'batch'">
                    Khung giờ 1 đăng Bài 1, khung giờ 2 đăng Bài 2... ({{ activeValidPosts.length }} bài có nội dung)
                  </template>
                  <template v-else-if="dispatchMode === 'recurring_campaign'">
                    Mỗi đợt chạy tự đổi sang bài tiếp theo ({{ activeValidPosts.length }} bài)
                  </template>
                  <template v-else>
                    Nhóm 1 đăng Bài 1, nhóm 2 đăng Bài 2... để tránh đăng giống hệt nhau
                  </template>
                </span>
              </div>
            </div>

            <!-- Rich Telegram Editor -->
            <TelegramEditor
              :key="editorRenderKey"
              v-model="html"
              v-model:attachments="attachments"
              v-model:link-preview="linkPreview"
              v-model:silent="silent"
              v-model:invert-media="invertMedia"
              :is-premium="Boolean(previewSender?.isPremium)"
            />

            <!-- Mode & Schedule Card -->
            <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                    Chế độ đăng & Hẹn giờ
                  </h2>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2 py-0.5 text-[10.5px] font-medium text-slate-300 transition hover:border-sky-500/40 hover:text-sky-300"
                    @click="showModeCompare = !showModeCompare"
                  >
                    <HelpCircle class="h-3 w-3 text-sky-400" />
                    <span>So sánh 3 chế độ</span>
                    <ChevronUp v-if="showModeCompare" class="h-3 w-3" />
                    <ChevronDown v-else class="h-3 w-3" />
                  </button>
                </div>
                <span v-if="previewScheduleLabel" class="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300">
                  <Clock class="h-3 w-3 shrink-0" />
                  <span>{{ previewScheduleLabel }}</span>
                </span>
              </div>

              <!-- 3-Mode Selector with clear descriptions -->
              <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <button
                  type="button"
                  class="flex flex-col gap-2 rounded-xl border p-3 text-left text-xs transition"
                  :class="
                    dispatchMode === 'native_schedule'
                      ? 'border-sky-500 bg-sky-500/15 text-white ring-1 ring-inset ring-sky-500/30'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  "
                  @click="dispatchMode = 'native_schedule'"
                >
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex min-w-0 items-center gap-2">
                      <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                        <Clock class="h-4 w-4" />
                      </div>
                      <p class="truncate font-semibold">Telegram Native</p>
                    </div>
                    <span class="shrink-0 rounded-full bg-sky-500/15 px-2 py-0.5 text-[9.5px] font-semibold text-sky-300">
                      Tắt máy vẫn lên
                    </span>
                  </div>
                  <p class="text-[11px] leading-relaxed opacity-85">
                    Đẩy lịch trực tiếp lên server Telegram. Không cần treo máy hay bật Worker khi tới giờ đăng.
                  </p>
                </button>

                <button
                  type="button"
                  class="flex flex-col gap-2 rounded-xl border p-3 text-left text-xs transition"
                  :class="
                    dispatchMode === 'recurring_campaign'
                      ? 'border-emerald-500 bg-emerald-500/15 text-white ring-1 ring-inset ring-emerald-500/30'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  "
                  @click="dispatchMode = 'recurring_campaign'"
                >
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex min-w-0 items-center gap-2">
                      <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                        <Repeat class="h-4 w-4" />
                      </div>
                      <p class="truncate font-semibold">Lịch lặp / Đa nhóm</p>
                    </div>
                    <span class="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[9.5px] font-semibold text-emerald-300">
                      Cần bật Worker
                    </span>
                  </div>
                  <p class="text-[11px] leading-relaxed opacity-85">
                    Hệ thống tự lặp hàng ngày/tuần/định kỳ, chọn từ ngày → tới ngày & giãn cách chống spam giữa nhiều nhóm.
                  </p>
                </button>

                <button
                  type="button"
                  class="flex flex-col gap-2 rounded-xl border p-3 text-left text-xs transition"
                  :class="
                    dispatchMode === 'now'
                      ? 'border-amber-500 bg-amber-500/15 text-white ring-1 ring-inset ring-amber-500/30'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  "
                  @click="dispatchMode = 'now'"
                >
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex min-w-0 items-center gap-2">
                      <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                        <Send class="h-4 w-4" />
                      </div>
                      <p class="truncate font-semibold">Đăng ngay</p>
                    </div>
                    <span class="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-semibold text-amber-300">
                      Gửi tức thì
                    </span>
                  </div>
                  <p class="text-[11px] leading-relaxed opacity-85">
                    Gửi bài ngay lập tức tới các đích đã chọn, tự chờ giãn cách ngẫu nhiên từng nhóm để tránh FloodWait.
                  </p>
                </button>
              </div>

              <!-- Optional Quick Comparison Table for all 3 Modes -->
              <div
                v-if="showModeCompare"
                class="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/80 text-[11px]"
              >
                <table class="w-full min-w-[560px] border-collapse text-left">
                  <thead>
                    <tr class="border-b border-slate-800 bg-slate-900/80 text-[10.5px] text-slate-400">
                      <th class="px-3 py-2 font-semibold">Chế độ</th>
                      <th class="px-3 py-2 font-semibold">Cần bật máy / Worker?</th>
                      <th class="px-3 py-2 font-semibold">Cách chạy &amp; Giới hạn</th>
                      <th class="px-3 py-2 font-semibold">Nên dùng khi nào</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-800/70 text-slate-300">
                    <tr :class="dispatchMode === 'native_schedule' ? 'bg-sky-500/8' : ''">
                      <td class="px-3 py-2 font-semibold text-sky-300">Telegram Native</td>
                      <td class="px-3 py-2"><b class="text-emerald-300">Không</b> — tắt máy bài vẫn tự đăng</td>
                      <td class="px-3 py-2">Đẩy sẵn vào <i>Scheduled Messages</i> của Telegram (1 giờ hoặc nhiều khung giờ × nhiều ngày; tối đa 100 bài/nhóm).</td>
                      <td class="px-3 py-2">Hẹn trước nhiều ngày / qua đêm, không muốn treo máy tính hay server.</td>
                    </tr>
                    <tr :class="dispatchMode === 'recurring_campaign' ? 'bg-emerald-500/8' : ''">
                      <td class="px-3 py-2 font-semibold text-emerald-300">Lịch lặp / Đa nhóm</td>
                      <td class="px-3 py-2"><b class="text-amber-300">Cần bật Worker</b> lúc tới giờ</td>
                      <td class="px-3 py-2">Worker tự đăng lặp dài hạn (hàng ngày / tuần / mỗi X phút-giờ), không giới hạn 100 bài, có giãn cách ngẫu nhiên + log.</td>
                      <td class="px-3 py-2">Chạy chiến dịch định kỳ lâu dài, gửi nhiều nhóm cần giãn cách tự nhiên chống spam.</td>
                    </tr>
                    <tr :class="dispatchMode === 'now' ? 'bg-amber-500/8' : ''">
                      <td class="px-3 py-2 font-semibold text-amber-300">Đăng ngay</td>
                      <td class="px-3 py-2"><b class="text-amber-300">Giữ tab mở</b> tới khi gửi xong</td>
                      <td class="px-3 py-2">Gửi tức thì từng nhóm theo thứ tự với đếm ngược ngẫu nhiên, cho phép bấm <b>Dừng</b> giữa chừng.</td>
                      <td class="px-3 py-2">Cần phát tin gấp, thông báo nóng hoặc test đăng bài ngay lập tức.</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <!-- Detailed Contextual Note for Active Mode -->
              <div
                class="rounded-xl border px-3.5 py-2.5 text-[11px] leading-relaxed"
                :class="
                  dispatchMode === 'native_schedule'
                    ? 'border-sky-500/25 bg-sky-500/8 text-slate-300'
                    : dispatchMode === 'recurring_campaign'
                      ? 'border-emerald-500/25 bg-emerald-500/8 text-slate-300'
                      : 'border-amber-500/25 bg-amber-500/8 text-slate-300'
                "
              >
                <div class="flex items-start gap-2">
                  <Info
                    class="mt-0.5 h-3.5 w-3.5 shrink-0"
                    :class="
                      dispatchMode === 'native_schedule'
                        ? 'text-sky-400'
                        : dispatchMode === 'recurring_campaign'
                          ? 'text-emerald-400'
                          : 'text-amber-400'
                    "
                  />
                  <div v-if="dispatchMode === 'native_schedule'" class="space-y-1">
                    <p class="font-semibold text-sky-200">
                      Ghi chú chế độ Telegram Native (Hẹn giờ trực tiếp trên server Telegram)
                    </p>
                    <ul class="list-disc space-y-0.5 pl-4 text-slate-300/95">
                      <li><b>Tắt máy / đóng tool vẫn tự đăng:</b> bài nằm sẵn trong <i>Scheduled Messages</i> của Telegram.</li>
                      <li><b>2 kiểu hẹn:</b> <b>1 khung giờ</b> (lặp Native 24h/7 ngày chỉ nick Premium) hoặc <b>Nhiều khung giờ (Nhiều ngày)</b> — chọn tay hoặc chọn 1 giờ gốc lặp mỗi X phút/giờ từ ngày → tới ngày (<b>không cần Premium</b>).</li>
                      <li>Telegram giới hạn tối đa <b>100 bài hẹn giờ / nhóm</b>. Quản lý, gửi sớm hoặc xoá tại <b>Lịch hẹn bài → Telegram Native</b>.</li>
                    </ul>
                  </div>

                  <div v-else-if="dispatchMode === 'recurring_campaign'" class="space-y-1">
                    <p class="font-semibold text-emerald-200">
                      Ghi chú chế độ Lịch lặp / Đa nhóm (Chạy tự động qua Worker)
                    </p>
                    <ul class="list-disc space-y-0.5 pl-4 text-slate-300/95">
                      <li><b>Lặp tự động lâu dài:</b> hỗ trợ Hàng ngày, Theo thứ trong tuần, Định kỳ mỗi X phút/giờ hoặc Hẹn 1 lần đa nhóm; có thể chọn <b>1 giờ gốc + lặp định kỳ</b> và giới hạn <b>Từ ngày → Tới ngày</b> để tự dừng.</li>
                      <li><b>An toàn đa nhóm:</b> Worker tự chờ giãn cách ngẫu nhiên giữa từng nhóm/nick để tránh FloodWait và lưu log chi tiết mỗi lần chạy.</li>
                      <li><b>Lưu ý:</b> cần giữ <b>Worker đang hoạt động</b> lúc tới lịch. Bật/tắt, chạy tay &amp; xem log tại <b>Lịch hẹn bài → Lịch lặp</b>.</li>
                    </ul>
                  </div>

                  <div v-else class="space-y-1">
                    <p class="font-semibold text-amber-200">
                      Ghi chú chế độ Đăng ngay (Gửi trực tiếp ngay lập tức)
                    </p>
                    <ul class="list-disc space-y-0.5 pl-4 text-slate-300/95">
                      <li><b>Gửi tức thì:</b> phát bài ngay sau khi bấm nút tới toàn bộ nhóm / kênh / topic đã chọn.</li>
                      <li><b>Chống spam khi gửi nhiều nhóm:</b> hệ thống tự động đếm ngược chờ ngẫu nhiên giữa các đích và có nút <b>Dừng</b> giữa chừng.</li>
                      <li><b>Lưu ý:</b> giữ tab trình duyệt mở cho tới khi thanh tiến trình gửi báo hoàn tất.</li>
                    </ul>
                  </div>
                </div>
              </div>

              <!-- Sub-form: Native Schedule (Single OR Batch Multi-Slot) -->
              <div v-if="dispatchMode === 'native_schedule'" class="space-y-3 text-xs">
                <!-- Sub-mode toggle -->
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="inline-flex rounded-xl bg-slate-950/90 p-1 text-[11px] font-semibold">
                    <button
                      type="button"
                      class="flex items-center gap-1.5 rounded-lg px-3 py-1 transition"
                      :class="
                        nativeSubMode === 'single'
                          ? 'bg-slate-800 text-white shadow'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="nativeSubMode = 'single'"
                    >
                      <Clock class="h-3.5 w-3.5 text-sky-400" />
                      <span>1 khung giờ</span>
                    </button>
                    <button
                      type="button"
                      class="flex items-center gap-1.5 rounded-lg px-3 py-1 transition"
                      :class="
                        nativeSubMode === 'batch'
                          ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-500/40'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="nativeSubMode = 'batch'"
                    >
                      <Layers class="h-3.5 w-3.5 text-sky-400" />
                      <span>Nhiều khung giờ (Nhiều ngày)</span>
                    </button>
                  </div>

                  <span
                    v-if="nativeSubMode === 'batch'"
                    class="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25"
                  >
                    Không cần Premium · Tắt máy bài vẫn tự đăng
                  </span>
                </div>

                <!-- Native Mode A: Single Slot -->
                <template v-if="nativeSubMode === 'single'">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-1 text-[11px] text-slate-400">Chọn nhanh:</span>
                    <button
                      v-for="p in quickNativePresets"
                      :key="p.id"
                      type="button"
                      class="rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-300"
                      @click="applyQuickNativeTime(p.id)"
                    >
                      {{ p.label }}
                    </button>
                  </div>

                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">
                        Ngày &amp; Giờ đăng (giờ máy tính của bạn)
                      </label>
                      <input
                        v-model="nativeDateTime"
                        type="datetime-local"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">
                        Lặp lại Native Telegram (chỉ nick Premium)
                      </label>
                      <select
                        v-model.number="nativeRepeatSec"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      >
                        <option :value="0">Không lặp (chỉ đăng 1 lần)</option>
                        <option :value="86400">Mỗi 24 giờ (Native Premium)</option>
                        <option :value="604800">Mỗi 7 ngày (Native Premium)</option>
                      </select>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400">
                    <span>
                      Muốn chọn <b class="text-slate-200">1 khung giờ gốc rồi lặp sau mỗi 30p / 1h / 2h...</b> và chọn <b class="text-slate-200">Từ ngày → Tới ngày</b> (không cần Premium)?
                    </span>
                    <button
                      type="button"
                      class="inline-flex shrink-0 items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25"
                      @click="switchToNativeIntervalBatch"
                    >
                      <Timer class="h-3.5 w-3.5" />
                      <span>Mở lịch lặp theo khung giờ</span>
                    </button>
                  </div>
                </template>

                <!-- Native Mode B: Batch Multi-Slot / Multi-Day -->
                <div v-else class="space-y-3.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <!-- Step 1: Time Slot Mode (Manual OR 1 Starting Time + Repeat Interval) -->
                  <div class="space-y-2.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <label class="text-[11px] font-semibold text-slate-200">
                        1. Thiết lập khung giờ đăng
                        <span v-if="batchTimeMode === 'manual'" class="font-normal text-sky-300">
                          ({{ batchTimes.length }} giờ/ngày)
                        </span>
                        <span v-else-if="!batchIntervalContinuous" class="font-normal text-sky-300">
                          ({{ batchIntervalDailyTimes.length }} giờ/ngày · mỗi {{ batchRepeatIntervalLabel }})
                        </span>
                        <span v-else class="font-normal text-sky-300">
                          (Lặp liên tục 24/24 · mỗi {{ batchRepeatIntervalLabel }})
                        </span>
                      </label>

                      <div class="inline-flex rounded-lg bg-slate-900 p-0.5 text-[10.5px] font-semibold ring-1 ring-slate-800">
                        <button
                          type="button"
                          class="rounded-md px-2.5 py-1 transition"
                          :class="
                            batchTimeMode === 'manual'
                              ? 'bg-slate-800 text-white shadow'
                              : 'text-slate-400 hover:text-slate-200'
                          "
                          @click="batchTimeMode = 'manual'"
                        >
                          Chọn nhiều giờ
                        </button>
                        <button
                          type="button"
                          class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition"
                          :class="
                            batchTimeMode === 'interval'
                              ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-500/40'
                              : 'text-slate-400 hover:text-slate-200'
                          "
                          @click="batchTimeMode = 'interval'"
                        >
                          <Timer class="h-3 w-3" />
                          <span>1 giờ gốc + Lặp định kỳ</span>
                        </button>
                      </div>
                    </div>

                    <!-- Time Mode 1A: Manual Preset + Custom Times -->
                    <template v-if="batchTimeMode === 'manual'">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="flex flex-wrap gap-1.5">
                          <button
                            v-for="t in batchPresetTimes"
                            :key="t"
                            type="button"
                            class="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                            :class="
                              batchTimes.includes(t)
                                ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                            "
                            @click="toggleBatchTime(t)"
                          >
                            {{ t }}
                          </button>

                          <!-- Extra custom times not in preset list -->
                          <button
                            v-for="ct in batchTimes.filter((x) => !(batchPresetTimes as readonly string[]).includes(x))"
                            :key="ct"
                            type="button"
                            class="inline-flex items-center gap-1 rounded-lg border border-indigo-400/60 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-200"
                            title="Bấm để bỏ khung giờ tuỳ chỉnh này"
                            @click="toggleBatchTime(ct)"
                          >
                            <span>{{ ct }}</span>
                            <X class="h-3 w-3" />
                          </button>
                        </div>

                        <div class="flex items-center gap-1.5">
                          <input
                            v-model="customBatchTime"
                            type="time"
                            class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-sky-500"
                          />
                          <button
                            type="button"
                            class="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25"
                            @click="addCustomBatchTime"
                          >
                            <Plus class="h-3 w-3" />
                            <span>Thêm giờ</span>
                          </button>
                        </div>
                      </div>
                    </template>

                    <!-- Time Mode 1B: Pick 1 Starting Time + Repeat Every X Minutes/Hours -->
                    <div
                      v-else
                      class="space-y-2.5 rounded-xl border border-sky-500/20 bg-slate-900/60 p-3"
                    >
                      <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label class="mb-1 block text-[11px] text-slate-400">
                            Khung giờ bắt đầu
                          </label>
                          <input
                            v-model="batchIntervalStartTime"
                            type="time"
                            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                          />
                        </div>

                        <div>
                          <label class="mb-1 block text-[11px] text-slate-400">
                            Lặp lại sau mỗi
                          </label>
                          <div class="flex items-center gap-1.5">
                            <input
                              v-model.number="batchRepeatValue"
                              type="number"
                              :min="batchRepeatUnit === 'hours' ? 1 : 5"
                              :max="batchRepeatUnit === 'hours' ? 24 : 1440"
                              class="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-sky-500"
                            />
                            <select
                              v-model="batchRepeatUnit"
                              class="shrink-0 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                            >
                              <option value="minutes">phút</option>
                              <option value="hours">giờ</option>
                            </select>
                          </div>
                        </div>

                        <div>
                          <label class="mb-1 block text-[11px] text-slate-400">
                            Đến giờ (trong ngày)
                          </label>
                          <input
                            v-model="batchIntervalEndTime"
                            type="time"
                            :disabled="batchIntervalContinuous"
                            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-45"
                          />
                        </div>
                      </div>

                      <!-- Quick Repeat Interval Presets -->
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="mr-0.5 text-[11px] text-slate-400">Lặp nhanh:</span>
                        <button
                          v-for="sp in intervalStepPresets"
                          :key="sp.label"
                          type="button"
                          class="rounded-lg border px-2 py-0.5 text-[11px] font-medium transition"
                          :class="
                            batchRepeatValue === sp.value && batchRepeatUnit === sp.unit
                              ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                              : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                          "
                          @click="batchRepeatValue = sp.value; batchRepeatUnit = sp.unit"
                        >
                          {{ sp.label }}
                        </button>
                      </div>

                      <!-- Continuous 24/24 Overnight Toggle -->
                      <label class="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                        <input
                          v-model="batchIntervalContinuous"
                          type="checkbox"
                          class="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 text-sky-500 accent-sky-500"
                        />
                        <span>
                          Lặp liên tục 24/24 xuyên ngày (tính từ giờ bắt đầu của <b>Từ ngày</b> lặp đều tới hết <b>Tới ngày</b>, không ngắt ban đêm)
                        </span>
                      </label>

                      <!-- Generated Daily Times Preview -->
                      <div v-if="!batchIntervalContinuous" class="space-y-1.5 border-t border-slate-800/80 pt-2">
                        <p
                          v-if="batchIntervalDailyTimes.length === 0"
                          class="flex items-center gap-1.5 text-[11px] text-amber-300"
                        >
                          <AlertCircle class="h-3.5 w-3.5 shrink-0" />
                          <span>Giờ kết thúc phải lớn hơn hoặc bằng Khung giờ bắt đầu (hoặc bật <b>Lặp liên tục 24/24</b>).</span>
                        </p>
                        <template v-else>
                          <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span class="text-slate-400">
                              Khung giờ tự tạo mỗi ngày (<b class="text-sky-300">{{ batchIntervalDailyTimes.length }} mốc</b>):
                            </span>
                            <button
                              type="button"
                              class="text-[10.5px] font-medium text-sky-400 hover:underline"
                              @click="copyBatchIntervalTimesToManual"
                            >
                              Chuyển sang chỉnh tay từng giờ →
                            </button>
                          </div>
                          <div class="flex flex-wrap gap-1">
                            <span
                              v-for="tm in batchIntervalDailyTimes"
                              :key="tm"
                              class="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-sky-200"
                            >
                              {{ tm }}
                            </span>
                          </div>
                        </template>
                      </div>

                      <p
                        v-else
                        class="border-t border-slate-800/80 pt-2 text-[11px] text-sky-300/90"
                      >
                        Sẽ tự sinh mốc mỗi <b>{{ batchRepeatIntervalLabel }}</b> liên tục từ
                        <b>{{ formatYmdVN(batchStartDate) }} {{ batchIntervalStartTime }}</b> đến hết
                        <b>{{ formatYmdVN(batchEndDate) }} 23:59</b>.
                      </p>
                    </div>
                  </div>

                  <!-- Step 2: Date Range (Từ ngày -> Tới ngày + Số ngày) & Jitter -->
                  <div class="space-y-2.5 border-t border-slate-800/80 pt-3">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                        <CalendarRange class="h-3.5 w-3.5 text-sky-400" />
                        <span>2. Chọn khoảng ngày áp dụng (Từ ngày → Tới ngày)</span>
                      </label>
                      <span
                        v-if="batchStartDate && batchEndDate"
                        class="rounded-full bg-sky-500/10 px-2.5 py-0.5 text-[10.5px] font-medium text-sky-300 ring-1 ring-sky-500/25"
                      >
                        {{ formatYmdVN(batchStartDate) }} → {{ formatYmdVN(batchEndDate) }} ({{ batchDaysCount }} ngày)
                      </span>
                    </div>

                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Từ ngày</label>
                        <input
                          :value="batchStartDate"
                          type="date"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                          @input="onBatchStartDateChange(($event.target as HTMLInputElement).value)"
                        />
                      </div>

                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Tới ngày</label>
                        <input
                          :value="batchEndDate"
                          :min="batchStartDate"
                          type="date"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                          @input="onBatchEndDateChange(($event.target as HTMLInputElement).value)"
                        />
                      </div>

                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Số ngày</label>
                        <input
                          :value="batchDaysCount"
                          type="number"
                          min="1"
                          max="100"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                          @input="applyBatchDaysCount(Number(($event.target as HTMLInputElement).value))"
                        />
                      </div>

                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Lệch giờ tự nhiên</label>
                        <select
                          v-model.number="batchJitterMin"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                        >
                          <option :value="0">Đúng giờ chính xác (0 phút)</option>
                          <option :value="2">Ngẫu nhiên ± 2 phút</option>
                          <option :value="5">Ngẫu nhiên ± 5 phút</option>
                          <option :value="10">Ngẫu nhiên ± 10 phút</option>
                        </select>
                      </div>
                    </div>

                    <!-- Quick Day Count Presets -->
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="mr-1 text-[11px] text-slate-400">Chọn nhanh:</span>
                      <button
                        v-for="dp in batchDayPresets"
                        :key="dp.days"
                        type="button"
                        class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                        :class="
                          batchDaysCount === dp.days
                            ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                        "
                        @click="applyBatchDaysCount(dp.days)"
                      >
                        {{ dp.label }}
                      </button>
                    </div>
                  </div>

                  <!-- Step 3: Live Generated Slots Preview -->
                  <div class="space-y-2 border-t border-slate-800/80 pt-2.5">
                    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span class="text-slate-300">
                        Sẽ đẩy <b class="text-sky-300">{{ generatedBatchSlots.length }}{{ batchSlotsTruncated ? '+' : '' }} khung giờ</b>
                        <template v-if="activeTargetCountForEstimate > 0">
                          × <b class="text-white">{{ activeTargetCountForEstimate }} nhóm</b> =
                          <b class="text-emerald-300">{{ totalBatchNativeJobs }}{{ batchSlotsTruncated ? '+' : '' }} bài</b> lên Scheduled Messages
                        </template>
                      </span>
                      <button
                        v-if="excludedSlotKeys.length > 0"
                        type="button"
                        class="text-sky-400 hover:underline"
                        @click="restoreExcludedSlots"
                      >
                        Khôi phục {{ excludedSlotKeys.length }} khung giờ đã ẩn
                      </button>
                    </div>

                    <p
                      v-if="generatedBatchSlots.length > 90 || batchSlotsTruncated"
                      class="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300"
                    >
                      <AlertCircle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        Telegram giới hạn tối đa <b>100 bài hẹn giờ</b> trên mỗi nhóm. Bạn đang tạo
                        <b>{{ generatedBatchSlots.length }}{{ batchSlotsTruncated ? '+' : '' }} khung giờ/nhóm</b> — hãy tăng khoảng lặp hoặc rút ngắn <b>Tới ngày</b>.
                      </span>
                    </p>

                    <div
                      v-if="generatedBatchSlots.length === 0"
                      class="rounded-lg border border-dashed border-slate-800 py-3 text-center text-[11px] text-slate-500"
                    >
                      Chưa có khung giờ nào trong tương lai (các giờ đã qua hôm nay tự động được bỏ qua).
                    </div>

                    <div v-else class="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pr-1">
                      <span
                        v-for="slot in generatedBatchSlots"
                        :key="slot.key"
                        class="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-0.5 font-mono text-[10.5px] text-slate-200"
                      >
                        <span>{{ slot.label }}</span>
                        <span
                          v-if="activeValidPosts.length > 1"
                          class="rounded bg-fuchsia-500/20 px-1 font-sans text-[9.5px] font-bold text-fuchsia-300"
                          :title="`Khung giờ này sẽ đăng ${slot.postTag}`"
                        >
                          {{ slot.postTag }}
                        </span>
                        <button
                          type="button"
                          class="text-slate-500 hover:text-rose-400"
                          title="Bỏ khung giờ này"
                          @click="excludeBatchSlot(slot.key)"
                        >
                          <X class="h-3 w-3" />
                        </button>
                      </span>
                    </div>
                  </div>

                  <!-- Live Batch Dispatch Progress -->
                  <div
                    v-if="batchProgress"
                    class="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3"
                  >
                    <div class="flex items-center justify-between gap-2 text-[11px]">
                      <span class="flex items-center gap-1.5 font-semibold text-sky-200">
                        <Loader2 class="h-3.5 w-3.5 animate-spin text-sky-400" />
                        Đang đẩy {{ batchProgress.done }} / {{ batchProgress.total }} lịch hẹn lên Telegram
                        ({{ batchProgress.ok }} thành công{{ batchProgress.failed ? `, ${batchProgress.failed} lỗi` : '' }})
                      </span>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/30"
                        @click="batchCancelRequested = true"
                      >
                        <StopCircle class="h-3 w-3" />
                        <span>Dừng</span>
                      </button>
                    </div>
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                      <div
                        class="h-full rounded-full bg-sky-400 transition-all duration-300"
                        :style="{ width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%` }"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <!-- Sub-form: Recurring / Multi-group Campaign -->
              <div v-if="dispatchMode === 'recurring_campaign'" class="space-y-3.5 text-xs">
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Tên lịch hẹn</label>
                    <input
                      v-model="campaignName"
                      type="text"
                      placeholder="VD: Đăng menu sáng các nhóm chợ"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Kiểu lịch</label>
                    <select
                      v-model="recurringType"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-emerald-500"
                    >
                      <option value="daily">Lặp hàng ngày theo khung giờ</option>
                      <option value="weekly">Lặp theo thứ trong tuần</option>
                      <option value="interval">Lặp định kỳ mỗi X phút / giờ</option>
                      <option value="once_multi">Hẹn 1 lần (nhiều nhóm có giãn cách)</option>
                    </select>
                  </div>
                </div>

                <!-- Time Slot Configuration for Daily / Weekly -->
                <div
                  v-if="recurringType === 'daily' || recurringType === 'weekly'"
                  class="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <label class="text-[11px] font-semibold text-slate-200">
                      Khung giờ đăng trong ngày (VN UTC+7)
                      <span v-if="recurringEffectiveTimeSlots.length > 0" class="font-normal text-emerald-300">
                        ({{ recurringEffectiveTimeSlots.length }} khung giờ/ngày)
                      </span>
                    </label>
                    <div class="inline-flex rounded-lg bg-slate-900 p-0.5 text-[10.5px] font-semibold ring-1 ring-slate-800">
                      <button
                        type="button"
                        class="rounded-md px-2.5 py-1 transition"
                        :class="
                          recurringSlotMode === 'single'
                            ? 'bg-slate-800 text-white shadow'
                            : 'text-slate-400 hover:text-slate-200'
                        "
                        @click="recurringSlotMode = 'single'"
                      >
                        1 khung giờ
                      </button>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition"
                        :class="
                          recurringSlotMode === 'interval_slots'
                            ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-inset ring-emerald-500/40'
                            : 'text-slate-400 hover:text-slate-200'
                        "
                        @click="recurringSlotMode = 'interval_slots'"
                      >
                        <Timer class="h-3 w-3" />
                        <span>1 giờ gốc + Lặp định kỳ</span>
                      </button>
                      <button
                        type="button"
                        class="rounded-md px-2.5 py-1 transition"
                        :class="
                          recurringSlotMode === 'multi'
                            ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-inset ring-emerald-500/40'
                            : 'text-slate-400 hover:text-slate-200'
                        "
                        @click="recurringSlotMode = 'multi'"
                      >
                        Chọn nhiều giờ
                      </button>
                    </div>
                  </div>

                  <!-- Daily/Weekly Slot Option 1: Single Time -->
                  <div v-if="recurringSlotMode === 'single'" class="max-w-xs">
                    <input
                      v-model="timeOfDay"
                      type="time"
                      class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-emerald-500"
                    />
                  </div>

                  <!-- Daily/Weekly Slot Option 2: 1 Start Time + Repeat Every X -->
                  <div v-else-if="recurringSlotMode === 'interval_slots'" class="space-y-2.5">
                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Khung giờ bắt đầu</label>
                        <input
                          v-model="recurringSlotStartTime"
                          type="time"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Lặp lại sau mỗi</label>
                        <div class="flex items-center gap-1.5">
                          <input
                            v-model.number="recurringSlotRepeatValue"
                            type="number"
                            :min="recurringSlotRepeatUnit === 'hours' ? 1 : 5"
                            :max="recurringSlotRepeatUnit === 'hours' ? 24 : 1440"
                            class="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-emerald-500"
                          />
                          <select
                            v-model="recurringSlotRepeatUnit"
                            class="shrink-0 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                          >
                            <option value="minutes">phút</option>
                            <option value="hours">giờ</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Đến giờ (trong ngày)</label>
                        <input
                          v-model="recurringSlotEndTime"
                          type="time"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="mr-0.5 text-[11px] text-slate-400">Lặp nhanh:</span>
                      <button
                        v-for="sp in intervalStepPresets"
                        :key="sp.label"
                        type="button"
                        class="rounded-lg border px-2 py-0.5 text-[11px] font-medium transition"
                        :class="
                          recurringSlotRepeatValue === sp.value && recurringSlotRepeatUnit === sp.unit
                            ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                        "
                        @click="recurringSlotRepeatValue = sp.value; recurringSlotRepeatUnit = sp.unit"
                      >
                        {{ sp.label }}
                      </button>
                    </div>

                    <div class="border-t border-slate-800/80 pt-2">
                      <p
                        v-if="recurringSlotGeneratedTimes.length === 0"
                        class="flex items-center gap-1.5 text-[11px] text-amber-300"
                      >
                        <AlertCircle class="h-3.5 w-3.5 shrink-0" />
                        <span>Giờ kết thúc phải lớn hơn hoặc bằng Khung giờ bắt đầu.</span>
                      </p>
                      <div v-else class="flex flex-wrap gap-1">
                        <span
                          v-for="tm in recurringSlotGeneratedTimes"
                          :key="tm"
                          class="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-200"
                        >
                          {{ tm }}
                        </span>
                      </div>
                    </div>
                  </div>

                  <!-- Daily/Weekly Slot Option 3: Manual Multi Times -->
                  <div v-else class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap gap-1.5">
                      <button
                        v-for="t in batchPresetTimes"
                        :key="t"
                        type="button"
                        class="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                        :class="
                          recurringMultiTimes.includes(t)
                            ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                        "
                        @click="toggleRecurringMultiTime(t)"
                      >
                        {{ t }}
                      </button>
                      <button
                        v-for="ct in recurringMultiTimes.filter((x) => !(batchPresetTimes as readonly string[]).includes(x))"
                        :key="ct"
                        type="button"
                        class="inline-flex items-center gap-1 rounded-lg border border-indigo-400/60 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-200"
                        @click="toggleRecurringMultiTime(ct)"
                      >
                        <span>{{ ct }}</span>
                        <X class="h-3 w-3" />
                      </button>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <input
                        v-model="customRecurringTime"
                        type="time"
                        class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30 transition hover:bg-emerald-500/25"
                        @click="addCustomRecurringTime"
                      >
                        <Plus class="h-3 w-3" />
                        <span>Thêm giờ</span>
                      </button>
                    </div>
                  </div>
                </div>

                <!-- Weekly Day Selector -->
                <div v-if="recurringType === 'weekly'">
                  <label class="mb-1.5 block text-[11px] text-slate-400">Chọn các ngày trong tuần</label>
                  <div class="flex flex-wrap gap-1.5">
                    <button
                      v-for="d in weekDays"
                      :key="d.val"
                      type="button"
                      class="rounded-lg px-3 py-1.5 font-semibold transition"
                      :class="
                        daysOfWeek.includes(d.val)
                          ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/20'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      "
                      @click="toggleDay(d.val)"
                    >
                      {{ d.label }}
                    </button>
                  </div>
                </div>

                <!-- Interval Mode Config -->
                <div
                  v-if="recurringType === 'interval'"
                  class="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
                >
                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">
                        Khung giờ bắt đầu gốc (tuỳ chọn — bỏ trống = chạy ngay sau 1 chu kỳ)
                      </label>
                      <div class="flex items-center gap-1.5">
                        <input
                          v-model="recurringIntervalStartTime"
                          type="time"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                        />
                        <button
                          v-if="recurringIntervalStartTime"
                          type="button"
                          class="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-400 hover:text-white"
                          title="Xoá giờ bắt đầu"
                          @click="recurringIntervalStartTime = ''"
                        >
                          <X class="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Lặp lại sau mỗi</label>
                      <div class="flex items-center gap-1.5">
                        <input
                          v-model.number="recurringIntervalValue"
                          type="number"
                          :min="recurringIntervalUnit === 'hours' ? 1 : 5"
                          class="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-emerald-500"
                        />
                        <select
                          v-model="recurringIntervalUnit"
                          class="shrink-0 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                        >
                          <option value="minutes">phút</option>
                          <option value="hours">giờ</option>
                        </select>
                      </div>
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-0.5 text-[11px] text-slate-400">Lặp nhanh:</span>
                    <button
                      v-for="sp in intervalStepPresets"
                      :key="sp.label"
                      type="button"
                      class="rounded-lg border px-2 py-0.5 text-[11px] font-medium transition"
                      :class="
                        recurringIntervalValue === sp.value && recurringIntervalUnit === sp.unit
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      "
                      @click="recurringIntervalValue = sp.value; recurringIntervalUnit = sp.unit"
                    >
                      {{ sp.label }}
                    </button>
                  </div>
                </div>

                <!-- Once Multi DateTime -->
                <div v-if="recurringType === 'once_multi'">
                  <label class="mb-1 block text-[11px] text-slate-400">Ngày &amp; Giờ chạy</label>
                  <input
                    v-model="onceMultiDateTime"
                    type="datetime-local"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-emerald-500"
                  />
                </div>

                <!-- Date Range (Từ ngày -> Tới ngày) for Recurring Modes -->
                <div
                  v-if="recurringType !== 'once_multi'"
                  class="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                      <CalendarRange class="h-3.5 w-3.5 text-emerald-400" />
                      <span>Khoảng ngày áp dụng (Từ ngày → Tới ngày)</span>
                    </label>
                    <span class="text-[10.5px] text-emerald-300/90">
                      <template v-if="recurringEndDate">
                        {{ formatYmdVN(recurringStartDate) }} → {{ formatYmdVN(recurringEndDate) }}
                        ({{ diffDaysInclusive(recurringStartDate || todayLocalDateInput(), recurringEndDate) }} ngày)
                      </template>
                      <template v-else>
                        Từ {{ formatYmdVN(recurringStartDate) || 'hôm nay' }} · Lặp liên tục
                      </template>
                    </span>
                  </div>

                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Từ ngày</label>
                      <input
                        :value="recurringStartDate"
                        type="date"
                        class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                        @input="onRecurringStartDateChange(($event.target as HTMLInputElement).value)"
                      />
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">
                        Tới ngày (bỏ trống = lặp không giới hạn)
                      </label>
                      <div class="flex items-center gap-1.5">
                        <input
                          :value="recurringEndDate"
                          :min="recurringStartDate || undefined"
                          type="date"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                          @input="onRecurringEndDateChange(($event.target as HTMLInputElement).value)"
                        />
                        <button
                          v-if="recurringEndDate"
                          type="button"
                          class="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-400 hover:text-white"
                          title="Bỏ giới hạn ngày kết thúc"
                          @click="recurringEndDate = ''"
                        >
                          <X class="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-0.5 text-[11px] text-slate-400">Chọn nhanh:</span>
                    <button
                      type="button"
                      class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                      :class="
                        !recurringEndDate
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      "
                      @click="applyRecurringEndDaysPreset(null)"
                    >
                      Không giới hạn
                    </button>
                    <button
                      v-for="dp in batchDayPresets.slice(1)"
                      :key="dp.days"
                      type="button"
                      class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                      :class="
                        recurringEndDate &&
                        diffDaysInclusive(recurringStartDate || todayLocalDateInput(), recurringEndDate) === dp.days
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      "
                      @click="applyRecurringEndDaysPreset(dp.days)"
                    >
                      {{ dp.label }}
                    </button>
                  </div>
                </div>

                <!-- Multi-group Delay Pacing -->
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Giãn cách giữa các nhóm — tối thiểu (giây)</label>
                    <input
                      v-model.number="delayMinSec"
                      type="number"
                      min="2"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Giãn cách giữa các nhóm — tối đa (giây)</label>
                    <input
                      v-model.number="delayMaxSec"
                      type="number"
                      min="2"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
              </div>

              <!-- Sub-form: Immediate Send with Anti-Spam Pacing Delay -->
              <div
                v-if="dispatchMode === 'now'"
                class="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-300"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2 font-semibold text-white">
                    <Shield class="h-4 w-4 shrink-0 text-amber-400" />
                    <span>Giãn cách gửi giữa các nhóm (chống spam / FloodWait)</span>
                  </div>
                  <span
                    v-if="nowEstimatedDurationLabel"
                    class="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-300"
                  >
                    {{ nowEstimatedDurationLabel }}
                  </span>
                </div>

                <!-- Quick Anti-Spam Pacing Presets -->
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="mr-0.5 text-[11px] text-slate-400">Mức sẵn:</span>
                  <button
                    v-for="p in nowDelayPresets"
                    :key="p.label"
                    type="button"
                    class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                    :class="
                      nowDelayMinSec === p.min && nowDelayMaxSec === p.max
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                    "
                    @click="nowDelayMinSec = p.min; nowDelayMaxSec = p.max"
                  >
                    {{ p.label }}
                  </button>
                </div>

                <!-- Custom Min / Max Delay Inputs -->
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">
                      Cách nhau tối thiểu (giây)
                    </label>
                    <input
                      v-model.number="nowDelayMinSec"
                      type="number"
                      min="0"
                      max="600"
                      class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">
                      Cách nhau tối đa (giây — ngẫu nhiên tự nhiên)
                    </label>
                    <input
                      v-model.number="nowDelayMaxSec"
                      type="number"
                      min="0"
                      max="900"
                      class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                <p class="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-400">
                  <Info class="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span>
                    Khi đăng tới <b class="text-slate-200">{{ activeTargetCountForEstimate }} đích</b>, hệ thống sẽ chờ ngẫu nhiên từ
                    <b class="text-amber-300">{{ nowDelayMinSec }}–{{ Math.max(nowDelayMinSec, nowDelayMaxSec) }} giây</b> sau mỗi nhóm để tránh bị Telegram đánh dấu spam.
                  </span>
                </p>

                <!-- Live Immediate Send Progress Bar + Countdown + Cancel -->
                <div
                  v-if="nowSendProgress"
                  class="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3"
                >
                  <div class="flex items-center justify-between gap-2 text-[11px]">
                    <span class="flex min-w-0 items-center gap-1.5 font-semibold text-amber-200">
                      <Loader2 class="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
                      <span class="truncate">
                        Đã gửi {{ nowSendProgress.done }}/{{ nowSendProgress.total }}
                        ({{ nowSendProgress.ok }} thành công{{ nowSendProgress.failed ? `, ${nowSendProgress.failed} lỗi` : '' }})
                        <template v-if="nowSendProgress.waitingSec > 0">
                          · Chờ {{ nowSendProgress.waitingSec }}s trước khi gửi tiếp "{{ nowSendProgress.currentTitle }}"
                        </template>
                        <template v-else-if="nowSendProgress.currentTitle">
                          · Đang gửi tới "{{ nowSendProgress.currentTitle }}"...
                        </template>
                      </span>
                    </span>
                    <button
                      type="button"
                      class="inline-flex shrink-0 items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1 text-[10.5px] font-semibold text-rose-300 hover:bg-rose-500/30"
                      @click="nowCancelRequested = true"
                    >
                      <StopCircle class="h-3 w-3" />
                      <span>Dừng</span>
                    </button>
                  </div>
                  <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                    <div
                      class="h-full rounded-full bg-amber-400 transition-all duration-300"
                      :style="{
                        width: `${Math.round((nowSendProgress.done / Math.max(1, nowSendProgress.total)) * 100)}%`,
                      }"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Right Inspector Resizer + Docked Panel (xl+, Slide-over on < xl) -->
        <PaneResizer
          v-if="inspectorOpen"
          v-model="layoutStore.composerInspectorWidth"
          side="left"
          breakpoint="xl"
          :min="280"
          :max="580"
          :default-width="LAYOUT_DEFAULTS.composerInspectorWidth"
          :collapse-threshold="200"
          tooltip="Kéo đổi rộng khung Xem trước / Bài mẫu · Kéo sát phải để ẩn · Nhấn đúp để mặc định"
          @collapse="inspectorOpen = false"
        />
        <aside
          v-if="inspectorOpen"
          :style="layoutStore.isXl ? { width: `${layoutStore.composerInspectorWidth}px` } : undefined"
          class="hidden h-full shrink-0 flex-col border-l border-slate-800 bg-slate-900/50 xl:flex"
          :class="layoutStore.isResizing ? '' : 'transition-[width] duration-150'"
        >
          <!-- Segmented Switcher: Preview | Templates -->
          <div class="shrink-0 border-b border-slate-800 p-2.5">
            <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                :class="
                  inspectorTab === 'preview'
                    ? 'bg-slate-800 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="inspectorTab = 'preview'"
              >
                <Eye class="h-3.5 w-3.5 text-sky-400" />
                <span>Xem trước</span>
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                :class="
                  inspectorTab === 'templates'
                    ? 'bg-slate-800 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="inspectorTab = 'templates'"
              >
                <FileText class="h-3.5 w-3.5 text-sky-400" />
                <span>Bài mẫu ({{ schedulesStore.templates.length }})</span>
              </button>
            </div>
          </div>

          <!-- Tab 1: Live Telegram Preview -->
          <div v-if="inspectorTab === 'preview'" class="min-h-0 flex-1">
            <TelegramPreview
              :html="html"
              :attachments="attachments"
              :sender-account-id="previewSender?.id"
              :sender-name="previewSender?.nick"
              :sender-color="previewSender?.color"
              :sender-has-photo="previewSender?.hasPhoto"
              :target-chat-id="primaryTarget?.chatId"
              :target-title="primaryTarget?.chatTitle"
              :target-topic="primaryTarget?.topicTitle"
              :link-preview="linkPreview"
              :silent="silent"
              :invert-media="invertMedia"
              :scheduled-label="previewScheduleLabel"
              :full-height="true"
            />
          </div>

          <!-- Tab 2: Templates Library -->
          <div v-else class="flex min-h-0 flex-1 flex-col">
            <div class="space-y-2 border-b border-slate-800 p-3">
              <div class="relative">
                <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  v-model="templateSearch"
                  type="text"
                  placeholder="Tìm kiếm bài mẫu / kịch bản..."
                  class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                />
              </div>
              <div v-if="editingAccount" class="flex items-center gap-1 text-[10.5px] font-semibold">
                <button
                  type="button"
                  class="rounded-lg px-2 py-1 transition"
                  :class="
                    templateFilterScope === 'all'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  "
                  @click="templateFilterScope = 'all'"
                >
                  Tất cả
                </button>
                <button
                  type="button"
                  class="rounded-lg px-2 py-1 transition"
                  :class="
                    templateFilterScope === 'account'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  "
                  @click="templateFilterScope = 'account'"
                >
                  Riêng {{ editingAccount.nick }}
                </button>
              </div>
            </div>

            <div class="flex-1 space-y-2 overflow-y-auto p-3">
              <div
                v-if="filteredTemplates.length === 0"
                class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500"
              >
                <FileText class="mx-auto mb-2 h-7 w-7 opacity-40" />
                <p class="font-medium text-slate-400">Chưa có bài mẫu nào</p>
                <p class="mt-1">Bấm <b>Lưu mẫu</b> ở thanh trên để lưu bài hoặc bộ kịch bản dùng lại.</p>
              </div>

              <div
                v-for="tpl in filteredTemplates"
                :key="tpl.id"
                class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs transition hover:border-slate-700"
              >
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <p class="truncate font-semibold text-slate-100">{{ tpl.title }}</p>
                      <span
                        v-if="tpl.scriptPosts && tpl.scriptPosts.length > 1"
                        class="rounded-full bg-fuchsia-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-300"
                      >
                        {{ tpl.scriptPosts.length }} bài
                      </span>
                      <span
                        v-if="tpl.accountId"
                        class="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-300"
                      >
                        {{ accountsStore.getAccountById(tpl.accountId)?.nick || tpl.accountId }}
                      </span>
                    </div>
                    <p class="mt-0.5 text-[10px] text-slate-400">
                      {{ tpl.category }} · {{ tpl.attachments?.length || 0 }} media
                    </p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/25"
                      title="Nạp thay thế khung soạn hiện tại"
                      @click="loadTemplate(tpl, false)"
                    >
                      <Check class="h-3 w-3" />
                      <span>Dùng</span>
                    </button>
                    <button
                      type="button"
                      class="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-300 transition hover:border-fuchsia-500/50 hover:text-fuchsia-300"
                      title="Thêm mẫu này thành bài mới trong kịch bản hiện tại"
                      @click="loadTemplate(tpl, true)"
                    >
                      <Plus class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      class="rounded-lg p-1 text-slate-500 transition hover:bg-slate-800 hover:text-rose-400"
                      title="Xoá bài mẫu"
                      @click="schedulesStore.deleteTemplate(tpl.id)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p
                  v-if="extractPlainText(tpl.html)"
                  class="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-400"
                >
                  {{ extractPlainText(tpl.html) }}
                </p>
              </div>
            </div>
          </div>
        </aside>

        <!-- Mobile / Compact (< xl) Slide-Over Inspector -->
        <div
          v-if="mobileInspectorOpen"
          class="fixed inset-0 z-40 flex justify-end bg-black/65 backdrop-blur-xs xl:hidden"
          @click.self="mobileInspectorOpen = false"
        >
          <div class="flex h-full w-[380px] max-w-[92vw] flex-col border-l border-slate-700 bg-slate-900 shadow-2xl">
            <div class="flex items-center justify-between gap-2 border-b border-slate-800 p-2.5">
              <div class="grid flex-1 grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
                <button
                  type="button"
                  class="rounded-lg py-1.5 transition"
                  :class="inspectorTab === 'preview' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                  @click="inspectorTab = 'preview'"
                >
                  Xem trước
                </button>
                <button
                  type="button"
                  class="rounded-lg py-1.5 transition"
                  :class="inspectorTab === 'templates' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                  @click="inspectorTab = 'templates'"
                >
                  Bài mẫu ({{ schedulesStore.templates.length }})
                </button>
              </div>
              <button
                type="button"
                class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                @click="mobileInspectorOpen = false"
              >
                <X class="h-4 w-4" />
              </button>
            </div>

            <div v-if="inspectorTab === 'preview'" class="min-h-0 flex-1">
              <TelegramPreview
                :html="html"
                :attachments="attachments"
                :sender-account-id="previewSender?.id"
                :sender-name="previewSender?.nick"
                :sender-color="previewSender?.color"
                :sender-has-photo="previewSender?.hasPhoto"
                :target-chat-id="primaryTarget?.chatId"
                :target-title="primaryTarget?.chatTitle"
                :target-topic="primaryTarget?.topicTitle"
                :link-preview="linkPreview"
                :silent="silent"
                :invert-media="invertMedia"
                :scheduled-label="previewScheduleLabel"
                :full-height="true"
              />
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col">
              <div class="border-b border-slate-800 p-3">
                <div class="relative">
                  <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    v-model="templateSearch"
                    type="text"
                    placeholder="Tìm kiếm bài mẫu..."
                    class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                  />
                </div>
              </div>
              <div class="flex-1 space-y-2 overflow-y-auto p-3">
                <div
                  v-if="filteredTemplates.length === 0"
                  class="py-10 text-center text-xs text-slate-500"
                >
                  Chưa có bài mẫu nào.
                </div>
                <div
                  v-for="tpl in filteredTemplates"
                  :key="tpl.id"
                  class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                >
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <p class="truncate font-semibold text-slate-100">{{ tpl.title }}</p>
                      <p class="mt-0.5 text-[10px] text-slate-400">
                        {{ tpl.category }} · {{ tpl.attachments?.length || 0 }} media
                      </p>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25"
                        @click="loadTemplate(tpl)"
                      >
                        <Check class="h-3 w-3" />
                        <span>Dùng</span>
                      </button>
                      <button
                        type="button"
                        class="rounded-lg p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                        title="Xoá bài mẫu"
                        @click="schedulesStore.deleteTemplate(tpl.id)"
                      >
                        <Trash2 class="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <p
                    v-if="extractPlainText(tpl.html)"
                    class="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-400"
                  >
                    {{ extractPlainText(tpl.html) }}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Sticky Bottom Dispatch Dock (mirrors ChatWindow composer dock) -->
      <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-3.5 py-2.5 lg:gap-3 lg:px-5 lg:py-3">
        <div class="flex min-w-0 flex-wrap items-center gap-3 text-xs">
          <div
            v-if="isOverLimit"
            class="flex items-center gap-1.5 font-semibold text-rose-400"
          >
            <AlertCircle class="h-4 w-4 shrink-0" />
            <span>Vượt quá giới hạn {{ charLimit }} ký tự ({{ plainLength }}/{{ charLimit }})</span>
          </div>
          <template v-else>
            <span
              class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-semibold"
              :class="
                targets.length > 0
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              "
            >
              <Check v-if="targets.length > 0" class="h-3.5 w-3.5" />
              <AlertCircle v-else class="h-3.5 w-3.5" />
              <span>
                {{
                  targets.length > 0
                    ? `Sẵn sàng gửi tới ${targets.length} đích (${uniqueAccountCount} nick)`
                    : 'Hãy tích chọn nhóm đích ở cột giữa'
                }}
              </span>
            </span>
            <span v-if="previewScheduleLabel" class="hidden truncate text-slate-400 md:inline">
              · {{ previewScheduleLabel }}
            </span>
          </template>
        </div>

        <button
          type="button"
          :disabled="submitting || isOverLimit"
          class="flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold text-white shadow-lg transition disabled:opacity-45"
          :class="
            submitButtonMode === 'mixed'
              ? 'bg-indigo-500 shadow-indigo-500/20 hover:bg-indigo-400'
              : submitButtonMode === 'recurring'
                ? 'bg-emerald-500 shadow-emerald-500/20 hover:bg-emerald-400'
                : submitButtonMode === 'now'
                  ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 hover:bg-amber-400'
                  : 'bg-sky-500 shadow-sky-500/20 hover:bg-sky-400'
          "
          @click="handleSubmit"
        >
          <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
          <CalendarClock v-else-if="submitButtonMode !== 'now'" class="h-4 w-4" />
          <Send v-else class="h-4 w-4" />
          <span v-if="submitButtonMode === 'mixed'">
            Thực thi theo kịch bản từng nick ({{ uniqueAccountCount }} nick)
          </span>
          <span v-else-if="submitButtonMode === 'now'">
            {{
              nowSendProgress
                ? nowSendProgress.waitingSec > 0
                  ? `Đang chờ ${nowSendProgress.waitingSec}s (${nowSendProgress.done}/${nowSendProgress.total})`
                  : `Đang gửi ${nowSendProgress.done}/${nowSendProgress.total}...`
                : `Đăng ngay${targets.length > 0 ? ` (${targets.length})` : ''}`
            }}
          </span>
          <span v-else-if="submitButtonMode === 'native_batch'">
            {{
              batchProgress
                ? `Đang đẩy ${batchProgress.done}/${batchProgress.total}...`
                : `Đẩy ${totalBatchNativeJobs || generatedBatchSlots.length} lịch lên Telegram`
            }}
          </span>
          <span v-else-if="submitButtonMode === 'native_single'">
            Đẩy lịch lên Telegram{{ targets.length > 0 ? ` (${targets.length})` : '' }}
          </span>
          <span v-else>
            Lưu &amp; Kích hoạt lịch{{ targets.length > 0 ? ` (${targets.length})` : '' }}
          </span>
        </button>
      </footer>
    </section>
  </div>
</template>
