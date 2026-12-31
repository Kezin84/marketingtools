<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Check, Copy, Loader2, RefreshCw } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import {
  pcBrowserApi,
  type PcBrowserProfile,
  type PcDeviceFingerprint,
  type PcDeviceOs,
  type PcFingerprintPresets,
  type PcWebRtcMode,
} from '@/utils/pcBrowserApi';
import { isActive } from '@/utils/pcProfile';

/** Xem và sửa thông số máy của một hồ sơ. */
const props = defineProps<{ profile: PcBrowserProfile }>();
const emit = defineEmits<{ close: [] }>();
const store = usePcBrowserStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
onMounted(load);

interface FpDraft {
  osKey: PcDeviceOs;
  screenWidth: number;
  screenHeight: number;
  windowWidth: number;
  windowHeight: number;
  devicePixelRatio: number;
  cpuCores: number;
  webglIndex: number;
  canvasOffset: number;
  fontSeed: number;
  locale: string;
  timezone: string;
  webrtcMode: PcWebRtcMode;
}

const fpData = ref<PcDeviceFingerprint | null>(null);
const fpPresets = ref<PcFingerprintPresets | null>(null);
const fpDraft = ref<FpDraft | null>(null);
const fpDirty = ref(false);
const fpLoading = ref(false);
const fpSaving = ref(false);
const fpRegenerating = ref(false);
const fpErr = ref('');

const fpGpuOptions = computed(() => {
  if (!fpPresets.value || !fpDraft.value) return [];
  return fpPresets.value.webglByOs[fpDraft.value.osKey] || [];
});

