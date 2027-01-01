<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import {
  AppWindow,
  ArrowLeft,
  Camera,
  CircleAlert,
  ClipboardCheck,
  ClipboardPaste,
  Download,
  Ellipsis,
  Gauge,
  Hand,
  Keyboard,
  KeyboardOff,
  LayoutGrid,
  Loader2,
  LogOut,
  Maximize,
  Minimize,
  PanelLeftClose,
  Monitor,
  MonitorDown,
  MonitorOff,
  MousePointer2,
  Scan,
  ScanLine,
  ShieldAlert,
  Smartphone,
  Upload,
  ZoomIn,
} from 'lucide-vue-next';
import DesktopFiles from '@/components/browser/remote/DesktopFiles.vue';
import PinPad from '@/components/browser/remote/PinPad.vue';
import RemoteKeys from '@/components/browser/remote/RemoteKeys.vue';
import RemoteSheet from '@/components/browser/remote/RemoteSheet.vue';
import RemoteStage from '@/components/browser/remote/RemoteStage.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { keyOfChar, keyOfCode, VK } from '@/utils/deskKeys';
import { useDesktop } from '@/utils/pcDesktop';
import { pcDesktopApi } from '@/utils/pcDesktopApi';
import { useRemoteFrame } from '@/utils/remoteFrame';

/** Điều khiển cả máy tính từ điện thoại hoặc từ máy tính khác. */
const emit = defineEmits<{ close: [] }>();
const store = usePcBrowserStore();
const toast = useToastStore();

const stage = ref<InstanceType<typeof RemoteStage> | null>(null);
const keys = ref<InstanceType<typeof RemoteKeys> | null>(null);
const seen = ref(false);
const desk = useDesktop(async (f) => {
  await stage.value?.tiles(f);
  seen.value = true;
});
const { state, end, lost, screens, screen, size, cursor, admin, blocked, low, say } = desk;
const { pinNote, pinWait } = desk;
const on = computed(() => state.value === 'on' && seen.value && !blocked.value);
const title = computed(() => desk.name.value || store.state?.system.hostname || 'Máy tính Windows');

const typing = ref(false);
const { turned, screen: view, spin, tight, wide, frameStyle, toLocal } = useRemoteFrame(typing);
/** Đang dùng máy tính khác: có chuột và bàn phím thật */
const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
const real = ref(fine.matches);
const onFine = (): void => void (real.value = fine.matches);

// ---- Chạm đâu bấm đó, hay rê như bàn di chuột ----
const PAD_KEY = 'supersonai_desktop_pad';
const pad = ref(localStorage.getItem(PAD_KEY) === '1');
function swapPad(): void {
  pad.value = !pad.value;
  localStorage.setItem(PAD_KEY, pad.value ? '1' : '0');
  tip();
}
const hint = ref('');
let hintTimer = 0;
function tip(first = false): void {
  window.clearTimeout(hintTimer);
  hint.value = real.value
    ? ''
    : first && !wide.value
      ? 'Bấm Xoay ngang để xem đầy màn hình'
      : pad.value
        ? 'Rê ngón tay để đưa chuột, chạm để bấm'
        : 'Giữ rồi nhấc tay để bấm chuột phải';
  hintTimer = window.setTimeout(() => (hint.value = ''), 4_500);
}
watch(on, (now) => now && tip(true), { once: true });

// ---- Gõ bằng thanh gõ chữ ----
const MODS = [
  { label: 'Ctrl', key: VK.ctrl },
  { label: 'Alt', key: VK.alt },
  { label: 'Shift', key: VK.shift },
  { label: 'Win', key: VK.win },
];
const mods = ref<number[]>([]);
const press = (...list: number[]): boolean => say('press', list);
/** Bấm một phím kèm các phím Ctrl, Alt đang bật sẵn */
function tapKey(key: number): void {
  press(...mods.value, key);
  mods.value = [];
}
async function toggleMod(key: number): Promise<void> {
  await keys.value?.flush();
  keys.value?.reset();
  mods.value = mods.value.includes(key)
    ? mods.value.filter((k) => k !== key)
    : [...mods.value, key];
}
async function send(body: Record<string, unknown>): Promise<unknown> {
  if (state.value !== 'on') return null;
  if (body.do === 'key') tapKey(keyOfCode(String(body.key)));
  else if (body.do === 'type') {
    for (let n = Number(body.del) || 0; n > 0; n--) press(8);
    const text = String(body.text || '');
    const key = mods.value.length ? keyOfChar(text[0] || '') : 0;
    if (key) {
      tapKey(key);
      // Chữ này là phím tắt chứ không phải chữ vừa gõ, xoá khỏi ô
      window.setTimeout(() => keys.value?.reset(), 0);
    } else if (text) say('t', text);
  }
  return {};
}
function openKeys(): void {
  if (typing.value) return keys.value?.close();
  stage.value?.aimMouse();
  keys.value?.start('text');
}
function stopKeys(): void {
  typing.value = false;
  mods.value = [];
  stage.value?.aim(null);
}
const ROW = [
  { label: 'Esc', code: 'Escape' },
  { label: 'Tab', code: 'Tab' },
];
const ARROWS = [
  { label: '←', name: 'Sang trái', code: 'ArrowLeft' },
  { label: '↓', name: 'Xuống', code: 'ArrowDown' },
  { label: '↑', name: 'Lên', code: 'ArrowUp' },
  { label: '→', name: 'Sang phải', code: 'ArrowRight' },
];

