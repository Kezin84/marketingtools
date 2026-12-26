import { onBeforeUnmount } from 'vue';

const HOVER_MS = 120;

/** Rê chuột dừng lại một chút mới tính, lướt ngang qua thì thôi. Chạm tay trên điện thoại không tính. */
export function useHoverIntent<T>(fn: (item: T) => void) {
  let timer = 0;
  function leave(): void {
    window.clearTimeout(timer);
  }
  function enter(e: PointerEvent, item: T): void {
    leave();
    if (e.pointerType === 'mouse') timer = window.setTimeout(() => fn(item), HOVER_MS);
  }
  onBeforeUnmount(leave);
  return { enter, leave };
}
