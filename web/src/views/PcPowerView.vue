<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  Check,
  Cpu,
  KeyRound,
  Loader2,
  Monitor,
  Moon,
  Power,
  RefreshCw,
  Settings2,
  Wifi,
  Zap,
} from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import PageWide from '@/components/page/PageWide.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { DEFAULT_PC_BROWSER_URL, pcBrowserApi } from '@/utils/pcBrowserApi';
import {
  pcPowerApi,
  PcPowerOutdatedError,
  type WorkerPcPowerConfig,
} from '@/utils/pcPowerApi';

const store = usePcBrowserStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

onMounted(() => {
  store.setViewing(true);
  void loadPowerConfig();
});
onBeforeUnmount(() => store.setViewing(false));

// ---- Trạng thái Wake-on-LAN từ điện thoại Realme C55 ----
const powerState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
const powerConfig = ref<WorkerPcPowerConfig | null>(null);
const lanBroadcasts = ref<string[]>([]);
const powerError = ref('');

const formMac = ref('');
const formName = ref('Máy tính Windows');
const formBroadcast = ref('');
const savingMac = ref(false);
const actionBusy = ref(false);
const wakingUntil = ref(0);
let autoSynced = false;

async function loadPowerConfig(): Promise<void> {
  try {
    const res = await pcPowerApi.get();
    powerState.value = 'ready';
    powerConfig.value = res.config;
    lanBroadcasts.value = res.lanBroadcasts || [];
    powerError.value = '';
    if (res.config) {
      formMac.value = res.config.mac;
      formName.value = res.config.name || 'Máy tính Windows';
      formBroadcast.value = res.config.broadcast || '';
    }
    void maybeAutoSyncMac();
  } catch (err) {
    if (err instanceof PcPowerOutdatedError) {
      powerState.value = 'outdated';
      powerError.value = err.message;
    } else {
      powerState.value = 'error';
      powerError.value = (err as Error).message;
    }
  }
}

async function maybeAutoSyncMac(): Promise<void> {
  if (autoSynced || powerState.value !== 'ready') return;
  const mac = store.state?.system.mac;
  if (!mac) return;
  if (powerConfig.value?.mac === mac) {
    autoSynced = true;
    return;
  }
  autoSynced = true;
  try {
    const res = await pcPowerApi.save({
      mac,
      name: store.state?.system.hostname || 'Máy tính Windows',
      broadcast: powerConfig.value?.broadcast || '',
    });
    powerConfig.value = res.config;
    formMac.value = res.config.mac;
    formName.value = res.config.name;
  } catch {
    autoSynced = false;
  }
}

watch(
  () => store.state?.system.mac,
  (mac) => {
    if (mac) void maybeAutoSyncMac();
  }
);

watch(
  () => store.status,
  (s) => {
    if (s === 'online' && wakingUntil.value > Date.now()) {
      wakingUntil.value = 0;
      toast.success('Máy tính đã bật lên và kết nối sẵn sàng!');
    }
  }
);

async function refreshAll(): Promise<void> {
  await Promise.all([store.refresh(false), loadPowerConfig()]);
}

