<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Cpu,
  KeyRound,
  Loader2,
  Monitor,
  Moon,
  Power,
  RefreshCw,
  Settings2,
  Zap,
} from 'lucide-vue-next';
import ConnDialog from '@/components/browser/ConnDialog.vue';
import DesktopCard from '@/components/browser/DesktopCard.vue';
import PowerGuide from '@/components/browser/PowerGuide.vue';
import PageWide from '@/components/page/PageWide.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { pcBrowserApi } from '@/utils/pcBrowserApi';
import { pcPowerApi, PcPowerOutdatedError, type WorkerPcPowerConfig } from '@/utils/pcPowerApi';

const store = usePcBrowserStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

onMounted(() => {
  store.setViewing(true);
  void loadPowerConfig();
});
onBeforeUnmount(() => store.setViewing(false));

// ---- Điện thoại chạy app bấm nguồn hộ qua mạng trong nhà ----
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
      toast.success('Máy tính đã bật');
    }
  }
);

async function refreshAll(): Promise<void> {
  await Promise.all([store.refresh(false), loadPowerConfig()]);
}

async function saveMacConfig(): Promise<void> {
  if (!formMac.value.trim()) {
    toast.error('Hãy nhập địa chỉ MAC của máy tính, ví dụ AA:BB:CC:DD:EE:FF');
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
    toast.success('Đã lưu vào điện thoại');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingMac.value = false;
  }
}

async function wakePc(): Promise<void> {
  if (powerState.value === 'outdated') {
    toast.error('Điện thoại chạy app còn bản cũ, cài bản mới rồi mới bật máy được');
    return;
  }
  if (!powerConfig.value?.mac && !formMac.value.trim()) {
    toast.error(
      'Điện thoại chưa biết phải bật máy nào. Mở trang này lúc máy tính đang bật một lần.'
    );
    return;
  }
  actionBusy.value = true;
  try {
    await pcPowerApi.wake(powerConfig.value?.mac ? undefined : { mac: formMac.value.trim() });
    wakingUntil.value = Date.now() + 65_000;
    toast.success('Đã bấm nguồn, chờ khoảng nửa phút');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    actionBusy.value = false;
  }
}

async function sleepPc(): Promise<void> {
  const ok = await confirmModal.ask({
    title: 'Cho máy tính ngủ?',
    message: 'Trình duyệt ảo được đóng và lưu lại trước khi máy ngủ. Kịch bản đang chạy sẽ dừng.',
    confirmText: 'Cho máy ngủ',
    variant: 'warning',
  });
  if (!ok) return;
  actionBusy.value = true;
  try {
    await pcBrowserApi.sleepPc(store.conn);
    toast.info('Máy tính đang đi ngủ');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    actionBusy.value = false;
  }
}

async function shutdownPc(): Promise<void> {
  const ok = await confirmModal.ask({
    title: 'Tắt hẳn máy tính?',
    message:
      'Trình duyệt ảo được đóng và lưu lại rồi máy mới tắt. Kịch bản đang chạy sẽ dừng, việc khác đang làm dở trên máy tính có thể mất.',
    confirmText: 'Tắt máy',
    variant: 'danger',
  });
  if (!ok) return;
  actionBusy.value = true;
  try {
    await pcBrowserApi.shutdownPc(store.conn);
    toast.info('Máy tính tắt sau 5 giây');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    actionBusy.value = false;
  }
}

const connOpen = ref(false);

const isOnline = computed(() => store.status === 'online' && Boolean(store.state));
const pcName = computed(
  () => store.state?.system.hostname || powerConfig.value?.name || 'Máy tính Windows'
);
const pageSub = computed(() => {
  if (isOnline.value) return `${pcName.value} đang bật`;
  if (store.status === 'needs_token') return 'Máy tính đang bật, cần nhập mã kết nối';
  return 'Bật, cho ngủ hoặc tắt máy tính từ xa';
});
const phoneState = computed(() => {
  if (powerState.value === 'idle') return 'wait';
  if (powerState.value !== 'ready') return 'down';
  return powerConfig.value ? 'ready' : 'nomac';
});
const manual = ref(false);
</script>

