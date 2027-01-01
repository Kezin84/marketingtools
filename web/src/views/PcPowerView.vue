<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  KeyRound,
  Loader2,
  Moon,
  MoonStar,
  OctagonAlert,
  Power,
  RefreshCw,
  Settings2,
  Zap,
} from 'lucide-vue-next';
import ConnDialog from '@/components/browser/ConnDialog.vue';
import DesktopCard from '@/components/browser/DesktopCard.vue';
import PowerGuide from '@/components/browser/PowerGuide.vue';
import OptionButton from '@/components/page/OptionButton.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import PageWide from '@/components/page/PageWide.vue';
import RowButton from '@/components/page/RowButton.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePowerCheckStore } from '@/stores/powerCheck';
import { useToastStore } from '@/stores/toast';
import { pcBrowserApi } from '@/utils/pcBrowserApi';
import { pcPowerApi, PcPowerOutdatedError, type WorkerPcPowerConfig } from '@/utils/pcPowerApi';

const store = usePcBrowserStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
const power = usePowerCheckStore();
const card = ref<InstanceType<typeof DesktopCard> | null>(null);

onMounted(() => {
  store.setViewing(true);
  void loadPowerConfig();
});
onBeforeUnmount(() => {
  store.setViewing(false);
  window.clearTimeout(stuckTimer);
  window.clearTimeout(wakeTimer);
});
watch(
  () => store.status,
  (s) => s === 'online' && void power.look(),
  { immediate: true }
);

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
let wakeTimer = 0;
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
  await Promise.all([card.value?.refresh(), power.look()]);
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
    wakingUntil.value = Date.now() + 90_000;
    window.clearTimeout(wakeTimer);
    wakeTimer = window.setTimeout(() => {
      if (wakingUntil.value)
        toast.error('Chưa thấy máy bật. Mở Cài đặt và hướng dẫn để xem cách sửa');
      wakingUntil.value = 0;
    }, 90_000);
    toast.success('Đã bấm nguồn, chờ khoảng nửa phút');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    actionBusy.value = false;
  }
}

// ---- Cho ngủ, tắt máy ----
const sheet = ref<'' | 'power' | 'setup'>('');
/** Bấm Tắt máy đã lâu mà máy vẫn bật: Windows đang chờ vì có ứng dụng chưa lưu */
const stuck = ref(false);
let stuckTimer = 0;
async function act(job: () => Promise<unknown>, done: string): Promise<boolean> {
  actionBusy.value = true;
  try {
    await job();
    toast.info(done);
    return true;
  } catch (err) {
    toast.error((err as Error).message);
    return false;
  } finally {
    actionBusy.value = false;
  }
}
/** Trình duyệt ảo đang mở thì hỏi lại, vì kịch bản đang chạy sẽ dừng */
const open = computed(() => store.activeCount + store.manualCount);
async function sleepPc(): Promise<void> {
  sheet.value = '';
  if (
    open.value &&
    !(await confirmModal.ask({
      title: 'Cho máy tính ngủ?',
      message: `Đang mở ${open.value} trình duyệt ảo, sẽ được đóng và lưu lại trước khi máy ngủ. Kịch bản đang chạy sẽ dừng.`,
      confirmText: 'Cho máy ngủ',
      variant: 'warning',
    }))
  )
    return;
  await act(() => pcBrowserApi.sleepPc(store.conn), 'Máy tính đang đi ngủ');
}
async function shutdownPc(gentle: boolean): Promise<void> {
  sheet.value = '';
  const ok = await confirmModal.ask({
    title: gentle ? 'Tắt máy tính?' : 'Tắt luôn máy tính?',
    message: gentle
      ? 'Trình duyệt ảo được đóng và lưu lại rồi máy mới tắt. Kịch bản đang chạy sẽ dừng.'
      : 'Mọi ứng dụng bị ép đóng, tệp chưa lưu sẽ mất. Trình duyệt ảo vẫn được lưu lại trước.',
    confirmText: gentle ? 'Tắt máy' : 'Tắt luôn',
    variant: 'danger',
  });
  if (!ok) return;
  stuck.value = false;
  window.clearTimeout(stuckTimer);
  const sent = await act(
    () => pcBrowserApi.shutdownPc(store.conn, gentle),
    gentle ? 'Máy tính đang tắt' : 'Máy tính tắt sau 5 giây'
  );
  if (sent && gentle)
    stuckTimer = window.setTimeout(() => (stuck.value = store.status === 'online'), 60_000);
}
watch(
  () => store.status,
  (s) => s !== 'online' && (stuck.value = false)
);

