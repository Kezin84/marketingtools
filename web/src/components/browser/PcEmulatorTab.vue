<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FolderCog,
  Globe,
  LayoutGrid,
  Loader2,
  MonitorSmartphone,
  PackagePlus,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Shuffle,
  Smartphone,
  Square,
  Trash2,
} from 'lucide-vue-next';
import PcEmulatorEditDialog from '@/components/browser/PcEmulatorEditDialog.vue';
import PcEmulatorScreenDialog from '@/components/browser/PcEmulatorScreenDialog.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import {
  pcEmulatorApi,
  PcEmulatorOutdatedError,
  type PcEmulatorInstance,
  type PcEmulatorSettings,
  type PcEmulatorState,
  type PcEmulatorStatus,
} from '@/utils/pcEmulatorApi';
import { formatRelativeTime } from '@/utils/time';

const browserStore = usePcBrowserStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const emuState = ref<PcEmulatorState | null>(null);
const loading = ref(false);
const error = ref('');
const outdated = ref(false);
const busyIdx = ref<number | null>(null);

const groupFilter = ref('all');
const search = ref('');
const selected = ref<number[]>([]);
const selectedSet = computed(() => new Set(selected.value));

// Đường dẫn LDPlayer (dùng ở màn hình cài đặt nhanh khi chưa tìm thấy LDPlayer)
const setupDir = ref('');
const setupBusy = ref(false);

// Cài đặt kịch bản tự lướt Android
const settingsOpen = ref(false);
const draft = ref<PcEmulatorSettings | null>(null);
const settingsSaving = ref(false);

// Hộp thoại tạo/nhân bản/sửa, màn hình từ xa & cài APK
const editDialog = ref<{ mode: 'create' | 'clone' | 'edit'; instance: PcEmulatorInstance | null } | null>(null);
const screenInstance = ref<PcEmulatorInstance | null>(null);
const apkTarget = ref<PcEmulatorInstance | null>(null);
const apkPath = ref('');
const apkFile = ref<File | null>(null);
const apkBusy = ref(false);
const apkErr = ref('');

let pollTimer = 0;
let inFlight = false;

const STATUS_META: Record<PcEmulatorStatus, { label: string; cls: string }> = {
  stopped: { label: 'Đang tắt', cls: 'bg-slate-500/20 text-slate-300' },
  booting: { label: 'Đang khởi động', cls: 'bg-sky-500/20 text-sky-200' },
  running: { label: 'Đang chạy', cls: 'bg-emerald-500/18 text-emerald-300' },
  queued: { label: 'Chờ tới lượt', cls: 'bg-amber-500/18 text-amber-200' },
  surfing: { label: 'Đang tự lướt', cls: 'bg-sky-500/25 text-sky-200' },
  error: { label: 'Đang lỗi', cls: 'bg-rose-500/20 text-rose-200' },
};

async function refresh(silent = false): Promise<void> {
  if (inFlight && silent) return;
  inFlight = true;
  if (!silent) loading.value = true;
  try {
    const data = await pcEmulatorApi.getState(browserStore.conn);
    emuState.value = data;
    outdated.value = false;
    error.value = '';
    if (!setupDir.value && data.ldplayerDir) setupDir.value = data.ldplayerDir;
    if (!settingsOpen.value || !draft.value) {
      draft.value = { ...data.settings };
    }
    // Giữ đồng bộ instance đang mở màn hình
    if (screenInstance.value) {
      const updated = data.instances.find((i) => i.index === screenInstance.value!.index);
      if (updated && updated.running) screenInstance.value = updated;
    }
  } catch (err) {
    if (err instanceof PcEmulatorOutdatedError) {
      outdated.value = true;
      error.value = err.message;
    } else if (!silent || !emuState.value) {
      error.value = (err as Error).message || 'Không đọc được trạng thái giả lập Android.';
    }
  } finally {
    inFlight = false;
    if (!silent) loading.value = false;
  }
}

onMounted(() => {
  void refresh(false);
  pollTimer = window.setInterval(() => {
    if (!document.hidden && !outdated.value) void refresh(true);
  }, 3_000);
});

onBeforeUnmount(() => {
  window.clearInterval(pollTimer);
});

const instances = computed(() => emuState.value?.instances || []);
const runningCount = computed(() => instances.value.filter((i) => i.running).length);
const surfingCount = computed(() => emuState.value?.runner.activeCount || 0);
const queuedCount = computed(() => emuState.value?.runner.queuedIndices.length || 0);
const isRunnerBusy = computed(() => surfingCount.value > 0 || queuedCount.value > 0);
const paused = computed(() => Boolean(emuState.value?.runner.paused));

const allGroups = computed(() => {
  const set = new Set<string>(emuState.value?.presets.groups || ['Facebook', 'TikTok', 'Zalo']);
  for (const i of instances.value) if (i.group) set.add(i.group);
  return [...set];
});

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  return instances.value.filter((i) => {
    if (groupFilter.value !== 'all' && i.group !== groupFilter.value) return false;
    if (!q) return true;
    return `${i.name} #${i.index} ${i.group} ${i.note} ${i.device.model} ${i.device.manufacturer} ${i.proxySummary} ${i.targetApp}`
      .toLowerCase()
      .includes(q);
  });
});