<template>
  <PageWide title="Tắt mở PC" :sub="pageSub">
    <template #actions>
      <button
        type="button"
        class="pbtn max-sm:px-2.5"
        title="Nối với máy tính"
        @click="connOpen = true"
      >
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
                        ? 'Đang bật, chưa nhập mã'
                        : 'Đang tắt hoặc ngủ'
                  }}
                </span>
              </div>

              <div
                v-if="isOnline && store.state"
                class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#93a3b4]"
              >
                <span class="inline-flex items-center gap-1">
                  <Cpu class="h-3.5 w-3.5" />
                  RAM trống {{ store.state.system.freeRamGb }}/{{
                    store.state.system.totalRamGb
                  }}
                  GB
                </span>
                <span v-if="store.activeCount + store.manualCount > 0" class="text-sky-300">
                  Đang mở {{ store.activeCount + store.manualCount }} trình duyệt ảo
                </span>
              </div>
              <p v-else class="mt-1 text-xs text-[#93a3b4]">
                {{
                  phoneState === 'ready'
                    ? 'Điện thoại đã sẵn sàng bật máy này'
                    : phoneState === 'nomac'
                      ? 'Điện thoại chưa biết phải bật máy nào'
                      : phoneState === 'down'
                        ? 'Chưa nối được điện thoại chạy app'
                        : 'Đang hỏi điện thoại'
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
            Đã bấm nguồn, đang chờ Windows mở lên
          </div>

          <!-- Cảnh báo nếu PC bật nhưng chưa nhập mã kết nối -->
          <div
            v-if="store.status === 'needs_token'"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/12 px-3.5 py-2.5 text-xs text-[#ffc857]"
          >
            <span>Thiết bị này chưa có mã kết nối nên chưa cho ngủ hay tắt máy được.</span>
            <button type="button" class="pbtn" @click="connOpen = true">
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
              Cho máy ngủ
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
        </div>

        <p
          v-if="powerState === 'outdated' || powerState === 'error'"
          class="flex items-start gap-2.5 rounded-xl bg-[#3a301c] p-3 text-[#ffc857]"
        >
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
          {{
            powerState === 'outdated'
              ? 'Điện thoại chạy app còn bản cũ nên chưa bật máy được. Cài bản mới lên điện thoại rồi mở lại trang này.'
              : `Chưa nối được điện thoại chạy app nên chưa bật máy được: ${powerError}`
          }}
        </p>

        <DesktopCard />

        <PowerGuide :name="pcName" :phone="phoneState" />

        <section v-if="powerState === 'ready'" class="pcard !py-2">
          <button
            type="button"
            class="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 text-left font-semibold text-white"
            :aria-expanded="manual"
            @click="manual = !manual"
          >
            Tự nhập máy tính cần bật
            <ChevronDown
              class="h-4.5 w-4.5 shrink-0 text-[#93a3b4] transition"
              :class="manual ? 'rotate-180' : ''"
            />
          </button>
          <form v-if="manual" class="space-y-3 pb-3" @submit.prevent="saveMacConfig">
            <p class="text-[13px] text-[#93a3b4]">
              App tự ghi sẵn khi máy tính bật. Chỉ sửa khi đổi máy hoặc đổi dây mạng.
            </p>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label class="block">
                <span class="mb-1.5 block text-[13px] text-[#93a3b4]"
                  >Địa chỉ MAC của máy tính</span
                >
                <input
                  v-model="formMac"
                  type="text"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="AA:BB:CC:DD:EE:FF"
                  class="field uppercase placeholder:normal-case"
                />
              </label>
              <label class="block">
                <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Tên máy tính</span>
                <input
                  v-model="formName"
                  type="text"
                  placeholder="Máy tính Windows"
                  class="field"
                />
              </label>
            </div>
            <label class="block">
              <span class="mb-1.5 block text-[13px] text-[#93a3b4]">
                Địa chỉ gửi trong mạng nhà, để trống thì điện thoại tự tìm<template
                  v-if="lanBroadcasts.length"
                >
                  ({{ lanBroadcasts.join(', ') }})</template
                >
              </span>
              <input v-model="formBroadcast" type="text" spellcheck="false" class="field" />
            </label>
            <button type="submit" class="pbtn is-main w-full sm:w-auto" :disabled="savingMac">
              <Loader2 v-if="savingMac" class="h-4 w-4 animate-spin" />
              <Check v-else class="h-4 w-4" />
              Lưu vào điện thoại
            </button>
          </form>
        </section>
      </div>
    </div>
  </PageWide>

  <!-- Hộp thoại địa chỉ & mã kết nối Trạm PC (dùng chung với Trình duyệt ảo) -->
  <ConnDialog v-if="connOpen" @close="connOpen = false" />
</template>
