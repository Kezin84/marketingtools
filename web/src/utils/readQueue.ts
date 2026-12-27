import { ref } from 'vue';

/** Tab đang hiện trên màn hình. Thu nhỏ hoặc sang tab khác thì tin mới vẫn là chưa đọc. */
export const pageVisible = ref(!document.hidden);
document.addEventListener('visibilitychange', () => (pageVisible.value = !document.hidden));

const WAIT_MS = 500;
const RETRY_MS = [3_000, 10_000, 30_000];
const REPEAT_MS = 60_000;

/**
 * Báo "đã xem" cho worker: gộp các tin tới dồn dập thành một lần, báo hụt thì thử lại.
 * stamp đổi khi có tin mới, trùng stamp thì trong một phút không báo lại.
 */
export function createReadQueue(): {
  add: (key: string, stamp: string, send: () => Promise<unknown>) => void;
  forget: (key: string) => void;
  clear: () => void;
} {
  const timers = new Map<string, number>();
  const sent = new Map<string, { stamp: string; at: number }>();

  function run(key: string, stamp: string, send: () => Promise<unknown>, tries: number): void {
    const wait = tries ? RETRY_MS[tries - 1] : WAIT_MS;
    const timer = window.setTimeout(async () => {
      timers.delete(key);
      sent.set(key, { stamp, at: Date.now() });
      try {
        await send();
      } catch {
        // Đã có lượt mới hơn thì lượt đó lo
        if (sent.get(key)?.stamp !== stamp || timers.has(key)) return;
        if (tries < RETRY_MS.length) run(key, stamp, send, tries + 1);
        else sent.delete(key);
      }
    }, wait);
    timers.set(key, timer);
  }

  return {
    add(key, stamp, send) {
      const last = sent.get(key);
      if (last?.stamp === stamp && Date.now() - last.at < REPEAT_MS) return;
      window.clearTimeout(timers.get(key));
      run(key, stamp, send, 0);
    },
    /** Mở lại thì phải báo lại, vì giữa chừng có thể đã tự đánh dấu chưa đọc */
    forget(key) {
      sent.delete(key);
    },
    clear() {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
      sent.clear();
    },
  };
}
