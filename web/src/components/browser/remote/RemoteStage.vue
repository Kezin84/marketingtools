<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChevronDown, ChevronUp } from 'lucide-vue-next';
import type { DeskCursor, DeskFrame } from '@/utils/pcDesktop';

/**
 * Hình trang đang mở. Một ngón: kéo ngang để xem phần khuất, kéo dọc để cuộn trang, chạm để bấm,
 * giữ rồi kéo để kéo thả. Hai ngón: phóng to, thu nhỏ.
 *
 * Có desk là đang xem cả máy tính: mọi thao tác gửi thẳng thành chuột qua sự kiện say. touch: chạm
 * đâu bấm đó, giữ rồi nhấc là chuột phải. pad: cả khung là bàn di chuột. Cắm chuột thật thì dùng như
 * chuột của máy đó.
 */
const props = defineProps<{
  w: number;
  h: number;
  /** Đổi toạ độ màn hình sang toạ độ trong khung, vì khung có thể đang xoay ngang */
  toLocal: (e: { clientX: number; clientY: number }) => { x: number; y: number };
  canAct: boolean;
  /** Địa chỉ trang, đổi trang thì canh lại chỗ xem */
  page?: string;
  mass?: number[];
  desk?: 'touch' | 'pad';
  cursor?: DeskCursor;
  /** Mở ra là thấy trọn hình, kể cả khi cầm dọc */
  wholeFirst?: boolean;
}>();
const emit = defineEmits<{
  tap: [x: number, y: number];
  drag: [points: Array<[number, number]>];
  scroll: [move: { x: number; y: number; dx: number; dy: number }];
  denied: [];
  lift: [];
  say: [line: unknown[]];
}>();

const stage = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const area = ref({ w: 0, h: 0 });
const zoom = ref(1);
const pan = ref({ x: 0, y: 0 });

const fit = computed(() =>
  props.w && area.value.w ? Math.min(area.value.w / props.w, area.value.h / props.h) : 1
);
/** Cầm dọc thì phóng cho trang cao vừa khung, chữ mới đủ to để đọc */
const tall = computed(() =>
  props.h && area.value.w < area.value.h
    ? Math.max(fit.value, Math.min(1.1, area.value.h / props.h))
    : fit.value
);
const base = computed(() => (props.wholeFirst ? fit.value : tall.value));
const whole = computed(() => zoom.value <= fit.value * 1.02);

function clamp(): void {
  const { w, h } = area.value;
  const edge = (size: number, room: number, at: number): number =>
    size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, at));
  pan.value = {
    x: edge(props.w * zoom.value, w, pan.value.x),
    y: edge(props.h * zoom.value, h, pan.value.y),
  };
}
function setZoom(to: number, at = { x: area.value.w / 2, y: area.value.h / 2 }): void {
  const next = Math.min(3, Math.max(fit.value, to));
  const k = next / zoom.value;
  pan.value = { x: at.x - (at.x - pan.value.x) * k, y: at.y - (at.y - pan.value.y) * k };
  zoom.value = next;
  clamp();
  peek();
}
function reset(): void {
  zoom.value = base.value;
  pan.value = { x: (area.value.w - props.w * zoom.value) / 2, y: 0 };
  if (props.desk && props.cursor) showAt(props.cursor);
  clamp();
  settle(true);
  if (aimed) showAt(aimed);
  peek();
}
const toggle = (): void => {
  if (!whole.value) setZoom(fit.value);
  else setZoom(tall.value > fit.value * 1.02 ? tall.value : fit.value * 1.7);
};
/**
 * Cầm dọc chỉ thấy một phần bề ngang, nên canh vào chỗ nhiều nội dung nhất. Đang xem chỗ khác mà chỗ
 * đó vẫn có nội dung thì để yên.
 */
