<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertCircle,
  ArrowRight,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Eye,
  FileText,
  Film,
  Hash,
  ImagePlus,
  Images,
  Info,
  Layers,
  Link2,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  PenSquare,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Send,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TargetDialogList from '@/components/composer/TargetDialogList.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import TelegramPreview from '@/components/composer/TelegramPreview.vue';
import {
  buildUploadedMediaUrl,
  getAuthIdToken,
  uploadMediaFiles,
} from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type {
  CampaignTarget,
  MediaAttachment,
  PlaybookPostTarget,
  PlaybookStepDef,
  PostAccountOverride,
  PostContentMode,
  PostTemplateDoc,
  StoryContentMode,
  StoryPoolStrategy,
} from '@/types';
import { extractPlainText, sentLength, getTelegramCharLimit } from '@/utils/telegramFormat';
import { toLocalDateTimeInput } from '@/utils/time';

const props = defineProps<{
  step: PlaybookStepDef;
  /** When editing a single account's live run, scopes group picker & story preview to this account */
  scopedAccountId?: string | null;
  /** Full list of steps in the current playbook (used by Auto-Chain Seeding source selector) */
  availableSteps?: PlaybookStepDef[];
}>();

const accountsStore = useAccountsStore();
const confirmModal = useConfirmStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

const PRESET_EMOJIS = ['👍', '❤️', '🔥', '🎉', '👏', '😍', '🤩', '💯', '🙏', '⚡', '👌', '😂'];

const idToken = ref('');
const uploading = ref(false);

// ImageEditModal state shared across post_story and update_profile avatar
const editorState = ref<{
  open: boolean;
  imageUrl: string;
  fileName: string;
  purpose: 'story_shared' | 'story_pool' | 'story_account' | 'avatar';
  targetIndex?: number;
  targetAccountId?: string;
}>({
  open: false,
  imageUrl: '',
  fileName: '',
  purpose: 'story_shared',
});

/* ==================== POST GROUP STATE (FULL COMPOSER PARITY) ==================== */
const postSelectedAccountId = ref<string>(
  props.scopedAccountId ||
    accountsStore.onlineAccounts[0]?.id ||
    accountsStore.orderedAccounts[0]?.id ||
    ''
);
const postEditingAccountId = ref<string>(
  props.scopedAccountId ||
    accountsStore.onlineAccounts[0]?.id ||
    accountsStore.orderedAccounts[0]?.id ||
    ''
);
const postShowManualChats = ref(
  Array.isArray(props.step.config.postTargetChats) && props.step.config.postTargetChats.length > 0
);
const postInspectorOpen = ref(true);
const postMobileInspectorOpen = ref(false);
const postInspectorTab = ref<'preview' | 'templates'>('preview');
const postMobileTab = ref<'targets' | 'compose' | 'preview'>('compose');
const postShowSaveTemplate = ref(false);
const postTemplateTitle = ref('');
const postTemplateCategory = ref('Menu / Giới thiệu');
const postTemplateSearch = ref('');

const postDelayPresets = [
  { label: 'Gửi liền (0s)', min: 0, max: 0 },
  { label: 'Nhanh (3–6s)', min: 3, max: 6 },
  { label: 'An toàn (8–15s)', min: 8, max: 15 },
  { label: 'Chậm sạch (25–55s)', min: 25, max: 55 },
  { label: 'Cực chậm (45–90s)', min: 45, max: 90 },
] as const;

watch(
  () => props.scopedAccountId,
  (id) => {
    if (id) {
      postSelectedAccountId.value = id;
      postEditingAccountId.value = id;
      accountsStore.watchDialogs(id);
    }
  },
  { immediate: true }
);

watch(
  postSelectedAccountId,
  (id) => {
    if (id && id !== '__selected__') {
      postEditingAccountId.value = id;
      accountsStore.watchDialogs(id);
    }
  },
  { immediate: true }
);

watch(
  () => accountsStore.orderedAccounts,
  (list) => {
    if (!postSelectedAccountId.value && list.length > 0) {
      const first = list.find((a) => a.status === 'online') || list[0];
      postSelectedAccountId.value = first.id;
      postEditingAccountId.value = first.id;
      accountsStore.watchDialogs(first.id);
    }
  },
  { immediate: true }
);

function postTargetKey(t: { accountId?: string; chatId: string; topMsgId?: number | null }): string {
  return `${t.accountId || ''}__${t.chatId}__${t.topMsgId ?? ''}`;
}

function ensurePostTargets(): PlaybookPostTarget[] {
  if (!Array.isArray(props.step.config.postTargets)) {
    props.step.config.postTargets = [];
  }
  return props.step.config.postTargets;
}

const fallbackPostAccountId = computed(
  () =>
    props.scopedAccountId ||
    (postSelectedAccountId.value && postSelectedAccountId.value !== '__selected__'
      ? postSelectedAccountId.value
      : '') ||
    accountsStore.onlineAccounts[0]?.id ||
    accountsStore.orderedAccounts[0]?.id ||
    ''
);

const postCampaignTargets = computed<CampaignTarget[]>(() => {
  const raw = props.step.config.postTargets || [];
  const applyAll = Boolean(props.step.config.postTargetsApplyToAllAccounts);
  const out: CampaignTarget[] = [];
  const seen = new Set<string>();
  for (const t of raw) {
    if (!t?.chatId) continue;
    if (props.scopedAccountId) {
      if (!applyAll && t.accountId && t.accountId !== props.scopedAccountId) continue;
      const mapped: CampaignTarget = {
        accountId: props.scopedAccountId,
        chatId: t.chatId,
        chatTitle: t.chatTitle || t.chatId,
        topMsgId: t.topMsgId ?? null,
        topicTitle: t.topicTitle ?? null,
      };
      const k = postTargetKey(mapped);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(mapped);
      }
    } else {
      const accId = t.accountId || fallbackPostAccountId.value;
      const mapped: CampaignTarget = {
        accountId: accId,
        chatId: t.chatId,
        chatTitle: t.chatTitle || t.chatId,
        topMsgId: t.topMsgId ?? null,
        topicTitle: t.topicTitle ?? null,
      };
      const k = postTargetKey(mapped);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(mapped);
      }
    }
  }
  return out;
});

const postTargetCountByAccount = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {};
  for (const t of postCampaignTargets.value) {
    if (t.accountId) {
      map[t.accountId] = (map[t.accountId] || 0) + 1;
    }
  }
  return map;
});

const postUniqueAccountCount = computed(() => {
  return new Set(postCampaignTargets.value.map((t) => t.accountId).filter(Boolean)).size;
});

const postManualTargetCount = computed(() => {
  if (
    !props.scopedAccountId &&
    props.step.config.postContentMode === 'per_account' &&
    postEditingAccountId.value
  ) {
    const ov = props.step.config.postPerAccountContent?.[postEditingAccountId.value];
    return (ov?.targetChats || []).filter(Boolean).length;
  }
  return (props.step.config.postTargetChats || []).filter(Boolean).length;
});

const postTotalTargetCount = computed(
  () => postCampaignTargets.value.length + postManualTargetCount.value
);

function matchesStoredPostTarget(stored: PlaybookPostTarget, target: CampaignTarget): boolean {
  if (stored.chatId !== target.chatId) return false;
  if ((stored.topMsgId ?? null) !== (target.topMsgId ?? null)) return false;
  if (props.scopedAccountId) {
    if (props.step.config.postTargetsApplyToAllAccounts) return true;
    return !stored.accountId || stored.accountId === props.scopedAccountId;
  }
  const effectiveStoredAcc = stored.accountId || fallbackPostAccountId.value;
  return effectiveStoredAcc === target.accountId;
}

function togglePostTarget(target: CampaignTarget) {
  const list = ensurePostTargets();
  const idx = list.findIndex((t) => matchesStoredPostTarget(t, target));
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push({
      accountId: props.scopedAccountId || target.accountId,
      chatId: target.chatId,
      chatTitle: target.chatTitle,
      topMsgId: target.topMsgId ?? null,
      topicTitle: target.topicTitle ?? null,
    });
  }
}

function addPostTargets(incoming: CampaignTarget[]) {
  const list = ensurePostTargets();
  for (const target of incoming) {
    const exists = list.some((t) => matchesStoredPostTarget(t, target));
    if (!exists) {
      list.push({
        accountId: props.scopedAccountId || target.accountId,
        chatId: target.chatId,
        chatTitle: target.chatTitle,
        topMsgId: target.topMsgId ?? null,
        topicTitle: target.topicTitle ?? null,
      });
    }
  }
}

function removePostTarget(target: CampaignTarget) {
  const list = ensurePostTargets();
  props.step.config.postTargets = list.filter((t) => !matchesStoredPostTarget(t, target));
}

function clearPostAccountTargets(accountId: string) {
  const list = ensurePostTargets();
  if (props.scopedAccountId) {
    props.step.config.postTargets = [];
    return;
  }
  props.step.config.postTargets = list.filter((t) => {
    const effAcc = t.accountId || fallbackPostAccountId.value;
    return effAcc !== accountId;
  });
}

function clearAllPostTargets() {
  props.step.config.postTargets = [];
}

const postContentModeModel = computed<PostContentMode>({
  get: () => (props.scopedAccountId ? 'shared' : props.step.config.postContentMode || 'shared'),
  set: (v) => {
    props.step.config.postContentMode = v;
    if (v === 'per_account') {
      if (!postEditingAccountId.value) {
        postEditingAccountId.value =
          accountsStore.onlineAccounts[0]?.id || accountsStore.orderedAccounts[0]?.id || '';
      }
      if (postSelectedAccountId.value === '__selected__' && postEditingAccountId.value) {
        handleSelectPostAccount(postEditingAccountId.value);
      }
    }
  },
});

const postPerAccountFallbackModel = computed<'shared' | 'skip'>({
  get: () => props.step.config.postPerAccountFallback || 'shared',
  set: (v) => {
    props.step.config.postPerAccountFallback = v;
  },
});

const isEditingPerAccountPost = computed(
  () =>
    !props.scopedAccountId &&
    postContentModeModel.value === 'per_account' &&
    Boolean(postEditingAccountId.value)
);

const postEditorRenderKey = computed(() =>
  isEditingPerAccountPost.value ? `per_${postEditingAccountId.value}` : 'shared'
);

function getActivePostOverride(): PostAccountOverride | undefined {
  if (!isEditingPerAccountPost.value) return undefined;
  return props.step.config.postPerAccountContent?.[postEditingAccountId.value];
}

function patchActivePostOverride(patch: Partial<PostAccountOverride>) {
  const accId = postEditingAccountId.value;
  if (!accId) return;
  if (!props.step.config.postPerAccountContent) {
    props.step.config.postPerAccountContent = {};
  }
  const prev = props.step.config.postPerAccountContent[accId] || {};
  props.step.config.postPerAccountContent[accId] = { ...prev, ...patch };
}

function accountHasCustomPostContent(accId: string): boolean {
  const ov = props.step.config.postPerAccountContent?.[accId];
  if (!ov) return false;
  return Boolean((ov.html || '').trim().length > 0 || (ov.attachments && ov.attachments.length > 0));
}

const postConfiguredAccountsCount = computed(() =>
  accountsStore.orderedAccounts.filter((a) => accountHasCustomPostContent(a.id)).length
);

function copySharedPostToEditingAccount() {
  if (!postEditingAccountId.value) return;
  const c = props.step.config;
  patchActivePostOverride({
    html: c.postHtml || '',
    attachments: [...(c.postAttachments || [])],
    linkPreview: c.postLinkPreview !== false,
    silent: Boolean(c.postSilent),
    invertMedia: Boolean(c.postInvertMedia),
    dispatchMode: c.postDispatchMode || 'now',
    nativeSubMode: c.postNativeSubMode || 'single',
    nativeDateTime: c.postNativeDateTime,
    nativeRepeatSec: c.postNativeRepeatSec ?? 0,
    batchTimes: c.postBatchTimes ? [...c.postBatchTimes] : undefined,
    batchStartDate: c.postBatchStartDate,
    batchDaysCount: c.postBatchDaysCount,
    batchJitterMin: c.postBatchJitterMin,
    excludedSlotKeys: c.postExcludedSlotKeys ? [...c.postExcludedSlotKeys] : undefined,
    campaignName: c.postCampaignName,
    recurringType: c.postRecurringType,
    timeOfDay: c.postTimeOfDay,
    daysOfWeek: c.postDaysOfWeek ? [...c.postDaysOfWeek] : undefined,
    intervalMinutes: c.postIntervalMinutes,
    onceMultiDateTime: c.postOnceMultiDateTime,
    delayMinSec: c.postDelayMinSec ?? 25,
    delayMaxSec: c.postDelayMaxSec ?? 55,
    targetChats: c.postTargetChats ? [...c.postTargetChats] : undefined,
  });
  const nick = accountsStore.getAccountById(postEditingAccountId.value)?.nick || postEditingAccountId.value;
  toast.success(`Đã sao chép bài chung sang cho nick "${nick}".`);
}

function clearEditingAccountPost() {
  const accId = postEditingAccountId.value;
  if (!accId || !props.step.config.postPerAccountContent?.[accId]) return;
  delete props.step.config.postPerAccountContent[accId];
  const nick = accountsStore.getAccountById(accId)?.nick || accId;
  toast.info(`Đã xoá cấu hình bài riêng của nick "${nick}".`);
}

function handleSelectPostAccount(accountId: string) {
  postSelectedAccountId.value = accountId;
  if (accountId && accountId !== '__selected__') {
    postEditingAccountId.value = accountId;
    accountsStore.watchDialogs(accountId);
  }
}

const postManualChatsLinesModel = computed({
  get: () => {
    const arr = isEditingPerAccountPost.value
      ? (getActivePostOverride()?.targetChats ?? [])
      : (props.step.config.postTargetChats ?? []);
    return arr.join('\n');
  },
  set: (raw: string) => {
    const lines = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (isEditingPerAccountPost.value) {
      patchActivePostOverride({ targetChats: lines });
    } else {
      props.step.config.postTargetChats = lines;
    }
  },
});

const postHtmlModel = computed({
  get: () =>
    isEditingPerAccountPost.value
      ? (getActivePostOverride()?.html ?? '')
      : (props.step.config.postHtml || ''),
  set: (val: string) => {
    if (isEditingPerAccountPost.value) {
      patchActivePostOverride({ html: val });
    } else {
      props.step.config.postHtml = val;
    }
  },
});

const postAttachmentsModel = computed<MediaAttachment[]>({
  get: () =>
    isEditingPerAccountPost.value
      ? (getActivePostOverride()?.attachments ?? [])
      : (props.step.config.postAttachments || []),
  set: (val: MediaAttachment[]) => {
    if (isEditingPerAccountPost.value) {
      patchActivePostOverride({ attachments: val });
    } else {
      props.step.config.postAttachments = val;
    }
  },
});

const postLinkPreviewModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      return ov?.linkPreview !== undefined ? ov.linkPreview : props.step.config.postLinkPreview !== false;
    }
    return props.step.config.postLinkPreview !== false;
  },
  set: (val: boolean) => {
    if (isEditingPerAccountPost.value) {
      patchActivePostOverride({ linkPreview: val });
    } else {
      props.step.config.postLinkPreview = val;
    }
  },
});

const postSilentModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      return ov?.silent !== undefined ? ov.silent : Boolean(props.step.config.postSilent);
    }
    return Boolean(props.step.config.postSilent);
  },
  set: (val: boolean) => {
    if (isEditingPerAccountPost.value) {
      patchActivePostOverride({ silent: val });
    } else {
      props.step.config.postSilent = val;
    }
  },
});

const postInvertMediaModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      return ov?.invertMedia !== undefined ? ov.invertMedia : Boolean(props.step.config.postInvertMedia);
    }
    return Boolean(props.step.config.postInvertMedia);
  },
  set: (val: boolean) => {
    if (isEditingPerAccountPost.value) {
      patchActivePostOverride({ invertMedia: val });
    } else {
      props.step.config.postInvertMedia = val;
    }
  },
});

const postApplyAllAccountsModel = computed({
  get: () => Boolean(props.step.config.postTargetsApplyToAllAccounts),
  set: (val: boolean) => {
    props.step.config.postTargetsApplyToAllAccounts = val;
  },
});

const postDelayMinModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      if (ov?.delayMinSec !== undefined) return Number(ov.delayMinSec);
    }
    return Number(props.step.config.postDelayMinSec ?? 25);
  },
  set: (val: number) => {
    const clean = Math.max(0, Math.min(600, Number(val) || 0));
    if (isEditingPerAccountPost.value) {
      patchActivePostOverride({ delayMinSec: clean });
    } else {
      props.step.config.postDelayMinSec = clean;
    }
  },
});

const postDelayMaxModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      if (ov?.delayMaxSec !== undefined) return Number(ov.delayMaxSec);
    }
    return Number(props.step.config.postDelayMaxSec ?? 55);
  },
  set: (val: number) => {
    const clean = Math.max(0, Math.min(900, Number(val) || 0));
    if (isEditingPerAccountPost.value) {
      patchActivePostOverride({ delayMaxSec: clean });
    } else {
      props.step.config.postDelayMaxSec = clean;
    }
  },
});

/* ---- Post Dispatch Modes & Scheduling (exact ComposerView 3-mode parity) ---- */
function todayLocalDateInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const postQuickNativePresets = [
  { id: '15m', label: '+15 phút' },
  { id: '30m', label: '+30 phút' },
  { id: '1h', label: '+1 giờ' },
  { id: '12:00', label: '12:00' },
  { id: '18:00', label: '18:00' },
  { id: '20:00', label: '20:00' },
  { id: 'tomorrow_08', label: '08:00 mai' },
] as const;
type PostQuickNativePreset = (typeof postQuickNativePresets)[number]['id'];

const postBatchPresetTimes = [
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

const postBatchDayPresets = [
  { days: 1, label: 'Hôm nay (1 ngày)' },
  { days: 3, label: '3 ngày' },
  { days: 5, label: '5 ngày' },
  { days: 7, label: '7 ngày' },
  { days: 14, label: '14 ngày' },
] as const;

const postWeekDays = [
  { val: 1, label: 'T2' },
  { val: 2, label: 'T3' },
  { val: 3, label: 'T4' },
  { val: 4, label: 'T5' },
  { val: 5, label: 'T6' },
  { val: 6, label: 'T7' },
  { val: 0, label: 'CN' },
];

const postCustomBatchTime = ref('09:00');
const defaultNativeDt = toLocalDateTimeInput(new Date(Date.now() + 30 * 60_000));
const defaultOnceMultiDt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));

const postDispatchModeModel = computed<'now' | 'native_schedule' | 'recurring_campaign'>({
  get: () =>
    (isEditingPerAccountPost.value
      ? getActivePostOverride()?.dispatchMode
      : undefined) ||
    props.step.config.postDispatchMode ||
    'now',
  set: (v) => {
    if (isEditingPerAccountPost.value) {
      const patch: Partial<PostAccountOverride> = { dispatchMode: v };
      if (v === 'native_schedule' && !getActivePostOverride()?.nativeDateTime) {
        patch.nativeDateTime = toLocalDateTimeInput(new Date(Date.now() + 30 * 60_000));
      }
      if (v === 'recurring_campaign' && !getActivePostOverride()?.onceMultiDateTime) {
        patch.onceMultiDateTime = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
      }
      patchActivePostOverride(patch);
    } else {
      props.step.config.postDispatchMode = v;
      if (v === 'native_schedule' && !props.step.config.postNativeDateTime) {
        props.step.config.postNativeDateTime = toLocalDateTimeInput(new Date(Date.now() + 30 * 60_000));
      }
      if (v === 'recurring_campaign' && !props.step.config.postOnceMultiDateTime) {
        props.step.config.postOnceMultiDateTime = toLocalDateTimeInput(
          new Date(Date.now() + 60 * 60_000)
        );
      }
    }
  },
});

const postNativeSubModeModel = computed<'single' | 'batch'>({
  get: () =>
    (isEditingPerAccountPost.value
      ? getActivePostOverride()?.nativeSubMode
      : undefined) ||
    props.step.config.postNativeSubMode ||
    'single',
  set: (v) => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      const patch: Partial<PostAccountOverride> = { nativeSubMode: v };
      if (v === 'batch') {
        if (!ov?.batchTimes?.length) patch.batchTimes = ['08:30', '12:00', '18:00', '20:00'];
        if (!ov?.batchStartDate) patch.batchStartDate = todayLocalDateInput();
        if (!ov?.batchDaysCount) patch.batchDaysCount = 3;
      }
      patchActivePostOverride(patch);
    } else {
      props.step.config.postNativeSubMode = v;
      if (v === 'batch') {
        if (!Array.isArray(props.step.config.postBatchTimes) || props.step.config.postBatchTimes.length === 0) {
          props.step.config.postBatchTimes = ['08:30', '12:00', '18:00', '20:00'];
        }
        if (!props.step.config.postBatchStartDate) {
          props.step.config.postBatchStartDate = todayLocalDateInput();
        }
        if (!props.step.config.postBatchDaysCount) {
          props.step.config.postBatchDaysCount = 3;
        }
      }
    }
  },
});

const postNativeDateTimeModel = computed({
  get: () =>
    (isEditingPerAccountPost.value ? getActivePostOverride()?.nativeDateTime : undefined) ||
    props.step.config.postNativeDateTime ||
    defaultNativeDt,
  set: (v: string) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ nativeDateTime: v });
    else props.step.config.postNativeDateTime = v;
  },
});

const postNativeRepeatSecModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      if (ov?.nativeRepeatSec !== undefined) return Number(ov.nativeRepeatSec);
    }
    return Number(props.step.config.postNativeRepeatSec ?? 0);
  },
  set: (v: number) => {
    const clean = Number(v) || 0;
    if (isEditingPerAccountPost.value) patchActivePostOverride({ nativeRepeatSec: clean });
    else props.step.config.postNativeRepeatSec = clean;
  },
});

const postBatchTimesModel = computed<string[]>({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      if (Array.isArray(ov?.batchTimes)) return ov.batchTimes;
    }
    return Array.isArray(props.step.config.postBatchTimes)
      ? props.step.config.postBatchTimes
      : ['08:30', '12:00', '18:00', '20:00'];
  },
  set: (v: string[]) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ batchTimes: v });
    else props.step.config.postBatchTimes = v;
  },
});

const postBatchStartDateModel = computed({
  get: () =>
    (isEditingPerAccountPost.value ? getActivePostOverride()?.batchStartDate : undefined) ||
    props.step.config.postBatchStartDate ||
    todayLocalDateInput(),
  set: (v: string) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ batchStartDate: v });
    else props.step.config.postBatchStartDate = v;
  },
});

const postBatchDaysCountModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      if (ov?.batchDaysCount !== undefined) return Number(ov.batchDaysCount);
    }
    return Number(props.step.config.postBatchDaysCount ?? 3);
  },
  set: (v: number) => {
    const clean = Math.min(30, Math.max(1, Number(v) || 1));
    if (isEditingPerAccountPost.value) patchActivePostOverride({ batchDaysCount: clean });
    else props.step.config.postBatchDaysCount = clean;
  },
});

const postBatchJitterMinModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      if (ov?.batchJitterMin !== undefined) return Number(ov.batchJitterMin);
    }
    return Number(props.step.config.postBatchJitterMin ?? 0);
  },
  set: (v: number) => {
    const clean = Math.max(0, Number(v) || 0);
    if (isEditingPerAccountPost.value) patchActivePostOverride({ batchJitterMin: clean });
    else props.step.config.postBatchJitterMin = clean;
  },
});

const postExcludedSlotKeysModel = computed<string[]>({
  get: () =>
    isEditingPerAccountPost.value
      ? (getActivePostOverride()?.excludedSlotKeys ?? [])
      : (props.step.config.postExcludedSlotKeys || []),
  set: (v: string[]) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ excludedSlotKeys: v });
    else props.step.config.postExcludedSlotKeys = v;
  },
});

const postCampaignNameModel = computed({
  get: () =>
    (isEditingPerAccountPost.value ? getActivePostOverride()?.campaignName : undefined) ??
    props.step.config.postCampaignName ??
    '',
  set: (v: string) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ campaignName: v });
    else props.step.config.postCampaignName = v;
  },
});

const postRecurringTypeModel = computed<'daily' | 'weekly' | 'interval' | 'once_multi'>({
  get: () =>
    (isEditingPerAccountPost.value ? getActivePostOverride()?.recurringType : undefined) ||
    props.step.config.postRecurringType ||
    'daily',
  set: (v) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ recurringType: v });
    else props.step.config.postRecurringType = v;
  },
});

const postTimeOfDayModel = computed({
  get: () =>
    (isEditingPerAccountPost.value ? getActivePostOverride()?.timeOfDay : undefined) ||
    props.step.config.postTimeOfDay ||
    '08:30',
  set: (v: string) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ timeOfDay: v });
    else props.step.config.postTimeOfDay = v;
  },
});

const postDaysOfWeekModel = computed<number[]>({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      if (Array.isArray(ov?.daysOfWeek)) return ov.daysOfWeek;
    }
    return Array.isArray(props.step.config.postDaysOfWeek)
      ? props.step.config.postDaysOfWeek
      : [1, 2, 3, 4, 5];
  },
  set: (v: number[]) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ daysOfWeek: v });
    else props.step.config.postDaysOfWeek = v;
  },
});

const postIntervalMinutesModel = computed({
  get: () => {
    if (isEditingPerAccountPost.value) {
      const ov = getActivePostOverride();
      if (ov?.intervalMinutes !== undefined) return Number(ov.intervalMinutes);
    }
    return Number(props.step.config.postIntervalMinutes ?? 120);
  },
  set: (v: number) => {
    const clean = Math.max(5, Number(v) || 5);
    if (isEditingPerAccountPost.value) patchActivePostOverride({ intervalMinutes: clean });
    else props.step.config.postIntervalMinutes = clean;
  },
});

const postOnceMultiDateTimeModel = computed({
  get: () =>
    (isEditingPerAccountPost.value ? getActivePostOverride()?.onceMultiDateTime : undefined) ||
    props.step.config.postOnceMultiDateTime ||
    defaultOnceMultiDt,
  set: (v: string) => {
    if (isEditingPerAccountPost.value) patchActivePostOverride({ onceMultiDateTime: v });
    else props.step.config.postOnceMultiDateTime = v;
  },
});

interface PostNativeBatchSlot {
  key: string;
  dateMs: number;
  label: string;
}

