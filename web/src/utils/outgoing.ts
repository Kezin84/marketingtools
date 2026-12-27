/** Phần dùng chung để tin gửi đi hiện ngay và đổi cuộc trò chuyện không phải chờ tải. */

interface Pending<M> {
  message: M;
  /** Các tin đã có lúc bấm gửi, để không nhầm tin cũ trùng nội dung là tin vừa gửi */
  before: Set<string>;
}

const TEMP_PREFIX = 'gui-';
export const isTempId = (id: string): boolean => id.startsWith(TEMP_PREFIX);
export const newTempId = (): string => `${TEMP_PREFIX}${Date.now()}-${Math.random()}`;

/**
 * Sổ các tin đang gửi. Tin thật về tới thì thay tin tạm mà vẫn giữ khóa hiển thị cũ,
 * nhờ vậy bong bóng tin không bị vẽ lại.
 */
export function createPendingBook<M extends { id: string }>(isEcho: (real: M, temp: M) => boolean) {
  const waiting = new Map<string, Pending<M>[]>();
  const temps = new Map<string, { chat: string; message: M }>();

  function take(chat: string, tempId: string): M | undefined {
    const list = waiting.get(chat) || [];
    const found = list.find((p) => p.message.id === tempId);
    if (found) {
      waiting.set(
        chat,
        list.filter((p) => p !== found)
      );
    }
    return found?.message;
  }

  function of(chat: string): M[] {
    return (waiting.get(chat) || []).map((p) => p.message);
  }

  function add(chat: string, list: M[], known: M[]): void {
    const before = new Set(known.map((m) => m.id));
    waiting.set(chat, [
      ...(waiting.get(chat) || []),
      ...list.map((message) => ({ message, before })),
    ]);
  }

  /** Máy chủ có thể trả về tin vừa gửi trong danh sách trước khi lệnh gửi xong */
  function absorb(chat: string, list: M[]): void {
    const used = new Set<string>();
    for (const { message, before } of waiting.get(chat) || []) {
      const real = list.find(
        (m) => !before.has(m.id) && !temps.has(m.id) && !used.has(m.id) && isEcho(m, message)
      );
      if (!real) continue;
      used.add(real.id);
      temps.set(real.id, { chat, message });
      take(chat, message.id);
    }
  }

  /** Lệnh gửi xong. Danh sách đang hiện thì thay bằng swapTemp. */
  function settle(chat: string, tempId: string, real: M): void {
    const message = take(chat, tempId);
    if (message) temps.set(real.id, { chat, message });
  }

  /** Bản tạm của một tin vừa gửi, còn giữ ảnh có sẵn trên máy */
  const tempOf = (id: string): M | undefined => temps.get(id)?.message;
  const viewKey = (id: string): string => temps.get(id)?.message.id || id;
  /** Không còn chỗ nào mở cuộc này */
  function release(chat: string): void {
    for (const [id, temp] of temps) if (temp.chat === chat) temps.delete(id);
  }
  function clear(): void {
    waiting.clear();
    temps.clear();
  }

  return { add, of, take, absorb, settle, tempOf, viewKey, release, clear };
}

/** Thay tin tạm trong danh sách đang hiện bằng tin thật */
export function swapTemp<M extends { id: string }>(list: M[], tempId: string, real: M): M[] {
  return list.some((m) => m.id === real.id)
    ? list.filter((m) => m.id !== tempId)
    : list.map((m) => (m.id === tempId ? real : m));
}

/** Chạy tối đa max việc cùng lúc, còn lại chờ tới lượt */
export function createLimiter(max: number) {
  const waiting: Array<() => void> = [];
  let running = 0;
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

/** Mỗi nick chỉ gửi vài tệp một lúc cho khỏi nghẽn mạng, tin chữ thì không giới hạn */
const FILES_PER_NICK = 3;
const nickSlots = new Map<string, ReturnType<typeof createLimiter>>();
export function sendFileFrom<T>(nick: string, job: () => Promise<T>): Promise<T> {
  const slot = nickSlots.get(nick) || createLimiter(FILES_PER_NICK);
  nickSlots.set(nick, slot);
  return slot(job);
}

let filesOnTheWay = 0;
function askBeforeLeaving(e: BeforeUnloadEvent): void {
  e.preventDefault();
}
/** Tệp chưa đi xong mà tắt trang thì trình duyệt hỏi lại */
export async function holdPage<T>(job: Promise<T>): Promise<T> {
  if (filesOnTheWay++ === 0) window.addEventListener('beforeunload', askBeforeLeaving);
  try {
    return await job;
  } finally {
    if (--filesOnTheWay === 0) window.removeEventListener('beforeunload', askBeforeLeaving);
  }
}

const fileSends = new Map<string, Promise<unknown>>();
/**
 * Dành cho Telegram: tin chữ đi song song, nhưng tin bấm sau một tệp chưa đi xong thì chờ tệp đó,
 * để khách nhận đúng thứ tự.
 */
export function sendAfterFiles<T>(
  chat: string,
  hasFile: boolean,
  job: () => Promise<T>
): Promise<T> {
  const before = fileSends.get(chat);
  const run = before ? before.then(job) : job();
  if (!hasFile) return run;
  const settled = holdPage(run)
    .catch(() => undefined)
    .then(() => {
      if (fileSends.get(chat) === settled) fileSends.delete(chat);
    });
  fileSends.set(chat, settled);
  return run;
}

/**
 * Tin của cùng một khách gửi lần lượt cho đúng thứ tự, khách khác nhau thì không chờ nhau.
 * Một tin lỗi thì trả lại luôn các tin sau của khách đó.
 */
export function createOutbox<P extends { chat: string }>(
  deliver: (part: P) => Promise<void>,
  giveBack: (parts: P[], error: Error) => void
) {
  const queues = new Map<string, P[]>();

  async function drain(chat: string, queue: P[]): Promise<void> {
    while (queue.length > 0) {
      try {
        await deliver(queue[0]);
        queue.shift();
      } catch (err) {
        giveBack(queue.splice(0), err as Error);
      }
    }
    queues.delete(chat);
  }

  return (parts: P[]): void => {
    if (parts.length === 0) return;
    const { chat } = parts[0];
    const queue = queues.get(chat);
    if (queue) return void queue.push(...parts);
    const mine = [...parts];
    queues.set(chat, mine);
    void drain(chat, mine);
  };
}

const MAX_CACHED = 60;

/** Tin của các cuộc trò chuyện vừa xem hoặc đã tải sẵn, để mở ra là hiện ngay trong lúc tải bản mới */
export function createChatCache<T>() {
  const saved = new Map<string, T>();
  return {
    get: (chat: string): T | undefined => saved.get(chat),
    put(chat: string, value: T): void {
      saved.delete(chat);
      saved.set(chat, value);
      if (saved.size > MAX_CACHED) saved.delete([...saved.keys()][0]);
    },
    drop: (chat: string): void => void saved.delete(chat),
    clear: (): void => saved.clear(),
  };
}
