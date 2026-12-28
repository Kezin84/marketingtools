<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  ArrowUpRight,
  Check,
  Crop,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  Grid2x2,
  ImagePlus,
  Loader2,
  Move,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-vue-next';

const props = defineProps<{
  open: boolean;
  imageUrl: string;
  fileName?: string;
  /** Ảnh đăng bảng tin: thêm tỉ lệ 4:5 và 1.91:1 thay cho Story */
  feed?: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'save', file: File): void;
}>();

type EditorTab = 'transform' | 'filter' | 'text' | 'draw';
type AspectPreset = 'original' | '4:5' | '1.91:1' | '9:16' | '1:1' | '4:3' | '16:9';
type FilterPreset = 'none' | 'vivid' | 'warm' | 'cool' | 'bw' | 'vintage' | 'dramatic';
type DrawTool = 'pen' | 'arrow' | 'mosaic';
type TextBoxStyle = 'shadow' | 'dark_pill' | 'accent_pill' | 'light_pill';

interface TextOverlayItem {
  id: string;
  text: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  color: string;
  bgStyle: TextBoxStyle;
  size: 'sm' | 'md' | 'lg' | 'xl';
}

interface DrawStrokeItem {
  id: string;
  tool: DrawTool;
  color: string;
  size: number; // relative stroke size 1..5
  points: Array<{ x: number; y: number }>; // normalized 0..1
}

const COLOR_SWATCHES = [
  '#ffffff',
  '#0f172a',
  '#facc15',
  '#ef4444',
  '#38bdf8',
  '#22c55e',
  '#f97316',
  '#ec4899',
];

const FILTER_PRESETS: Array<{ id: FilterPreset; label: string }> = [
  { id: 'none', label: 'Gốc' },
  { id: 'vivid', label: 'Sắc nét' },
  { id: 'warm', label: 'Ấm áp' },
  { id: 'cool', label: 'Mát mẻ' },
  { id: 'bw', label: 'Đen trắng' },
  { id: 'vintage', label: 'Cổ điển' },
  { id: 'dramatic', label: 'Tối sang' },
];

const canvasRef = ref<HTMLCanvasElement | null>(null);
const replaceInputRef = ref<HTMLInputElement | null>(null);

const activeTab = ref<EditorTab>('transform');
const loading = ref(false);
const saving = ref(false);
const loadError = ref('');

// Transform & Crop
const rotation = ref(0);
const flipH = ref(false);
const flipV = ref(false);
const aspectRatio = ref<AspectPreset>('original');
const cropZoom = ref(1);
const cropPanX = ref(0); // -100..100
const cropPanY = ref(0); // -100..100

// Filters & Adjustments
const filterPreset = ref<FilterPreset>('none');
const brightness = ref(100);
const contrast = ref(100);
const saturation = ref(100);

// Text overlays
const textItems = ref<TextOverlayItem[]>([]);
const selectedTextId = ref<string | null>(null);
const draftText = ref('ƯU ĐÃI HÔM NAY');
const draftTextColor = ref('#ffffff');
const draftTextBg = ref<TextBoxStyle>('dark_pill');
const draftTextSize = ref<'sm' | 'md' | 'lg' | 'xl'>('lg');

// Draw / Arrow / Mosaic
const drawTool = ref<DrawTool>('pen');
const drawColor = ref('#ef4444');
const drawSize = ref(2.5);
const strokes = ref<DrawStrokeItem[]>([]);
let activeStroke: DrawStrokeItem | null = null;

// Pointer drag state on canvas
const isDraggingCanvas = ref(false);
let dragMode: 'none' | 'crop' | 'text' | 'draw' = 'none';
let dragStartClientX = 0;
let dragStartClientY = 0;
let dragStartPanX = 0;
let dragStartPanY = 0;
let dragTextStartX = 0;
let dragTextStartY = 0;
const textHitBoxes = new Map<string, { x: number; y: number; w: number; h: number }>();

let sourceImage: HTMLImageElement | null = null;
let activeObjectUrl: string | null = null;

const selectedTextItem = computed(
  () => textItems.value.find((t) => t.id === selectedTextId.value) || null
);

const canPanCrop = computed(() => aspectRatio.value !== 'original' || cropZoom.value > 1.001);

const canvasCursorClass = computed(() => {
  if (activeTab.value === 'draw') return 'cursor-crosshair';
  if (activeTab.value === 'text') return isDraggingCanvas.value ? 'cursor-grabbing' : 'cursor-move';
  if (activeTab.value === 'transform' && canPanCrop.value) {
    return isDraggingCanvas.value ? 'cursor-grabbing' : 'cursor-grab';
  }
  return 'cursor-default';
});

function revokeActiveUrl() {
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
}

function resetTransforms() {
  rotation.value = 0;
  flipH.value = false;
  flipV.value = false;
  aspectRatio.value = 'original';
  cropZoom.value = 1;
  cropPanX.value = 0;
  cropPanY.value = 0;
  filterPreset.value = 'none';
  brightness.value = 100;
  contrast.value = 100;
  saturation.value = 100;
  textItems.value = [];
  selectedTextId.value = null;
  strokes.value = [];
  activeStroke = null;
}

