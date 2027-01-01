<script setup lang="ts">
import { computed, ref } from 'vue';
import PinPad from '@/components/browser/remote/PinPad.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { pcDesktopApi, type DesktopInfo } from '@/utils/pcDesktopApi';

/**
 * set: đặt, đổi mã PIN. off: tắt điều khiển từ xa. open: nhập mã để dùng phần điều khiển ngay trên
 * trang. Ngồi ở máy tính thì không cần mã cũ.
 */
const props = defineProps<{ info: DesktopInfo; mode: 'set' | 'off' | 'open' }>();
const emit = defineEmits<{ close: []; done: [info: DesktopInfo]; opened: [] }>();
const store = usePcBrowserStore();
const toast = useToastStore();

type Step = 'old' | 'new' | 'again';
const step = ref<Step>(props.info.pin && !props.info.here ? 'old' : 'new');
const busy = ref(false);
const note = ref('');
let old = '';
let next = '';

const title = computed(() => {
  if (props.mode === 'open') return 'Nhập mã PIN';
  if (props.mode === 'off') return 'Tắt điều khiển từ xa';
  return props.info.pin ? 'Đổi mã PIN' : 'Tạo mã PIN';
});
const TITLES: Record<Step, string> = {
  old: 'Nhập mã PIN đang dùng',
  new: 'Nhập mã PIN mới',
  again: 'Nhập lại mã mới lần nữa',
};
const sub = computed(() => {
  if (step.value === 'old') return 'Quên mã thì ngồi ở máy tính, mở trang này để đặt mã mới';
  return step.value === 'new' ? 'Chọn 6 số, đừng dùng số dễ đoán như 123456' : undefined;
});

async function work(job: () => Promise<DesktopInfo>, fail: Step): Promise<DesktopInfo | null> {
  busy.value = true;
  note.value = '';
  try {
    return await job();
  } catch (err) {
    note.value = (err as Error).message;
    step.value = fail;
    return null;
  } finally {
    busy.value = false;
  }
}
async function enter(pin: string): Promise<void> {
  if (props.mode === 'open') {
    const info = await work(async () => {
      await pcDesktopApi.unlock(store.conn, pin);
      return props.info;
    }, 'old');
    if (!info) return;
    emit('close');
    emit('opened');
  } else if (step.value === 'old') {
    const info = await work(
      () =>
        props.mode === 'off'
          ? pcDesktopApi.setPin(store.conn, '', pin)
          : pcDesktopApi.checkPin(store.conn, pin),
      'old'
    );
    if (!info) return;
    if (props.mode === 'off') return finish(info, 'Đã tắt điều khiển từ xa');
    old = pin;
    step.value = 'new';
  } else if (step.value === 'new') {
    next = pin;
    note.value = '';
    step.value = 'again';
  } else if (pin !== next) {
    note.value = 'Hai lần nhập chưa giống nhau, chọn lại mã mới';
    step.value = 'new';
  } else {
    const info = await work(() => pcDesktopApi.setPin(store.conn, next, old), 'new');
    if (info) finish(info, props.info.pin ? 'Đã đổi mã PIN' : 'Đã tạo mã PIN');
  }
}
function finish(info: DesktopInfo, text: string): void {
  toast.success(text);
  emit('done', info);
  emit('close');
}
</script>

<template>
  <PageDialog :title="title" @close="emit('close')">
    <PinPad class="py-3" :title="TITLES[step]" :sub="sub" :note="note" :busy="busy" @done="enter" />
  </PageDialog>
</template>
