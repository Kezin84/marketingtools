<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { AlertTriangle, KeyRound, Maximize, MousePointerClick } from 'lucide-vue-next';
import PinDialog from '@/components/browser/PinDialog.vue';
import DesktopPage from '@/components/browser/remote/DesktopPage.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { pcDesktopApi, type DesktopInfo } from '@/utils/pcDesktopApi';

/** Điều khiển cả máy tính từ xa: nút vào, mã PIN, lần vào gần nhất. */
const store = usePcBrowserStore();
const toast = useToastStore();
const confirmModal = useConfirmStore();
const info = ref<DesktopInfo | null>(null);
const opened = ref(false);
const dialog = ref<'' | 'pin' | 'off'>('');
/** Đang dùng máy tính khác chứ không phải điện thoại */
const computer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

async function load(): Promise<void> {
  if (store.status !== 'online' || !store.canDesktop || opened.value || dialog.value) return;
  info.value = await pcDesktopApi.info(store.conn).catch(() => info.value);
}
watch([() => store.status, () => store.canPin, opened], load, { immediate: true });
const timer = window.setInterval(() => !document.hidden && void load(), 8_000);
onBeforeUnmount(() => window.clearInterval(timer));

/** Bản trước chưa có mã PIN thì vẫn vào được theo cách cũ */
const ready = computed(() => Boolean(store.canPin ? info.value?.pin : info.value?.allowed));
function enter(full = false): void {
  // Trình duyệt chỉ cho mở toàn màn hình ngay trong cú bấm
  if (full) void document.documentElement.requestFullscreen?.().catch(() => undefined);
  opened.value = true;
}
async function turnOff(): Promise<void> {
  if (!info.value?.here) return void (dialog.value = 'off');
  const sure = await confirmModal.ask({
    title: 'Tắt điều khiển từ xa?',
    message: 'Mã PIN bị xoá, không thiết bị nào vào được nữa. Muốn dùng lại thì tạo mã mới ở đây.',
    confirmText: 'Tắt',
    variant: 'warning',
  });
  if (!sure) return;
  try {
    info.value = await pcDesktopApi.setPin(store.conn, '');
    toast.success('Đã tắt điều khiển từ xa');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

const why = computed(() => {
  const i = info.value;
  if (!i) return '';
  if (i.here)
    return i.pin
      ? 'Bạn đang ngồi ở máy này. Mở trang này trên iPhone hoặc máy khác rồi nhập mã PIN để điều khiển.'
      : 'Tạo mã PIN một lần, sau đó thiết bị nào nhập đúng mã là điều khiển được.';
  if (ready.value) return '';
  return i.canSet
    ? 'Tạo mã PIN trước, lần sau nhập đúng mã là vào được.'
    : 'Lần đầu phải ngồi ở máy tính, mở trang này để tạo mã PIN.';
});
const last = computed(() => {
  const l = info.value?.last;
  if (!l) return 'Chưa có ai vào';
  const d = new Date(l.at);
  const two = (n: number): string => String(n).padStart(2, '0');
  const day =
    d.toDateString() === new Date().toDateString()
      ? 'Hôm nay'
      : `${two(d.getDate())}/${two(d.getMonth() + 1)}`;
  const long = l.seconds < 60 ? 'chưa tới 1 phút' : `${Math.round(l.seconds / 60)} phút`;
  return `${day} ${two(d.getHours())}:${two(d.getMinutes())}, từ ${l.who}, ${long}`;
});
</script>

<template>
  <p
    v-if="store.status === 'online' && store.state && !store.canPin"
    class="flex items-start gap-2.5 rounded-xl bg-[#3a301c] p-3 text-[#ffc857]"
  >
    <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
    Muốn dùng mã PIN để điều khiển thì cập nhật rồi khởi động lại máy tính một lần.
  </p>
  <section v-if="store.status === 'online' && info?.supported" class="pcard space-y-3">
    <button
      v-if="store.canPin && !info.pin && info.canSet"
      type="button"
      class="go"
      @click="dialog = 'pin'"
    >
      <KeyRound class="h-5 w-5" />
      Tạo mã PIN
    </button>
    <div v-else class="flex flex-wrap gap-2.5">
      <button type="button" class="go" :disabled="!ready || info.here" @click="enter()">
        <MousePointerClick class="h-5 w-5" />
        Vào điều khiển
      </button>
      <button
        v-if="computer"
        type="button"
        class="go is-second"
        :disabled="!ready || info.here"
        @click="enter(true)"
      >
        <Maximize class="h-5 w-5" />
        Vào toàn màn hình
      </button>
    </div>
    <p v-if="why" class="text-[13px] text-[#93a3b4]">{{ why }}</p>
    <div class="divide-y divide-white/8">
      <div
        v-if="store.canPin && info.pin"
        class="flex flex-col gap-2.5 py-3 sm:flex-row sm:items-center"
      >
        <div class="min-w-0 flex-1">
          <p class="font-semibold text-white">Mã PIN đã đặt</p>
          <p class="text-[13px] text-[#93a3b4]">
            {{
              info.here
                ? 'Ngồi ở máy này thì đổi mã không cần mã cũ'
                : 'Quên mã thì ngồi ở máy tính đặt mã mới'
            }}
          </p>
        </div>
        <div class="flex gap-2.5">
          <button type="button" class="pbtn !min-h-11 flex-1" @click="dialog = 'pin'">
            Đổi mã PIN
          </button>
          <button type="button" class="pbtn !min-h-11 flex-1 whitespace-nowrap" @click="turnOff">
            Tắt từ xa
          </button>
        </div>
      </div>
      <div class="pt-3">
        <p class="font-semibold text-white">
          {{ info.active ? 'Đang điều khiển' : 'Lần vào gần nhất' }}
        </p>
        <p class="text-[13px] text-[#93a3b4]">{{ info.active ? info.active.who : last }}</p>
      </div>
    </div>
  </section>
  <PinDialog
    v-if="dialog && info"
    :info="info"
    :off="dialog === 'off'"
    @done="info = $event"
    @close="dialog = ''"
  />
  <DesktopPage v-if="opened" @close="opened = false" />
</template>

<style scoped>
.go {
  display: flex;
  min-height: 54px;
  flex: 1 1 200px;
  width: 100%;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 16px;
  background: #3f76b0;
  padding: 0 16px;
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}
.go.is-second {
  background: #2b3a49;
}
.go:hover {
  background: #4a84c2;
}
.go.is-second:hover {
  background: #35475a;
}
.go:disabled {
  opacity: 0.4;
  pointer-events: none;
}
</style>
