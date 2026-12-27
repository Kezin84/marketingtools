/**
 * Điện thoại ngủ thì đồng hồ của worker đứng lại, mọi kết nối chết mà không ai báo.
 * Nhịp đếm tới trễ hẳn nghĩa là vừa ngủ dậy: gọi các phần tin nhắn dậy để lấy bù tin bị lỡ.
 */
export const wakeTiming = { beat: 20_000, late: 60_000 };

const listeners = new Set<(sleptMs: number) => void>();
let timer: NodeJS.Timeout | null = null;

export function onWake(fn: (sleptMs: number) => void): void {
  listeners.add(fn);
}

export function startWakeWatch(): void {
  if (timer) return;
  let last = Date.now();
  timer = setInterval(() => {
    const now = Date.now();
    const slept = now - last - wakeTiming.beat;
    last = now;
    if (slept < wakeTiming.late) return;
    console.warn(`[Worker] Điện thoại vừa ngủ khoảng ${Math.round(slept / 60_000)} phút, đang lấy bù tin`);
    for (const fn of listeners) fn(slept);
  }, wakeTiming.beat);
}

export function stopWakeWatch(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