/** Rút tên card cho dễ đọc: "ANGLE (Intel, Intel(R) HD Graphics Direct3D11 …)" thành "Intel HD Graphics" */
function gpuName(raw: string): string {
  const full = raw.replace(/,?\s*or similar\s*$/i, '');
  const parts = (full.match(/ANGLE \((.+)\)$/)?.[1] || full).split(',').map((x) => x.trim());
  return (parts[1] || parts[0]!)
    .replace(/\(R\)|\(TM\)|ANGLE Metal Renderer:\s*/gi, '')
    .replace(/\s*(Direct3D|vs_|OpenGL).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}
/** Hai card rút ra cùng tên thì đánh số để còn phân biệt */
const gpuNames = computed(() => {
  const names = fpGpuOptions.value.map((g) => gpuName(g.renderer));
  return names.map((n, i) => {
    const before = names.slice(0, i).filter((x) => x === n).length;
    return before ? `${n} (${before + 1})` : n;
  });
});
/** Máy đang có số nhân lạ thì vẫn hiện trong danh sách */
const cpuList = computed(() =>
  [
    ...new Set([
      ...(fpPresets.value?.cpuOptions || [2, 4, 6, 8, 12, 16]),
      ...(fpDraft.value ? [fpDraft.value.cpuCores] : []),
    ]),
  ].sort((a, b) => a - b)
);

const fpLocked = computed(() => Boolean(isActive(props.profile)));

function syncFpDraft(d: PcDeviceFingerprint): void {
  const gpus = fpPresets.value?.webglByOs[d.osKey || 'windows'] || [];
  const idx = gpus.findIndex((g) => g.vendor === d.webglVendor && g.renderer === d.webglRenderer);
  fpDraft.value = {
    osKey: d.osKey || 'windows',
    screenWidth: d.screenWidth,
    screenHeight: d.screenHeight,
    windowWidth: d.windowWidth,
    windowHeight: d.windowHeight,
    devicePixelRatio: d.devicePixelRatio || 1,
    cpuCores: d.cpuCores || 8,
    webglIndex: idx >= 0 ? idx : 0,
    canvasOffset: d.canvasOffset,
    fontSeed: d.fontSeed,
    locale: d.locale || 'vi-VN',
    timezone: d.timezone || 'Asia/Ho_Chi_Minh',
    webrtcMode: d.webrtcMode || 'auto',
  };
  fpDirty.value = false;
}

function setFpOs(osKey: PcDeviceOs): void {
  if (!fpDraft.value || fpDraft.value.osKey === osKey) return;
  fpDraft.value.osKey = osKey;
  fpDraft.value.webglIndex = 0;
  fpDirty.value = true;
}

function pickFpScreen(w: number, h: number): void {
  if (!fpDraft.value) return;
  fpDraft.value.screenWidth = w;
  fpDraft.value.screenHeight = h;
  if (fpDraft.value.windowWidth > w) fpDraft.value.windowWidth = w;
  if (fpDraft.value.windowHeight > h) fpDraft.value.windowHeight = h;
  fpDirty.value = true;
}

function shuffleFpGpu(): void {
  if (!fpDraft.value || fpGpuOptions.value.length <= 1) return;
  let next = Math.floor(Math.random() * fpGpuOptions.value.length);
  if (next === fpDraft.value.webglIndex) {
    next = (next + 1) % fpGpuOptions.value.length;
  }
  fpDraft.value.webglIndex = next;
  fpDirty.value = true;
}

function applyLocalePreset(idxStr: string): void {
  const idx = Number(idxStr);
  const item = fpPresets.value?.locales[idx];
  if (!item || !fpDraft.value) return;
  fpDraft.value.locale = item.locale;
  fpDraft.value.timezone = item.timezone;
  fpDirty.value = true;
}

async function load(): Promise<void> {
  fpLoading.value = true;
  try {
    const [fpRes, presetRes] = await Promise.all([
      pcBrowserApi.getFingerprint(store.conn, props.profile.id),
      fpPresets.value
        ? Promise.resolve({ ok: true, presets: fpPresets.value })
        : pcBrowserApi.getFingerprintPresets(store.conn).catch(() => null),
    ]);
    if (presetRes?.presets) fpPresets.value = presetRes.presets;
    fpData.value = fpRes.fingerprint;
    syncFpDraft(fpRes.fingerprint);
    void store.refresh(true);
  } catch (err) {
    fpErr.value = (err as Error).message;
  } finally {
    fpLoading.value = false;
  }
}

async function saveFingerprintCustom(): Promise<void> {
  if (!fpDraft.value) return;
  const d = fpDraft.value;
  const gpu = fpGpuOptions.value[d.webglIndex];
  fpSaving.value = true;
  fpErr.value = '';
  try {
    const res = await pcBrowserApi.updateFingerprint(store.conn, props.profile.id, {
      osKey: d.osKey,
      screenWidth: d.screenWidth,
      screenHeight: d.screenHeight,
      windowWidth: Math.min(d.windowWidth, d.screenWidth),
      windowHeight: Math.min(d.windowHeight, d.screenHeight),
      devicePixelRatio: d.devicePixelRatio,
      cpuCores: d.cpuCores,
      ...(gpu ? { webglVendor: gpu.vendor, webglRenderer: gpu.renderer } : {}),
      canvasOffset: d.canvasOffset,
      fontSeed: d.fontSeed,
      locale: d.locale.trim(),
      timezone: d.timezone.trim(),
      webrtcMode: d.webrtcMode,
    });
    fpData.value = res.fingerprint;
    syncFpDraft(res.fingerprint);
    await store.refresh(true);
    toast.success('Đã lưu thông số máy');
  } catch (err) {
    fpErr.value = (err as Error).message;
  } finally {
    fpSaving.value = false;
  }
}

async function regenerateFingerprint(): Promise<void> {
  const p = props.profile;
  const ok = await confirmModal.ask({
    title: `Đổi sang máy khác cho "${p.name}"?`,
    message:
      'Màn hình, CPU, card đồ hoạ sẽ đổi hết. Nick đang đăng nhập rồi thì không nên đổi, dễ bị nghi là đổi máy.',
    confirmText: 'Đổi máy',
    variant: 'warning',
  });
  if (!ok) return;
  fpRegenerating.value = true;
  fpErr.value = '';
  try {
    const res = await pcBrowserApi.regenerateFingerprint(store.conn, p.id, fpDraft.value?.osKey);
    fpData.value = res.fingerprint;
    syncFpDraft(res.fingerprint);
    await store.refresh(true);
    toast.success('Đã đổi thông số máy');
  } catch (err) {
    fpErr.value = (err as Error).message;
  } finally {
    fpRegenerating.value = false;
  }
}

async function copyFingerprintSummary(): Promise<void> {
  if (!fpData.value) return;
  const d = fpData.value;
  const lines = [
    `Hồ sơ: ${props.profile.name} (${props.profile.group || 'Facebook'})`,
    `Lõi: ${d.engine}`,
    `Hệ điều hành: ${d.os} (${d.platform})`,
    `Màn hình ảo: ${d.screenWidth}×${d.screenHeight} (${d.devicePixelRatio}x, ${d.colorDepth}-bit)`,
    `Cửa sổ: ${d.windowWidth}×${d.windowHeight}`,
    `CPU: ${d.cpuCores} nhân`,
    `WebGL Vendor: ${d.webglVendor}`,
    `WebGL Renderer: ${d.webglRenderer}`,
    `Canvas Offset: ${d.canvasOffset}, Font Seed: ${d.fontSeed}`,
    `Ngôn ngữ / Múi giờ: ${d.locale}, ${d.timezone}`,
    `WebRTC: ${d.webrtcBlocked ? 'Chặn rò IP' : 'Mở mặc định'} (${d.webrtcMode}), WebDriver: Ẩn (false)`,
    `User-Agent: ${d.userAgent}`,
  ].join('\n');
  try {
    await navigator.clipboard.writeText(lines);
    toast.success('Đã chép thông số máy');
  } catch {
    toast.error('Không sao chép được vào bộ nhớ tạm');
  }
}
</script>

<template>
  <PageDialog
    :title="`Thông số máy của ${profile.name}`"
    sub="Các trang web sẽ thấy hồ sơ này là một máy như bên dưới"
    wide
    @close="emit('close')"
  >
    <div
      v-if="fpLoading"
      class="flex items-center justify-center gap-2 py-10 text-sm text-[#93a3b4]"
    >
      <Loader2 class="h-5 w-5 animate-spin" />
      Đang đọc thông số từ máy tính
    </div>

    <div v-else-if="fpErr && !fpDraft" class="space-y-3 py-4">
      <p class="text-sm text-[#ffb4a8]">{{ fpErr }}</p>
      <p class="text-xs text-[#93a3b4]">
        Vừa cập nhật app thì hãy khởi động lại phần trình duyệt ảo trên máy tính.
      </p>
    </div>

    <form v-else-if="fpData && fpDraft" class="space-y-3.5" @submit.prevent="saveFingerprintCustom">
      <p v-if="fpLocked" class="rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-[#ffc857]">
        Hồ sơ này đang mở. Đóng trình duyệt rồi mới sửa được.
      </p>

      <fieldset
        :disabled="fpLocked || fpSaving || fpRegenerating"
        class="space-y-3.5 disabled:opacity-60"
      >
        <!-- 1. Hệ điều hành -->
        <div class="rounded-xl bg-[#0e1621] p-3 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-semibold text-[#93a3b4]">Hệ điều hành</p>
            <span class="text-[11.5px] text-[#7f8fa0]">Đổi thì card đồ hoạ đổi theo</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="item in [
                { id: 'windows' as const, label: 'Windows' },
                { id: 'macos' as const, label: 'macOS' },
                { id: 'linux' as const, label: 'Linux' },
              ]"
              :key="item.id"
              type="button"
              class="chip"
              :class="fpDraft.osKey === item.id ? 'is-on' : ''"
              @click="setFpOs(item.id)"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <!-- 2. Card đồ họa WebGL -->
        <div class="rounded-xl bg-[#0e1621] p-3 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <label for="fp-gpu" class="text-xs font-semibold text-[#93a3b4]">
              Card đồ hoạ ({{ fpGpuOptions.length }} loại)
            </label>
            <button
              type="button"
              class="chip h-6 px-2 text-[11.5px]"
              :disabled="fpGpuOptions.length <= 1"
              @click="shuffleFpGpu"
            >
              <RefreshCw class="h-3 w-3" />
              Đổi ngẫu nhiên
            </button>
          </div>
          <select
            v-if="fpGpuOptions.length > 0"
            id="fp-gpu"
            v-model.number="fpDraft.webglIndex"
            class="field bg-[#17212b] text-xs"
            @change="fpDirty = true"
          >
            <option v-for="(g, i) in fpGpuOptions" :key="`${g.vendor}-${g.renderer}`" :value="i">
              {{ gpuNames[i] }}
            </option>
          </select>
          <p v-else class="font-mono text-xs text-slate-300">
            {{ gpuName(fpData.webglRenderer) }}
          </p>
        </div>

        <!-- 3. Màn hình ảo & Cỡ cửa sổ -->
        <div class="rounded-xl bg-[#0e1621] p-3 space-y-2.5">
          <p class="text-xs font-semibold text-[#93a3b4]">Màn hình và cỡ cửa sổ</p>
          <div v-if="fpPresets" class="flex flex-wrap gap-1.5">
            <button
              v-for="[sw, sh] in fpPresets.screens"
              :key="`${sw}x${sh}`"
              type="button"
              class="chip h-6 px-2.5 text-[11.5px]"
              :class="fpDraft.screenWidth === sw && fpDraft.screenHeight === sh ? 'is-on' : ''"
              @click="pickFpScreen(sw, sh)"
            >
              {{ sw }}×{{ sh }}
            </button>
          </div>
          <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-sw">Màn hình rộng</label>
              <input
                id="fp-sw"
                v-model.number="fpDraft.screenWidth"
                type="number"
                min="800"
                max="3840"
                class="field mt-1 bg-[#17212b] text-center text-xs tabular-nums"
                @input="fpDirty = true"
              />
            </div>
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-sh">Màn hình cao</label>
              <input
                id="fp-sh"
                v-model.number="fpDraft.screenHeight"
                type="number"
                min="600"
                max="2160"
                class="field mt-1 bg-[#17212b] text-center text-xs tabular-nums"
                @input="fpDirty = true"
              />
            </div>
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-ww">Cửa sổ rộng</label>
              <input
                id="fp-ww"
                v-model.number="fpDraft.windowWidth"
                type="number"
                min="640"
                :max="fpDraft.screenWidth"
                class="field mt-1 bg-[#17212b] text-center text-xs tabular-nums"
                @input="fpDirty = true"
              />
            </div>
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-wh">Cửa sổ cao</label>
              <input
                id="fp-wh"
                v-model.number="fpDraft.windowHeight"
                type="number"
                min="480"
                :max="fpDraft.screenHeight"
                class="field mt-1 bg-[#17212b] text-center text-xs tabular-nums"
                @input="fpDirty = true"
              />
            </div>
            <div class="col-span-2 sm:col-span-1">
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-dpr">Tỷ lệ ảnh</label>
              <select
                id="fp-dpr"
                v-model.number="fpDraft.devicePixelRatio"
                class="field mt-1 bg-[#17212b] text-xs"
                @change="fpDirty = true"
              >
                <option v-for="d in fpPresets?.dprOptions || [1, 1.25, 1.5, 2]" :key="d" :value="d">
                  {{ d }}x
                </option>
              </select>
            </div>
          </div>
        </div>

        <!-- 4. CPU & WebRTC -->
        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div class="rounded-xl bg-[#0e1621] p-3 space-y-2">
            <p class="text-xs font-semibold text-[#93a3b4]">Số nhân CPU</p>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="c in cpuList"
                :key="c"
                type="button"
                class="chip h-7 px-2.5 text-xs"
                :class="fpDraft.cpuCores === c ? 'is-on' : ''"
                @click="
                  fpDraft.cpuCores = c;
                  fpDirty = true;
                "
              >
                {{ c }}
              </button>
            </div>
          </div>

          <div class="rounded-xl bg-[#0e1621] p-3 space-y-2">
            <p class="text-xs font-semibold text-[#93a3b4]">Giấu IP thật</p>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="m in [
                  { id: 'auto' as const, label: 'Theo proxy' },
                  { id: 'block' as const, label: 'Luôn giấu' },
                  { id: 'allow' as const, label: 'Không giấu' },
                ]"
                :key="m.id"
                type="button"
                class="chip h-7 px-2.5 text-xs"
                :class="fpDraft.webrtcMode === m.id ? 'is-on' : ''"
                @click="
                  fpDraft.webrtcMode = m.id;
                  fpDirty = true;
                "
              >
                {{ m.label }}
              </button>
            </div>
          </div>
        </div>

        <!-- 5. Ngôn ngữ và múi giờ -->
        <div class="rounded-xl bg-[#0e1621] p-3 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="text-xs font-semibold text-[#93a3b4]">Ngôn ngữ và múi giờ</p>
            <select
              v-if="fpPresets"
              class="field w-auto bg-[#17212b] py-1 text-xs"
              value=""
              @change="applyLocalePreset(($event.target as HTMLSelectElement).value)"
            >
              <option value="">Chọn nhanh quốc gia</option>
              <option v-for="(loc, i) in fpPresets.locales" :key="loc.label" :value="i">
                {{ loc.label }}
              </option>
            </select>
          </div>
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-locale">Ngôn ngữ</label>
              <input
                id="fp-locale"
                v-model="fpDraft.locale"
                type="text"
                spellcheck="false"
                placeholder="vi-VN"
                class="field mt-1 bg-[#17212b] text-xs"
                @input="fpDirty = true"
              />
            </div>
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-tz">Múi giờ</label>
              <input
                id="fp-tz"
                v-model="fpDraft.timezone"
                type="text"
                spellcheck="false"
                placeholder="Asia/Ho_Chi_Minh"
                class="field mt-1 bg-[#17212b] text-xs"
                @input="fpDirty = true"
              />
            </div>
          </div>
        </div>

        <!-- 6. Mã Canvas & Font Seed -->
        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div class="rounded-xl bg-[#0e1621] p-3">
            <div class="flex items-center justify-between">
              <label for="fp-canvas" class="text-[11.5px] text-[#93a3b4]"
                >Mã nét vẽ (-50 tới 50)</label
              >
              <button
                type="button"
                class="chip h-6 px-2 text-[11px]"
                @click="
                  fpDraft.canvasOffset = Math.floor(Math.random() * 101) - 50;
                  fpDirty = true;
                "
              >
                Đổi
              </button>
            </div>
            <input
              id="fp-canvas"
              v-model.number="fpDraft.canvasOffset"
              type="number"
              min="-50"
              max="50"
              class="field mt-1.5 bg-[#17212b] font-mono text-xs tabular-nums"
              @input="fpDirty = true"
            />
          </div>

          <div class="rounded-xl bg-[#0e1621] p-3">
            <div class="flex items-center justify-between">
              <label for="fp-font" class="text-[11.5px] text-[#93a3b4]">Mã phông chữ</label>
              <button
                type="button"
                class="chip h-6 px-2 text-[11px]"
                @click="
                  fpDraft.fontSeed = Math.floor(Math.random() * 1_073_741_824);
                  fpDirty = true;
                "
              >
                Đổi
              </button>
            </div>
            <input
              id="fp-font"
              v-model.number="fpDraft.fontSeed"
              type="number"
              min="0"
              max="1073741823"
              class="field mt-1.5 bg-[#17212b] font-mono text-xs tabular-nums"
              @input="fpDirty = true"
            />
          </div>
        </div>
      </fieldset>

      <!-- Thông tin lõi tự đồng bộ (chỉ đọc) -->
      <div class="rounded-xl bg-[#0e1621]/70 p-3 space-y-1.5 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2 text-[#93a3b4]">
          <span
            >Lõi: <strong class="text-slate-200">{{ fpData.engine }}</strong></span
          >
          <span class="text-[#7ee0a0]">Không lộ là máy tự chạy</span>
        </div>
        <p class="break-all font-mono text-[11.5px] text-slate-300">UA: {{ fpData.userAgent }}</p>
        <p class="break-all font-mono text-[11px] text-[#7f8fa0]">
          Thư mục: {{ fpData.profileDir }}
        </p>
      </div>

      <p v-if="fpErr" class="text-xs text-[#ffb4a8]">{{ fpErr }}</p>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="pbtn"
            :disabled="fpRegenerating || fpLocked"
            @click="regenerateFingerprint"
          >
            <Loader2 v-if="fpRegenerating" class="h-4 w-4 animate-spin" />
            <RefreshCw v-else class="h-4 w-4" />
            Đổi máy khác
          </button>
          <button type="button" class="pbtn" @click="copyFingerprintSummary">
            <Copy class="h-4 w-4" />
            Chép
          </button>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" class="pbtn" @click="emit('close')">Đóng</button>
          <button type="submit" class="pbtn is-main" :disabled="fpSaving || fpLocked || !fpDirty">
            <Loader2 v-if="fpSaving" class="h-4 w-4 animate-spin" />
            <Check v-else class="h-4 w-4" />
            Lưu
          </button>
        </div>
      </div>
    </form>
  </PageDialog>
</template>
