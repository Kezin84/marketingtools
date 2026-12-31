<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Home,
  LayoutGrid,
  Loader2,
  RefreshCw,
  Send,
  Smartphone,
} from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import {
  pcEmulatorApi,
  type PcEmulatorAppPreset,
  type PcEmulatorInstance,
} from '@/utils/pcEmulatorApi';

/** Xem màn hình trực tiếp & chạm điều khiển từ xa máy ảo Android (chạy được cả trên điện thoại qua Tailscale). */
const props = defineProps<{
  instance: PcEmulatorInstance;
  apps: PcEmulatorAppPreset[];
}>();
const emit = defineEmits<{ close: [] }>();

const browserStore = usePcBrowserStore();
const toast = useToastStore();

const imgUrl = ref('');
const loading = ref(false);
const busy = ref(false);
const error = ref('');
const autoRefresh = ref(true);
const textInput = ref('');
const tapDot = ref<{ left: string; top: string } | null>(null);

/** Cỡ ảnh chụp thật, đổi theo khi máy ảo xoay ngang/dọc */
const shotSize = ref<{ width: number; height: number } | null>(null);
const screenWidth = computed(() => shotSize.value?.width || props.instance.width || 720);
const screenHeight = computed(() => shotSize.value?.height || props.instance.height || 1280);

function onImageLoad(e: Event): void {
  const img = e.currentTarget as HTMLImageElement;
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    shotSize.value = { width: img.naturalWidth, height: img.naturalHeight };
  }
}

let timer = 0;

function revoke(): void {
  if (imgUrl.value) {
    URL.revokeObjectURL(imgUrl.value);
    imgUrl.value = '';
  }
}

async function refresh(silent = false): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  if (!silent) error.value = '';
  try {
    const blob = await pcEmulatorApi.fetchScreenshot(browserStore.conn, props.instance.index);
    const nextUrl = URL.createObjectURL(blob);
    revoke();
    imgUrl.value = nextUrl;
    error.value = '';
  } catch (err) {
    if (!silent || !imgUrl.value) {
      error.value = (err as Error).message || 'Chưa chụp được màn hình máy ảo.';
    }
  } finally {
    loading.value = false;
  }
}

function scheduleRefresh(): void {
  window.clearInterval(timer);
  if (!autoRefresh.value) return;
  timer = window.setInterval(() => {
    if (!document.hidden && !busy.value) void refresh(true);
  }, 3_000);
}

watch(autoRefresh, scheduleRefresh);

onMounted(() => {
  void refresh(false);
  scheduleRefresh();
});

onBeforeUnmount(() => {
  window.clearInterval(timer);
  revoke();
});