const postGeneratedBatchSlots = computed<PostNativeBatchSlot[]>(() => {
  if (!postBatchStartDateModel.value || postBatchTimesModel.value.length === 0) return [];
  const [yr, mo, dy] = postBatchStartDateModel.value.split('-').map(Number);
  if (!yr || !mo || !dy) return [];
  const days = Math.min(30, Math.max(1, Number(postBatchDaysCountModel.value || 1)));
  const minFutureMs = Date.now() + 2 * 60_000;
  const sortedTimes = [...new Set(postBatchTimesModel.value)].sort();
  const excluded = new Set(postExcludedSlotKeysModel.value);
  const pad = (n: number) => String(n).padStart(2, '0');
  const slots: PostNativeBatchSlot[] = [];

  for (let offset = 0; offset < days; offset++) {
    for (const timeStr of sortedTimes) {
      const [hh, mm] = timeStr.split(':').map(Number);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
      const d = new Date(yr, mo - 1, dy + offset, hh, mm, 0, 0);
      const ms = d.getTime();
      if (ms < minFutureMs) continue;
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(hh)}:${pad(mm)}`;
      if (excluded.has(key)) continue;
      slots.push({
        key,
        dateMs: ms,
        label: `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(hh)}:${pad(mm)}`,
      });
    }
  }
  return slots;
});

const postTotalBatchNativeJobs = computed(
  () => postGeneratedBatchSlots.value.length * postTotalTargetCount.value
);

function applyPostQuickNativeTime(preset: PostQuickNativePreset) {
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
  postNativeDateTimeModel.value = toLocalDateTimeInput(targetDate);
}

function togglePostBatchTime(t: string) {
  const cur = postBatchTimesModel.value;
  if (cur.includes(t)) {
    postBatchTimesModel.value = cur.filter((x) => x !== t);
  } else {
    postBatchTimesModel.value = [...cur, t].sort();
  }
}

function addPostCustomBatchTime() {
  const clean = postCustomBatchTime.value.trim();
  if (!/^\d{2}:\d{2}$/.test(clean)) return;
  if (!postBatchTimesModel.value.includes(clean)) {
    postBatchTimesModel.value = [...postBatchTimesModel.value, clean].sort();
  }
}

function excludePostBatchSlot(key: string) {
  if (!postExcludedSlotKeysModel.value.includes(key)) {
    postExcludedSlotKeysModel.value = [...postExcludedSlotKeysModel.value, key];
  }
}

function restorePostExcludedSlots() {
  postExcludedSlotKeysModel.value = [];
}

function togglePostWeekDay(day: number) {
  const cur = postDaysOfWeekModel.value;
  if (cur.includes(day)) {
    postDaysOfWeekModel.value = cur.filter((d) => d !== day);
  } else {
    postDaysOfWeekModel.value = [...cur, day];
  }
}

const postPrimaryTarget = computed(() => {
  if (isEditingPerAccountPost.value) {
    return (
      postCampaignTargets.value.find((t) => t.accountId === postEditingAccountId.value) ||
      postCampaignTargets.value[0] ||
      null
    );
  }
  return postCampaignTargets.value[0] || null;
});

const postPreviewSender = computed(() => {
  const accId =
    props.scopedAccountId ||
    (isEditingPerAccountPost.value ? postEditingAccountId.value : '') ||
    postPrimaryTarget.value?.accountId ||
    (postSelectedAccountId.value !== '__selected__' ? postSelectedAccountId.value : '');
  return (
    accountsStore.getAccountById(accId) ||
    accountsStore.onlineAccounts[0] ||
    accountsStore.orderedAccounts[0] ||
    null
  );
});

const postPlainLength = computed(() => sentLength(postHtmlModel.value));
const postCharLimit = computed(() =>
  getTelegramCharLimit(
    postAttachmentsModel.value.length > 0,
    Boolean(postPreviewSender.value?.isPremium)
  )
);
const postIsOverLimit = computed(() => postPlainLength.value > postCharLimit.value);

const postEstimatedDurationLabel = computed(() => {
  const n = postTotalTargetCount.value;
  if (n <= 1) return '';
  const minS = Math.max(0, postDelayMinModel.value);
  const maxS = Math.max(minS, postDelayMaxModel.value);
  if (maxS === 0) return 'Gửi liên tiếp không chờ (chỉ nên dùng dưới 3 nhóm)';
  const totalMinSec = (n - 1) * minS;
  const totalMaxSec = (n - 1) * maxS;
  const fmt = (sec: number) =>
    sec >= 60 ? `${(sec / 60).toFixed(1)} phút` : `${sec} giây`;
  return minS === maxS
    ? `Ước tính gửi ${n} đích trong khoảng ${fmt(totalMinSec)}`
    : `Ước tính gửi ${n} đích trong khoảng ${fmt(totalMinSec)} – ${fmt(totalMaxSec)}`;
});

const postPreviewScheduleLabel = computed(() => {
  if (postDispatchModeModel.value === 'native_schedule') {
    if (postNativeSubModeModel.value === 'batch') {
      const count = postGeneratedBatchSlots.value.length;
      if (count === 0) return 'Chưa có khung giờ hợp lệ trong tương lai';
      const first = postGeneratedBatchSlots.value[0].label;
      const last = postGeneratedBatchSlots.value[count - 1].label;
      const jitterText = postBatchJitterMinModel.value > 0 ? ` · ±${postBatchJitterMinModel.value}p` : '';
      return count === 1
        ? `${first} (Telegram Native${jitterText})`
        : `${count} khung giờ (${first} → ${last}${jitterText})`;
    }
    if (postNativeDateTimeModel.value) {
      const repeatText =
        postNativeRepeatSecModel.value === 86400
          ? ' · lặp 24h'
          : postNativeRepeatSecModel.value === 604800
            ? ' · lặp 7 ngày'
            : '';
      return `${postNativeDateTimeModel.value.replace('T', ' ')} (Telegram Native${repeatText})`;
    }
  }
  if (postDispatchModeModel.value === 'recurring_campaign') {
    if (postRecurringTypeModel.value === 'daily') return `Hàng ngày lúc ${postTimeOfDayModel.value}`;
    if (postRecurringTypeModel.value === 'weekly') return `Theo tuần lúc ${postTimeOfDayModel.value}`;
    if (postRecurringTypeModel.value === 'interval') return `Mỗi ${postIntervalMinutesModel.value} phút`;
    return `${postOnceMultiDateTimeModel.value.replace('T', ' ')} (Đa nhóm)`;
  }
  const minS = postDelayMinModel.value;
  const maxS = Math.max(minS, postDelayMaxModel.value);
  return maxS > 0 ? `Đăng ngay · giãn cách ${minS}–${maxS}s/nhóm` : 'Đăng ngay · gửi liên tiếp';
});

const postFilteredTemplates = computed(() => {
  const q = postTemplateSearch.value.trim().toLowerCase();
  if (!q) return schedulesStore.templates;
  return schedulesStore.templates.filter((tpl) => {
    const hay = `${tpl.title} ${tpl.category} ${extractPlainText(tpl.html)}`.toLowerCase();
    return hay.includes(q);
  });
});

function openPostInspectorTab(tab: 'preview' | 'templates') {
  postInspectorTab.value = tab;
  postInspectorOpen.value = true;
  if (window.innerWidth < 1536) {
    postMobileInspectorOpen.value = true;
  }
}

function togglePostInspector() {
  if (window.innerWidth < 1536) {
    postMobileInspectorOpen.value = !postMobileInspectorOpen.value;
  } else {
    postInspectorOpen.value = !postInspectorOpen.value;
  }
}

async function savePostAsTemplate() {
  if (!postTemplateTitle.value.trim()) {
    toast.error('Hãy nhập tên mẫu bài.');
    return;
  }
  await schedulesStore.saveTemplate({
    title: postTemplateTitle.value.trim(),
    category: postTemplateCategory.value.trim() || 'Chung',
    html: postHtmlModel.value,
    attachments: postAttachmentsModel.value,
    linkPreview: postLinkPreviewModel.value,
    silent: postSilentModel.value,
    invertMedia: postInvertMediaModel.value,
  });
  postTemplateTitle.value = '';
  postShowSaveTemplate.value = false;
  toast.success('Đã lưu vào thư viện Bài mẫu dùng chung.');
}

function loadPostTemplate(tpl: PostTemplateDoc) {
  postHtmlModel.value = tpl.html;
  postAttachmentsModel.value = [...(tpl.attachments || [])];
  postLinkPreviewModel.value = tpl.linkPreview !== false;
  postSilentModel.value = Boolean(tpl.silent);
  postInvertMediaModel.value = Boolean(tpl.invertMedia);
  postMobileInspectorOpen.value = false;
  if (postMobileTab.value === 'preview') {
    postMobileTab.value = 'compose';
  }
  toast.info(`Đã nạp mẫu "${tpl.title}" vào bước đăng bài.`);
}

async function resetPostDraft() {
  if (!postHtmlModel.value.trim() && postAttachmentsModel.value.length === 0) return;
  const ok = await confirmModal.ask({
    title: 'Xoá bản nháp bước đăng bài',
    message: 'Xoá toàn bộ nội dung văn bản và ảnh/video đính kèm trong bước này?',
    confirmText: 'Xoá nháp',
    variant: 'warning',
  });
  if (!ok) return;
  postHtmlModel.value = '';
  postAttachmentsModel.value = [];
  toast.info('Đã làm mới khung soạn bài.');
}

/* ==================== POST STORY STATE (3 MODES + 9:16 DRAG PREVIEW) ==================== */
type StoryFrameMode = 'fit_blur' | 'cover' | 'original';
type StoryBgStyle = 'blur' | 'dark' | 'gradient';

const storyEditingAccountId = ref(
  props.scopedAccountId || accountsStore.orderedAccounts[0]?.id || ''
);
const storyPoolSelectedIdx = ref(0);

// Interactive 9:16 Story Frame Preview for newly picked local image
const storyPreviewCanvasRef = ref<HTMLCanvasElement | null>(null);
const localStoryImgFile = ref<File | null>(null);
const localStoryImgUrl = ref('');
const localStoryImgDims = ref<{ w: number; h: number }>({ w: 0, h: 0 });
let localStoryImgEl: HTMLImageElement | null = null;
const storyFrameMode = ref<StoryFrameMode>('fit_blur');
const storyBgStyle = ref<StoryBgStyle>('blur');
const storyFitZoom = ref(1);
const storyFitOffsetX = ref(0);
const storyFitOffsetY = ref(0);
const storyCoverZoom = ref(1);
const storyCoverPanX = ref(0);
const storyCoverPanY = ref(0);
const isDraggingStory = ref(false);
let sDragStartX = 0;
let sDragStartY = 0;
let sDragValX = 0;
let sDragValY = 0;
let sDragCanvas: HTMLCanvasElement | null = null;

const storyContentMode = computed<StoryContentMode>({
  get: () => (props.scopedAccountId ? 'shared' : props.step.config.storyContentMode || 'shared'),
  set: (v) => {
    props.step.config.storyContentMode = v;
  },
});

const activeStoryMedia = computed<MediaAttachment | null>(() => {
  if (storyContentMode.value === 'pool') {
    return (props.step.config.storyMediaPool || [])[storyPoolSelectedIdx.value] || null;
  }
  if (storyContentMode.value === 'per_account' && storyEditingAccountId.value) {
    return props.step.config.storyPerAccountContent?.[storyEditingAccountId.value]?.media || null;
  }
  return props.step.config.storyMedia || null;
});

const activeStoryCaptionModel = computed({
  get: () => {
    if (storyContentMode.value === 'per_account' && storyEditingAccountId.value) {
      return (
        props.step.config.storyPerAccountContent?.[storyEditingAccountId.value]?.captionHtml || ''
      );
    }
    return props.step.config.storyCaptionHtml || '';
  },
  set: (val: string) => {
    if (storyContentMode.value === 'per_account' && storyEditingAccountId.value) {
      if (!props.step.config.storyPerAccountContent) {
        props.step.config.storyPerAccountContent = {};
      }
      const prev = props.step.config.storyPerAccountContent[storyEditingAccountId.value] || {};
      props.step.config.storyPerAccountContent[storyEditingAccountId.value] = {
        ...prev,
        captionHtml: val,
      };
    } else {
      props.step.config.storyCaptionHtml = val;
    }
  },
});

const activeStoryCtaModel = computed({
  get: () => {
    if (storyContentMode.value === 'per_account' && storyEditingAccountId.value) {
      return props.step.config.storyPerAccountContent?.[storyEditingAccountId.value]?.ctaUrl || '';
    }
    return props.step.config.storyCtaUrl || '';
  },
  set: (val: string) => {
    if (storyContentMode.value === 'per_account' && storyEditingAccountId.value) {
      if (!props.step.config.storyPerAccountContent) {
        props.step.config.storyPerAccountContent = {};
      }
      const prev = props.step.config.storyPerAccountContent[storyEditingAccountId.value] || {};
      props.step.config.storyPerAccountContent[storyEditingAccountId.value] = {
        ...prev,
        ctaUrl: val,
      };
    } else {
      props.step.config.storyCtaUrl = val;
    }
  },
});

const storyCaptionPlainLen = computed(
  () => activeStoryCaptionModel.value.replace(/<[^>]+>/g, '').trim().length
);

function clearLocalStoryDraft() {
  if (localStoryImgUrl.value) URL.revokeObjectURL(localStoryImgUrl.value);
  localStoryImgUrl.value = '';
  localStoryImgFile.value = null;
  localStoryImgEl = null;
  localStoryImgDims.value = { w: 0, h: 0 };
}

function resetStoryFrame() {
  storyFitZoom.value = 1;
  storyFitOffsetX.value = 0;
  storyFitOffsetY.value = 0;
  storyCoverZoom.value = 1;
  storyCoverPanX.value = 0;
  storyCoverPanY.value = 0;
}

function renderStoryCanvas(canvas: HTMLCanvasElement | null, img: HTMLImageElement | null) {
  if (!canvas || !img || !img.naturalWidth || !img.naturalHeight) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const scale = W / 1080;
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;

  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, W, H);

  if (storyFrameMode.value === 'original') {
    const s = Math.min(W / iw, H / ih);
    ctx.drawImage(img, (W - iw * s) / 2, (H - ih * s) / 2, iw * s, ih * s);
    ctx.restore();
    return;
  }

  if (storyFrameMode.value === 'cover') {
    const finalScale = Math.max(W / iw, H / ih) * storyCoverZoom.value;
    const dw = iw * finalScale;
    const dh = ih * finalScale;
    const maxShiftX = Math.max(0, (dw - W) / 2);
    const maxShiftY = Math.max(0, (dh - H) / 2);
    const dx = (W - dw) / 2 - (storyCoverPanX.value / 100) * maxShiftX;
    const dy = (H - dh) / 2 - (storyCoverPanY.value / 100) * maxShiftY;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
    return;
  }

  if (storyBgStyle.value === 'blur') {
    ctx.save();
    const bgScale = Math.max(W / iw, H / ih) * 1.14;
    const bw = iw * bgScale;
    const bh = ih * bgScale;
    ctx.filter = `blur(${Math.max(10, Math.round(36 * scale))}px) brightness(0.58) saturate(1.15)`;
    ctx.drawImage(img, (W - bw) / 2, (H - bh) / 2, bw, bh);
    ctx.restore();
  } else if (storyBgStyle.value === 'gradient') {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.5, '#1e1b4b');
    grad.addColorStop(1, '#020617');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  const baseFit = Math.min(W / iw, H / ih);
  const dw = iw * baseFit * storyFitZoom.value;
  const dh = ih * baseFit * storyFitZoom.value;
  const dx = (W - dw) / 2 + (storyFitOffsetX.value / 100) * W;
  const dy = (H - dh) / 2 + (storyFitOffsetY.value / 100) * H;
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}

watch(
  [
    localStoryImgUrl,
    storyFrameMode,
    storyBgStyle,
    storyFitZoom,
    storyFitOffsetX,
    storyFitOffsetY,
    storyCoverZoom,
    storyCoverPanX,
    storyCoverPanY,
  ],
  async () => {
    await nextTick();
    if (localStoryImgEl) {
      renderStoryCanvas(storyPreviewCanvasRef.value, localStoryImgEl);
    }
  }
);

function handleStoryPointerDown(ev: PointerEvent) {
  if (!localStoryImgEl || storyFrameMode.value === 'original') return;
  const c = ev.currentTarget as HTMLCanvasElement | null;
  if (!c) return;
  c.setPointerCapture(ev.pointerId);
  sDragCanvas = c;
  isDraggingStory.value = true;
  sDragStartX = ev.clientX;
  sDragStartY = ev.clientY;
  if (storyFrameMode.value === 'cover') {
    sDragValX = storyCoverPanX.value;
    sDragValY = storyCoverPanY.value;
  } else {
    sDragValX = storyFitOffsetX.value;
    sDragValY = storyFitOffsetY.value;
  }
}

function handleStoryPointerMove(ev: PointerEvent) {
  if (!isDraggingStory.value || !sDragCanvas || !localStoryImgEl) return;
  const rect = sDragCanvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dx = ev.clientX - sDragStartX;
  const dy = ev.clientY - sDragStartY;

  if (storyFrameMode.value === 'cover') {
    const W = sDragCanvas.width;
    const H = sDragCanvas.height;
    const iw = localStoryImgEl.naturalWidth;
    const ih = localStoryImgEl.naturalHeight;
    const finalScale = Math.max(W / iw, H / ih) * storyCoverZoom.value;
    const maxShiftX = Math.max(0, (iw * finalScale - W) / 2);
    const maxShiftY = Math.max(0, (ih * finalScale - H) / 2);
    if (maxShiftX > 1) {
      storyCoverPanX.value = Math.round(
        Math.max(-100, Math.min(100, sDragValX - ((dx * (W / rect.width)) / maxShiftX) * 100))
      );
    }
    if (maxShiftY > 1) {
      storyCoverPanY.value = Math.round(
        Math.max(-100, Math.min(100, sDragValY - ((dy * (H / rect.height)) / maxShiftY) * 100))
      );
    }
  } else {
    storyFitOffsetX.value = Math.round(Math.max(-40, Math.min(40, sDragValX + (dx / rect.width) * 100)));
    storyFitOffsetY.value = Math.round(Math.max(-40, Math.min(40, sDragValY + (dy / rect.height) * 100)));
  }
}

function handleStoryPointerUp(ev: PointerEvent) {
  if (!isDraggingStory.value) return;
  if (sDragCanvas?.hasPointerCapture(ev.pointerId)) {
    sDragCanvas.releasePointerCapture(ev.pointerId);
  }
  isDraggingStory.value = false;
  sDragCanvas = null;
}

function handleStoryWheel(ev: WheelEvent) {
  if (!localStoryImgEl || storyFrameMode.value === 'original') return;
  const d = ev.deltaY < 0 ? 0.06 : -0.06;
  if (storyFrameMode.value === 'cover') {
    storyCoverZoom.value = Number(Math.max(1, Math.min(2.4, storyCoverZoom.value + d)).toFixed(2));
  } else {
    storyFitZoom.value = Number(Math.max(0.72, Math.min(1.25, storyFitZoom.value + d)).toFixed(2));
  }
}

async function assignUploadedStoryMedia(att: MediaAttachment) {
  if (storyContentMode.value === 'pool') {
    if (!Array.isArray(props.step.config.storyMediaPool)) {
      props.step.config.storyMediaPool = [];
    }
    props.step.config.storyMediaPool.push(att);
    storyPoolSelectedIdx.value = props.step.config.storyMediaPool.length - 1;
    if (!props.step.config.storyMedia) props.step.config.storyMedia = att;
  } else if (storyContentMode.value === 'per_account' && storyEditingAccountId.value) {
    if (!props.step.config.storyPerAccountContent) {
      props.step.config.storyPerAccountContent = {};
    }
    const prev = props.step.config.storyPerAccountContent[storyEditingAccountId.value] || {};
    props.step.config.storyPerAccountContent[storyEditingAccountId.value] = {
      ...prev,
      media: att,
    };
    if (!props.step.config.storyMedia) props.step.config.storyMedia = att;
  } else {
    props.step.config.storyMedia = att;
  }
}

async function commitLocalStoryFrame(): Promise<void> {
  if (!localStoryImgFile.value || !localStoryImgEl) return;
  uploading.value = true;
  try {
    let outFile = localStoryImgFile.value;
    if (storyFrameMode.value !== 'original') {
      const c = document.createElement('canvas');
      c.width = 1080;
      c.height = 1920;
      renderStoryCanvas(c, localStoryImgEl);
      const blob = await new Promise<Blob>((resolve, reject) =>
        c.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Không xuất được ảnh khung Story.'))),
          'image/jpeg',
          0.92
        )
      );
      const base = localStoryImgFile.value.name.replace(/\.[^.]+$/, '') || 'story';
      outFile = new File([blob], `${base}_story.jpg`, { type: 'image/jpeg' });
    }
    const uploaded = await uploadMediaFiles([outFile]);
    if (uploaded[0]) {
      await assignUploadedStoryMedia(uploaded[0]);
      clearLocalStoryDraft();
      toast.success(`Đã lưu media Story "${uploaded[0].originalName}"!`);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

async function handleStoryFilePick(ev: Event, multiPool = false) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (files.length === 0) return;

  // Multiple files picked in Pool or Per-Account bulk mode -> auto-upload cleanly
  if (files.length > 1 || multiPool) {
    uploading.value = true;
    try {
      const processed: File[] = [];
      for (const f of files) {
        if (f.type.startsWith('image/')) {
          processed.push(await autoFrameImageForStoryIfNeeded(f));
        } else {
          processed.push(f);
        }
      }
      const uploaded = await uploadMediaFiles(processed);
      if (storyContentMode.value === 'per_account') {
        if (!props.step.config.storyPerAccountContent) {
          props.step.config.storyPerAccountContent = {};
        }
        const accs = accountsStore.orderedAccounts.map((a) => a.id);
        uploaded.forEach((att, idx) => {
          const accId = accs[idx];
          if (!accId) return;
          const prev = props.step.config.storyPerAccountContent![accId] || {};
          props.step.config.storyPerAccountContent![accId] = { ...prev, media: att };
        });
        if (!props.step.config.storyMedia && uploaded[0]) {
          props.step.config.storyMedia = uploaded[0];
        }
        toast.success(`Đã gán nhanh ${uploaded.length} ảnh Story cho ${Math.min(uploaded.length, accs.length)} acc!`);
      } else {
        if (!Array.isArray(props.step.config.storyMediaPool)) {
          props.step.config.storyMediaPool = [];
        }
        props.step.config.storyMediaPool.push(...uploaded);
        storyPoolSelectedIdx.value = props.step.config.storyMediaPool.length - 1;
        if (!props.step.config.storyMedia && uploaded[0]) {
          props.step.config.storyMedia = uploaded[0];
        }
        toast.success(`Đã thêm ${uploaded.length} media vào kho xoay vòng Story!`);
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      uploading.value = false;
    }
    return;
  }

  const file = files[0];
  if (file.type.startsWith('image/')) {
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Không đọc được ảnh này.'));
        el.src = objUrl;
      });
      clearLocalStoryDraft();
      localStoryImgEl = img;
      localStoryImgFile.value = file;
      localStoryImgUrl.value = objUrl;
      localStoryImgDims.value = { w: img.naturalWidth, h: img.naturalHeight };
      const r = img.naturalWidth / Math.max(1, img.naturalHeight);
      storyFrameMode.value = r >= 0.5 && r <= 0.63 ? 'original' : 'fit_blur';
      storyBgStyle.value = 'blur';
      resetStoryFrame();
      await nextTick();
      renderStoryCanvas(storyPreviewCanvasRef.value, img);
    } catch (err) {
      URL.revokeObjectURL(objUrl);
      toast.error((err as Error).message);
    }
    return;
  }

  // Video -> direct upload
  uploading.value = true;
  try {
    const uploaded = await uploadMediaFiles([file]);
    if (uploaded[0]) {
      await assignUploadedStoryMedia(uploaded[0]);
      toast.success(`Đã tải video Story "${uploaded[0].originalName}"!`);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

async function autoFrameImageForStoryIfNeeded(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Lỗi đọc ảnh'));
      el.src = url;
    });
    const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
    if (ratio >= 0.5 && ratio <= 0.63 && file.size <= 9 * 1024 * 1024) {
      return file;
    }
    const c = document.createElement('canvas');
    c.width = 1080;
    c.height = 1920;
    const ctx = c.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, 1080, 1920);
    ctx.save();
    const bgScale = Math.max(1080 / img.naturalWidth, 1920 / img.naturalHeight) * 1.14;
    ctx.filter = 'blur(36px) brightness(0.58) saturate(1.15)';
    ctx.drawImage(
      img,
      (1080 - img.naturalWidth * bgScale) / 2,
      (1920 - img.naturalHeight * bgScale) / 2,
      img.naturalWidth * bgScale,
      img.naturalHeight * bgScale
    );
    ctx.restore();
    const fit = Math.min(1080 / img.naturalWidth, 1920 / img.naturalHeight);
    const dw = img.naturalWidth * fit;
    const dh = img.naturalHeight * fit;
    ctx.drawImage(img, (1080 - dw) / 2, (1920 - dh) / 2, dw, dh);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92));
    if (!blob) return file;
    const base = file.name.replace(/\.[^.]+$/, '') || 'story';
    return new File([blob], `${base}_story.jpg`, { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ==================== SEEDING LINK PREVIEW & AUTO-CHAIN ==================== */
const seedingLinkSourceModel = computed<'fixed' | 'from_batch_post'>({
  get: () => props.step.config.seedingLinkSource || 'fixed',
  set: (v) => {
    props.step.config.seedingLinkSource = v;
    if (v === 'from_batch_post' && !props.step.config.seedingWaitForSourceMaxMin) {
      props.step.config.seedingWaitForSourceMaxMin = 30;
    }
  },
});

const previousPostSteps = computed(() => {
  const list = props.availableSteps || [];
  const currentIdx = list.findIndex((s) => s.id === props.step.id);
  return list
    .map((s, idx) => ({ step: s, stepNumber: idx + 1 }))
    .filter((x) => x.step.type === 'post_group' && (currentIdx === -1 || x.stepNumber - 1 < currentIdx));
});

const seedingLinkPreview = computed(() => {
  const raw = (props.step.config.seedingLinkUrl || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 't.me' && host !== 'telegram.me' && host !== 'telegram.dog') {
      return { valid: false, isPrivate: false, label: 'Link không thuộc t.me / telegram.me' };
    }
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length === 1 && parts[0].startsWith('+') && parts[0].length > 2) {
      return { valid: true, isPrivate: false, label: 'Link mời nhóm riêng · Tự tương tác bài mới nhất' };
    }
    if (parts.length >= 2 && parts[0].toLowerCase() === 'joinchat' && parts[1].length > 2) {
      return { valid: true, isPrivate: false, label: 'Link mời nhóm riêng · Tự tương tác bài mới nhất' };
    }
    if (parts[0] === 'c' && parts.length >= 3 && /^\d+$/.test(parts[1])) {
      return {
        valid: true,
        isPrivate: true,
        label: `Nhóm/Kênh riêng -100${parts[1]} · Bài #${parts[parts.length - 1]}`,
      };
    }
    if (parts.length === 1 && /^[a-zA-Z0-9_]{3,}$/.test(parts[0].replace(/^@/, ''))) {
      return { valid: true, isPrivate: false, label: `@${parts[0].replace(/^@/, '')} · Tự tương tác bài mới nhất` };
    }
    if (parts.length >= 3 && parts[1] === 's' && /^\d+$/.test(parts[2])) {
      return { valid: true, isPrivate: false, label: `Story @${parts[0]} #${parts[2]}` };
    }
    if (parts.length >= 2 && /^\d+$/.test(parts[parts.length - 1])) {
      return { valid: true, isPrivate: false, label: `@${parts[0]} · Bài #${parts[parts.length - 1]}` };
    }
    return { valid: false, isPrivate: false, label: 'Định dạng link Telegram chưa hợp lệ' };
  } catch {
    return { valid: false, isPrivate: false, label: 'URL chưa hợp lệ' };
  }
});

