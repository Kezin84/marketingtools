<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  CalendarClock,
  CalendarRange,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Eye,
  Film,
  ImagePlus,
  Images,
  Layers,
  Loader2,
  Maximize2,
  MessageCircle,
  Pause,
  PenSquare,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  Save,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  Timer,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import {
  buildStoryMediaUrl,
  buildUploadedMediaUrl,
  getAuthIdToken,
  uploadMediaFiles,
} from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useSchedulesStore } from '@/stores/schedules';
import { useStoriesStore } from '@/stores/stories';
import { useToastStore } from '@/stores/toast';
import type {
  ActiveStoryItem,
  MediaAttachment,
  StoryAccountOverride,
  StoryContentMode,
  StoryPoolStrategy,
  StoryPrivacyMode,
  StoryScheduleDoc,
  StoryScriptDoc,
  StoryScriptItem,
  StoryScriptScheduleConfig,
  StoryViewerItem,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import {
  addDaysToYmd,
  diffDaysInclusive,
  formatYmdVN,
  todayLocalDateInput,
} from '@/utils/composerDraft';
import {
  createDefaultStoryScheduleConfig,
  describeStoryScheduleSummary,
  describeStoryScriptSchedule,
  getStoryEffectiveTimeSlots,
  getStoryIntervalMinutes,
  getStorySlotGeneratedTimes,
} from '@/utils/storyScript';

type StoryFrameMode = 'fit_blur' | 'cover' | 'original';
type StoryBgStyle = 'blur' | 'dark' | 'gradient';

interface StoryDraftSlot {
  id: string;
  label: string;
  file: File | null;
  objectUrl: string;
  remoteUrl: string;
  isVideo: boolean;
  width: number;
  height: number;
  name: string;
  size: number;
  frameMode: StoryFrameMode;
  bgStyle: StoryBgStyle;
  fitZoom: number;
  fitOffsetX: number;
  fitOffsetY: number;
  coverZoom: number;
  coverPanX: number;
  coverPanY: number;
  captionHtml: string;
  ctaUrl: string;
  uploadedMedia: MediaAttachment | null;
  lastUploadedKey: string;
}

let slotUidSeq = 1;
function createDraftSlot(idPrefix = 'slot', label = ''): StoryDraftSlot {
  slotUidSeq += 1;
  return reactive<StoryDraftSlot>({
    id: `${idPrefix}_${Date.now()}_${slotUidSeq}`,
    label,
    file: null,
    objectUrl: '',
    remoteUrl: '',
    isVideo: false,
    width: 0,
    height: 0,
    name: '',
    size: 0,
    frameMode: 'fit_blur',
    bgStyle: 'blur',
    fitZoom: 1,
    fitOffsetX: 0,
    fitOffsetY: 0,
    coverZoom: 1,
    coverPanX: 0,
    coverPanY: 0,
    captionHtml: '',
    ctaUrl: '',
    uploadedMedia: null,
    lastUploadedKey: '',
  });
}

const router = useRouter();
const accountsStore = useAccountsStore();
const schedulesStore = useSchedulesStore();
const storiesStore = useStoriesStore();
const inboxStore = useInboxStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const activeTab = ref<'post' | 'schedules' | 'live'>('post');
const idToken = ref('');
const imageLoadTick = ref(0);
const nowTick = ref(Date.now());
let tickTimer: number | null = null;

// Composer core state
const batchName = ref('');
const selectedAccountIds = ref<string[]>([]);
const contentMode = ref<StoryContentMode>('shared');
const scriptRotationMode = ref<'round_robin' | 'random'>('round_robin');
const poolStrategy = ref<StoryPoolStrategy>('round_robin');
const privacyMode = ref<StoryPrivacyMode>('all');
const periodHours = ref<6 | 12 | 24 | 48>(24);
const pinned = ref(false);
const noforwards = ref(false);
const delayMinSec = ref(30);
const delayMaxSec = ref(75);
const shuffleAccounts = ref(true);
const submitting = ref(false);

// Unified Story Draft Slots for all 3 modes (shared & per_account support multi-story scripts!)
const sharedSlots = ref<StoryDraftSlot[]>([createDraftSlot('shared')]);
const activeSharedIdx = ref(0);
const poolSlots = ref<StoryDraftSlot[]>([]);
const activePoolIdx = ref(0);
const poolCaptionHtml = ref('');
const poolCtaUrl = ref('');
const perAccountSlotLists = reactive<Record<string, StoryDraftSlot[]>>({});
const perAccountActiveIdx = reactive<Record<string, number>>({});
const editingAccountId = ref('');

// Loaded HTMLImageElement cache keyed by slot.id
const loadedImagesMap = new Map<string, HTMLImageElement>();

// Upload / editor / preview state
const uploadingMedia = ref(false);
const uploadProgressText = ref('');
const fileInputRef = ref<HTMLInputElement | null>(null);
const poolAddInputRef = ref<HTMLInputElement | null>(null);
const bulkAssignInputRef = ref<HTMLInputElement | null>(null);
const isDragOver = ref(false);
const previewLightboxOpen = ref(false);
const imageEditorOpen = ref(false);
const videoPreviewFit = ref<'contain' | 'cover'>('contain');
const previewCanvasRef = ref<HTMLCanvasElement | null>(null);
const lightboxCanvasRef = ref<HTMLCanvasElement | null>(null);

// Direct mouse/touch drag state on preview & lightbox canvas
const isDraggingPreview = ref(false);
let dragStartClientX = 0;
let dragStartClientY = 0;
let dragStartXVal = 0;
let dragStartYVal = 0;
let dragTargetCanvas: HTMLCanvasElement | null = null;

// Schedule form config (matching ComposerView recurring scheduling)
const editingScheduleId = ref<string | null>(null);
const scheduleConfig = reactive<StoryScriptScheduleConfig>(createDefaultStoryScheduleConfig());
const scheduleStartDate = ref(todayLocalDateInput());
const scheduleEndDate = ref('');
const scheduleOnceAt = ref('');
const customScheduleTime = ref('09:00');
const savingSchedule = ref(false);

// Saved Story Scripts (Kịch bản đăng Story: tài khoản + nội dung/xoay vòng Story + lịch hẹn)
const activeStoryScriptId = ref<string | null>(null);
const storyScriptFilter = ref<'account' | 'all'>('all');
const showSaveStoryScript = ref(false);
const newStoryScriptName = ref('');
const newStoryScriptAccountScope = ref<'current' | 'all'>('all');
const savingStoryScript = ref(false);

const STORY_PRESET_TIMES = [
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

const STORY_INTERVAL_PRESETS = [
  { label: '30 phút', value: 30, unit: 'minutes' as const },
  { label: '1 giờ', value: 1, unit: 'hours' as const },
  { label: '2 giờ', value: 2, unit: 'hours' as const },
  { label: '3 giờ', value: 3, unit: 'hours' as const },
  { label: '4 giờ', value: 4, unit: 'hours' as const },
  { label: '6 giờ', value: 6, unit: 'hours' as const },
  { label: '12 giờ', value: 12, unit: 'hours' as const },
] as const;

const STORY_DAY_PRESETS = [
  { days: 3, label: '3 ngày' },
  { days: 5, label: '5 ngày' },
  { days: 7, label: '7 ngày' },
  { days: 14, label: '14 ngày' },
  { days: 30, label: '30 ngày' },
] as const;

// Active stories & viewers
const inspectAccountId = ref('');
const loadingActiveStories = ref(false);
const viewersModal = ref<{
  open: boolean;
  accountId: string;
  storyId: number;
  loading: boolean;
  totalCount: number;
  viewers: StoryViewerItem[];
}>({
  open: false,
  accountId: '',
  storyId: 0,
  loading: false,
  totalCount: 0,
  viewers: [],
});

const DAY_LABELS = [
  { val: 1, label: 'T2' },
  { val: 2, label: 'T3' },
  { val: 3, label: 'T4' },
  { val: 4, label: 'T5' },
  { val: 5, label: 'T6' },
  { val: 6, label: 'T7' },
  { val: 0, label: 'CN' },
];

function slotHasMedia(slot?: StoryDraftSlot | null): boolean {
  return Boolean(slot && (slot.file || slot.uploadedMedia));
}

function slotPreviewThumbUrl(slot?: StoryDraftSlot | null): string {
  if (!slot) return '';
  if (slot.objectUrl) return slot.objectUrl;
  if (slot.remoteUrl) return slot.remoteUrl;
  if (slot.uploadedMedia && idToken.value) {
    return buildUploadedMediaUrl(slot.uploadedMedia.filename, idToken.value);
  }
  return '';
}

function ensureAccountSlots(accountId: string): StoryDraftSlot[] {
  if (!perAccountSlotLists[accountId] || perAccountSlotLists[accountId].length === 0) {
    perAccountSlotLists[accountId] = [createDraftSlot(`acc_${accountId}`)];
    perAccountActiveIdx[accountId] = 0;
  }
  const list = perAccountSlotLists[accountId];
  const curIdx = perAccountActiveIdx[accountId] ?? 0;
  if (curIdx < 0 || curIdx >= list.length) {
    perAccountActiveIdx[accountId] = 0;
  }
  return list;
}

function ensureAccountPrimarySlot(accountId: string): StoryDraftSlot {
  const list = ensureAccountSlots(accountId);
  return list[perAccountActiveIdx[accountId] || 0] || list[0];
}

// Keep editingAccountId synced with selectedAccountIds
watch(
  selectedAccountIds,
  (ids) => {
    for (const id of ids) {
      ensureAccountSlots(id);
    }
    if (ids.length === 0) {
      editingAccountId.value = '';
    } else if (!editingAccountId.value || !ids.includes(editingAccountId.value)) {
      editingAccountId.value = ids[0];
    }
  },
  { immediate: true }
);

const activeStoryList = computed<StoryDraftSlot[]>(() => {
  if (contentMode.value === 'shared') {
    if (sharedSlots.value.length === 0) {
      sharedSlots.value = [createDraftSlot('shared')];
      activeSharedIdx.value = 0;
    }
    return sharedSlots.value;
  }
  if (contentMode.value === 'per_account' && editingAccountId.value) {
    return ensureAccountSlots(editingAccountId.value);
  }
  return [];
});

const activeStoryIdx = computed<number>({
  get: () => {
    if (contentMode.value === 'shared') {
      return Math.max(0, Math.min(sharedSlots.value.length - 1, activeSharedIdx.value));
    }
    if (contentMode.value === 'per_account' && editingAccountId.value) {
      const list = ensureAccountSlots(editingAccountId.value);
      return Math.max(0, Math.min(list.length - 1, perAccountActiveIdx[editingAccountId.value] || 0));
    }
    return 0;
  },
  set: (val: number) => {
    if (contentMode.value === 'shared') {
      activeSharedIdx.value = Math.max(0, Math.min(sharedSlots.value.length - 1, val));
    } else if (contentMode.value === 'per_account' && editingAccountId.value) {
      const list = ensureAccountSlots(editingAccountId.value);
      perAccountActiveIdx[editingAccountId.value] = Math.max(0, Math.min(list.length - 1, val));
    }
  },
});

const activeValidStoryCount = computed(() =>
  activeStoryList.value.filter((s) => slotHasMedia(s)).length
);

const activeSlot = computed<StoryDraftSlot | null>(() => {
  if (contentMode.value === 'shared') {
    return activeStoryList.value[activeStoryIdx.value] || activeStoryList.value[0] || null;
  }
  if (contentMode.value === 'pool') {
    return poolSlots.value[activePoolIdx.value] || null;
  }
  if (!editingAccountId.value) return null;
  const list = ensureAccountSlots(editingAccountId.value);
  return list[activeStoryIdx.value] || list[0] || null;
});

const activeSlotHasImage = computed(() =>
  Boolean(activeSlot.value && !activeSlot.value.isVideo && slotHasMedia(activeSlot.value))
);

const activeSlotHasMedia = computed(() => slotHasMedia(activeSlot.value));

const activeVideoPreviewUrl = computed(() => {
  const s = activeSlot.value;
  if (!s || !s.isVideo) return '';
  return slotPreviewThumbUrl(s);
});

const activeCaptionModel = computed({
  get: () => {
    if (contentMode.value === 'pool') return poolCaptionHtml.value;
    return activeSlot.value?.captionHtml ?? '';
  },
  set: (val: string) => {
    if (contentMode.value === 'pool') {
      poolCaptionHtml.value = val;
    } else if (activeSlot.value) {
      activeSlot.value.captionHtml = val;
    }
  },
});

const activeCtaModel = computed({
  get: () => {
    if (contentMode.value === 'pool') return poolCtaUrl.value;
    return activeSlot.value?.ctaUrl ?? '';
  },
  set: (val: string) => {
    if (contentMode.value === 'pool') {
      poolCtaUrl.value = val;
    } else if (activeSlot.value) {
      activeSlot.value.ctaUrl = val;
    }
  },
});

const hasAnySelectedPremium = computed(() =>
  selectedAccountIds.value.some((id) => Boolean(accountsStore.getAccountById(id)?.isPremium))
);

const hasAnySelectedRegular = computed(() =>
  selectedAccountIds.value.some((id) => !accountsStore.getAccountById(id)?.isPremium)
);

const editingAccountDoc = computed(() =>
  editingAccountId.value ? accountsStore.getAccountById(editingAccountId.value) || null : null
);

const focusedAccountId = computed(
  () => editingAccountId.value || selectedAccountIds.value[0] || ''
);

const focusedAccountDoc = computed(() =>
  focusedAccountId.value ? accountsStore.getAccountById(focusedAccountId.value) || null : null
);

const previewAccount = computed(() => {
  if (contentMode.value === 'per_account' && editingAccountDoc.value) {
    return editingAccountDoc.value;
  }
  const firstId = selectedAccountIds.value[0];
  if (firstId) {
    const found = accountsStore.getAccountById(firstId);
    if (found) return found;
  }
  return accountsStore.onlineAccounts[0] || accountsStore.orderedAccounts[0] || null;
});

const maxCaptionLimit = computed(() => {
  if (contentMode.value === 'per_account' && editingAccountDoc.value) {
    return editingAccountDoc.value.isPremium ? 2048 : 200;
  }
  return hasAnySelectedRegular.value ? 200 : 2048;
});

const plainCaptionLength = computed(() =>
  activeCaptionModel.value.replace(/<[^>]+>/g, '').trim().length
);

const previewCaptionText = computed(() => {
  const raw =
    contentMode.value === 'pool'
      ? poolCaptionHtml.value
      : activeSlot.value?.captionHtml || '';
  const plain = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\{([^{}]+)\}/g, (_m, inner: string) => {
      const first = inner.split('|')[0];
      return first ?? '';
    })
    .trim();
  if (!plain) return '';
  const limit = maxCaptionLimit.value;
  return plain.length > limit ? `${plain.slice(0, limit - 1)}…` : plain;
});

const imageRatioLabel = computed(() => {
  const s = activeSlot.value;
  if (!s || !s.width || !s.height) return '';
  const r = s.width / s.height;
  if (Math.abs(r - 1) < 0.06) return '1:1 vuông';
  if (Math.abs(r - 9 / 16) < 0.06) return '9:16 dọc chuẩn';
  if (Math.abs(r - 16 / 9) < 0.08) return '16:9 ngang';
  if (Math.abs(r - 4 / 3) < 0.08) return '4:3 ngang';
  if (Math.abs(r - 3 / 4) < 0.08) return '3:4 dọc';
  return r > 1 ? 'Ảnh ngang' : 'Ảnh dọc';
});

const perAccountReadyCount = computed(() =>
  selectedAccountIds.value.filter((id) => {
    const list = perAccountSlotLists[id] || [];
    return list.some((s) => slotHasMedia(s));
  }).length
);

const missingPerAccountIds = computed(() =>
  selectedAccountIds.value.filter((id) => {
    const list = perAccountSlotLists[id] || [];
    return !list.some((s) => slotHasMedia(s));
  })
);

const isReadyToSubmit = computed(() => {
  if (selectedAccountIds.value.length === 0) return false;
  if (contentMode.value === 'shared') {
    return sharedSlots.value.some((s) => slotHasMedia(s));
  }
  if (contentMode.value === 'pool') {
    return poolSlots.value.some((s) => slotHasMedia(s));
  }
  return missingPerAccountIds.value.length === 0;
});

const canDragPreview = computed(
  () => Boolean(activeSlotHasImage.value && activeSlot.value && activeSlot.value.frameMode !== 'original')
);

const currentAccountStories = computed<ActiveStoryItem[]>(() =>
  inspectAccountId.value ? storiesStore.activeStoriesByAccount[inspectAccountId.value] || [] : []
);

const scheduleSlotGeneratedTimes = computed(() => getStorySlotGeneratedTimes(scheduleConfig));
const scheduleEffectiveTimeSlots = computed(() => getStoryEffectiveTimeSlots(scheduleConfig));

// Saved Story Scripts computed
const activeStoryScript = computed<StoryScriptDoc | null>(() => {
  if (!activeStoryScriptId.value) return null;
  return schedulesStore.storyScripts.find((s) => s.id === activeStoryScriptId.value) || null;
});

const currentNickStoryScriptsCount = computed(() => {
  const accId = focusedAccountId.value;
  if (!accId) return 0;
  return schedulesStore.storyScripts.filter(
    (s) => s.accountId === accId || (s.accountIds || []).includes(accId)
  ).length;
});

const visibleStoryScripts = computed<StoryScriptDoc[]>(() => {
  const all = schedulesStore.storyScripts;
  if (storyScriptFilter.value === 'all' || !focusedAccountId.value) return all;
  const accId = focusedAccountId.value;
  return all.filter(
    (s) => s.accountId === accId || (!s.accountId && (s.accountIds || []).includes(accId))
  );
});

function slotRenderKey(slot: StoryDraftSlot): string {
  if (!slot.file) {
    if (!slot.uploadedMedia) return '';
    if (slot.frameMode === 'original') {
      return `uploaded:${slot.uploadedMedia.filename}`;
    }
    return JSON.stringify({
      u: slot.uploadedMedia.filename,
      mode: slot.frameMode,
      bg: slot.bgStyle,
      fz: slot.fitZoom,
      fx: slot.fitOffsetX,
      fy: slot.fitOffsetY,
      cz: slot.coverZoom,
      cx: slot.coverPanX,
      cy: slot.coverPanY,
    });
  }
  return JSON.stringify({
    n: slot.file.name,
    s: slot.file.size,
    m: slot.file.lastModified,
    v: slot.isVideo,
    mode: slot.frameMode,
    bg: slot.bgStyle,
    fz: slot.fitZoom,
    fx: slot.fitOffsetX,
    fy: slot.fitOffsetY,
    cz: slot.coverZoom,
    cx: slot.coverPanX,
    cy: slot.coverPanY,
  });
}

function drawSnapGuides(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  snapX: boolean,
  snapY: boolean
) {
  if (!snapX && !snapY) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
  ctx.lineWidth = Math.max(1.5, W / 360);
  ctx.setLineDash([8, 6]);
  if (snapX) {
    ctx.beginPath();
    ctx.moveTo(W / 2, 0);
    ctx.lineTo(W / 2, H);
    ctx.stroke();
  }
  if (snapY) {
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();
  }
  ctx.restore();
}

function renderSlotToCanvas(
  canvas: HTMLCanvasElement | null,
  slot: StoryDraftSlot | null,
  img: HTMLImageElement | null,
  showGuides = false
) {
  if (!canvas || !slot || !img || !img.naturalWidth || !img.naturalHeight) return;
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

  if (slot.frameMode === 'original') {
    const s = Math.min(W / iw, H / ih);
    const dw = iw * s;
    const dh = ih * s;
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
    return;
  }

  if (slot.frameMode === 'cover') {
    const baseScale = Math.max(W / iw, H / ih);
    const finalScale = baseScale * slot.coverZoom;
    const dw = iw * finalScale;
    const dh = ih * finalScale;
    const maxShiftX = Math.max(0, (dw - W) / 2);
    const maxShiftY = Math.max(0, (dh - H) / 2);
    const dx = (W - dw) / 2 - (slot.coverPanX / 100) * maxShiftX;
    const dy = (H - dh) / 2 - (slot.coverPanY / 100) * maxShiftY;
    ctx.drawImage(img, dx, dy, dw, dh);
    if (showGuides && isDraggingPreview.value) {
      drawSnapGuides(ctx, W, H, Math.abs(slot.coverPanX) <= 2, Math.abs(slot.coverPanY) <= 2);
    }
    ctx.restore();
    return;
  }

  // fit_blur mode
  if (slot.bgStyle === 'blur') {
    ctx.save();
    const bgScale = Math.max(W / iw, H / ih) * 1.14;
    const bw = iw * bgScale;
    const bh = ih * bgScale;
    ctx.filter = `blur(${Math.max(12, Math.round(38 * scale))}px) brightness(0.58) saturate(1.18)`;
    ctx.drawImage(img, (W - bw) / 2, (H - bh) / 2, bw, bh);
    ctx.restore();
    const vig = ctx.createLinearGradient(0, 0, 0, H);
    vig.addColorStop(0, 'rgba(2, 6, 23, 0.35)');
    vig.addColorStop(0.5, 'rgba(2, 6, 23, 0.08)');
    vig.addColorStop(1, 'rgba(2, 6, 23, 0.45)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  } else if (slot.bgStyle === 'gradient') {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.5, '#1e1b4b');
    grad.addColorStop(1, '#020617');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  } else {
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, W, H);
  }

  const baseFit = Math.min(W / iw, H / ih);
  const dw = iw * baseFit * slot.fitZoom;
  const dh = ih * baseFit * slot.fitZoom;
  const dx = (W - dw) / 2 + (slot.fitOffsetX / 100) * W;
  const dy = (H - dh) / 2 + (slot.fitOffsetY / 100) * H;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = Math.round(28 * scale);
  ctx.shadowOffsetY = Math.round(8 * scale);
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
  if (showGuides && isDraggingPreview.value) {
    drawSnapGuides(ctx, W, H, Math.abs(slot.fitOffsetX) <= 1.5, Math.abs(slot.fitOffsetY) <= 1.5);
  }
  ctx.restore();
}

function redrawActivePreviewCanvases() {
  const slot = activeSlot.value;
  if (!slot || slot.isVideo || !slotHasMedia(slot)) return;
  const img = loadedImagesMap.get(slot.id) || null;
  if (!img) return;
  renderSlotToCanvas(previewCanvasRef.value, slot, img, true);
  if (previewLightboxOpen.value) {
    renderSlotToCanvas(lightboxCanvasRef.value, slot, img, true);
  }
}

function resetSlotFrameAdjustments(slot: StoryDraftSlot | null) {
  if (!slot) return;
  slot.fitZoom = 1;
  slot.fitOffsetX = 0;
  slot.fitOffsetY = 0;
  slot.coverZoom = 1;
  slot.coverPanX = 0;
  slot.coverPanY = 0;
}

function clearSlotMedia(slot: StoryDraftSlot) {
  if (slot.objectUrl) {
    URL.revokeObjectURL(slot.objectUrl);
  }
  loadedImagesMap.delete(slot.id);
  slot.file = null;
  slot.objectUrl = '';
  slot.remoteUrl = '';
  slot.isVideo = false;
  slot.width = 0;
  slot.height = 0;
  slot.name = '';
  slot.size = 0;
  slot.uploadedMedia = null;
  slot.lastUploadedKey = '';
}

async function ensureAuthToken(): Promise<string> {
  if (idToken.value) return idToken.value;
  try {
    idToken.value = await getAuthIdToken(false);
  } catch {
    // ignore
  }
  return idToken.value;
}

function loadUploadedMediaIntoSlot(
  slot: StoryDraftSlot,
  media: MediaAttachment,
  opts?: { label?: string; captionHtml?: string | null; ctaUrl?: string | null }
) {
  clearSlotMedia(slot);
  if (opts?.label !== undefined) slot.label = opts.label;
  if (opts?.captionHtml !== undefined) slot.captionHtml = opts.captionHtml || '';
  if (opts?.ctaUrl !== undefined) slot.ctaUrl = opts.ctaUrl || '';

  const isVideo = media.kind === 'video' || (media.mimeType || '').startsWith('video/');
  slot.uploadedMedia = { ...media };
  slot.isVideo = isVideo;
  slot.name = media.originalName || media.filename;
  slot.size = media.size || 0;
  slot.frameMode = 'original';
  slot.bgStyle = 'blur';
  resetSlotFrameAdjustments(slot);
  slot.lastUploadedKey = `uploaded:${media.filename}`;

  const hydrateUrl = (token: string) => {
    if (!token || slot.uploadedMedia?.filename !== media.filename) return;
    const url = buildUploadedMediaUrl(media.filename, token);
    slot.remoteUrl = url;
    if (isVideo) return;
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => {
      if (slot.uploadedMedia?.filename !== media.filename || slot.file) return;
      loadedImagesMap.set(slot.id, el);
      slot.width = el.naturalWidth;
      slot.height = el.naturalHeight;
      imageLoadTick.value += 1;
      void nextTick().then(() => redrawActivePreviewCanvases());
    };
    el.src = url;
  };

  if (idToken.value) {
    hydrateUrl(idToken.value);
  } else {
    void ensureAuthToken().then((tok) => hydrateUrl(tok));
  }
}

function handleClearActiveMedia() {
  if (contentMode.value === 'pool') {
    const idx = activePoolIdx.value;
    const target = poolSlots.value[idx];
    if (!target) return;
    clearSlotMedia(target);
    poolSlots.value.splice(idx, 1);
    if (activePoolIdx.value >= poolSlots.value.length) {
      activePoolIdx.value = Math.max(0, poolSlots.value.length - 1);
    }
    previewLightboxOpen.value = false;
    imageEditorOpen.value = false;
    return;
  }
  if (activeSlot.value) {
    clearSlotMedia(activeSlot.value);
  }
  previewLightboxOpen.value = false;
  imageEditorOpen.value = false;
}

function removePoolSlotAt(idx: number) {
  const target = poolSlots.value[idx];
  if (!target) return;
  clearSlotMedia(target);
  poolSlots.value.splice(idx, 1);
  if (activePoolIdx.value >= poolSlots.value.length) {
    activePoolIdx.value = Math.max(0, poolSlots.value.length - 1);
  }
}

// Multi-Story Script actions (Story 1, Story 2, ...)
function addStoryToScript() {
  if (contentMode.value === 'shared') {
    sharedSlots.value.push(createDraftSlot('shared'));
    activeSharedIdx.value = sharedSlots.value.length - 1;
    return;
  }
  if (contentMode.value === 'per_account' && editingAccountId.value) {
    const list = ensureAccountSlots(editingAccountId.value);
    list.push(createDraftSlot(`acc_${editingAccountId.value}`));
    perAccountActiveIdx[editingAccountId.value] = list.length - 1;
  }
}

async function cloneSlotIntoNew(src: StoryDraftSlot, idPrefix: string): Promise<StoryDraftSlot> {
  const copy = createDraftSlot(idPrefix, src.label ? `${src.label} (bản sao)` : '');
  copy.captionHtml = src.captionHtml;
  copy.ctaUrl = src.ctaUrl;
  if (src.file) {
    await loadFileIntoSlot(copy, src.file);
    copy.frameMode = src.frameMode;
    copy.bgStyle = src.bgStyle;
    copy.fitZoom = src.fitZoom;
    copy.fitOffsetX = src.fitOffsetX;
    copy.fitOffsetY = src.fitOffsetY;
    copy.coverZoom = src.coverZoom;
    copy.coverPanX = src.coverPanX;
    copy.coverPanY = src.coverPanY;
  } else if (src.uploadedMedia) {
    loadUploadedMediaIntoSlot(copy, src.uploadedMedia, {
      label: copy.label,
      captionHtml: src.captionHtml,
      ctaUrl: src.ctaUrl,
    });
    copy.frameMode = src.frameMode;
    copy.bgStyle = src.bgStyle;
    copy.fitZoom = src.fitZoom;
    copy.fitOffsetX = src.fitOffsetX;
    copy.fitOffsetY = src.fitOffsetY;
    copy.coverZoom = src.coverZoom;
    copy.coverPanX = src.coverPanX;
    copy.coverPanY = src.coverPanY;
  }
  return copy;
}

async function duplicateActiveStory() {
  const src = activeSlot.value;
  if (!src) return;
  if (contentMode.value === 'shared') {
    const copy = await cloneSlotIntoNew(src, 'shared');
    const nextIdx = activeSharedIdx.value + 1;
    sharedSlots.value.splice(nextIdx, 0, copy);
    activeSharedIdx.value = nextIdx;
    await nextTick();
    redrawActivePreviewCanvases();
    toast.info(`Đã nhân bản thành Story ${nextIdx + 1}.`);
    return;
  }
  if (contentMode.value === 'per_account' && editingAccountId.value) {
    const list = ensureAccountSlots(editingAccountId.value);
    const copy = await cloneSlotIntoNew(src, `acc_${editingAccountId.value}`);
    const nextIdx = activeStoryIdx.value + 1;
    list.splice(nextIdx, 0, copy);
    perAccountActiveIdx[editingAccountId.value] = nextIdx;
    await nextTick();
    redrawActivePreviewCanvases();
    toast.info(`Đã nhân bản thành Story ${nextIdx + 1} cho ${editingAccountDoc.value?.nick || editingAccountId.value}.`);
  }
}

function moveActiveStory(delta: -1 | 1) {
  const list = activeStoryList.value;
  const idx = activeStoryIdx.value;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= list.length) return;
  const [item] = list.splice(idx, 1);
  list.splice(nextIdx, 0, item);
  activeStoryIdx.value = nextIdx;
}

