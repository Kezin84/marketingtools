<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  Bookmark,
  CalendarClock,
  Check,
  CircleCheck,
  Clock,
  Copy,
  Eye,
  Images,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Maximize2,
  MoveDown,
  MoveUp,
  Pause,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Smartphone,
  Trash2,
  UserCheck,
  UserX,
  Video,
  X,
} from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import NicksPanel from '@/components/page/NicksPanel.vue';
import NickTick from '@/components/page/NickTick.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import PageRail from '@/components/page/PageRail.vue';
import PlainBar from '@/components/page/PlainBar.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import StoryBatchView from '@/components/stories/StoryBatchView.vue';
import StoryFrame from '@/components/stories/StoryFrame.vue';
import StoryLiveView from '@/components/stories/StoryLiveView.vue';
import StoryPhone from '@/components/stories/StoryPhone.vue';
import StorySavedPanel from '@/components/stories/StorySavedPanel.vue';
import StoryScheduleView from '@/components/stories/StoryScheduleView.vue';
import StoryTimePanel from '@/components/stories/StoryTimePanel.vue';
import {
  buildStoryMediaUrl,
  buildUploadedMediaUrl,
  getAuthIdToken,
  uploadMediaFiles,
} from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import { useSchedulesStore } from '@/stores/schedules';
import { useStoriesStore } from '@/stores/stories';
import { useToastStore } from '@/stores/toast';
import type {
  AccountDoc,
  ActiveStoryItem,
  MediaAttachment,
  StoryAccountOverride,
  StoryBatchDoc,
  StoryContentMode,
  StoryPoolStrategy,
  StoryPrivacyMode,
  StoryScheduleDoc,
  StoryScriptDoc,
  StoryScriptItem,
  StoryScriptScheduleConfig,
} from '@/types';
import { addDaysToYmd, diffDaysInclusive, todayLocalDateInput } from '@/utils/composerDraft';
import type { MoreItem } from '@/utils/moreMenu';
import type { PickRow } from '@/utils/nickPicker';
import { telegramNickState } from '@/utils/nickState';
import { sayMoment } from '@/utils/postCalendar';
import { expandSpin } from '@/utils/spintax';
import {
  copySlotFrame,
  createDraftSlot,
  renderSlotToCanvas,
  resetSlotFrameAdjustments,
  slotHasMedia,
  slotRenderKey,
  type StoryDraftSlot,
} from '@/utils/storyDraft';
import {
  createDefaultStoryScheduleConfig,
  getStoryEffectiveTimeSlots,
  getStoryIntervalMinutes,
  sayStoryConfig,
  sayStorySchedule,
} from '@/utils/storyScript';
import { shortDay } from '@/utils/time';

const accountsStore = useAccountsStore();
const schedulesStore = useSchedulesStore();
const storiesStore = useStoriesStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const layout = useLayoutStore();
const tab = ref('post');
/** Đợt, lịch hoặc Story đang mở. Trống là đang soạn */
const sel = ref('');
/** Điện thoại: đang xem phần chính hay danh sách */
const pane = ref(false);
const panel = ref<'' | 'time' | 'saved' | 'nicks'>('');
const sendMode = ref('now');
const idToken = ref('');
const imageLoadTick = ref(0);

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
const bulkAssignInputRef = ref<HTMLInputElement | null>(null);
const isDragOver = ref(false);
const previewLightboxOpen = ref(false);
const imageEditorOpen = ref(false);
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
const savingSchedule = ref(false);

// Saved Story Scripts (Kịch bản đăng Story: tài khoản + nội dung/xoay vòng Story + lịch hẹn)
const activeStoryScriptId = ref<string | null>(null);
const savingStoryScript = ref(false);

// Active stories & viewers
const inspectAccountId = ref('');
const loadingActiveStories = ref(false);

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
      return Math.max(
        0,
        Math.min(list.length - 1, perAccountActiveIdx[editingAccountId.value] || 0)
      );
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