const connOpen = ref(false);

const isOnline = computed(() => store.status === 'online' && Boolean(store.state));
const pcName = computed(
  () => store.state?.system.hostname || powerConfig.value?.name || 'Máy tính Windows'
);
const pageSub = computed(() => {
  if (isOnline.value) return `${pcName.value} đang bật`;
  if (store.status === 'needs_token') return 'Máy tính đang bật, cần nhập mã kết nối';
  if (store.status === 'idle') return 'Đang hỏi máy tính';
  return `${pcName.value} đang tắt hoặc ngủ`;
});
const phoneState = computed(() => {
  if (powerState.value === 'idle') return 'wait';
  if (powerState.value !== 'ready') return 'down';
  return powerConfig.value ? 'ready' : 'nomac';
});
const phoneText = computed(
  () =>
    ({
      ready: 'Điện thoại đã sẵn sàng bật máy này',
      nomac: 'Điện thoại chưa biết phải bật máy nào. Mở trang này lúc máy tính đang bật một lần.',
      down: 'Chưa nối được điện thoại chạy app nên chưa bật máy được',
      wait: 'Đang hỏi điện thoại',
    })[phoneState.value]
);
const setup = computed(() => {
  if (powerState.value === 'outdated')
    return { warn: true, text: 'Điện thoại còn bản cũ nên chưa bật máy được' };
  if (phoneState.value === 'down')
    return { warn: true, text: 'Chưa nối được điện thoại để bật máy' };
  if (power.left) return { warn: true, text: `Còn ${power.left} bước cần làm trên máy tính` };
  if (power.check) return { warn: false, text: 'Máy tính đã chỉnh đủ' };
  return { warn: false, text: 'Cách bật máy từ xa, chỉnh BIOS' };
});
const manual = ref(false);
</script>