function removeStoryFromScript(idx: number) {
  const list = activeStoryList.value;
  if (list.length <= 1) return;
  const [removed] = list.splice(idx, 1);
  if (removed) clearSlotMedia(removed);
  activeStoryIdx.value = Math.max(0, Math.min(list.length - 1, activeStoryIdx.value));
}

async function resetStoryDraft() {
  const ok = await confirmModal.ask({
    title: 'Làm mới nháp Story',
    message: 'Xoá toàn bộ ảnh/video & nội dung Story đang soạn trong màn hình này?',
    confirmText: 'Làm mới',
    variant: 'warning',
  });
  if (!ok) return;
  for (const s of sharedSlots.value) clearSlotMedia(s);
  sharedSlots.value = [createDraftSlot('shared')];
  activeSharedIdx.value = 0;
  for (const s of poolSlots.value) clearSlotMedia(s);
  poolSlots.value = [];
  activePoolIdx.value = 0;
  poolCaptionHtml.value = '';
  poolCtaUrl.value = '';
  for (const list of Object.values(perAccountSlotLists)) {
    for (const s of list) clearSlotMedia(s);
  }
  for (const key of Object.keys(perAccountSlotLists)) {
    delete perAccountSlotLists[key];
    delete perAccountActiveIdx[key];
  }
  for (const id of selectedAccountIds.value) {
    ensureAccountSlots(id);
  }
  batchName.value = '';
  editingScheduleId.value = null;
  activeStoryScriptId.value = null;
  toast.info('Đã làm mới khung soạn Story.');
}

// Re-render live preview whenever active slot properties change
watch(
  () => {
    const s = activeSlot.value;
    return [
      activeTab.value,
      contentMode.value,
      activeSharedIdx.value,
      activePoolIdx.value,
      editingAccountId.value,
      activeStoryIdx.value,
      previewLightboxOpen.value,
      imageLoadTick.value,
      s?.id,
      s?.objectUrl,
      s?.remoteUrl,
      s?.frameMode,
      s?.bgStyle,
      s?.fitZoom,
      s?.fitOffsetX,
      s?.fitOffsetY,
      s?.coverZoom,
      s?.coverPanX,
      s?.coverPanY,
    ];
  },
  async () => {
    await nextTick();
    redrawActivePreviewCanvases();
  }
);

function handlePreviewPointerDown(ev: PointerEvent) {
  const slot = activeSlot.value;
  if (!canDragPreview.value || !slot) return;
  const img = loadedImagesMap.get(slot.id);
  if (!img) return;
  const target = ev.currentTarget as HTMLCanvasElement | null;
  if (!target) return;
  target.setPointerCapture(ev.pointerId);
  dragTargetCanvas = target;
  isDraggingPreview.value = true;
  dragStartClientX = ev.clientX;
  dragStartClientY = ev.clientY;
  if (slot.frameMode === 'cover') {
    dragStartXVal = slot.coverPanX;
    dragStartYVal = slot.coverPanY;
  } else {
    dragStartXVal = slot.fitOffsetX;
    dragStartYVal = slot.fitOffsetY;
  }
  redrawActivePreviewCanvases();
}

function handlePreviewPointerMove(ev: PointerEvent) {
  const slot = activeSlot.value;
  if (!isDraggingPreview.value || !dragTargetCanvas || !slot) return;
  const img = loadedImagesMap.get(slot.id);
  if (!img) return;
  const rect = dragTargetCanvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const deltaX = ev.clientX - dragStartClientX;
  const deltaY = ev.clientY - dragStartClientY;

  if (slot.frameMode === 'cover') {
    const W = dragTargetCanvas.width;
    const H = dragTargetCanvas.height;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const baseScale = Math.max(W / iw, H / ih);
    const finalScale = baseScale * slot.coverZoom;
    const dw = iw * finalScale;
    const dh = ih * finalScale;
    const maxShiftX = Math.max(0, (dw - W) / 2);
    const maxShiftY = Math.max(0, (dh - H) / 2);
    const logicalDx = deltaX * (W / rect.width);
    const logicalDy = deltaY * (H / rect.height);

    if (maxShiftX > 1) {
      let nextX = Math.max(-100, Math.min(100, dragStartXVal - (logicalDx / maxShiftX) * 100));
      if (Math.abs(nextX) < 2) nextX = 0;
      slot.coverPanX = Math.round(nextX);
    }
    if (maxShiftY > 1) {
      let nextY = Math.max(-100, Math.min(100, dragStartYVal - (logicalDy / maxShiftY) * 100));
      if (Math.abs(nextY) < 2) nextY = 0;
      slot.coverPanY = Math.round(nextY);
    }
  } else if (slot.frameMode === 'fit_blur') {
    let nextX = Math.max(-40, Math.min(40, dragStartXVal + (deltaX / rect.width) * 100));
    let nextY = Math.max(-40, Math.min(40, dragStartYVal + (deltaY / rect.height) * 100));
    if (Math.abs(nextX) < 1.5) nextX = 0;
    if (Math.abs(nextY) < 1.5) nextY = 0;
    slot.fitOffsetX = Math.round(nextX);
    slot.fitOffsetY = Math.round(nextY);
  }
}

function handlePreviewPointerUp(ev: PointerEvent) {
  if (!isDraggingPreview.value) return;
  if (dragTargetCanvas?.hasPointerCapture(ev.pointerId)) {
    dragTargetCanvas.releasePointerCapture(ev.pointerId);
  }
  isDraggingPreview.value = false;
  dragTargetCanvas = null;
  redrawActivePreviewCanvases();
}

function handlePreviewWheel(ev: WheelEvent) {
  const slot = activeSlot.value;
  if (!canDragPreview.value || !slot) return;
  const delta = ev.deltaY < 0 ? 0.06 : -0.06;
  if (slot.frameMode === 'cover') {
    slot.coverZoom = Number(Math.max(1, Math.min(2.4, slot.coverZoom + delta)).toFixed(2));
  } else if (slot.frameMode === 'fit_blur') {
    slot.fitZoom = Number(Math.max(0.72, Math.min(1.25, slot.fitZoom + delta)).toFixed(2));
  }
}

async function loadFileIntoSlot(slot: StoryDraftSlot, file: File): Promise<boolean> {
  if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
    toast.error(`File "${file.name}" không phải ảnh hoặc video.`);
    return false;
  }
  if (file.size > 50 * 1024 * 1024) {
    toast.error(`File "${file.name}" vượt quá giới hạn 50MB.`);
    return false;
  }

  if (file.type.startsWith('image/')) {
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(`Không đọc được file ảnh "${file.name}".`));
        el.src = objUrl;
      });
      clearSlotMedia(slot);
      loadedImagesMap.set(slot.id, img);
      slot.file = file;
      slot.objectUrl = objUrl;
      slot.isVideo = false;
      slot.width = img.naturalWidth;
      slot.height = img.naturalHeight;
      slot.name = file.name || `story_${Date.now()}.jpg`;
      slot.size = file.size;

      const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
      slot.frameMode = ratio >= 0.5 && ratio <= 0.63 ? 'original' : 'fit_blur';
      slot.bgStyle = 'blur';
      resetSlotFrameAdjustments(slot);
      return true;
    } catch (err) {
      URL.revokeObjectURL(objUrl);
      toast.error((err as Error).message);
      return false;
    }
  }

  // Video file
  clearSlotMedia(slot);
  slot.file = file;
  slot.objectUrl = URL.createObjectURL(file);
  slot.isVideo = true;
  slot.name = file.name || `story_${Date.now()}.mp4`;
  slot.size = file.size;
  return true;
}