async function onImageClick(e: MouseEvent): Promise<void> {
  if (busy.value) return;
  const img = e.currentTarget as HTMLImageElement;
  const rect = img.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  const x = Math.round(rx * screenWidth.value);
  const y = Math.round(ry * screenHeight.value);

  tapDot.value = { left: `${(rx * 100).toFixed(1)}%`, top: `${(ry * 100).toFixed(1)}%` };
  window.setTimeout(() => {
    tapDot.value = null;
  }, 450);

  busy.value = true;
  try {
    await pcEmulatorApi.sendInput(browserStore.conn, props.instance.index, { kind: 'tap', x, y });
    window.setTimeout(() => void refresh(true), 450);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function sendKey(key: string): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await pcEmulatorApi.sendInput(browserStore.conn, props.instance.index, { kind: 'key', key });
    window.setTimeout(() => void refresh(true), 450);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function swipeVertical(dir: 'up' | 'down'): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  const w = screenWidth.value;
  const h = screenHeight.value;
  try {
    await pcEmulatorApi.sendInput(browserStore.conn, props.instance.index, {
      kind: 'swipe',
      x1: Math.round(w * 0.5),
      y1: Math.round(h * (dir === 'up' ? 0.76 : 0.28)),
      x2: Math.round(w * 0.5),
      y2: Math.round(h * (dir === 'up' ? 0.24 : 0.72)),
      durationMs: 320,
    });
    window.setTimeout(() => void refresh(true), 500);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function sendText(): Promise<void> {
  if (!textInput.value.trim() || busy.value) return;
  busy.value = true;
  try {
    await pcEmulatorApi.sendInput(browserStore.conn, props.instance.index, {
      kind: 'text',
      text: textInput.value,
    });
    textInput.value = '';
    window.setTimeout(() => void refresh(true), 450);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function openApp(appId: string): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await pcEmulatorApi.launchApp(browserStore.conn, props.instance.index, appId);
    toast.success('Đã gửi lệnh mở ứng dụng');
    window.setTimeout(() => void refresh(true), 1_500);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog
    :title="`Màn hình · ${instance.name}`"
    :sub="`#${instance.index} · ${screenWidth}×${screenHeight} · Bấm thẳng lên ảnh để chạm vào màn hình`"
    wide
    @close="emit('close')"
  >
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(220px,280px)_1fr]">
      <!-- Khung màn hình điện thoại -->
      <div class="flex flex-col items-center">
        <div
          class="relative w-full max-w-[270px] overflow-hidden rounded-2xl border border-white/15 bg-black shadow-xl"
          :style="{ aspectRatio: `${screenWidth} / ${screenHeight}` }"
        >
          <img
            v-if="imgUrl"
            :src="imgUrl"
            alt="Màn hình máy ảo Android"
            class="h-full w-full cursor-pointer object-contain select-none"
            @load="onImageLoad"
            @click="onImageClick"
          />
          <div
            v-else
            class="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[#93a3b4]"
          >
            <Loader2 v-if="loading" class="h-6 w-6 animate-spin text-(--chat-accent)" />
            <Smartphone v-else class="h-8 w-8 opacity-40" />
            <span>{{ error || 'Đang chụp màn hình...' }}</span>
          </div>
          <span
            v-if="tapDot"
            class="pointer-events-none absolute h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-sky-400 bg-sky-400/35"
            :style="{ left: tapDot.left, top: tapDot.top }"
          />
        </div>

        <!-- Thanh nút cứng Android -->
        <div class="mt-2.5 flex items-center gap-2">
          <button type="button" class="pbtn !px-3" title="Quay lại" :disabled="busy" @click="sendKey('back')">
            <ArrowLeft class="h-4 w-4" />
          </button>
          <button type="button" class="pbtn !px-3" title="Màn hình chính" :disabled="busy" @click="sendKey('home')">
            <Home class="h-4 w-4" />
          </button>
          <button type="button" class="pbtn !px-3" title="Đa nhiệm" :disabled="busy" @click="sendKey('recents')">
            <LayoutGrid class="h-4 w-4" />
          </button>
        </div>
      </div>

      <!-- Cột điều khiển nhanh -->
      <div class="space-y-3.5">
        <div class="flex items-center justify-between gap-2 rounded-xl bg-[#0e1621] p-3">
          <div class="flex items-center gap-2 text-xs text-slate-200">
            <SwitchToggle v-model="autoRefresh" label="Tự làm mới mỗi 3 giây" small />
            <span>Tự cập nhật (3s)</span>
          </div>
          <button type="button" class="pbtn !py-1.5 text-xs" :disabled="loading" @click="refresh(false)">
            <RefreshCw class="h-3.5 w-3.5" :class="loading && 'animate-spin'" />
            Chụp lại
          </button>
        </div>

        <div class="space-y-2 rounded-xl bg-[#0e1621] p-3">
          <p class="text-xs font-semibold text-[#93a3b4]">Thao tác vuốt nhanh</p>
          <div class="grid grid-cols-2 gap-2">
            <button type="button" class="pbtn text-xs" :disabled="busy" @click="swipeVertical('up')">
              <ArrowUp class="h-4 w-4" />
              Vuốt lên (lướt tiếp)
            </button>
            <button type="button" class="pbtn text-xs" :disabled="busy" @click="swipeVertical('down')">
              <ArrowDown class="h-4 w-4" />
              Vuốt xuống
            </button>
          </div>
        </div>

        <div class="space-y-2 rounded-xl bg-[#0e1621] p-3">
          <p class="text-xs font-semibold text-[#93a3b4]">Gõ chữ nhanh (không dấu / mật khẩu / tìm kiếm)</p>
          <form class="flex gap-2" @submit.prevent="sendText">
            <input
              v-model="textInput"
              type="text"
              class="field !py-1.5 text-xs"
              placeholder="Nhập chữ rồi bấm Gửi..."
              :disabled="busy"
            />
            <button type="submit" class="pbtn is-main !px-3" :disabled="busy || !textInput.trim()">
              <Send class="h-3.5 w-3.5" />
            </button>
          </form>
        </div>

        <div class="space-y-2 rounded-xl bg-[#0e1621] p-3">
          <p class="text-xs font-semibold text-[#93a3b4]">Mở nhanh ứng dụng trên máy ảo</p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="a in apps.filter((x) => x.id !== 'current')"
              :key="a.id"
              type="button"
              class="chip"
              :disabled="busy"
              @click="openApp(a.id)"
            >
              {{ a.label }}
            </button>
          </div>
        </div>

        <p v-if="error" class="rounded-xl bg-rose-500/12 p-2.5 text-xs text-rose-200">{{ error }}</p>
      </div>
    </div>
  </PageDialog>
</template>