<template>
  <PageWide title="Điều khiển máy tính" :sub="pageSub">
    <template #actions>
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
      <p
        v-if="stuck"
        class="mb-3 flex flex-wrap items-center gap-2.5 rounded-xl bg-[#3a301c] p-3 text-[#ffc857]"
        role="alert"
      >
        <AlertTriangle class="h-4.5 w-4.5 shrink-0" />
        <span class="min-w-[200px] flex-1">
          Máy tính chưa tắt, có thể còn ứng dụng chưa lưu tệp. Vào điều khiển để lưu, hoặc tắt luôn.
        </span>
        <button type="button" class="pbtn" @click="shutdownPc(false)">Tắt luôn</button>
      </p>
      <div
        class="grid max-w-[1240px] grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-5"
      >
        <DesktopCard v-if="isOnline" ref="card">
          <template #before>
            <RowButton
              :icon="Power"
              title="Nguồn máy tính"
              sub="Cho ngủ hoặc tắt máy"
              :disabled="actionBusy"
              @click="sheet = 'power'"
            />
          </template>
          <template #after>
            <RowButton
              :icon="Settings2"
              title="Cài đặt và hướng dẫn"
              :sub="setup.text"
              :warn="setup.warn"
              @click="sheet = 'setup'"
            />
          </template>
        </DesktopCard>
        <template v-else>
          <section class="pcard !p-3 lg:!p-4">
            <div
              class="relative flex aspect-video flex-col items-center justify-center gap-3 rounded-[14px] bg-[#0a1018] p-6 pt-11 text-center text-[#a9b8c7]"
              aria-live="polite"
            >
              <span
                class="absolute top-2.5 left-2.5 inline-flex h-7 items-center gap-1.5 rounded-full bg-[#17212b] px-3 text-[13px] font-semibold text-white"
              >
                <span
                  class="h-2 w-2 rounded-full"
                  :class="store.status === 'needs_token' ? 'bg-[#ffc857]' : 'bg-[#8fa3b6]'"
                />
                {{
                  store.status === 'needs_token'
                    ? 'Đang bật, chưa nhập mã'
                    : store.status === 'idle'
                      ? 'Đang kiểm tra'
                      : 'Đang tắt hoặc ngủ'
                }}
              </span>
              <template v-if="store.status === 'needs_token'">
                <KeyRound class="h-9 w-9 text-[#8fa3b6]" />
                <span class="max-w-sm">Thiết bị này chưa có mã kết nối với máy tính</span>
              </template>
              <template v-else-if="wakingUntil">
                <Loader2 class="h-9 w-9 animate-spin text-[#7ee0a0]" />
                <span class="max-w-sm">Đã bấm nguồn, đang chờ Windows mở lên</span>
              </template>
              <template v-else>
                <MoonStar class="h-9 w-9 text-[#8fa3b6]" />
                <span class="max-w-sm" :class="phoneState === 'down' ? 'text-[#ffc857]' : ''">{{
                  powerState === 'outdated'
                    ? 'Điện thoại chạy app còn bản cũ nên chưa bật máy được. Cài bản mới lên điện thoại rồi mở lại trang này.'
                    : phoneText
                }}</span>
              </template>
            </div>
            <button
              v-if="store.status === 'needs_token'"
              type="button"
              class="main bg-[#3f76b0] hover:bg-[#4a84c2]"
              @click="connOpen = true"
            >
              <KeyRound class="h-5 w-5" />
              Nhập mã kết nối
            </button>
            <button
              v-else
              type="button"
              class="main bg-[#1f7a4d] hover:bg-[#268f5b]"
              :disabled="actionBusy || powerState === 'outdated'"
              @click="wakePc"
            >
              <Loader2 v-if="actionBusy" class="h-5 w-5 animate-spin" />
              <Zap v-else class="h-5 w-5" />
              Bật máy tính
            </button>
          </section>
          <section class="pcard !py-0.5">
            <RowButton
              :icon="Settings2"
              title="Cài đặt và hướng dẫn"
              :sub="setup.text"
              :warn="setup.warn"
              @click="sheet = 'setup'"
            />
          </section>
        </template>
      </div>
    </div>

    <PageDialog v-if="sheet === 'power'" title="Nguồn máy tính" @close="sheet = ''">
      <div class="space-y-2.5">
        <OptionButton
          :icon="Moon"
          title="Cho máy ngủ"
          sub="Dùng hằng ngày. Ứng dụng đang mở vẫn còn, bật lại chỉ vài giây."
          @click="sleepPc"
        />
        <OptionButton
          v-if="store.canPeek"
          :icon="Power"
          title="Tắt máy"
          sub="Còn tệp chưa lưu thì máy dừng lại chờ bạn, không ép đóng."
          @click="shutdownPc(true)"
        />
        <OptionButton
          :icon="OctagonAlert"
          title="Tắt luôn"
          sub="Ép đóng hết, tệp chưa lưu sẽ mất."
          danger
          @click="shutdownPc(false)"
        />
      </div>
    </PageDialog>

    <PageDialog
      v-if="sheet === 'setup'"
      title="Cài đặt và hướng dẫn"
      :sub="pcName"
      wide
      @close="sheet = ''"
    >
      <div class="space-y-3">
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
        <button type="button" class="pbtn !min-h-11 w-full" @click="connOpen = true">
          <KeyRound class="h-4 w-4" />
          Nối thiết bị khác với máy tính
        </button>
        <PowerGuide :name="pcName" :phone="phoneState" />

        <section v-if="powerState === 'ready'" class="pcard !bg-black/15 !py-2">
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
    </PageDialog>
  </PageWide>

  <!-- Hộp thoại địa chỉ & mã kết nối Trạm PC (dùng chung với Trình duyệt ảo) -->
  <ConnDialog v-if="connOpen" @close="connOpen = false" />
</template>

<style scoped>
.main {
  margin-top: 12px;
  display: flex;
  width: 100%;
  min-height: 54px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 16px;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
}
.main:disabled {
  opacity: 0.4;
  pointer-events: none;
}
</style>