async function handlePickedFilesForActiveTarget(files: File[]) {
  if (files.length === 0) return;

  if (contentMode.value === 'pool') {
    let added = 0;
    for (const file of files) {
      const slot = createDraftSlot(`pool_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const ok = await loadFileIntoSlot(slot, file);
      if (ok) {
        poolSlots.value.push(slot);
        added++;
      }
    }
    if (added > 0) {
      activePoolIdx.value = poolSlots.value.length - 1;
      await nextTick();
      redrawActivePreviewCanvases();
      toast.success(`Đã thêm ${added} ảnh/video vào kho xoay vòng Story!`);
    }
    return;
  }

  if (contentMode.value === 'per_account') {
    if (selectedAccountIds.value.length === 0) {
      toast.error('Hãy chọn ít nhất 1 tài khoản ở Bước 1 trước.');
      return;
    }
    // Single file -> assign to currently active story slot of currently edited account
    if (files.length === 1 && editingAccountId.value) {
      const slot = ensureAccountPrimarySlot(editingAccountId.value);
      const ok = await loadFileIntoSlot(slot, files[0]);
      if (ok) {
        await nextTick();
        redrawActivePreviewCanvases();
        toast.success(`Đã gắn media riêng cho ${editingAccountDoc.value?.nick || editingAccountId.value}!`);
      }
      return;
    }
    // Multiple files -> auto-assign 1-to-1 to missing accounts first, then remaining accounts
    await bulkAssignFilesToAccounts(files);
    return;
  }

  // Shared mode: single file -> active story slot; multiple files -> create Story 1, Story 2...
  if (files.length === 1) {
    const targetSlot = activeSlot.value || sharedSlots.value[0];
    if (!targetSlot) return;
    const ok = await loadFileIntoSlot(targetSlot, files[0]);
    if (ok) {
      await nextTick();
      redrawActivePreviewCanvases();
      toast.success(
        targetSlot.isVideo
          ? `Đã nạp video ${targetSlot.name}!`
          : `Đã nạp ảnh ${targetSlot.width}×${targetSlot.height} — kéo trực tiếp trên khung để căn!`
      );
    }
    return;
  }

  let added = 0;
  for (let i = 0; i < files.length; i++) {
    let targetSlot: StoryDraftSlot;
    if (i === 0 && activeSlot.value && !slotHasMedia(activeSlot.value)) {
      targetSlot = activeSlot.value;
    } else {
      targetSlot = createDraftSlot('shared');
      sharedSlots.value.push(targetSlot);
    }
    const ok = await loadFileIntoSlot(targetSlot, files[i]);
    if (ok) added++;
  }
  if (added > 0) {
    activeSharedIdx.value = sharedSlots.value.length - 1;
    await nextTick();
    redrawActivePreviewCanvases();
    toast.success(`Đã nạp ${added} Story vào kịch bản xoay vòng!`);
  }
}

async function bulkAssignFilesToAccounts(files: File[]) {
  if (selectedAccountIds.value.length === 0) {
    toast.error('Hãy chọn các tài khoản ở Bước 1 trước.');
    return;
  }
  // Prefer accounts that don't have media yet; if all already have media, assign in order from editingAccountId
  const emptyFirst = missingPerAccountIds.value;
  let targetOrder: string[];
  if (emptyFirst.length > 0) {
    const rest = selectedAccountIds.value.filter((id) => !emptyFirst.includes(id));
    targetOrder = [...emptyFirst, ...rest];
  } else {
    const startIdx = Math.max(0, selectedAccountIds.value.indexOf(editingAccountId.value));
    targetOrder = [
      ...selectedAccountIds.value.slice(startIdx),
      ...selectedAccountIds.value.slice(0, startIdx),
    ];
  }

  let assigned = 0;
  let lastAccId = editingAccountId.value;
  for (let i = 0; i < files.length && i < targetOrder.length; i++) {
    const accId = targetOrder[i];
    const slot = ensureAccountSlots(accId)[0];
    const ok = await loadFileIntoSlot(slot, files[i]);
    if (ok) {
      assigned++;
      lastAccId = accId;
    }
  }
  if (assigned > 0) {
    editingAccountId.value = lastAccId;
    await nextTick();
    redrawActivePreviewCanvases();
    toast.success(`Đã gán nhanh ${assigned} ảnh/video riêng cho ${assigned} tài khoản!`);
  }
}

async function copyActiveAccountToEmptyAccounts() {
  const src = activeSlot.value;
  if (!src || !slotHasMedia(src)) {
    toast.error('Tài khoản đang chọn chưa có ảnh/video để sao chép.');
    return;
  }
  const targets = missingPerAccountIds.value;
  if (targets.length === 0) {
    toast.info('Tất cả tài khoản đã chọn đều đã có media riêng rồi.');
    return;
  }
  let copied = 0;
  for (const accId of targets) {
    const dst = ensureAccountSlots(accId)[0];
    let ok = false;
    if (src.file) {
      ok = await loadFileIntoSlot(dst, src.file);
    } else if (src.uploadedMedia) {
      loadUploadedMediaIntoSlot(dst, src.uploadedMedia, {
        captionHtml: dst.captionHtml.trim() ? dst.captionHtml : src.captionHtml,
        ctaUrl: dst.ctaUrl.trim() ? dst.ctaUrl : src.ctaUrl,
      });
      ok = true;
    }
    if (ok) {
      dst.frameMode = src.frameMode;
      dst.bgStyle = src.bgStyle;
      dst.fitZoom = src.fitZoom;
      dst.fitOffsetX = src.fitOffsetX;
      dst.fitOffsetY = src.fitOffsetY;
      dst.coverZoom = src.coverZoom;
      dst.coverPanX = src.coverPanX;
      dst.coverPanY = src.coverPanY;
      if (!dst.captionHtml.trim() && src.captionHtml.trim()) {
        dst.captionHtml = src.captionHtml;
      }
      if (!dst.ctaUrl.trim() && src.ctaUrl.trim()) {
        dst.ctaUrl = src.ctaUrl;
      }
      copied++;
    }
  }
  toast.success(`Đã áp dụng ảnh & căn khung cho ${copied} tài khoản còn trống!`);
}

async function handleEditedImageSave(editedFile: File) {
  imageEditorOpen.value = false;
  const slot = activeSlot.value;
  if (!slot) return;
  const ok = await loadFileIntoSlot(slot, editedFile);
  if (ok) {
    await nextTick();
    redrawActivePreviewCanvases();
    toast.success(`Đã áp dụng chỉnh sửa ảnh (${slot.width}×${slot.height})!`);
  }
}

async function handleSingleOrReplacePick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (files.length === 0) return;

  // If replacing an existing item in pool mode, replace that slot instead of appending
  if (contentMode.value === 'pool' && files.length === 1 && activeSlot.value) {
    const ok = await loadFileIntoSlot(activeSlot.value, files[0]);
    if (ok) {
      await nextTick();
      redrawActivePreviewCanvases();
      toast.success('Đã thay thế media trong kho xoay vòng.');
    }
    return;
  }

  await handlePickedFilesForActiveTarget(files);
}

async function handlePoolAddPick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (files.length === 0) return;
  await handlePickedFilesForActiveTarget(files);
}

async function handleBulkAssignPick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (files.length === 0) return;
  await bulkAssignFilesToAccounts(files);
}

function handleMediaDrop(ev: DragEvent) {
  isDragOver.value = false;
  const files = Array.from(ev.dataTransfer?.files || []);
  if (files.length > 0) {
    void handlePickedFilesForActiveTarget(files);
  }
}

function triggerFilePicker() {
  fileInputRef.value?.click();
}

function handleWindowPaste(ev: ClipboardEvent) {
  if (activeTab.value !== 'post' || imageEditorOpen.value) return;
  const items = ev.clipboardData?.items;
  if (!items) return;
  const pastedFiles: File[] = [];
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) pastedFiles.push(f);
    }
  }
  if (pastedFiles.length > 0) {
    ev.preventDefault();
    void handlePickedFilesForActiveTarget(pastedFiles);
  }
}

async function uploadSlotIfNeeded(
  slot: StoryDraftSlot,
  dedupCache: Map<string, MediaAttachment>
): Promise<MediaAttachment> {
  const key = slotRenderKey(slot);
  if (!slot.file) {
    if (!slot.uploadedMedia) {
      throw new Error('Thiếu file ảnh hoặc video Story.');
    }
    const cachedInRun = key ? dedupCache.get(key) : undefined;
    if (cachedInRun) return cachedInRun;
    if (slot.lastUploadedKey === key || slot.isVideo || slot.frameMode === 'original') {
      if (key) dedupCache.set(key, slot.uploadedMedia);
      return slot.uploadedMedia;
    }
    const remoteImg = loadedImagesMap.get(slot.id) || null;
    if (!remoteImg) {
      return slot.uploadedMedia;
    }
    const outCanvas = document.createElement('canvas');
    outCanvas.width = 1080;
    outCanvas.height = 1920;
    renderSlotToCanvas(outCanvas, slot, remoteImg, false);
    const blob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Không thể xuất ảnh Story từ khung xem trước.'))),
        'image/jpeg',
        0.92
      );
    });
    const baseName = slot.name.replace(/\.[^.]+$/, '') || 'story';
    const renderedFile = new File([blob], `${baseName}_story.jpg`, { type: 'image/jpeg' });
    const uploaded = await uploadMediaFiles([renderedFile]);
    if (!uploaded[0]) throw new Error(`Tải lên "${slot.name}" thất bại.`);
    slot.uploadedMedia = uploaded[0];
    slot.lastUploadedKey = key;
    if (key) dedupCache.set(key, uploaded[0]);
    return uploaded[0];
  }

  const cachedInRun = dedupCache.get(key);
  if (cachedInRun) {
    slot.uploadedMedia = cachedInRun;
    slot.lastUploadedKey = key;
    return cachedInRun;
  }
  if (slot.uploadedMedia && slot.lastUploadedKey === key) {
    dedupCache.set(key, slot.uploadedMedia);
    return slot.uploadedMedia;
  }

  let fileToUpload: File = slot.file;
  if (!slot.isVideo) {
    const img = loadedImagesMap.get(slot.id) || null;
    const isStandardTelegramPhoto =
      (slot.file.type === 'image/jpeg' || slot.file.type === 'image/png') &&
      Math.max(slot.width, slot.height) <= 2560 &&
      slot.file.size <= 9 * 1024 * 1024;

    const needsCanvasExport = slot.frameMode !== 'original' || !isStandardTelegramPhoto;

    if (needsCanvasExport && img) {
      const outCanvas = document.createElement('canvas');
      if (slot.frameMode === 'original') {
        const maxSide = 2048;
        const ratio = Math.min(1, maxSide / Math.max(slot.width, slot.height));
        outCanvas.width = Math.max(320, Math.round(slot.width * ratio));
        outCanvas.height = Math.max(320, Math.round(slot.height * ratio));
        const ctx = outCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, outCanvas.width, outCanvas.height);
        }
      } else {
        outCanvas.width = 1080;
        outCanvas.height = 1920;
        renderSlotToCanvas(outCanvas, slot, img, false);
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        outCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Không thể xuất ảnh Story từ khung xem trước.'))),
          'image/jpeg',
          0.92
        );
      });
      const baseName = slot.name.replace(/\.[^.]+$/, '') || 'story';
      fileToUpload = new File([blob], `${baseName}_story.jpg`, { type: 'image/jpeg' });
    }
  }

  const uploaded = await uploadMediaFiles([fileToUpload]);
  if (!uploaded[0]) {
    throw new Error(`Tải lên "${slot.name}" thất bại.`);
  }
  slot.uploadedMedia = uploaded[0];
  slot.lastUploadedKey = key;
  dedupCache.set(key, uploaded[0]);
  await ensureAuthToken();
  return uploaded[0];
}

async function prepareStoryContentPayload(allowEmpty = false): Promise<{
  contentMode: StoryContentMode;
  media: MediaAttachment | null;
  scriptItems: StoryScriptItem[];
  scriptRotationMode: 'round_robin' | 'random';
  mediaPool?: MediaAttachment[];
  poolStrategy?: StoryPoolStrategy;
  perAccountContent?: Record<string, StoryAccountOverride>;
  captionHtml: string;
  ctaUrl: string | null;
}> {
  uploadingMedia.value = true;
  uploadProgressText.value = 'Đang xuất & tải ảnh...';
  const dedupCache = new Map<string, MediaAttachment>();

  try {
    if (contentMode.value === 'shared') {
      const validSlots = sharedSlots.value.filter((s) => slotHasMedia(s));
      if (validSlots.length === 0) {
        if (allowEmpty) {
          return {
            contentMode: 'shared',
            media: null,
            scriptItems: [],
            scriptRotationMode: scriptRotationMode.value,
            captionHtml: sharedSlots.value[0]?.captionHtml || '',
            ctaUrl: sharedSlots.value[0]?.ctaUrl.trim() || null,
          };
        }
        throw new Error('Hãy tải lên ảnh hoặc video cho Story.');
      }
      const items: StoryScriptItem[] = [];
      for (let i = 0; i < validSlots.length; i++) {
        uploadProgressText.value =
          validSlots.length > 1
            ? `Đang xuất & tải Story ${i + 1}/${validSlots.length}...`
            : 'Đang xuất & tải ảnh...';
        const uploaded = await uploadSlotIfNeeded(validSlots[i], dedupCache);
        items.push({
          id: validSlots[i].id,
          label: validSlots[i].label.trim() || undefined,
          media: uploaded,
          captionHtml: validSlots[i].captionHtml || '',
          ctaUrl: validSlots[i].ctaUrl.trim() || null,
        });
      }
      return {
        contentMode: 'shared',
        media: items[0].media,
        scriptItems: items,
        scriptRotationMode: scriptRotationMode.value,
        captionHtml: items[0].captionHtml,
        ctaUrl: items[0].ctaUrl || null,
      };
    }

    if (contentMode.value === 'pool') {
      const validSlots = poolSlots.value.filter((s) => slotHasMedia(s));
      if (validSlots.length === 0) {
        if (allowEmpty) {
          return {
            contentMode: 'pool',
            media: null,
            scriptItems: [],
            scriptRotationMode: scriptRotationMode.value,
            mediaPool: [],
            poolStrategy: poolStrategy.value,
            captionHtml: poolCaptionHtml.value,
            ctaUrl: poolCtaUrl.value.trim() || null,
          };
        }
        throw new Error('Hãy tải lên ít nhất 1 ảnh/video vào kho xoay vòng.');
      }
      const uploadedPool: MediaAttachment[] = [];
      for (let i = 0; i < validSlots.length; i++) {
        uploadProgressText.value = `Đang xuất & tải media ${i + 1}/${validSlots.length}...`;
        uploadedPool.push(await uploadSlotIfNeeded(validSlots[i], dedupCache));
      }
      return {
        contentMode: 'pool',
        media: uploadedPool[0],
        scriptItems: [],
        scriptRotationMode: scriptRotationMode.value,
        mediaPool: uploadedPool,
        poolStrategy: poolStrategy.value,
        captionHtml: poolCaptionHtml.value,
        ctaUrl: poolCtaUrl.value.trim() || null,
      };
    }

    // per_account mode (each account can have 1 or multiple rotating stories!)
    if (!allowEmpty && missingPerAccountIds.value.length > 0) {
      const firstMissing = missingPerAccountIds.value[0];
      editingAccountId.value = firstMissing;
      const nick = accountsStore.getAccountById(firstMissing)?.nick || firstMissing;
      throw new Error(
        `Còn ${missingPerAccountIds.value.length} tài khoản chưa có ảnh/video riêng (VD: ${nick}).`
      );
    }

    const overrides: Record<string, StoryAccountOverride> = {};
    let firstMedia: MediaAttachment | null = null;
    const accList = allowEmpty
      ? Array.from(new Set([...selectedAccountIds.value, ...Object.keys(perAccountSlotLists)]))
      : selectedAccountIds.value;

    for (let i = 0; i < accList.length; i++) {
      const accId = accList[i];
      const slots = (perAccountSlotLists[accId] || []).filter((s) => slotHasMedia(s));
      if (slots.length === 0) continue;
      const accItems: StoryScriptItem[] = [];
      for (let j = 0; j < slots.length; j++) {
        uploadProgressText.value = `Đang xuất & tải media acc ${i + 1}/${accList.length}${slots.length > 1 ? ` (Story ${j + 1}/${slots.length})` : ''}...`;
        const uploaded = await uploadSlotIfNeeded(slots[j], dedupCache);
        if (!firstMedia) firstMedia = uploaded;
        accItems.push({
          id: slots[j].id,
          label: slots[j].label.trim() || undefined,
          media: uploaded,
          captionHtml: slots[j].captionHtml || '',
          ctaUrl: slots[j].ctaUrl.trim() || null,
        });
      }
      overrides[accId] = {
        media: accItems[0].media,
        captionHtml: accItems[0].captionHtml || '',
        ctaUrl: accItems[0].ctaUrl || null,
        ...(accItems.length > 1 ? { scriptItems: accItems } : {}),
      };
    }

    return {
      contentMode: 'per_account',
      media: firstMedia,
      scriptItems: [],
      scriptRotationMode: scriptRotationMode.value,
      perAccountContent: overrides,
      captionHtml: sharedSlots.value[0]?.captionHtml || '',
      ctaUrl: sharedSlots.value[0]?.ctaUrl.trim() || null,
    };
  } finally {
    uploadingMedia.value = false;
    uploadProgressText.value = '';
  }
}

// Saved Story Scripts (Kịch bản đăng Story)
function snapshotScheduleConfig(): StoryScriptScheduleConfig {
  const endDaysSpan =
    scheduleConfig.mode !== 'once' && scheduleEndDate.value && scheduleStartDate.value
      ? Math.max(1, diffDaysInclusive(scheduleStartDate.value, scheduleEndDate.value))
      : null;
  return {
    mode: scheduleConfig.mode,
    slotMode: scheduleConfig.slotMode,
    timeOfDay: scheduleConfig.timeOfDay,
    multiTimes: [...scheduleConfig.multiTimes],
    slotStartTime: scheduleConfig.slotStartTime,
    slotEndTime: scheduleConfig.slotEndTime,
    slotRepeatValue: scheduleConfig.slotRepeatValue,
    slotRepeatUnit: scheduleConfig.slotRepeatUnit,
    daysOfWeek: [...scheduleConfig.daysOfWeek],
    intervalValue: scheduleConfig.intervalValue,
    intervalUnit: scheduleConfig.intervalUnit,
    intervalStartTime: scheduleConfig.intervalStartTime || '',
    endDaysSpan,
  };
}

function openSaveStoryScriptDrawer() {
  showSaveStoryScript.value = !showSaveStoryScript.value;
  if (showSaveStoryScript.value) {
    newStoryScriptAccountScope.value =
      selectedAccountIds.value.length === 1 && focusedAccountId.value ? 'current' : 'all';
    if (!newStoryScriptName.value.trim()) {
      const nickPrefix =
        newStoryScriptAccountScope.value === 'current' && focusedAccountDoc.value
          ? `${focusedAccountDoc.value.nick} - `
          : '';
      const countHint =
        selectedAccountIds.value.length > 0
          ? `${selectedAccountIds.value.length} acc`
          : 'Kịch bản Story';
      newStoryScriptName.value = batchName.value.trim() || `${nickPrefix}Story ${countHint}`;
    }
  }
}

async function buildCurrentStoryScriptPayload(
  name: string,
  accountId: string | null
): Promise<Omit<StoryScriptDoc, 'id' | 'kind' | 'updatedAt'>> {
  const content = await prepareStoryContentPayload(true);
  const accIds =
    accountId && selectedAccountIds.value.length === 0
      ? [accountId]
      : [...selectedAccountIds.value];
  return {
    name: name.trim(),
    accountId,
    accountIds: accIds,
    contentMode: content.contentMode,
    scriptItems: content.scriptItems,
    scriptRotationMode: content.scriptRotationMode,
    ...(content.mediaPool && content.mediaPool.length > 0
      ? { mediaPool: content.mediaPool, poolStrategy: content.poolStrategy }
      : {}),
    ...(content.perAccountContent && Object.keys(content.perAccountContent).length > 0
      ? { perAccountContent: content.perAccountContent }
      : {}),
    captionHtml: content.captionHtml,
    ctaUrl: content.ctaUrl,
    privacyMode: privacyMode.value,
    periodHours: periodHours.value,
    pinned: pinned.value,
    noforwards: noforwards.value,
    delayMinSec: Math.max(5, Number(delayMinSec.value) || 30),
    delayMaxSec: Math.max(Number(delayMinSec.value) || 30, Number(delayMaxSec.value) || 75),
    shuffleAccounts: shuffleAccounts.value,
    scheduleConfig: snapshotScheduleConfig(),
  };
}

async function saveNewStoryScript() {
  const name = newStoryScriptName.value.trim();
  if (!name) {
    toast.error('Hãy nhập tên cho kịch bản đăng Story.');
    return;
  }
  const hasAnyMedia =
    sharedSlots.value.some((s) => slotHasMedia(s)) ||
    poolSlots.value.some((s) => slotHasMedia(s)) ||
    Object.values(perAccountSlotLists).some((list) => list.some((s) => slotHasMedia(s)));
  if (selectedAccountIds.value.length === 0 && !hasAnyMedia) {
    toast.error('Hãy chọn tài khoản hoặc thêm ảnh/video Story trước khi lưu kịch bản.');
    return;
  }
  savingStoryScript.value = true;
  try {
    const accId =
      newStoryScriptAccountScope.value === 'current' && focusedAccountId.value
        ? focusedAccountId.value
        : null;
    const payload = await buildCurrentStoryScriptPayload(name, accId);
    const id = await schedulesStore.saveStoryScript(payload);
    activeStoryScriptId.value = id;
    newStoryScriptName.value = '';
    showSaveStoryScript.value = false;
    toast.success(
      `Đã lưu kịch bản Story "${name}" (${payload.accountIds.length} acc + lịch đăng)!`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingStoryScript.value = false;
  }
}

async function updateActiveStoryScript() {
  const cur = activeStoryScript.value;
  if (!cur) return;
  savingStoryScript.value = true;
  try {
    const payload = await buildCurrentStoryScriptPayload(cur.name, cur.accountId ?? null);
    await schedulesStore.saveStoryScript(payload, cur.id);
    toast.success(`Đã cập nhật kịch bản Story "${cur.name}"!`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingStoryScript.value = false;
  }
}

function hydrateScheduleConfigFromSnapshot(cfg?: StoryScriptScheduleConfig | null) {
  const base = createDefaultStoryScheduleConfig(cfg || undefined);
  Object.assign(scheduleConfig, base);
  const today = todayLocalDateInput();
  scheduleStartDate.value = today;
  scheduleEndDate.value =
    base.endDaysSpan && base.endDaysSpan >= 1
      ? addDaysToYmd(today, base.endDaysSpan - 1)
      : '';
}

function applyStoryScript(script: StoryScriptDoc, scheduleAndAccountsOnly = false) {
  // 1. Restore selected accounts
  const validKnownIds = new Set(accountsStore.orderedAccounts.map((a) => a.id));
  const restoredIds = (script.accountIds || []).filter((id) =>
    validKnownIds.size > 0 ? validKnownIds.has(id) : true
  );
  if (restoredIds.length > 0) {
    selectedAccountIds.value = restoredIds;
  } else if (script.accountId && validKnownIds.has(script.accountId)) {
    selectedAccountIds.value = [script.accountId];
  }

  // 2. Restore Story options & schedule settings
  privacyMode.value = script.privacyMode || 'all';
  periodHours.value = script.periodHours || 24;
  pinned.value = Boolean(script.pinned);
  noforwards.value = Boolean(script.noforwards);
  delayMinSec.value = script.delayMinSec || 30;
  delayMaxSec.value = script.delayMaxSec || 75;
  shuffleAccounts.value = script.shuffleAccounts !== false;
  scriptRotationMode.value = script.scriptRotationMode || 'round_robin';
  hydrateScheduleConfigFromSnapshot(script.scheduleConfig);

  // 3. Optionally restore Story media + captions + CTA
  if (!scheduleAndAccountsOnly) {
    contentMode.value = script.contentMode || 'shared';
    poolStrategy.value = script.poolStrategy || 'round_robin';
    batchName.value = script.name;

    if (script.contentMode === 'pool') {
      for (const s of poolSlots.value) clearSlotMedia(s);
      poolSlots.value = (script.mediaPool || []).map((m) => {
        const slot = createDraftSlot('pool');
        loadUploadedMediaIntoSlot(slot, m);
        return slot;
      });
      activePoolIdx.value = 0;
      poolCaptionHtml.value = script.captionHtml || '';
      poolCtaUrl.value = script.ctaUrl || '';
    } else if (script.contentMode === 'per_account' && script.perAccountContent) {
      for (const list of Object.values(perAccountSlotLists)) {
        for (const s of list) clearSlotMedia(s);
      }
      for (const key of Object.keys(perAccountSlotLists)) {
        delete perAccountSlotLists[key];
        delete perAccountActiveIdx[key];
      }
      for (const [accId, ov] of Object.entries(script.perAccountContent)) {
        const items = Array.isArray(ov.scriptItems) && ov.scriptItems.length > 0
          ? ov.scriptItems
          : ov.media
            ? [
                {
                  id: `acc_${accId}_1`,
                  media: ov.media,
                  captionHtml: ov.captionHtml || '',
                  ctaUrl: ov.ctaUrl || null,
                },
              ]
            : [];
        perAccountSlotLists[accId] =
          items.length > 0
            ? items.map((it) => {
                const slot = createDraftSlot(`acc_${accId}`, it.label || '');
                loadUploadedMediaIntoSlot(slot, it.media, {
                  label: it.label || '',
                  captionHtml: it.captionHtml || '',
                  ctaUrl: it.ctaUrl || '',
                });
                return slot;
              })
            : [createDraftSlot(`acc_${accId}`)];
        perAccountActiveIdx[accId] = 0;
      }
      for (const accId of selectedAccountIds.value) {
        ensureAccountSlots(accId);
      }
      if (selectedAccountIds.value.length > 0) {
        editingAccountId.value = selectedAccountIds.value[0];
      }
    } else {
      for (const s of sharedSlots.value) clearSlotMedia(s);
      const items = Array.isArray(script.scriptItems) ? script.scriptItems : [];
      if (items.length > 0) {
        sharedSlots.value = items.map((it) => {
          const slot = createDraftSlot('shared', it.label || '');
          loadUploadedMediaIntoSlot(slot, it.media, {
            label: it.label || '',
            captionHtml: it.captionHtml || '',
            ctaUrl: it.ctaUrl || '',
          });
          return slot;
        });
      } else {
        const emptySlot = createDraftSlot('shared');
        emptySlot.captionHtml = script.captionHtml || '';
        emptySlot.ctaUrl = script.ctaUrl || '';
        sharedSlots.value = [emptySlot];
      }
      activeSharedIdx.value = 0;
    }
  }

  activeStoryScriptId.value = script.id;
  editingScheduleId.value = null;
  toast.success(
    scheduleAndAccountsOnly
      ? `Đã áp ${selectedAccountIds.value.length} tài khoản & lịch từ kịch bản "${script.name}" (giữ nguyên Story đang soạn).`
      : `Đã nạp kịch bản "${script.name}" (${selectedAccountIds.value.length} acc + lịch + nội dung Story)!`
  );
}

async function removeStoryScript(script: StoryScriptDoc) {
  const ok = await confirmModal.ask({
    title: 'Xoá kịch bản đăng Story',
    message: `Xoá kịch bản "${script.name}"? Các lịch hẹn đang chạy vẫn giữ nguyên.`,
    confirmText: 'Xoá kịch bản',
    variant: 'danger',
  });
  if (!ok) return;
  await schedulesStore.deleteStoryScript(script.id);
  if (activeStoryScriptId.value === script.id) {
    activeStoryScriptId.value = null;
  }
  toast.info(`Đã xoá kịch bản "${script.name}".`);
}

function loadScheduleIntoEditor(sc: StoryScheduleDoc) {
  editingScheduleId.value = sc.id;
  activeStoryScriptId.value = null;
  batchName.value = sc.name;
  selectedAccountIds.value = [...(sc.accountIds || [])];
  privacyMode.value = sc.privacyMode || 'all';
  periodHours.value = sc.periodHours || 24;
  pinned.value = Boolean(sc.pinned);
  noforwards.value = Boolean(sc.noforwards);
  delayMinSec.value = sc.delayMinSec || 35;
  delayMaxSec.value = sc.delayMaxSec || 80;
  shuffleAccounts.value = sc.shuffleAccounts !== false;
  scriptRotationMode.value = sc.scriptRotationMode || 'round_robin';
  contentMode.value = sc.contentMode || 'shared';
  poolStrategy.value = sc.poolStrategy || 'round_robin';

  // Hydrate schedule settings
  scheduleConfig.mode = sc.mode || 'daily';
  if (sc.mode === 'daily' || sc.mode === 'weekly') {
    if (Array.isArray(sc.timeSlots) && sc.timeSlots.length > 1) {
      scheduleConfig.slotMode = 'multi';
      scheduleConfig.multiTimes = [...sc.timeSlots];
      scheduleConfig.timeOfDay = sc.timeSlots[0];
    } else {
      scheduleConfig.slotMode = 'single';
      scheduleConfig.timeOfDay = sc.timeSlots?.[0] || sc.timeOfDay || '09:00';
    }
    if (Array.isArray(sc.daysOfWeek) && sc.daysOfWeek.length > 0) {
      scheduleConfig.daysOfWeek = [...sc.daysOfWeek];
    }
  } else if (sc.mode === 'interval') {
    const mins = Math.max(15, Number(sc.intervalMinutes || 360));
    if (mins % 60 === 0) {
      scheduleConfig.intervalValue = mins / 60;
      scheduleConfig.intervalUnit = 'hours';
    } else {
      scheduleConfig.intervalValue = mins;
      scheduleConfig.intervalUnit = 'minutes';
    }
    scheduleConfig.intervalStartTime = sc.timeOfDay || '';
  } else if (sc.mode === 'once' && sc.nextRunAt) {
    const d = new Date(sc.nextRunAt);
    const pad = (n: number) => String(n).padStart(2, '0');
    scheduleOnceAt.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  scheduleStartDate.value = sc.startDate || todayLocalDateInput();
  scheduleEndDate.value = sc.endDate || '';

  // Hydrate media & story items
  if (sc.contentMode === 'pool') {
    for (const s of poolSlots.value) clearSlotMedia(s);
    poolSlots.value = (sc.mediaPool && sc.mediaPool.length > 0 ? sc.mediaPool : [sc.media]).map(
      (m) => {
        const slot = createDraftSlot('pool');
        loadUploadedMediaIntoSlot(slot, m);
        return slot;
      }
    );
    activePoolIdx.value = 0;
    poolCaptionHtml.value = sc.captionHtml || '';
    poolCtaUrl.value = sc.ctaUrl || '';
  } else if (sc.contentMode === 'per_account' && sc.perAccountContent) {
    for (const list of Object.values(perAccountSlotLists)) {
      for (const s of list) clearSlotMedia(s);
    }
    for (const key of Object.keys(perAccountSlotLists)) {
      delete perAccountSlotLists[key];
      delete perAccountActiveIdx[key];
    }
    for (const [accId, ov] of Object.entries(sc.perAccountContent)) {
      const items =
        Array.isArray(ov.scriptItems) && ov.scriptItems.length > 0
          ? ov.scriptItems
          : ov.media
            ? [
                {
                  id: `acc_${accId}_1`,
                  media: ov.media,
                  captionHtml: ov.captionHtml || '',
                  ctaUrl: ov.ctaUrl || null,
                },
              ]
            : [];
      perAccountSlotLists[accId] =
        items.length > 0
          ? items.map((it) => {
              const slot = createDraftSlot(`acc_${accId}`, it.label || '');
              loadUploadedMediaIntoSlot(slot, it.media, {
                label: it.label || '',
                captionHtml: it.captionHtml || '',
                ctaUrl: it.ctaUrl || '',
              });
              return slot;
            })
          : [createDraftSlot(`acc_${accId}`)];
      perAccountActiveIdx[accId] = 0;
    }
    if (selectedAccountIds.value.length > 0) {
      editingAccountId.value = selectedAccountIds.value[0];
    }
  } else {
    for (const s of sharedSlots.value) clearSlotMedia(s);
    const items =
      Array.isArray(sc.scriptItems) && sc.scriptItems.length > 0
        ? sc.scriptItems
        : [
            {
              id: 'shared_1',
              media: sc.media,
              captionHtml: sc.captionHtml || '',
              ctaUrl: sc.ctaUrl || null,
            },
          ];
    sharedSlots.value = items.map((it) => {
      const slot = createDraftSlot('shared', it.label || '');
      loadUploadedMediaIntoSlot(slot, it.media, {
        label: it.label || '',
        captionHtml: it.captionHtml || '',
        ctaUrl: it.ctaUrl || '',
      });
      return slot;
    });
    activeSharedIdx.value = 0;
  }

  activeTab.value = 'post';
  toast.info(`Đang sửa lịch hẹn "${sc.name}". Sửa xong bấm "Cập nhật lịch hẹn".`);
}

async function handleRunScheduleNow(sc: StoryScheduleDoc) {
  try {
    await storiesStore.runScheduleNow(sc.id);
    toast.success(`Đã khởi chạy ngay 1 đợt đăng Story từ lịch "${sc.name}"!`);
    activeTab.value = 'post';
  } catch (err) {
    toast.error((err as Error).message);
  }
}

onMounted(async () => {
  storiesStore.start();
  await ensureAuthToken();
  const firstOnline = accountsStore.onlineAccounts[0] || accountsStore.orderedAccounts[0];
  if (firstOnline) {
    inspectAccountId.value = firstOnline.id;
  }
  tickTimer = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 1000);
  window.addEventListener('paste', handleWindowPaste);
});

onBeforeUnmount(() => {
  if (tickTimer) window.clearInterval(tickTimer);
  window.removeEventListener('paste', handleWindowPaste);
  for (const s of sharedSlots.value) clearSlotMedia(s);
  for (const s of poolSlots.value) clearSlotMedia(s);
  for (const list of Object.values(perAccountSlotLists)) {
    for (const s of list) clearSlotMedia(s);
  }
});

function toggleAccountSelection(accountId: string) {
  if (selectedAccountIds.value.includes(accountId)) {
    selectedAccountIds.value = selectedAccountIds.value.filter((id) => id !== accountId);
  } else {
    selectedAccountIds.value = [...selectedAccountIds.value, accountId];
  }
}

function selectAllOnlineAccounts() {
  selectedAccountIds.value = accountsStore.onlineAccounts.map((a) => a.id);
}

function selectCapableAccounts() {
  const capable = accountsStore.onlineAccounts
    .filter((a) => storiesStore.capabilities[a.id]?.canSend)
    .map((a) => a.id);
  if (capable.length === 0) {
    toast.info('Chưa có acc nào báo còn lượt Story — hãy bấm "Kiểm tra quyền Story" trước.');
    return;
  }
  selectedAccountIds.value = capable;
}

async function handleCheckCapabilities() {
  try {
    await storiesStore.checkCapabilities();
    toast.success('Đã kiểm tra quyền Story & đồng bộ trạng thái Thường/Premium!');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function handlePostNow() {
  if (selectedAccountIds.value.length === 0) {
    toast.error('Hãy chọn ít nhất 1 tài khoản.');
    return;
  }
  submitting.value = true;
  try {
    const content = await prepareStoryContentPayload();
    if (!content.media) {
      throw new Error('Hãy tải lên ảnh hoặc video cho Story.');
    }
    await storiesStore.createBatch({
      name: batchName.value.trim() || undefined,
      accountIds: selectedAccountIds.value,
      contentMode: content.contentMode,
      media: content.media,
      mediaPool: content.mediaPool,
      poolStrategy: content.poolStrategy,
      perAccountContent: content.perAccountContent,
      ...(content.scriptItems.length > 0
        ? {
            scriptItems: content.scriptItems,
            scriptRotationMode: content.scriptRotationMode,
          }
        : {}),
      captionHtml: content.captionHtml,
      privacyMode: privacyMode.value,
      periodHours: periodHours.value,
      pinned: pinned.value,
      noforwards: noforwards.value,
      ctaUrl: content.ctaUrl,
      delayMinSec: Math.max(5, Number(delayMinSec.value) || 30),
      delayMaxSec: Math.max(Number(delayMinSec.value) || 30, Number(delayMaxSec.value) || 75),
      shuffleAccounts: shuffleAccounts.value,
      autoStart: true,
    });
    toast.success(`Đã khởi chạy đăng Story giãn cách cho ${selectedAccountIds.value.length} tài khoản!`);
    batchName.value = '';
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

async function handleSaveSchedule() {
  if (selectedAccountIds.value.length === 0) {
    toast.error('Hãy chọn ít nhất 1 tài khoản cho lịch hẹn Story.');
    return;
  }
  const isDW = scheduleConfig.mode === 'daily' || scheduleConfig.mode === 'weekly';
  const effectiveSlots = isDW ? scheduleEffectiveTimeSlots.value : undefined;
  if (isDW && (!effectiveSlots || effectiveSlots.length === 0)) {
    toast.error('Hãy chọn ít nhất 1 khung giờ đăng hợp lệ trong ngày.');
    return;
  }
  if (scheduleConfig.mode === 'weekly' && scheduleConfig.daysOfWeek.length === 0) {
    toast.error('Hãy chọn ít nhất 1 thứ trong tuần.');
    return;
  }
  if (
    scheduleConfig.mode !== 'once' &&
    scheduleStartDate.value &&
    scheduleEndDate.value &&
    scheduleEndDate.value < scheduleStartDate.value
  ) {
    toast.error('Tới ngày phải lớn hơn hoặc bằng Từ ngày.');
    return;
  }

  savingSchedule.value = true;
  try {
    let nextRunAt: number | null = null;
    if (scheduleConfig.mode === 'once') {
      if (!scheduleOnceAt.value) {
        toast.error('Hãy chọn ngày giờ chạy cho lịch 1 lần.');
        return;
      }
      nextRunAt = new Date(scheduleOnceAt.value).getTime();
      if (!Number.isFinite(nextRunAt) || nextRunAt <= Date.now() + 15_000) {
        toast.error('Thời gian chạy lịch 1 lần phải lớn hơn hiện tại.');
        return;
      }
    }
    const content = await prepareStoryContentPayload();
    if (!content.media) {
      throw new Error('Hãy tải lên ảnh hoặc video cho lịch hẹn Story.');
    }
    const effectiveTimeOfDay = isDW
      ? effectiveSlots?.[0] || scheduleConfig.timeOfDay
      : scheduleConfig.mode === 'interval'
        ? scheduleConfig.intervalStartTime || undefined
        : undefined;
    const effectiveIntervalMin = getStoryIntervalMinutes(scheduleConfig);

    await storiesStore.saveSchedule({
      ...(editingScheduleId.value ? { id: editingScheduleId.value } : {}),
      name: batchName.value.trim() || `Lịch Story (${selectedAccountIds.value.length} acc)`,
      enabled: true,
      mode: scheduleConfig.mode,
      accountIds: selectedAccountIds.value,
      contentMode: content.contentMode,
      media: content.media,
      mediaPool: content.mediaPool,
      poolStrategy: content.poolStrategy,
      perAccountContent: content.perAccountContent,
      ...(content.scriptItems.length > 0
        ? {
            scriptItems: content.scriptItems,
            scriptRotationMode: content.scriptRotationMode,
          }
        : {}),
      ...(content.contentMode === 'per_account'
        ? { scriptRotationMode: content.scriptRotationMode }
        : {}),
      captionHtml: content.captionHtml,
      privacyMode: privacyMode.value,
      periodHours: periodHours.value,
      pinned: pinned.value,
      noforwards: noforwards.value,
      ctaUrl: content.ctaUrl,
      delayMinSec: Math.max(5, Number(delayMinSec.value) || 35),
      delayMaxSec: Math.max(Number(delayMinSec.value) || 35, Number(delayMaxSec.value) || 80),
      shuffleAccounts: shuffleAccounts.value,
      timeOfDay: effectiveTimeOfDay,
      ...(effectiveSlots && effectiveSlots.length > 0 ? { timeSlots: effectiveSlots } : {}),
      daysOfWeek: [...scheduleConfig.daysOfWeek],
      intervalMinutes: effectiveIntervalMin,
      startDate: scheduleConfig.mode !== 'once' ? scheduleStartDate.value || null : null,
      endDate: scheduleConfig.mode !== 'once' ? scheduleEndDate.value || null : null,
      timezone: 'Asia/Ho_Chi_Minh',
      nextRunAt,
    });
    toast.success(
      editingScheduleId.value
        ? 'Đã cập nhật lịch hẹn đăng Story!'
        : 'Đã lưu lịch hẹn đăng Story định kỳ!'
    );
    editingScheduleId.value = null;
    activeTab.value = 'schedules';
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingSchedule.value = false;
  }
}

function toggleScheduleDay(dayVal: number) {
  if (scheduleConfig.daysOfWeek.includes(dayVal)) {
    if (scheduleConfig.daysOfWeek.length > 1) {
      scheduleConfig.daysOfWeek = scheduleConfig.daysOfWeek.filter((d) => d !== dayVal);
    }
  } else {
    scheduleConfig.daysOfWeek = [...scheduleConfig.daysOfWeek, dayVal];
  }
}

function toggleScheduleMultiTime(t: string) {
  if (scheduleConfig.multiTimes.includes(t)) {
    scheduleConfig.multiTimes = scheduleConfig.multiTimes.filter((x) => x !== t);
  } else {
    scheduleConfig.multiTimes = [...scheduleConfig.multiTimes, t].sort();
  }
}

function addCustomScheduleTime() {
  const clean = customScheduleTime.value.trim();
  if (!/^\d{2}:\d{2}$/.test(clean)) return;
  if (!scheduleConfig.multiTimes.includes(clean)) {
    scheduleConfig.multiTimes = [...scheduleConfig.multiTimes, clean].sort();
  }
}

function onScheduleStartDateChange(newStart: string) {
  scheduleStartDate.value = newStart;
  if (newStart && scheduleEndDate.value && scheduleEndDate.value < newStart) {
    scheduleEndDate.value = newStart;
  }
}

function onScheduleEndDateChange(newEnd: string) {
  if (!newEnd) {
    scheduleEndDate.value = '';
    return;
  }
  if (scheduleStartDate.value && newEnd < scheduleStartDate.value) {
    scheduleEndDate.value = scheduleStartDate.value;
    return;
  }
  scheduleEndDate.value = newEnd;
}

function applyScheduleEndDaysPreset(days: number | null) {
  if (days === null) {
    scheduleEndDate.value = '';
    return;
  }
  const base = scheduleStartDate.value || todayLocalDateInput();
  if (!scheduleStartDate.value) scheduleStartDate.value = base;
  scheduleEndDate.value = addDaysToYmd(base, Math.max(1, days) - 1);
}

async function loadStoriesForSelectedAccount(accId?: string) {
  const target = accId || inspectAccountId.value;
  if (!target) return;
  inspectAccountId.value = target;
  loadingActiveStories.value = true;
  try {
    await storiesStore.fetchActiveStories(target);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    loadingActiveStories.value = false;
  }
}

async function openStoryViewers(story: ActiveStoryItem) {
  viewersModal.value = {
    open: true,
    accountId: story.accountId,
    storyId: story.storyId,
    loading: true,
    totalCount: story.viewsCount,
    viewers: [],
  };
  try {
    const res = await storiesStore.fetchViews(story.accountId, story.storyId);
    viewersModal.value.viewers = res.viewers;
    viewersModal.value.totalCount = res.totalCount;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    viewersModal.value.loading = false;
  }
}

async function openDmWithViewer(accountId: string, viewer: StoryViewerItem) {
  try {
    const res = await dispatchWorkerCommand<{ conversationId?: string }>(
      'open_chat_by_target',
      { accountId, target: viewer.username ? `@${viewer.username}` : viewer.userId },
      accountId,
      25_000
    );
    if (res.conversationId) {
      inboxStore.selectConversation(res.conversationId);
      viewersModal.value.open = false;
      await router.push({ path: '/inbox', query: { conv: res.conversationId } });
    }
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function handleDeleteLiveStory(story: ActiveStoryItem) {
  const ok = await confirmModal.ask({
    title: 'Xóa Story này?',
    message: `Story #${story.storyId} sẽ bị gỡ khỏi Telegram ngay lập tức.`,
    confirmText: 'Xóa Story',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await storiesStore.deleteActiveStory(story.accountId, story.storyId);
    toast.success('Đã xóa Story.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function formatCountdown(targetTs?: number | null): string {
  if (!targetTs) return '';
  const diff = Math.max(0, Math.ceil((targetTs - nowTick.value) / 1000));
  if (diff <= 0) return 'Sắp chạy...';
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return m > 0 ? `${m}p ${s}s` : `${s}s`;
}

function formatDateTime(ts?: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden bg-slate-950 text-slate-100">
    <!-- Header -->
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-900/90 px-4 py-3 sm:px-6">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <Sparkles class="h-5 w-5 text-fuchsia-400" />
          <h2 class="truncate text-base font-bold text-white">Đăng Story đa tài khoản</h2>
          <span
            v-if="storiesStore.runningCount > 0"
            class="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-500/40"
          >
            {{ storiesStore.runningCount }} đợt đang chạy
          </span>
          <span
            v-if="activeStoryList.length > 1"
            class="rounded-full bg-fuchsia-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-fuchsia-300 ring-1 ring-fuchsia-500/30"
          >
            Xoay vòng {{ activeStoryList.length }} Story
          </span>
          <span
            v-if="activeStoryScript"
            class="rounded-full bg-violet-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-violet-200 ring-1 ring-violet-500/35"
          >
            Đang dùng: {{ activeStoryScript.name }}
          </span>
        </div>
        <p class="mt-0.5 text-xs text-slate-400">
          Lưu kịch bản đăng Story, xoay vòng nhiều Story theo giờ hoặc gắn Story riêng từng acc — luôn giãn cách chống ban.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="rounded-xl border border-slate-700 bg-slate-800/90 p-1.5 text-slate-300 transition hover:border-rose-500/50 hover:text-rose-300"
          title="Làm mới nháp Story hiện tại"
          @click="resetStoryDraft"
        >
          <RotateCcw class="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          :disabled="storiesStore.checkingCapabilities"
          class="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-sky-500/60 hover:text-white disabled:opacity-50"
          @click="handleCheckCapabilities"
        >
          <Loader2 v-if="storiesStore.checkingCapabilities" class="h-3.5 w-3.5 animate-spin text-sky-400" />
          <RefreshCw v-else class="h-3.5 w-3.5 text-sky-400" />
          <span>Kiểm tra quyền Story &amp; Premium</span>
        </button>

        <div class="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
          <button
            type="button"
            class="rounded-lg px-3 py-1.5 font-semibold transition"
            :class="activeTab === 'post' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
            @click="activeTab = 'post'"
          >
            Đăng Story
          </button>
          <button
            type="button"
            class="rounded-lg px-3 py-1.5 font-semibold transition"
            :class="activeTab === 'schedules' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
            @click="activeTab = 'schedules'"
          >
            Lịch hẹn ({{ storiesStore.schedules.length }})
          </button>
          <button
            type="button"
            class="rounded-lg px-3 py-1.5 font-semibold transition"
            :class="activeTab === 'live' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
            @click="activeTab = 'live'; loadStoriesForSelectedAccount()"
          >
            Story đang live
          </button>
        </div>
      </div>
    </header>

    <!-- Content -->
    <div class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <!-- TAB 1: COMPOSER & LIVE BATCHES -->
      <div v-if="activeTab === 'post'" class="mx-auto grid max-w-7xl grid-cols-1 gap-5 xl:grid-cols-12">
        <!-- Left: Story Composer -->
        <div class="space-y-4 xl:col-span-7">
          <!-- Saved Story Scripts Bar (Kịch bản đăng Story: Acc + Lịch + Nội dung Story) -->
          <section class="space-y-2.5 rounded-2xl border border-violet-500/25 bg-slate-900/80 p-3.5 text-xs">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                  <div class="flex items-center gap-1.5 font-bold text-white">
                    <BookmarkCheck class="h-4 w-4 text-violet-400" />
                    <span>Kịch bản Story đã lưu (Acc + Lịch)</span>
                  </div>
                  <div class="inline-flex rounded-lg bg-slate-950 p-0.5 text-[10.5px] font-semibold ring-1 ring-slate-800">
                    <button
                      type="button"
                      class="rounded-md px-2 py-0.5 transition"
                      :class="
                        storyScriptFilter === 'account'
                          ? 'bg-violet-500/25 text-violet-200'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="storyScriptFilter = 'account'"
                    >
                      {{ focusedAccountDoc ? `Của ${focusedAccountDoc.nick}` : 'Nick này' }} ({{ currentNickStoryScriptsCount }})
                    </button>
                    <button
                      type="button"
                      class="rounded-md px-2 py-0.5 transition"
                      :class="
                        storyScriptFilter === 'all'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="storyScriptFilter = 'all'"
                    >
                      Tất cả ({{ schedulesStore.storyScripts.length }})
                    </button>
                  </div>
                </div>
                <p class="text-[11px] text-slate-400">
                  Lưu sẵn <b class="text-slate-300">danh sách acc + bộ Story + giờ hẹn &amp; giãn cách</b> để lần sau bấm 1 cái là điền sẵn, không phải chọn lại từ đầu.
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  v-if="activeStoryScript"
                  type="button"
                  :disabled="savingStoryScript || uploadingMedia"
                  class="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/35 transition hover:bg-emerald-500/25 disabled:opacity-50"
                  :title="`Ghi đè tài khoản, lịch & Story hiện tại vào kịch bản '${activeStoryScript.name}'`"
                  @click="updateActiveStoryScript"
                >
                  <Loader2 v-if="savingStoryScript" class="h-3 w-3 animate-spin" />
                  <Save v-else class="h-3 w-3" />
                  <span>Lưu đè "{{ activeStoryScript.name }}"</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 rounded-lg bg-violet-500/20 px-2.5 py-1 text-[11px] font-semibold text-violet-200 ring-1 ring-violet-500/40 transition hover:bg-violet-500/30"
                  @click="openSaveStoryScriptDrawer"
                >
                  <Plus class="h-3 w-3" />
                  <span>Lưu cấu hình hiện tại</span>
                </button>
              </div>
            </div>

            <!-- Inline Save New Story Script Box -->
            <div
              v-if="showSaveStoryScript"
              class="space-y-2 rounded-xl border border-violet-500/35 bg-slate-950/90 p-2.5"
            >
              <p class="text-[10.5px] text-violet-200/90">
                Sẽ lưu lại: <b>{{ selectedAccountIds.length }} tài khoản</b> đang tích + <b>bộ Story đang soạn</b> (tự tải media lên Worker) + <b>quyền xem, giãn cách &amp; lịch hẹn</b> bên dưới.
              </p>
              <div class="flex flex-wrap items-center gap-2">
                <input
                  v-model="newStoryScriptName"
                  type="text"
                  placeholder="Đặt tên dễ nhớ (VD: Story ưu đãi sáng - 11 acc, mỗi 4h)..."
                  class="min-w-52 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-500"
                  @keydown.enter.prevent="saveNewStoryScript"
                />
                <select
                  v-model="newStoryScriptAccountScope"
                  class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 outline-none focus:border-violet-500"
                >
                  <option v-if="focusedAccountDoc" value="current">
                    Lưu riêng cho nick {{ focusedAccountDoc.nick }}
                  </option>
                  <option value="all">Lưu chung (nhiều nick)</option>
                </select>
                <button
                  type="button"
                  :disabled="savingStoryScript || uploadingMedia"
                  class="inline-flex items-center gap-1 rounded-lg bg-violet-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-400 disabled:opacity-50"
                  @click="saveNewStoryScript"
                >
                  <Loader2 v-if="savingStoryScript || uploadingMedia" class="h-3.5 w-3.5 animate-spin" />
                  <Save v-else class="h-3.5 w-3.5" />
                  <span>{{ uploadingMedia ? 'Đang tải media...' : 'Lưu lại' }}</span>
                </button>
                <button
                  type="button"
                  class="rounded-lg p-1 text-slate-400 hover:text-white"
                  @click="showSaveStoryScript = false"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>
            </div>

            <!-- Saved Story Scripts List -->
            <div
              v-if="visibleStoryScripts.length === 0"
              class="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-3 py-2 text-[11px] leading-relaxed text-slate-400"
            >
              Chưa có kịch bản Story nào{{ storyScriptFilter === 'account' && focusedAccountDoc ? ` cho nick ${focusedAccountDoc.nick}` : '' }}.
              <span class="text-slate-300">Cách dùng:</span>
              <b>(1)</b> Tích chọn các tài khoản bên dưới → <b>(2)</b> Soạn Story (1 hoặc nhiều Story xoay vòng) &amp; chọn lịch hẹn → <b>(3)</b> Bấm <b class="text-violet-300">Lưu cấu hình hiện tại</b>.
              Lần sau chỉ cần bấm 1 cái là điền sẵn!
            </div>

            <div v-else class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div
                v-for="sc in visibleStoryScripts"
                :key="sc.id"
                class="flex flex-col justify-between gap-2 rounded-xl border p-2.5 transition"
                :class="
                  activeStoryScriptId === sc.id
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
                      <b class="text-sky-300">{{ sc.accountIds?.length || 0 }} acc</b>
                      <template v-if="sc.contentMode === 'pool'">
                        · <b class="text-fuchsia-300">Xoay {{ sc.mediaPool?.length || 0 }} media</b>
                      </template>
                      <template v-else-if="sc.contentMode === 'per_account'">
                        · <b class="text-emerald-300">Riêng từng acc</b>
                      </template>
                      <template v-else-if="sc.scriptItems && sc.scriptItems.length > 1">
                        · <b class="text-fuchsia-300">{{ sc.scriptItems.length }} Story xoay vòng</b>
                      </template>
                      · {{ describeStoryScriptSchedule(sc) }}
                    </p>
                  </div>
                  <button
                    type="button"
                    class="shrink-0 rounded-md p-1 text-slate-500 transition hover:bg-slate-800 hover:text-rose-400"
                    title="Xoá kịch bản này"
                    @click="removeStoryScript(sc)"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </button>
                </div>

                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    class="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-violet-500/20 px-2.5 py-1 text-[10.5px] font-semibold text-violet-200 transition hover:bg-violet-500/30"
                    title="Điền sẵn toàn bộ: Tài khoản + Lịch đăng + Bộ Story đã lưu"
                    @click="applyStoryScript(sc, false)"
                  >
                    <Check class="h-3 w-3" />
                    <span>Dùng hết (Acc + Lịch + Story)</span>
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[10.5px] font-semibold text-sky-300 transition hover:border-sky-500/50 hover:bg-sky-500/10"
                    title="Chỉ chọn lại danh sách Tài khoản & Giờ hẹn, giữ nguyên ảnh/caption mới bạn đang soạn"
                    @click="applyStoryScript(sc, true)"
                  >
                    <CalendarClock class="h-3 w-3" />
                    <span>Chỉ lấy Acc &amp; Lịch</span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          <!-- Step 1: Account Picker -->
          <section class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <Users class="h-4 w-4 text-sky-400" />
                <h3 class="text-sm font-bold text-white">
                  1. Chọn tài khoản đăng Story ({{ selectedAccountIds.length }}/{{ accountsStore.orderedAccounts.length }})
                </h3>
              </div>
              <div class="flex flex-wrap gap-1.5 text-[11px]">
                <button
                  type="button"
                  class="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 font-semibold text-slate-200 hover:border-sky-500/60"
                  @click="selectAllOnlineAccounts"
                >
                  Chọn acc Online ({{ accountsStore.onlineAccounts.length }})
                </button>
                <button
                  type="button"
                  class="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-300 hover:bg-emerald-500/20"
                  @click="selectCapableAccounts"
                >
                  Chỉ chọn acc còn lượt
                </button>
                <button
                  v-if="selectedAccountIds.length > 0"
                  type="button"
                  class="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-400 hover:text-white"
                  @click="selectedAccountIds = []"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>

            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                v-for="acc in accountsStore.orderedAccounts"
                :key="acc.id"
                type="button"
                class="flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition"
                :class="
                  selectedAccountIds.includes(acc.id)
                    ? 'border-sky-500 bg-sky-500/12'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                "
                @click="toggleAccountSelection(acc.id)"
              >
                <TelegramAvatar
                  :account-id="acc.id"
                  entity-id="me"
                  :has-photo="acc.hasPhoto"
                  :name="acc.nick"
                  :fallback-color="acc.color"
                  size="sm"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-xs font-bold text-white">{{ acc.nick }}</span>
                    <span
                      v-if="acc.isPremium"
                      class="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300"
                    >
                      <Crown class="h-2.5 w-2.5" /> Premium
                    </span>
                    <span
                      v-else
                      class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400"
                    >
                      Thường
                    </span>
                  </div>
                  <div class="mt-0.5 truncate text-[11px]">
                    <span v-if="acc.status !== 'online'" class="text-slate-500">Offline</span>
                    <span
                      v-else-if="storiesStore.capabilities[acc.id]?.canSend"
                      class="text-emerald-400"
                    >
                      Đăng được · còn {{ storiesStore.capabilities[acc.id]?.countRemains }} lượt
                    </span>
                    <span
                      v-else-if="storiesStore.capabilities[acc.id]?.error"
                      class="text-amber-400"
                    >
                      {{ storiesStore.capabilities[acc.id]?.error }}
                    </span>
                    <span v-else class="text-slate-400">Online · chưa kiểm tra lượt Story</span>
                  </div>
                </div>
                <span
                  class="flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px]"
                  :class="
                    selectedAccountIds.includes(acc.id)
                      ? 'border-sky-400 bg-sky-500 text-white'
                      : 'border-slate-600'
                  "
                >
                  <CheckCircle2 v-if="selectedAccountIds.includes(acc.id)" class="h-3 w-3" />
                </span>
              </button>
            </div>
          </section>

          <!-- Step 2: Story Content (3 Modes + Live Preview + Toolkit) -->
          <section class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-sm font-bold text-white">
                2. Nội dung Story &amp; Ảnh / Video (mọi kích thước)
              </h3>
              <span class="text-[11px] text-slate-400">
                Chọn file · kéo thả · dán <kbd class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">Ctrl+V</kbd>
              </span>
            </div>

            <!-- 3 Content Mode Switcher -->
            <div class="grid grid-cols-1 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/90 p-1 text-xs sm:grid-cols-3">
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 font-semibold transition"
                :class="
                  contentMode === 'shared'
                    ? 'bg-sky-500 text-white shadow'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                "
                @click="contentMode = 'shared'"
              >
                <Layers class="h-3.5 w-3.5 shrink-0" />
                <span>
                  {{
                    sharedSlots.length > 1
                      ? `Chung / Xoay vòng (${sharedSlots.length})`
                      : 'Chung 1 nội dung'
                  }}
                </span>
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 font-semibold transition"
                :class="
                  contentMode === 'pool'
                    ? 'bg-fuchsia-500 text-white shadow'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                "
                @click="contentMode = 'pool'"
              >
                <Images class="h-3.5 w-3.5 shrink-0" />
                <span>Kho nhiều ảnh ({{ poolSlots.length }})</span>
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 font-semibold transition"
                :class="
                  contentMode === 'per_account'
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                "
                @click="contentMode = 'per_account'"
              >
                <UserCheck class="h-3.5 w-3.5 shrink-0" />
                <span>Riêng từng acc ({{ perAccountReadyCount }}/{{ selectedAccountIds.length }})</span>
              </button>
            </div>

            <!-- Hidden file inputs -->
            <input
              ref="fileInputRef"
              type="file"
              accept="image/*,video/*"
              multiple
              class="hidden"
              @change="handleSingleOrReplacePick"
            />
            <input
              ref="poolAddInputRef"
              type="file"
              accept="image/*,video/*"
              multiple
              class="hidden"
              @change="handlePoolAddPick"
            />
            <input
              ref="bulkAssignInputRef"
              type="file"
              accept="image/*,video/*"
              multiple
              class="hidden"
              @change="handleBulkAssignPick"
            />

            <!-- MODE B BAR: Media Pool Strip -->
            <div
              v-if="contentMode === 'pool'"
              class="space-y-2.5 rounded-xl border border-fuchsia-500/30 bg-fuchsia-950/15 p-3"
            >
              <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="font-semibold text-fuchsia-200">
                  Kho xoay vòng: {{ poolSlots.length }} media cho {{ selectedAccountIds.length }} acc
                  <span v-if="poolSlots.length >= selectedAccountIds.length && selectedAccountIds.length > 0" class="text-emerald-300">
                    (mỗi acc 1 ảnh riêng không trùng!)
                  </span>
                </span>
                <div class="flex flex-wrap items-center gap-1.5">
                  <select
                    v-model="poolStrategy"
                    class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200"
                  >
                    <option value="round_robin">Chia lần lượt từng acc</option>
                    <option value="random">Ngẫu nhiên không trùng</option>
                  </select>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg bg-fuchsia-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-fuchsia-400"
                    @click="poolAddInputRef?.click()"
                  >
                    <Plus class="h-3 w-3" />
                    <span>Thêm nhiều ảnh/video</span>
                  </button>
                </div>
              </div>

              <div v-if="poolSlots.length > 0" class="flex gap-2 overflow-x-auto pb-1">
                <div
                  v-for="(slot, idx) in poolSlots"
                  :key="slot.id"
                  class="group relative h-20 w-13 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 transition"
                  :class="
                    activePoolIdx === idx
                      ? 'border-fuchsia-400 ring-2 ring-fuchsia-400/40'
                      : 'border-slate-700 opacity-80 hover:opacity-100'
                  "
                  @click="activePoolIdx = idx"
                >
                  <video
                    v-if="slot.isVideo"
                    :src="slotPreviewThumbUrl(slot)"
                    class="h-full w-full object-cover"
                    muted
                  />
                  <img
                    v-else-if="slotPreviewThumbUrl(slot)"
                    :src="slotPreviewThumbUrl(slot)"
                    class="h-full w-full object-cover"
                    alt=""
                  />
                  <span class="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 text-[9px] font-bold text-white">
                    #{{ idx + 1 }}
                  </span>
                  <button
                    type="button"
                    class="absolute top-0.5 right-0.5 rounded-full bg-black/75 p-0.5 text-white opacity-90 hover:bg-rose-500"
                    title="Xoá khỏi kho"
                    @click.stop="removePoolSlotAt(idx)"
                  >
                    <X class="h-2.5 w-2.5" />
                  </button>
                </div>
              </div>
              <p v-else class="text-[11px] text-slate-400">
                Bấm <b>+ Thêm nhiều ảnh/video</b> hoặc kéo thả nhiều file vào khung preview bên dưới. Bấm từng ảnh để căn khung hoặc sửa bằng Toolkit.
              </p>
            </div>

            <!-- MODE C BAR: Per-Account Switcher Strip -->
            <div
              v-else-if="contentMode === 'per_account'"
              class="space-y-2.5 rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-3"
            >
              <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="font-semibold text-emerald-200">
                  Đã gắn ảnh riêng: {{ perAccountReadyCount }}/{{ selectedAccountIds.length }} acc
                  <button
                    v-if="missingPerAccountIds.length > 0"
                    type="button"
                    class="ml-1.5 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300 underline hover:bg-amber-500/30"
                    @click="editingAccountId = missingPerAccountIds[0]"
                  >
                    Còn thiếu {{ missingPerAccountIds.length }} acc →
                  </button>
                </span>
                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    :disabled="selectedAccountIds.length === 0"
                    class="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
                    title="Chọn nhiều ảnh cùng lúc để tự gán 1-1 cho từng tài khoản"
                    @click="bulkAssignInputRef?.click()"
                  >
                    <Plus class="h-3 w-3" />
                    <span>Gán nhanh nhiều ảnh</span>
                  </button>
                  <button
                    v-if="activeSlotHasMedia && missingPerAccountIds.length > 0"
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-sky-400"
                    title="Sao chép ảnh & căn khung của acc hiện tại sang các acc chưa gắn ảnh"
                    @click="copyActiveAccountToEmptyAccounts"
                  >
                    <Copy class="h-3 w-3 text-sky-400" />
                    <span>Chép sang {{ missingPerAccountIds.length }} acc trống</span>
                  </button>
                </div>
              </div>

              <div v-if="selectedAccountIds.length === 0" class="text-[11px] text-amber-300">
                Hãy tích chọn ít nhất 1 tài khoản ở <b>Bước 1</b> phía trên để gắn Story riêng cho từng acc.
              </div>
              <div v-else class="flex flex-wrap gap-1.5">
                <button
                  v-for="accId in selectedAccountIds"
                  :key="accId"
                  type="button"
                  class="flex items-center gap-1.5 rounded-xl border px-2 py-1 text-[11px] font-semibold transition"
                  :class="
                    editingAccountId === accId
                      ? 'border-sky-400 bg-sky-500/20 text-white ring-1 ring-sky-400/50'
                      : 'border-slate-800 bg-slate-950/80 text-slate-300 hover:border-slate-700'
                  "
                  @click="editingAccountId = accId"
                >
                  <TelegramAvatar
                    v-if="accountsStore.getAccountById(accId)"
                    :account-id="accId"
                    entity-id="me"
                    :has-photo="accountsStore.getAccountById(accId)!.hasPhoto"
                    :name="accountsStore.getAccountById(accId)!.nick"
                    :fallback-color="accountsStore.getAccountById(accId)!.color"
                    size="xxs"
                  />
                  <span class="max-w-[115px] truncate">
                    {{ accountsStore.getAccountById(accId)?.nick || accId }}
                  </span>
                  <span
                    v-if="(perAccountSlotLists[accId]?.filter((s) => slotHasMedia(s)).length || 0) > 1"
                    class="rounded bg-fuchsia-500/20 px-1 text-[9.5px] font-bold text-fuchsia-300"
                  >
                    {{ perAccountSlotLists[accId]?.filter((s) => slotHasMedia(s)).length }} Story
                  </span>
                  <CheckCircle2
                    v-if="(perAccountSlotLists[accId] || []).some((s) => slotHasMedia(s))"
                    class="h-3.5 w-3.5 shrink-0 text-emerald-400"
                  />
                  <span
                    v-else
                    class="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                    title="Chưa có ảnh/video"
                  />
                </button>
              </div>
            </div>

            <!-- Multi-Story Rotation Strip (Xoay vòng nhiều Story — giống Bài đăng trong Soạn bài) -->
            <div
              v-if="contentMode === 'shared' || (contentMode === 'per_account' && editingAccountId)"
              class="space-y-2 rounded-xl border border-slate-800 bg-slate-950/75 px-3 py-2.5 text-xs"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span class="mr-0.5 text-[11px] font-bold text-slate-200">
                    {{ contentMode === 'per_account' && editingAccountDoc ? `Story của ${editingAccountDoc.nick}:` : 'Story đăng:' }}
                  </span>
                  <button
                    v-for="(st, idx) in activeStoryList"
                    :key="st.id"
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                    :class="
                      activeStoryIdx === idx
                        ? 'border-sky-400 bg-sky-500/20 text-white ring-1 ring-sky-400/30'
                        : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    "
                    @click="activeStoryIdx = idx"
                  >
                    <span
                      class="h-1.5 w-1.5 rounded-full"
                      :class="slotHasMedia(st) ? 'bg-emerald-400' : 'bg-slate-600'"
                    />
                    <span class="max-w-28 truncate">{{ st.label.trim() || `Story ${idx + 1}` }}</span>
                    <span
                      v-if="st.isVideo"
                      class="rounded bg-slate-800 px-1 text-[9.5px] text-fuchsia-300"
                    >
                      Video
                    </span>
                    <span
                      v-if="activeStoryList.length > 1"
                      role="button"
                      class="ml-0.5 rounded p-0.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      title="Xoá Story này"
                      @click.stop="removeStoryFromScript(idx)"
                    >
                      <X class="h-3 w-3" />
                    </span>
                  </button>

                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-dashed border-sky-500/50 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/20"
                    title="Thêm Story 2, Story 3... để mỗi khung giờ / tài khoản tự đổi sang ảnh + caption khác"
                    @click="addStoryToScript"
                  >
                    <Plus class="h-3 w-3" />
                    <span>Thêm Story xoay vòng</span>
                  </button>

                  <span
                    v-if="activeStoryList.length === 1"
                    class="hidden text-[10.5px] text-slate-500 sm:inline"
                  >
                    (Thêm nhiều Story nếu muốn mỗi giờ tự đổi ảnh &amp; caption khác nhau)
                  </span>
                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[10.5px] font-medium text-slate-300 hover:border-slate-700 hover:text-white"
                    title="Tạo thêm 1 Story giống Story này để sửa nhanh thành phiên bản khác"
                    @click="duplicateActiveStory"
                  >
                    <Copy class="h-3 w-3" />
                    <span>Nhân bản</span>
                  </button>
                  <template v-if="activeStoryList.length > 1">
                    <button
                      type="button"
                      class="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-400 hover:text-white disabled:opacity-30"
                      title="Đưa Story này lên trước"
                      :disabled="activeStoryIdx === 0"
                      @click="moveActiveStory(-1)"
                    >
                      <ArrowLeft class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      class="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-400 hover:text-white disabled:opacity-30"
                      title="Đưa Story này ra sau"
                      :disabled="activeStoryIdx >= activeStoryList.length - 1"
                      @click="moveActiveStory(1)"
                    >
                      <ArrowRight class="h-3.5 w-3.5" />
                    </button>
                  </template>
                </div>
              </div>

              <!-- Extra Script Rotation Controls when >= 2 stories -->
              <div
                v-if="activeStoryList.length > 1 && activeSlot"
                class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2 text-[11px]"
              >
                <div class="flex flex-wrap items-center gap-2">
                  <input
                    v-model="activeSlot.label"
                    type="text"
                    :placeholder="`Đặt tên ngắn cho Story ${activeStoryIdx + 1} (vd: Story sáng, Story tối)...`"
                    class="w-56 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                  />
                  <div class="inline-flex rounded-lg bg-slate-900 p-0.5 text-[10.5px] font-semibold ring-1 ring-slate-800">
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition"
                      :class="
                        scriptRotationMode === 'round_robin'
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="scriptRotationMode = 'round_robin'"
                    >
                      <Repeat class="h-3 w-3" />
                      <span>Đăng lần lượt (Story 1 → 2...)</span>
                    </button>
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition"
                      :class="
                        scriptRotationMode === 'random'
                          ? 'bg-fuchsia-500/20 text-fuchsia-200'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="scriptRotationMode = 'random'"
                    >
                      <Shuffle class="h-3 w-3" />
                      <span>Chọn ngẫu nhiên</span>
                    </button>
                  </div>
                </div>

                <span class="text-[10.5px] text-slate-400">
                  Lịch hẹn: mỗi đợt tự đổi sang Story kế tiếp · Đăng ngay: xoay vòng qua từng acc ({{ activeValidStoryCount }} Story có ảnh/video)
                </span>
              </div>
            </div>

            <!-- Preview & Fields Grid -->
            <div class="grid grid-cols-1 gap-4 md:grid-cols-12">
              <!-- Live Telegram Story Preview & Frame Controls -->
              <div class="space-y-2.5 md:col-span-5">
                <!-- Active Target Indicator -->
                <div
                  v-if="contentMode === 'per_account' && editingAccountDoc"
                  class="mx-auto flex max-w-[260px] items-center justify-between rounded-lg bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30"
                >
                  <span class="truncate">
                    Đang soạn: {{ editingAccountDoc.nick }}
                    <template v-if="activeStoryList.length > 1">
                      · Story {{ activeStoryIdx + 1 }}/{{ activeStoryList.length }}
                    </template>
                  </span>
                  <span class="shrink-0 text-[10px] text-slate-400">
                    {{ editingAccountDoc.isPremium ? 'Premium' : 'Thường' }}
                  </span>
                </div>
                <div
                  v-else-if="contentMode === 'shared' && sharedSlots.length > 1"
                  class="mx-auto flex max-w-[260px] items-center justify-between rounded-lg bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30"
                >
                  <span>Story #{{ activeSharedIdx + 1 }} / {{ sharedSlots.length }}</span>
                  <span class="max-w-[120px] truncate text-[10px] text-slate-400">
                    {{ activeSlot?.label.trim() || activeSlot?.name || 'Chưa chọn ảnh' }}
                  </span>
                </div>
                <div
                  v-else-if="contentMode === 'pool' && poolSlots.length > 0"
                  class="mx-auto flex max-w-[260px] items-center justify-between rounded-lg bg-fuchsia-500/10 px-2.5 py-1 text-[11px] font-semibold text-fuchsia-300 ring-1 ring-fuchsia-500/30"
                >
                  <span>Ảnh #{{ activePoolIdx + 1 }} / {{ poolSlots.length }} trong kho</span>
                  <span class="max-w-[110px] truncate text-[10px] text-slate-400">{{ activeSlot?.name }}</span>
                </div>

                <!-- Phone-style 9:16 Preview Frame -->
                <div
                  class="relative mx-auto aspect-[9/16] w-full max-w-[260px] overflow-hidden rounded-[22px] border-2 transition"
                  :class="
                    isDragOver
                      ? 'border-sky-400 bg-sky-500/10 ring-2 ring-sky-400/40'
                      : activeSlotHasMedia
                        ? 'border-slate-700 bg-slate-950 shadow-xl shadow-black/50'
                        : 'cursor-pointer border-dashed border-slate-700 bg-slate-950/80 hover:border-sky-500/70'
                  "
                  @dragover.prevent="isDragOver = true"
                  @dragleave.prevent="isDragOver = false"
                  @drop.prevent="handleMediaDrop"
                  @click="!activeSlotHasMedia && triggerFilePicker()"
                >
                  <!-- Empty Upload State -->
                  <div
                    v-if="!activeSlotHasMedia && !uploadingMedia"
                    class="flex h-full w-full flex-col items-center justify-center px-4 text-center"
                  >
                    <ImagePlus class="h-9 w-9 text-slate-500" />
                    <span class="mt-2.5 text-xs font-bold text-slate-200">
                      {{
                        contentMode === 'pool'
                          ? 'Chọn hoặc kéo thả nhiều ảnh / video'
                          : contentMode === 'per_account' && editingAccountDoc
                            ? `Chọn ảnh / video cho ${editingAccountDoc.nick}`
                            : 'Chọn hoặc kéo thả ảnh / video'
                      }}
                    </span>
                    <span class="mt-1 text-[10.5px] leading-relaxed text-slate-400">
                      Mọi kích thước &amp; tỷ lệ (ngang, vuông, dọc...) · Tối đa 50MB
                    </span>
                    <span class="mt-2 rounded-full bg-slate-800/90 px-2.5 py-1 text-[10px] font-semibold text-sky-300">
                      Tự căn khung &amp; xem trước Story
                    </span>
                  </div>

                  <!-- Live Preview Content -->
                  <template v-else>
                    <!-- Image Live WYSIWYG Canvas (Direct Drag & Wheel Zoom) -->
                    <img
                      v-if="activeSlotHasImage && activeSlot && !activeSlot.file && activeSlot.remoteUrl && activeSlot.width === 0"
                      :src="activeSlot.remoteUrl"
                      class="h-full w-full bg-slate-950 object-contain"
                      alt=""
                    />
                    <canvas
                      v-else-if="activeSlotHasImage"
                      ref="previewCanvasRef"
                      width="540"
                      height="960"
                      class="block h-full w-full select-none"
                      :class="
                        canDragPreview
                          ? isDraggingPreview
                            ? 'cursor-grabbing'
                            : 'cursor-grab'
                          : 'cursor-default'
                      "
                      style="touch-action: none"
                      @pointerdown="handlePreviewPointerDown"
                      @pointermove="handlePreviewPointerMove"
                      @pointerup="handlePreviewPointerUp"
                      @pointercancel="handlePreviewPointerUp"
                      @wheel.prevent="handlePreviewWheel"
                      @dblclick="resetSlotFrameAdjustments(activeSlot)"
                    />
                    <!-- Video Live Preview -->
                    <video
                      v-else-if="activeVideoPreviewUrl"
                      :src="activeVideoPreviewUrl"
                      class="h-full w-full bg-black"
                      :class="videoPreviewFit === 'cover' ? 'object-cover' : 'object-contain'"
                      muted
                      playsinline
                      loop
                      controls
                    />

                    <!-- Telegram Story Header Overlay -->
                    <div
                      class="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/75 via-black/35 to-transparent px-2.5 pt-2 pb-5"
                    >
                      <div class="mb-2 h-0.5 w-full overflow-hidden rounded-full bg-white/30">
                        <div class="h-full w-2/3 rounded-full bg-white" />
                      </div>
                      <div class="flex items-center gap-1.5 pr-16">
                        <TelegramAvatar
                          v-if="previewAccount"
                          :account-id="previewAccount.id"
                          entity-id="me"
                          :has-photo="previewAccount.hasPhoto"
                          :name="previewAccount.nick"
                          :fallback-color="previewAccount.color"
                          size="xs"
                          class="ring-1 ring-white/40"
                        />
                        <div class="min-w-0">
                          <p class="truncate text-[10.5px] font-bold text-white drop-shadow">
                            {{ previewAccount?.nick || 'Tài khoản của bạn' }}
                          </p>
                          <p class="text-[9px] text-white/75">vừa xong · xem trước</p>
                        </div>
                      </div>
                    </div>

                    <!-- Preview Action Buttons -->
                    <div class="absolute top-4 right-2 z-10 flex items-center gap-1">
                      <button
                        v-if="activeSlotHasImage"
                        type="button"
                        class="rounded-full bg-sky-500/90 p-1.5 text-white shadow backdrop-blur-xs transition hover:bg-sky-400"
                        title="Mở bộ Toolkit sửa ảnh (Cắt, Bộ lọc, Chèn chữ, Vẽ/Che mờ)"
                        @click.stop="imageEditorOpen = true"
                      >
                        <SlidersHorizontal class="h-3.5 w-3.5" />
                      </button>
                      <button
                        v-if="activeSlotHasImage"
                        type="button"
                        class="rounded-full bg-slate-950/75 p-1.5 text-white backdrop-blur-xs transition hover:bg-sky-500"
                        title="Phóng to xem trước cỡ lớn"
                        @click.stop="previewLightboxOpen = true"
                      >
                        <Maximize2 class="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        class="rounded-full bg-slate-950/75 p-1.5 text-white backdrop-blur-xs transition hover:bg-sky-500"
                        title="Đổi ảnh / video khác"
                        @click.stop="triggerFilePicker"
                      >
                        <Upload class="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        class="rounded-full bg-slate-950/75 p-1.5 text-white backdrop-blur-xs transition hover:bg-rose-500"
                        title="Xoá media này"
                        @click.stop="handleClearActiveMedia"
                      >
                        <X class="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <!-- Drag gesture hint -->
                    <div
                      v-if="canDragPreview && !isDraggingPreview && !previewCaptionText"
                      class="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center"
                    >
                      <span class="rounded-full bg-black/55 px-2.5 py-0.5 text-[9.5px] font-medium text-white/85 backdrop-blur-xs">
                        Kéo tay để căn · Cuộn để zoom · Đúp chuột căn giữa
                      </span>
                    </div>

                    <!-- Telegram Story Caption & CTA Overlay -->
                    <div
                      v-if="previewCaptionText || (hasAnySelectedPremium && activeCtaModel.trim())"
                      class="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-3 pt-8 pb-3"
                    >
                      <div
                        v-if="hasAnySelectedPremium && activeCtaModel.trim()"
                        class="mb-2 flex justify-center"
                      >
                        <span class="rounded-full bg-white/90 px-3 py-1 text-[10px] font-bold text-slate-900 shadow">
                          Mở liên kết ↗
                        </span>
                      </div>
                      <p
                        v-if="previewCaptionText"
                        class="line-clamp-4 whitespace-pre-wrap text-[11px] leading-snug text-white drop-shadow"
                      >
                        {{ previewCaptionText }}
                      </p>
                    </div>

                    <!-- Uploading overlay -->
                    <div
                      v-if="uploadingMedia"
                      class="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/75 backdrop-blur-xs"
                    >
                      <Loader2 class="h-6 w-6 animate-spin text-sky-400" />
                      <span class="mt-2 px-3 text-center text-[11px] font-semibold text-white">
                        {{ uploadProgressText || 'Đang xuất & tải ảnh...' }}
                      </span>
                    </div>
                  </template>
                </div>

                <!-- Image Info & Frame Mode Controls -->
                <div
                  v-if="activeSlot && activeSlotHasImage"
                  class="mx-auto max-w-[260px] space-y-2 rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-[11px]"
                >
                  <div class="flex items-center justify-between gap-1 text-[10.5px] text-slate-400">
                    <span class="truncate font-semibold text-slate-200">
                      {{ activeSlot.width }}×{{ activeSlot.height }} ({{ imageRatioLabel }})
                    </span>
                    <span class="shrink-0 text-sky-300">
                      {{ activeSlot.frameMode === 'original' ? 'Tỷ lệ gốc' : 'Xuất 1080×1920' }}
                    </span>
                  </div>

                  <!-- 3 Frame Mode Buttons -->
                  <div class="grid grid-cols-3 gap-1 rounded-lg bg-slate-900 p-0.5 text-[10.5px] font-semibold">
                    <button
                      type="button"
                      class="rounded-md py-1 transition"
                      :class="activeSlot.frameMode === 'fit_blur' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
                      @click="activeSlot.frameMode = 'fit_blur'"
                    >
                      Vừa khung
                    </button>
                    <button
                      type="button"
                      class="rounded-md py-1 transition"
                      :class="activeSlot.frameMode === 'cover' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
                      @click="activeSlot.frameMode = 'cover'"
                    >
                      Phủ đầy
                    </button>
                    <button
                      type="button"
                      class="rounded-md py-1 transition"
                      :class="activeSlot.frameMode === 'original' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
                      @click="activeSlot.frameMode = 'original'"
                    >
                      Ảnh gốc
                    </button>
                  </div>

                  <!-- Controls for fit_blur -->
                  <div v-if="activeSlot.frameMode === 'fit_blur'" class="space-y-1.5 pt-0.5">
                    <div class="flex items-center justify-between gap-1">
                      <span class="text-[10px] text-slate-400">Kiểu nền:</span>
                      <div class="flex gap-1 text-[10px]">
                        <button
                          v-for="bg in [
                            { id: 'blur', label: 'Mờ ảnh' },
                            { id: 'dark', label: 'Đen' },
                            { id: 'gradient', label: 'Gradient' },
                          ]"
                          :key="bg.id"
                          type="button"
                          class="rounded px-1.5 py-0.5 font-semibold transition"
                          :class="
                            activeSlot.bgStyle === bg.id
                              ? 'bg-fuchsia-500/25 text-fuchsia-300 ring-1 ring-fuchsia-500/40'
                              : 'bg-slate-900 text-slate-400 hover:text-white'
                          "
                          @click="activeSlot.bgStyle = bg.id as StoryBgStyle"
                        >
                          {{ bg.label }}
                        </button>
                      </div>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="w-14 shrink-0 text-[10px] text-slate-400">Thu phóng</span>
                      <input
                        v-model.number="activeSlot.fitZoom"
                        type="range"
                        min="0.72"
                        max="1.25"
                        step="0.01"
                        class="h-1 flex-1 accent-sky-400"
                      />
                      <span class="w-8 text-right font-mono text-[10px] text-slate-300">{{ Math.round(activeSlot.fitZoom * 100) }}%</span>
                      <button
                        type="button"
                        class="rounded p-0.5 text-slate-400 hover:text-white"
                        title="Đặt lại căn khung"
                        @click="resetSlotFrameAdjustments(activeSlot)"
                      >
                        <RotateCcw class="h-3 w-3" />
                      </button>
                    </div>
                    <p class="text-[10px] text-slate-400">
                      Mẹo: <b class="text-sky-300">Kéo trực tiếp bằng tay</b> trên khung xem trước để dịch chuyển ảnh.
                    </p>
                  </div>

                  <!-- Controls for cover -->
                  <div v-else-if="activeSlot.frameMode === 'cover'" class="space-y-1.5 pt-0.5">
                    <div class="flex items-center gap-2">
                      <span class="w-14 shrink-0 text-[10px] text-slate-400">Phóng to</span>
                      <input
                        v-model.number="activeSlot.coverZoom"
                        type="range"
                        min="1"
                        max="2.4"
                        step="0.02"
                        class="h-1 flex-1 accent-sky-400"
                      />
                      <span class="w-8 text-right font-mono text-[10px] text-slate-300">{{ activeSlot.coverZoom.toFixed(1) }}x</span>
                      <button
                        type="button"
                        class="rounded p-0.5 text-slate-400 hover:text-white"
                        title="Đặt lại vị trí"
                        @click="resetSlotFrameAdjustments(activeSlot)"
                      >
                        <RotateCcw class="h-3 w-3" />
                      </button>
                    </div>
                    <p class="text-[10px] text-slate-400">
                      Mẹo: <b class="text-sky-300">Kéo trực tiếp bằng tay</b> trên khung xem trước để căn trái/phải/lên/xuống.
                    </p>
                  </div>

                  <p v-else class="text-[10px] leading-relaxed text-slate-400">
                    Gửi nguyên tỷ lệ ảnh gốc lên Telegram (tự động nén JPEG chuẩn nếu ảnh quá lớn).
                  </p>

                  <!-- Launch Photo Edit Toolkit -->
                  <button
                    type="button"
                    class="flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-bold text-sky-300 transition hover:bg-sky-500/25"
                    @click="imageEditorOpen = true"
                  >
                    <SlidersHorizontal class="h-3.5 w-3.5" />
                    <span>Sửa ảnh (Cắt · Lọc · Chữ · Che mờ)</span>
                  </button>
                </div>

                <!-- Video Preview Fit Toggle -->
                <div
                  v-else-if="activeSlot?.isVideo"
                  class="mx-auto flex max-w-[260px] items-center justify-between rounded-xl border border-slate-800 bg-slate-950/75 px-3 py-2 text-[11px]"
                >
                  <span class="truncate text-slate-300">{{ activeSlot.name }}</span>
                  <button
                    type="button"
                    class="shrink-0 rounded-lg bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-slate-700"
                    @click="videoPreviewFit = videoPreviewFit === 'contain' ? 'cover' : 'contain'"
                  >
                    {{ videoPreviewFit === 'contain' ? 'Đang vừa khung' : 'Đang phủ đầy' }}
                  </button>
                </div>
              </div>

              <!-- Fields -->
              <div class="space-y-3 md:col-span-7">
                <div>
                  <label class="mb-1 block text-xs font-semibold text-slate-300">
                    Tên đợt đăng / lịch hẹn (tuỳ chọn)
                  </label>
                  <input
                    v-model="batchName"
                    type="text"
                    placeholder="VD: Story ưu đãi sáng nay"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <div class="mb-1 flex items-center justify-between text-xs">
                    <label class="font-semibold text-slate-300">
                      <template v-if="contentMode === 'per_account' && editingAccountDoc">
                        Caption riêng cho <span class="text-sky-300">{{ editingAccountDoc.nick }}</span>
                      </template>
                      <template v-else>
                        Caption (hỗ trợ HTML &amp; Spintax <code class="text-sky-300">{A|B|C}</code>)
                      </template>
                    </label>
                    <span
                      :class="plainCaptionLength > maxCaptionLimit ? 'text-amber-400 font-bold' : 'text-slate-500'"
                    >
                      {{ plainCaptionLength }}/{{ maxCaptionLimit }}
                    </span>
                  </div>
                  <textarea
                    v-model="activeCaptionModel"
                    rows="4"
                    :placeholder="
                      contentMode === 'per_account' && editingAccountDoc
                        ? `Nhập caption riêng cho ${editingAccountDoc.nick} (hỗ trợ Spintax {A|B})...`
                        : '{Chào cả nhà!|Ưu đãi hôm nay cực hot!} Nhắn trực tiếp mình tư vấn nhé.'
                    "
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
                  />
                  <p v-if="hasAnySelectedRegular" class="mt-1 text-[11px] text-amber-300/90">
                    Lưu ý: Acc Thường bị Telegram giới hạn caption tối đa 200 ký tự &amp; thời hạn 24h (hệ thống tự điều chỉnh an toàn).
                  </p>
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="mb-1 block text-xs font-semibold text-slate-300">Quyền xem Story</label>
                    <select
                      v-model="privacyMode"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white outline-none focus:border-sky-500"
                    >
                      <option value="all">Mọi người (Công khai)</option>
                      <option value="contacts">Chỉ danh bạ</option>
                      <option value="close_friends">Bạn thân</option>
                    </select>
                  </div>
                  <div>
                    <label class="mb-1 block text-xs font-semibold text-slate-300">Thời hạn hiển thị</label>
                    <select
                      v-model.number="periodHours"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white outline-none focus:border-sky-500"
                    >
                      <option :value="24">24 giờ (Thường &amp; Premium)</option>
                      <option :value="6" :disabled="!hasAnySelectedPremium">6 giờ (chỉ Premium)</option>
                      <option :value="12" :disabled="!hasAnySelectedPremium">12 giờ (chỉ Premium)</option>
                      <option :value="48" :disabled="!hasAnySelectedPremium">48 giờ (chỉ Premium)</option>
                    </select>
                  </div>
                </div>

                <div v-if="hasAnySelectedPremium">
                  <label class="mb-1 block text-xs font-semibold text-amber-300">
                    Link nút CTA trên Story (dành cho acc Premium)
                  </label>
                  <input
                    v-model="activeCtaModel"
                    type="url"
                    placeholder="https://..."
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
                  />
                </div>

                <div class="flex flex-wrap gap-4 pt-1 text-xs text-slate-300">
                  <label class="flex cursor-pointer items-center gap-2">
                    <input v-model="pinned" type="checkbox" class="rounded border-slate-600 bg-slate-900" />
                    <span>Ghim lên Profile</span>
                  </label>
                  <label class="flex cursor-pointer items-center gap-2">
                    <input v-model="noforwards" type="checkbox" class="rounded border-slate-600 bg-slate-900" />
                    <span>Chống chụp / chuyển tiếp</span>
                  </label>
                </div>
              </div>
            </div>
          </section>

          <!-- Step 3: Anti-Ban Delay & Actions -->
          <section class="rounded-2xl border border-emerald-500/30 bg-emerald-950/15 p-4 space-y-3">
            <div class="flex items-center gap-2 text-emerald-300">
              <ShieldCheck class="h-4 w-4" />
              <h3 class="text-xs font-bold uppercase tracking-wide">
                3. Thời gian giãn cách giữa các acc (Chống ban / chống FloodWait)
              </h3>
            </div>

            <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <label class="mb-1 block text-[11px] font-semibold text-slate-300">
                  Nghỉ tối thiểu (giây)
                </label>
                <input
                  v-model.number="delayMinSec"
                  type="number"
                  min="5"
                  max="3600"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-bold text-white outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label class="mb-1 block text-[11px] font-semibold text-slate-300">
                  Nghỉ tối đa (giây)
                </label>
                <input
                  v-model.number="delayMaxSec"
                  type="number"
                  min="5"
                  max="3600"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-bold text-white outline-none focus:border-emerald-500"
                />
              </div>
              <label class="col-span-2 flex cursor-pointer items-center gap-2 self-end pb-2 text-xs text-slate-200 sm:col-span-1">
                <input v-model="shuffleAccounts" type="checkbox" class="rounded border-slate-600" />
                <Shuffle class="h-3.5 w-3.5 text-sky-400" />
                <span>Xáo trộn thứ tự acc</span>
              </label>
            </div>

            <!-- Upgraded Schedule Settings (matching ComposerView recurring schedule) -->
            <div class="space-y-3 rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5 text-xs">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 font-semibold text-slate-200">
                  <CalendarClock class="h-3.5 w-3.5 text-sky-400" />
                  <span>Cấu hình nếu lưu thành Lịch hẹn định kỳ:</span>
                </div>
                <div
                  v-if="editingScheduleId"
                  class="flex items-center gap-2 rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-500/35"
                >
                  <span>Đang sửa lịch hẹn</span>
                  <button
                    type="button"
                    class="text-amber-200 underline hover:text-white"
                    @click="editingScheduleId = null"
                  >
                    Huỷ sửa
                  </button>
                </div>
              </div>

              <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label class="mb-1 block text-[11px] text-slate-400">Kiểu lịch hẹn</label>
                  <select
                    v-model="scheduleConfig.mode"
                    class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
                  >
                    <option value="daily">Lặp hàng ngày theo khung giờ</option>
                    <option value="weekly">Lặp theo thứ trong tuần</option>
                    <option value="interval">Lặp định kỳ mỗi X phút / giờ</option>
                    <option value="once">Hẹn 1 lần</option>
                  </select>
                </div>

                <div v-if="scheduleConfig.mode === 'once'">
                  <label class="mb-1 block text-[11px] text-slate-400">Ngày &amp; Giờ chạy</label>
                  <input
                    v-model="scheduleOnceAt"
                    type="datetime-local"
                    class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <!-- Daily / Weekly Time Slot Picker -->
              <div
                v-if="scheduleConfig.mode === 'daily' || scheduleConfig.mode === 'weekly'"
                class="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <label class="text-[11px] font-semibold text-slate-200">
                    Khung giờ đăng trong ngày (VN UTC+7)
                    <span v-if="scheduleEffectiveTimeSlots.length > 0" class="font-normal text-sky-300">
                      ({{ scheduleEffectiveTimeSlots.length }} khung giờ/ngày)
                    </span>
                  </label>
                  <div class="inline-flex rounded-lg bg-slate-950 p-0.5 text-[10.5px] font-semibold ring-1 ring-slate-800">
                    <button
                      type="button"
                      class="rounded-md px-2 py-1 transition"
                      :class="
                        scheduleConfig.slotMode === 'single'
                          ? 'bg-slate-800 text-white shadow'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="scheduleConfig.slotMode = 'single'"
                    >
                      1 khung giờ
                    </button>
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md px-2 py-1 transition"
                      :class="
                        scheduleConfig.slotMode === 'interval_slots'
                          ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-500/40'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="scheduleConfig.slotMode = 'interval_slots'"
                    >
                      <Timer class="h-3 w-3" />
                      <span>1 giờ gốc + Lặp định kỳ</span>
                    </button>
                    <button
                      type="button"
                      class="rounded-md px-2 py-1 transition"
                      :class="
                        scheduleConfig.slotMode === 'multi'
                          ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-500/40'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="scheduleConfig.slotMode = 'multi'"
                    >
                      Chọn nhiều giờ
                    </button>
                  </div>
                </div>

                <!-- Slot Option 1: Single -->
                <div v-if="scheduleConfig.slotMode === 'single'" class="max-w-xs">
                  <input
                    v-model="scheduleConfig.timeOfDay"
                    type="time"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                  />
                </div>

                <!-- Slot Option 2: 1 Start Time + Repeat Every X -->
                <div v-else-if="scheduleConfig.slotMode === 'interval_slots'" class="space-y-2.5">
                  <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Giờ bắt đầu</label>
                      <input
                        v-model="scheduleConfig.slotStartTime"
                        type="time"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Lặp sau mỗi</label>
                      <div class="flex items-center gap-1.5">
                        <input
                          v-model.number="scheduleConfig.slotRepeatValue"
                          type="number"
                          :min="scheduleConfig.slotRepeatUnit === 'hours' ? 1 : 15"
                          class="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-sky-500"
                        />
                        <select
                          v-model="scheduleConfig.slotRepeatUnit"
                          class="shrink-0 rounded-xl border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                        >
                          <option value="minutes">phút</option>
                          <option value="hours">giờ</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Đến giờ</label>
                      <input
                        v-model="scheduleConfig.slotEndTime"
                        type="time"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-[11px] text-slate-400">Lặp nhanh:</span>
                    <button
                      v-for="sp in STORY_INTERVAL_PRESETS"
                      :key="sp.label"
                      type="button"
                      class="rounded-lg border px-2 py-0.5 text-[11px] font-medium transition"
                      :class="
                        scheduleConfig.slotRepeatValue === sp.value && scheduleConfig.slotRepeatUnit === sp.unit
                          ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      "
                      @click="scheduleConfig.slotRepeatValue = sp.value; scheduleConfig.slotRepeatUnit = sp.unit"
                    >
                      {{ sp.label }}
                    </button>
                  </div>

                  <div class="border-t border-slate-800/80 pt-2">
                    <p
                      v-if="scheduleSlotGeneratedTimes.length === 0"
                      class="flex items-center gap-1.5 text-[11px] text-amber-300"
                    >
                      <AlertCircle class="h-3.5 w-3.5 shrink-0" />
                      <span>Giờ kết thúc phải lớn hơn hoặc bằng Giờ bắt đầu.</span>
                    </p>
                    <div v-else class="flex flex-wrap gap-1">
                      <span
                        v-for="tm in scheduleSlotGeneratedTimes"
                        :key="tm"
                        class="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-sky-200"
                      >
                        {{ tm }}
                      </span>
                    </div>
                  </div>
                </div>

                <!-- Slot Option 3: Manual Multi Times -->
                <div v-else class="space-y-2">
                  <div class="flex flex-wrap gap-1.5">
                    <button
                      v-for="t in STORY_PRESET_TIMES"
                      :key="t"
                      type="button"
                      class="rounded-lg border px-2 py-1 text-[11px] font-semibold transition"
                      :class="
                        scheduleConfig.multiTimes.includes(t)
                          ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      "
                      @click="toggleScheduleMultiTime(t)"
                    >
                      {{ t }}
                    </button>
                    <button
                      v-for="ct in scheduleConfig.multiTimes.filter((x) => !(STORY_PRESET_TIMES as readonly string[]).includes(x))"
                      :key="ct"
                      type="button"
                      class="inline-flex items-center gap-1 rounded-lg border border-indigo-400/60 bg-indigo-500/20 px-2 py-1 text-[11px] font-semibold text-indigo-200"
                      @click="toggleScheduleMultiTime(ct)"
                    >
                      <span>{{ ct }}</span>
                      <X class="h-3 w-3" />
                    </button>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <input
                      v-model="customScheduleTime"
                      type="time"
                      class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25"
                      @click="addCustomScheduleTime"
                    >
                      <Plus class="h-3 w-3" />
                      <span>Thêm giờ</span>
                    </button>
                  </div>
                </div>
              </div>

              <!-- Weekly Days -->
              <div v-if="scheduleConfig.mode === 'weekly'" class="flex flex-wrap items-center gap-1.5">
                <span class="mr-1 text-[11px] text-slate-400">Các thứ:</span>
                <button
                  v-for="d in DAY_LABELS"
                  :key="d.val"
                  type="button"
                  class="rounded-lg px-2.5 py-1 text-[11px] font-bold transition"
                  :class="
                    scheduleConfig.daysOfWeek.includes(d.val)
                      ? 'bg-sky-500 text-white'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  "
                  @click="toggleScheduleDay(d.val)"
                >
                  {{ d.label }}
                </button>
              </div>

              <!-- Interval Mode -->
              <div
                v-if="scheduleConfig.mode === 'interval'"
                class="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3"
              >
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Giờ bắt đầu gốc (tuỳ chọn)</label>
                    <div class="flex items-center gap-1.5">
                      <input
                        v-model="scheduleConfig.intervalStartTime"
                        type="time"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                      />
                      <button
                        v-if="scheduleConfig.intervalStartTime"
                        type="button"
                        class="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-400 hover:text-white"
                        @click="scheduleConfig.intervalStartTime = ''"
                      >
                        <X class="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Lặp lại sau mỗi</label>
                    <div class="flex items-center gap-1.5">
                      <input
                        v-model.number="scheduleConfig.intervalValue"
                        type="number"
                        :min="scheduleConfig.intervalUnit === 'hours' ? 1 : 15"
                        class="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-sky-500"
                      />
                      <select
                        v-model="scheduleConfig.intervalUnit"
                        class="shrink-0 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                      >
                        <option value="minutes">phút</option>
                        <option value="hours">giờ</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-[11px] text-slate-400">Lặp nhanh:</span>
                  <button
                    v-for="sp in STORY_INTERVAL_PRESETS"
                    :key="sp.label"
                    type="button"
                    class="rounded-lg border px-2 py-0.5 text-[11px] font-medium transition"
                    :class="
                      scheduleConfig.intervalValue === sp.value && scheduleConfig.intervalUnit === sp.unit
                        ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    "
                    @click="scheduleConfig.intervalValue = sp.value; scheduleConfig.intervalUnit = sp.unit"
                  >
                    {{ sp.label }}
                  </button>
                </div>
              </div>

              <!-- Date Range (Từ ngày -> Tới ngày) -->
              <div
                v-if="scheduleConfig.mode !== 'once'"
                class="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                    <CalendarRange class="h-3.5 w-3.5 text-emerald-400" />
                    <span>Khoảng ngày áp dụng (Từ ngày → Tới ngày)</span>
                  </label>
                  <span class="text-[10.5px] text-emerald-300/90">
                    <template v-if="scheduleEndDate">
                      {{ formatYmdVN(scheduleStartDate) }} → {{ formatYmdVN(scheduleEndDate) }}
                      ({{ diffDaysInclusive(scheduleStartDate || todayLocalDateInput(), scheduleEndDate) }} ngày)
                    </template>
                    <template v-else>
                      Từ {{ formatYmdVN(scheduleStartDate) || 'hôm nay' }} · Lặp liên tục
                    </template>
                  </span>
                </div>
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Từ ngày</label>
                    <input
                      :value="scheduleStartDate"
                      type="date"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                      @input="onScheduleStartDateChange(($event.target as HTMLInputElement).value)"
                    />
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Tới ngày (bỏ trống = lặp liên tục)</label>
                    <div class="flex items-center gap-1.5">
                      <input
                        :value="scheduleEndDate"
                        :min="scheduleStartDate || undefined"
                        type="date"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
                        @input="onScheduleEndDateChange(($event.target as HTMLInputElement).value)"
                      />
                      <button
                        v-if="scheduleEndDate"
                        type="button"
                        class="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-400 hover:text-white"
                        title="Bỏ giới hạn ngày kết thúc"
                        @click="scheduleEndDate = ''"
                      >
                        <X class="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-[11px] text-slate-400">Chọn nhanh:</span>
                  <button
                    type="button"
                    class="rounded-lg border px-2 py-0.5 text-[11px] font-medium transition"
                    :class="
                      !scheduleEndDate
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                    "
                    @click="applyScheduleEndDaysPreset(null)"
                  >
                    Không giới hạn
                  </button>
                  <button
                    v-for="dp in STORY_DAY_PRESETS"
                    :key="dp.days"
                    type="button"
                    class="rounded-lg border px-2 py-0.5 text-[11px] font-medium transition"
                    :class="
                      scheduleEndDate &&
                      diffDaysInclusive(scheduleStartDate || todayLocalDateInput(), scheduleEndDate) === dp.days
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                    "
                    @click="applyScheduleEndDaysPreset(dp.days)"
                  >
                    {{ dp.label }}
                  </button>
                </div>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                :disabled="submitting || uploadingMedia || !isReadyToSubmit"
                class="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-500 to-sky-500 px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:brightness-110 disabled:opacity-45"
                @click="handlePostNow"
              >
                <Loader2 v-if="submitting || uploadingMedia" class="h-4 w-4 animate-spin" />
                <Play v-else class="h-4 w-4" />
                <span>
                  {{
                    uploadingMedia && uploadProgressText
                      ? uploadProgressText
                      : `Đăng Story ngay (${selectedAccountIds.length} acc${activeValidStoryCount > 1 ? ` · ${activeValidStoryCount} Story` : ''} · nghỉ ${delayMinSec}–${delayMaxSec}s)`
                  }}
                </span>
              </button>

              <button
                type="button"
                :disabled="savingSchedule || uploadingMedia || !isReadyToSubmit"
                class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-500/50 bg-sky-500/15 px-4 py-2.5 text-xs font-bold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-45"
                @click="handleSaveSchedule"
              >
                <CalendarClock class="h-4 w-4" />
                <span>{{ editingScheduleId ? 'Cập nhật lịch hẹn' : 'Lưu thành Lịch hẹn' }}</span>
              </button>
            </div>
          </section>
        </div>

        <!-- Right: Live Batches & Progress -->
        <div class="space-y-3 xl:col-span-5">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-bold text-white">Tiến độ các đợt đăng Story</h3>
            <button
              v-if="storiesStore.batches.length > 0"
              type="button"
              class="text-xs font-semibold text-slate-400 hover:text-rose-400"
              @click="storiesStore.clearBatches(true)"
            >
              Dọn đợt đã xong
            </button>
          </div>

          <div
            v-if="storiesStore.batches.length === 0"
            class="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center text-xs text-slate-500"
          >
            Chưa có đợt đăng Story nào. Chọn tài khoản &amp; ảnh/video ở bên trái để bắt đầu.
          </div>

          <div
            v-for="batch in storiesStore.batches"
            :key="batch.id"
            class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-3"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-xs font-bold text-white">{{ batch.name }}</span>
                  <span
                    class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                    :class="
                      batch.status === 'running'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : batch.status === 'paused'
                          ? 'bg-amber-500/20 text-amber-300'
                          : batch.status === 'completed'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-slate-800 text-slate-400'
                    "
                  >
                    {{
                      batch.status === 'running'
                        ? 'Đang chạy'
                        : batch.status === 'paused'
                          ? 'Tạm dừng'
                          : batch.status === 'completed'
                            ? 'Hoàn tất'
                            : 'Đã hủy'
                    }}
                  </span>
                </div>
                <p class="mt-0.5 text-[11px] text-slate-400">
                  Giãn cách: {{ batch.delayMinSec }}–{{ batch.delayMaxSec }}s ·
                  {{ batch.items.filter((i) => i.status === 'sent').length }}/{{ batch.items.length }} thành công
                </p>
              </div>

              <div class="flex items-center gap-1">
                <button
                  v-if="batch.status === 'running'"
                  type="button"
                  class="rounded-lg border border-amber-500/40 bg-amber-500/15 p-1.5 text-amber-300 hover:bg-amber-500/25"
                  title="Tạm dừng"
                  @click="storiesStore.controlBatch(batch.id, 'pause')"
                >
                  <Pause class="h-3.5 w-3.5" />
                </button>
                <button
                  v-if="batch.status === 'paused'"
                  type="button"
                  class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 p-1.5 text-emerald-300 hover:bg-emerald-500/25"
                  title="Tiếp tục"
                  @click="storiesStore.controlBatch(batch.id, 'resume')"
                >
                  <Play class="h-3.5 w-3.5" />
                </button>
                <button
                  v-if="batch.status === 'running' || batch.status === 'paused'"
                  type="button"
                  class="rounded-lg border border-rose-500/40 bg-rose-500/15 p-1.5 text-rose-300 hover:bg-rose-500/25"
                  title="Hủy"
                  @click="storiesStore.controlBatch(batch.id, 'stop')"
                >
                  <Square class="h-3.5 w-3.5" />
                </button>
                <button
                  v-else
                  type="button"
                  class="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-rose-400"
                  title="Xóa bản ghi"
                  @click="storiesStore.controlBatch(batch.id, 'delete')"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div
              v-if="batch.waitingUntil && batch.status === 'running'"
              class="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
            >
              <Clock class="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span class="flex-1">{{ batch.waitingReason }}</span>
              <span class="font-mono font-bold text-amber-300">{{ formatCountdown(batch.waitingUntil) }}</span>
            </div>
            <div v-else-if="batch.lastEventText" class="text-[11px] text-slate-300">
              {{ batch.lastEventText }}
            </div>

            <div class="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              <div
                v-for="item in batch.items"
                :key="item.accountId"
                class="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-2.5 py-2 text-xs"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: item.accountColor }" />
                    <span class="truncate font-semibold text-slate-100">{{ item.accountNick }}</span>
                    <span class="text-[10px] text-slate-500">{{ item.isPremium ? 'Premium' : 'Thường' }}</span>
                    <span
                      v-if="item.usedMediaName && ((batch.contentMode && batch.contentMode !== 'shared') || (batch.scriptItems && batch.scriptItems.length > 1))"
                      class="max-w-[140px] truncate rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300"
                      :title="item.usedMediaName"
                    >
                      {{ item.usedMediaName }}
                    </span>
                  </div>
                  <p v-if="item.error" class="mt-0.5 text-[11px] text-rose-400">{{ item.error }}</p>
                  <p v-else-if="item.storyId" class="mt-0.5 text-[11px] text-emerald-400">
                    Đã đăng Story #{{ item.storyId }} · {{ formatDateTime(item.sentAt) }}
                  </p>
                </div>
                <span class="shrink-0">
                  <Loader2 v-if="item.status === 'sending'" class="h-4 w-4 animate-spin text-sky-400" />
                  <CheckCircle2 v-else-if="item.status === 'sent'" class="h-4 w-4 text-emerald-400" />
                  <XCircle v-else-if="item.status === 'failed'" class="h-4 w-4 text-rose-400" />
                  <Clock v-else class="h-4 w-4 text-slate-500" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- TAB 2: SCHEDULES -->
      <div v-else-if="activeTab === 'schedules'" class="mx-auto max-w-5xl space-y-3">
        <div
          v-if="storiesStore.schedules.length === 0"
          class="rounded-2xl border border-slate-800 bg-slate-900/60 p-10 text-center text-xs text-slate-400"
        >
          Chưa có lịch hẹn đăng Story nào. Tạo nội dung ở tab <strong>Đăng Story</strong> rồi bấm <strong>Lưu thành Lịch hẹn</strong>.
        </div>

        <div
          v-for="sc in storiesStore.schedules"
          :key="sc.id"
          class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4"
        >
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-bold text-white">{{ sc.name }}</span>
              <span
                class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                :class="sc.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'"
              >
                {{ sc.enabled ? 'Đang bật' : 'Đã tắt' }}
              </span>
              <span class="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-sky-300">
                {{ sc.accountIds.length }} acc · nghỉ {{ sc.delayMinSec }}–{{ sc.delayMaxSec }}s
              </span>
              <span
                v-if="sc.contentMode === 'pool'"
                class="rounded bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-semibold text-fuchsia-300"
              >
                Xoay {{ sc.mediaPool?.length || 1 }} media
              </span>
              <span
                v-else-if="sc.contentMode === 'per_account'"
                class="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300"
              >
                Riêng từng acc
              </span>
              <span
                v-else-if="sc.scriptItems && sc.scriptItems.length > 1"
                class="rounded bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-semibold text-fuchsia-300"
              >
                Xoay {{ sc.scriptItems.length }} Story ({{ sc.scriptRotationMode === 'random' ? 'Ngẫu nhiên' : 'Lần lượt' }})
              </span>
            </div>
            <p class="text-xs text-slate-400">
              <strong class="text-slate-200">{{ describeStoryScheduleSummary(sc) }}</strong>
              · Lần chạy kế tiếp: <strong class="text-slate-200">{{ formatDateTime(sc.nextRunAt) }}</strong>
            </p>
            <p v-if="sc.lastRunSummary" class="text-[11px] text-slate-500">
              Lần gần nhất: {{ sc.lastRunSummary }}
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
              title="Chạy ngay 1 đợt đăng Story từ lịch hẹn này"
              @click="handleRunScheduleNow(sc)"
            >
              <Play class="h-3.5 w-3.5" />
              <span>Chạy ngay</span>
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/25"
              title="Nạp lịch hẹn này vào form để chỉnh sửa"
              @click="loadScheduleIntoEditor(sc)"
            >
              <PenSquare class="h-3.5 w-3.5" />
              <span>Sửa</span>
            </button>
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-sky-500"
              @click="storiesStore.saveSchedule({ ...sc, enabled: !sc.enabled })"
            >
              {{ sc.enabled ? 'Tạm tắt' : 'Bật lại' }}
            </button>
            <button
              type="button"
              class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-2 text-rose-300 hover:bg-rose-500/20"
              @click="storiesStore.deleteSchedule(sc.id)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <!-- TAB 3: LIVE STORIES & VIEWERS -->
      <div v-else class="mx-auto max-w-6xl space-y-4">
        <div class="flex flex-wrap items-center gap-2">
          <button
            v-for="acc in accountsStore.orderedAccounts"
            :key="acc.id"
            type="button"
            class="inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition"
            :class="
              inspectAccountId === acc.id
                ? 'border-sky-500 bg-sky-500/15 text-white'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
            "
            @click="loadStoriesForSelectedAccount(acc.id)"
          >
            <span class="h-2 w-2 rounded-full" :class="acc.status === 'online' ? 'bg-emerald-400' : 'bg-slate-600'" />
            <span>{{ acc.nick }}</span>
            <span class="text-[10px] text-slate-400">({{ (storiesStore.activeStoriesByAccount[acc.id] || []).length }})</span>
          </button>

          <button
            type="button"
            :disabled="loadingActiveStories || !inspectAccountId"
            class="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-sky-500"
            @click="loadStoriesForSelectedAccount()"
          >
            <Loader2 v-if="loadingActiveStories" class="h-3.5 w-3.5 animate-spin" />
            <RefreshCw v-else class="h-3.5 w-3.5" />
            <span>Tải Story từ Telegram</span>
          </button>
        </div>

        <div
          v-if="loadingActiveStories"
          class="flex items-center justify-center gap-2 py-12 text-xs text-slate-400"
        >
          <Loader2 class="h-5 w-5 animate-spin text-sky-400" />
          <span>Đang lấy danh sách Story đang hiển thị...</span>
        </div>

        <div
          v-else-if="currentAccountStories.length === 0"
          class="rounded-2xl border border-slate-800 bg-slate-900/50 p-10 text-center text-xs text-slate-400"
        >
          Tài khoản này hiện chưa có Story nào đang live (hoặc bấm <strong>Tải Story từ Telegram</strong> để làm mới).
        </div>

        <div v-else class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div
            v-for="st in currentAccountStories"
            :key="st.storyId"
            class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80 flex flex-col"
          >
            <div class="relative aspect-[9/12] w-full bg-slate-950 overflow-hidden">
              <img
                v-if="idToken"
                :src="buildStoryMediaUrl(st.accountId, st.storyId, idToken)"
                class="h-full w-full object-cover"
                alt=""
              />
              <span
                v-if="st.mediaKind === 'video'"
                class="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold text-white"
              >
                <Film class="h-3 w-3" /> Video
              </span>
              <span
                v-if="st.pinned"
                class="absolute top-2 right-2 rounded-full bg-sky-500 px-2 py-0.5 text-[10px] font-bold text-white"
              >
                Đã ghim
              </span>
              <div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-3 pt-8">
                <p v-if="st.caption" class="line-clamp-2 text-xs text-white">{{ st.caption }}</p>
                <div class="mt-1.5 flex items-center justify-between text-[11px] text-slate-300">
                  <span>{{ formatDateTime(st.date) }}</span>
                  <span class="font-semibold text-sky-300">
                    {{ st.viewsCount }} xem · {{ st.reactionsCount }} tim
                  </span>
                </div>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2 p-3 text-xs">
              <button
                type="button"
                class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500/15 px-3 py-1.5 font-semibold text-sky-300 hover:bg-sky-500/25"
                @click="openStoryViewers(st)"
              >
                <Eye class="h-3.5 w-3.5" />
                <span>Xem người xem ({{ st.viewsCount }})</span>
              </button>

              <button
                type="button"
                class="rounded-xl border border-slate-700 p-1.5 text-slate-300 hover:border-sky-500 hover:text-sky-300"
                :title="st.pinned ? 'Bỏ ghim Profile' : 'Ghim lên Profile'"
                @click="storiesStore.togglePinStory(st.accountId, st.storyId, !st.pinned)"
              >
                <PinOff v-if="st.pinned" class="h-3.5 w-3.5" />
                <Pin v-else class="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                title="Xóa Story"
                @click="handleDeleteLiveStory(st)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Fullscreen Story Preview Lightbox -->
    <Teleport to="body">
      <div
        v-if="previewLightboxOpen && activeSlot && activeSlotHasImage"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
        @click.self="previewLightboxOpen = false"
      >
        <div class="relative flex h-[86dvh] max-h-[820px] aspect-[9/16] flex-col overflow-hidden rounded-[28px] border border-slate-700 bg-slate-950 shadow-2xl">
          <canvas
            ref="lightboxCanvasRef"
            width="720"
            height="1280"
            class="block h-full w-full select-none"
            :class="
              canDragPreview
                ? isDraggingPreview
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : 'cursor-default'
            "
            style="touch-action: none"
            @pointerdown="handlePreviewPointerDown"
            @pointermove="handlePreviewPointerMove"
            @pointerup="handlePreviewPointerUp"
            @pointercancel="handlePreviewPointerUp"
            @wheel.prevent="handlePreviewWheel"
            @dblclick="resetSlotFrameAdjustments(activeSlot)"
          />

          <div
            class="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/75 via-black/35 to-transparent px-4 pt-3 pb-7"
          >
            <div class="mb-2.5 h-1 w-full overflow-hidden rounded-full bg-white/30">
              <div class="h-full w-2/3 rounded-full bg-white" />
            </div>
            <div class="flex items-center gap-2 pr-10">
              <TelegramAvatar
                v-if="previewAccount"
                :account-id="previewAccount.id"
                entity-id="me"
                :has-photo="previewAccount.hasPhoto"
                :name="previewAccount.nick"
                :fallback-color="previewAccount.color"
                size="sm"
                class="ring-1 ring-white/40"
              />
              <div class="min-w-0">
                <p class="truncate text-xs font-bold text-white drop-shadow">
                  {{ previewAccount?.nick || 'Tài khoản của bạn' }}
                </p>
                <p class="text-[10.5px] text-white/80">
                  Xem trước Story Telegram · {{ activeSlot.width }}×{{ activeSlot.height }}
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            class="absolute top-6 right-3.5 z-10 rounded-full bg-black/60 p-2 text-white transition hover:bg-rose-500"
            @click="previewLightboxOpen = false"
          >
            <X class="h-4 w-4" />
          </button>

          <div
            v-if="previewCaptionText || (hasAnySelectedPremium && activeCtaModel.trim())"
            class="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 pt-12 pb-5"
          >
            <div v-if="hasAnySelectedPremium && activeCtaModel.trim()" class="mb-3 flex justify-center">
              <span class="rounded-full bg-white/95 px-4 py-1.5 text-xs font-bold text-slate-900 shadow">
                Mở liên kết ↗
              </span>
            </div>
            <p
              v-if="previewCaptionText"
              class="whitespace-pre-wrap text-xs leading-relaxed text-white drop-shadow"
            >
              {{ previewCaptionText }}
            </p>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Story Photo Editor Toolkit Modal -->
    <ImageEditModal
      :open="imageEditorOpen"
      :image-url="activeSlot ? slotPreviewThumbUrl(activeSlot) : ''"
      :file-name="activeSlot?.name || 'story.jpg'"
      @close="imageEditorOpen = false"
      @save="handleEditedImageSave"
    />

    <!-- Story Viewers Modal -->
    <Teleport to="body">
      <div
        v-if="viewersModal.open"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
        @click.self="viewersModal.open = false"
      >
        <div class="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
          <div class="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <h3 class="text-sm font-bold text-white">
              Người đã xem Story #{{ viewersModal.storyId }} ({{ viewersModal.totalCount }})
            </h3>
            <button
              type="button"
              class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              @click="viewersModal.open = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
          <div class="flex-1 overflow-y-auto p-4">
            <div v-if="viewersModal.loading" class="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
              <Loader2 class="h-5 w-5 animate-spin text-sky-400" />
              <span>Đang tải danh sách người xem từ Telegram...</span>
            </div>
            <div v-else-if="viewersModal.viewers.length === 0" class="py-10 text-center text-xs text-slate-500">
              Chưa có danh sách người xem (Telegram chỉ giữ chi tiết người xem trong 24h hoặc cần quyền xem).
            </div>
            <div v-else class="space-y-2">
              <div
                v-for="v in viewersModal.viewers"
                :key="v.userId"
                class="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5"
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <TelegramAvatar
                    :account-id="viewersModal.accountId"
                    :entity-id="v.userId"
                    :has-photo="v.hasPhoto"
                    :name="v.name"
                    size="sm"
                  />
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      <span class="truncate text-xs font-bold text-white">{{ v.name }}</span>
                      <span v-if="v.reaction" class="text-sm">{{ v.reaction }}</span>
                    </div>
                    <p class="truncate text-[11px] text-slate-400">
                      {{ v.username ? `@${v.username}` : `ID ${v.userId}` }} · {{ formatDateTime(v.viewedAt) }}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  class="inline-flex shrink-0 items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-bold text-sky-300 hover:bg-sky-500 hover:text-white"
                  @click="openDmWithViewer(viewersModal.accountId, v)"
                >
                  <MessageCircle class="h-3.5 w-3.5" />
                  <span>Nhắn DM</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