function settle(always = false): void {
  const mass = props.mass;
  const see = area.value.w / zoom.value;
  if (!mass?.length || !props.w || see >= props.w) return;
  const step = props.w / mass.length;
  const sum = (from: number): number =>
    mass.reduce((all, m, i) => {
      const part = Math.min(from + see, (i + 1) * step) - Math.max(from, i * step);
      return all + (part > 0 ? (m * part) / step : 0);
    }, 0);
  let best = 0;
  let first = 0;
  let last = 0;
  for (let x = 0; ; x = Math.min(props.w - see, x + step / 2)) {
    const now = sum(x);
    if (now > best * 1.005 + 0.01) {
      best = now;
      first = x;
      last = x;
    } else if (best && now > best * 0.995) last = x;
    if (x >= props.w - see) break;
  }
  if (!best) return;
  if (!always && sum(-pan.value.x / zoom.value) > best * 0.6) return;
  // Nội dung nằm sát mép trái thì giữ mép trái, nằm giữa thì canh giữa
  pan.value.x = -(first ? (first + last) / 2 : 0) * zoom.value;
  clamp();
}
/** Trang vừa mở còn tải dần nên canh lại vài lần, người xem chạm vào là thôi */
let fresh: '' | 'new' | 'next' = 'new';
let freshUntil = 0;
/** Đã tự kéo ngang thì sang trang khác vẫn giữ chỗ đang xem */
let moved = false;
watch(
  () => props.page,
  (now, old) => {
    if (!now) return;
    fresh = old && moved ? 'next' : 'new';
    freshUntil = 0;
  }
);
watch(
  () => props.mass,
  (mass) => {
    if (!fresh || touches.size || aimed || !mass?.some(Boolean)) return;
    freshUntil ||= Date.now() + 2_500;
    if (Date.now() > freshUntil) fresh = '';
    else settle(fresh === 'new');
  }
);

/** Ô đang gõ: bàn phím che bớt hay xoay máy thì vẫn kéo cho thấy ô này */
let aimed: Spot | null = null;
function aim(at: Spot | null): void {
  aimed = at;
  if (at) showAt(at);
}
function showAt({ x, y }: Spot): void {
  const sx = x * zoom.value + pan.value.x;
  const sy = y * zoom.value + pan.value.y;
  const { w, h } = area.value;
  if (sx < 30 || sx > w - 60) pan.value.x += w * 0.3 - sx;
  if (sy < 30 || sy > h - 40) pan.value.y += h * 0.45 - sy;
  clamp();
}

// ---- Khung nhỏ cho biết đang xem phần nào ----
const peeking = ref(false);
let peekTimer = 0;
function peek(): void {
  peeking.value = true;
  window.clearTimeout(peekTimer);
  peekTimer = window.setTimeout(() => (peeking.value = false), 1_400);
}
const view = computed(() => {
  const share = (room: number, size: number): number => Math.min(1, room / (size * zoom.value));
  const at = (p: number, size: number): number => Math.max(0, -p / (size * zoom.value));
  return {
    left: `${at(pan.value.x, props.w) * 100}%`,
    top: `${at(pan.value.y, props.h) * 100}%`,
    width: `${share(area.value.w, props.w) * 100}%`,
    height: `${share(area.value.h, props.h) * 100}%`,
  };
});

// ---- Ngón tay ----
interface Spot {
  x: number;
  y: number;
}
const inStage = (e: PointerEvent | WheelEvent): Spot => {
  const p = props.toLocal(e);
  let el: HTMLElement | null = stage.value;
  while (el && !el.dataset.remoteRoot) {
    p.x -= el.offsetLeft;
    p.y -= el.offsetTop;
    el = el.offsetParent as HTMLElement | null;
  }
  return p;
};
const onPage = (p: Spot): Spot => ({
  x: Math.round((p.x - pan.value.x) / zoom.value),
  y: Math.round((p.y - pan.value.y) / zoom.value),
});
const isOn = (p: Spot): boolean => p.x >= 0 && p.y >= 0 && p.x < props.w && p.y < props.h;

const touches = new Map<number, Spot>();
let mode: '' | 'wait' | 'pan' | 'scroll' | 'hold' | 'pinch' | 'drag' | 'rove' | 'two' = '';
let from: Spot = { x: 0, y: 0 };
let last: Spot = { x: 0, y: 0 };
let speed = 0;
let movedAt = 0;
let holdTimer = 0;
let glide = 0;
let path: Array<[number, number]> = [];
let gap = 0;
const ring = ref<(Spot & { kind: 'tap' | 'hold'; id: number }) | null>(null);
let ringTimer = 0;
function showRing(p: Spot, kind: 'tap' | 'hold'): void {
  window.clearTimeout(ringTimer);
  ring.value = { ...p, kind, id: Date.now() };
  if (kind === 'tap') ringTimer = window.setTimeout(() => (ring.value = null), 420);
}

