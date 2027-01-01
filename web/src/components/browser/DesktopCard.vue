<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  Camera,
  Columns2,
  Download,
  KeyRound,
  Loader2,
  LockKeyhole,
  Maximize,
  Monitor,
  MousePointerClick,
  PowerOff,
  Upload,
} from 'lucide-vue-next';
import PinDialog from '@/components/browser/PinDialog.vue';
import DesktopFiles from '@/components/browser/remote/DesktopFiles.vue';
import DesktopPage from '@/components/browser/remote/DesktopPage.vue';
import ShotDialog from '@/components/browser/ShotDialog.vue';
import OptionButton from '@/components/page/OptionButton.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import RowButton from '@/components/page/RowButton.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { ALL_SCREENS, screenName, useScreenChoice } from '@/utils/pcDesktop';
import { useSendFiles } from '@/utils/pcSendFiles';
import { pcDesktopApi, type DesktopInfo } from '@/utils/pcDesktopApi';

/**
 * Máy tính đang bật: hình màn hình, nút vào điều khiển, chụp, gửi và lấy tệp, rồi tới các dòng cài
 * đặt. Trang chèn dòng của mình vào hai chỗ trước và sau dòng Mã PIN.
 */
defineSlots<{ before?(): unknown; after?(): unknown }>();
const store = usePcBrowserStore();
const toast = useToastStore();
const confirmModal = useConfirmStore();
const info = ref<DesktopInfo | null>(null);
const opened = ref(false);
type Dialog = '' | 'pin' | 'set' | 'off' | 'open' | 'shot' | 'files';
const dialog = ref<Dialog>('');
/** Đang dùng máy tính khác chứ không phải điện thoại */
const computer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

async function load(): Promise<void> {
  if (store.status !== 'online' || !store.canDesktop || opened.value) return;
  info.value = await pcDesktopApi.info(store.conn).catch(() => info.value);
}

// ---- Hình màn hình, chỉ có sau khi nhập mã PIN ----
const image = ref('');
const screens = ref(0);
const {
  list: choices,
  now: screen,
  pick: pickScreen,
  next: nextScreen,
} = useScreenChoice(() => screens.value);
const canLook = computed(
  () => store.canPeek && Boolean(info.value?.open) && !info.value?.here && !opened.value
);
let looking = false;
let again = false;
async function look(): Promise<void> {
  if (looking) again = true;
  if (!canLook.value || looking || document.hidden) return;
  looking = true;
  again = false;
  try {
    const got = await pcDesktopApi.picture(store.conn, screen.value);
    image.value = got.image;
    screens.value = got.screens;
  } catch {
    // Màn hình đang khoá thì giữ hình trước đó, lần sau xem lại
  } finally {
    looking = false;
    // Vừa đổi màn trong lúc đang lấy hình cũ
    if (again) void look();
  }
}
watch(screen, () => void look());
watch(canLook, (now) => {
  if (now) void look();
  else if (!opened.value) image.value = '';
});
watch([() => store.status, () => store.canPin, opened], load, { immediate: true });
let beat = 0;
const timer = window.setInterval(() => {
  if (document.hidden) return;
  void load();
  if (++beat % 2 === 0) void look();
}, 8_000);
onBeforeUnmount(() => window.clearInterval(timer));
defineExpose({
  refresh: async () => {
    await load();
    await look();
  },
});

// ---- Vào điều khiển, hoặc làm việc nhanh ngay trên trang ----
/** Bản trước chưa có mã PIN thì vẫn vào được theo cách cũ */
const ready = computed(
  () => Boolean(store.canPin ? info.value?.pin : info.value?.allowed) && !info.value?.here
);
const quick = computed(() => ready.value && store.canPeek);
function enter(full = false): void {
  if (!ready.value) return;
  // Trình duyệt chỉ cho mở toàn màn hình ngay trong cú bấm
  if (full) void document.documentElement.requestFullscreen?.().catch(() => undefined);
  opened.value = true;
}
let next: (() => void) | null = null;
/** Chưa nhập mã PIN thì hỏi trước rồi mới làm */
async function need(job: () => void): Promise<void> {
  await load();
  if (info.value?.open) return job();
  next = job;
  dialog.value = 'open';
}
async function unlocked(): Promise<void> {
  await load();
  next?.();
  next = null;
}
const { sending, sendFiles } = useSendFiles();
function pick(e: Event): void {
  const input = e.target as HTMLInputElement;
  const list = [...(input.files || [])];
  input.value = '';
  if (list.length) void need(() => void sendFiles(list));
}
const over = ref(false);
function drop(e: DragEvent): void {
  over.value = false;
  const list = [...(e.dataTransfer?.files || [])];
  if (quick.value && list.length) void need(() => void sendFiles(list));
}