watch(
  () => instances.value.map((i) => i.index),
  (indices) => {
    const valid = new Set(indices);
    selected.value = selected.value.filter((x) => valid.has(x));
  }
);

function togglePick(idx: number): void {
  const next = new Set(selected.value);
  if (!next.delete(idx)) next.add(idx);
  selected.value = [...next];
}

function toggleAll(): void {
  const visible = filtered.value.map((i) => i.index);
  const allOn = visible.length > 0 && visible.every((idx) => selectedSet.value.has(idx));
  selected.value = allOn ? [] : visible;
}

function appLabel(appId: string): string {
  return emuState.value?.presets.apps.find((a) => a.id === appId)?.label || appId;
}

function fmtDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}p ${String(s).padStart(2, '0')}s` : `${s}s`;
}

function progressPct(i: PcEmulatorInstance): number {
  if (!i.live || !i.live.targetSec) return 0;
  return Math.min(100, Math.round((i.live.elapsedSec / i.live.targetSec) * 100));
}

async function saveSetupDir(): Promise<void> {
  setupBusy.value = true;
  try {
    const res = await pcEmulatorApi.updateSettings(browserStore.conn, {
      ldplayerDir: setupDir.value.trim(),
    });
    emuState.value = res.state;
    if (res.state.installed) {
      toast.success(`Đã nhận diện LDPlayer tại ${res.state.ldplayerDir}`);
    } else {
      toast.error('Chưa thấy tệp ldconsole.exe trong thư mục này. Hãy kiểm tra lại đường dẫn.');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    setupBusy.value = false;
  }
}

async function redetect(): Promise<void> {
  setupBusy.value = true;
  try {
    const res = await pcEmulatorApi.detect(browserStore.conn);
    emuState.value = res.state;
    if (res.state.installed) {
      setupDir.value = res.state.ldplayerDir;
      toast.success(`Đã nhận diện LDPlayer (${res.state.instances.length} máy ảo)`);
    } else {
      toast.info('Chưa tìm thấy LDPlayer trên máy tính.');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    setupBusy.value = false;
  }
}

async function saveSettings(): Promise<void> {
  if (!draft.value || settingsSaving.value) return;
  settingsSaving.value = true;
  try {
    const res = await pcEmulatorApi.updateSettings(browserStore.conn, draft.value);
    emuState.value = res.state;
    draft.value = { ...res.settings };
    toast.success('Đã lưu cài đặt giả lập Android');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    settingsSaving.value = false;
  }
}

async function launchVm(inst: PcEmulatorInstance): Promise<void> {
  busyIdx.value = inst.index;
  try {
    await pcEmulatorApi.launch(browserStore.conn, inst.index);
    toast.success(`Đang bật "${inst.name}"...`);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyIdx.value = null;
  }
}

async function launchSelected(): Promise<void> {
  const targets = selected.value.length ? selected.value : [];
  if (!targets.length) return;
  for (const idx of targets) {
    try {
      await pcEmulatorApi.launch(browserStore.conn, idx);
    } catch (err) {
      toast.error(`Máy #${idx}: ${(err as Error).message}`);
    }
  }
  toast.success(`Đã gửi lệnh bật ${targets.length} máy ảo`);
  await refresh(true);
}

async function quitVm(inst: PcEmulatorInstance): Promise<void> {
  busyIdx.value = inst.index;
  try {
    await pcEmulatorApi.quit(browserStore.conn, inst.index);
    toast.success(`Đã tắt "${inst.name}"`);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyIdx.value = null;
  }
}

async function rebootVm(inst: PcEmulatorInstance): Promise<void> {
  busyIdx.value = inst.index;
  try {
    await pcEmulatorApi.reboot(browserStore.conn, inst.index);
    toast.info(`Đang khởi động lại "${inst.name}"`);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyIdx.value = null;
  }
}

async function applyProxyNow(inst: PcEmulatorInstance): Promise<void> {
  busyIdx.value = inst.index;
  try {
    const res = await pcEmulatorApi.applyProxy(browserStore.conn, inst.index);
    toast.success(res.enabled ? `Đã gắn Proxy (${res.summary})` : 'Đã gỡ Proxy, dùng mạng trực tiếp');
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyIdx.value = null;
  }
}

async function randomizeDevice(inst: PcEmulatorInstance): Promise<void> {
  busyIdx.value = inst.index;
  try {
    const res = await pcEmulatorApi.randomizeDevice(browserStore.conn, inst.index);
    toast.success(`Đã đổi sang ${res.device.manufacturer} ${res.device.model} · IMEI ${res.device.imei}`);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyIdx.value = null;
  }
}

