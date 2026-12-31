import type { Directive } from 'vue';

const LOCK_PX = 8;
const CLOSE_PX = 110;
const FLING = 0.5;

interface Held {
  start: (e: TouchEvent) => void;
  move: (e: TouchEvent) => void;
  end: (e: TouchEvent) => void;
  close: () => void;
}
const held = new WeakMap<HTMLElement, Held>();

/** Bảng trượt từ dưới lên trên điện thoại: kéo xuống để đóng. Giá trị là hàm đóng bảng. */
export const vSheetDrag: Directive<HTMLElement, () => void> = {
  mounted(el, { value }) {
    let y = 0;
    let x = 0;
    let lastY = 0;
    let lastAt = 0;
    let speed = 0;
    let state: 'idle' | 'wait' | 'drag' = 'idle';

    /** Phần trong bảng đang cuộn dở thì kéo xuống là cuộn, không phải đóng */
    function scrolled(target: EventTarget | null): boolean {
      for (let at = target instanceof Element ? target : null; at; at = at.parentElement) {
        if (at.scrollTop > 0) return true;
        if (at === el) return false;
      }
      return false;
    }
    const me: Held = {
      close: value,
      start(e) {
        const phone = !window.matchMedia('(min-width: 1024px)').matches;
        const typing = (e.target as Element).closest('input,textarea,[contenteditable="true"]');
        state = phone && e.touches.length === 1 && !typing && !scrolled(e.target) ? 'wait' : 'idle';
        ({ clientX: x, clientY: y } = e.touches[0]);
        lastY = y;
        lastAt = performance.now();
        speed = 0;
      },
      move(e) {
        if (state === 'idle') return;
        const t = e.touches[0];
        if (state === 'wait') {
          const dy = t.clientY - y;
          const dx = Math.abs(t.clientX - x);
          if (Math.max(Math.abs(dy), dx) < LOCK_PX) return;
          state = dy > dx ? 'drag' : 'idle';
          if (state === 'idle') return;
          y = t.clientY;
        }
        if (e.cancelable) e.preventDefault();
        const now = performance.now();
        if (now > lastAt) speed = speed * 0.4 + ((t.clientY - lastY) / (now - lastAt)) * 0.6;
        lastY = t.clientY;
        lastAt = now;
        el.style.translate = `0 ${Math.max(0, lastY - y)}px`;
      },
      end(e) {
        if (state !== 'drag') return;
        state = 'idle';
        const far = lastY - y > Math.min(CLOSE_PX, el.offsetHeight / 3);
        const flung = performance.now() - lastAt < 80 && speed > FLING;
        // Đóng thì để nguyên chỗ đang kéo, hiệu ứng đóng trượt tiếp từ đó
        if (e.type !== 'touchcancel' && (far || flung)) return me.close();
        const from = el.style.translate;
        el.style.removeProperty('translate');
        el.animate([{ translate: from }, { translate: '0 0' }], {
          duration: 220,
          easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
        });
      },
    };
    held.set(el, me);
    el.addEventListener('touchstart', me.start, { passive: true });
    el.addEventListener('touchmove', me.move, { passive: false });
    el.addEventListener('touchend', me.end);
    el.addEventListener('touchcancel', me.end);
  },
  updated(el, { value }) {
    const me = held.get(el);
    if (me) me.close = value;
  },
};
