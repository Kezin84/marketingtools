import { callWorker, qs, WorkerOutdatedError, WorkerUnreachableError } from '@/utils/facebookApi';

/**
 * Mọi nền tảng chờ tin mới chung một yêu cầu. Trình duyệt chỉ mở được 6 đường tới một địa chỉ http,
 * mỗi nền tảng giữ một đường thì tin gửi đi phải đợi tới lượt, có khi hơn chục giây.
 */
interface Waiter {
  query: Record<string, string>;
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
}
type Answers = Record<string, { result?: unknown; error?: string }>;

const TIMEOUT_MS = 45_000;
/** Các nền tảng thường vào chờ gần như cùng lúc, gom lại rồi mới gọi */
const GATHER_MS = 20;

const waiters = new Map<string, Waiter>();
let flight: AbortController | null = null;
let timer = 0;
/** Worker bản cũ chưa biết chờ chung */
let apart = false;

function restart(): void {
  flight?.abort();
  flight = null;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void fly(), GATHER_MS);
}

async function fly(): Promise<void> {
  if (waiters.size === 0) return;
  const mine = (flight = new AbortController());
  const asked = [...waiters];
  /** Người chờ đã đổi lượt trong lúc gọi thì không nhận câu trả lời của lượt trước */
  const settle = (act: (waiter: Waiter, name: string) => void): void => {
    for (const [name, waiter] of asked) {
      if (waiters.get(name) !== waiter) continue;
      waiters.delete(name);
      act(waiter, name);
    }
  };
  try {
    const waits = Object.fromEntries(asked.map(([name, { query }]) => [name, query]));
    const answers = await callWorker<Answers>('events', { waits }, TIMEOUT_MS, mine);
    if (flight !== mine) return;
    flight = null;
    settle((waiter, name) => {
      const answer = answers?.[name];
      if (answer && answer.error === undefined) waiter.resolve(answer.result);
      else waiter.reject(new Error(answer?.error || 'Điện thoại chưa trả lời phần này'));
    });
  } catch (err) {
    if (flight !== mine) return;
    flight = null;
    if (err instanceof WorkerOutdatedError) apart = true;
    settle((waiter) => waiter.reject(err as Error));
  }
}

function waitTogether<T>(
  path: string,
  query: Record<string, string>,
  abort: AbortController
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const waiter: Waiter = { query, resolve: resolve as Waiter['resolve'], reject };
    waiters.set(path, waiter);
    abort.signal.addEventListener(
      'abort',
      () => {
        if (waiters.get(path) !== waiter) return;
        waiters.delete(path);
        // Đường đang chờ có thể đã đứt lúc máy ngủ nên gọi lại cho cả các nơi khác
        restart();
        reject(new WorkerUnreachableError('Đã thôi chờ'));
      },
      { once: true }
    );
    restart();
  });
}

/** Worker giữ yêu cầu tới khi có thay đổi, tối đa khoảng 25 giây. path tính từ /api/ */
export async function waitForNews<T>(
  path: string,
  query: Record<string, string>,
  abort: AbortController
): Promise<T> {
  if (!apart) {
    try {
      return await waitTogether<T>(path, query, abort);
    } catch (err) {
      if (!(err instanceof WorkerOutdatedError)) throw err;
    }
  }
  try {
    return await callWorker<T>(`${path}?${qs(query)}`, undefined, TIMEOUT_MS, abort);
  } catch (err) {
    // Mất kết nối có thể là worker đang cập nhật, lần sau thử chờ chung lại
    if (!abort.signal.aborted && err instanceof WorkerUnreachableError) apart = false;
    throw err;
  }
}
