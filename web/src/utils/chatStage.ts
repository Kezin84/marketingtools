import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useLayoutStore } from '@/stores/layout';

/**
 * Trang tin nhắn trên điện thoại: khung chat là một lớp trượt ngang đè lên danh sách, như app.
 * Trên máy tính hai phần đứng cạnh nhau nên mọi thứ ở đây đứng yên.
 */
const SLIDE_MS = 340;
const MIN_MS = 140;
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
/** Danh sách nằm dưới lệch sang trái và tối đi bao nhiêu khi bị che */
const UNDER_SHIFT = 28;
const UNDER_DIM = 0.5;
/** Ngón tay đi quá mức này mới biết là vuốt ngang hay cuộn dọc */
const LOCK_PX = 10;
/** Giữ yên lâu hơn mức này là nhấn giữ để mở bảng chọn, không phải vuốt */
const HOLD_MS = 350;
const FLING = 0.35;
/** iPhone tự vuốt quay lại trang trước nếu chạm sát mép trái */
const EDGE_PX = 20;
/** Đợi trang đổi đường dẫn xong rồi mới thêm bước cho nút quay lại của máy */
const LAYER_MS = 450;

const isIos = /iP(hone|ad|od)/.test(navigator.userAgent);
const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let current: ((close: () => void) => void) | null = null;

/** Nút quay lại trong khung chat: trượt ra xong mới đóng */
export function leaveChat(close: () => void): void {
  if (current) current(close);
  else close();
}

/** Chạm vào ô nhập, thanh kéo, hàng cuộn ngang hay ảnh đang phóng to thì không phải vuốt quay lại */
function canSwipe(target: EventTarget | null, root: HTMLElement): boolean {
  let el = target instanceof Element ? target : null;
  for (; el && el !== root; el = el.parentElement) {
    if (
      el.matches(
        'input,textarea,select,video,audio,canvas,[contenteditable="true"],[role="slider"],[data-no-swipe]'
      )
    )
      return false;
    const { position, overflowX } = getComputedStyle(el);
    if (position === 'fixed') return false;
    if (/auto|scroll/.test(overflowX) && el.scrollWidth > el.clientWidth + 1) return false;
  }
  return Boolean(el) && (window.getSelection()?.isCollapsed ?? true);
}

