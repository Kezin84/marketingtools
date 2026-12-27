import { reactive } from 'vue';
import type { MediaAttachment } from '@/types';

/** Một Story đang soạn: ảnh hoặc video, cách đặt vào khung dọc, chữ và link */
export type StoryFrameMode = 'fit_blur' | 'cover' | 'original';
export type StoryBgStyle = 'blur' | 'dark' | 'gradient';

export interface StoryDraftSlot {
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
export function createDraftSlot(idPrefix = 'slot', label = ''): StoryDraftSlot {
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

export function slotHasMedia(slot?: StoryDraftSlot | null): boolean {
  return Boolean(slot && (slot.file || slot.uploadedMedia));
}

export function slotRenderKey(slot: StoryDraftSlot): string {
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

export function renderSlotToCanvas(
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
    if (showGuides) {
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
  if (showGuides) {
    drawSnapGuides(ctx, W, H, Math.abs(slot.fitOffsetX) <= 1.5, Math.abs(slot.fitOffsetY) <= 1.5);
  }
  ctx.restore();
}

export function resetSlotFrameAdjustments(slot: StoryDraftSlot | null) {
  if (!slot) return;
  slot.fitZoom = 1;
  slot.fitOffsetX = 0;
  slot.fitOffsetY = 0;
  slot.coverZoom = 1;
  slot.coverPanX = 0;
  slot.coverPanY = 0;
}

/** Chép cách đặt khung từ Story khác */
export function copySlotFrame(dst: StoryDraftSlot, src: StoryDraftSlot): void {
  dst.frameMode = src.frameMode;
  dst.bgStyle = src.bgStyle;
  dst.fitZoom = src.fitZoom;
  dst.fitOffsetX = src.fitOffsetX;
  dst.fitOffsetY = src.fitOffsetY;
  dst.coverZoom = src.coverZoom;
  dst.coverPanX = src.coverPanX;
  dst.coverPanY = src.coverPanY;
}