async function loadFromUrl(url: string) {
  if (!url) return;
  loading.value = true;
  loadError.value = '';
  revokeActiveUrl();

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Không tải được ảnh (HTTP ${res.status})`);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    activeObjectUrl = objUrl;
    await loadImageElement(objUrl);
  } catch (err) {
    loadError.value = (err as Error).message || 'Không thể mở ảnh để chỉnh sửa.';
  } finally {
    loading.value = false;
  }
}

function loadImageElement(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      sourceImage = img;
      void nextTick(() => renderCanvas());
      resolve();
    };
    img.onerror = () => reject(new Error('Định dạng ảnh không hợp lệ.'));
    img.src = src;
  });
}

function getRatioNumber(): number | null {
  switch (aspectRatio.value) {
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '4:5':
      return 4 / 5;
    case '1.91:1':
      return 1.91;
    default:
      return null;
  }
}

function buildFilterString(): string {
  let b = brightness.value;
  let c = contrast.value;
  let s = saturation.value;
  let sepia = 0;
  let grayscale = 0;

  if (filterPreset.value === 'vivid') {
    s = Math.round(s * 1.32);
    c = Math.round(c * 1.08);
  } else if (filterPreset.value === 'warm') {
    sepia = 22;
    s = Math.round(s * 1.2);
    b = Math.round(b * 1.03);
  } else if (filterPreset.value === 'cool') {
    s = Math.round(s * 0.92);
    c = Math.round(c * 1.06);
    b = Math.round(b * 1.03);
  } else if (filterPreset.value === 'bw') {
    grayscale = 100;
    c = Math.round(c * 1.12);
  } else if (filterPreset.value === 'vintage') {
    sepia = 45;
    c = Math.round(c * 0.93);
    b = Math.round(b * 0.98);
  } else if (filterPreset.value === 'dramatic') {
    c = Math.round(c * 1.26);
    s = Math.round(s * 0.82);
    b = Math.round(b * 0.92);
  }

  const parts = [`brightness(${b}%)`, `contrast(${c}%)`, `saturate(${s}%)`];
  if (sepia > 0) parts.push(`sepia(${sepia}%)`);
  if (grayscale > 0) parts.push(`grayscale(${grayscale}%)`);
  return parts.join(' ');
}

function getFontScale(size: TextOverlayItem['size']): number {
  if (size === 'sm') return 0.04;
  if (size === 'md') return 0.056;
  if (size === 'xl') return 0.095;
  return 0.074;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function applyMosaicStroke(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  stroke: DrawStrokeItem
) {
  if (stroke.points.length === 0) return;
  const W = canvas.width;
  const H = canvas.height;
  const minSide = Math.min(W, H);
  const brushRadius = Math.max(10, Math.round(minSide * 0.015 * stroke.size));
  const blockSize = Math.max(8, Math.round(minSide * 0.016));

  // Build pixelated copy once for this stroke's bounding box
  let minX = W;
  let minY = H;
  let maxX = 0;
  let maxY = 0;
  for (const pt of stroke.points) {
    const px = pt.x * W;
    const py = pt.y * H;
    if (px - brushRadius < minX) minX = px - brushRadius;
    if (py - brushRadius < minY) minY = py - brushRadius;
    if (px + brushRadius > maxX) maxX = px + brushRadius;
    if (py + brushRadius > maxY) maxY = py + brushRadius;
  }
  const rx = Math.max(0, Math.floor(minX));
  const ry = Math.max(0, Math.floor(minY));
  const rw = Math.min(W - rx, Math.ceil(maxX - rx));
  const rh = Math.min(H - ry, Math.ceil(maxY - ry));
  if (rw <= 2 || rh <= 2) return;

  const smallW = Math.max(1, Math.round(rw / blockSize));
  const smallH = Math.max(1, Math.round(rh / blockSize));
  const tiny = document.createElement('canvas');
  tiny.width = smallW;
  tiny.height = smallH;
  const tctx = tiny.getContext('2d');
  if (!tctx) return;
  tctx.drawImage(canvas, rx, ry, rw, rh, 0, 0, smallW, smallH);

  // Paint pixelated blocks clipped along the brush stroke
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < stroke.points.length; i++) {
    const p = stroke.points[i];
    ctx.moveTo(p.x * W + brushRadius, p.y * H);
    ctx.arc(p.x * W, p.y * H, brushRadius, 0, Math.PI * 2);
  }
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tiny, 0, 0, smallW, smallH, rx, ry, rw, rh);
  ctx.restore();
}

function drawOutputToCanvas(
  targetCanvas: HTMLCanvasElement,
  maxEdge = 1600,
  isInteractivePreview = false
) {
  if (!sourceImage) return;

  const isRotated90 = rotation.value % 180 !== 0;
  const rawW = isRotated90 ? sourceImage.naturalHeight : sourceImage.naturalWidth;
  const rawH = isRotated90 ? sourceImage.naturalWidth : sourceImage.naturalHeight;

  // Step 1: Draw rotated/flipped/filtered image onto temp canvas
  const temp = document.createElement('canvas');
  temp.width = rawW;
  temp.height = rawH;
  const tctx = temp.getContext('2d');
  if (!tctx) return;

  tctx.filter = buildFilterString();
  tctx.translate(rawW / 2, rawH / 2);
  tctx.rotate((rotation.value * Math.PI) / 180);
  tctx.scale(flipH.value ? -1 : 1, flipV.value ? -1 : 1);
  tctx.drawImage(sourceImage, -sourceImage.naturalWidth / 2, -sourceImage.naturalHeight / 2);

  // Step 2: Crop to chosen aspect ratio + zoom + pan
  let baseCropW = rawW;
  let baseCropH = rawH;
  const targetRatio = getRatioNumber();
  if (targetRatio) {
    const currentRatio = rawW / rawH;
    if (currentRatio > targetRatio) {
      baseCropW = Math.round(rawH * targetRatio);
      baseCropH = rawH;
    } else {
      baseCropW = rawW;
      baseCropH = Math.round(rawW / targetRatio);
    }
  }

  const cropW = Math.max(16, Math.round(baseCropW / cropZoom.value));
  const cropH = Math.max(16, Math.round(baseCropH / cropZoom.value));
  const maxOffsetX = Math.max(0, (rawW - cropW) / 2);
  const maxOffsetY = Math.max(0, (rawH - cropH) / 2);
  const cropX = Math.max(
    0,
    Math.min(rawW - cropW, Math.round((rawW - cropW) / 2 + (cropPanX.value / 100) * maxOffsetX))
  );
  const cropY = Math.max(
    0,
    Math.min(rawH - cropH, Math.round((rawH - cropH) / 2 + (cropPanY.value / 100) * maxOffsetY))
  );

  // Step 3: Scale smoothly to target output dimensions
  const scale = Math.min(1, maxEdge / Math.max(cropW, cropH));
  const outW = Math.max(1, Math.round(cropW * scale));
  const outH = Math.max(1, Math.round(cropH * scale));

  targetCanvas.width = outW;
  targetCanvas.height = outH;
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(temp, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

  // Subtle cool tint for "Mát mẻ" preset
  if (filterPreset.value === 'cool') {
    ctx.save();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.fillRect(0, 0, outW, outH);
    ctx.restore();
  }

  const minSide = Math.min(outW, outH);
  const allStrokes = activeStroke ? [...strokes.value, activeStroke] : strokes.value;

  // Step 4: Mosaic / Censor strokes first
  for (const st of allStrokes) {
    if (st.tool === 'mosaic') {
      applyMosaicStroke(ctx, targetCanvas, st);
    }
  }

  // Step 5: Pen & Arrow strokes
  for (const st of allStrokes) {
    if (st.tool === 'mosaic' || st.points.length < 1) continue;
    const lineWidth = Math.max(2, minSide * 0.0055 * st.size);
    ctx.save();
    ctx.strokeStyle = st.color;
    ctx.fillStyle = st.color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = lineWidth * 0.6;

    if (st.tool === 'pen') {
      ctx.beginPath();
      st.points.forEach((pt, idx) => {
        const px = pt.x * outW;
        const py = pt.y * outH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      if (st.points.length === 1) {
        const p = st.points[0];
        ctx.arc(p.x * outW, p.y * outH, lineWidth * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.stroke();
      }
    } else if (st.tool === 'arrow' && st.points.length >= 2) {
      const p0 = st.points[0];
      const p1 = st.points[st.points.length - 1];
      const x1 = p0.x * outW;
      const y1 = p0.y * outH;
      const x2 = p1.x * outW;
      const y2 = p1.y * outH;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(14, lineWidth * 3.8);

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2 - Math.cos(angle) * headLen * 0.6, y2 - Math.sin(angle) * headLen * 0.6);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Step 6: Text Overlays
  if (isInteractivePreview) {
    textHitBoxes.clear();
  }
  for (const item of textItems.value) {
    const lines = item.text.split(/\r?\n/).filter((l) => l.length > 0);
    if (lines.length === 0) continue;

    const fontPx = Math.max(14, Math.round(minSide * getFontScale(item.size)));
    const lineHeight = Math.round(fontPx * 1.24);
    ctx.save();
    ctx.font = `800 ${fontPx}px Inter, system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let maxLineW = 0;
    for (const l of lines) {
      const w = ctx.measureText(l).width;
      if (w > maxLineW) maxLineW = w;
    }

    const padX = Math.round(fontPx * 0.52);
    const padY = Math.round(fontPx * 0.32);
    const boxW = maxLineW + padX * 2;
    const boxH = lines.length * lineHeight + padY * 2;
    const cx = item.x * outW;
    const cy = item.y * outH;
    const bx = cx - boxW / 2;
    const by = cy - boxH / 2;

    if (item.bgStyle !== 'shadow') {
      drawRoundedRect(ctx, bx, by, boxW, boxH, Math.round(fontPx * 0.35));
      if (item.bgStyle === 'dark_pill') {
        ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
      } else if (item.bgStyle === 'light_pill') {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      } else {
        ctx.fillStyle = item.color === '#0f172a' ? '#facc15' : '#ef4444';
      }
      ctx.fill();
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = Math.round(fontPx * 0.32);
      ctx.shadowOffsetY = Math.round(fontPx * 0.08);
    }

    ctx.fillStyle =
      item.bgStyle === 'light_pill' && item.color === '#ffffff' ? '#0f172a' : item.color;
    lines.forEach((line, idx) => {
      const ly = by + padY + lineHeight * (idx + 0.5);
      ctx.fillText(line, cx, ly);
    });

    if (isInteractivePreview) {
      textHitBoxes.set(item.id, {
        x: bx / outW,
        y: by / outH,
        w: boxW / outW,
        h: boxH / outH,
      });
      if (activeTab.value === 'text' && selectedTextId.value === item.id) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(2, Math.round(minSide * 0.004));
        ctx.setLineDash([8, 5]);
        drawRoundedRect(ctx, bx - 4, by - 4, boxW + 8, boxH + 8, Math.round(fontPx * 0.4));
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function renderCanvas() {
  const canvas = canvasRef.value;
  if (!canvas || !sourceImage) return;
  drawOutputToCanvas(canvas, 1100, true);
}

function getNormalizedCanvasPoint(ev: PointerEvent): { x: number; y: number } | null {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
  return { x, y };
}

function handleCanvasPointerDown(ev: PointerEvent) {
  const canvas = canvasRef.value;
  if (!canvas || !sourceImage) return;
  const pt = getNormalizedCanvasPoint(ev);
  if (!pt) return;

  if (activeTab.value === 'draw') {
    canvas.setPointerCapture(ev.pointerId);
    isDraggingCanvas.value = true;
    dragMode = 'draw';
    activeStroke = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: drawTool.value,
      color: drawColor.value,
      size: drawSize.value,
      points: [pt],
    };
    renderCanvas();
    return;
  }

  if (activeTab.value === 'text') {
    // Hit test from topmost text overlay down
    for (let i = textItems.value.length - 1; i >= 0; i--) {
      const item = textItems.value[i];
      const box = textHitBoxes.get(item.id);
      if (
        box &&
        pt.x >= box.x - 0.03 &&
        pt.x <= box.x + box.w + 0.03 &&
        pt.y >= box.y - 0.03 &&
        pt.y <= box.y + box.h + 0.03
      ) {
        selectedTextId.value = item.id;
        canvas.setPointerCapture(ev.pointerId);
        isDraggingCanvas.value = true;
        dragMode = 'text';
        dragStartClientX = ev.clientX;
        dragStartClientY = ev.clientY;
        dragTextStartX = item.x;
        dragTextStartY = item.y;
        renderCanvas();
        return;
      }
    }
    return;
  }

  if (activeTab.value === 'transform' && canPanCrop.value) {
    canvas.setPointerCapture(ev.pointerId);
    isDraggingCanvas.value = true;
    dragMode = 'crop';
    dragStartClientX = ev.clientX;
    dragStartClientY = ev.clientY;
    dragStartPanX = cropPanX.value;
    dragStartPanY = cropPanY.value;
  }
}

function handleCanvasPointerMove(ev: PointerEvent) {
  if (!isDraggingCanvas.value || !canvasRef.value) return;
  const rect = canvasRef.value.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  if (dragMode === 'draw' && activeStroke) {
    const pt = getNormalizedCanvasPoint(ev);
    if (!pt) return;
    if (activeStroke.tool === 'arrow') {
      activeStroke.points = [activeStroke.points[0], pt];
    } else {
      const last = activeStroke.points[activeStroke.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.004) {
        activeStroke.points.push(pt);
      }
    }
    renderCanvas();
    return;
  }

  if (dragMode === 'text' && selectedTextItem.value) {
    const dx = (ev.clientX - dragStartClientX) / rect.width;
    const dy = (ev.clientY - dragStartClientY) / rect.height;
    selectedTextItem.value.x = Math.max(0.05, Math.min(0.95, dragTextStartX + dx));
    selectedTextItem.value.y = Math.max(0.05, Math.min(0.95, dragTextStartY + dy));
    renderCanvas();
    return;
  }

  if (dragMode === 'crop') {
    const dxPct = ((ev.clientX - dragStartClientX) / rect.width) * 200;
    const dyPct = ((ev.clientY - dragStartClientY) / rect.height) * 200;
    cropPanX.value = Math.max(-100, Math.min(100, Math.round(dragStartPanX - dxPct)));
    cropPanY.value = Math.max(-100, Math.min(100, Math.round(dragStartPanY - dyPct)));
  }
}

function handleCanvasPointerUp(ev: PointerEvent) {
  if (!isDraggingCanvas.value) return;
  if (canvasRef.value?.hasPointerCapture(ev.pointerId)) {
    canvasRef.value.releasePointerCapture(ev.pointerId);
  }
  if (dragMode === 'draw' && activeStroke) {
    if (activeStroke.tool !== 'arrow' || activeStroke.points.length >= 2) {
      strokes.value = [...strokes.value, activeStroke];
    }
    activeStroke = null;
    renderCanvas();
  }
  isDraggingCanvas.value = false;
  dragMode = 'none';
}

function addTextOverlay() {
  const clean = draftText.value.trim();
  if (!clean) return;
  const item: TextOverlayItem = {
    id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    text: clean,
    x: 0.5,
    y: Math.min(0.82, 0.25 + textItems.value.length * 0.14),
    color: draftTextColor.value,
    bgStyle: draftTextBg.value,
    size: draftTextSize.value,
  };
  textItems.value = [...textItems.value, item];
  selectedTextId.value = item.id;
  renderCanvas();
}

function deleteSelectedText() {
  if (!selectedTextId.value) return;
  textItems.value = textItems.value.filter((t) => t.id !== selectedTextId.value);
  selectedTextId.value = textItems.value[textItems.value.length - 1]?.id || null;
  renderCanvas();
}

function undoLastStroke() {
  if (strokes.value.length === 0) return;
  strokes.value = strokes.value.slice(0, -1);
  renderCanvas();
}

watch(
  () => [props.open, props.imageUrl] as const,
  ([isOpen, url]) => {
    if (isOpen && url) {
      activeTab.value = 'transform';
      resetTransforms();
      void loadFromUrl(url);
    } else if (!isOpen) {
      revokeActiveUrl();
      sourceImage = null;
    }
  },
  { immediate: true }
);

watch(
  [
    rotation,
    flipH,
    flipV,
    aspectRatio,
    cropZoom,
    cropPanX,
    cropPanY,
    filterPreset,
    brightness,
    contrast,
    saturation,
    activeTab,
    selectedTextId,
  ],
  () => {
    renderCanvas();
  }
);

watch(
  textItems,
  () => {
    renderCanvas();
  },
  { deep: true }
);

async function handlePickReplacement(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  loading.value = true;
  loadError.value = '';
  revokeActiveUrl();
  resetTransforms();
  try {
    const objUrl = URL.createObjectURL(file);
    activeObjectUrl = objUrl;
    await loadImageElement(objUrl);
  } catch (err) {
    loadError.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function handleApply() {
  if (!sourceImage) return;
  saving.value = true;
  try {
    const outCanvas = document.createElement('canvas');
    drawOutputToCanvas(outCanvas, 2048, false);
    const blob = await new Promise<Blob | null>((resolve) =>
      outCanvas.toBlob(resolve, 'image/jpeg', 0.92)
    );
    if (!blob) throw new Error('Không thể xuất ảnh đã chỉnh sửa.');
    const baseName = (props.fileName || 'edited-photo').replace(/\.[^.]+$/, '');
    const file = new File([blob], `${baseName}-edited.jpg`, { type: 'image/jpeg' });
    emit('save', file);
  } finally {
    saving.value = false;
  }
}

onBeforeUnmount(() => {
  revokeActiveUrl();
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-2.5 backdrop-blur-md sm:p-5"
      @click.self="emit('close')"
    >
      <div class="flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#1d2935] shadow-2xl">
        <!-- Header -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
          <div class="flex items-center gap-2">
            <SlidersHorizontal class="h-4 w-4 text-(--chat-tick)" />
            <h3 class="text-sm font-bold text-white">Bộ Toolkit Chỉnh sửa ảnh</h3>
          </div>
          <div class="flex items-center gap-2">
            <input
              ref="replaceInputRef"
              type="file"
              accept="image/*"
              class="hidden"
              @change="handlePickReplacement"
            />
            <button
              type="button"
              class="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/8 px-3 py-1.5 text-xs font-semibold text-(--chat-tick) transition hover:bg-white/13"
              @click="replaceInputRef?.click()"
            >
              <ImagePlus class="h-3.5 w-3.5" />
              <span>Đổi ảnh</span>
            </button>
            <button
              type="button"
              class="rounded-xl p-1.5 text-[#93a3b4] transition hover:bg-white/8 hover:text-white"
              @click="emit('close')"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Interactive Canvas Preview Stage -->
        <div class="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden bg-[#0e1621] p-3 sm:p-4">
          <div v-if="loading" class="flex items-center gap-2 text-xs text-[#93a3b4]">
            <Loader2 class="h-5 w-5 animate-spin text-(--chat-tick)" />
            <span>Đang tải ảnh gốc...</span>
          </div>
          <p v-else-if="loadError" class="text-center text-xs text-rose-400">
            {{ loadError }}
          </p>
          <canvas
            v-show="!loading && !loadError"
            ref="canvasRef"
            class="max-h-[46dvh] max-w-full rounded-xl object-contain shadow-2xl ring-1 ring-[#1d2935] select-none"
            :class="canvasCursorClass"
            style="touch-action: none"
            @pointerdown="handleCanvasPointerDown"
            @pointermove="handleCanvasPointerMove"
            @pointerup="handleCanvasPointerUp"
            @pointercancel="handleCanvasPointerUp"
          />

          <!-- Contextual Interaction Hint -->
          <div
            v-if="!loading && !loadError"
            class="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-[#1d2935] px-3 py-1 text-[10.5px] font-medium text-slate-300 ring-1 ring-slate-700/80 backdrop-blur-xs"
          >
            <span v-if="activeTab === 'draw'">
              {{
                drawTool === 'mosaic'
                  ? 'Bôi trực tiếp lên ảnh để che mờ thông tin nhạy cảm'
                  : drawTool === 'arrow'
                    ? 'Kéo trực tiếp trên ảnh để vẽ mũi tên chỉ điểm'
                    : 'Vẽ trực tiếp bằng chuột hoặc cảm ứng lên ảnh'
              }}
            </span>
            <span v-else-if="activeTab === 'text'">
              {{
                textItems.length > 0
                  ? 'Kéo tay trực tiếp vào dòng chữ trên ảnh để đổi vị trí'
                  : 'Nhập nội dung bên dưới và bấm "+ Chèn chữ" để đặt lên ảnh'
              }}
            </span>
            <span v-else-if="activeTab === 'transform' && canPanCrop">
              Kéo tay trực tiếp trên ảnh để dịch chuyển vùng cắt
            </span>
            <span v-else>
              Chọn tab công cụ bên dưới để Cắt, Chỉnh màu, Chèn chữ hoặc Vẽ / Che mờ
            </span>
          </div>
        </div>

        <!-- 4-Tab Toolkit Switcher -->
        <div class="grid shrink-0 grid-cols-4 border-t border-white/10 bg-[#0e1621] text-[11px] font-semibold">
          <button
            v-for="tab in [
              { id: 'transform', label: 'Cắt & Xoay', icon: Crop },
              { id: 'filter', label: 'Màu & Lọc', icon: Palette },
              { id: 'text', label: `Chèn chữ${textItems.length ? ` (${textItems.length})` : ''}`, icon: Type },
              { id: 'draw', label: `Vẽ / Che mờ${strokes.length ? ` (${strokes.length})` : ''}`, icon: Pencil },
            ]"
            :key="tab.id"
            type="button"
            class="flex items-center justify-center gap-1.5 border-b-2 py-2.5 transition"
            :class="
              activeTab === tab.id
                ? 'border-(--chat-main) bg-[#1d2935] text-(--chat-tick)'
                : 'border-transparent text-[#93a3b4] hover:text-slate-200'
            "
            @click="activeTab = tab.id as EditorTab"
          >
            <component :is="tab.icon" class="h-3.5 w-3.5 shrink-0" />
            <span class="truncate">{{ tab.label }}</span>
          </button>
        </div>

        <!-- Active Toolkit Panel -->
        <div class="shrink-0 space-y-3 border-t border-white/10 bg-[#1d2935] p-3.5 text-xs sm:p-4">
          <!-- TAB 1: TRANSFORM & CROP -->
          <template v-if="activeTab === 'transform'">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0e1621] px-2.5 py-1.5 text-slate-200 transition hover:border-(--chat-main)/50 hover:text-(--chat-tick)"
                  title="Xoay trái 90°"
                  @click="rotation = (rotation + 270) % 360"
                >
                  <RotateCcw class="h-3.5 w-3.5" />
                  <span class="hidden sm:inline">Xoay trái</span>
                </button>
                <button
                  type="button"
                  class="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0e1621] px-2.5 py-1.5 text-slate-200 transition hover:border-(--chat-main)/50 hover:text-(--chat-tick)"
                  title="Xoay phải 90°"
                  @click="rotation = (rotation + 90) % 360"
                >
                  <RotateCw class="h-3.5 w-3.5" />
                  <span class="hidden sm:inline">Xoay phải</span>
                </button>
                <button
                  type="button"
                  class="rounded-xl border px-2.5 py-1.5 transition"
                  :class="
                    flipH
                      ? 'border-(--chat-main)/50 bg-(--chat-main)/20 text-(--chat-tick)'
                      : 'border-white/10 bg-[#0e1621] text-slate-200 hover:text-(--chat-tick)'
                  "
                  title="Lật ngang"
                  @click="flipH = !flipH"
                >
                  <FlipHorizontal2 class="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  class="rounded-xl border px-2.5 py-1.5 transition"
                  :class="
                    flipV
                      ? 'border-(--chat-main)/50 bg-(--chat-main)/20 text-(--chat-tick)'
                      : 'border-white/10 bg-[#0e1621] text-slate-200 hover:text-(--chat-tick)'
                  "
                  title="Lật dọc"
                  @click="flipV = !flipV"
                >
                  <FlipVertical2 class="h-3.5 w-3.5" />
                </button>
              </div>

              <div class="flex flex-wrap items-center gap-1">
                <Crop class="mr-0.5 h-3.5 w-3.5 text-[#93a3b4]" />
                <button
                  v-for="r in [
                    { id: 'original', label: 'Gốc' },
                    ...(feed
                      ? [{ id: '4:5', label: '4:5 dọc' }]
                      : [{ id: '9:16', label: '9:16 Story' }]),
                    { id: '1:1', label: '1:1' },
                    { id: '4:3', label: '4:3' },
                    { id: '16:9', label: '16:9' },
                    ...(feed ? [{ id: '1.91:1', label: '1.91:1 ngang' }] : []),
                  ]"
                  :key="r.id"
                  type="button"
                  class="rounded-lg px-2 py-1 text-[11px] font-semibold transition"
                  :class="
                    aspectRatio === r.id
                      ? 'bg-(--chat-main) text-white'
                      : 'bg-white/8 text-[#93a3b4] hover:text-white'
                  "
                  @click="aspectRatio = r.id as AspectPreset; cropPanX = 0; cropPanY = 0"
                >
                  {{ r.label }}
                </button>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <label class="flex min-w-[200px] flex-1 items-center gap-2.5 text-[11px] text-slate-300">
                <span class="w-16 shrink-0 text-[#93a3b4]">Phóng to</span>
                <input
                  v-model.number="cropZoom"
                  type="range"
                  min="1"
                  max="2.5"
                  step="0.02"
                  class="flex-1 accent-(--chat-main)"
                />
                <span class="w-10 text-right font-mono text-slate-300">{{ cropZoom.toFixed(1) }}x</span>
              </label>
              <button
                v-if="canPanCrop"
                type="button"
                class="flex items-center gap-1 rounded-lg bg-white/8 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
                @click="cropZoom = 1; cropPanX = 0; cropPanY = 0"
              >
                <Move class="h-3 w-3 text-(--chat-tick)" />
                <span>Căn giữa lại</span>
              </button>
            </div>
          </template>

          <!-- TAB 2: FILTERS & COLOR ADJUSTMENTS -->
          <template v-else-if="activeTab === 'filter'">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="p in FILTER_PRESETS"
                :key="p.id"
                type="button"
                class="rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition"
                :class="
                  filterPreset === p.id
                    ? 'bg-(--chat-main) text-white shadow'
                    : 'bg-white/8 text-slate-300 hover:bg-white/13 hover:text-white'
                "
                @click="filterPreset = p.id"
              >
                {{ p.label }}
              </button>
            </div>

            <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label class="flex items-center gap-2 text-[11px] text-slate-300">
                <span class="w-16 shrink-0 text-[#93a3b4]">Độ sáng</span>
                <input v-model.number="brightness" type="range" min="60" max="145" class="flex-1 accent-(--chat-main)" />
                <span class="w-9 text-right font-mono text-[#93a3b4]">{{ brightness }}%</span>
              </label>
              <label class="flex items-center gap-2 text-[11px] text-slate-300">
                <span class="w-16 shrink-0 text-[#93a3b4]">Tương phản</span>
                <input v-model.number="contrast" type="range" min="65" max="150" class="flex-1 accent-(--chat-main)" />
                <span class="w-9 text-right font-mono text-[#93a3b4]">{{ contrast }}%</span>
              </label>
              <label class="flex items-center gap-2 text-[11px] text-slate-300">
                <span class="w-16 shrink-0 text-[#93a3b4]">Bão hoà</span>
                <input v-model.number="saturation" type="range" min="0" max="180" class="flex-1 accent-(--chat-main)" />
                <span class="w-9 text-right font-mono text-[#93a3b4]">{{ saturation }}%</span>
              </label>
            </div>
          </template>

          <!-- TAB 3: TEXT & BADGE OVERLAYS -->
          <template v-else-if="activeTab === 'text'">
            <div class="flex flex-wrap items-center gap-2">
              <input
                v-if="selectedTextItem"
                v-model="selectedTextItem.text"
                type="text"
                placeholder="Sửa nội dung chữ đang chọn..."
                class="min-w-[180px] flex-1 rounded-xl border border-(--chat-main)/50 bg-[#0e1621] px-3 py-1.5 text-xs font-semibold text-white outline-none"
              />
              <input
                v-else
                v-model="draftText"
                type="text"
                placeholder="Nhập chữ / giá / nhãn chèn lên ảnh..."
                class="min-w-[180px] flex-1 rounded-xl border border-white/10 bg-[#0e1621] px-3 py-1.5 text-xs text-white outline-none focus:border-(--chat-main)"
                @keydown.enter.prevent="addTextOverlay"
              />

              <button
                type="button"
                class="flex items-center gap-1 rounded-xl bg-(--chat-main) px-3 py-1.5 text-xs font-bold text-white hover:brightness-110"
                @click="addTextOverlay"
              >
                <Plus class="h-3.5 w-3.5" />
                <span>Chèn chữ</span>
              </button>

              <button
                v-if="selectedTextItem"
                type="button"
                class="flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/25"
                @click="deleteSelectedText"
              >
                <Trash2 class="h-3.5 w-3.5" />
                <span>Xoá chữ</span>
              </button>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2.5">
              <!-- Text Color Swatches -->
              <div class="flex items-center gap-1.5">
                <span class="text-[11px] text-[#93a3b4]">Màu:</span>
                <button
                  v-for="c in COLOR_SWATCHES"
                  :key="c"
                  type="button"
                  class="h-5 w-5 rounded-full border transition"
                  :style="{ backgroundColor: c }"
                  :class="
                    (selectedTextItem ? selectedTextItem.color : draftTextColor) === c
                      ? 'scale-110 border-(--chat-main) ring-2 ring-(--chat-main)/50'
                      : 'border-white/10'
                  "
                  @click="
                    if (selectedTextItem) selectedTextItem.color = c;
                    else draftTextColor = c;
                  "
                />
              </div>

              <!-- Box Style -->
              <div class="flex items-center gap-1 text-[10.5px] font-semibold">
                <button
                  v-for="st in [
                    { id: 'dark_pill', label: 'Nền tối' },
                    { id: 'accent_pill', label: 'Nền nổi' },
                    { id: 'light_pill', label: 'Nền trắng' },
                    { id: 'shadow', label: 'Không nền' },
                  ]"
                  :key="st.id"
                  type="button"
                  class="rounded-lg px-2 py-1 transition"
                  :class="
                    (selectedTextItem ? selectedTextItem.bgStyle : draftTextBg) === st.id
                      ? 'bg-(--chat-main) text-white'
                      : 'bg-white/8 text-[#93a3b4] hover:text-white'
                  "
                  @click="
                    if (selectedTextItem) selectedTextItem.bgStyle = st.id as TextBoxStyle;
                    else draftTextBg = st.id as TextBoxStyle;
                  "
                >
                  {{ st.label }}
                </button>
              </div>

              <!-- Size -->
              <div class="flex items-center gap-1 text-[10.5px] font-semibold">
                <button
                  v-for="sz in [
                    { id: 'sm', label: 'S' },
                    { id: 'md', label: 'M' },
                    { id: 'lg', label: 'L' },
                    { id: 'xl', label: 'XL' },
                  ]"
                  :key="sz.id"
                  type="button"
                  class="rounded-lg px-2 py-1 transition"
                  :class="
                    (selectedTextItem ? selectedTextItem.size : draftTextSize) === sz.id
                      ? 'bg-fuchsia-500 text-white'
                      : 'bg-white/8 text-[#93a3b4] hover:text-white'
                  "
                  @click="
                    if (selectedTextItem) selectedTextItem.size = sz.id as TextOverlayItem['size'];
                    else draftTextSize = sz.id as TextOverlayItem['size'];
                  "
                >
                  {{ sz.label }}
                </button>
              </div>
            </div>
          </template>

          <!-- TAB 4: FREEHAND DRAW, ARROW & MOSAIC CENSOR -->
          <template v-else-if="activeTab === 'draw'">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition"
                  :class="drawTool === 'pen' ? 'bg-(--chat-main) text-white' : 'bg-white/8 text-slate-300 hover:text-white'"
                  @click="drawTool = 'pen'"
                >
                  <Pencil class="h-3.5 w-3.5" />
                  <span>Bút vẽ</span>
                </button>
                <button
                  type="button"
                  class="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition"
                  :class="drawTool === 'arrow' ? 'bg-(--chat-main) text-white' : 'bg-white/8 text-slate-300 hover:text-white'"
                  @click="drawTool = 'arrow'"
                >
                  <ArrowUpRight class="h-3.5 w-3.5" />
                  <span>Mũi tên</span>
                </button>
                <button
                  type="button"
                  class="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition"
                  :class="drawTool === 'mosaic' ? 'bg-amber-500 text-slate-950' : 'bg-white/8 text-slate-300 hover:text-white'"
                  title="Che mờ số điện thoại, tên khách, thông tin nhạy cảm"
                  @click="drawTool = 'mosaic'"
                >
                  <Grid2x2 class="h-3.5 w-3.5" />
                  <span>Che mờ (Mosaic)</span>
                </button>
              </div>

              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  :disabled="strokes.length === 0"
                  class="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0e1621] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/8 disabled:opacity-40"
                  @click="undoLastStroke"
                >
                  <Undo2 class="h-3.5 w-3.5" />
                  <span>Hoàn tác</span>
                </button>
                <button
                  type="button"
                  :disabled="strokes.length === 0"
                  class="flex items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
                  @click="strokes = []; renderCanvas()"
                >
                  <Eraser class="h-3.5 w-3.5" />
                  <span>Xoá nét</span>
                </button>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <div v-if="drawTool !== 'mosaic'" class="flex items-center gap-1.5">
                <span class="text-[11px] text-[#93a3b4]">Màu nét:</span>
                <button
                  v-for="c in COLOR_SWATCHES"
                  :key="c"
                  type="button"
                  class="h-5 w-5 rounded-full border transition"
                  :style="{ backgroundColor: c }"
                  :class="
                    drawColor === c
                      ? 'scale-110 border-(--chat-main) ring-2 ring-(--chat-main)/50'
                      : 'border-white/10'
                  "
                  @click="drawColor = c"
                />
              </div>
              <label class="flex min-w-[180px] flex-1 items-center gap-2 text-[11px] text-slate-300">
                <span class="shrink-0 text-[#93a3b4]">Cỡ nét:</span>
                <input v-model.number="drawSize" type="range" min="1" max="5" step="0.5" class="flex-1 accent-(--chat-main)" />
                <span class="w-7 text-right font-mono text-slate-300">{{ drawSize }}</span>
              </label>
            </div>
          </template>
        </div>

        <!-- Footer -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-t border-white/10 bg-[#0e1621] px-4 py-3">
          <button
            type="button"
            class="rounded-xl px-3 py-2 text-xs font-medium text-[#93a3b4] transition hover:bg-white/8 hover:text-white"
            @click="resetTransforms"
          >
            Đặt lại tất cả
          </button>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="rounded-xl border border-white/10 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-white/8"
              @click="emit('close')"
            >
              Huỷ
            </button>
            <button
              type="button"
              :disabled="loading || saving || Boolean(loadError)"
              class="flex items-center gap-1.5 rounded-xl bg-(--chat-main) px-4 py-2 text-xs font-bold text-white shadow-lg shadow-black/20 hover:brightness-110 disabled:opacity-45"
              @click="handleApply"
            >
              <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
              <Check v-else class="h-3.5 w-3.5" />
              <span>Áp dụng ảnh này</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