// ---- Mã PIN ----
function openPin(): void {
  if (!store.canPin || !info.value?.canSet) return toast.info(pinSub.value);
  dialog.value = info.value?.pin ? 'pin' : 'set';
}
async function turnOff(): Promise<void> {
  if (!info.value?.here) return void (dialog.value = 'off');
  dialog.value = '';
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
const pinSub = computed(() => {
  const i = info.value;
  if (!store.canPin) return 'Khởi động lại máy tính một lần để dùng mã PIN';
  if (i?.pin) return 'Đã đặt, bấm để đổi hoặc tắt';
  return i?.canSet ? 'Chưa đặt, bấm để tạo' : 'Ngồi ở máy tính, mở trang này để tạo mã';
});
const boxText = computed(() => {
  const i = info.value;
  if (!i) return 'Đang hỏi máy tính';
  if (i.here)
    return 'Bạn đang ngồi ở máy này. Mở trang này trên iPhone hoặc máy khác để điều khiển';
  if (!ready.value)
    return store.canPin && i.canSet
      ? 'Tạo mã PIN một lần, sau đó nhập đúng mã là vào được'
      : 'Lần đầu phải ngồi ở máy tính, mở trang này để tạo mã PIN';
  if (!store.canPeek) return 'Khởi động lại máy tính một lần để thấy hình và chụp ngay tại đây';
  return i.open ? 'Đang lấy hình màn hình' : 'Nhập mã PIN để thấy màn hình';
});
const last = computed(() => {
  const i = info.value;
  if (i?.active) return `${i.active.who} đang điều khiển`;
  const l = i?.last;
  if (!l) return 'Chưa có ai vào điều khiển';
  const d = new Date(l.at);
  const two = (n: number): string => String(n).padStart(2, '0');
  const day =
    d.toDateString() === new Date().toDateString()
      ? 'hôm nay'
      : `${two(d.getDate())}/${two(d.getMonth() + 1)}`;
  return `Lần vào gần nhất: ${day} ${two(d.getHours())}:${two(d.getMinutes())}, từ ${l.who}`;
});
</script>

<template>
  <section class="pcard !p-3 lg:!p-4">
    <div
      class="relative"
      @dragenter.prevent="over = quick"
      @dragover.prevent
      @dragleave.self="over = false"
      @drop.prevent="drop"
    >
      <button
        type="button"
        class="relative flex aspect-video w-full cursor-pointer flex-col items-center justify-center gap-3 overflow-hidden rounded-[14px] bg-[#0a1018] p-6 text-center text-[#a9b8c7] disabled:cursor-default"
        :aria-label="ready ? 'Bấm vào hình để điều khiển' : undefined"
        :disabled="!ready"
        @click="enter()"
      >
        <img
          v-if="image"
          :src="image"
          alt=""
          class="absolute inset-0 h-full w-full bg-[#0a1018] object-contain"
        />
        <template v-else>
          <component
            :is="ready && store.canPeek && !info?.open ? LockKeyhole : Monitor"
            class="h-9 w-9 text-[#8fa3b6]"
          />
          <span class="max-w-sm">{{ boxText }}</span>
        </template>
      </button>
      <span class="chip top-2.5 left-2.5">
        <span class="h-2 w-2 rounded-full bg-[#5fd08a]" />
        Đang bật
      </span>
      <button
        v-if="image && choices.length > 1"
        type="button"
        class="chip is-button right-2.5 bottom-2.5"
        :aria-label="`Đang xem ${screenName(screen).toLowerCase()}, bấm để đổi`"
        @click="pickScreen(nextScreen())"
      >
        <Columns2 v-if="screen === ALL_SCREENS" class="h-4 w-4" />
        <Monitor v-else class="h-4 w-4" />
        {{ screenName(screen) }}
      </button>
      <div
        v-if="over"
        class="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[14px] border-2 border-dashed border-[#8fd0ff] bg-[#0a1018]/85 text-base font-semibold text-white"
      >
        Thả vào đây để gửi sang Downloads
      </div>
    </div>

    <div class="mt-3 flex flex-col gap-2 lg:flex-row lg:gap-2.5">
      <button
        v-if="store.canPin && info && !info.pin && info.canSet"
        type="button"
        class="go"
        @click="dialog = 'set'"
      >
        <KeyRound class="h-5 w-5" />
        Tạo mã PIN
      </button>
      <template v-else>
        <button type="button" class="go" :disabled="!ready" @click="enter()">
          <MousePointerClick class="h-5 w-5" />
          Vào điều khiển
        </button>
        <button
          v-if="computer"
          type="button"
          class="go is-second"
          :disabled="!ready"
          @click="enter(true)"
        >
          <Maximize class="h-5 w-5" />
          Toàn màn hình
        </button>
      </template>
      <div class="flex gap-2 lg:gap-2.5">
        <button
          type="button"
          class="tile"
          :disabled="!quick"
          @click="need(() => (dialog = 'shot'))"
        >
          <Camera />
          Chụp
        </button>
        <label class="tile" :class="quick && !sending ? '' : 'is-off'">
          <Loader2 v-if="sending" class="animate-spin" />
          <Upload v-else />
          Gửi tệp
          <input
            type="file"
            multiple
            class="sr-only"
            aria-label="Gửi tệp sang máy tính"
            :disabled="!quick || Boolean(sending)"
            @change="pick"
          />
        </label>
        <button
          type="button"
          class="tile"
          :disabled="!quick"
          @click="need(() => (dialog = 'files'))"
        >
          <Download />
          Lấy tệp
        </button>
      </div>
    </div>
    <p v-if="sending" class="mt-2.5 text-[13px] text-[#a9b8c7]" role="status">{{ sending }}</p>
    <p v-else-if="computer && quick" class="mt-3 text-[13px] text-[#a9b8c7]">
      Bấm vào hình cũng vào điều khiển. Kéo tệp thả vào hình là gửi sang Downloads.
    </p>
  </section>

  <div class="space-y-3">
    <section class="pcard divide-y divide-white/8 !py-0.5">
      <slot name="before" />
      <RowButton
        :icon="KeyRound"
        title="Mã PIN"
        :sub="pinSub"
        :warn="!store.canPin || (Boolean(info) && !info?.pin)"
        @click="openPin"
      />
      <slot name="after" />
    </section>
    <p class="text-center text-[13px] text-[#a9b8c7]">{{ last }}</p>
  </div>

  <PageDialog v-if="dialog === 'pin'" title="Mã PIN" @close="dialog = ''">
    <div class="space-y-2.5">
      <OptionButton
        :icon="KeyRound"
        title="Đổi mã PIN"
        :sub="
          info?.here
            ? 'Ngồi ở máy này nên không cần nhập mã cũ.'
            : 'Phải nhập mã cũ. Quên mã thì ngồi ở máy tính đặt mã mới.'
        "
        @click="dialog = 'set'"
      />
      <OptionButton
        :icon="PowerOff"
        title="Tắt điều khiển từ xa"
        sub="Xoá mã PIN, không thiết bị nào vào được nữa."
        danger
        @click="turnOff"
      />
    </div>
  </PageDialog>
  <PinDialog
    v-else-if="info && (dialog === 'set' || dialog === 'off' || dialog === 'open')"
    :info="info"
    :mode="dialog"
    @done="info = $event"
    @opened="unlocked"
    @close="dialog = ''"
  />
  <ShotDialog v-else-if="dialog === 'shot'" @close="dialog = ''" />
  <Teleport v-else-if="dialog === 'files'" to="body">
    <div class="fixed inset-0 z-50 text-sm text-slate-200">
      <DesktopFiles @close="dialog = ''" />
    </div>
  </Teleport>
  <DesktopPage v-if="opened" @close="opened = false" />
</template>

<style scoped>
.chip {
  position: absolute;
  display: inline-flex;
  height: 28px;
  align-items: center;
  gap: 7px;
  border-radius: 14px;
  background: rgb(14 22 33 / 0.88);
  padding: 0 11px;
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  pointer-events: none;
}
.chip.is-button {
  height: 40px;
  border-radius: 20px;
  padding: 0 14px;
  pointer-events: auto;
  cursor: pointer;
}
.chip.is-button:hover {
  background: #22303d;
}
.go {
  display: flex;
  min-height: 54px;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 16px;
  background: #3f76b0;
  padding: 0 16px;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.go:hover {
  background: #4a84c2;
}
.go.is-second {
  flex-grow: 0;
  background: #2b3a49;
  font-size: 15px;
}
.go.is-second:hover {
  background: #35475a;
}
.tile {
  display: flex;
  height: 68px;
  min-width: 0;
  flex: 1 1 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 14px;
  background: #22303d;
  color: #e8edf3;
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.tile:hover {
  background: #2b3a49;
}
.tile :deep(svg) {
  width: 21px;
  height: 21px;
  color: #8fd0ff;
}
.tile:focus-within {
  outline: 2px solid var(--chat-tick);
}
@media (min-width: 1024px) {
  .tile {
    height: 54px;
    flex-direction: row;
    gap: 8px;
    padding: 0 16px;
  }
}
.go:disabled,
.tile:disabled,
.tile.is-off {
  opacity: 0.4;
  pointer-events: none;
}
</style>