// ---- Chuột của máy tính ----
const inside = (p: Spot): Spot => ({
  x: Math.max(0, Math.min(props.w - 1, p.x)),
  y: Math.max(0, Math.min(props.h - 1, p.y)),
});
/** Chỗ con trỏ đang đứng. Đang rê thì tin ngón tay, máy tính báo về luôn chậm hơn một nhịp */
const mouse = ref<Spot>({ x: 0, y: 0 });
let rovedAt = 0;
watch(
  () => props.cursor,
  (c) => {
    if (c && Date.now() - rovedAt > 400) mouse.value = { x: c.x, y: c.y };
  }
);
/** Gom các lần rê, cuộn trong một khung hình thành một lệnh */
let goTo: Spot | null = null;
let wheel = { x: 0, y: 0 };
let sending = 0;
function queue(): void {
  sending ||= requestAnimationFrame(flush);
}
function flush(): void {
  cancelAnimationFrame(sending);
  sending = 0;
  if (goTo) emit('say', ['m', goTo.x, goTo.y]);
  goTo = null;
  if (Math.abs(wheel.x) >= 1 || Math.abs(wheel.y) >= 1) {
    emit('say', ['w', Math.round(wheel.x), Math.round(wheel.y)]);
    wheel = { x: 0, y: 0 };
  }
}
function rove(to: Spot): void {
  const at = inside(to);
  rovedAt = Date.now();
  mouse.value = at;
  goTo = { x: Math.round(at.x), y: Math.round(at.y) };
  queue();
}
function roll(dx: number, dy: number): void {
  wheel.x += dx;
  wheel.y += dy;
  queue();
}
function press(button: number, down: boolean, at?: Spot): void {
  flush();
  emit('say', at ? ['b', button, down ? 1 : 0, at.x, at.y] : ['b', button, down ? 1 : 0]);
  if (at) mouse.value = at;
}
let tapped = { x: 0, y: 0, t: 0 };
/** Chạm hai cái liền nhau thì cái sau bấm đúng chỗ cái trước, Windows mới tính là bấm đúp */
function click(button: number, at?: Spot): void {
  if (at && button === 0) {
    const now = Date.now();
    const near = Math.hypot(at.x - tapped.x, at.y - tapped.y) * zoom.value < 32;
    if (near && now - tapped.t < 480) at = { x: tapped.x, y: tapped.y };
    tapped = { ...at, t: now };
  }
  press(button, true, at);
  press(button, false);
}
/** Rê tới mép thì hình trôi theo để luôn thấy con trỏ */
function follow(): void {
  const { w, h } = area.value;
  const x = mouse.value.x * zoom.value + pan.value.x;
  const y = mouse.value.y * zoom.value + pan.value.y;
  const mx = Math.min(70, w / 4);
  const my = Math.min(70, h / 4);
  pan.value = {
    x: pan.value.x + Math.max(0, mx - x) - Math.max(0, x - w + mx),
    y: pan.value.y + Math.max(0, my - y) - Math.max(0, y - h + my),
  };
  clamp();
}
let pressed = 0;
/** Chuột thật: nút nào đang giữ thì máy tính cũng giữ nút đó */
function realMouse(e: PointerEvent): void {
  const at = onPage(inStage(e));
  // Đầu trỏ ở vùng trống quanh hình thì chỉ nhận khi đang kéo dở
  if (!isOn(at) && !pressed) return;
  rove(at);
  const now = e.type === 'pointercancel' ? 0 : e.buttons;
  for (const [bit, button] of [
    [1, 0],
    [2, 1],
    [4, 2],
  ] as const) {
    if ((now & bit) !== (pressed & bit)) press(button, Boolean(now & bit));
  }
  pressed = now & 7;
}
/** Nút cuộn bên cạnh bàn di chuột: giữ thì cuộn đều */
let strip = 0;
function stripDown(way: number): void {
  window.clearInterval(strip);
  roll(0, way * 100);
  strip = window.setInterval(() => roll(0, way * 45), 70);
}
const stripUp = (): void => window.clearInterval(strip);