const activeValidStoryCount = computed(
  () => activeStoryList.value.filter((s) => slotHasMedia(s)).length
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

const plainCaptionLength = computed(
  () => activeCaptionModel.value.replace(/<[^>]+>/g, '').trim().length
);

const previewCaptionText = computed(() => {
  const raw =
    contentMode.value === 'pool' ? poolCaptionHtml.value : activeSlot.value?.captionHtml || '';
  const plain = expandSpin(raw, { html: true, pick: () => 0 })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
  if (!plain) return '';
  const limit = maxCaptionLimit.value;
  return plain.length > limit ? `${plain.slice(0, limit - 1)}…` : plain;
});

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

const canDragPreview = computed(() =>
  Boolean(activeSlotHasImage.value && activeSlot.value && activeSlot.value.frameMode !== 'original')
);

const currentAccountStories = computed<ActiveStoryItem[]>(() =>
  inspectAccountId.value ? storiesStore.activeStoriesByAccount[inspectAccountId.value] || [] : []
);

const scheduleEffectiveTimeSlots = computed(() => getStoryEffectiveTimeSlots(scheduleConfig));

// Saved Story Scripts computed
const activeStoryScript = computed<StoryScriptDoc | null>(() => {
  if (!activeStoryScriptId.value) return null;
  return schedulesStore.storyScripts.find((s) => s.id === activeStoryScriptId.value) || null;
});

function redrawActivePreviewCanvases() {
  const slot = activeSlot.value;
  if (!slot || slot.isVideo || !slotHasMedia(slot)) return;
  const img = loadedImagesMap.get(slot.id) || null;
  if (!img) return;
  renderSlotToCanvas(previewCanvasRef.value, slot, img, isDraggingPreview.value);
  if (previewLightboxOpen.value) {
    renderSlotToCanvas(lightboxCanvasRef.value, slot, img, isDraggingPreview.value);
  }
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
    copySlotFrame(copy, src);
  } else if (src.uploadedMedia) {
    loadUploadedMediaIntoSlot(copy, src.uploadedMedia, {
      label: copy.label,
      captionHtml: src.captionHtml,
      ctaUrl: src.ctaUrl,
    });
    copySlotFrame(copy, src);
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
    toast.info(
      `Đã nhân bản thành Story ${nextIdx + 1} cho ${editingAccountDoc.value?.nick || editingAccountId.value}.`
    );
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
    title: 'Soạn lại từ đầu?',
    message: 'Mọi Story đang soạn sẽ bị xoá.',
    confirmText: 'Xoá hết',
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
}

// Re-render live preview whenever active slot properties change
watch(
  () => {
    const s = activeSlot.value;
    return [
      tab.value,
      contentMode.value,
      sel.value,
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
      toast.success(`Đã thêm ${added} ảnh, video.`);
    }
    return;
  }

  if (contentMode.value === 'per_account') {
    if (selectedAccountIds.value.length === 0) {
      toast.error('Chọn nick ở cột bên trái trước đã.');
      return;
    }
    // Single file -> assign to currently active story slot of currently edited account
    if (files.length === 1 && editingAccountId.value) {
      const slot = ensureAccountPrimarySlot(editingAccountId.value);
      const ok = await loadFileIntoSlot(slot, files[0]);
      if (ok) {
        await nextTick();
        redrawActivePreviewCanvases();
        toast.success(
          `Đã thêm Story cho ${editingAccountDoc.value?.nick || editingAccountId.value}.`
        );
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
        targetSlot.isVideo ? 'Đã thêm video.' : 'Đã thêm ảnh. Kéo ảnh trong khung để căn lại.'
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
    toast.success(`Đã thêm ${added} Story.`);
  }
}

async function bulkAssignFilesToAccounts(files: File[]) {
  if (selectedAccountIds.value.length === 0) {
    toast.error('Chọn nick ở cột bên trái trước đã.');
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
    toast.success(`Đã chia ảnh cho ${assigned} nick.`);
  }
}

async function copyActiveAccountToEmptyAccounts() {
  const src = activeSlot.value;
  if (!src || !slotHasMedia(src)) {
    toast.error('Nick này chưa có ảnh hoặc video để chép.');
    return;
  }
  const targets = missingPerAccountIds.value;
  if (targets.length === 0) {
    toast.info('Nick nào cũng có Story rồi.');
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
      copySlotFrame(dst, src);
      if (!dst.captionHtml.trim() && src.captionHtml.trim()) {
        dst.captionHtml = src.captionHtml;
      }
      if (!dst.ctaUrl.trim() && src.ctaUrl.trim()) {
        dst.ctaUrl = src.ctaUrl;
      }
      copied++;
    }
  }
  toast.success(`Đã chép sang ${copied} nick.`);
}

async function handleEditedImageSave(editedFile: File) {
  imageEditorOpen.value = false;
  const slot = activeSlot.value;
  if (!slot) return;
  const ok = await loadFileIntoSlot(slot, editedFile);
  if (ok) {
    await nextTick();
    redrawActivePreviewCanvases();
    toast.success('Đã lưu ảnh vừa sửa.');
  }
}

async function handleSingleOrReplacePick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (files.length === 0) return;

  // If replacing an existing item in pool mode, replace that slot instead of appending
  if (contentMode.value === 'pool' && files.length === 1 && activeSlot.value && !pickMore) {
    const ok = await loadFileIntoSlot(activeSlot.value, files[0]);
    if (ok) {
      await nextTick();
      redrawActivePreviewCanvases();
      toast.success('Đã đổi ảnh.');
    }
    return;
  }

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

/** Kho ảnh: chọn thêm chứ không đổi ảnh đang xem */
let pickMore = false;
function triggerFilePicker(more = false) {
  pickMore = more;
  fileInputRef.value?.click();
}

function handleWindowPaste(ev: ClipboardEvent) {
  if (tab.value !== 'post' || imageEditorOpen.value) return;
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
          (b) =>
            b ? resolve(b) : reject(new Error('Không thể xuất ảnh Story từ khung xem trước.')),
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
  uploadProgressText.value = 'Đang tải ảnh lên';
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
        throw new Error('Story chưa có ảnh hoặc video.');
      }
      const items: StoryScriptItem[] = [];
      for (let i = 0; i < validSlots.length; i++) {
        uploadProgressText.value =
          validSlots.length > 1
            ? `Đang tải Story ${i + 1}/${validSlots.length} lên`
            : 'Đang tải ảnh lên';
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
        throw new Error('Chưa có ảnh hoặc video nào để chia cho các nick.');
      }
      const uploadedPool: MediaAttachment[] = [];
      for (let i = 0; i < validSlots.length; i++) {
        uploadProgressText.value = `Đang tải ảnh ${i + 1}/${validSlots.length} lên`;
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
        `Còn ${missingPerAccountIds.value.length} nick chưa có Story, ví dụ ${nick}.`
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
        uploadProgressText.value = `Đang tải Story của nick ${i + 1}/${accList.length} lên`;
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

async function saveSet(name: string, forNick: boolean) {
  const clean = name.trim();
  if (!clean) {
    toast.error('Đặt tên cho bộ này đã nhé.');
    return;
  }
  const lists = [sharedSlots.value, poolSlots.value, ...Object.values(perAccountSlotLists)];
  if (!selectedAccountIds.value.length && !lists.some((list) => list.some(slotHasMedia))) {
    toast.error('Chọn nick hoặc thêm ảnh trước khi lưu.');
    return;
  }
  savingStoryScript.value = true;
  try {
    const payload = await buildCurrentStoryScriptPayload(
      clean,
      forNick && focusedAccountId.value ? focusedAccountId.value : null
    );
    activeStoryScriptId.value = await schedulesStore.saveStoryScript(payload);
    toast.success(`Đã lưu bộ "${clean}".`);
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
    toast.success(`Đã lưu thay đổi vào "${cur.name}".`);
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
    base.endDaysSpan && base.endDaysSpan >= 1 ? addDaysToYmd(today, base.endDaysSpan - 1) : '';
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
      ? `Đã lấy ${selectedAccountIds.value.length} nick và giờ từ bộ "${script.name}".`
      : `Đã mở bộ "${script.name}".`
  );
}

async function removeStoryScript(script: StoryScriptDoc) {
  const ok = await confirmModal.ask({
    title: 'Xoá bộ này?',
    message: `Xoá bộ "${script.name}". Lịch đã hẹn vẫn chạy bình thường.`,
    confirmText: 'Xoá bộ',
    variant: 'danger',
  });
  if (!ok) return;
  await schedulesStore.deleteStoryScript(script.id);
  if (activeStoryScriptId.value === script.id) {
    activeStoryScriptId.value = null;
  }
  toast.info(`Đã xoá bộ "${script.name}".`);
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

  sendMode.value = 'later';
  sel.value = '';
  tab.value = 'post';
  void nextTick(() => (pane.value = true));
  toast.info(`Đang sửa lịch "${sc.name}", sửa xong bấm Lưu lịch.`);
}

onMounted(async () => {
  storiesStore.start();
  await ensureAuthToken();
  const firstOnline = accountsStore.onlineAccounts[0] || accountsStore.orderedAccounts[0];
  if (firstOnline) {
    inspectAccountId.value = firstOnline.id;
  }
  window.addEventListener('paste', handleWindowPaste);
});

onBeforeUnmount(() => {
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
    toast.info('Chưa biết nick nào còn lượt. Bấm "Kiểm tra lượt còn lại" trước.');
    return;
  }
  selectedAccountIds.value = capable;
}

async function handleCheckCapabilities() {
  try {
    await storiesStore.checkCapabilities();
    toast.success('Đã kiểm tra lượt đăng của các nick.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function handlePostNow() {
  if (selectedAccountIds.value.length === 0) {
    toast.error('Chưa chọn nick nào để đăng.');
    return;
  }
  submitting.value = true;
  try {
    const content = await prepareStoryContentPayload();
    if (!content.media) {
      throw new Error('Story chưa có ảnh hoặc video.');
    }
    const batch = await storiesStore.createBatch({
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
    toast.success(`Đang đăng Story bằng ${selectedAccountIds.value.length} nick.`);
    batchName.value = '';
    if (batch?.id) sel.value = batch.id;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

async function handleSaveSchedule() {
  if (selectedAccountIds.value.length === 0) {
    toast.error('Chưa chọn nick nào để đăng.');
    return;
  }
  const isDW = scheduleConfig.mode === 'daily' || scheduleConfig.mode === 'weekly';
  const effectiveSlots = isDW ? scheduleEffectiveTimeSlots.value : undefined;
  if (isDW && (!effectiveSlots || effectiveSlots.length === 0)) {
    toast.error('Chọn ít nhất một giờ đăng.');
    return;
  }
  if (scheduleConfig.mode === 'weekly' && scheduleConfig.daysOfWeek.length === 0) {
    toast.error('Chọn ít nhất một ngày trong tuần.');
    return;
  }
  if (
    scheduleConfig.mode !== 'once' &&
    scheduleStartDate.value &&
    scheduleEndDate.value &&
    scheduleEndDate.value < scheduleStartDate.value
  ) {
    toast.error('"Tới ngày" phải sau "Từ ngày".');
    return;
  }

  savingSchedule.value = true;
  try {
    let nextRunAt: number | null = null;
    if (scheduleConfig.mode === 'once') {
      if (!scheduleOnceAt.value) {
        toast.error('Chọn ngày giờ đăng đã nhé.');
        return;
      }
      nextRunAt = new Date(scheduleOnceAt.value).getTime();
      if (!Number.isFinite(nextRunAt) || nextRunAt <= Date.now() + 15_000) {
        toast.error('Giờ đăng phải ở phía trước.');
        return;
      }
    }
    const content = await prepareStoryContentPayload();
    if (!content.media) {
      throw new Error('Story chưa có ảnh hoặc video.');
    }
    const effectiveTimeOfDay = isDW
      ? effectiveSlots?.[0] || scheduleConfig.timeOfDay
      : scheduleConfig.mode === 'interval'
        ? scheduleConfig.intervalStartTime || undefined
        : undefined;
    const effectiveIntervalMin = getStoryIntervalMinutes(scheduleConfig);

    const saved = await storiesStore.saveSchedule({
      ...(editingScheduleId.value ? { id: editingScheduleId.value } : {}),
      name: batchName.value.trim() || `Story ${selectedAccountIds.value.length} nick`,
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
    toast.success(editingScheduleId.value ? 'Đã lưu lịch.' : 'Đã hẹn giờ đăng Story.');
    editingScheduleId.value = null;
    tab.value = 'schedules';
    if (saved?.id) void nextTick(() => open(saved.id));
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingSchedule.value = false;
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

// ---------- Giao diện ----------
const nickName = (id: string): string => accountsStore.getAccountById(id)?.nick || 'Nick đã xoá';
const perNick = computed(() => tab.value === 'post' && contentMode.value === 'per_account');

function turnsLeft(acc: AccountDoc): string {
  const c = storiesStore.capabilities[acc.id];
  if (!c) return acc.isPremium ? 'Premium' : 'Chưa kiểm tra lượt';
  if (c.error) return c.error;
  const left = c.canSend ? `Còn ${c.countRemains} lượt` : 'Hết lượt';
  return acc.isPremium ? `${left}, Premium` : left;
}
const rows = computed<PickRow[]>(() =>
  accountsStore.orderedAccounts.map((a) => {
    const state = telegramNickState(a);
    let sub = turnsLeft(a);
    if (tab.value === 'live') {
      const n = storiesStore.activeStoriesByAccount[a.id]?.length;
      sub = n ? `${n} Story đang hiện` : 'Chưa có Story';
    } else if (tab.value === 'schedules') {
      const n = storiesStore.schedules.filter((s) => s.accountIds.includes(a.id)).length;
      sub = n ? `${n} lịch` : 'Chưa hẹn';
    } else if (perNick.value && selectedAccountIds.value.includes(a.id)) {
      const n = (perAccountSlotLists[a.id] || []).filter(slotHasMedia).length;
      sub = n ? `${n} Story` : 'Chưa có ảnh';
    }
    return { ...state, sub: state.off ? state.sub : sub, id: a.id, name: a.nick, count: 0, acc: a };
  })
);
const top = computed(() => {
  if (tab.value === 'live') return undefined;
  if (tab.value === 'schedules')
    return {
      id: 'all',
      name: 'Tất cả nick',
      short: 'Nick',
      sub: `${storiesStore.schedules.length} lịch`,
      icon: Layers,
    };
  return {
    id: 'ready',
    name: 'Chọn nick còn lượt',
    short: 'Còn lượt',
    sub: selectedAccountIds.value.length
      ? `${selectedAccountIds.value.length} nick đang chọn`
      : 'Chưa chọn nick nào',
    icon: UserCheck,
  };
});
/** Lịch: xem của nick nào */
const scheduleNick = ref('all');
const railPicked = computed({
  get: () => {
    if (tab.value === 'live') return inspectAccountId.value;
    if (tab.value === 'schedules') return scheduleNick.value;
    return perNick.value ? editingAccountId.value : '';
  },
  set: (id: string) => {
    if (tab.value === 'live') {
      sel.value = '';
      void loadStoriesForSelectedAccount(id);
    } else if (tab.value === 'schedules') {
      scheduleNick.value = id;
    } else if (id === 'ready') {
      selectCapableAccounts();
    } else if (perNick.value) {
      if (!selectedAccountIds.value.includes(id)) toggleAccountSelection(id);
      editingAccountId.value = id;
      sel.value = '';
    } else {
      toggleAccountSelection(id);
    }
  },
});
const railMenu = computed<MoreItem[]>(() => [
  {
    label: storiesStore.checkingCapabilities ? 'Đang kiểm tra lượt' : 'Kiểm tra lượt còn lại',
    icon: RefreshCw,
    disabled: storiesStore.checkingCapabilities,
    run: () => void handleCheckCapabilities(),
  },
  {
    label: `Chọn ${accountsStore.onlineAccounts.length} nick đang chạy`,
    icon: UserCheck,
    run: selectAllOnlineAccounts,
  },
  {
    label: 'Bỏ chọn hết',
    icon: UserX,
    disabled: !selectedAccountIds.value.length,
    run: () => (selectedAccountIds.value = []),
  },
]);

watch(tab, (t) => {
  sel.value = '';
  pane.value = false;
  panel.value = '';
  if (t !== 'live') return;
  if (!accountsStore.getAccountById(inspectAccountId.value)) {
    const list = accountsStore.onlineAccounts;
    inspectAccountId.value = (list[0] || accountsStore.orderedAccounts[0])?.id || '';
  }
  void loadStoriesForSelectedAccount();
});

// Cột danh sách
const MODES: Array<{ id: StoryContentMode; label: string }> = [
  { id: 'shared', label: 'Nick nào cũng đăng' },
  { id: 'pool', label: 'Mỗi nick một ảnh' },
  { id: 'per_account', label: 'Soạn riêng từng nick' },
];
const MODE_NOTE = computed(() => {
  if (contentMode.value === 'shared')
    return activeStoryList.value.length > 1
      ? 'Đăng ngay thì các nick chia nhau từng Story. Hẹn giờ thì mỗi lượt một Story.'
      : '';
  if (contentMode.value === 'pool')
    return 'Thêm nhiều ảnh, app chia cho các nick để không nick nào giống nick nào.';
  return selectedAccountIds.value.length
    ? `Bấm nick ở cột trái để soạn cho nick đó.`
    : 'Chọn nick ở cột trái trước, rồi soạn riêng cho từng nick.';
});
const drafts = computed(() =>
  contentMode.value === 'pool' ? poolSlots.value : activeStoryList.value
);
const draftAt = computed({
  get: () => (contentMode.value === 'pool' ? activePoolIdx.value : activeStoryIdx.value),
  set: (i: number) => {
    if (contentMode.value === 'pool') activePoolIdx.value = i;
    else activeStoryIdx.value = i;
  },
});
const draftName = (s: StoryDraftSlot | null, i: number): string =>
  s?.label.trim() || `${contentMode.value === 'pool' ? 'Ảnh' : 'Story'} ${i + 1}`;
function draftSub(s: StoryDraftSlot): string {
  if (!slotHasMedia(s)) return 'Chưa có ảnh';
  const words = s.captionHtml.replace(/<[^>]+>/g, '').trim();
  if (words && contentMode.value !== 'pool') return words;
  if (s.isVideo) return `Video${s.size ? ` ${Math.max(1, Math.round(s.size / 1048576))} MB` : ''}`;
  return s.width ? `Ảnh ${s.width}×${s.height}` : 'Ảnh';
}
const turnRandom = computed({
  get: () =>
    (contentMode.value === 'pool' ? poolStrategy.value : scriptRotationMode.value) === 'random',
  set: (v: boolean) => {
    if (contentMode.value === 'pool') poolStrategy.value = v ? 'random' : 'round_robin';
    else scriptRotationMode.value = v ? 'random' : 'round_robin';
  },
});
function openDraft(i: number): void {
  sel.value = '';
  draftAt.value = i;
  pane.value = true;
}
function addDraft(): void {
  if (contentMode.value === 'per_account' && !editingAccountId.value) {
    toast.error('Chọn nick ở cột bên trái trước đã.');
    return;
  }
  sel.value = '';
  pane.value = true;
  if (contentMode.value === 'pool') triggerFilePicker(true);
  else addStoryToScript();
}
function removeDraft(): void {
  if (contentMode.value === 'pool') removePoolSlotAt(activePoolIdx.value);
  else if (activeStoryList.value.length > 1) removeStoryFromScript(activeStoryIdx.value);
  else handleClearActiveMedia();
}

const batchSent = (b: StoryBatchDoc): number => b.items.filter((i) => i.status === 'sent').length;
function batchSub(b: StoryBatchDoc): string {
  const failed = b.items.filter((i) => i.status === 'failed').length;
  const state = {
    running: 'Đang đăng',
    paused: 'Tạm dừng',
    completed: `${batchSent(b)} nick đã đăng`,
    stopped: 'Đã dừng',
  }[b.status];
  return failed ? `${state}, ${failed} nick lỗi` : state;
}
const batch = computed(() =>
  tab.value === 'post' ? storiesStore.batches.find((b) => b.id === sel.value) || null : null
);
const schedules = computed(() =>
  storiesStore.schedules.filter(
    (s) => scheduleNick.value === 'all' || s.accountIds.includes(scheduleNick.value)
  )
);
const schedule = computed(() =>
  tab.value === 'schedules' ? storiesStore.schedules.find((s) => s.id === sel.value) || null : null
);
const live = computed(() =>
  tab.value === 'live'
    ? currentAccountStories.value.find((s) => String(s.storyId) === sel.value) || null
    : null
);
function open(id: string): void {
  sel.value = id;
  pane.value = true;
}
function back(): void {
  sel.value = '';
  pane.value = false;
}
function showBatch(id: string): void {
  tab.value = 'post';
  void nextTick(() => open(id));
}
async function clearDone(): Promise<void> {
  try {
    await storiesStore.clearBatches(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

const listSub = computed(() => {
  if (tab.value === 'schedules') return `${schedules.value.length} lịch`;
  if (tab.value === 'live')
    return inspectAccountId.value ? nickName(inspectAccountId.value) : 'Chọn nick ở cột bên trái';
  if (perNick.value && editingAccountId.value)
    return `Story của ${nickName(editingAccountId.value)}`;
  const n = drafts.value.length;
  return n
    ? `${n} ${contentMode.value === 'pool' ? 'ảnh' : 'Story'} đang soạn`
    : 'Chưa có Story nào';
});

// Phần soạn
const when = computed(() =>
  sendMode.value === 'now'
    ? 'Đăng ngay'
    : sayStoryConfig(
        scheduleConfig,
        scheduleOnceAt.value ? new Date(scheduleOnceAt.value).getTime() : null,
        scheduleEndDate.value
      )
);
const headTitle = computed(() =>
  drafts.value.length ? draftName(activeSlot.value, draftAt.value) : 'Story mới'
);
const headSub = computed(() => {
  if (perNick.value && editingAccountId.value)
    return `Riêng cho ${nickName(editingAccountId.value)}`;
  const n = selectedAccountIds.value.length;
  return n ? `Đăng bằng ${n} nick` : 'Chưa chọn nick nào';
});
const goText = computed(() => {
  if (uploadingMedia.value) return uploadProgressText.value || 'Đang tải ảnh lên';
  if (sendMode.value === 'later' && editingScheduleId.value) return 'Lưu lịch';
  const n = selectedAccountIds.value.length;
  const verb = sendMode.value === 'later' ? 'Hẹn' : 'Đăng';
  return n ? `${verb} ${n} nick` : verb;
});
const PRIVACY: Record<StoryPrivacyMode, string> = {
  all: 'Mọi người',
  contacts: 'Người trong danh bạ',
  close_friends: 'Bạn thân',
};
const PERIODS = [6, 12, 24, 48] as const;
const tooLong = computed(() => plainCaptionLength.value > maxCaptionLimit.value);
const busy = computed(() => submitting.value || savingSchedule.value || uploadingMedia.value);
async function go(): Promise<void> {
  if (!selectedAccountIds.value.length && !layout.isDesktop) panel.value = 'nicks';
  if (sendMode.value === 'later') await handleSaveSchedule();
  else await handlePostNow();
}
const menu = computed<MoreItem[]>(() => [
  {
    label: 'Phóng to',
    icon: Maximize2,
    disabled: !activeSlotHasImage.value,
    run: () => (previewLightboxOpen.value = true),
  },
  {
    label: 'Bỏ ảnh này',
    icon: X,
    disabled: !activeSlotHasMedia.value || contentMode.value === 'pool',
    run: handleClearActiveMedia,
  },
  ...(contentMode.value === 'pool'
    ? []
    : [
        { label: 'Nhân đôi Story này', icon: Copy, run: () => void duplicateActiveStory() },
        {
          label: 'Đưa lên trước',
          icon: MoveUp,
          disabled: activeStoryIdx.value === 0,
          run: () => moveActiveStory(-1),
        },
        {
          label: 'Đưa ra sau',
          icon: MoveDown,
          disabled: activeStoryIdx.value >= activeStoryList.value.length - 1,
          run: () => moveActiveStory(1),
        },
      ]),
  {
    label: contentMode.value === 'pool' ? 'Xoá ảnh này' : 'Xoá Story này',
    icon: Trash2,
    disabled:
      contentMode.value === 'pool' ? !poolSlots.value.length : activeStoryList.value.length < 2,
    run: removeDraft,
  },
  { label: 'Soạn lại từ đầu', icon: RotateCcw, run: () => void resetStoryDraft() },
]);
</script>

<template>
  <PageColumns :open="pane">
    <template #rail>
      <PageRail
        v-model="railPicked"
        title="Nick Telegram"
        add-to="/accounts"
        :rows="rows"
        :top="top"
        :menu="tab === 'post' ? railMenu : undefined"
        sortable
      >
        <template v-if="tab === 'post'" #end="{ id }">
          <NickTick
            v-if="id !== 'ready'"
            :on="selectedAccountIds.includes(id)"
            :label="`Đăng bằng ${nickName(id)}`"
            @flip="toggleAccountSelection(id)"
          />
        </template>
      </PageRail>
    </template>

    <template #list>
      <ListPane title="Đăng Story" :sub="listSub" rail>
        <template #lead>
          <TelegramAvatar
            v-if="railPicked && accountsStore.getAccountById(railPicked)"
            :account-id="railPicked"
            entity-id="me"
            :has-photo="accountsStore.getAccountById(railPicked)!.hasPhoto"
            :name="nickName(railPicked)"
            :fallback-color="accountsStore.getAccountById(railPicked)!.color"
            size="rail"
          />
          <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
        </template>
        <template #actions>
          <button
            v-if="tab === 'post'"
            type="button"
            class="icon-btn"
            :title="contentMode === 'pool' ? 'Thêm ảnh, video' : 'Thêm Story'"
            :aria-label="contentMode === 'pool' ? 'Thêm ảnh, video' : 'Thêm Story'"
            @click="addDraft"
          >
            <Plus class="h-5 w-5" />
          </button>
          <button
            v-else-if="tab === 'live'"
            type="button"
            class="icon-btn"
            title="Lấy lại từ Telegram"
            aria-label="Lấy lại từ Telegram"
            :disabled="loadingActiveStories || !inspectAccountId"
            @click="loadStoriesForSelectedAccount()"
          >
            <RefreshCw class="h-4.5 w-4.5" :class="loadingActiveStories ? 'animate-spin' : ''" />
          </button>
        </template>
        <template #top>
          <SegTabs
            v-model="tab"
            class="mx-3 mb-2.5"
            label="Phần của trang Story"
            :tabs="[
              { id: 'post', label: 'Soạn' },
              { id: 'schedules', label: 'Đã hẹn', count: storiesStore.schedules.length },
              { id: 'live', label: 'Đang hiện' },
            ]"
          />
        </template>
        <template v-if="tab === 'post'" #filters>
          <div class="space-y-2 px-3 pb-2.5 text-[13px]">
            <select v-model="contentMode" class="field" aria-label="Các nick đăng gì">
              <option v-for="m in MODES" :key="m.id" :value="m.id">{{ m.label }}</option>
            </select>
            <p v-if="MODE_NOTE" class="px-1 text-slate-400">{{ MODE_NOTE }}</p>
            <div v-if="perNick && missingPerAccountIds.length" class="flex flex-wrap gap-1.5">
              <button
                type="button"
                class="chip"
                title="Chọn nhiều ảnh, mỗi nick nhận một ảnh"
                @click="bulkAssignInputRef?.click()"
              >
                <Images class="h-3.5 w-3.5" /> Chia ảnh cho {{ missingPerAccountIds.length }} nick
                trống
              </button>
              <button
                v-if="activeSlotHasMedia"
                type="button"
                class="chip"
                @click="copyActiveAccountToEmptyAccounts"
              >
                <Copy class="h-3.5 w-3.5" /> Chép sang nick trống
              </button>
            </div>
          </div>
        </template>

        <template v-if="tab === 'post'">
          <ListRow
            v-for="(s, i) in drafts"
            :key="s.id"
            :title="draftName(s, i)"
            :sub="draftSub(s)"
            :icon="s.isVideo ? Video : ImageIcon"
            tone="mute"
            :on="!batch && draftAt === i"
            @click="openDraft(i)"
          >
            <template v-if="!s.isVideo && slotPreviewThumbUrl(s)" #lead>
              <img
                :src="slotPreviewThumbUrl(s)"
                class="h-11 w-11 rounded-full object-cover"
                alt=""
              />
            </template>
          </ListRow>
          <button
            v-if="!drafts.length"
            type="button"
            class="w-full cursor-pointer rounded-2xl border border-dashed border-white/20 px-4 py-6 text-center text-slate-400 hover:border-white/40 hover:text-white"
            @click="addDraft"
          >
            Bấm để thêm ảnh, video
          </button>
          <button
            v-if="drafts.length > 1"
            type="button"
            class="cursor-pointer px-2.5 py-1.5 text-[13px] text-slate-400 underline decoration-dotted underline-offset-4 hover:text-white"
            title="Bấm để đổi"
            @click="turnRandom = !turnRandom"
          >
            {{ turnRandom ? 'Chọn ngẫu nhiên' : 'Đăng lần lượt từng cái' }}
          </button>
          <div v-if="storiesStore.batches.length" class="flex items-center px-2.5 pt-3 pb-1">
            <h2 class="flex-1 text-xs font-semibold text-[#93a3b4]">Đợt gần đây</h2>
            <button
              v-if="
                storiesStore.batches.some((b) => b.status !== 'running' && b.status !== 'paused')
              "
              type="button"
              class="cursor-pointer text-xs font-semibold text-(--chat-tick) hover:underline"
              @click="clearDone"
            >
              Dọn đợt đã xong
            </button>
          </div>
          <ListRow
            v-for="b in storiesStore.batches"
            :key="b.id"
            :title="b.name"
            :sub="batchSub(b)"
            :sub-tone="b.status === 'paused' ? 'wait' : 'dim'"
            :right="
              b.status === 'running' || b.status === 'paused'
                ? `${batchSent(b)}/${b.items.length}`
                : shortDay(b.createdAt)
            "
            :icon="b.status === 'running' ? Send : b.status === 'paused' ? Pause : Check"
            :tone="b.status === 'running' ? 'good' : b.status === 'paused' ? 'wait' : 'mute'"
            :progress="
              b.status === 'running' || b.status === 'paused'
                ? (batchSent(b) / Math.max(1, b.items.length)) * 100
                : null
            "
            :on="batch?.id === b.id"
            @click="open(b.id)"
          />
        </template>

        <template v-else-if="tab === 'schedules'">
          <ListRow
            v-for="s in schedules"
            :key="s.id"
            :title="s.name"
            :icon="s.enabled ? CalendarClock : Pause"
            :tone="s.enabled && s.nextRunAt ? 'main' : 'mute'"
            :on="schedule?.id === s.id"
            @click="open(s.id)"
          >
            <template #sub>
              <span class="block truncate text-[13px] text-(--dim)"
                >{{ sayStorySchedule(s) }} · {{ s.accountIds.length }} nick</span
              >
              <span
                class="block truncate text-[13px]"
                :class="s.enabled ? 'text-(--dim)' : 'text-[#ffc857]'"
                >{{
                  !s.enabled
                    ? 'Tạm dừng'
                    : s.nextRunAt
                      ? `Lần tới ${sayMoment(s.nextRunAt)}`
                      : 'Đã xong'
                }}</span
              >
            </template>
          </ListRow>
          <p v-if="!schedules.length" class="px-5 py-10 text-center text-sm text-slate-400">
            Chưa hẹn Story nào. Soạn Story rồi chọn Hẹn giờ là lịch nằm ở đây.
          </p>
        </template>

        <template v-else>
          <ListRow
            v-for="s in currentAccountStories"
            :key="s.storyId"
            :title="s.caption || (s.mediaKind === 'video' ? 'Video' : 'Ảnh')"
            :sub="`${s.viewsCount} lượt xem, ${s.reactionsCount} tim${s.pinned ? ', đã ghim' : ''}`"
            :right="shortDay(s.date)"
            :on="live?.storyId === s.storyId"
            @click="open(String(s.storyId))"
          >
            <template #lead>
              <img
                v-if="idToken"
                :src="buildStoryMediaUrl(s.accountId, s.storyId, idToken)"
                class="h-11 w-11 rounded-full bg-white/10 object-cover"
                alt=""
              />
            </template>
          </ListRow>
          <p
            v-if="!currentAccountStories.length"
            class="px-5 py-10 text-center text-sm text-slate-400"
          >
            {{
              loadingActiveStories
                ? 'Đang lấy từ Telegram…'
                : 'Nick này không có Story nào đang hiện.'
            }}
          </p>
        </template>

        <template v-if="tab === 'post' && !layout.isDesktop" #foot>
          <button type="button" class="pbtn is-main w-full" @click="openDraft(draftAt)">
            {{ drafts.length ? `Soạn ${headTitle}` : 'Soạn Story' }}
          </button>
        </template>
      </ListPane>
    </template>

    <StoryBatchView v-if="batch" :key="batch.id" :batch="batch" @back="back" />
    <StoryScheduleView
      v-else-if="schedule"
      :key="schedule.id"
      :schedule="schedule"
      :token="idToken"
      @back="back"
      @edit="loadScheduleIntoEditor(schedule)"
      @ran="showBatch"
    />
    <StoryLiveView v-else-if="live" :story="live" :token="idToken" @back="back" />
    <div
      v-else-if="tab !== 'post'"
      class="tg-chat-bg flex min-h-0 flex-1 items-center justify-center p-6"
    >
      <p class="max-w-xs text-center text-slate-400">
        {{ tab === 'live' ? 'Chọn một Story để xem ai đã xem.' : 'Chọn một lịch để xem hoặc sửa.' }}
      </p>
    </div>

    <template v-else>
      <PageHead :title="headTitle" :sub="headSub" back @back="pane = false">
        <template #lead>
          <TelegramAvatar
            v-if="previewAccount"
            :account-id="previewAccount.id"
            entity-id="me"
            :has-photo="previewAccount.hasPhoto"
            :name="previewAccount.nick"
            :fallback-color="previewAccount.color"
            size="rail"
          />
        </template>
        <button
          type="button"
          class="icon-btn"
          :title="activeSlotHasMedia ? 'Đổi ảnh, video' : 'Thêm ảnh, video'"
          :aria-label="activeSlotHasMedia ? 'Đổi ảnh, video' : 'Thêm ảnh, video'"
          @click="triggerFilePicker()"
        >
          <ImagePlus class="h-5 w-5" />
        </button>
        <button
          type="button"
          class="icon-btn"
          :class="panel === 'saved' ? 'is-on' : ''"
          title="Bộ đã lưu: nick, giờ và Story"
          aria-label="Bộ đã lưu: nick, giờ và Story"
          @click="panel = 'saved'"
        >
          <Bookmark class="h-5 w-5" />
        </button>
        <MoreMenu :items="menu" label="Việc khác với Story" />
      </PageHead>

      <p
        v-if="editingScheduleId"
        class="flex shrink-0 items-center gap-3 border-b border-black/30 bg-[#8a5d10]/40 px-4 py-2 text-[13px] text-[#ffe2a3]"
      >
        <span class="min-w-0 flex-1 truncate">Đang sửa lịch {{ batchName }}</span>
        <button
          type="button"
          class="cursor-pointer font-semibold underline"
          @click="editingScheduleId = null"
        >
          Thôi sửa
        </button>
      </p>
      <StoryFrame
        v-if="activeSlot && activeSlotHasImage"
        :slot_="activeSlot"
        @edit="imageEditorOpen = true"
      />

      <div
        class="tg-chat-bg min-h-0 flex-1 p-3 lg:p-6"
        @dragover.prevent="isDragOver = true"
        @dragleave.prevent="isDragOver = false"
        @drop.prevent="handleMediaDrop"
      >
        <button
          v-if="!activeSlotHasMedia"
          type="button"
          class="mx-auto flex aspect-[9/16] h-full max-h-[720px] max-w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed px-6 text-center text-slate-300 transition hover:border-(--chat-tick) hover:text-white"
          :class="
            isDragOver ? 'border-(--chat-tick) bg-white/10' : 'border-white/20 bg-[#17212b]/70'
          "
          @click="triggerFilePicker()"
        >
          <ImagePlus class="h-10 w-10 text-(--chat-tick)" />
          <span class="font-semibold">Bấm để chọn ảnh, video</span>
          <span class="text-[13px] text-slate-400"
            >Kéo thả hoặc dán ảnh vào đây cũng được. Tối đa 50 MB.</span
          >
        </button>
        <StoryPhone
          v-else
          :name="previewAccount?.nick || 'Nick của bạn'"
          :caption="previewCaptionText"
          :link="hasAnySelectedPremium && Boolean(activeCtaModel.trim())"
          :total="contentMode === 'pool' ? 1 : activeStoryList.length"
          :at="contentMode === 'pool' ? 0 : activeStoryIdx"
        >
          <img
            v-if="
              activeSlotHasImage &&
              activeSlot &&
              !activeSlot.file &&
              activeSlot.remoteUrl &&
              !activeSlot.width
            "
            :src="activeSlot.remoteUrl"
            class="h-full w-full object-contain"
            alt=""
          />
          <canvas
            v-else-if="activeSlotHasImage"
            ref="previewCanvasRef"
            width="720"
            height="1280"
            class="h-full w-full"
            :class="canDragPreview ? (isDraggingPreview ? 'cursor-grabbing' : 'cursor-grab') : ''"
            style="touch-action: none"
            :title="canDragPreview ? 'Kéo để căn, cuộn để phóng to, bấm đúp để về giữa' : undefined"
            @pointerdown="handlePreviewPointerDown"
            @pointermove="handlePreviewPointerMove"
            @pointerup="handlePreviewPointerUp"
            @pointercancel="handlePreviewPointerUp"
            @wheel.prevent="handlePreviewWheel"
            @dblclick="resetSlotFrameAdjustments(activeSlot)"
          />
          <video
            v-else-if="activeVideoPreviewUrl"
            :src="activeVideoPreviewUrl"
            class="h-full w-full object-contain"
            muted
            playsinline
            loop
            controls
          />
          <template v-if="previewAccount" #avatar>
            <TelegramAvatar
              :account-id="previewAccount.id"
              entity-id="me"
              :has-photo="previewAccount.hasPhoto"
              :name="previewAccount.nick"
              :fallback-color="previewAccount.color"
              size="rail"
            />
          </template>
        </StoryPhone>
      </div>

      <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
        <div v-if="activeStoryList.length > 1 && activeSlot && contentMode !== 'pool'" class="flex">
          <input
            v-model="activeSlot.label"
            type="text"
            class="field !w-56 !py-1.5"
            :placeholder="`Tên Story ${activeStoryIdx + 1}, để dễ nhớ`"
            :aria-label="`Tên Story ${activeStoryIdx + 1}`"
          />
        </div>
        <PlainBar
          v-model="activeCaptionModel"
          text-only
          html
          :maxlength="20000"
          label="Chữ trên Story"
          placeholder="Viết chữ cho Story"
        />
        <p
          v-if="plainCaptionLength > maxCaptionLimit * 0.8"
          class="!mt-1 px-2 text-xs"
          :class="tooLong ? 'text-[#ffb4a8]' : 'text-slate-400'"
        >
          {{ plainCaptionLength }}/{{ maxCaptionLimit }} chữ.
          <template v-if="tooLong">Phần dư sẽ bị cắt. </template>
          <template v-if="maxCaptionLimit === 200">Nick thường chỉ được 200 chữ.</template>
        </p>
        <div class="flex items-center gap-1.5 max-lg:flex-wrap">
          <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
            <button
              v-if="!layout.isDesktop || layout.accountRailHidden"
              type="button"
              class="chip"
              @click="panel = 'nicks'"
            >
              <UserCheck class="h-3.5 w-3.5" />
              {{ selectedAccountIds.length ? `${selectedAccountIds.length} nick` : 'Chọn nick' }}
            </button>
            <button
              type="button"
              class="chip"
              :class="sendMode === 'later' ? 'is-on' : ''"
              title="Đăng ngay hay hẹn giờ, nghỉ bao lâu giữa hai nick"
              @click="panel = 'time'"
            >
              <Clock class="h-3.5 w-3.5" /> {{ when }}
            </button>
            <ChipPop :label="PRIVACY[privacyMode]" :icon="Eye" title="Ai xem được">
              <template #default="{ close }">
                <h3 class="mb-2 font-bold text-white">Ai xem được</h3>
                <button
                  v-for="(label, id) in PRIVACY"
                  :key="id"
                  type="button"
                  class="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-white/10"
                  @click="
                    privacyMode = id;
                    close();
                  "
                >
                  {{ label }}
                  <CircleCheck v-if="privacyMode === id" class="h-4 w-4 text-(--chat-tick)" />
                </button>
              </template>
            </ChipPop>
            <ChipPop
              :label="`Hiện ${periodHours} giờ`"
              :icon="Smartphone"
              :on="pinned || noforwards"
              title="Hiện bao lâu, ghim, chặn chuyển tiếp"
            >
              <h3 class="mb-2 font-bold text-white">Hiện trong bao lâu</h3>
              <div class="flex gap-1.5">
                <button
                  v-for="h in PERIODS"
                  :key="h"
                  type="button"
                  class="chip"
                  :class="periodHours === h ? 'is-on' : ''"
                  :disabled="h !== 24 && !hasAnySelectedPremium"
                  @click="periodHours = h"
                >
                  {{ h }} giờ
                </button>
              </div>
              <p v-if="!hasAnySelectedPremium" class="mt-2 text-[13px] text-slate-400">
                Chỉ nick Premium đổi được, nick thường luôn 24 giờ.
              </p>
              <div class="mt-3 flex items-center justify-between gap-3">
                <span>Ghim lên trang cá nhân</span>
                <SwitchToggle v-model="pinned" small label="Ghim lên trang cá nhân" />
              </div>
              <div class="mt-3 flex items-center justify-between gap-3">
                <span>Chặn chụp màn hình, chuyển tiếp</span>
                <SwitchToggle v-model="noforwards" small label="Chặn chụp màn hình, chuyển tiếp" />
              </div>
            </ChipPop>
            <ChipPop
              v-if="hasAnySelectedPremium"
              label="Nút mở link"
              :icon="Link2"
              :on="Boolean(activeCtaModel.trim())"
              title="Chỉ nick Premium có nút này"
            >
              <label class="block">
                <span class="mb-1.5 block font-bold text-white">Link khi bấm vào Story</span>
                <input v-model="activeCtaModel" type="url" class="field" placeholder="https://" />
              </label>
              <p class="mt-2 text-[13px] text-slate-400">Chỉ nick Premium có nút này.</p>
            </ChipPop>
          </div>
          <button
            type="button"
            class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
            :disabled="busy"
            @click="go"
          >
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
            <CalendarClock v-else-if="sendMode === 'later'" class="h-4 w-4" />
            <Send v-else class="h-4 w-4" />
            {{ goText }}
          </button>
        </div>
      </footer>
    </template>

    <StoryTimePanel
      v-if="panel === 'time'"
      v-model:send="sendMode"
      v-model:from="scheduleStartDate"
      v-model:to="scheduleEndDate"
      v-model:at="scheduleOnceAt"
      v-model:min="delayMinSec"
      v-model:max="delayMaxSec"
      v-model:mix="shuffleAccounts"
      v-model:name="batchName"
      :config="scheduleConfig"
      :nicks="selectedAccountIds.length"
      :sub="when"
      @close="panel = ''"
    />
    <StorySavedPanel
      v-else-if="panel === 'saved'"
      :nick="focusedAccountDoc"
      :active-id="activeStoryScriptId"
      :busy="savingStoryScript || uploadingMedia"
      :nicks="selectedAccountIds.length"
      @close="panel = ''"
      @save="saveSet"
      @update="updateActiveStoryScript"
      @apply="
        (s, keep) => {
          applyStoryScript(s, keep);
          panel = '';
        }
      "
      @remove="removeStoryScript"
    />
    <NicksPanel
      v-else-if="panel === 'nicks'"
      :rows="rows"
      :picked="selectedAccountIds"
      title="Đăng bằng nick nào"
      ready="Chọn nick còn lượt"
      @close="panel = ''"
      @toggle="toggleAccountSelection"
      @ready="selectCapableAccounts"
      @none="selectedAccountIds = []"
    />

    <input
      ref="fileInputRef"
      type="file"
      accept="image/*,video/*"
      multiple
      class="hidden"
      @change="handleSingleOrReplacePick"
    />
    <input
      ref="bulkAssignInputRef"
      type="file"
      accept="image/*,video/*"
      multiple
      class="hidden"
      @change="handleBulkAssignPick"
    />

    <Teleport to="body">
      <div
        v-if="previewLightboxOpen && activeSlot && activeSlotHasImage"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Xem Story cỡ lớn"
        @click.self="previewLightboxOpen = false"
      >
        <StoryPhone
          class="!max-h-full"
          :name="previewAccount?.nick || 'Nick của bạn'"
          :caption="previewCaptionText"
        >
          <canvas ref="lightboxCanvasRef" width="1080" height="1920" class="h-full w-full" />
        </StoryPhone>
        <button
          type="button"
          class="icon-btn !absolute top-4 right-4 !text-white"
          aria-label="Đóng"
          @click="previewLightboxOpen = false"
        >
          <X class="h-6 w-6" />
        </button>
      </div>
    </Teleport>
    <ImageEditModal
      :open="imageEditorOpen"
      :image-url="activeSlot ? slotPreviewThumbUrl(activeSlot) : ''"
      :file-name="activeSlot?.name || 'story.jpg'"
      @close="imageEditorOpen = false"
      @save="handleEditedImageSave"
    />
  </PageColumns>
</template>
