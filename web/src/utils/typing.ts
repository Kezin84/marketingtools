import { reactive } from 'vue';

/** Người đang gõ. id, name trống = nền tảng không cho biết là ai */
export interface Typer {
  id: string;
  name: string;
  avatar: string;
}

/** Không thấy báo gõ tiếp sau chừng này thì coi như đã dừng */
const KEEP_MS = 7_000;
const NONE: Typer[] = [];

/** Ai đang gõ ở từng cuộc trò chuyện, tự hết sau vài giây. Ai gõ trước đứng trước. */
export function createTypingBook() {
  const book = reactive<Record<string, Typer[]>>({});
  const timers = new Map<string, number>();

  function stop(chat: string, id: string): void {
    const timer = `${chat} ${id}`;
    window.clearTimeout(timers.get(timer));
    timers.delete(timer);
    const left = (book[chat] || NONE).filter((t) => t.id !== id);
    if (left.length) book[chat] = left;
    else delete book[chat];
  }
  function start(chat: string, who: Typer): void {
    const timer = `${chat} ${who.id}`;
    window.clearTimeout(timers.get(timer));
    timers.set(
      timer,
      window.setTimeout(() => stop(chat, who.id), KEEP_MS)
    );
    const list = book[chat] || NONE;
    const old = list.find((t) => t.id === who.id);
    if (!old) book[chat] = [...list, who];
    else if (old.name !== who.name || old.avatar !== who.avatar)
      book[chat] = list.map((t) => (t === old ? who : t));
  }
  /** Bỏ hết người đang gõ của một cuộc, không ghi cuộc nào thì bỏ tất cả */
  function clear(chat?: string): void {
    for (const key of chat === undefined ? Object.keys(book) : [chat])
      for (const t of book[key] || NONE) stop(key, t.id);
  }
  return { of: (chat: string): Typer[] => book[chat] || NONE, start, stop, clear };
}

/** "Hà đang nhập", "Hà và Minh đang nhập", "3 người đang nhập". Chat riêng thì khỏi ghi tên */
export function typingText(list: Typer[], dm: boolean): string {
  if (!list.length) return '';
  if (dm) return 'Đang nhập...';
  const names = list.map((t) => t.name).filter(Boolean);
  if (list.length === 1) return `${names[0] || 'Có người'} đang nhập...`;
  if (list.length === 2 && names.length === 2) return `${names.join(' và ')} đang nhập...`;
  return `${list.length} người đang nhập...`;
}