async function removeVm(inst: PcEmulatorInstance): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xóa máy ảo "${inst.name}"?`,
    message: 'Toàn bộ app và dữ liệu bên trong máy ảo Android này trên LDPlayer sẽ bị xóa vĩnh viễn.',
    confirmText: 'Xóa vĩnh viễn',
    variant: 'danger',
  });
  if (!ok) return;
  busyIdx.value = inst.index;
  try {
    await pcEmulatorApi.removeInstance(browserStore.conn, inst.index);
    toast.success(`Đã xóa "${inst.name}"`);
    await Promise.all([refresh(true), browserStore.refresh(true)]);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyIdx.value = null;
  }
}

async function toggleEnabled(inst: PcEmulatorInstance, enabled: boolean): Promise<void> {
  try {
    await pcEmulatorApi.updateInstance(browserStore.conn, inst.index, { enabled });
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function startSurf(indices?: number[]): Promise<void> {
  try {
    const res = await pcEmulatorApi.startRun(browserStore.conn, indices);
    if (res.queued > 0) toast.success(`Đã xếp ${res.queued} máy ảo vào hàng đợi tự lướt`);
    else toast.info(res.skipped.length ? `Bỏ qua: ${res.skipped.join(', ')}` : 'Không có máy ảo nào để chạy');
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function stopSingle(inst: PcEmulatorInstance): Promise<void> {
  try {
    await pcEmulatorApi.stopSurf(browserStore.conn, inst.index);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function sortWindows(): Promise<void> {
  try {
    await pcEmulatorApi.sortWindows(browserStore.conn);
    toast.success('Đã sắp xếp gọn các cửa sổ LDPlayer trên màn hình PC');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function quitAll(): Promise<void> {
  const ok = await confirmModal.ask({
    title: 'Tắt tất cả máy ảo Android?',
    message: 'Dừng mọi lượt lướt và tắt toàn bộ cửa sổ LDPlayer đang mở để giải phóng RAM.',
    confirmText: 'Tắt hết',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await pcEmulatorApi.quitAll(browserStore.conn);
    toast.success('Đã tắt tất cả máy ảo Android');
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function openApkDialog(inst: PcEmulatorInstance): void {
  apkTarget.value = inst;
  apkPath.value = '';
  apkFile.value = null;
  apkErr.value = '';
}

function onApkFileChange(e: Event): void {
  const f = (e.target as HTMLInputElement).files?.[0] || null;
  apkFile.value = f;
}

async function submitApk(): Promise<void> {
  if (!apkTarget.value || apkBusy.value) return;
  if (!apkFile.value && !apkPath.value.trim()) {
    apkErr.value = 'Hãy chọn tệp .apk hoặc dán đường dẫn tệp APK trên máy tính.';
    return;
  }
  apkBusy.value = true;
  apkErr.value = '';
  try {
    if (apkFile.value) {
      await pcEmulatorApi.uploadApk(browserStore.conn, apkTarget.value.index, apkFile.value);
    } else {
      await pcEmulatorApi.installApkPath(browserStore.conn, apkTarget.value.index, apkPath.value.trim());
    }
    toast.success(`Đã cài APK vào "${apkTarget.value.name}"`);
    apkTarget.value = null;
  } catch (err) {
    apkErr.value = (err as Error).message || 'Cài APK thất bại.';
  } finally {
    apkBusy.value = false;
  }
}
</script>

<template>
  <div class="space-y-3.5">
    <!-- Trạm PC cần khởi động lại để nhận module Giả lập -->
    <div v-if="outdated" class="pcard space-y-2 border border-amber-500/30 bg-amber-500/8">
      <div class="flex items-start gap-2.5">
        <AlertTriangle class="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        <div class="space-y-1 text-sm">
          <h3 class="font-bold text-white">Cần khởi động lại Trạm PC để bật Giả lập Android</h3>
          <p class="text-xs text-slate-300">{{ error }}</p>
          <button type="button" class="pbtn mt-2 text-xs" @click="refresh(false)">
            <RefreshCw class="h-3.5 w-3.5" />
            Kiểm tra lại
          </button>
        </div>
      </div>
    </div>

    <!-- Đang tải lần đầu -->
    <div v-else-if="loading && !emuState" class="pcard py-12 text-center text-sm text-[#93a3b4]">
      <Loader2 class="mx-auto mb-2 h-6 w-6 animate-spin text-(--chat-accent)" />
      Đang kiểm tra LDPlayer và ADB trên máy tính...
    </div>

    <template v-else-if="emuState">
      <!-- Chưa cài hoặc chưa tìm thấy LDPlayer -->
      <div v-if="!emuState.installed" class="pcard space-y-4">
        <div class="flex flex-wrap items-start gap-3">
          <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-300">
            <Smartphone class="h-6 w-6" />
          </div>
          <div class="min-w-0 flex-1 space-y-1">
            <h2 class="text-[16px] font-bold text-white">Chưa tìm thấy LDPlayer trên máy tính</h2>
            <p class="text-[13px] text-[#93a3b4]">
              Tính năng <strong>Giả lập Android</strong> điều khiển trực tiếp <strong>LDPlayer 9</strong>
              (tạo nhiều máy ảo, đổi Model/IMEI, gắn Proxy từ Kho Proxy, cài APK, xem màn hình từ xa và
              tự vuốt lướt Facebook / TikTok / Zalo / Shopee).
            </p>
            <p class="text-xs" :class="emuState.adbAvailable ? 'text-emerald-300' : 'text-amber-300'">
              ADB trên máy tính: {{ emuState.adbAvailable ? `Đã sẵn sàng (${emuState.adbPath})` : 'Sẽ tự dùng ADB đi kèm khi cài LDPlayer' }}
            </p>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-3 rounded-xl bg-[#0e1621] p-3.5 sm:grid-cols-2">
          <div class="space-y-2">
            <p class="text-xs font-semibold text-white">Bước 1: Cài LDPlayer 9 (nếu máy chưa có)</p>
            <p class="text-xs text-[#93a3b4]">
              Tải bản chính chủ rồi cài mặc định vào <code>C:\LDPlayer\LDPlayer9</code>, sau đó bấm <strong>Quét lại</strong>.
            </p>
            <div class="flex flex-wrap gap-2">
              <a
                href="https://www.ldplayer.net/"
                target="_blank"
                rel="noopener noreferrer"
                class="pbtn is-main text-xs"
              >
                <Download class="h-3.5 w-3.5" />
                Tải LDPlayer 9
                <ExternalLink class="h-3 w-3 opacity-80" />
              </a>
              <button type="button" class="pbtn text-xs" :disabled="setupBusy" @click="redetect">
                <RefreshCw class="h-3.5 w-3.5" :class="setupBusy && 'animate-spin'" />
                Quét lại tự động
              </button>
            </div>
          </div>

          <div class="space-y-2">
            <p class="text-xs font-semibold text-white">Hoặc nhập thư mục cài LDPlayer sẵn có</p>
            <form class="flex gap-2" @submit.prevent="saveSetupDir">
              <input
                v-model="setupDir"
                type="text"
                class="field !py-1.5 text-xs"
                placeholder="VD: C:\LDPlayer\LDPlayer9"
              />
              <button type="submit" class="pbtn text-xs" :disabled="setupBusy || !setupDir.trim()">
                <Check class="h-3.5 w-3.5" />
                Lưu
              </button>
            </form>
            <p class="text-[11.5px] text-[#93a3b4]">
              Mẹo: Nên bật <strong>VT-x / SVM</strong> trong BIOS để giả lập chạy mượt; máy
              {{ browserStore.state?.system.totalRamGb || 16 }} GB RAM khuyên chạy đồng thời
              <strong>{{ emuState.recommendedConcurrency }} máy ảo</strong>.
            </p>
          </div>
        </div>
      </div>

      <!-- Đã nhận diện LDPlayer -->
      <template v-else>
        <!-- Thống kê nhanh -->
        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div class="pcard !py-3">
            <p class="text-xs text-[#93a3b4]">Tổng máy ảo</p>
            <p class="mt-0.5 text-xl font-bold text-white tabular-nums">{{ instances.length }}</p>
          </div>
          <div class="pcard !py-3">
            <p class="text-xs text-[#93a3b4]">Đang chạy</p>
            <p class="mt-0.5 text-xl font-bold text-emerald-300 tabular-nums">{{ runningCount }}</p>
          </div>
          <div class="pcard !py-3">
            <p class="text-xs text-[#93a3b4]">Đang tự lướt</p>
            <p class="mt-0.5 text-xl font-bold text-sky-300 tabular-nums">
              {{ surfingCount }}<span v-if="queuedCount" class="text-xs font-normal text-[#93a3b4]"> (+{{ queuedCount }} chờ)</span>
            </p>
          </div>
          <div class="pcard !py-3">
            <p class="text-xs text-[#93a3b4]">Chạy song song</p>
            <p class="mt-0.5 text-xl font-bold text-white tabular-nums">
              {{ emuState.settings.concurrency }}
              <span class="text-xs font-normal text-[#93a3b4]">(gợi ý {{ emuState.recommendedConcurrency }})</span>
            </p>
          </div>
        </div>

        <!-- Thanh công cụ chính -->
        <div class="pcard space-y-3">
          <div class="flex flex-wrap items-center gap-2">
            <div class="relative min-w-44 flex-1">
              <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7f8fa0]" />
              <input
                v-model="search"
                type="search"
                class="field !pl-9 !py-1.5 text-sm"
                placeholder="Tìm tên máy ảo, model, proxy, ứng dụng..."
              />
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                class="chip"
                :class="groupFilter === 'all' && 'is-on'"
                @click="groupFilter = 'all'"
              >
                Tất cả ({{ instances.length }})
              </button>
              <button
                v-for="g in allGroups"
                :key="g"
                type="button"
                class="chip"
                :class="groupFilter === g && 'is-on'"
                @click="groupFilter = g"
              >
                {{ g }}
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 border-t border-white/6 pt-3">
            <button type="button" class="pbtn" :disabled="!filtered.length" @click="toggleAll">
              {{ selected.length && selected.length === filtered.length ? 'Bỏ chọn' : 'Chọn hết' }}
            </button>

            <button
              type="button"
              class="pbtn is-main"
              :disabled="!instances.length"
              @click="startSurf(selected.length ? selected : undefined)"
            >
              <Play class="h-4 w-4" />
              {{ selected.length ? `Lướt ${selected.length} máy chọn` : 'Chạy lướt tất cả' }}
            </button>

            <button
              v-if="selected.length"
              type="button"
              class="pbtn"
              @click="launchSelected"
            >
              <Power class="h-4 w-4" />
              Bật {{ selected.length }} máy
            </button>

            <button
              v-if="isRunnerBusy"
              type="button"
              class="pbtn"
              @click="paused ? pcEmulatorApi.resumeRun(browserStore.conn).then(() => refresh(true)) : pcEmulatorApi.pauseRun(browserStore.conn).then(() => refresh(true))"
            >
              <Play v-if="paused" class="h-4 w-4" />
              <Pause v-else class="h-4 w-4" />
              {{ paused ? 'Tiếp tục' : 'Tạm dừng' }}
            </button>

            <button
              v-if="isRunnerBusy"
              type="button"
              class="pbtn is-bad"
              @click="pcEmulatorApi.stopRun(browserStore.conn).then(() => refresh(true))"
            >
              <Square class="h-4 w-4" />
              Dừng lướt
            </button>

            <button
              v-if="runningCount > 0"
              type="button"
              class="pbtn"
              title="Sắp xếp gọn các cửa sổ LDPlayer trên màn hình PC"
              @click="sortWindows"
            >
              <LayoutGrid class="h-4 w-4" />
              Xếp cửa sổ
            </button>

            <button
              v-if="runningCount > 0"
              type="button"
              class="pbtn text-[#ffb4a8]"
              @click="quitAll"
            >
              <PowerOff class="h-4 w-4" />
              Tắt hết
            </button>

            <div class="flex flex-wrap items-center gap-2 sm:ml-auto">
              <button
                type="button"
                class="pbtn"
                :class="settingsOpen && 'ring-1 ring-(--chat-accent)'"
                @click="settingsOpen = !settingsOpen"
              >
                <Settings2 class="h-4 w-4" />
                Kịch bản & Cài đặt
              </button>
              <button
                type="button"
                class="pbtn is-main"
                @click="editDialog = { mode: 'create', instance: null }"
              >
                <Plus class="h-4 w-4" />
                Tạo máy ảo mới
              </button>
            </div>
          </div>
        </div>

        <!-- Khung Cài đặt kịch bản tự lướt & đường dẫn (thu gọn) -->
        <div v-if="settingsOpen && draft" class="pcard space-y-4">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h3 class="text-[15px] font-bold text-white">Kịch bản tự vuốt lướt & Đường dẫn LDPlayer</h3>
              <p class="text-xs text-[#93a3b4]">
                Áp dụng cho tất cả máy ảo Android khi chạy lướt tự động hoặc hẹn giờ.
              </p>
            </div>
            <button type="button" class="pbtn is-main" :disabled="settingsSaving" @click="saveSettings">
              <Loader2 v-if="settingsSaving" class="h-4 w-4 animate-spin" />
              <Check v-else class="h-4 w-4" />
              Lưu cài đặt
            </button>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label class="block text-xs text-[#93a3b4]">Số máy ảo chạy song song</label>
              <input v-model.number="draft.concurrency" type="number" min="1" max="12" class="field mt-1 text-sm" />
            </div>
            <div>
              <label class="block text-xs text-[#93a3b4]">Thời gian lướt mỗi máy (phút: từ – đến)</label>
              <div class="mt-1 grid grid-cols-2 gap-2">
                <input v-model.number="draft.minMinutes" type="number" min="1" max="60" class="field text-sm" />
                <input v-model.number="draft.maxMinutes" type="number" min="1" max="90" class="field text-sm" />
              </div>
            </div>
            <div>
              <label class="block text-xs text-[#93a3b4]">Nghỉ xem bài giữa các lần vuốt (giây: từ – đến)</label>
              <div class="mt-1 grid grid-cols-2 gap-2">
                <input v-model.number="draft.swipePauseMinSec" type="number" min="2" max="60" class="field text-sm" />
                <input v-model.number="draft.swipePauseMaxSec" type="number" min="2" max="120" class="field text-sm" />
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3">
              <div>
                <p class="text-[13px] font-semibold text-white">Tự mở máy ảo khi chạy lướt</p>
                <p class="text-xs text-[#93a3b4]">Tự bật máy đang tắt, chờ vào Android và áp Proxy rồi mới lướt.</p>
              </div>
              <SwitchToggle v-model="draft.autoBootOnRun" label="Tự mở máy khi lướt" />
            </div>
            <div class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3">
              <div>
                <p class="text-[13px] font-semibold text-white">Tự tắt máy ảo sau khi lướt xong</p>
                <p class="text-xs text-[#93a3b4]">Giải phóng RAM tự động để chạy luân phiên được nhiều máy hơn.</p>
              </div>
              <SwitchToggle v-model="draft.autoQuitAfterRun" label="Tự tắt máy sau khi lướt" />
            </div>
            <div class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3">
              <div>
                <p class="text-[13px] font-semibold text-white">Tương tác nhẹ (chạm xem / thả tim)</p>
                <p class="text-xs text-[#93a3b4]">
                  Tối đa
                  <input
                    v-model.number="draft.maxInteractionsPerSession"
                    type="number"
                    min="0"
                    max="20"
                    class="mx-1 inline-block w-14 rounded-md border border-white/15 bg-[#17212b] px-1.5 py-0.5 text-center text-xs text-white"
                  />
                  lần/lượt (mặc định tắt cho an toàn).
                </p>
              </div>
              <SwitchToggle v-model="draft.tapInteractionEnabled" label="Bật tương tác nhẹ" />
            </div>
            <div class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3">
              <div>
                <p class="text-[13px] font-semibold text-white">Tự động chạy theo lịch trong ngày</p>
                <p class="text-xs text-[#93a3b4]">
                  Từ {{ draft.scheduleStartHour }}h đến {{ draft.scheduleEndHour }}h, lặp mỗi {{ draft.repeatEveryHours }} tiếng.
                </p>
              </div>
              <SwitchToggle v-model="draft.autoScheduleEnabled" label="Tự động chạy theo lịch" />
            </div>
          </div>

          <div v-if="draft.autoScheduleEnabled" class="grid grid-cols-3 gap-2.5">
            <div>
              <label class="block text-xs text-[#93a3b4]">Giờ bắt đầu (VN)</label>
              <input v-model.number="draft.scheduleStartHour" type="number" min="0" max="23" class="field mt-1 text-sm" />
            </div>
            <div>
              <label class="block text-xs text-[#93a3b4]">Giờ kết thúc (VN)</label>
              <input v-model.number="draft.scheduleEndHour" type="number" min="1" max="24" class="field mt-1 text-sm" />
            </div>
            <div>
              <label class="block text-xs text-[#93a3b4]">Lặp lại mỗi (tiếng)</label>
              <input v-model.number="draft.repeatEveryHours" type="number" min="1" max="48" class="field mt-1 text-sm" />
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2.5 border-t border-white/6 pt-3 sm:grid-cols-2">
            <div>
              <label class="flex items-center gap-1 text-xs text-[#93a3b4]">
                <FolderCog class="h-3.5 w-3.5" />
                Thư mục cài LDPlayer (để trống = tự dò)
              </label>
              <input
                v-model="draft.ldplayerDir"
                type="text"
                class="field mt-1 font-mono text-xs"
                :placeholder="emuState.ldplayerDir || 'C:\\LDPlayer\\LDPlayer9'"
              />
            </div>
            <div>
              <label class="block text-xs text-[#93a3b4]">Đường dẫn adb.exe (để trống = tự dò)</label>
              <input
                v-model="draft.adbPath"
                type="text"
                class="field mt-1 font-mono text-xs"
                :placeholder="emuState.adbPath || 'Tự động dùng adb của LDPlayer hoặc hệ thống'"
              />
            </div>
          </div>
        </div>

        <!-- Danh sách máy ảo Android -->
        <div v-if="!filtered.length" class="pcard py-10 text-center">
          <Smartphone class="mx-auto h-10 w-10 text-slate-500" />
          <h3 class="mt-3 text-[15px] font-bold text-white">
            {{ instances.length === 0 ? 'Chưa có máy ảo Android nào' : 'Không thấy máy ảo khớp bộ lọc' }}
          </h3>
          <p class="mx-auto mt-1 max-w-md text-[13px] text-[#93a3b4]">
            Bấm <strong>Tạo máy ảo mới</strong> để khởi tạo điện thoại Android với Model, IMEI, độ phân giải và Proxy riêng.
          </p>
        </div>

        <div v-else class="grid grid-cols-1 gap-3">
          <article
            v-for="inst in filtered"
            :key="inst.index"
            class="pcard transition"
            :class="selectedSet.has(inst.index) && 'ring-1 ring-(--chat-accent)'"
          >
            <div class="flex flex-wrap items-start gap-3">
              <button
                type="button"
                class="mt-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-md border transition"
                :class="
                  selectedSet.has(inst.index)
                    ? 'border-(--chat-main) bg-(--chat-main) text-white'
                    : 'border-slate-600 bg-[#0e1621] text-transparent hover:border-slate-400'
                "
                :aria-label="`Chọn ${inst.name}`"
                @click="togglePick(inst.index)"
              >
                <Check class="h-3.5 w-3.5" />
              </button>

              <div class="min-w-0 flex-1 space-y-1.5">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="truncate text-[15px] font-bold text-white">{{ inst.name }}</h3>
                  <span class="rounded-md bg-white/6 px-1.5 py-0.5 font-mono text-[11px] text-[#93a3b4]">
                    #{{ inst.index }}
                  </span>
                  <span class="rounded-md bg-white/8 px-2 py-0.5 text-[11.5px] font-semibold text-sky-200">
                    {{ inst.group }}
                  </span>
                  <span class="rounded-md bg-indigo-500/15 px-2 py-0.5 text-[11.5px] font-semibold text-indigo-200">
                    App: {{ appLabel(inst.targetApp) }}
                  </span>
                  <span
                    class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                    :class="STATUS_META[inst.status].cls"
                  >
                    <Loader2
                      v-if="inst.status === 'surfing' || inst.status === 'booting'"
                      class="h-3 w-3 animate-spin"
                    />
                    {{ STATUS_META[inst.status].label }}
                  </span>
                </div>

                <p v-if="inst.note" class="text-[13px] text-[#b7c4d1]">{{ inst.note }}</p>

                <div class="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-[#93a3b4]">
                  <span class="inline-flex items-center gap-1">
                    <Cpu class="h-3.5 w-3.5 text-sky-300/80" />
                    {{ inst.device.manufacturer }} {{ inst.device.model }} · {{ inst.width }}×{{ inst.height }} · {{ inst.device.cpu }} CPU · {{ Math.round((inst.device.memoryMb / 1024) * 10) / 10 }}GB
                  </span>
                  <span v-if="inst.device.imei" class="font-mono text-[11.5px]">
                    IMEI {{ inst.device.imei }}
                  </span>
                  <span class="inline-flex items-center gap-1">
                    <Globe class="h-3.5 w-3.5" :class="inst.proxyEnabled ? 'text-sky-300' : 'opacity-50'" />
                    <template v-if="inst.proxyEnabled">
                      <strong v-if="inst.proxyName" class="text-slate-200">{{ inst.proxyName }}</strong>
                      <span v-if="inst.proxyName"> ({{ inst.proxySummary }})</span>
                      <span v-else>{{ inst.proxySummary }}</span>
                      <span v-if="inst.proxyBridgeActive" class="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] text-emerald-300">
                        Đang nối
                      </span>
                    </template>
                    <template v-else>Mạng máy tính</template>
                  </span>
                  <span>Hôm nay: <strong class="text-slate-200">{{ inst.todaySessions }}</strong> lượt</span>
                  <span v-if="inst.lastSurfedAt">Lướt cuối: {{ formatRelativeTime(inst.lastSurfedAt) }}</span>
                </div>

                <!-- Tiến trình tự lướt trực tiếp -->
                <div v-if="inst.live" class="mt-2 rounded-xl bg-[#0e1621] p-2.5 text-xs text-slate-200">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-medium text-sky-300">{{ inst.live.currentAction }}</span>
                    <span class="tabular-nums text-[#93a3b4]">
                      {{ fmtDuration(inst.live.elapsedSec) }} / {{ fmtDuration(inst.live.targetSec) }}
                    </span>
                  </div>
                  <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div
                      class="h-full rounded-full bg-(--chat-main) transition-all duration-500"
                      :style="{ width: `${progressPct(inst)}%` }"
                    />
                  </div>
                  <div class="mt-1.5 flex flex-wrap gap-3 text-[11.5px] text-[#93a3b4]">
                    <span>Vuốt: {{ inst.live.swipeCount }}</span>
                    <span v-if="inst.live.interactionsDone">Tương tác: {{ inst.live.interactionsDone }}</span>
                  </div>
                </div>

                <p v-if="inst.lastError" class="text-xs text-[#ffb4a8]">{{ inst.lastError }}</p>
              </div>

              <div class="flex items-center gap-2">
                <span class="text-xs text-[#93a3b4]">Tự động</span>
                <SwitchToggle
                  :model-value="inst.enabled"
                  :label="`Bật tự động cho ${inst.name}`"
                  small
                  @update:model-value="(v) => toggleEnabled(inst, v)"
                />
              </div>
            </div>

            <!-- Hàng nút thao tác -->
            <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-white/6 pt-3">
              <button
                v-if="!inst.running"
                type="button"
                class="pbtn is-main"
                :disabled="busyIdx === inst.index"
                @click="launchVm(inst)"
              >
                <Loader2 v-if="busyIdx === inst.index" class="h-4 w-4 animate-spin" />
                <Power v-else class="h-4 w-4" />
                Bật máy ảo
              </button>
              <button
                v-else
                type="button"
                class="pbtn is-bad"
                :disabled="busyIdx === inst.index"
                @click="quitVm(inst)"
              >
                <PowerOff class="h-4 w-4" />
                Tắt máy
              </button>

              <button
                v-if="inst.status === 'surfing' || inst.status === 'queued'"
                type="button"
                class="pbtn"
                @click="stopSingle(inst)"
              >
                <Square class="h-4 w-4" />
                Dừng lướt
              </button>
              <button
                v-else
                type="button"
                class="pbtn"
                :disabled="busyIdx === inst.index"
                @click="startSurf([inst.index])"
              >
                <Play class="h-4 w-4" />
                Lướt ngay
              </button>

              <button
                v-if="inst.inAndroid"
                type="button"
                class="pbtn"
                title="Xem màn hình trực tiếp và chạm điều khiển từ xa"
                @click="screenInstance = inst"
              >
                <MonitorSmartphone class="h-4 w-4" />
                Màn hình
              </button>

              <button
                v-if="inst.inAndroid"
                type="button"
                class="pbtn"
                :disabled="busyIdx === inst.index"
                title="Gắn hoặc gỡ Proxy ngay lên máy ảo đang chạy"
                @click="applyProxyNow(inst)"
              >
                <Globe class="h-4 w-4" />
                Áp Proxy
              </button>

              <button
                v-if="inst.inAndroid"
                type="button"
                class="pbtn"
                title="Cài tệp .apk (Facebook, TikTok, Zalo...) vào máy ảo"
                @click="openApkDialog(inst)"
              >
                <PackagePlus class="h-4 w-4" />
                Cài APK
              </button>

              <button
                v-if="!inst.running"
                type="button"
                class="pbtn"
                :disabled="busyIdx === inst.index"
                title="Đổi ngẫu nhiên hãng, model, IMEI, Android ID và MAC"
                @click="randomizeDevice(inst)"
              >
                <Shuffle class="h-4 w-4" />
                Đổi thiết bị
              </button>

              <button
                v-if="!inst.running"
                type="button"
                class="pbtn"
                title="Nhân bản thành máy ảo mới giữ nguyên app đã cài"
                @click="editDialog = { mode: 'clone', instance: inst }"
              >
                <Copy class="h-4 w-4" />
                Nhân bản
              </button>

              <div class="ml-auto flex items-center gap-1.5">
                <button
                  v-if="inst.running"
                  type="button"
                  class="icon-btn"
                  title="Khởi động lại máy ảo"
                  :disabled="busyIdx === inst.index"
                  @click="rebootVm(inst)"
                >
                  <RotateCcw class="h-4 w-4" />
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  title="Sửa cấu hình & Proxy"
                  @click="editDialog = { mode: 'edit', instance: inst }"
                >
                  <Pencil class="h-4 w-4" />
                </button>
                <button
                  type="button"
                  class="icon-btn text-[#ffb4a8]"
                  title="Xóa máy ảo"
                  :disabled="inst.running || busyIdx === inst.index"
                  @click="removeVm(inst)"
                >
                  <Trash2 class="h-4 w-4" />
                </button>
              </div>
            </div>
          </article>
        </div>
      </template>

      <!-- Thiết bị điện thoại Android thật đang cắm ADB (nếu có) -->
      <div v-if="emuState.externalDevices.length" class="pcard space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <h3 class="flex items-center gap-2 text-[14.5px] font-bold text-white">
            <Smartphone class="h-4 w-4 text-emerald-400" />
            Điện thoại Android thật đang nối ADB ({{ emuState.externalDevices.length }})
          </h3>
        </div>
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div
            v-for="dev in emuState.externalDevices"
            :key="dev.serial"
            class="flex items-center justify-between rounded-xl bg-[#0e1621] px-3 py-2 text-xs"
          >
            <div>
              <strong class="text-white">{{ dev.model || dev.product || 'Android' }}</strong>
              <p class="font-mono text-[11px] text-[#93a3b4]">{{ dev.serial }}</p>
            </div>
            <span
              class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
              :class="
                dev.state === 'device'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-200'
              "
            >
              {{ dev.state === 'device' ? 'Sẵn sàng' : dev.state }}
            </span>
          </div>
        </div>
      </div>
    </template>

    <!-- Hộp thoại Tạo / Nhân bản / Sửa máy ảo -->
    <PcEmulatorEditDialog
      v-if="editDialog && emuState"
      :mode="editDialog.mode"
      :emu-state="emuState"
      :instance="editDialog.instance"
      @close="editDialog = null"
      @saved="
        () => {
          void refresh(true);
          void browserStore.refresh(true);
        }
      "
    />

    <!-- Hộp thoại Xem màn hình & điều khiển từ xa -->
    <PcEmulatorScreenDialog
      v-if="screenInstance && emuState"
      :instance="screenInstance"
      :apps="emuState.presets.apps"
      @close="screenInstance = null"
    />

    <!-- Hộp thoại Cài tệp APK -->
    <PageDialog
      v-if="apkTarget"
      :title="`Cài tệp APK cho ${apkTarget.name}`"
      sub="Chọn tệp .apk tải lên từ máy hoặc dán đường dẫn có sẵn trên PC"
      @close="!apkBusy && (apkTarget = null)"
    >
      <form class="space-y-3.5" @submit.prevent="submitApk">
        <div>
          <label class="block text-xs font-semibold text-[#93a3b4]">Chọn tệp .apk từ thiết bị đang mở web</label>
          <input
            type="file"
            accept=".apk"
            class="field mt-1 text-xs"
            :disabled="apkBusy"
            @change="onApkFileChange"
          />
          <p v-if="apkFile" class="mt-1 text-xs text-emerald-300">
            Đã chọn: {{ apkFile.name }} ({{ (apkFile.size / 1024 / 1024).toFixed(1) }} MB)
          </p>
        </div>

        <div class="text-center text-xs text-[#7f8fa0]">— hoặc —</div>

        <div>
          <label class="block text-xs font-semibold text-[#93a3b4]">Dán đường dẫn tệp .apk có sẵn trên máy PC</label>
          <input
            v-model="apkPath"
            type="text"
            class="field mt-1 font-mono text-xs"
            placeholder="VD: C:\Users\ADMIN\Downloads\facebook.apk"
            :disabled="apkBusy || Boolean(apkFile)"
          />
        </div>

        <p v-if="apkErr" class="rounded-xl bg-rose-500/12 p-2.5 text-xs text-rose-200">{{ apkErr }}</p>

        <div class="flex justify-end gap-2">
          <button type="button" class="pbtn" :disabled="apkBusy" @click="apkTarget = null">Hủy</button>
          <button
            type="submit"
            class="pbtn is-main"
            :disabled="apkBusy || (!apkFile && !apkPath.trim())"
          >
            <Loader2 v-if="apkBusy" class="h-4 w-4 animate-spin" />
            <PackagePlus v-else class="h-4 w-4" />
            {{ apkBusy ? 'Đang cài APK...' : 'Cài vào máy ảo' }}
          </button>
        </div>
      </form>
    </PageDialog>
  </div>
</template>