// ---- Chép, dán qua lại giữa hai máy ----
/** Máy tính vừa chép thứ không phải chữ (ảnh, tệp): lần dán tới để máy tính tự dán thứ đó */
let pcHolds = false;
async function copy(key = VK.c, quiet = false): Promise<void> {
  const got = desk.copy(key);
  const text = got.then((t) => {
    pcHolds = t === '';
    if (!t) throw new Error(t === null ? 'none' : 'other');
    return t;
  });
  try {
    // iPhone chỉ cho chép ngay trong cú chạm, nên đưa trước lời hứa rồi chữ tới sau
    if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
      const blob = text.then((t) => new Blob([t], { type: 'text/plain' }));
      blob.catch(() => undefined);
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
    } else await navigator.clipboard.writeText(await text);
    if (!quiet) toast.success('Đã chép về máy bạn đang cầm');
  } catch {
    const t = await got;
    if (t) toast.error('Trình duyệt không cho chép về máy này');
    else if (!quiet)
      toast.info(
        t === '' ? 'Đã chép trên máy tính. Ảnh, tệp thì bấm Lấy tệp để đưa về' : 'Chưa chọn chữ nào'
      );
  }
}
function pasteText(text: string): void {
  if (text && !pcHolds) say('paste', text);
  else press(VK.ctrl, VK.v);
}
async function paste(): Promise<void> {
  await keys.value?.flush();
  keys.value?.reset();
  if (pcHolds) return pasteText('');
  const text = await navigator.clipboard?.readText?.().catch(() => '');
  if (text) return pasteText(text);
  if (!typing.value) openKeys();
  toast.info('Giữ ngón tay vào ô gõ chữ rồi chọn Dán');
}

// ---- Bàn phím thật của máy tính khác ----
const mac = /Mac/.test(navigator.userAgent);
const held = new Set<string>();
let pasteTimer = 0;
const mine = (e: Event): boolean =>
  sheet.value !== '' ||
  typing.value ||
  state.value !== 'on' ||
  Boolean((e.target as HTMLElement | null)?.closest?.('input, textarea, select'));
/** Máy Mac dùng Command thay Ctrl */
const codeOf = (e: KeyboardEvent): number =>
  mac && e.code.startsWith('Meta') ? VK.ctrl : keyOfCode(e.code);
function onDown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && sheet.value) {
    sheet.value = '';
    return;
  }
  if (mine(e) || e.isComposing || e.key === 'F11') return;
  const combo = (e.ctrlKey || (mac && e.metaKey)) && !e.altKey && !e.shiftKey;
  if (combo && e.code === 'KeyV') {
    if (e.repeat) return e.preventDefault();
    // Để trình duyệt đưa chữ đang chép qua sự kiện dán, không có thì dán thứ máy tính đang giữ
    window.clearTimeout(pasteTimer);
    pasteTimer = window.setTimeout(() => pasteText(''), 200);
    return;
  }
  e.preventDefault();
  if (combo && (e.code === 'KeyC' || e.code === 'KeyX')) {
    if (!e.repeat) void copy(e.code === 'KeyC' ? VK.c : VK.x, true);
    return;
  }
  if (/^(Caps|Num|Scroll)Lock$/.test(e.code)) return;
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey && Array.from(e.key).length === 1;
  const key = codeOf(e);
  const capital = e.key !== e.key.toLowerCase();
  const letter = e.key.toLowerCase() !== e.key.toUpperCase();
  // Chữ có dấu từ bộ gõ, phím số bên phải, đang bật Caps Lock: gửi thẳng chữ cho đúng
  if (plain && (!key || e.key > '~' || (letter && capital !== e.shiftKey))) {
    say('t', e.key);
    return;
  }
  if (!key) return;
  held.add(e.code);
  say('k', key, 1);
}
function onUp(e: KeyboardEvent): void {
  if (!held.delete(e.code)) return;
  e.preventDefault();
  // Mac không báo nhấc phím khi còn giữ Command, nên nhả hết cho chắc
  if (mac && e.code.startsWith('Meta')) {
    held.clear();
    say('up');
  } else say('k', codeOf(e), 0);
}
function onPaste(e: ClipboardEvent): void {
  if (mine(e)) return;
  e.preventDefault();
  window.clearTimeout(pasteTimer);
  if (e.clipboardData?.files.length) return void sendFiles([...e.clipboardData.files]);
  pasteText(e.clipboardData?.getData('text/plain') || '');
}
/** Vừa sang chương trình khác thì có thể đã chép thứ mới ở máy này */
const onBlur = (): void => {
  held.clear();
  pcHolds = false;
};