export function useChatStage(options: {
  /** Khoá của cuộc đang mở, trống là đang ở danh sách */
  chat: () => string;
  close: () => void;
}) {
  const layout = useLayoutStore();
  const listEl = ref<HTMLElement | null>(null);
  const paneEl = ref<HTMLElement | null>(null);

  let motions: Animation[] = [];
  let leaving = false;
  let layerTimer = 0;
  /** Đang chờ máy lùi một bước do mình gọi */
  let popping = false;
  let drag: {
    x: number;
    y: number;
    since: number;
    lastX: number;
    lastAt: number;
    speed: number;
    locked: boolean;
  } | null = null;

  const under = (): HTMLElement[] =>
    [listEl.value, document.querySelector<HTMLElement>('[data-bottom-nav]')].filter(
      (el): el is HTMLElement => Boolean(el)
    );
  /** `at` bằng 0 là khung chat che kín, bằng 1 là đã trượt hẳn ra ngoài */
  const paneFrame = (at: number) => ({ transform: `translate3d(${at * 100}%,0,0)` });
  const underFrame = (at: number) => ({
    transform: `translate3d(${(at - 1) * UNDER_SHIFT}%,0,0)`,
    opacity: String(UNDER_DIM + (1 - UNDER_DIM) * at),
  });

  function where(): number {
    const el = paneEl.value;
    if (!el?.clientWidth) return 1;
    const x = new DOMMatrixReadOnly(getComputedStyle(el).transform).m41;
    return Math.min(1, Math.max(0, x / el.clientWidth));
  }
  function hold(at: number): void {
    if (paneEl.value) Object.assign(paneEl.value.style, paneFrame(at));
    for (const el of under()) Object.assign(el.style, underFrame(at));
  }
  /** Trả về false khi giữa chừng có lượt trượt khác thay thế */
  async function slide(from: number, to: number, duration = SLIDE_MS): Promise<boolean> {
    const before = motions;
    const timing: KeyframeAnimationOptions = { duration, easing: EASE, fill: 'both' };
    const now = under().map((el) => el.animate([underFrame(from), underFrame(to)], timing));
    if (paneEl.value) now.push(paneEl.value.animate([paneFrame(from), paneFrame(to)], timing));
    motions = now;
    for (const m of before) m.cancel();
    try {
      await Promise.all(now.map((m) => m.finished));
      return true;
    } catch {
      return false;
    }
  }
  /** Bỏ hết phần dịch chuyển, vì còn để lại thì các bảng nổi trong khung chat bị lệch chỗ */
  function settle(): void {
    for (const m of motions) m.cancel();
    motions = [];
    for (const el of [paneEl.value, ...under()]) {
      el?.style.removeProperty('transform');
      el?.style.removeProperty('opacity');
    }
    layout.chatSliding = false;
  }

  /* Nút quay lại của máy: đang mở khung chat thì về danh sách, không rời trang */
  function pushLayer(): void {
    if (layout.isDesktop || !options.chat() || window.history.state?.chatLayer) return;
    window.history.pushState({ ...window.history.state, chatLayer: true }, '');
  }
  function planLayer(): void {
    window.clearTimeout(layerTimer);
    layerTimer = window.setTimeout(() => {
      if (!popping) pushLayer();
    }, LAYER_MS);
  }
  function dropLayer(): void {
    window.clearTimeout(layerTimer);
    if (!window.history.state?.chatLayer) return;
    popping = true;
    window.history.back();
  }
  function onPop(e: PopStateEvent): void {
    if (popping) {
      popping = false;
      if (options.chat()) planLayer();
      return;
    }
    if (layout.isDesktop || !options.chat() || window.history.state?.chatLayer) return;
    // Máy đã tự làm hiệu ứng lùi trang thì không trượt thêm lần nữa
    if (isIos || (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition) {
      options.close();
      settle();
    } else void leave(options.close);
  }

  async function enter(from: number): Promise<void> {
    leaving = false;
    drag = null;
    if (layout.isDesktop || calm()) return settle();
    layout.chatSliding = true;
    await nextTick();
    if (!paneEl.value) return settle();
    if (await slide(from, 0)) settle();
  }
  async function leave(close: () => void, duration = SLIDE_MS): Promise<void> {
    if (leaving) return;
    if (!options.chat() || layout.isDesktop || calm()) {
      close();
      if (!layout.isDesktop) dropLayer();
      return settle();
    }
    leaving = true;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    layout.chatSliding = true;
    const from = where();
    await nextTick();
    if (!(await slide(from, 1, duration)) || !leaving) return;
    close();
    dropLayer();
    await nextTick();
    leaving = false;
    // Trong lúc chờ đã bấm mở cuộc khác thì lượt trượt vào lo phần còn lại
    if (!options.chat()) settle();
  }

  // Phải đặt cờ ngay trong lượt vẽ đang tới, nếu không thanh dưới biến mất một nhịp
  watch(
    options.chat,
    (now, before) => {
      if (now) planLayer();
      if (now && (!before || leaving)) void enter(before ? where() : 1);
      else if (!now && !leaving) {
        window.clearTimeout(layerTimer);
        drag = null;
        settle();
      }
    },
    { flush: 'sync' }
  );
  watch(() => layout.isDesktop, settle);

  function onStart(e: TouchEvent): void {
    drag = null;
    const root = paneEl.value;
    if (!root || layout.isDesktop || layout.chatSliding || !options.chat()) return;
    if (e.touches.length > 1 || calm() || !canSwipe(e.target, root)) return;
    const { clientX: x, clientY: y } = e.touches[0];
    const edge = isIos && x < EDGE_PX;
    if (edge && e.cancelable && !(e.target as Element).closest('button,a')) e.preventDefault();
    const since = performance.now();
    drag = { x, y, since, lastX: x, lastAt: since, speed: 0, locked: false };
  }
  function onMove(e: TouchEvent): void {
    if (!drag || !paneEl.value) return;
    const { clientX: x, clientY: y } = e.touches[0];
    const now = performance.now();
    if (!drag.locked) {
      const dx = x - drag.x;
      const dy = Math.abs(y - drag.y);
      if (now - drag.since > HOLD_MS) drag = null;
      else if (dx > LOCK_PX && dx > dy * 1.4) {
        drag.locked = true;
        drag.x = x;
        layout.chatSliding = true;
      } else if (dy > LOCK_PX || dx < -LOCK_PX) drag = null;
      if (!drag?.locked) return;
    }
    // Không chặn thì trình duyệt tạo đà lướt riêng và nuốt mất cú bấm kế tiếp
    if (e.cancelable) e.preventDefault();
    if (now > drag.lastAt) {
      drag.speed = drag.speed * 0.4 + ((x - drag.lastX) / (now - drag.lastAt)) * 0.6;
    }
    drag.lastX = x;
    drag.lastAt = now;
    hold(Math.min(1, Math.max(0, (x - drag.x) / paneEl.value.clientWidth)));
  }
  async function onEnd(e: TouchEvent): Promise<void> {
    const was = drag;
    drag = null;
    if (!was?.locked) return;
    const at = where();
    // Ngón tay dừng lại rồi mới nhấc thì không tính là hất
    const speed = performance.now() - was.lastAt > 80 ? 0 : was.speed;
    const gone = e.type !== 'touchcancel' && (speed > FLING || (at > 0.4 && speed > -FLING));
    const left = Math.max(MIN_MS, SLIDE_MS * (gone ? 1 - at : at));
    if (gone) void leave(options.close, left);
    else if (await slide(at, 0, left)) settle();
  }

  watch(paneEl, (el, old) => {
    old?.removeEventListener('touchstart', onStart);
    old?.removeEventListener('touchmove', onMove);
    old?.removeEventListener('touchend', onEnd);
    old?.removeEventListener('touchcancel', onEnd);
    el?.addEventListener('touchstart', onStart, { passive: !isIos });
    el?.addEventListener('touchmove', onMove, { passive: false });
    el?.addEventListener('touchend', onEnd, { passive: true });
    el?.addEventListener('touchcancel', onEnd, { passive: true });
  });

  onMounted(() => {
    current = (close) => void leave(close);
    window.addEventListener('popstate', onPop);
    if (!options.chat()) return;
    planLayer();
    void enter(1);
  });
  onBeforeUnmount(() => {
    current = null;
    window.clearTimeout(layerTimer);
    window.removeEventListener('popstate', onPop);
    settle();
  });

  const open = computed(() => Boolean(options.chat()));
  return {
    listEl,
    paneEl,
    /** Bị che kín thì khỏi vẽ, nhưng vẫn giữ chỗ đang cuộn */
    listClass: computed(() => (open.value && !layout.chatSliding ? 'max-lg:invisible' : '')),
    paneClass: computed(() => [
      'chat-layer',
      open.value ? 'flex' : 'hidden lg:flex',
      layout.chatSliding ? 'is-sliding' : '',
    ]),
  };
}
