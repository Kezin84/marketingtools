<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { AlertTriangle, MousePointerClick } from 'lucide-vue-next';
import DesktopPage from '@/components/browser/remote/DesktopPage.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { pcDesktopApi, type DesktopInfo } from '@/utils/pcDesktopApi';

/** Điều khiển cả máy tính từ xa: nút vào, công tắc cho phép, lần vào gần nhất. */
const store = usePcBrowserStore();
const toast = useToastStore();
const confirmModal = useConfirmStore();
const info = ref<DesktopInfo | null>(null);
const busy = ref(false);
const opened = ref(false);

async function load(): Promise<void> {
  if (store.status !== 'online' || !store.canDesktop || opened.value || busy.value) return;
  info.value = await pcDesktopApi.info(store.conn).catch(() => info.value);
}
watch([() => store.status, () => store.canDesktop, opened], load, { immediate: true });
const timer = window.setInterval(() => !document.hidden && void load(), 8_000);
onBeforeUnmount(() => window.clearInterval(timer));

async function allow(on: boolean): Promise<void> {
  if (
    on &&
    !(await confirmModal.ask({
      title: 'Cho phép điều khiển máy tính này?',
      message:
        'Thiết bị nào có mã kết nối và vào được Tailscale của bạn sẽ thấy và bấm được mọi thứ trên máy tính. Không hỏi mã PIN. Lúc có người vào, máy tính hiện bảng báo kèm nút Ngắt.',
      confirmText: 'Cho phép',
      variant: 'warning',
    }))
  )
    return;
  busy.value = true;
  try {
    info.value = await pcDesktopApi.allow(store.conn, on);
    toast.success(on ? 'Đã cho phép điều khiển từ xa' : 'Đã tắt điều khiển từ xa');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

const why = computed(() => {
  const i = info.value;
  if (!i) return '';
  if (i.here)
    return 'Bạn đang ngồi ở máy này. Mở trang này trên iPhone hoặc máy khác để điều khiển.';
  return i.allowed ? '' : 'Lần đầu phải ngồi ở máy tính, mở trang này và bật Cho phép điều khiển.';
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
    v-if="store.status === 'online' && store.state && !store.canDesktop"
    class="flex items-start gap-2.5 rounded-xl bg-[#3a301c] p-3 text-[#ffc857]"
  >
    <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
    Muốn điều khiển cả máy tính thì cập nhật rồi khởi động lại máy tính một lần.
  </p>
  <section v-else-if="store.status === 'online' && info?.supported" class="pcard space-y-3">
    <button
      type="button"
      class="flex min-h-[54px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#3f76b0] px-4 text-[15px] font-bold text-white transition hover:bg-[#4a84c2] disabled:cursor-default disabled:opacity-40"
      :disabled="!info.allowed || info.here"
      @click="opened = true"
    >
      <MousePointerClick class="h-5 w-5" />
      Điều khiển máy tính
    </button>
    <p v-if="why" class="text-[13px] text-[#93a3b4]">{{ why }}</p>
    <div class="divide-y divide-white/8">
      <div class="flex items-center gap-3 py-3">
        <div class="min-w-0 flex-1">
          <p class="font-semibold text-white">Cho phép điều khiển</p>
          <p class="text-[13px] text-[#93a3b4]">Chỉ bật, tắt được khi ngồi ở máy tính</p>
        </div>
        <SwitchToggle
          :model-value="info.allowed"
          label="Cho phép điều khiển"
          :disabled="!info.here || busy"
          @update:model-value="allow"
        />
      </div>
      <div class="pt-3">
        <p class="font-semibold text-white">
          {{ info.active ? 'Đang điều khiển' : 'Lần vào gần nhất' }}
        </p>
        <p class="text-[13px] text-[#93a3b4]">{{ info.active ? info.active.who : last }}</p>
      </div>
    </div>
  </section>
  <DesktopPage v-if="opened" @close="opened = false" />
</template>