// ---- Toàn màn hình ----
const full = ref(false);
const bar = ref(true);
type KeyLock = { lock?: () => Promise<void>; unlock?: () => void };
const keyLock = (navigator as Navigator & { keyboard?: KeyLock }).keyboard;
function onFull(): void {
  full.value = Boolean(document.fullscreenElement);
  bar.value = !full.value;
  // Để Esc, phím Windows, Alt Tab cũng tới được máy tính đang điều khiển
  if (full.value) void keyLock?.lock?.().catch(() => undefined);
  else {
    keyLock?.unlock?.();
    // Thoát toàn màn hình thì điện thoại cũng tự bỏ khoá ngang
    if (sideways.value) turned.value = false;
    sideways.value = false;
  }
}
function toggleFull(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  // Mở cả trang chứ không riêng khung này, để lời báo của app vẫn hiện được
  else
    document.documentElement
      .requestFullscreen?.()
      .catch(() => toast.error('Trình duyệt này không cho mở toàn màn hình'));
}

// ---- Xoay ngang trên điện thoại: hình chiếm hết màn hình, công cụ cất vào cạnh trái ----
const tools = ref(false);
/** Máy Android đã khoá ngang thật. iPhone không cho, nên khung tự quay */
const sideways = ref(false);
type Turnable = { lock?: (way: string) => Promise<void>; unlock?: () => void };
async function turnSide(): Promise<void> {
  hint.value = '';
  if (spin.value || sideways.value) {
    turned.value = false;
    sideways.value = false;
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    return;
  }
  turned.value = true;
  try {
    if (!document.documentElement.requestFullscreen) return;
    await document.documentElement.requestFullscreen();
    const way = window.screen.orientation as unknown as Turnable;
    if (!way?.lock) return;
    await way.lock('landscape');
    sideways.value = true;
  } catch {
    // Không khoá ngang được thì vẫn còn khung tự quay
  }
}
function runTool(t: Tool): void {
  tools.value = false;
  t.run();
}