/** Kéo dọc: còn phần khuất thì kéo hình trước, hết rồi mới cuộn trang */
function moveY(dy: number, at: Spot): void {
  const before = pan.value.y;
  pan.value.y += dy;
  clamp();
  const left = dy - (pan.value.y - before);
  if (props.desk) return roll(0, -left / zoom.value);
  if (Math.abs(left) > 0.1) emit('scroll', { ...onPage(at), dx: 0, dy: -left / zoom.value });
}
function onDown(e: PointerEvent): void {
  if (e.pointerType === 'mouse' && e.button !== 0 && !props.desk) return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  if (props.desk && e.pointerType === 'mouse') return realMouse(e);
  cancelAnimationFrame(glide);
  fresh = '';
  const p = inStage(e);
  touches.set(e.pointerId, p);
  window.clearTimeout(holdTimer);
  if (touches.size === 2) {
    if (mode === 'drag') press(0, false);
    mode = props.desk === 'pad' ? 'two' : 'pinch';
    from = { x: 0, y: 0 };
    movedAt = e.timeStamp;
    const [a, b] = [...touches.values()] as [Spot, Spot];
    gap = Math.hypot(a.x - b.x, a.y - b.y);
    last = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    ring.value = null;
    return;
  }
  if (touches.size > 1) return;
  mode = 'wait';
  from = p;
  last = p;
  speed = 0;
  holdTimer = window.setTimeout(() => {
    if (mode !== 'wait' || !props.canAct) return;
    mode = 'hold';
    path = [[onPage(from).x, onPage(from).y]];
    showRing(from, 'hold');
    navigator.vibrate?.(15);
  }, 450);
}
function onMove(e: PointerEvent): void {
  if (props.desk && e.pointerType === 'mouse') return realMouse(e);
  if (!touches.has(e.pointerId)) return;
  const p = inStage(e);
  touches.set(e.pointerId, p);
  if (mode === 'two' && touches.size > 1) {
    // Bàn di chuột: hai ngón đi cùng chiều là cuộn, xa gần nhau là phóng to
    const [a, b] = [...touches.values()] as [Spot, Spot];
    const now = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (Math.abs(now - gap) > 24) mode = 'pinch';
    else if (from.x || Math.abs(mid.y - last.y) > 8 || Math.abs(mid.x - last.x) > 8) {
      from.x = 1;
      roll((last.x - mid.x) * 2.4, (last.y - mid.y) * 2.4);
      last = mid;
    }
    return;
  }
  if (mode === 'pinch') {
    if (touches.size < 2) return;
    const [a, b] = [...touches.values()] as [Spot, Spot];
    const now = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    pan.value = { x: pan.value.x + mid.x - last.x, y: pan.value.y + mid.y - last.y };
    setZoom(zoom.value * (now / Math.max(1, gap)), mid);
    gap = now;
    last = mid;
    return;
  }
  const dx = p.x - last.x;
  const dy = p.y - last.y;
  if (mode === 'rove' || (mode === 'drag' && props.desk === 'pad')) {
    // Rê nhanh thì con trỏ đi xa hơn, như bàn di chuột của laptop
    const ms = Math.max(1, e.timeStamp - movedAt);
    const k = (0.9 + Math.min(1.9, (Math.hypot(dx, dy) / ms) * 1.3)) / zoom.value;
    rove({ x: mouse.value.x + dx * k, y: mouse.value.y + dy * k });
    follow();
    movedAt = e.timeStamp;
    last = p;
    return;
  }
  if (mode === 'drag') {
    rove(onPage(p));
    showRing(p, 'hold');
    last = p;
    return;
  }
  if (mode === 'hold' && props.desk) {
    if (Math.hypot(p.x - from.x, p.y - from.y) < 9) return;
    mode = 'drag';
    if (props.desk === 'pad') ring.value = null;
    press(0, true, props.desk === 'pad' ? undefined : inside(onPage(from)));
    return;
  }
  if (mode === 'wait' && props.desk === 'pad') {
    if (Math.hypot(p.x - from.x, p.y - from.y) < 4) return;
    window.clearTimeout(holdTimer);
    mode = 'rove';
    movedAt = e.timeStamp;
    last = p;
    return;
  }
  if (mode === 'wait') {
    const ax = Math.abs(p.x - from.x);
    const ay = Math.abs(p.y - from.y);
    if (ax < 8 && ay < 8) return;
    window.clearTimeout(holdTimer);
    mode = ax > ay && props.w * zoom.value > area.value.w + 1 ? 'pan' : 'scroll';
    if (props.desk && mode === 'scroll') rove(onPage(from));
  }
  if (mode === 'pan') {
    moved = true;
    pan.value = { x: pan.value.x + dx, y: pan.value.y + dy };
    clamp();
    peek();
  } else if (mode === 'scroll') {
    moveY(dy, from);
    const ms = Math.max(1, e.timeStamp - movedAt);
    speed = speed * 0.4 + (dy / ms) * 0.6;
  } else if (mode === 'hold') {
    const at = onPage(p);
    path.push([at.x, at.y]);
    showRing(p, 'hold');
  }
  movedAt = e.timeStamp;
  last = p;
}
function onUp(e: PointerEvent): void {
  if (props.desk && e.pointerType === 'mouse') return realMouse(e);
  if (!touches.delete(e.pointerId)) return;
  window.clearTimeout(holdTimer);
  const was = mode;
  if (touches.size) {
    // Nhấc một ngón sau khi phóng to thì ngón còn lại không tính là đang kéo
    if (was === 'pinch') mode = 'pinch';
    if (was === 'two') {
      // Chạm hai ngón là chuột phải
      if (!from.x && e.timeStamp - movedAt < 350 && props.canAct) click(1);
      mode = 'pinch';
    }
    return;
  }
  mode = '';
  if (was === 'drag') {
    ring.value = null;
    return press(0, false);
  }
  if (e.type === 'pointercancel') {
    ring.value = null;
    return;
  }
  const at = onPage(from);
  if (props.desk && (was === 'wait' || was === 'hold')) {
    const pad = props.desk === 'pad';
    ring.value = null;
    if (!props.canAct || (!pad && !isOn(at))) return;
    if (!pad) showRing(from, 'tap');
    return click(was === 'hold' ? 1 : 0, pad ? undefined : at);
  }
  const far = path.length > 1 && Math.hypot(last.x - from.x, last.y - from.y) > 8;
  if (was === 'hold' && far) {
    ring.value = null;
    emit('drag', path);
  } else if (was === 'wait' || was === 'hold') {
    if (!isOn(at)) return;
    if (!props.canAct) return emit('denied');
    showRing(from, 'tap');
    emit('tap', at.x, at.y);
  } else if (was === 'scroll' && e.timeStamp - movedAt < 60 && Math.abs(speed) > 0.25) {
    // Hất tay thì cuộn trôi thêm một đoạn
    let v = speed;
    let t = performance.now();
    const step = (now: number): void => {
      const ms = Math.min(40, now - t);
      t = now;
      moveY(v * ms, from);
      v *= Math.exp(-ms / 260);
      if (Math.abs(v) > 0.05) glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
  }
  path = [];
}
/** Chặn cú bấm giả sau khi chạm vào hình, nhưng nút nằm trên hình thì phải để bấm được */
function onLift(e: TouchEvent): void {
  if (!(e.target as HTMLElement).closest('button')) e.preventDefault();
  emit('lift');
}
function onWheel(e: WheelEvent): void {
  const p = inStage(e);
  if (props.desk) {
    const line = e.deltaMode ? 40 : 1;
    const flat = e.shiftKey && !e.deltaX;
    return roll((flat ? e.deltaY : e.deltaX) * line, flat ? 0 : e.deltaY * line);
  }
  if (e.ctrlKey) return setZoom(zoom.value * Math.exp(-e.deltaY / 300), p);
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    pan.value.x -= e.deltaX || e.deltaY;
    clamp();
    peek();
  } else moveY(-e.deltaY, p);
}

