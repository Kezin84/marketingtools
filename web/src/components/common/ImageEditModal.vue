<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import {
  Check,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  ImagePlus,
  Loader2,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  X,
} from 'lucide-vue-next';

const props = defineProps<{
  open: boolean;
  imageUrl: string;
  fileName?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'save', file: File): void;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const replaceInputRef = ref<HTMLInputElement | null>(null);

const loading = ref(false);
const saving = ref(false);
const loadError = ref('');

const rotation = ref(0); // 0, 90, 180, 270
const flipH = ref(false);
const flipV = ref(false);
const aspectRatio = ref<'original' | '1:1' | '4:3' | '16:9' | '9:16'>('original');
const brightness = ref(100);
const contrast = ref(100);

let sourceImage: HTMLImageElement | null = null;
let activeObjectUrl: string | null = null;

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
  brightness.value = 100;
  contrast.value = 100;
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
      renderCanvas();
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
    default:
      return null;
  }
}

function drawOutputToCanvas(targetCanvas: HTMLCanvasElement, maxEdge = 1600) {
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

  tctx.filter = `brightness(${brightness.value}%) contrast(${contrast.value}%)`;
  tctx.translate(rawW / 2, rawH / 2);
  tctx.rotate((rotation.value * Math.PI) / 180);
  tctx.scale(flipH.value ? -1 : 1, flipV.value ? -1 : 1);
  tctx.drawImage(sourceImage, -sourceImage.naturalWidth / 2, -sourceImage.naturalHeight / 2);

  // Step 2: Center-crop to chosen aspect ratio
  let cropW = rawW;
  let cropH = rawH;
  const targetRatio = getRatioNumber();
  if (targetRatio) {
    const currentRatio = rawW / rawH;
    if (currentRatio > targetRatio) {
      cropW = Math.round(rawH * targetRatio);
      cropH = rawH;
    } else {
      cropW = rawW;
      cropH = Math.round(rawW / targetRatio);
    }
  }
  const cropX = Math.floor((rawW - cropW) / 2);
  const cropY = Math.floor((rawH - cropH) / 2);

  // Step 3: Scale down smoothly if larger than maxEdge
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
}

function renderCanvas() {
  const canvas = canvasRef.value;
  if (!canvas || !sourceImage) return;
  drawOutputToCanvas(canvas, 1200);
}

watch(
  () => [props.open, props.imageUrl] as const,
  ([isOpen, url]) => {
    if (isOpen && url) {
      resetTransforms();
      void loadFromUrl(url);
    } else if (!isOpen) {
      revokeActiveUrl();
      sourceImage = null;
    }
  },
  { immediate: true }
);

watch([rotation, flipH, flipV, aspectRatio, brightness, contrast], () => {
  renderCanvas();
});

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
    drawOutputToCanvas(outCanvas, 2048);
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
      class="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-3 backdrop-blur-md sm:p-5"
      @click.self="emit('close')"
    >
      <div class="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-700/90 bg-slate-900 shadow-2xl">
        <!-- Header -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div class="flex items-center gap-2">
            <SlidersHorizontal class="h-4 w-4 text-sky-400" />
            <h3 class="text-sm font-bold text-white">Chỉnh sửa & Thay ảnh</h3>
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
              class="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-sky-300 transition hover:bg-slate-700"
              @click="replaceInputRef?.click()"
            >
              <ImagePlus class="h-3.5 w-3.5" />
              <span>Chọn ảnh khác</span>
            </button>
            <button
              type="button"
              class="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              @click="emit('close')"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Canvas Preview Stage -->
        <div class="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden bg-slate-950 p-4">
          <div v-if="loading" class="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 class="h-5 w-5 animate-spin text-sky-400" />
            <span>Đang tải ảnh gốc...</span>
          </div>
          <p v-else-if="loadError" class="text-center text-xs text-rose-400">
            {{ loadError }}
          </p>
          <canvas
            v-show="!loading && !loadError"
            ref="canvasRef"
            class="max-h-[48dvh] max-w-full rounded-xl object-contain shadow-2xl ring-1 ring-slate-800"
          />
        </div>

        <!-- Editor Controls -->
        <div class="shrink-0 space-y-3 border-t border-slate-800 bg-slate-900/95 p-4 text-xs">
          <!-- Rotate, Flip & Aspect Ratio -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950 px-2.5 py-1.5 text-slate-200 transition hover:border-sky-500/50 hover:text-sky-300"
                title="Xoay trái 90°"
                @click="rotation = (rotation + 270) % 360"
              >
                <RotateCcw class="h-3.5 w-3.5" />
                <span class="hidden sm:inline">Xoay trái</span>
              </button>
              <button
                type="button"
                class="flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950 px-2.5 py-1.5 text-slate-200 transition hover:border-sky-500/50 hover:text-sky-300"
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
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                    : 'border-slate-700/80 bg-slate-950 text-slate-200 hover:text-sky-300'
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
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                    : 'border-slate-700/80 bg-slate-950 text-slate-200 hover:text-sky-300'
                "
                title="Lật dọc"
                @click="flipV = !flipV"
              >
                <FlipVertical2 class="h-3.5 w-3.5" />
              </button>
            </div>

            <!-- Crop Aspect Ratio Chips -->
            <div class="flex flex-wrap items-center gap-1">
              <Crop class="mr-0.5 h-3.5 w-3.5 text-slate-400" />
              <button
                v-for="r in [
                  { id: 'original', label: 'Gốc' },
                  { id: '1:1', label: '1:1' },
                  { id: '4:3', label: '4:3' },
                  { id: '16:9', label: '16:9' },
                  { id: '9:16', label: '9:16' },
                ]"
                :key="r.id"
                type="button"
                class="rounded-lg px-2 py-1 text-[11px] font-semibold transition"
                :class="
                  aspectRatio === r.id
                    ? 'bg-sky-500 text-white'
                    : 'bg-slate-800 text-slate-400 hover:text-white'
                "
                @click="aspectRatio = r.id as typeof aspectRatio"
              >
                {{ r.label }}
              </button>
            </div>
          </div>

          <!-- Brightness & Contrast Sliders -->
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label class="flex items-center gap-2.5 text-[11px] text-slate-300">
              <span class="w-16 shrink-0 text-slate-400">Độ sáng</span>
              <input
                v-model.number="brightness"
                type="range"
                min="65"
                max="140"
                class="flex-1 accent-sky-500"
              />
              <span class="w-9 text-right font-mono text-slate-400">{{ brightness }}%</span>
            </label>
            <label class="flex items-center gap-2.5 text-[11px] text-slate-300">
              <span class="w-16 shrink-0 text-slate-400">Tương phản</span>
              <input
                v-model.number="contrast"
                type="range"
                min="70"
                max="145"
                class="flex-1 accent-sky-500"
              />
              <span class="w-9 text-right font-mono text-slate-400">{{ contrast }}%</span>
            </label>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/60 px-4 py-3">
          <button
            type="button"
            class="rounded-xl px-3 py-2 text-xs font-medium text-slate-400 transition hover:bg-slate-800 hover:text-white"
            @click="resetTransforms"
          >
            Đặt lại mặc định
          </button>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              @click="emit('close')"
            >
              Huỷ
            </button>
            <button
              type="button"
              :disabled="loading || saving || Boolean(loadError)"
              class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-sky-500/20 hover:bg-sky-400 disabled:opacity-45"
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
