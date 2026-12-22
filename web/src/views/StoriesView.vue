<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  CalendarClock,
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
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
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
import { useStoriesStore } from '@/stores/stories';
import { useToastStore } from '@/stores/toast';
import type {
  ActiveStoryItem,
  MediaAttachment,
  StoryAccountOverride,
  StoryContentMode,
  StoryPoolStrategy,
  StoryPrivacyMode,
  StoryViewerItem,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

type StoryFrameMode = 'fit_blur' | 'cover' | 'original';
type StoryBgStyle = 'blur' | 'dark' | 'gradient';

interface StoryDraftSlot {
  id: string;
  file: File | null;
  objectUrl: string;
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

function createDraftSlot(id: string): StoryDraftSlot {
  return reactive<StoryDraftSlot>({
    id,
    file: null,
    objectUrl: '',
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
const storiesStore = useStoriesStore();
const inboxStore = useInboxStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const activeTab = ref<'post' | 'schedules' | 'live'>('post');
const idToken = ref('');
const nowTick = ref(Date.now());
let tickTimer: number | null = null;

// Composer core state
const batchName = ref('');
const selectedAccountIds = ref<string[]>([]);
const contentMode = ref<StoryContentMode>('shared');
const poolStrategy = ref<StoryPoolStrategy>('round_robin');
const privacyMode = ref<StoryPrivacyMode>('all');
const periodHours = ref<6 | 12 | 24 | 48>(24);
const pinned = ref(false);
const noforwards = ref(false);
const delayMinSec = ref(30);
const delayMaxSec = ref(75);
const shuffleAccounts = ref(true);
const submitting = ref(false);

// Unified Story Draft Slots for all 3 modes
const sharedSlot = createDraftSlot('shared');
const poolSlots = ref<StoryDraftSlot[]>([]);
const activePoolIdx = ref(0);
const perAccountSlots = reactive<Record<string, StoryDraftSlot>>({});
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

// Schedule form mode
const scheduleMode = ref<'daily' | 'weekly' | 'interval' | 'once'>('daily');
const scheduleTime = ref('09:00');
const scheduleDays = ref<number[]>([1, 2, 3, 4, 5, 6]);
const scheduleIntervalMins = ref(360);
const scheduleOnceAt = ref('');
const savingSchedule = ref(false);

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

function ensureAccountSlot(accountId: string): StoryDraftSlot {
  if (!perAccountSlots[accountId]) {
    perAccountSlots[accountId] = createDraftSlot(`acc_${accountId}`);
  }
  return perAccountSlots[accountId];
}

// Keep editingAccountId synced with selectedAccountIds
watch(
  selectedAccountIds,
  (ids) => {
    for (const id of ids) {
      ensureAccountSlot(id);
    }
    if (ids.length === 0) {
      editingAccountId.value = '';
    } else if (!editingAccountId.value || !ids.includes(editingAccountId.value)) {
      editingAccountId.value = ids[0];
    }
  },
  { immediate: true }
);

const activeSlot = computed<StoryDraftSlot | null>(() => {
  if (contentMode.value === 'shared') return sharedSlot;
  if (contentMode.value === 'pool') {
    return poolSlots.value[activePoolIdx.value] || null;
  }
  if (!editingAccountId.value) return null;
  return ensureAccountSlot(editingAccountId.value);
});

const activeSlotHasImage = computed(() =>
  Boolean(activeSlot.value && !activeSlot.value.isVideo && activeSlot.value.file)
);

const activeSlotHasMedia = computed(() =>
  Boolean(activeSlot.value && (activeSlot.value.file || activeSlot.value.uploadedMedia))
);

const activeVideoPreviewUrl = computed(() => {
  const s = activeSlot.value;
  if (!s || !s.isVideo) return '';
  if (s.objectUrl) return s.objectUrl;
  if (s.uploadedMedia && idToken.value) {
    return buildUploadedMediaUrl(s.uploadedMedia.filename, idToken.value);
  }
  return '';
});

const activeCaptionModel = computed({
  get: () => {
    if (contentMode.value === 'per_account' && activeSlot.value) {
      return activeSlot.value.captionHtml;
    }
    return sharedSlot.captionHtml;
  },
  set: (val: string) => {
    if (contentMode.value === 'per_account' && activeSlot.value) {
      activeSlot.value.captionHtml = val;
    } else {
      sharedSlot.captionHtml = val;
    }
  },
});

const activeCtaModel = computed({
  get: () => {
    if (contentMode.value === 'per_account' && activeSlot.value) {
      return activeSlot.value.ctaUrl;
    }
    return sharedSlot.ctaUrl;
  },
  set: (val: string) => {
    if (contentMode.value === 'per_account' && activeSlot.value) {
      activeSlot.value.ctaUrl = val;
    } else {
      sharedSlot.ctaUrl = val;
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
    contentMode.value === 'per_account' && activeSlot.value
      ? activeSlot.value.captionHtml || sharedSlot.captionHtml
      : sharedSlot.captionHtml;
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
    const s = perAccountSlots[id];
    return Boolean(s && (s.file || s.uploadedMedia));
  }).length
);

const missingPerAccountIds = computed(() =>
  selectedAccountIds.value.filter((id) => {
    const s = perAccountSlots[id];
    return !(s && (s.file || s.uploadedMedia));
  })
);

const isReadyToSubmit = computed(() => {
  if (selectedAccountIds.value.length === 0) return false;
  if (contentMode.value === 'shared') {
    return Boolean(sharedSlot.file || sharedSlot.uploadedMedia);
  }
  if (contentMode.value === 'pool') {
    return poolSlots.value.some((s) => Boolean(s.file || s.uploadedMedia));
  }
  return missingPerAccountIds.value.length === 0;
});

const canDragPreview = computed(
  () => Boolean(activeSlotHasImage.value && activeSlot.value && activeSlot.value.frameMode !== 'original')
);

const currentAccountStories = computed<ActiveStoryItem[]>(() =>
  inspectAccountId.value ? storiesStore.activeStoriesByAccount[inspectAccountId.value] || [] : []
);

function slotRenderKey(slot: StoryDraftSlot): string {
  if (!slot.file) return slot.uploadedMedia?.filename || '';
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
  if (!slot || slot.isVideo || !slot.file) return;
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
  slot.isVideo = false;
  slot.width = 0;
  slot.height = 0;
  slot.name = '';
  slot.size = 0;
  slot.uploadedMedia = null;
  slot.lastUploadedKey = '';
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

// Re-render live preview whenever active slot properties change
watch(
  () => {
    const s = activeSlot.value;
    return [
      activeTab.value,
      contentMode.value,
      activePoolIdx.value,
      editingAccountId.value,
      previewLightboxOpen.value,
      s?.id,
      s?.objectUrl,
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
    // Single file -> assign to currently edited account
    if (files.length === 1 && editingAccountId.value) {
      const slot = ensureAccountSlot(editingAccountId.value);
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

  // Shared mode
  const ok = await loadFileIntoSlot(sharedSlot, files[0]);
  if (ok) {
    await nextTick();
    redrawActivePreviewCanvases();
    toast.success(
      sharedSlot.isVideo
        ? `Đã nạp video ${sharedSlot.name}!`
        : `Đã nạp ảnh ${sharedSlot.width}×${sharedSlot.height} — kéo trực tiếp trên khung để căn!`
    );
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
    const slot = ensureAccountSlot(accId);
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
  if (!src || !src.file) {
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
    const dst = ensureAccountSlot(accId);
    const ok = await loadFileIntoSlot(dst, src.file);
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
  if (!slot.file) {
    if (slot.uploadedMedia) return slot.uploadedMedia;
    throw new Error('Thiếu file ảnh hoặc video Story.');
  }

  const key = slotRenderKey(slot);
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
  if (!idToken.value) {
    idToken.value = await getAuthIdToken(false).catch(() => '');
  }
  return uploaded[0];
}

async function prepareStoryContentPayload(): Promise<{
  contentMode: StoryContentMode;
  media: MediaAttachment;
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
      const uploaded = await uploadSlotIfNeeded(sharedSlot, dedupCache);
      return {
        contentMode: 'shared',
        media: uploaded,
        captionHtml: sharedSlot.captionHtml,
        ctaUrl: sharedSlot.ctaUrl.trim() || null,
      };
    }

    if (contentMode.value === 'pool') {
      const validSlots = poolSlots.value.filter((s) => Boolean(s.file || s.uploadedMedia));
      if (validSlots.length === 0) {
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
        mediaPool: uploadedPool,
        poolStrategy: poolStrategy.value,
        captionHtml: sharedSlot.captionHtml,
        ctaUrl: sharedSlot.ctaUrl.trim() || null,
      };
    }

    // per_account mode
    if (missingPerAccountIds.value.length > 0) {
      const firstMissing = missingPerAccountIds.value[0];
      editingAccountId.value = firstMissing;
      const nick = accountsStore.getAccountById(firstMissing)?.nick || firstMissing;
      throw new Error(
        `Còn ${missingPerAccountIds.value.length} tài khoản chưa có ảnh/video riêng (VD: ${nick}).`
      );
    }

    const overrides: Record<string, StoryAccountOverride> = {};
    let firstMedia: MediaAttachment | null = null;
    for (let i = 0; i < selectedAccountIds.value.length; i++) {
      const accId = selectedAccountIds.value[i];
      const slot = ensureAccountSlot(accId);
      uploadProgressText.value = `Đang xuất & tải media acc ${i + 1}/${selectedAccountIds.value.length}...`;
      const uploaded = await uploadSlotIfNeeded(slot, dedupCache);
      if (!firstMedia) firstMedia = uploaded;
      overrides[accId] = {
        media: uploaded,
        captionHtml: slot.captionHtml.trim() ? slot.captionHtml : sharedSlot.captionHtml,
        ctaUrl: slot.ctaUrl.trim() || sharedSlot.ctaUrl.trim() || null,
      };
    }

    return {
      contentMode: 'per_account',
      media: firstMedia!,
      perAccountContent: overrides,
      captionHtml: sharedSlot.captionHtml,
      ctaUrl: sharedSlot.ctaUrl.trim() || null,
    };
  } finally {
    uploadingMedia.value = false;
    uploadProgressText.value = '';
  }
}

onMounted(async () => {
  storiesStore.start();
  try {
    idToken.value = await getAuthIdToken(false);
  } catch {
    // ignore
  }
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
  clearSlotMedia(sharedSlot);
  for (const s of poolSlots.value) clearSlotMedia(s);
  for (const s of Object.values(perAccountSlots)) clearSlotMedia(s);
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
    await storiesStore.createBatch({
      name: batchName.value.trim() || undefined,
      accountIds: selectedAccountIds.value,
      contentMode: content.contentMode,
      media: content.media,
      mediaPool: content.mediaPool,
      poolStrategy: content.poolStrategy,
      perAccountContent: content.perAccountContent,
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
  savingSchedule.value = true;
  try {
    let nextRunAt: number | null = null;
    if (scheduleMode.value === 'once') {
      if (!scheduleOnceAt.value) {
        toast.error('Hãy chọn ngày giờ chạy cho lịch 1 lần.');
        return;
      }
      nextRunAt = new Date(scheduleOnceAt.value).getTime();
    }
    const content = await prepareStoryContentPayload();
    await storiesStore.saveSchedule({
      name: batchName.value.trim() || `Lịch Story (${selectedAccountIds.value.length} acc)`,
      enabled: true,
      mode: scheduleMode.value,
      accountIds: selectedAccountIds.value,
      contentMode: content.contentMode,
      media: content.media,
      mediaPool: content.mediaPool,
      poolStrategy: content.poolStrategy,
      perAccountContent: content.perAccountContent,
      captionHtml: content.captionHtml,
      privacyMode: privacyMode.value,
      periodHours: periodHours.value,
      pinned: pinned.value,
      noforwards: noforwards.value,
      ctaUrl: content.ctaUrl,
      delayMinSec: Math.max(5, Number(delayMinSec.value) || 35),
      delayMaxSec: Math.max(Number(delayMinSec.value) || 35, Number(delayMaxSec.value) || 80),
      shuffleAccounts: shuffleAccounts.value,
      timeOfDay: scheduleTime.value,
      daysOfWeek: scheduleDays.value,
      intervalMinutes: scheduleIntervalMins.value,
      timezone: 'Asia/Ho_Chi_Minh',
      nextRunAt,
    });
    toast.success('Đã lưu lịch hẹn đăng Story định kỳ!');
    activeTab.value = 'schedules';
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingSchedule.value = false;
  }
}

function toggleScheduleDay(dayVal: number) {
  if (scheduleDays.value.includes(dayVal)) {
    if (scheduleDays.value.length > 1) {
      scheduleDays.value = scheduleDays.value.filter((d) => d !== dayVal);
    }
  } else {
    scheduleDays.value = [...scheduleDays.value, dayVal];
  }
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
        <div class="flex items-center gap-2">
          <Sparkles class="h-5 w-5 text-fuchsia-400" />
          <h2 class="truncate text-base font-bold text-white">Đăng Story đa tài khoản</h2>
          <span
            v-if="storiesStore.runningCount > 0"
            class="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-500/40"
          >
            {{ storiesStore.runningCount }} đợt đang chạy
          </span>
        </div>
        <p class="mt-0.5 text-xs text-slate-400">
          Đăng chung 1 nội dung, xoay vòng kho nhiều ảnh hoặc gắn Story riêng từng acc — luôn giãn cách chống ban.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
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
                <span>Chung 1 nội dung</span>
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
              :multiple="contentMode !== 'shared'"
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
                    :src="slot.objectUrl"
                    class="h-full w-full object-cover"
                    muted
                  />
                  <img
                    v-else-if="slot.objectUrl"
                    :src="slot.objectUrl"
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
                  <CheckCircle2
                    v-if="perAccountSlots[accId]?.file || perAccountSlots[accId]?.uploadedMedia"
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

            <!-- Preview & Fields Grid -->
            <div class="grid grid-cols-1 gap-4 md:grid-cols-12">
              <!-- Live Telegram Story Preview & Frame Controls -->
              <div class="space-y-2.5 md:col-span-5">
                <!-- Active Target Indicator -->
                <div
                  v-if="contentMode === 'per_account' && editingAccountDoc"
                  class="mx-auto flex max-w-[260px] items-center justify-between rounded-lg bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30"
                >
                  <span class="truncate">Đang soạn: {{ editingAccountDoc.nick }}</span>
                  <span class="shrink-0 text-[10px] text-slate-400">
                    {{ editingAccountDoc.isPremium ? 'Premium' : 'Thường' }}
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
                    <canvas
                      v-if="activeSlotHasImage"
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

            <!-- Optional schedule quick settings -->
            <div class="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3">
              <div class="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-300">
                <CalendarClock class="h-3.5 w-3.5 text-sky-400" />
                <span>Cấu hình nếu lưu thành Lịch hẹn định kỳ:</span>
                <select
                  v-model="scheduleMode"
                  class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                >
                  <option value="daily">Hàng ngày</option>
                  <option value="weekly">Theo thứ trong tuần</option>
                  <option value="interval">Lặp mỗi X phút</option>
                  <option value="once">Hẹn 1 lần</option>
                </select>
                <input
                  v-if="scheduleMode === 'daily' || scheduleMode === 'weekly'"
                  v-model="scheduleTime"
                  type="time"
                  class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                />
                <input
                  v-if="scheduleMode === 'interval'"
                  v-model.number="scheduleIntervalMins"
                  type="number"
                  min="15"
                  class="w-24 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                  placeholder="Phút"
                />
                <input
                  v-if="scheduleMode === 'once'"
                  v-model="scheduleOnceAt"
                  type="datetime-local"
                  class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                />
              </div>
              <div v-if="scheduleMode === 'weekly'" class="flex flex-wrap gap-1.5">
                <button
                  v-for="d in DAY_LABELS"
                  :key="d.val"
                  type="button"
                  class="rounded-lg px-2.5 py-1 text-[11px] font-bold transition"
                  :class="
                    scheduleDays.includes(d.val)
                      ? 'bg-sky-500 text-white'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  "
                  @click="toggleScheduleDay(d.val)"
                >
                  {{ d.label }}
                </button>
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
                      : `Đăng Story ngay (${selectedAccountIds.length} acc · nghỉ ${delayMinSec}–${delayMaxSec}s)`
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
                <span>Lưu thành Lịch hẹn</span>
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
                      v-if="item.usedMediaName && batch.contentMode && batch.contentMode !== 'shared'"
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
            </div>
            <p class="text-xs text-slate-400">
              Chế độ: <strong>{{ sc.mode }}</strong>
              <template v-if="sc.timeOfDay && (sc.mode === 'daily' || sc.mode === 'weekly')">
                · {{ sc.timeOfDay }}
              </template>
              · Lần chạy kế tiếp: <strong class="text-slate-200">{{ formatDateTime(sc.nextRunAt) }}</strong>
            </p>
            <p v-if="sc.lastRunSummary" class="text-[11px] text-slate-500">
              Lần gần nhất: {{ sc.lastRunSummary }}
            </p>
          </div>

          <div class="flex items-center gap-2">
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
      :image-url="activeSlot?.objectUrl || ''"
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