async function draw(image: Blob): Promise<void> {
  const pic = await createImageBitmap(image);
  const el = canvas.value;
  if (el) {
    if (el.width !== pic.width || el.height !== pic.height) {
      el.width = pic.width;
      el.height = pic.height;
    }
    el.getContext('2d')!.drawImage(pic, 0, 0);
  }
  pic.close();
}

/** Vẽ những ô vừa đổi của màn hình máy tính, giải mã xong hết mới vẽ để khỏi thấy vá víu */
async function tiles(f: DeskFrame): Promise<void> {
  const pics = await Promise.all(f.tiles.map((t) => createImageBitmap(t.pic)));
  const el = canvas.value;
  if (el) {
    if (el.width !== f.w || el.height !== f.h) {
      el.width = f.w;
      el.height = f.h;
    }
    const ctx = el.getContext('2d')!;
    pics.forEach((p, i) => ctx.drawImage(p, f.tiles[i]!.x, f.tiles[i]!.y));
  }
  pics.forEach((p) => p.close());
}

const size = new ResizeObserver(([e]) => {
  const old = area.value;
  area.value = { w: e!.contentRect.width, h: e!.contentRect.height };
  // Chỉ thấp đi vì bàn phím thì giữ nguyên độ phóng, xoay máy thì tính lại
  if (Math.abs(old.w - area.value.w) > 4) reset();
  else {
    clamp();
    if (aimed) showAt(aimed);
  }
});
onMounted(() => size.observe(stage.value!));
onBeforeUnmount(() => {
  size.disconnect();
  cancelAnimationFrame(glide);
  cancelAnimationFrame(sending);
  window.clearInterval(strip);
  window.clearTimeout(holdTimer);
  window.clearTimeout(peekTimer);
  window.clearTimeout(ringTimer);
});
watch([() => props.w, () => props.h], reset);
/** Bàn phím sắp che bớt thì nhớ chỗ con trỏ để còn thấy chữ đang gõ */
const aimMouse = (): void => aim({ ...mouse.value });
/** Hình đang thấy, đủ cả màn hình dù đang phóng to */
const picture = (): Promise<Blob | null> =>
  new Promise((resolve) =>
    canvas.value ? canvas.value.toBlob(resolve, 'image/png') : resolve(null)
  );