// ---- Gửi tệp, lấy tệp ----
type Sheet = '' | 'menu' | 'files' | 'shot';
const sheet = ref<Sheet>('');
const sending = ref('');
const over = ref(false);
async function sendFiles(list: File[]): Promise<void> {
  if (!list.length || sending.value) return;
  let last = '';
  try {
    for (const [i, f] of list.entries()) {
      sending.value = list.length > 1 ? `Đang gửi ${i + 1} trên ${list.length}` : 'Đang gửi tệp';
      last = await pcDesktopApi.upload(store.conn, f);
    }
    toast.success(
      list.length > 1 ? `Đã gửi ${list.length} tệp vào Downloads` : `Đã lưu ${last} vào Downloads`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = '';
  }
}
function pickFiles(e: Event): void {
  const input = e.target as HTMLInputElement;
  const list = [...(input.files || [])];
  input.value = '';
  sheet.value = '';
  void sendFiles(list);
}
function onDrop(e: DragEvent): void {
  over.value = false;
  void sendFiles([...(e.dataTransfer?.files || [])]);
}

/** Chừa phần tai thỏ: khung tự quay thì cạnh trái là mép trên của điện thoại */
const notch = computed(() => `max(8px, env(safe-area-inset-${spin.value ? 'top' : 'left'}))`);

// ---- Chụp màn hình ----
const shooting = ref(false);
/** Ảnh nằm trong bộ nhớ tạm của máy tính, nút Dán sẽ dán ảnh đó */
async function shootScreen(): Promise<void> {
  if (shooting.value) return;
  sheet.value = '';
  // Chương trình trên máy tính còn bản cũ thì nhờ phím tắt của Windows, ảnh gồm mọi màn hình
  if (!store.canShot) {
    press(VK.win, 44);
    pcHolds = true;
    toast.success('Đã chụp cả màn hình. Bấm Dán ở chỗ cần để ảnh');
    return;
  }
  shooting.value = true;
  const ok = await desk.shot();
  shooting.value = false;
  if (!ok) return void toast.error('Máy tính chưa chụp được, thử lại giúp');
  pcHolds = true;
  toast.success(
    screens.value.length > 1
      ? `Đã chụp màn ${screen.value + 1}. Bấm Dán ở chỗ cần để ảnh`
      : 'Đã chụp màn hình. Bấm Dán ở chỗ cần để ảnh'
  );
}
/** Mở công cụ cắt ảnh của Windows */
function shootPart(): void {
  sheet.value = '';
  keys.value?.close();
  press(VK.win, VK.shift, 83);
  pcHolds = true;
  toast.info(
    real.value
      ? 'Kéo chuột khoanh vùng cần chụp, xong thì bấm Ctrl V để dán'
      : pad.value
        ? 'Giữ Chuột trái rồi rê để khoanh vùng, xong thì bấm Dán'
        : 'Giữ rồi kéo để khoanh vùng, xong thì bấm Dán'
  );
}
async function saveShot(): Promise<void> {
  sheet.value = '';
  const pic = await stage.value?.picture();
  if (!pic) return void toast.error('Chưa lấy được hình');
  const d = new Date();
  const two = (n: number): string => String(n).padStart(2, '0');
  const name = `man-hinh-${two(d.getDate())}${two(d.getMonth() + 1)}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.png`;
  const file = new File([pic], name, { type: 'image/png' });
  if (!real.value && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(pic);
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

// ---- Trạng thái ----
const sub = computed(() => {
  if (state.value === 'pin') return { text: 'Chờ nhập mã PIN', dot: 'bg-[#ffc857]' };
  if (state.value === 'end') return { text: 'Đã ngắt', dot: 'bg-[#7f90a0]' };
  if (lost.value) return { text: 'Mất nối, đang thử lại', dot: 'bg-[#ff9d8f]' };
  if (!seen.value) return { text: 'Đang nối', dot: 'bg-[#8fd0ff]' };
  if (blocked.value) return { text: 'Đang chờ bấm trên máy', dot: 'bg-[#ffc857]' };
  return { text: typing.value ? 'Đang gõ chữ' : 'Bạn đang điều khiển', dot: 'bg-[#5fd08a]' };
});
const ENDS: Record<string, string> = {
  token: 'Mã kết nối không đúng. Vào Kết nối PC để nhập lại.',
  off: 'Máy tính chưa có mã PIN. Ngồi ở máy tính, mở trang này để tạo mã.',
  taken: 'Một thiết bị khác vừa vào điều khiển.',
  kicked: 'Có người ở máy tính vừa bấm Ngắt.',
  locked: 'Máy tính vừa tắt điều khiển từ xa. Ngồi ở máy tính tạo mã PIN mới thì vào lại được.',
};
const endText = computed(
  () => end.value?.text || ENDS[end.value?.why || ''] || 'Phần điều khiển vừa dừng.'
);
const canRetry = computed(() => !['token', 'off', 'locked'].includes(end.value?.why || ''));
function again(): void {
  seen.value = false;
  desk.open();
}
function nextScreen(): void {
  desk.show((screen.value + 1) % Math.max(1, screens.value.length));
}
function toScreen(n: number): void {
  desk.show(n);
  sheet.value = '';
}
function combo(...list: number[]): void {
  sheet.value = '';
  press(...list);
}

interface Tool {
  label: string;
  icon: Component;
  off?: boolean;
  run: () => void;
}
const TOOLS = computed((): Tool[] => {
  const k = { label: 'Bàn phím', icon: Keyboard, off: !on.value, run: openKeys };
  const zoom = {
    label: stage.value?.whole ? 'Phóng to' : 'Thu nhỏ',
    icon: stage.value?.whole ? ZoomIn : Scan,
    off: !seen.value,
    run: () => stage.value?.toggle(),
  };
  const files = { label: 'Lấy tệp', icon: Download, off: !on.value, run: openFiles };
  const more = { label: 'Thêm', icon: Ellipsis, run: () => (sheet.value = 'menu') };
  const which = {
    label: `Màn ${screen.value + 1}`,
    icon: Monitor,
    off: state.value !== 'on',
    run: nextScreen,
  };
  const many = screens.value.length > 1;
  if (real.value && !wide.value) {
    return [
      ...(many ? [which] : []),
      zoom,
      files,
      k,
      {
        label: full.value ? 'Thu về cửa sổ' : 'Toàn màn hình',
        icon: full.value ? Minimize : Maximize,
        run: toggleFull,
      },
    ];
  }
  const rest = [
    k,
    { label: 'Dán', icon: ClipboardPaste, off: !on.value, run: () => void paste() },
    zoom,
  ];
  const swap = {
    label: pad.value ? 'Chạm' : 'Chuột',
    icon: pad.value ? Hand : MousePointer2,
    run: swapPad,
  };
  const leave = { label: 'Thoát', icon: LogOut, run: () => emit('close') };
  const turn = {
    label: spin.value || sideways.value ? 'Xoay dọc' : 'Xoay ngang',
    icon: Smartphone,
    run: () => void turnSide(),
  };
  return wide.value
    ? [
        ...rest,
        swap,
        ...(many ? [which] : []),
        ...(spin.value || sideways.value ? [turn] : []),
        more,
        leave,
      ]
    : [...rest, turn, swap];
});
function openFiles(): void {
  sheet.value = 'files';
}

/** Hai nút chuột to ở kiểu bàn di: giữ nút này, tay kia rê là kéo thả */
function button(n: number, down: boolean, e: PointerEvent): void {
  if (down) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  say('b', n, down ? 1 : 0);
}

onMounted(() => {
  fine.addEventListener('change', onFine);
  window.addEventListener('keydown', onDown, true);
  window.addEventListener('keyup', onUp, true);
  window.addEventListener('paste', onPaste, true);
  window.addEventListener('blur', onBlur);
  document.addEventListener('fullscreenchange', onFull);
  if (document.fullscreenElement) onFull();
  desk.open();
});
onBeforeUnmount(() => {
  fine.removeEventListener('change', onFine);
  window.removeEventListener('keydown', onDown, true);
  window.removeEventListener('keyup', onUp, true);
  window.removeEventListener('paste', onPaste, true);
  window.removeEventListener('blur', onBlur);
  document.removeEventListener('fullscreenchange', onFull);
  window.clearTimeout(hintTimer);
  window.clearTimeout(pasteTimer);
  keyLock?.unlock?.();
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
});
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[60] overflow-hidden overscroll-none bg-[#0e1621]"
      @dragenter.prevent="over = on"
      @dragover.prevent
      @drop.prevent="onDrop"
    >
      <section
        data-remote-root="1"
        class="absolute top-0 left-0 flex origin-top-left overflow-hidden bg-[#0e1621] text-sm text-slate-200"
        :class="wide ? 'flex-row' : 'flex-col'"
        :style="frameStyle"
        :aria-label="`Điều khiển ${title}`"
      >
        <header
          v-if="!wide && !tight && (bar || state !== 'on')"
          class="flex shrink-0 items-center gap-0.5 border-b border-black/35 bg-[#17212b] px-1 pt-[max(4px,env(safe-area-inset-top))] pb-1"
        >
          <button type="button" class="big" aria-label="Quay lại" @click="emit('close')">
            <ArrowLeft class="h-5 w-5" />
          </button>
          <div class="min-w-0 flex-1 px-1">
            <p class="truncate text-base leading-snug font-bold text-white">{{ title }}</p>
            <p
              class="flex items-center gap-1.5 text-[13px] leading-snug text-[#a9b8c7]"
              aria-live="polite"
            >
              <span class="h-2 w-2 shrink-0 rounded-full" :class="sub.dot" />
              <span class="truncate">{{ sub.text }}</span>
            </p>
          </div>
          <template v-if="real">
            <label class="bar cursor-pointer" :class="on ? '' : 'pointer-events-none opacity-40'">
              <Upload class="h-4.5 w-4.5" />
              <span class="max-lg:hidden">Gửi tệp</span>
              <input
                type="file"
                multiple
                class="sr-only"
                aria-label="Gửi tệp"
                :disabled="!on"
                @change="pickFiles"
              />
            </label>
            <button
              v-for="t in TOOLS"
              :key="t.label"
              type="button"
              class="bar"
              :title="t.label"
              :aria-label="t.label"
              :disabled="t.off"
              @click="t.run"
            >
              <component :is="t.icon" class="h-4.5 w-4.5" />
              <span class="max-lg:hidden">{{ t.label }}</span>
            </button>
            <button v-if="full" type="button" class="bar" title="Ẩn thanh này" @click="bar = false">
              Ẩn thanh này
            </button>
          </template>
          <button
            v-else-if="screens.length > 1"
            type="button"
            class="bar"
            :aria-label="`Đang xem màn ${screen + 1}, bấm để đổi`"
            :disabled="state !== 'on'"
            @click="nextScreen"
          >
            <Monitor class="h-4.5 w-4.5" />
            Màn {{ screen + 1 }}
          </button>
          <button type="button" class="big" aria-label="Thêm tuỳ chọn" @click="sheet = 'menu'">
            <Ellipsis class="h-5 w-5" />
          </button>
        </header>

        <RemoteStage
          ref="stage"
          :w="size.w"
          :h="size.h"
          :to-local="toLocal"
          :can-act="on"
          :desk="pad && !real ? 'pad' : 'touch'"
          :cursor="cursor"
          @say="(line) => on && say(...line)"
        >
          <button
            v-if="full && !bar && !wide && state === 'on'"
            type="button"
            class="absolute top-0 left-1/2 flex h-7 -translate-x-1/2 cursor-pointer items-center rounded-b-xl bg-[#0e1621]/80 px-4 text-[13px] text-[#c3cfda] opacity-60 hover:opacity-100"
            @pointerdown.stop
            @pointermove.stop
            @pointerup.stop
            @click="bar = true"
          >
            Hiện thanh công cụ
          </button>
          <span
            v-if="hint && on && !admin"
            class="note"
            :class="wide ? '!left-17' : ''"
            role="status"
          >
            <component :is="pad ? MousePointer2 : Hand" class="h-4 w-4 shrink-0" />
            {{ hint }}
          </span>
          <span
            v-if="admin && on"
            class="note !bg-[#3a301c] !text-[#ffc857]"
            :class="wide ? '!left-17' : ''"
            role="status"
          >
            <ShieldAlert class="h-4 w-4 shrink-0" />
            Cửa sổ đang mở chạy quyền quản trị, không bấm vào được. Bấm sang cửa sổ khác thì vẫn
            được.
          </span>
          <span v-if="sending" class="note !top-auto !bottom-3" role="status">
            <Loader2 class="h-4 w-4 shrink-0 animate-spin" />
            {{ sending }}
          </span>
          <div
            v-if="over"
            class="absolute inset-2 flex items-center justify-center rounded-2xl border-2 border-dashed border-[#8fd0ff] bg-[#0a1018]/80 text-base font-semibold text-white"
            @dragleave="over = false"
          >
            Thả vào đây để gửi sang Downloads
          </div>

          <div
            v-if="state !== 'on' || !seen || blocked"
            class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0a1018]/88 p-6 text-center text-[15px] text-[#c3cfda]"
            @pointerdown.stop
            @pointermove.stop
            @pointerup.stop
          >
            <template v-if="state === 'pin'">
              <PinPad
                title="Nhập mã PIN"
                :sub="wide ? undefined : `Để điều khiển ${title}`"
                :note="pinNote"
                :wait-until="pinWait"
                :wide="wide"
                @done="desk.enter"
              />
              <button
                type="button"
                class="pbtn !min-h-11 !bg-transparent"
                :class="wide ? 'absolute top-2 left-2' : ''"
                @click="emit('close')"
              >
                <ArrowLeft class="h-4.5 w-4.5" />
                Quay lại
              </button>
            </template>
            <template v-else-if="state === 'end'">
              <component
                :is="end?.why === 'failed' ? CircleAlert : MonitorOff"
                class="h-8 w-8 text-[#93a3b4]"
              />
              <p class="max-w-sm">{{ endText }}</p>
              <button v-if="canRetry" type="button" class="pbtn is-main !min-h-11" @click="again">
                Vào lại
              </button>
              <button v-else type="button" class="pbtn !min-h-11" @click="emit('close')">
                Quay lại
              </button>
            </template>
            <template v-else-if="state !== 'on' || !seen">
              <Loader2 class="h-7 w-7 animate-spin" />
              {{ lost ? 'Chưa nối được với máy tính, đang thử lại' : 'Đang nối với máy tính' }}
            </template>
            <template v-else>
              <ShieldAlert class="h-9 w-9 text-[#ffc857]" />
              <p class="text-base font-bold text-white">Windows đang chặn, không bấm từ xa được</p>
              <p class="max-w-sm">
                Máy tính đang hỏi quyền quản trị hoặc đang ở màn hình khoá. Bấm
                <b class="text-white">Yes</b> trên máy tính, hoặc chờ khoảng 2 phút cho bảng hỏi tự
                tắt.
              </p>
            </template>
          </div>
        </RemoteStage>

        <div
          v-if="wide && !tools && state !== 'pin'"
          class="absolute top-3 left-3 z-10 flex flex-col gap-2.5"
        >
          <button
            type="button"
            class="float"
            aria-label="Hiện công cụ"
            title="Hiện công cụ"
            @click="tools = true"
          >
            <Ellipsis class="h-5 w-5" />
          </button>
          <button
            type="button"
            class="float"
            aria-label="Bàn phím"
            title="Bàn phím"
            :disabled="!on"
            @click="openKeys"
          >
            <Keyboard class="h-5 w-5" />
          </button>
        </div>
        <div
          v-if="!real || wide || typing"
          :class="
            !wide
              ? 'flex shrink-0 flex-col bg-[#17212b]'
              : tools
                ? 'absolute inset-y-0 left-0 z-10 flex flex-col justify-between gap-2 overflow-y-auto bg-[#17212b] p-2 shadow-2xl'
                : 'contents'
          "
          :style="wide && tools ? { paddingLeft: notch } : undefined"
        >
          <div v-if="wide && tools" class="flex w-[160px] items-center gap-1.5 pl-1">
            <span class="h-2 w-2 shrink-0 rounded-full" :class="sub.dot" />
            <span class="min-w-0 flex-1 truncate text-[13px] text-[#a9b8c7]" aria-live="polite">{{
              sub.text
            }}</span>
            <button type="button" class="big" aria-label="Cất công cụ" @click="tools = false">
              <PanelLeftClose class="h-5 w-5" />
            </button>
          </div>

          <div
            v-if="pad && !real && !typing && (!wide || tools)"
            class="flex gap-2"
            :class="wide ? 'w-[160px]' : 'px-2.5 pt-2.5'"
          >
            <button
              v-for="(name, n) in ['Chuột trái', 'Chuột phải']"
              :key="name"
              type="button"
              class="click"
              :class="wide ? '!h-13 !text-[13px]' : ''"
              :disabled="!on"
              @pointerdown.prevent="button(n, true, $event)"
              @pointerup="button(n, false, $event)"
              @pointercancel="button(n, false, $event)"
              @contextmenu.prevent
            >
              {{ name }}
            </button>
          </div>

          <RemoteKeys
            ref="keys"
            :open="typing"
            :tight="tight"
            :send="send"
            hint="Gõ ở đây, chữ hiện trên máy tính"
            @open="typing = true"
            @close="stopKeys"
            @paste="paste"
          >
            <div v-if="!tight" class="grid grid-cols-6 gap-1.5">
              <button
                v-for="m in MODS"
                :key="m.label"
                type="button"
                class="pkey"
                :class="mods.includes(m.key) ? 'is-on' : ''"
                :aria-pressed="mods.includes(m.key)"
                @pointerdown.prevent
                @click="toggleMod(m.key)"
              >
                {{ m.label }}
              </button>
              <button
                v-for="k in ROW"
                :key="k.label"
                type="button"
                class="pkey"
                @pointerdown.prevent
                @click="keys?.press(k.code)"
              >
                {{ k.label }}
              </button>
              <button type="button" class="pkey" @pointerdown.prevent @click="copy()">Chép</button>
              <button type="button" class="pkey" @pointerdown.prevent @click="paste">Dán</button>
              <button
                v-for="k in ARROWS"
                :key="k.label"
                type="button"
                class="pkey"
                :aria-label="k.name"
                @pointerdown.prevent
                @click="keys?.press(k.code)"
              >
                {{ k.label }}
              </button>
            </div>
            <div v-if="!tight" class="flex gap-1.5">
              <button
                type="button"
                class="pkey is-row"
                :disabled="!on || shooting"
                @pointerdown.prevent
                @click="sheet = 'shot'"
              >
                <Camera class="h-4.5 w-4.5" />
                Chụp màn hình
              </button>
              <button type="button" class="pkey is-row" @click="keys?.close()">
                <KeyboardOff class="h-4.5 w-4.5" />
                Ẩn bàn phím
              </button>
            </div>
          </RemoteKeys>

          <nav
            v-if="!typing && (wide ? tools : !real)"
            aria-label="Công cụ điều khiển"
            :class="
              wide
                ? 'grid w-[160px] grid-cols-2 gap-2'
                : 'flex gap-1 px-2 pt-1.5 pb-[max(8px,env(safe-area-inset-bottom))]'
            "
          >
            <button
              v-for="t in TOOLS"
              :key="t.label"
              type="button"
              class="tool"
              :class="wide ? 'is-wide' : ''"
              :disabled="t.off"
              @click="runTool(t)"
            >
              <component :is="t.icon" class="h-5.5 w-5.5" />
              {{ t.label }}
            </button>
          </nav>
        </div>

        <RemoteSheet v-if="sheet === 'menu'" :title="title" @close="sheet = ''">
          <div v-if="screens.length > 1" class="mb-2 flex gap-2.5">
            <button
              v-for="(s, i) in screens"
              :key="i"
              type="button"
              class="flex h-16 flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl text-[15px] font-semibold text-white"
              :class="i === screen ? 'bg-[#22384f] ring-2 ring-(--chat-tick)' : 'bg-[#1d2935]'"
              :aria-pressed="i === screen"
              @click="toScreen(i)"
            >
              <Monitor class="h-5 w-5" />
              Màn {{ i + 1 }}
            </button>
          </div>
          <button type="button" class="line" :disabled="!on" @click="combo(VK.win)">
            <LayoutGrid class="h-5 w-5 text-[#a5b3c2]" />
            Mở nút Start
          </button>
          <button type="button" class="line" :disabled="!on" @click="combo(VK.win, 9)">
            <AppWindow class="h-5 w-5 text-[#a5b3c2]" />
            Chuyển cửa sổ đang mở
          </button>
          <button type="button" class="line" :disabled="!on" @click="combo(VK.win, VK.d)">
            <MonitorDown class="h-5 w-5 text-[#a5b3c2]" />
            Hiện màn hình nền
          </button>
          <button type="button" class="line" :disabled="!on || shooting" @click="sheet = 'shot'">
            <Camera class="h-5 w-5 text-[#a5b3c2]" />
            Chụp màn hình
          </button>
          <label class="line" :class="on && !sending ? '' : 'pointer-events-none opacity-40'">
            <Upload class="h-5 w-5 text-[#a5b3c2]" />
            <span>
              Gửi tệp sang máy tính
              <span class="block text-[13px] text-[#a9b8c7]">Lưu vào thư mục Downloads</span>
            </span>
            <input type="file" multiple class="sr-only" @change="pickFiles" />
          </label>
          <button type="button" class="line" :disabled="!on" @click="openFiles">
            <Download class="h-5 w-5 text-[#a5b3c2]" />
            <span>
              Lấy tệp về
              <span class="block text-[13px] text-[#a9b8c7]">Từ Downloads và màn hình nền</span>
            </span>
          </button>
          <button
            type="button"
            class="line"
            :aria-pressed="low"
            :disabled="state !== 'on'"
            @click="desk.setLow(!low)"
          >
            <Gauge class="h-5 w-5 text-[#a5b3c2]" />
            <span>
              {{ low ? 'Hiện rõ trở lại' : 'Mờ hơn cho đỡ giật' }}
              <span class="block text-[13px] text-[#a9b8c7]">{{
                low ? 'Đang để mờ cho nhẹ mạng' : 'Dùng khi mạng yếu'
              }}</span>
            </span>
          </button>
          <button type="button" class="line !text-[#ffb4a8]" @click="emit('close')">
            <LogOut class="h-5 w-5" />
            Ngắt điều khiển
          </button>
        </RemoteSheet>
        <RemoteSheet v-else-if="sheet === 'shot'" title="Chụp màn hình" @close="sheet = ''">
          <button
            type="button"
            class="line"
            :disabled="!on"
            @pointerdown.prevent
            @click="shootScreen"
          >
            <ClipboardCheck class="h-5 w-5 text-[#a5b3c2]" />
            <span>
              Chụp để dán
              <span class="block text-[13px] text-[#a9b8c7]"
                >Ảnh nằm trên máy tính, bấm Dán ở đâu cũng được</span
              >
            </span>
          </button>
          <button
            type="button"
            class="line"
            :disabled="!on"
            @pointerdown.prevent
            @click="shootPart"
          >
            <ScanLine class="h-5 w-5 text-[#a5b3c2]" />
            <span>
              Chụp một vùng
              <span class="block text-[13px] text-[#a9b8c7]">Khoanh chỗ cần chụp rồi dán</span>
            </span>
          </button>
          <button type="button" class="line" :disabled="!on" @pointerdown.prevent @click="saveShot">
            <Download class="h-5 w-5 text-[#a5b3c2]" />
            <span>
              {{ real ? 'Lưu ảnh về máy này' : 'Lưu ảnh về điện thoại' }}
              <span class="block text-[13px] text-[#a9b8c7]">Chụp đúng màn hình đang xem</span>
            </span>
          </button>
        </RemoteSheet>
        <DesktopFiles v-else-if="sheet === 'files'" @close="sheet = ''" />
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.big {
  display: inline-flex;
  flex: none;
  width: 44px;
  height: 44px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: #c3cfda;
  cursor: pointer;
}
.bar {
  display: inline-flex;
  flex: none;
  height: 44px;
  align-items: center;
  gap: 7px;
  border-radius: 12px;
  padding: 0 11px;
  color: #c3cfda;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.float {
  display: flex;
  width: 44px;
  height: 44px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: rgb(23 33 43 / 0.82);
  color: #fff;
  box-shadow: 0 0 0 1px rgb(255 255 255 / 0.16);
  cursor: pointer;
}
.float:disabled {
  opacity: 0.4;
}
.big:hover,
.bar:hover {
  background: rgb(255 255 255 / 0.07);
}
.bar:disabled,
.tool:disabled,
.click:disabled,
.line:disabled {
  opacity: 0.4;
  pointer-events: none;
}
.note {
  position: absolute;
  top: 10px;
  left: 10px;
  display: flex;
  max-width: min(440px, calc(100% - 128px));
  min-height: 32px;
  align-items: center;
  gap: 7px;
  border-radius: 16px;
  background: rgb(14 22 33 / 0.88);
  padding: 5px 12px;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  pointer-events: none;
}
.tool {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  height: 56px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border-radius: 14px;
  color: #c3cfda;
  font-size: 12.5px;
  line-height: 16px;
  white-space: nowrap;
  cursor: pointer;
}
.tool:active {
  background: #2b5278;
}
.tool.is-wide {
  height: 54px;
  background: #22303d;
  color: #fff;
}
.click {
  flex: 1 1 0;
  height: 54px;
  border-radius: 14px;
  background: #2b3a49;
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  touch-action: none;
  user-select: none;
  cursor: pointer;
}
.click:active {
  background: #3f76b0;
}
.pkey {
  height: 42px;
  border-radius: 11px;
  background: #2b3a49;
  color: #e8edf3;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.pkey.is-row {
  display: flex;
  flex: 1 1 0;
  align-items: center;
  justify-content: center;
  gap: 7px;
}
.pkey:disabled {
  opacity: 0.4;
}
.pkey:active,
.pkey.is-on {
  background: #3f76b0;
  color: #fff;
}
.line {
  display: flex;
  width: 100%;
  min-height: 48px;
  align-items: center;
  gap: 14px;
  border-radius: 12px;
  padding: 6px 12px;
  text-align: left;
  font-size: 15px;
  cursor: pointer;
}
.line:hover {
  background: rgb(255 255 255 / 0.07);
}
.line :deep(svg) {
  flex: none;
}
</style>
