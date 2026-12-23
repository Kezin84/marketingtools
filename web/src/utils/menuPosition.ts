/** Giữ bảng nổi nằm gọn trong màn hình, gọi sau khi bảng đã vẽ xong. */
export function clampToScreen(el: HTMLElement, x: number, y: number): { x: number; y: number } {
  const gap = 8;
  return {
    x: Math.max(gap, Math.min(x, window.innerWidth - el.offsetWidth - gap)),
    y: Math.max(gap, Math.min(y, window.innerHeight - el.offsetHeight - gap)),
  };
}