defineExpose({ draw, tiles, toggle, aim, aimMouse, whole, picture });
</script>

<template>
  <div
    ref="stage"
    class="relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden bg-[#0a1018] select-none"
    :class="canAct && !desk ? 'cursor-pointer' : ''"
    :style="desk && canAct ? { cursor: cursor?.look } : undefined"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
    @wheel.prevent="onWheel"
    @contextmenu.prevent
    @mousedown.prevent
    @touchend="onLift"
  >
    <canvas
      ref="canvas"
      role="img"
      :aria-label="desk ? 'Màn hình máy tính' : 'Màn hình của hồ sơ'"
      class="absolute top-0 left-0 max-w-none origin-top-left will-change-transform"
      :style="{
        width: `${w}px`,
        height: `${h}px`,
        transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
      }"
    />
    <svg
      v-if="desk && canAct && w"
      aria-hidden="true"
      viewBox="0 0 24 24"
      class="arrow pointer-events-none absolute top-0 left-0 h-6 w-6"
      :style="{
        transform: `translate3d(${pan.x + mouse.x * zoom - 4}px, ${pan.y + mouse.y * zoom - 3}px, 0)`,
      }"
    >
      <path
        d="M4 3l6.6 17 2.5-7 7-2.5z"
        fill="#10181f"
        stroke="#fff"
        stroke-width="1.6"
        stroke-linejoin="round"
      />
    </svg>
    <span
      v-if="desk === 'pad' && canAct"
      class="absolute right-2.5 bottom-3 flex w-13 flex-col items-center rounded-full bg-[#0e1621]/85 text-[13px] text-[#c3cfda]"
      @pointerdown.stop
    >
      <button
        v-for="way in [-1, 1]"
        :key="way"
        type="button"
        class="flex h-14 w-13 cursor-pointer items-center justify-center"
        :class="way < 0 ? 'order-0' : 'order-2'"
        :aria-label="way < 0 ? 'Cuộn lên' : 'Cuộn xuống'"
        @pointerdown.stop.prevent="stripDown(way)"
        @pointerup="stripUp"
        @pointerleave="stripUp"
        @pointercancel="stripUp"
      >
        <component :is="way < 0 ? ChevronUp : ChevronDown" class="h-5.5 w-5.5" />
      </button>
      <span aria-hidden="true" class="order-1">Cuộn</span>
    </span>
    <span
      v-if="ring"
      :key="ring.kind === 'tap' ? ring.id : 'hold'"
      aria-hidden="true"
      class="ring"
      :class="ring.kind === 'tap' ? 'is-tap' : ''"
      :style="{ left: `${ring.x}px`, top: `${ring.y}px` }"
    />
    <span
      v-if="w && !whole"
      aria-hidden="true"
      class="pointer-events-none absolute top-2.5 right-2.5 w-24 rounded-md bg-[#0e1621]/80 ring-1 ring-white/35 transition-opacity duration-300"
      :class="peeking ? 'opacity-100' : 'opacity-0'"
      :style="{ aspectRatio: `${w} / ${h}` }"
    >
      <span class="absolute rounded border-2 border-[#8fd0ff] bg-[#8fd0ff]/25" :style="view" />
    </span>
    <slot />
  </div>
</template>

<style scoped>
/* Có chuột thật thì con trỏ của máy đang cầm đã đủ */
.arrow {
  filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.5));
}
@media (hover: hover) and (pointer: fine) {
  .arrow {
    display: none;
  }
}
.ring {
  position: absolute;
  width: 46px;
  height: 46px;
  margin: -23px 0 0 -23px;
  border: 2px solid #1e6fc0;
  border-radius: 50%;
  background: rgb(30 111 192 / 0.28);
  pointer-events: none;
}
.ring.is-tap {
  animation: tap 0.4s ease-out forwards;
}
@keyframes tap {
  from {
    transform: scale(0.5);
  }
  to {
    transform: scale(1.15);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ring.is-tap {
    animation: none;
  }
}
</style>