function toggleSeedingEmoji(em: string) {
  if (!Array.isArray(props.step.config.seedingReactionEmojis)) {
    props.step.config.seedingReactionEmojis = ['👍', '❤️', '🔥'];
  }
  const list = props.step.config.seedingReactionEmojis;
  if (list.includes(em)) {
    if (list.length > 1) {
      props.step.config.seedingReactionEmojis = list.filter((e) => e !== em);
    }
  } else {
    props.step.config.seedingReactionEmojis = [...list, em];
  }
}

/* ==================== PROFILE AVATAR PICKER ==================== */
async function handleAvatarPick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !file.type.startsWith('image/')) return;
  uploading.value = true;
  try {
    const uploaded = await uploadMediaFiles([file]);
    if (uploaded[0]) {
      props.step.config.avatarMedia = uploaded[0];
      toast.success('Đã gắn ảnh đại diện mới cho bước cập nhật hồ sơ.');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

/* ==================== SHARED PHOTO TOOLKIT HANDLERS ==================== */
function openToolkitForUrl(
  url: string,
  fileName: string,
  purpose: typeof editorState.value.purpose,
  opts?: { index?: number; accountId?: string }
) {
  if (!url) return;
  editorState.value = {
    open: true,
    imageUrl: url,
    fileName,
    purpose,
    targetIndex: opts?.index,
    targetAccountId: opts?.accountId,
  };
}

async function handleToolkitSave(editedFile: File) {
  const st = editorState.value;
  editorState.value.open = false;

  // If editing a local Story draft image, reload straight into the 9:16 drag preview
  if (st.purpose === 'story_shared' && localStoryImgFile.value) {
    const objUrl = URL.createObjectURL(editedFile);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không đọc được ảnh đã sửa.'));
      el.src = objUrl;
    });
    clearLocalStoryDraft();
    localStoryImgEl = img;
    localStoryImgFile.value = editedFile;
    localStoryImgUrl.value = objUrl;
    localStoryImgDims.value = { w: img.naturalWidth, h: img.naturalHeight };
    await nextTick();
    renderStoryCanvas(storyPreviewCanvasRef.value, img);
    toast.success('Đã áp dụng chỉnh sửa ảnh Story!');
    return;
  }

  uploading.value = true;
  try {
    const uploaded = await uploadMediaFiles([editedFile]);
    const att = uploaded[0];
    if (!att) return;
    if (st.purpose === 'story_pool' && typeof st.targetIndex === 'number') {
      const arr = props.step.config.storyMediaPool || [];
      if (arr[st.targetIndex]) arr[st.targetIndex] = att;
    } else if (st.purpose === 'story_account' && st.targetAccountId) {
      if (!props.step.config.storyPerAccountContent) props.step.config.storyPerAccountContent = {};
      const prev = props.step.config.storyPerAccountContent[st.targetAccountId] || {};
      props.step.config.storyPerAccountContent[st.targetAccountId] = { ...prev, media: att };
    } else if (st.purpose === 'avatar') {
      props.step.config.avatarMedia = att;
    } else {
      props.step.config.storyMedia = att;
    }
    toast.success('Đã lưu ảnh chỉnh sửa từ Toolkit!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

/* ==================== WAIT MODE ==================== */
const waitMode = computed<'fixed' | 'range' | 'clock'>({
  get: () => {
    if (props.step.config.waitUntilTime) return 'clock';
    if (Number(props.step.config.waitMinMinutes) > 0 && Number(props.step.config.waitMaxMinutes) > 0) {
      return 'range';
    }
    return 'fixed';
  },
  set: (mode) => {
    if (mode === 'clock') {
      props.step.config.waitUntilTime = props.step.config.waitUntilTime || '09:00';
      props.step.config.waitMinMinutes = undefined;
      props.step.config.waitMaxMinutes = undefined;
    } else if (mode === 'range') {
      props.step.config.waitUntilTime = '';
      props.step.config.waitMinMinutes = props.step.config.waitMinMinutes || 20;
      props.step.config.waitMaxMinutes = props.step.config.waitMaxMinutes || 45;
    } else {
      props.step.config.waitUntilTime = '';
      props.step.config.waitMinMinutes = undefined;
      props.step.config.waitMaxMinutes = undefined;
      props.step.config.waitMinutes = props.step.config.waitMinutes || 30;
    }
  },
});

function updateLinesField(
  field: 'postTargetChats' | 'seedingComments' | 'sopChecklist',
  raw: string
) {
  props.step.config[field] = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function mediaSrc(att?: MediaAttachment | null): string {
  if (!att?.filename || !idToken.value) return '';
  return buildUploadedMediaUrl(att.filename, idToken.value);
}

onMounted(async () => {
  try {
    idToken.value = await getAuthIdToken(false);
  } catch {
    // ignore
  }
});

onBeforeUnmount(() => {
  clearLocalStoryDraft();
});

defineExpose({
  flushPendingStoryFrame: commitLocalStoryFrame,
});
</script>

<template>
  <div
    :class="
      step.type === 'post_group'
        ? 'flex min-h-[620px] flex-1 flex-col overflow-hidden text-xs lg:min-h-0'
        : 'space-y-3 text-xs'
    "
  >
    <!-- 1. HEALTH CHECK -->
    <div v-if="step.type === 'health_check'" class="space-y-2 text-slate-300">
      <label class="flex cursor-pointer items-center gap-2">
        <input v-model="step.config.autoPauseOnRestrict" type="checkbox" class="rounded" />
        <span>Tự động tạm dừng kịch bản acc này nếu @SpamBot báo hạn chế</span>
      </label>
      <p class="text-[11px] text-slate-500">
        Bước này đồng thời tự đồng bộ trạng thái Thường/Premium mới nhất từ Telegram.
      </p>
    </div>

    <!-- 2. WARM UP -->
    <div v-else-if="step.type === 'warm_up'" class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
      <div>
        <label class="mb-1 block text-[11px] text-slate-400">Số hội thoại đọc tin</label>
        <input
          v-model.number="step.config.warmUpReadDialogsCount"
          type="number"
          min="0"
          max="10"
          class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
        />
      </div>
      <div>
        <label class="mb-1 block text-[11px] text-slate-400">Số Story xem</label>
        <input
          v-model.number="step.config.warmUpViewStoriesCount"
          type="number"
          min="0"
          max="10"
          class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
        />
      </div>
      <label class="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-slate-300">
        <input v-model="step.config.warmUpReactStories" type="checkbox" class="rounded" />
        <span>Thả ❤️ nhẹ 1–2 Story</span>
      </label>
    </div>

    <!-- 3. UPDATE PROFILE (Full: Avatar + Name + @Username + Bio) -->
    <div v-else-if="step.type === 'update_profile'" class="space-y-2.5">
      <div class="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
        <div class="relative h-12 w-12 shrink-0 overflow-hidden rounded-full border border-slate-700 bg-slate-950 flex items-center justify-center">
          <img
            v-if="step.config.avatarMedia && mediaSrc(step.config.avatarMedia)"
            :src="mediaSrc(step.config.avatarMedia)"
            class="h-full w-full object-cover"
            alt=""
          />
          <ImagePlus v-else class="h-5 w-5 text-slate-500" />
        </div>
        <div class="min-w-0 flex-1 space-y-1">
          <p class="text-[11px] font-semibold text-slate-200">
            Ảnh đại diện mới (tuỳ chọn)
          </p>
          <div class="flex flex-wrap items-center gap-1.5">
            <label class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:border-sky-400">
              <Upload class="h-3 w-3" />
              <span>{{ step.config.avatarMedia ? 'Đổi ảnh' : 'Chọn Avatar' }}</span>
              <input type="file" accept="image/*" class="hidden" @change="handleAvatarPick" />
            </label>
            <button
              v-if="step.config.avatarMedia && mediaSrc(step.config.avatarMedia)"
              type="button"
              class="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25"
              @click="openToolkitForUrl(mediaSrc(step.config.avatarMedia), step.config.avatarMedia.originalName, 'avatar')"
            >
              <SlidersHorizontal class="h-3 w-3" />
              <span>Sửa ảnh</span>
            </button>
            <button
              v-if="step.config.avatarMedia"
              type="button"
              class="rounded-lg px-2 py-1 text-[11px] text-rose-400 hover:bg-rose-500/10"
              @click="step.config.avatarMedia = null"
            >
              Xoá
            </button>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input
          v-model="step.config.firstName"
          type="text"
          placeholder="First Name (để trống = giữ nguyên)"
          class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
        />
        <input
          v-model="step.config.lastName"
          type="text"
          placeholder="Last Name"
          class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
        />
        <input
          v-model="step.config.username"
          type="text"
          placeholder="@username mới (để trống = giữ nguyên)"
          class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
        />
        <input
          v-model="step.config.bio"
          type="text"
          placeholder="Bio mới (hỗ trợ {Spintax})"
          class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
        />
      </div>
    </div>

    <!-- 4. POST STORY (FULL StoriesView PARITY: 3 modes + 9:16 drag preview + Toolkit + all options) -->
    <div v-else-if="step.type === 'post_story'" class="space-y-3">
      <!-- 3 Content Modes (hidden when editing a single account's live run) -->
      <div
        v-if="!scopedAccountId"
        class="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1 text-[11px] font-semibold"
      >
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="storyContentMode === 'shared' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
          @click="storyContentMode = 'shared'"
        >
          <Layers class="h-3.5 w-3.5" />
          <span>Chung 1 ảnh</span>
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="storyContentMode === 'pool' ? 'bg-fuchsia-500 text-white' : 'text-slate-400 hover:text-white'"
          @click="storyContentMode = 'pool'"
        >
          <Images class="h-3.5 w-3.5" />
          <span>Kho xoay ({{ (step.config.storyMediaPool || []).length }})</span>
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="storyContentMode === 'per_account' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'"
          @click="storyContentMode = 'per_account'"
        >
          <UserCheck class="h-3.5 w-3.5" />
          <span>Riêng từng acc</span>
        </button>
      </div>

      <!-- Pool Strip -->
      <div
        v-if="storyContentMode === 'pool'"
        class="space-y-2 rounded-xl border border-fuchsia-500/30 bg-fuchsia-950/15 p-2.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <select
            :value="step.config.storyPoolStrategy || 'round_robin'"
            class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
            @change="step.config.storyPoolStrategy = ($event.target as HTMLSelectElement).value as StoryPoolStrategy"
          >
            <option value="round_robin">Chia lần lượt từng acc</option>
            <option value="random">Ngẫu nhiên</option>
          </select>
          <label class="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-fuchsia-500 px-2.5 py-1 font-bold text-white hover:bg-fuchsia-400">
            <Plus class="h-3 w-3" />
            <span>Thêm nhiều ảnh/video</span>
            <input type="file" accept="image/*,video/*" multiple class="hidden" @change="handleStoryFilePick($event, true)" />
          </label>
        </div>

        <div v-if="(step.config.storyMediaPool || []).length > 0" class="flex gap-2 overflow-x-auto pb-1">
          <div
            v-for="(att, pIdx) in step.config.storyMediaPool || []"
            :key="att.id"
            class="relative h-16 w-11 shrink-0 cursor-pointer overflow-hidden rounded-lg border-2"
            :class="storyPoolSelectedIdx === pIdx ? 'border-fuchsia-400' : 'border-slate-700 opacity-80'"
            @click="storyPoolSelectedIdx = pIdx"
          >
            <img v-if="att.kind === 'photo' && mediaSrc(att)" :src="mediaSrc(att)" class="h-full w-full object-cover" alt="" />
            <div v-else class="flex h-full w-full items-center justify-center bg-slate-950 text-sky-400">
              <Film class="h-4 w-4" />
            </div>
            <button
              type="button"
              class="absolute top-0.5 right-0.5 rounded-full bg-black/80 p-0.5 text-white hover:bg-rose-500"
              @click.stop="step.config.storyMediaPool?.splice(pIdx, 1)"
            >
              <X class="h-2.5 w-2.5" />
            </button>
          </div>
        </div>
      </div>

      <!-- Per-Account Strip -->
      <div
        v-else-if="storyContentMode === 'per_account'"
        class="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-2.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span class="font-semibold text-emerald-200">Chọn acc để gắn ảnh &amp; caption riêng:</span>
          <label class="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 font-bold text-slate-950 hover:bg-emerald-400">
            <Plus class="h-3 w-3" />
            <span>Gán nhanh nhiều ảnh</span>
            <input type="file" accept="image/*,video/*" multiple class="hidden" @change="handleStoryFilePick($event, true)" />
          </label>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="acc in accountsStore.orderedAccounts"
            :key="acc.id"
            type="button"
            class="flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition"
            :class="
              storyEditingAccountId === acc.id
                ? 'border-sky-400 bg-sky-500/20 text-white'
                : 'border-slate-800 bg-slate-950/70 text-slate-300'
            "
            @click="storyEditingAccountId = acc.id"
          >
            <span class="max-w-[100px] truncate">{{ acc.nick }}</span>
            <CheckCircle2
              v-if="step.config.storyPerAccountContent?.[acc.id]?.media?.filename"
              class="h-3 w-3 text-emerald-400"
            />
          </button>
        </div>
      </div>

      <!-- Story Media Preview + Fields -->
      <div class="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <!-- Left: 9:16 Live Preview & Frame Controls -->
        <div class="space-y-2.5 lg:col-span-5">
          <div class="relative mx-auto aspect-[9/16] w-full max-w-[240px] overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 shadow-xl">
            <!-- Local drag-to-frame Canvas -->
            <template v-if="localStoryImgFile">
              <canvas
                ref="storyPreviewCanvasRef"
                width="360"
                height="640"
                class="block h-full w-full select-none"
                :class="storyFrameMode !== 'original' ? (isDraggingStory ? 'cursor-grabbing' : 'cursor-grab') : ''"
                style="touch-action: none"
                @pointerdown="handleStoryPointerDown"
                @pointermove="handleStoryPointerMove"
                @pointerup="handleStoryPointerUp"
                @pointercancel="handleStoryPointerUp"
                @wheel.prevent="handleStoryWheel"
                @dblclick="resetStoryFrame"
              />
              <div class="absolute top-1.5 right-1.5 flex gap-1">
                <button
                  type="button"
                  class="rounded-full bg-sky-500 p-1 text-white"
                  title="Mở bộ Toolkit sửa ảnh"
                  @click="openToolkitForUrl(localStoryImgUrl, localStoryImgFile.name, 'story_shared')"
                >
                  <SlidersHorizontal class="h-3 w-3" />
                </button>
                <button
                  type="button"
                  class="rounded-full bg-black/75 p-1 text-white hover:bg-rose-500"
                  @click="clearLocalStoryDraft"
                >
                  <X class="h-3 w-3" />
                </button>
              </div>
            </template>

            <!-- Already uploaded Story Media -->
            <template v-else-if="activeStoryMedia && mediaSrc(activeStoryMedia)">
              <video
                v-if="activeStoryMedia.kind === 'video'"
                :src="mediaSrc(activeStoryMedia)"
                class="h-full w-full object-contain bg-black"
                muted
                controls
              />
              <img v-else :src="mediaSrc(activeStoryMedia)" class="h-full w-full object-cover" alt="" />
              <div class="absolute top-1.5 right-1.5 flex gap-1">
                <button
                  v-if="activeStoryMedia.kind === 'photo'"
                  type="button"
                  class="rounded-full bg-sky-500 p-1 text-white"
                  title="Sửa ảnh bằng Toolkit"
                  @click="
                    openToolkitForUrl(
                      mediaSrc(activeStoryMedia),
                      activeStoryMedia.originalName,
                      storyContentMode === 'pool'
                        ? 'story_pool'
                        : storyContentMode === 'per_account'
                          ? 'story_account'
                          : 'story_shared',
                      { index: storyPoolSelectedIdx, accountId: storyEditingAccountId }
                    )
                  "
                >
                  <SlidersHorizontal class="h-3 w-3" />
                </button>
                <label class="cursor-pointer rounded-full bg-black/75 p-1 text-white hover:bg-sky-500" title="Đổi ảnh/video">
                  <Upload class="h-3 w-3" />
                  <input type="file" accept="image/*,video/*" class="hidden" @change="handleStoryFilePick($event, false)" />
                </label>
              </div>
            </template>

            <!-- Empty Upload Picker -->
            <label
              v-else
              class="flex h-full w-full cursor-pointer flex-col items-center justify-center p-3 text-center text-slate-400 hover:text-sky-300"
            >
              <Loader2 v-if="uploading" class="h-6 w-6 animate-spin text-sky-400" />
              <ImagePlus v-else class="h-7 w-7" />
              <span class="mt-2 text-[11px] font-semibold">Chọn ảnh / video</span>
              <span class="mt-0.5 text-[9.5px] text-slate-500">Mọi kích thước</span>
              <input type="file" accept="image/*,video/*" class="hidden" @change="handleStoryFilePick($event, false)" />
            </label>
          </div>

          <!-- Frame controls while framing a local image -->
          <div
            v-if="localStoryImgFile"
            class="mx-auto max-w-[240px] space-y-2 rounded-xl border border-sky-500/40 bg-slate-900 p-2.5 text-[11px]"
          >
            <div class="grid grid-cols-3 gap-0.5 rounded bg-slate-950 p-0.5 font-semibold">
              <button
                type="button"
                class="rounded py-0.5"
                :class="storyFrameMode === 'fit_blur' ? 'bg-sky-500 text-white' : 'text-slate-400'"
                @click="storyFrameMode = 'fit_blur'"
              >
                Vừa
              </button>
              <button
                type="button"
                class="rounded py-0.5"
                :class="storyFrameMode === 'cover' ? 'bg-sky-500 text-white' : 'text-slate-400'"
                @click="storyFrameMode = 'cover'"
              >
                Đầy
              </button>
              <button
                type="button"
                class="rounded py-0.5"
                :class="storyFrameMode === 'original' ? 'bg-sky-500 text-white' : 'text-slate-400'"
                @click="storyFrameMode = 'original'"
              >
                Gốc
              </button>
            </div>
            <div class="flex items-center justify-between text-[9.5px] text-slate-400">
              <span>Kéo tay để căn · Cuộn zoom</span>
              <button type="button" class="text-slate-400 hover:text-white" title="Đặt lại căn khung" @click="resetStoryFrame">
                <RotateCcw class="h-3 w-3" />
              </button>
            </div>
            <button
              type="button"
              :disabled="uploading"
              class="flex w-full items-center justify-center gap-1 rounded-lg bg-sky-500 py-1 text-[10.5px] font-bold text-white hover:bg-sky-400"
              @click="commitLocalStoryFrame"
            >
              <Loader2 v-if="uploading" class="h-3 w-3 animate-spin" />
              <span>Xác nhận khung ảnh</span>
            </button>
          </div>
        </div>

        <!-- Right: Caption & Options -->
        <div class="space-y-3 lg:col-span-7">
          <div>
            <div class="mb-1 flex items-center justify-between text-[11px]">
              <span class="font-semibold text-slate-300">
                Caption Story (HTML + Spintax <code class="text-sky-300">{A|B}</code>)
              </span>
              <span :class="storyCaptionPlainLen > 200 ? 'font-bold text-amber-400' : 'text-slate-500'">
                {{ storyCaptionPlainLen }}/200 (Thường)
              </span>
            </div>
            <textarea
              data-spin="many"
              data-spin-html
              v-model="activeStoryCaptionModel"
              rows="3"
              placeholder="{Chào cả nhà!|Ưu đãi hôm nay!} Nhắn mình tư vấn nhé."
              class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white outline-none focus:border-sky-500"
            />
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="mb-1 block text-[11px] text-slate-400">Quyền xem</label>
              <select
                v-model="step.config.storyPrivacy"
                class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-white"
              >
                <option value="all">Mọi người (Công khai)</option>
                <option value="contacts">Chỉ danh bạ</option>
                <option value="close_friends">Bạn thân</option>
              </select>
            </div>
            <div>
              <label class="mb-1 block text-[11px] text-slate-400">Thời hạn hiển thị</label>
              <select
                v-model.number="step.config.storyPeriodHours"
                class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-white"
              >
                <option :value="24">24 giờ (Thường &amp; Premium)</option>
                <option :value="6">6 giờ (Premium)</option>
                <option :value="12">12 giờ (Premium)</option>
                <option :value="48">48 giờ (Premium)</option>
              </select>
            </div>
          </div>

          <input
            v-model="activeStoryCtaModel"
            type="url"
            placeholder="Link nút CTA trên Story (tuỳ chọn, dành cho acc Premium)"
            class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
          />

          <div class="flex flex-wrap gap-4 text-slate-300">
            <label class="flex cursor-pointer items-center gap-1.5">
              <input v-model="step.config.storyPinned" type="checkbox" class="rounded" />
              <span>Ghim lên Profile</span>
            </label>
            <label class="flex cursor-pointer items-center gap-1.5">
              <input v-model="step.config.storyNoforwards" type="checkbox" class="rounded" />
              <span>Chống chụp / chuyển tiếp</span>
            </label>
          </div>
        </div>
      </div>
    </div>

    <!-- 5. POST GROUP (100% COMPOSER PARITY: TargetDialogList + TelegramEditor + TelegramPreview + Bài mẫu + Pacing) -->
    <div
      v-else-if="step.type === 'post_group'"
      class="flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-slate-950 lg:flex-row"
    >
      <!-- Mobile Top 3-Tab Switcher (mirrors ComposerView) -->
      <div class="shrink-0 border-b border-slate-800 bg-slate-900 px-3 py-2 lg:hidden">
        <div class="grid grid-cols-3 gap-1 rounded-xl bg-slate-950/90 p-1 text-[11px] font-semibold">
          <button
            type="button"
            class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
            :class="
              postMobileTab === 'targets'
                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
                : 'text-slate-400 active:text-slate-200'
            "
            @click="postMobileTab = 'targets'"
          >
            <Users class="h-3.5 w-3.5 shrink-0" />
            <span class="truncate">Nhóm ({{ postTotalTargetCount }})</span>
          </button>
          <button
            type="button"
            class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
            :class="
              postMobileTab === 'compose'
                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
                : 'text-slate-400 active:text-slate-200'
            "
            @click="postMobileTab = 'compose'"
          >
            <PenSquare class="h-3.5 w-3.5 shrink-0" />
            <span class="truncate">Soạn bài</span>
          </button>
          <button
            type="button"
            class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
            :class="
              postMobileTab === 'preview'
                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
                : 'text-slate-400 active:text-slate-200'
            "
            @click="postMobileTab = 'preview'"
          >
            <Eye class="h-3.5 w-3.5 shrink-0" />
            <span class="truncate">Xem trước</span>
          </button>
        </div>
      </div>

      <!-- Pane 1: Account Selector + Multi-Select TargetDialogList (exact Composer component) -->
      <div
        class="min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden border-slate-800/90 bg-slate-950 lg:flex lg:w-[295px] lg:flex-none lg:border-r xl:w-[325px]"
        :class="postMobileTab === 'targets' ? 'flex' : 'hidden lg:flex'"
      >
        <!-- Compact Account Switcher Bar (mirrors ComposerAccountRail) -->
        <div class="shrink-0 border-b border-slate-800/80 bg-slate-900/80 px-2.5 py-2">
          <div class="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <!-- Selected Targets Overview Pill -->
            <button
              type="button"
              class="flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition"
              :class="
                postSelectedAccountId === '__selected__'
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-800 bg-slate-950/80 text-slate-300 hover:border-slate-700 hover:text-white'
              "
              title="Xem tất cả nhóm đích đã chọn"
              @click="handleSelectPostAccount('__selected__')"
            >
              <CheckCircle2 class="h-3.5 w-3.5 text-sky-400" />
              <span>Đã chọn</span>
              <span
                v-if="postCampaignTargets.length > 0"
                class="rounded-full bg-sky-500 px-1.5 py-0.2 text-[9.5px] font-bold text-white"
              >
                {{ postCampaignTargets.length }}
              </span>
            </button>

            <!-- Account Pills -->
            <template v-if="!scopedAccountId">
              <button
                v-for="acc in accountsStore.orderedAccounts"
                :key="acc.id"
                type="button"
                class="flex shrink-0 items-center gap-1.5 rounded-xl border px-2 py-1 text-[11px] font-semibold transition"
                :class="
                  postSelectedAccountId === acc.id
                    ? 'border-sky-500/60 bg-slate-800 text-white'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700 hover:text-white'
                "
                :title="acc.nick"
                @click="handleSelectPostAccount(acc.id)"
              >
                <div class="relative shrink-0">
                  <TelegramAvatar
                    :account-id="acc.id"
                    entity-id="me"
                    :has-photo="acc.hasPhoto"
                    :name="acc.nick"
                    :fallback-color="acc.color"
                    size="xxs"
                  />
                  <span
                    class="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-1 ring-slate-950"
                    :class="acc.status === 'online' ? 'bg-emerald-400' : 'bg-slate-600'"
                  />
                </div>
                <span class="max-w-[82px] truncate">{{ acc.nick }}</span>
                <CheckCircle2
                  v-if="postContentModeModel === 'per_account' && accountHasCustomPostContent(acc.id)"
                  class="h-3 w-3 shrink-0 text-emerald-400"
                  title="Đã soạn nội dung bài riêng"
                />
                <span
                  v-if="postTargetCountByAccount[acc.id]"
                  class="rounded-full bg-sky-500 px-1.5 text-[9.5px] font-bold text-white"
                >
                  {{ postTargetCountByAccount[acc.id] }}
                </span>
              </button>
            </template>

            <button
              v-else-if="accountsStore.getAccountById(scopedAccountId)"
              type="button"
              class="flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition"
              :class="
                postSelectedAccountId === scopedAccountId
                  ? 'border-sky-500/60 bg-slate-800 text-white'
                  : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:text-white'
              "
              @click="handleSelectPostAccount(scopedAccountId)"
            >
              <TelegramAvatar
                :account-id="scopedAccountId"
                entity-id="me"
                :has-photo="accountsStore.getAccountById(scopedAccountId)?.hasPhoto"
                :name="accountsStore.getAccountById(scopedAccountId)?.nick || scopedAccountId"
                :fallback-color="accountsStore.getAccountById(scopedAccountId)?.color"
                size="xxs"
              />
              <span class="max-w-[120px] truncate">
                {{ accountsStore.getAccountById(scopedAccountId)?.nick }}
              </span>
            </button>
          </div>
        </div>

        <!-- Real Composer TargetDialogList (Sync, Paste List, Archive, Filters, Forum Topics) -->
        <TargetDialogList
          class="min-h-0 flex-1"
          :selected-account-id="postSelectedAccountId"
          :targets="postCampaignTargets"
          :embedded="true"
          @toggle-target="togglePostTarget"
          @add-targets="addPostTargets"
          @remove-target="removePostTarget"
          @clear-account-targets="clearPostAccountTargets"
          @clear-all-targets="clearAllPostTargets"
        />

        <!-- Playbook-Specific Scope & Manual @username Footer -->
        <div class="shrink-0 space-y-2 border-t border-slate-800/90 bg-slate-900/90 px-3 py-2 text-[11px]">
          <label
            v-if="!scopedAccountId && postContentModeModel !== 'per_account'"
            class="flex cursor-pointer items-center justify-between gap-2 text-slate-300"
            title="Bật để mọi tài khoản chạy kịch bản này đều đăng vào toàn bộ các nhóm đã tích, không phân biệt chọn từ nick nào."
          >
            <span class="flex items-center gap-1.5">
              <input v-model="postApplyAllAccountsModel" type="checkbox" class="rounded accent-sky-500" />
              <span class="font-medium">Áp chung mọi acc khi chạy</span>
            </span>
            <span
              class="rounded px-1.5 py-0.5 text-[9.5px] font-semibold"
              :class="postApplyAllAccountsModel ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'"
            >
              {{ postApplyAllAccountsModel ? 'Toàn dàn' : 'Theo từng nick' }}
            </span>
          </label>

          <div>
            <button
              type="button"
              class="flex w-full items-center justify-between text-left text-[10.5px] font-semibold text-slate-400 hover:text-sky-300"
              @click="postShowManualChats = !postShowManualChats"
            >
              <span>
                Nhập thêm @username / chatId thủ công
                <span v-if="postManualTargetCount > 0" class="ml-1 text-sky-400">
                  ({{ postManualTargetCount }})
                </span>
              </span>
              <ChevronDown
                class="h-3.5 w-3.5 transition-transform"
                :class="postShowManualChats ? 'rotate-180' : ''"
              />
            </button>
            <textarea
              v-if="postShowManualChats"
              v-model="postManualChatsLinesModel"
              rows="2"
              placeholder="@ten_nhom_cong_khai&#10;-1001234567890"
              class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <!-- Mobile Sticky Next Step Bar on Targets Tab -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-3.5 py-2 lg:hidden">
          <span class="text-xs font-medium text-slate-300">
            Đã chọn <b class="text-sky-300">{{ postTotalTargetCount }} đích</b>
            <span v-if="postUniqueAccountCount > 0" class="text-slate-500"> ({{ postUniqueAccountCount }} nick)</span>
          </span>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-1.5 text-xs font-bold text-white shadow active:bg-sky-400"
            @click="postMobileTab = 'compose'"
          >
            <span>Tiếp tục soạn bài</span>
            <ArrowRight class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <!-- Pane 2: Main Compose Workspace (mirrors ComposerView Pane 3) -->
      <section
        class="min-h-0 min-w-0 flex-1 flex-col bg-slate-950 lg:flex lg:h-full"
        :class="postMobileTab === 'targets' ? 'hidden lg:flex' : 'flex'"
      >
        <!-- Top Header Bar -->
        <header
          class="shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3.5 py-2.5 lg:flex lg:gap-3 lg:px-4"
          :class="postMobileTab === 'preview' ? 'hidden lg:flex' : 'flex'"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <TelegramAvatar
              v-if="postPreviewSender"
              :account-id="postPreviewSender.id"
              entity-id="me"
              :has-photo="postPreviewSender.hasPhoto"
              :name="postPreviewSender.nick"
              :fallback-color="postPreviewSender.color"
              size="sm"
            />
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <h4 class="truncate text-xs font-bold text-white sm:text-sm">Soạn &amp; Đăng bài nhóm</h4>
                <button
                  type="button"
                  class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold transition"
                  :class="
                    postTotalTargetCount > 0
                      ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/25'
                      : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                  "
                  title="Xem danh sách nhóm đích đã chọn"
                  @click="handleSelectPostAccount('__selected__'); postMobileTab = 'targets'"
                >
                  {{
                    postTotalTargetCount > 0
                      ? `${postTotalTargetCount} đích${postUniqueAccountCount > 0 ? ` · ${postUniqueAccountCount} nick` : ''}`
                      : 'Chưa chọn nhóm đích'
                  }}
                </button>
                <span
                  class="hidden shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold sm:inline-flex"
                  :class="
                    postDispatchModeModel === 'native_schedule'
                      ? 'bg-indigo-500/15 text-indigo-300'
                      : postDispatchModeModel === 'recurring_campaign'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                  "
                >
                  {{
                    postDispatchModeModel === 'native_schedule'
                      ? 'Telegram Native'
                      : postDispatchModeModel === 'recurring_campaign'
                        ? 'Lịch lặp / Đa nhóm'
                        : 'Đăng ngay'
                  }}
                </span>
                <span
                  v-if="postApplyAllAccountsModel && !scopedAccountId"
                  class="hidden shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline-flex"
                >
                  Áp chung mọi acc
                </span>
              </div>
              <p class="hidden truncate text-[10.5px] text-slate-400 xl:block">
                Soạn chuẩn MTProto · dán ảnh Ctrl+V hoặc kéo thả Album tối đa 10 tệp · hỗ trợ {Spintax} &amp; {group_name}
              </p>
            </div>
          </div>

          <!-- Header Actions Toolbar (exact ComposerView toolbar) -->
          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              class="hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition lg:flex"
              :class="
                postInspectorTab === 'templates' && (postInspectorOpen || postMobileInspectorOpen)
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                  : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
              "
              @click="openPostInspectorTab('templates')"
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
                postShowSaveTemplate
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                  : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
              "
              @click="postShowSaveTemplate = !postShowSaveTemplate"
            >
              <BookmarkPlus class="h-3.5 w-3.5 text-sky-400" />
              <span>Lưu mẫu</span>
            </button>

            <button
              type="button"
              class="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-35"
              title="Xoá nháp hiện tại"
              :disabled="!postHtmlModel.trim() && postAttachmentsModel.length === 0"
              @click="resetPostDraft"
            >
              <RotateCcw class="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              class="hidden items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition lg:flex"
              :class="
                postInspectorOpen
                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20'
                  : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
              "
              :title="postInspectorOpen ? 'Ẩn khung Xem trước / Bài mẫu' : 'Hiện khung Xem trước / Bài mẫu'"
              @click="togglePostInspector"
            >
              <PanelRightClose v-if="postInspectorOpen" class="hidden h-4 w-4 2xl:block" />
              <PanelRightOpen v-else class="hidden h-4 w-4 2xl:block" />
              <Eye class="h-3.5 w-3.5 2xl:hidden" />
              <span class="hidden sm:inline">Xem trước</span>
            </button>
          </div>
        </header>

        <!-- Shared vs Per-Account Content Mode Bar (hidden when editing a single live account run) -->
        <div
          v-if="!scopedAccountId"
          class="shrink-0 space-y-2 border-b border-slate-800 bg-slate-900/75 px-3.5 py-2 lg:px-4"
          :class="postMobileTab === 'preview' ? 'hidden lg:block' : 'block'"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                class="flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition"
                :class="
                  postContentModeModel === 'shared'
                    ? 'bg-sky-500 text-white'
                    : 'text-slate-400 hover:text-white'
                "
                @click="postContentModeModel = 'shared'"
              >
                <Layers class="h-3.5 w-3.5" />
                <span>Chung 1 bài</span>
              </button>
              <button
                type="button"
                class="flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition"
                :class="
                  postContentModeModel === 'per_account'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                "
                @click="postContentModeModel = 'per_account'"
              >
                <UserCheck class="h-3.5 w-3.5" />
                <span>Riêng từng nick ({{ postConfiguredAccountsCount }})</span>
              </button>
            </div>

            <div
              v-if="postContentModeModel === 'per_account'"
              class="flex flex-wrap items-center gap-1.5 text-[11px]"
            >
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 font-semibold text-sky-300 hover:border-sky-500/60"
                title="Sao chép nội dung, media và lịch hẹn từ bản Chung vào nick đang chọn"
                @click="copySharedPostToEditingAccount"
              >
                <Copy class="h-3 w-3" />
                <span>Chép từ bài chung</span>
              </button>
              <button
                v-if="accountHasCustomPostContent(postEditingAccountId)"
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-1 font-semibold text-rose-300 hover:bg-rose-500/20"
                @click="clearEditingAccountPost"
              >
                <Trash2 class="h-3 w-3" />
                <span>Xoá bản riêng</span>
              </button>
              <select
                v-model="postPerAccountFallbackModel"
                class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[10.5px] text-slate-200 outline-none focus:border-emerald-500"
                title="Hành vi cho những nick chưa soạn nội dung riêng"
              >
                <option value="shared">Nick chưa soạn riêng: Dùng bài chung</option>
                <option value="skip">Nick chưa soạn riêng: Tự bỏ qua</option>
              </select>
            </div>
          </div>

          <!-- Per-Account Active Editing Banner -->
          <div
            v-if="isEditingPerAccountPost"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-3 py-1.5 text-[11px]"
          >
            <div class="flex min-w-0 items-center gap-2">
              <TelegramAvatar
                :account-id="postEditingAccountId"
                entity-id="me"
                :has-photo="accountsStore.getAccountById(postEditingAccountId)?.hasPhoto"
                :name="accountsStore.getAccountById(postEditingAccountId)?.nick || postEditingAccountId"
                :fallback-color="accountsStore.getAccountById(postEditingAccountId)?.color"
                size="xxs"
              />
              <span class="truncate text-emerald-200">
                Đang soạn bài &amp; lịch riêng cho nick
                <strong class="text-white">{{ accountsStore.getAccountById(postEditingAccountId)?.nick }}</strong>
              </span>
              <span
                class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                :class="
                  accountHasCustomPostContent(postEditingAccountId)
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                "
              >
                {{ accountHasCustomPostContent(postEditingAccountId) ? 'Đã có bài riêng' : 'Chưa soạn riêng' }}
              </span>
            </div>
            <span class="text-[10.5px] text-slate-400">
              Chọn nick khác ở thanh nick bên trái để chuyển nhanh
            </span>
          </div>
        </div>

        <!-- Inline Save Template Drawer -->
        <div
          v-if="postShowSaveTemplate"
          class="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/95 px-4 py-2 text-xs"
        >
          <input
            v-model="postTemplateTitle"
            type="text"
            placeholder="Tên mẫu bài (VD: Menu trưa SA Kitchen)..."
            class="min-w-44 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
            @keydown.enter.prevent="savePostAsTemplate"
          />
          <input
            v-model="postTemplateCategory"
            type="text"
            placeholder="Danh mục"
            class="w-36 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
            @keydown.enter.prevent="savePostAsTemplate"
          />
          <button
            type="button"
            class="rounded-xl bg-sky-500 px-3.5 py-1.5 font-semibold text-white hover:bg-sky-400"
            @click="savePostAsTemplate"
          >
            Lưu mẫu
          </button>
          <button
            type="button"
            class="rounded-lg p-1 text-slate-400 hover:text-white"
            @click="postShowSaveTemplate = false"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Selected Targets Quick Strip (exact ComposerView strip) -->
        <div
          v-if="postCampaignTargets.length > 0"
          class="shrink-0 items-center gap-2 border-b border-slate-800/80 bg-slate-950/90 px-3.5 py-2 lg:flex lg:px-4"
          :class="postMobileTab === 'preview' ? 'hidden lg:flex' : 'flex'"
        >
          <span class="shrink-0 text-[11px] font-semibold text-slate-400">
            Gửi tới ({{ postCampaignTargets.length }}):
          </span>
          <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
            <div
              v-for="t in postCampaignTargets"
              :key="postTargetKey(t)"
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
                v-if="!scopedAccountId"
                class="max-w-20 truncate font-semibold"
                :style="{ color: accountsStore.getAccountById(t.accountId)?.color || '#38bdf8' }"
              >
                {{ accountsStore.getAccountById(t.accountId)?.nick }}
              </span>
              <span v-if="!scopedAccountId" class="text-slate-500">→</span>
              <span class="max-w-36 truncate text-slate-100">{{ t.chatTitle }}</span>
              <span v-if="t.topicTitle" class="inline-flex items-center text-sky-400">
                <Hash class="h-2.5 w-2.5" />{{ t.topicTitle }}
              </span>
              <button
                type="button"
                class="rounded-full p-0.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
                title="Gỡ đích này"
                @click="removePostTarget(t)"
              >
                <X class="h-3 w-3" />
              </button>
            </div>
          </div>
          <button
            type="button"
            class="shrink-0 text-[11px] font-medium text-slate-500 transition hover:text-rose-400"
            @click="clearAllPostTargets"
          >
            Xoá hết
          </button>
        </div>

        <!-- Main Body: Editor + Anti-Spam Pacing + Docked Right Inspector -->
        <div class="relative flex min-h-0 flex-1 overflow-hidden">
          <!-- Mobile Dedicated Preview & Templates Tab View (< lg) -->
          <div
            v-if="postMobileTab === 'preview'"
            class="flex min-h-0 flex-1 flex-col bg-slate-900/50 lg:hidden"
          >
            <div class="shrink-0 border-b border-slate-800 p-2.5">
              <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
                <button
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                  :class="postInspectorTab === 'preview' ? 'bg-slate-800 text-white shadow' : 'text-slate-400'"
                  @click="postInspectorTab = 'preview'"
                >
                  <Eye class="h-3.5 w-3.5 text-sky-400" />
                  <span>Xem trước Telegram</span>
                </button>
                <button
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                  :class="postInspectorTab === 'templates' ? 'bg-slate-800 text-white shadow' : 'text-slate-400'"
                  @click="postInspectorTab = 'templates'"
                >
                  <FileText class="h-3.5 w-3.5 text-sky-400" />
                  <span>Bài mẫu ({{ schedulesStore.templates.length }})</span>
                </button>
              </div>
            </div>

            <div v-if="postInspectorTab === 'preview'" class="min-h-0 flex-1">
              <TelegramPreview
                :html="postHtmlModel"
                :attachments="postAttachmentsModel"
                :sender-account-id="postPreviewSender?.id"
                :sender-name="postPreviewSender?.nick"
                :sender-color="postPreviewSender?.color"
                :sender-has-photo="postPreviewSender?.hasPhoto"
                :target-chat-id="postPrimaryTarget?.chatId"
                :target-title="postPrimaryTarget?.chatTitle"
                :target-topic="postPrimaryTarget?.topicTitle"
                :link-preview="postLinkPreviewModel"
                :silent="postSilentModel"
                :invert-media="postInvertMediaModel"
                :scheduled-label="postPreviewScheduleLabel"
                :full-height="true"
              />
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col">
              <div class="border-b border-slate-800 p-3">
                <div class="relative">
                  <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    v-model="postTemplateSearch"
                    type="text"
                    placeholder="Tìm kiếm bài mẫu..."
                    class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                  />
                </div>
              </div>
              <div class="flex-1 space-y-2 overflow-y-auto p-3">
                <div
                  v-if="postFilteredTemplates.length === 0"
                  class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500"
                >
                  <FileText class="mx-auto mb-2 h-7 w-7 opacity-40" />
                  <p class="font-medium text-slate-400">Chưa có bài mẫu nào</p>
                </div>
                <div
                  v-for="tpl in postFilteredTemplates"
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
                        @click="loadPostTemplate(tpl)"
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

          <!-- Center Scrollable TelegramEditor + Anti-Spam Pacing Card -->
          <div
            class="min-w-0 flex-1 overflow-y-auto p-3.5 lg:block lg:p-4"
            :class="postMobileTab === 'preview' ? 'hidden lg:block' : 'block'"
          >
            <div class="space-y-4">
              <!-- Exact Composer Rich Telegram Editor (WYSIWYG + Drag/Paste Album + Toolkit + Delivery Toggles) -->
              <TelegramEditor
                :key="postEditorRenderKey"
                v-model="postHtmlModel"
                v-model:attachments="postAttachmentsModel"
                v-model:link-preview="postLinkPreviewModel"
                v-model:silent="postSilentModel"
                v-model:invert-media="postInvertMediaModel"
                :is-premium="Boolean(postPreviewSender?.isPremium)"
              />

              <!-- Mode & Schedule Card (exact 3-Mode ComposerView parity) -->
              <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h2 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                    Chế độ đăng &amp; Hẹn giờ
                  </h2>
                  <span
                    v-if="postPreviewScheduleLabel"
                    class="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300"
                  >
                    <Clock class="h-3 w-3 shrink-0" />
                    <span>{{ postPreviewScheduleLabel }}</span>
                  </span>
                </div>

                <!-- 3-Mode Selector -->
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    class="flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs transition"
                    :class="
                      postDispatchModeModel === 'native_schedule'
                        ? 'border-sky-500 bg-sky-500/15 text-white ring-1 ring-inset ring-sky-500/30'
                        : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    "
                    @click="postDispatchModeModel = 'native_schedule'"
                  >
                    <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                      <Clock class="h-4 w-4" />
                    </div>
                    <div class="min-w-0">
                      <p class="truncate font-semibold">Telegram Native</p>
                      <p class="truncate text-[10px] opacity-80">Tắt máy bài vẫn tự lên</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    class="flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs transition"
                    :class="
                      postDispatchModeModel === 'recurring_campaign'
                        ? 'border-emerald-500 bg-emerald-500/15 text-white ring-1 ring-inset ring-emerald-500/30'
                        : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    "
                    @click="postDispatchModeModel = 'recurring_campaign'"
                  >
                    <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                      <Repeat class="h-4 w-4" />
                    </div>
                    <div class="min-w-0">
                      <p class="truncate font-semibold">Lịch lặp / Đa nhóm</p>
                      <p class="truncate text-[10px] opacity-80">Hàng ngày, tuần, giãn cách</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    class="flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs transition"
                    :class="
                      postDispatchModeModel === 'now'
                        ? 'border-amber-500 bg-amber-500/15 text-white ring-1 ring-inset ring-amber-500/30'
                        : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    "
                    @click="postDispatchModeModel = 'now'"
                  >
                    <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                      <Send class="h-4 w-4" />
                    </div>
                    <div class="min-w-0">
                      <p class="truncate font-semibold">Đăng ngay</p>
                      <p class="truncate text-[10px] opacity-80">Gửi tức thì khi tới bước</p>
                    </div>
                  </button>
                </div>

                <!-- Sub-form 1: Native Schedule (Single OR Batch Multi-Slot) -->
                <div v-if="postDispatchModeModel === 'native_schedule'" class="space-y-3 text-xs">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="inline-flex rounded-xl bg-slate-950/90 p-1 text-[11px] font-semibold">
                      <button
                        type="button"
                        class="flex items-center gap-1.5 rounded-lg px-3 py-1 transition"
                        :class="
                          postNativeSubModeModel === 'single'
                            ? 'bg-slate-800 text-white shadow'
                            : 'text-slate-400 hover:text-slate-200'
                        "
                        @click="postNativeSubModeModel = 'single'"
                      >
                        <Clock class="h-3.5 w-3.5 text-sky-400" />
                        <span>1 khung giờ</span>
                      </button>
                      <button
                        type="button"
                        class="flex items-center gap-1.5 rounded-lg px-3 py-1 transition"
                        :class="
                          postNativeSubModeModel === 'batch'
                            ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-500/40'
                            : 'text-slate-400 hover:text-slate-200'
                        "
                        @click="postNativeSubModeModel = 'batch'"
                      >
                        <Layers class="h-3.5 w-3.5 text-sky-400" />
                        <span>Nhiều khung giờ (Nhiều ngày)</span>
                      </button>
                    </div>

                    <span
                      v-if="postNativeSubModeModel === 'batch'"
                      class="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25"
                    >
                      Không cần Premium · Tắt máy bài vẫn tự đăng
                    </span>
                  </div>

                  <!-- Native Mode A: Single Slot -->
                  <template v-if="postNativeSubModeModel === 'single'">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="mr-1 text-[11px] text-slate-400">Chọn nhanh:</span>
                      <button
                        v-for="p in postQuickNativePresets"
                        :key="p.id"
                        type="button"
                        class="rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-300"
                        @click="applyPostQuickNativeTime(p.id)"
                      >
                        {{ p.label }}
                      </button>
                    </div>

                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">
                          Ngày &amp; Giờ đăng (giờ máy tính của bạn)
                        </label>
                        <DateTimeInput24
                          v-model="postNativeDateTimeModel"
                          class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus-within:border-sky-500"
                        />
                      </div>
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">
                          Lặp lại Native Telegram (chỉ nick Premium)
                        </label>
                        <select
                          v-model.number="postNativeRepeatSecModel"
                          class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                        >
                          <option :value="0">Không lặp (chỉ đăng 1 lần)</option>
                          <option :value="86400">Mỗi 24 giờ (Native Premium)</option>
                          <option :value="604800">Mỗi 7 ngày (Native Premium)</option>
                        </select>
                      </div>
                    </div>
                  </template>

                  <!-- Native Mode B: Batch Multi-Slot / Multi-Day -->
                  <div v-else class="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                    <div class="space-y-2">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <label class="text-[11px] font-semibold text-slate-300">
                          1. Chọn các khung giờ trong ngày ({{ postBatchTimesModel.length }} giờ/ngày)
                        </label>
                        <div class="flex items-center gap-1.5">
                          <TimeInput24
                            v-model="postCustomBatchTime"
                            class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 focus-within:border-sky-500"
                          />
                          <button
                            type="button"
                            class="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25"
                            @click="addPostCustomBatchTime"
                          >
                            <Plus class="h-3 w-3" />
                            <span>Thêm giờ</span>
                          </button>
                        </div>
                      </div>

                      <div class="flex flex-wrap gap-1.5">
                        <button
                          v-for="t in postBatchPresetTimes"
                          :key="t"
                          type="button"
                          class="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                          :class="
                            postBatchTimesModel.includes(t)
                              ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                          "
                          @click="togglePostBatchTime(t)"
                        >
                          {{ t }}
                        </button>

                        <button
                          v-for="ct in postBatchTimesModel.filter((x) => !(postBatchPresetTimes as readonly string[]).includes(x))"
                          :key="ct"
                          type="button"
                          class="inline-flex items-center gap-1 rounded-lg border border-indigo-400/60 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-200"
                          title="Bấm để bỏ khung giờ tuỳ chỉnh này"
                          @click="togglePostBatchTime(ct)"
                        >
                          <span>{{ ct }}</span>
                          <X class="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Từ ngày</label>
                        <input
                          v-model="postBatchStartDateModel"
                          type="date"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                        />
                      </div>
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Số ngày đẩy trước</label>
                        <input
                          v-model.number="postBatchDaysCountModel"
                          type="number"
                          min="1"
                          max="30"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                        />
                      </div>
                      <div>
                        <label class="mb-1 block text-[11px] text-slate-400">Lệch giờ tự nhiên</label>
                        <select
                          v-model.number="postBatchJitterMinModel"
                          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                        >
                          <option :value="0">Đúng giờ chính xác (0 phút)</option>
                          <option :value="2">Ngẫu nhiên ± 2 phút</option>
                          <option :value="5">Ngẫu nhiên ± 5 phút</option>
                          <option :value="10">Ngẫu nhiên ± 10 phút</option>
                        </select>
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="mr-1 text-[11px] text-slate-400">Nhanh:</span>
                      <button
                        v-for="dp in postBatchDayPresets"
                        :key="dp.days"
                        type="button"
                        class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                        :class="
                          postBatchDaysCountModel === dp.days
                            ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                        "
                        @click="postBatchDaysCountModel = dp.days"
                      >
                        {{ dp.label }}
                      </button>
                    </div>

                    <div class="space-y-2 border-t border-slate-800/80 pt-2.5">
                      <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span class="text-slate-300">
                          Sẽ đẩy <b class="text-sky-300">{{ postGeneratedBatchSlots.length }} khung giờ</b>
                          <template v-if="postTotalTargetCount > 0">
                            × <b class="text-white">{{ postTotalTargetCount }} nhóm</b> =
                            <b class="text-emerald-300">{{ postTotalBatchNativeJobs }} bài</b> lên Scheduled Messages
                          </template>
                        </span>
                        <button
                          v-if="postExcludedSlotKeysModel.length > 0"
                          type="button"
                          class="text-sky-400 hover:underline"
                          @click="restorePostExcludedSlots"
                        >
                          Khôi phục {{ postExcludedSlotKeysModel.length }} khung giờ đã ẩn
                        </button>
                      </div>

                      <p
                        v-if="postGeneratedBatchSlots.length > 90"
                        class="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300"
                      >
                        <AlertCircle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>Telegram giới hạn tối đa <b>100 bài hẹn giờ</b> trên mỗi nhóm. Bạn đang chọn {{ postGeneratedBatchSlots.length }} khung giờ/nhóm.</span>
                      </p>

                      <div
                        v-if="postGeneratedBatchSlots.length === 0"
                        class="rounded-lg border border-dashed border-slate-800 py-3 text-center text-[11px] text-slate-500"
                      >
                        Chưa có khung giờ nào trong tương lai (các giờ đã qua hôm nay tự động được bỏ qua).
                      </div>

                      <div v-else class="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pr-1">
                        <span
                          v-for="slot in postGeneratedBatchSlots"
                          :key="slot.key"
                          class="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-0.5 font-mono text-[10.5px] text-slate-200"
                        >
                          <span>{{ slot.label }}</span>
                          <button
                            type="button"
                            class="text-slate-500 hover:text-rose-400"
                            title="Bỏ khung giờ này"
                            @click="excludePostBatchSlot(slot.key)"
                          >
                            <X class="h-3 w-3" />
                          </button>
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Sub-form 2: Recurring / Multi-group Campaign -->
                <div v-if="postDispatchModeModel === 'recurring_campaign'" class="space-y-3 text-xs">
                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Tên lịch hẹn</label>
                      <input
                        v-model="postCampaignNameModel"
                        type="text"
                        placeholder="VD: Đăng menu sáng các nhóm chợ"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Kiểu lịch</label>
                      <select
                        v-model="postRecurringTypeModel"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      >
                        <option value="daily">Lặp hàng ngày theo khung giờ</option>
                        <option value="weekly">Lặp theo thứ trong tuần</option>
                        <option value="interval">Lặp định kỳ mỗi X phút</option>
                        <option value="once_multi">Hẹn 1 lần (nhiều nhóm có giãn cách)</option>
                      </select>
                    </div>
                  </div>

                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div v-if="postRecurringTypeModel === 'daily' || postRecurringTypeModel === 'weekly'">
                      <label class="mb-1 block text-[11px] text-slate-400">Giờ đăng (VN UTC+7)</label>
                      <TimeInput24
                        v-model="postTimeOfDayModel"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus-within:border-sky-500"
                      />
                    </div>
                    <div v-else-if="postRecurringTypeModel === 'interval'">
                      <label class="mb-1 block text-[11px] text-slate-400">Lặp lại mỗi (phút)</label>
                      <input
                        v-model.number="postIntervalMinutesModel"
                        type="number"
                        min="5"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>
                    <div v-else>
                      <label class="mb-1 block text-[11px] text-slate-400">Ngày &amp; Giờ chạy</label>
                      <DateTimeInput24
                        v-model="postOnceMultiDateTimeModel"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus-within:border-sky-500"
                      />
                    </div>

                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Giãn cách tối thiểu (giây)</label>
                      <input
                        v-model.number="postDelayMinModel"
                        type="number"
                        min="2"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Giãn cách tối đa (giây)</label>
                      <input
                        v-model.number="postDelayMaxModel"
                        type="number"
                        min="2"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  <div v-if="postRecurringTypeModel === 'weekly'">
                    <label class="mb-1.5 block text-[11px] text-slate-400">Chọn các ngày trong tuần</label>
                    <div class="flex flex-wrap gap-1.5">
                      <button
                        v-for="d in postWeekDays"
                        :key="d.val"
                        type="button"
                        class="rounded-lg px-3 py-1.5 font-semibold transition"
                        :class="
                          postDaysOfWeekModel.includes(d.val)
                            ? 'bg-sky-500 text-white shadow-sm shadow-sky-500/20'
                            : 'bg-slate-800 text-slate-400 hover:text-white'
                        "
                        @click="togglePostWeekDay(d.val)"
                      >
                        {{ d.label }}
                      </button>
                    </div>
                  </div>
                </div>

                <!-- Sub-form 3: Immediate Send with Anti-Spam Pacing Delay -->
                <div
                  v-if="postDispatchModeModel === 'now'"
                  class="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-300"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2 font-semibold text-white">
                      <Shield class="h-4 w-4 shrink-0 text-amber-400" />
                      <span>Giãn cách gửi giữa các nhóm (chống spam / FloodWait)</span>
                    </div>
                    <span
                      v-if="postEstimatedDurationLabel"
                      class="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-300"
                    >
                      {{ postEstimatedDurationLabel }}
                    </span>
                  </div>

                  <!-- Quick Anti-Spam Pacing Presets -->
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-0.5 text-[11px] text-slate-400">Mức sẵn:</span>
                    <button
                      v-for="p in postDelayPresets"
                      :key="p.label"
                      type="button"
                      class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                      :class="
                        postDelayMinModel === p.min && postDelayMaxModel === p.max
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      "
                      @click="postDelayMinModel = p.min; postDelayMaxModel = p.max"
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
                        v-model.number="postDelayMinModel"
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
                        v-model.number="postDelayMaxModel"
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
                      Khi bước này chạy cho <b class="text-slate-200">{{ postTotalTargetCount }} đích</b>, Worker tự mở rộng
                      <code class="text-sky-300">{Spintax|biến thể}</code> riêng cho từng nhóm và chờ ngẫu nhiên
                      <b class="text-amber-300">{{ postDelayMinModel }}–{{ Math.max(postDelayMinModel, postDelayMaxModel) }} giây</b> sau mỗi bài.
                    </span>
                  </p>
                </div>
              </div>
            </div>
          </div>

          <!-- Docked Right Inspector Panel (2xl+, exact ComposerView Inspector) -->
          <aside
            v-if="postInspectorOpen"
            class="hidden h-full w-[320px] shrink-0 flex-col border-l border-slate-800 bg-slate-900/50 2xl:flex"
          >
            <div class="shrink-0 border-b border-slate-800 p-2.5">
              <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
                <button
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                  :class="
                    postInspectorTab === 'preview'
                      ? 'bg-slate-800 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  "
                  @click="postInspectorTab = 'preview'"
                >
                  <Eye class="h-3.5 w-3.5 text-sky-400" />
                  <span>Xem trước</span>
                </button>
                <button
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                  :class="
                    postInspectorTab === 'templates'
                      ? 'bg-slate-800 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  "
                  @click="postInspectorTab = 'templates'"
                >
                  <FileText class="h-3.5 w-3.5 text-sky-400" />
                  <span>Bài mẫu ({{ schedulesStore.templates.length }})</span>
                </button>
              </div>
            </div>

            <div v-if="postInspectorTab === 'preview'" class="min-h-0 flex-1">
              <TelegramPreview
                :html="postHtmlModel"
                :attachments="postAttachmentsModel"
                :sender-account-id="postPreviewSender?.id"
                :sender-name="postPreviewSender?.nick"
                :sender-color="postPreviewSender?.color"
                :sender-has-photo="postPreviewSender?.hasPhoto"
                :target-chat-id="postPrimaryTarget?.chatId"
                :target-title="postPrimaryTarget?.chatTitle"
                :target-topic="postPrimaryTarget?.topicTitle"
                :link-preview="postLinkPreviewModel"
                :silent="postSilentModel"
                :invert-media="postInvertMediaModel"
                :scheduled-label="postPreviewScheduleLabel"
                :full-height="true"
              />
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col">
              <div class="border-b border-slate-800 p-3">
                <div class="relative">
                  <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    v-model="postTemplateSearch"
                    type="text"
                    placeholder="Tìm kiếm bài mẫu..."
                    class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                  />
                </div>
              </div>
              <div class="flex-1 space-y-2 overflow-y-auto p-3">
                <div
                  v-if="postFilteredTemplates.length === 0"
                  class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500"
                >
                  <FileText class="mx-auto mb-2 h-7 w-7 opacity-40" />
                  <p class="font-medium text-slate-400">Chưa có bài mẫu nào</p>
                  <p class="mt-1">Bấm <b>Lưu mẫu</b> ở thanh trên để lưu bài dùng lại nhiều lần.</p>
                </div>
                <div
                  v-for="tpl in postFilteredTemplates"
                  :key="tpl.id"
                  class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs transition hover:border-slate-700"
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
                        class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/25"
                        @click="loadPostTemplate(tpl)"
                      >
                        <Check class="h-3 w-3" />
                        <span>Dùng</span>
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

          <!-- Slide-Over Inspector Drawer (< 2xl) -->
          <div
            v-if="postMobileInspectorOpen"
            class="fixed inset-0 z-[60] flex justify-end bg-black/65 backdrop-blur-xs 2xl:hidden"
            @click.self="postMobileInspectorOpen = false"
          >
            <div class="flex h-full w-[380px] max-w-[92vw] flex-col border-l border-slate-700 bg-slate-900 shadow-2xl">
              <div class="flex items-center justify-between gap-2 border-b border-slate-800 p-2.5">
                <div class="grid flex-1 grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
                  <button
                    type="button"
                    class="rounded-lg py-1.5 transition"
                    :class="postInspectorTab === 'preview' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                    @click="postInspectorTab = 'preview'"
                  >
                    Xem trước
                  </button>
                  <button
                    type="button"
                    class="rounded-lg py-1.5 transition"
                    :class="postInspectorTab === 'templates' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                    @click="postInspectorTab = 'templates'"
                  >
                    Bài mẫu ({{ schedulesStore.templates.length }})
                  </button>
                </div>
                <button
                  type="button"
                  class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  @click="postMobileInspectorOpen = false"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>

              <div v-if="postInspectorTab === 'preview'" class="min-h-0 flex-1">
                <TelegramPreview
                  :html="postHtmlModel"
                  :attachments="postAttachmentsModel"
                  :sender-account-id="postPreviewSender?.id"
                  :sender-name="postPreviewSender?.nick"
                  :sender-color="postPreviewSender?.color"
                  :sender-has-photo="postPreviewSender?.hasPhoto"
                  :target-chat-id="postPrimaryTarget?.chatId"
                  :target-title="postPrimaryTarget?.chatTitle"
                  :target-topic="postPrimaryTarget?.topicTitle"
                  :link-preview="postLinkPreviewModel"
                  :silent="postSilentModel"
                  :invert-media="postInvertMediaModel"
                  :scheduled-label="postPreviewScheduleLabel"
                  :full-height="true"
                />
              </div>

              <div v-else class="flex min-h-0 flex-1 flex-col">
                <div class="border-b border-slate-800 p-3">
                  <div class="relative">
                    <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      v-model="postTemplateSearch"
                      type="text"
                      placeholder="Tìm kiếm bài mẫu..."
                      class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
                <div class="flex-1 space-y-2 overflow-y-auto p-3">
                  <div
                    v-if="postFilteredTemplates.length === 0"
                    class="py-10 text-center text-xs text-slate-500"
                  >
                    Chưa có bài mẫu nào.
                  </div>
                  <div
                    v-for="tpl in postFilteredTemplates"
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
                          @click="loadPostTemplate(tpl)"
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

        <!-- Bottom Status Footer (mirrors ComposerView footer) -->
        <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-3.5 py-2 lg:px-4">
          <div class="flex min-w-0 flex-wrap items-center gap-2.5 text-xs">
            <div v-if="postIsOverLimit" class="flex items-center gap-1.5 font-semibold text-rose-400">
              <AlertCircle class="h-4 w-4 shrink-0" />
              <span>Vượt quá giới hạn {{ postCharLimit }} ký tự ({{ postPlainLength }}/{{ postCharLimit }})</span>
            </div>
            <template v-else>
              <span
                class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                :class="
                  postTotalTargetCount > 0
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-amber-500/15 text-amber-300'
                "
              >
                <Check v-if="postTotalTargetCount > 0" class="h-3.5 w-3.5" />
                <AlertCircle v-else class="h-3.5 w-3.5" />
                <span>
                  {{
                    postTotalTargetCount > 0
                      ? `Sẵn sàng đăng tới ${postTotalTargetCount} đích${postUniqueAccountCount > 0 ? ` (${postUniqueAccountCount} nick)` : ''}`
                      : 'Hãy tích chọn nhóm đích ở cột bên trái'
                  }}
                </span>
              </span>
              <span class="hidden text-[11px] text-slate-400 sm:inline">
                · {{ postPreviewScheduleLabel }}
              </span>
            </template>
          </div>
          <span class="text-[11px] text-slate-500">
            Nhấn <strong class="text-slate-300">Lưu</strong> ở góc trên phải để lưu thay đổi bước này
          </span>
        </footer>
      </section>
    </div>

    <!-- 6. SEEDING LINK (FULL SeedingView PARITY + AUTO-CHAIN FROM POST STEP) -->
    <div v-else-if="step.type === 'seeding_link'" class="space-y-3">
      <!-- Link Source Switcher: Fixed Link vs Auto-Chain from previous Post step -->
      <div class="grid grid-cols-1 gap-1.5 rounded-xl border border-slate-800 bg-slate-900/90 p-1 text-[11px] font-semibold sm:grid-cols-2">
        <button
          type="button"
          class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
          :class="
            seedingLinkSourceModel === 'fixed'
              ? 'bg-sky-500 text-white shadow'
              : 'text-slate-400 hover:text-white'
          "
          @click="seedingLinkSourceModel = 'fixed'"
        >
          <Link2 class="h-3.5 w-3.5" />
          <span>Dán Link cố định</span>
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
          :class="
            seedingLinkSourceModel === 'from_batch_post'
              ? 'bg-gradient-to-r from-rose-500 to-fuchsia-500 text-white shadow'
              : 'text-slate-400 hover:text-white'
          "
          @click="seedingLinkSourceModel = 'from_batch_post'"
        >
          <Sparkles class="h-3.5 w-3.5" />
          <span>Tự lấy bài vừa đăng (Auto-Chain)</span>
        </button>
      </div>

      <!-- Source Mode A: Fixed Telegram Link -->
      <template v-if="seedingLinkSourceModel === 'fixed'">
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <input
            v-model="step.config.seedingLinkUrl"
            type="url"
            placeholder="https://t.me/kenh/123  hoặc  https://t.me/tennhom  hoặc  https://t.me/c/..."
            class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white outline-none focus:border-sky-500 sm:col-span-2"
          />
          <select
            v-model="step.config.seedingActionMode"
            class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-white"
          >
            <option value="both">Cả React + Bình luận</option>
            <option value="react">Chỉ thả cảm xúc</option>
            <option value="comment">Chỉ bình luận</option>
          </select>
        </div>

        <div
          v-if="seedingLinkPreview"
          class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
          :class="seedingLinkPreview.valid ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'"
        >
          <CheckCircle2 v-if="seedingLinkPreview.valid" class="h-3.5 w-3.5" />
          <XCircle v-else class="h-3.5 w-3.5" />
          <span>{{ seedingLinkPreview.label }}</span>
        </div>

        <!-- Optional Invite Link for private t.me/c/... -->
        <div
          v-if="seedingLinkPreview?.isPrivate"
          class="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-200"
        >
          <p>Link nhóm riêng tư (t.me/c/...): dán thêm <b>Link mời (t.me/+...)</b> nếu có acc chưa vào nhóm.</p>
          <input
            v-model="step.config.seedingInviteLink"
            type="url"
            placeholder="https://t.me/+AbCdEfGh (tuỳ chọn)"
            class="w-full rounded-lg border border-amber-500/35 bg-slate-950 px-2.5 py-1.5 text-white"
          />
        </div>
      </template>

      <!-- Source Mode B: Auto-Chain from previous post_group step -->
      <div
        v-else
        class="space-y-2.5 rounded-xl border border-fuchsia-500/35 bg-fuchsia-950/15 p-3 text-[11px]"
      >
        <div class="flex items-start gap-2 text-fuchsia-200">
          <Sparkles class="mt-0.5 h-4 w-4 shrink-0 text-fuchsia-400" />
          <p class="leading-relaxed">
            <strong>Auto-Chain liên kết bước:</strong> Khi nick chính hoàn tất bước <b>Đăng bài nhóm (chế độ Đăng ngay)</b> ở phía trước, Worker tự lưu link bài vừa lên và đẩy sang cho các nick ở bước này vào thả tương tác &amp; bình luận tự động.
          </p>
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div class="sm:col-span-2">
            <label class="mb-1 block text-slate-300">Lấy bài từ bước nào?</label>
            <select
              v-model="step.config.seedingSourceStepId"
              class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white outline-none focus:border-fuchsia-400"
            >
              <option value="">Tự động lấy bài vừa đăng gần nhất trong đợt</option>
              <option
                v-for="ps in previousPostSteps"
                :key="ps.step.id"
                :value="ps.step.id"
              >
                Bước {{ ps.stepNumber }}: {{ ps.step.title }}
              </option>
            </select>
          </div>
          <div>
            <label class="mb-1 block text-slate-300">Hành động</label>
            <select
              v-model="step.config.seedingActionMode"
              class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            >
              <option value="both">Cả React + Bình luận</option>
              <option value="react">Chỉ thả cảm xúc</option>
              <option value="comment">Chỉ bình luận</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <label class="mb-1 block text-slate-400">Chờ nick chính tối đa (phút)</label>
            <input
              v-model.number="step.config.seedingWaitForSourceMaxMin"
              type="number"
              min="2"
              max="240"
              class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white"
            />
          </div>
          <div class="sm:col-span-2">
            <label class="mb-1 block text-slate-400">Link mời nhóm riêng (t.me/+..., tuỳ chọn nếu đăng vào nhóm riêng)</label>
            <input
              v-model="step.config.seedingInviteLink"
              type="url"
              placeholder="https://t.me/+AbCdEfGh (để trống nếu là nhóm/kênh công khai)"
              class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
          </div>
        </div>
      </div>

      <!-- Emoji Selector -->
      <div
        v-if="(step.config.seedingActionMode || 'both') !== 'comment'"
        class="space-y-2 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span class="font-semibold text-slate-300">Biểu cảm thả:</span>
          <select
            v-model="step.config.seedingReactionStrategy"
            class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-200"
          >
            <option value="random">Random xoay giữa các acc</option>
            <option value="round_robin">Lần lượt từng icon</option>
            <option value="fixed">Cố định icon đầu tiên</option>
          </select>
        </div>
        <div class="flex flex-wrap gap-1">
          <button
            v-for="em in PRESET_EMOJIS"
            :key="em"
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg border text-sm transition"
            :class="
              (step.config.seedingReactionEmojis || ['👍', '❤️', '🔥']).includes(em)
                ? 'border-rose-400 bg-rose-500/20 scale-105'
                : 'border-slate-800 bg-slate-950 hover:border-slate-600'
            "
            @click="toggleSeedingEmoji(em)"
          >
            {{ em }}
          </button>
        </div>
      </div>

      <!-- Comments -->
      <div
        v-if="(step.config.seedingActionMode || 'both') !== 'react'"
        class="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span class="font-semibold text-slate-300">Danh sách bình luận (mỗi dòng 1 câu · Spintax)</span>
          <select
            v-model="step.config.seedingCommentStrategy"
            class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-200"
          >
            <option value="unique_round_robin">Xoay vòng mỗi acc 1 câu khác</option>
            <option value="random">Ngẫu nhiên</option>
          </select>
        </div>
        <textarea
          data-spin="many"
          data-spin-html
          data-spin-line
          :value="(step.config.seedingComments || []).join('\n')"
          rows="3"
          placeholder="{Bài viết rất hay!|Thông tin quá chi tiết!}"
          class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
          @input="updateLinesField('seedingComments', ($event.target as HTMLTextAreaElement).value)"
        />
      </div>

      <div class="flex flex-wrap gap-4 text-[11px] text-slate-300">
        <label class="flex cursor-pointer items-center gap-1.5">
          <input v-model="step.config.seedingAutoJoin" type="checkbox" class="rounded" />
          <UserPlus class="h-3.5 w-3.5 text-sky-400" />
          <span>Tự vào nhóm/kênh nếu chưa tham gia</span>
        </label>
        <label class="flex cursor-pointer items-center gap-1.5">
          <input v-model="step.config.seedingSimulateTyping" type="checkbox" class="rounded" />
          <span>Giả lập đang gõ (2–5s)</span>
        </label>
      </div>
    </div>

    <!-- 7. WAIT / SCHEDULE (Fixed / Random Range / Clock Time) -->
    <div v-else-if="step.type === 'wait'" class="space-y-2.5">
      <div class="grid grid-cols-3 gap-1 rounded-xl bg-slate-900 p-1 text-[11px] font-semibold">
        <button
          type="button"
          class="rounded-lg py-1.5 transition"
          :class="waitMode === 'fixed' ? 'bg-sky-500 text-white' : 'text-slate-400'"
          @click="waitMode = 'fixed'"
        >
          Số phút cố định
        </button>
        <button
          type="button"
          class="rounded-lg py-1.5 transition"
          :class="waitMode === 'range' ? 'bg-sky-500 text-white' : 'text-slate-400'"
          @click="waitMode = 'range'"
        >
          Ngẫu nhiên (Min–Max)
        </button>
        <button
          type="button"
          class="rounded-lg py-1.5 transition"
          :class="waitMode === 'clock' ? 'bg-sky-500 text-white' : 'text-slate-400'"
          @click="waitMode = 'clock'"
        >
          Tới giờ cố định
        </button>
      </div>

      <div v-if="waitMode === 'fixed'" class="flex items-center gap-2">
        <span class="text-slate-400">Nghỉ đúng:</span>
        <input
          v-model.number="step.config.waitMinutes"
          type="number"
          min="1"
          class="w-24 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-bold text-white"
        />
        <span class="text-slate-400">phút</span>
      </div>
      <div v-else-if="waitMode === 'range'" class="flex items-center gap-2">
        <span class="text-slate-400">Nghỉ ngẫu nhiên từ:</span>
        <input
          v-model.number="step.config.waitMinMinutes"
          type="number"
          min="1"
          class="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-center font-bold text-white"
        />
        <span>–</span>
        <input
          v-model.number="step.config.waitMaxMinutes"
          type="number"
          min="1"
          class="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-center font-bold text-white"
        />
        <span class="text-slate-400">phút</span>
      </div>
      <div v-else class="flex items-center gap-2">
        <span class="text-slate-400">Chờ tới đúng lúc (giờ VN):</span>
        <TimeInput24
          v-model="step.config.waitUntilTime"
          class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-bold text-white"
        />
      </div>
    </div>

    <!-- 8. MANUAL SOP CHECKLIST -->
    <div v-else-if="step.type === 'manual_sop'" class="space-y-1.5">
      <label class="block text-[11px] font-semibold text-slate-300">
        Danh sách mục kiểm tra cần làm tay (mỗi dòng 1 mục — sẽ thành checkbox tick được khi chạy):
      </label>
      <textarea
        :value="(step.config.sopChecklist || []).join('\n')"
        rows="4"
        placeholder="Mỗi dòng là 1 việc cần kiểm tra/thực hiện..."
        class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
        @input="updateLinesField('sopChecklist', ($event.target as HTMLTextAreaElement).value)"
      />
    </div>

    <!-- Shared Photo Editor Toolkit Modal -->
    <ImageEditModal
      :open="editorState.open"
      :image-url="editorState.imageUrl"
      :file-name="editorState.fileName"
      @close="editorState.open = false"
      @save="handleToolkitSave"
    />
  </div>
</template>
