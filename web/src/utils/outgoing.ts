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
export function createPendingBook<M extends { id: string }>(
  isEcho: (real: M, temp: M) => boolean
) {
  const waiting = new Map<string, Pending<M>[]>();
  const temps = new Map<string, M>();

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
      temps.set(real.id, message);
      take(chat, message.id);
    }
  }

  /** Lệnh gửi xong. Trả về danh sách sau khi thay tin tạm bằng tin thật. */
  function settle(chat: string, tempId: string, real: M, list: M[]): M[] {
    const temp = take(chat, tempId);
    if (!temp) return list;
    temps.set(real.id, temp);
    return list.some((m) => m.id === real.id)
      ? list.filter((m) => m.id !== tempId)
      : list.map((m) => (m.id === tempId ? real : m));
  }

  /** Bản tạm của một tin vừa gửi, còn giữ ảnh có sẵn trên máy */
  const tempOf = (id: string): M | undefined => temps.get(id);
  const viewKey = (id: string): string => temps.get(id)?.id || id;
  const release = (): void => temps.clear();
  function clear(): void {
    waiting.clear();
    temps.clear();
  }

  return { add, of, take, absorb, settle, tempOf, viewKey, release, clear };
}

/** Gửi lần lượt theo từng nick. Một tin lỗi thì trả lại luôn các tin sau của cùng cuộc trò chuyện. */
export function createOutbox<P extends { lane: string; chat: string }>(
  deliver: (part: P) => Promise<void>,
  giveBack: (parts: P[], error: Error) => void
) {
  const lanes = new Map<string, P[]>();

  async function drain(queue: P[]): Promise<void> {
    while (queue.length > 0) {
      const part = queue[0];
      try {
        await deliver(part);
        queue.shift();
      } catch (err) {
        const back = queue.filter((p) => p.chat === part.chat);
        queue.splice(0, queue.length, ...queue.filter((p) => p.chat !== part.chat));
        giveBack(back, err as Error);
      }
    }
  }

  return (parts: P[]): void => {
    if (parts.length === 0) return;
    const { lane } = parts[0];
    const queue = lanes.get(lane) || [];
    lanes.set(lane, queue);
    const idle = queue.length === 0;
    queue.push(...parts);
    if (idle) void drain(queue);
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
