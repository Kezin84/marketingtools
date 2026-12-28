import { onBeforeUnmount } from 'vue';

const HOLD_MS = 300;
/** Nhích quá chừng này trước khi giữ đủ lâu thì là đang cuộn trang */
const SLOP = 10;
/** Tay tới gần mép chừng này thì vùng [data-drag-scroll] tự cuộn */
const EDGE = 56;

/** Kéo bằng ngón tay: giữ một lúc rồi kéo, thả vào phần tử có data-drop. */
export function useTouchDrag(on: {
  over: (key: string) => void;
  drop: (id: string, key: string) => void;
}) {
  let source: HTMLElement | null = null;
  let ghost: HTMLElement | null = null;
  let id = '';
  let key = '';
  let hold = 0;
  let frame = 0;
  let from = { x: 0, y: 0 };
  let at = { x: 0, y: 0 };

  function aim(): void {
    const el = document.elementFromPoint(at.x, at.y);
    key = el?.closest<HTMLElement>('[data-drop]')?.dataset.drop || '';
    on.over(key);
  }
  function tick(): void {
    const box = document.querySelector('[data-drag-scroll]');
    const r = box?.getBoundingClientRect();
    if (box && r && at.y > r.top && at.y < r.bottom) {
      const speed = (near: number, far: number): number =>
        near < EDGE ? -Math.ceil((EDGE - near) / 5) : far < EDGE ? Math.ceil((EDGE - far) / 5) : 0;
      const x = speed(at.x - r.left, r.right - at.x);
      const y = speed(at.y - r.top, r.bottom - at.y);
      if (x || y) {
        box.scrollBy(x, y);
        aim();
      }
    }
    frame = requestAnimationFrame(tick);
  }
  function lift(): void {
    if (!source) return;
    const r = source.getBoundingClientRect();
    ghost = source.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('data-drop');
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, {
      position: 'fixed',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      margin: '0',
      zIndex: '60',
      pointerEvents: 'none',
      opacity: '0.92',
      boxShadow: '0 12px 28px rgb(0 0 0 / 0.5)',
    });
    document.body.appendChild(ghost);
    source.style.opacity = '0.35';
    navigator.vibrate?.(12);
    aim();
    frame = requestAnimationFrame(tick);
  }
  function move(e: TouchEvent): void {
    const t = e.touches[0];
    if (!t) return;
    at = { x: t.clientX, y: t.clientY };
    if (!ghost) {
      if (Math.hypot(at.x - from.x, at.y - from.y) > SLOP) end();
      return;
    }
    e.preventDefault();
    ghost.style.transform = `translate(${at.x - from.x}px, ${at.y - from.y}px)`;
    aim();
  }
  function release(e: TouchEvent): void {
    const hit = ghost && key;
    const what = id;
    const where = key;
    // Vừa kéo xong thì đừng tính là bấm
    if (ghost) e.preventDefault();
    end();
    if (hit) on.drop(what, where);
  }
  const noMenu = (e: Event): void => e.preventDefault();
  function end(): void {
    window.clearTimeout(hold);
    cancelAnimationFrame(frame);
    ghost?.remove();
    ghost = null;
    if (source) {
      source.style.opacity = '';
      source.removeEventListener('touchmove', move);
      source.removeEventListener('touchend', release);
      source.removeEventListener('touchcancel', end);
      source.removeEventListener('contextmenu', noMenu);
      source = null;
    }
    key = '';
    on.over('');
  }
  function start(e: TouchEvent, what: string): void {
    end();
    const t = e.touches[0];
    if (e.touches.length !== 1 || !t) return;
    source = e.currentTarget as HTMLElement;
    id = what;
    from = at = { x: t.clientX, y: t.clientY };
    source.addEventListener('touchmove', move, { passive: false });
    source.addEventListener('touchend', release);
    source.addEventListener('touchcancel', end);
    source.addEventListener('contextmenu', noMenu);
    hold = window.setTimeout(lift, HOLD_MS);
  }
  onBeforeUnmount(end);
  return start;
}