async function saveMacConfig(): Promise<void> {
  if (!formMac.value.trim()) {
    toast.error('Hãy nhập địa chỉ MAC của cổng mạng LAN (VD: 9C:6B:00:25:97:56).');
    return;
  }
  savingMac.value = true;
  try {
    const res = await pcPowerApi.save({
      mac: formMac.value.trim(),
      name: formName.value.trim() || 'Máy tính Windows',
      broadcast: formBroadcast.value.trim(),
    });
    powerConfig.value = res.config;
    formMac.value = res.config.mac;
    toast.success(`Đã lưu MAC ${res.config.mac} vào điện thoại`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingMac.value = false;
  }
}

async function wakePc(): Promise<void> {
  if (powerState.value === 'outdated') {
    toast.error('Cần cài gói v95 lên điện thoại Realme C55 trước khi dùng nút Bật máy.');
    return;
  }
  if (!powerConfig.value?.mac && !formMac.value.trim()) {
    toast.error('Chưa có địa chỉ MAC máy tính. Hãy nhập MAC bên dưới rồi bấm Lưu.');
    return;
  }
  actionBusy.value = true;
  try {
    const res = await pcPowerApi.wake(
      powerConfig.value?.mac ? undefined : { mac: formMac.value.trim() }
    );
    wakingUntil.value = Date.now() + 65_000;
    toast.success(`Đã gửi tín hiệu bật máy tới ${res.mac} — chờ khoảng 15–30 giây nhé!`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    actionBusy.value = false;
  }
}

async function sleepPc(): Promise<void> {
  const ok = await confirmModal.ask({
    title: 'Cho máy tính ngủ (Sleep)?',
    message:
      'Trạm PC sẽ đóng gọn các cửa sổ trình duyệt ảo (lưu sạch cookie/phiên) rồi đưa Windows vào chế độ ngủ êm. Lần sau bấm Bật máy sẽ thức dậy trong vài giây.',
    confirmText: 'Cho máy ngủ',
    variant: 'warning',
  });
  if (!ok) return;
  actionBusy.value = true;
  try {
    await pcBrowserApi.sleepPc(store.conn);
    toast.info('Đã gửi lệnh cho máy tính ngủ an toàn');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    actionBusy.value = false;
  }
}

async function shutdownPc(): Promise<void> {
  const ok = await confirmModal.ask({
    title: 'Tắt hẳn máy tính Windows?',
    message:
      'Trạm PC sẽ đóng gọn các cửa sổ trình duyệt ảo rồi tắt Windows lịch sự (y như Start → Shut down, đếm 5 giây, không sụp nguồn).',
    confirmText: 'Tắt máy an toàn',
    variant: 'danger',
  });
  if (!ok) return;
  actionBusy.value = true;
  try {
    await pcBrowserApi.shutdownPc(store.conn);
    toast.info('Đã gửi lệnh tắt máy an toàn (sau 5 giây)');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    actionBusy.value = false;
  }
}

// ---- Hộp thoại kết nối Trạm PC (dùng chung với trang Trình duyệt ảo) ----
const connOpen = ref(false);
const connUrl = ref(store.conn.url || DEFAULT_PC_BROWSER_URL);
const connToken = ref(store.conn.token || '');
const connBusy = ref(false);
const connErr = ref('');

function openConn(): void {
  connUrl.value = store.conn.url || DEFAULT_PC_BROWSER_URL;
  connToken.value = store.conn.token || '';
  connErr.value = '';
  connOpen.value = true;
}

async function saveConn(): Promise<void> {
  connBusy.value = true;
  connErr.value = '';
  try {
    const ok = await store.updateConnection({
      url: connUrl.value.trim() || DEFAULT_PC_BROWSER_URL,
      token: connToken.value.trim(),
    });
    if (ok) {
      connOpen.value = false;
      toast.success('Đã kết nối với máy tính');
    } else {
      connErr.value = store.error || 'Chưa kết nối được máy tính';
    }
  } finally {
    connBusy.value = false;
  }
}

const isOnline = computed(() => store.status === 'online' && Boolean(store.state));
const pcName = computed(
  () => store.state?.system.hostname || powerConfig.value?.name || 'Máy tính Windows'
);
const pageSub = computed(() => {
  if (isOnline.value && store.state) {
    return `${pcName.value} đang bật · RAM trống ${store.state.system.freeRamGb}/${store.state.system.totalRamGb} GB`;
  }
  if (store.status === 'needs_token') return 'Máy tính đang bật · Cần nhập mã kết nối';
  return 'Bật máy từ xa qua điện thoại · Ngủ / Tắt máy an toàn';
});
</script>

<template>
  <PageWide title="Tắt mở PC" :sub="pageSub">
    <template #actions>
      <button type="button" class="pbtn max-sm:px-2.5" title="Địa chỉ & Mã kết nối PC" @click="openConn">
        <Settings2 class="h-4 w-4" />
        <span class="hidden sm:inline">Kết nối PC</span>
      </button>
      <button
        type="button"
        class="icon-btn"
        title="Kiểm tra lại trạng thái"
        aria-label="Kiểm tra lại trạng thái"
        :disabled="store.loading"
        @click="refreshAll"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="store.loading ? 'animate-spin' : ''" />
      </button>
    </template>

    <div class="min-h-0 flex-1 overflow-y-auto px-3 py-4 lg:px-6 lg:py-5">
      <div class="max-w-3xl space-y-4">
        <!-- Thẻ trạng thái chính + nút điều khiển to, dễ bấm trên điện thoại -->
        <div class="pcard space-y-4">
          <div class="flex flex-wrap items-center gap-3.5">
            <div
              class="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl transition"
              :class="
                isOnline
                  ? 'bg-emerald-500/18 text-[#7ee0a0] ring-1 ring-emerald-400/30'
                  : store.status === 'needs_token'
                    ? 'bg-amber-500/18 text-[#ffc857] ring-1 ring-amber-400/30'
                    : 'bg-white/8 text-slate-400'
              "
            >
              <Monitor class="h-7 w-7" />
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="truncate text-lg font-bold text-white">{{ pcName }}</h2>
                <span
                  class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                  :class="
                    isOnline
                      ? 'bg-emerald-500/20 text-[#7ee0a0]'
                      : store.status === 'needs_token'
                        ? 'bg-amber-500/20 text-[#ffc857]'
                        : 'bg-white/10 text-slate-300'
                  "
                >
                  {{
                    isOnline
                      ? 'Đang bật'
                      : store.status === 'needs_token'
                        ? 'Đang bật (chưa nhập mã)'
                        : 'Đang tắt / Ngủ'
                  }}
                </span>
              </div>

              <div
                v-if="isOnline && store.state"
                class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#93a3b4]"
              >
                <span class="inline-flex items-center gap-1">
                  <Cpu class="h-3.5 w-3.5" />
                  RAM trống {{ store.state.system.freeRamGb }}/{{ store.state.system.totalRamGb }} GB
                </span>
                <span v-if="store.state.system.lanIp" class="inline-flex items-center gap-1">
                  <Wifi class="h-3.5 w-3.5" />
                  LAN {{ store.state.system.lanIp }}
                </span>
                <span v-if="store.activeCount + store.manualCount > 0" class="text-sky-300">
                  Đang mở {{ store.activeCount + store.manualCount }} trình duyệt ảo
                </span>
              </div>
              <p v-else class="mt-1 text-xs text-[#93a3b4]">
                {{
                  powerConfig?.mac
                    ? `Đã lưu MAC ${powerConfig.mac} trên điện thoại — sẵn sàng bật từ xa`
                    : 'Chưa lưu địa chỉ MAC máy tính vào điện thoại'
                }}
              </p>
            </div>
          </div>

          <!-- Đang chờ PC khởi động -->
          <div
            v-if="wakingUntil > Date.now() && !isOnline"
            class="flex items-center gap-2 rounded-xl bg-emerald-500/12 px-3.5 py-2.5 text-xs text-[#7ee0a0]"
          >
            <Loader2 class="h-4 w-4 shrink-0 animate-spin" />
            <span>
              Đã gửi tín hiệu bật máy tới <strong>{{ powerConfig?.mac || formMac }}</strong> — đang
              chờ Windows khởi động (~15–30 giây)...
            </span>
          </div>

          <!-- Cảnh báo nếu PC bật nhưng chưa nhập mã kết nối -->
          <div
            v-if="store.status === 'needs_token'"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/12 px-3.5 py-2.5 text-xs text-[#ffc857]"
          >
            <span>Máy tính đang bật nhưng thiết bị này chưa nhập Mã kết nối để điều khiển Ngủ / Tắt máy.</span>
            <button type="button" class="pbtn" @click="openConn">
              <KeyRound class="h-4 w-4" />
              Nhập mã kết nối
            </button>
          </div>

          <!-- Cụm nút điều khiển nguồn lớn -->
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <button
              type="button"
              class="flex min-h-[54px] cursor-pointer items-center justify-center gap-2 rounded-2xl px-4 text-sm font-bold transition disabled:cursor-default disabled:opacity-40"
              :class="
                !isOnline
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'bg-white/7 text-slate-300 hover:bg-white/12'
              "
              :disabled="actionBusy || isOnline || powerState === 'outdated'"
              @click="wakePc"
            >
              <Loader2 v-if="actionBusy && !isOnline" class="h-5 w-5 animate-spin" />
              <Zap v-else class="h-5 w-5" />
              Bật máy tính
            </button>

            <button
              type="button"
              class="flex min-h-[54px] cursor-pointer items-center justify-center gap-2 rounded-2xl bg-sky-500/20 px-4 text-sm font-bold text-sky-200 transition hover:bg-sky-500/30 disabled:cursor-default disabled:opacity-40"
              :disabled="actionBusy || !isOnline"
              @click="sleepPc"
            >
              <Moon class="h-5 w-5" />
              Cho máy ngủ (Sleep)
            </button>

            <button
              type="button"
              class="flex min-h-[54px] cursor-pointer items-center justify-center gap-2 rounded-2xl bg-rose-500/20 px-4 text-sm font-bold text-[#ffb4a8] transition hover:bg-rose-500/32 disabled:cursor-default disabled:opacity-40"
              :disabled="actionBusy || !isOnline"
              @click="shutdownPc"
            >
              <Power class="h-5 w-5" />
              Tắt máy hẳn
            </button>
          </div>

          <p class="text-xs leading-relaxed text-[#93a3b4]">
            • <strong>Cho máy ngủ (Sleep):</strong> Tắt quạt & màn hình, rất bền linh kiện, bấm
            <em>Bật máy tính</em> dậy trong 2–3 giây.<br />
            • <strong>Tắt máy hẳn:</strong> Đóng gọn trình duyệt rồi tắt Windows lịch sự (y như bấm
            <em>Start → Shut down</em>, không sụp nguồn).
          </p>
        </div>

        <!-- Khối cấu hình Wake-on-LAN trên điện thoại -->
        <div class="pcard space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-[15px] font-bold text-white">Cấu hình Bật máy từ xa (Wake-on-LAN)</h3>
              <p class="mt-0.5 text-xs text-[#93a3b4]">
                Lưu địa chỉ MAC trên điện thoại chạy worker (Realme C55) để điện thoại bấm nguồn hộ
                qua mạng Wi-Fi nhà.
              </p>
            </div>
            <button
              v-if="store.state?.system.mac"
              type="button"
              class="chip"
              @click="
                formMac = store.state.system.mac || '';
                if (store.state.system.hostname) formName = store.state.system.hostname;
              "
            >
              Lấy từ PC ({{ store.state.system.mac }})
            </button>
          </div>

          <div
            v-if="powerState === 'outdated'"
            class="flex items-start gap-2.5 rounded-xl bg-amber-500/15 p-3 text-xs text-[#ffc857]"
          >
            <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Điện thoại chạy worker đang ở bản cũ, chưa có tính năng bật máy tính từ xa. Anh cài
              gói cập nhật <strong>v95</strong> lên điện thoại rồi bấm làm mới nhé.
            </span>
          </div>

          <div
            v-else-if="powerState === 'error'"
            class="rounded-xl bg-rose-500/15 p-3 text-xs text-[#ffb4a8]"
          >
            Chưa nối được điện thoại chạy worker: {{ powerError }}
          </div>

          <form v-else class="space-y-3" @submit.prevent="saveMacConfig">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label class="block text-xs text-[#93a3b4]" for="mac-in">Địa chỉ MAC cổng mạng LAN</label>
                <input
                  id="mac-in"
                  v-model="formMac"
                  type="text"
                  spellcheck="false"
                  placeholder="9C:6B:00:25:97:56"
                  class="field mt-1 font-mono text-xs uppercase"
                />
              </div>
              <div>
                <label class="block text-xs text-[#93a3b4]" for="name-in">Tên máy tính</label>
                <input
                  id="name-in"
                  v-model="formName"
                  type="text"
                  placeholder="Máy tính Windows"
                  class="field mt-1 text-xs"
                />
              </div>
            </div>

            <div>
              <label class="block text-xs text-[#93a3b4]" for="bcast-in">
                Broadcast mạng nhà (để trống = điện thoại tự nhận
                <template v-if="lanBroadcasts.length">: {{ lanBroadcasts.join(', ') }}</template>)
              </label>
              <input
                id="bcast-in"
                v-model="formBroadcast"
                type="text"
                spellcheck="false"
                placeholder="Để trống để tự động"
                class="field mt-1 font-mono text-xs"
              />
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p class="text-xs text-[#7f8fa0]">
                BIOS ASRock: bật <code>PCIe Devices Power On = Enabled</code> để bật được khi tắt hẳn.
              </p>
              <button type="submit" class="pbtn is-main" :disabled="savingMac">
                <Loader2 v-if="savingMac" class="h-4 w-4 animate-spin" />
                <Check v-else class="h-4 w-4" />
                Lưu vào điện thoại
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </PageWide>

  <!-- Hộp thoại địa chỉ & mã kết nối Trạm PC (dùng chung với Trình duyệt ảo) -->
  <PageDialog
    v-if="connOpen"
    title="Kết nối với máy tính Windows"
    sub="Dùng chung cấu hình với trang Trình duyệt ảo (PC)"
    @close="connOpen = false"
  >
    <form class="space-y-3.5" @submit.prevent="saveConn">
      <div>
        <div class="flex items-center justify-between gap-2">
          <label class="block text-[13px] text-[#93a3b4]" for="pwr-url">Địa chỉ Trạm PC</label>
          <button type="button" class="chip h-6 px-2 text-[11px]" @click="connUrl = DEFAULT_PC_BROWSER_URL">
            Mặc định máy tính
          </button>
        </div>
        <input
          id="pwr-url"
          v-model="connUrl"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="http://127.0.0.1:3849 hoặc https://ten-may.ts.net:8443"
          class="field mt-1.5"
        />
        <p class="mt-1.5 text-xs leading-relaxed text-[#7f8fa0]">
          • <strong>Trên máy tính:</strong> <code>http://127.0.0.1:3849</code>.<br />
          • <strong>Trên điện thoại (qua Tailscale):</strong> <code>https://&lt;tên-máy&gt;.ts.net:8443</code>.
        </p>
      </div>
      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="pwr-token">Mã kết nối (Token)</label>
        <input
          id="pwr-token"
          v-model="connToken"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="Dán mã từ xem-ma-ket-noi.bat..."
          class="field mt-1.5 font-mono text-[13px]"
        />
      </div>
      <p v-if="connErr" class="text-xs text-[#ffb4a8]">{{ connErr }}</p>
      <div class="flex justify-end gap-2 pt-1">
        <button type="button" class="pbtn" @click="connOpen = false">Đóng</button>
        <button type="submit" class="pbtn is-main" :disabled="connBusy">
          <Loader2 v-if="connBusy" class="h-4 w-4 animate-spin" />
          <Check v-else class="h-4 w-4" />
          Kiểm tra & Lưu
        </button>
      </div>
    </form>
  </PageDialog>
</template>
