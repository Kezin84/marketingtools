/** Khách được nhắn hàng loạt mà nhắn lại, rồi mình trả lời khách: ghi vào đúng người trong đợt gửi. */
export interface Talk {
  mine: boolean;
  text: string;
  at: number;
  /** Tin này do máy tự gửi: trả lời theo menu, AI */
  auto?: boolean;
}
export interface Replied {
  /** Tin mới nhất của khách sau khi được nhắn */
  reply?: string;
  replyAt?: number;
  /** Ai đã trả lời lại khách, trống là chưa ai */
  answered?: '' | 'auto' | 'me';
}

const DAY = 24 * 3600_000;
/** Khách nhắn lại sau chừng này ngày thì coi như chuyện khác */
const REPLY_DAYS = 7;
/** Giờ của nền tảng chỉ tính tới giây, khách trả lời ngay vẫn phải tính */
const SLACK = 3_000;
const MAX_TEXT = 200;

interface Entry {
  sentAt: number;
  person: Replied;
}
interface Book {
  find(key: string): Entry | undefined;
  recent(prefix: string, within: number): boolean;
  changed(): void;
}
const books = new Set<Book>();
const keyOf = (platform: string, account: string, chat: string): string =>
  `${platform}|${account}|${chat}`;

type Add = (platform: string, account: string, chat: string, sentAt: number, person: Replied) => void;
/** Mỗi máy gửi một sổ. each đọc mọi người đã gửi, gọi stale() khi có người vừa gửi hoặc xoá đợt */
export function createReplyBook(each: (add: Add) => void, changed: () => void): { stale(): void } {
  let index: Map<string, Entry> | null = null;
  const load = (): Map<string, Entry> => {
    if (index) return index;
    const map = new Map<string, Entry>();
    const since = Date.now() - REPLY_DAYS * DAY;
    each((platform, account, chat, sentAt, person) => {
      if (!chat || sentAt < since) return;
      const key = keyOf(platform, account, chat);
      // Nhắn cùng một khách ở hai đợt thì tính cho đợt sau
      if ((map.get(key)?.sentAt || 0) < sentAt) map.set(key, { sentAt, person });
    });
    index = map;
    return map;
  };
  books.add({
    find: (key) => load().get(key),
    recent(prefix, within) {
      const since = Date.now() - within;
      for (const [key, e] of load()) if (e.sentAt > since && key.startsWith(prefix)) return true;
      return false;
    },
    changed,
  });
  return { stale: () => void (index = null) };
}

/** Cuộc trò chuyện này có đang chờ khách trả lời không, để khỏi đọc tin vô ích */
export function bulkKnows(platform: string, account: string, chat: string): boolean {
  const key = keyOf(platform, account, chat);
  for (const book of books) if (book.find(key)) return true;
  return false;
}
/** Nick này có vừa nhắn hàng loạt không */
export function bulkRecent(platform: string, account: string, within = DAY): boolean {
  for (const book of books) if (book.recent(`${platform}|${account}|`, within)) return true;
  return false;
}

/** Đưa vào các tin mới nhất theo thứ tự cũ trước, đọc lại nhiều lần cũng không sao */
export function bulkTalk(platform: string, account: string, chat: string, talks: Talk[]): void {
  const key = keyOf(platform, account, chat);
  for (const book of books) {
    const found = book.find(key);
    if (!found) continue;
    const { sentAt, person } = found;
    let touched = false;
    for (const t of talks) {
      if (t.at < sentAt - SLACK || t.at > sentAt + REPLY_DAYS * DAY) continue;
      if (!t.mine) {
        if (t.at <= (person.replyAt || 0)) continue;
        Object.assign(person, { reply: t.text.trim().slice(0, MAX_TEXT), replyAt: t.at, answered: '' });
        touched = true;
      } else if (person.replyAt && t.at >= person.replyAt && person.answered !== 'me') {
        const by = t.auto ? 'auto' : 'me';
        if (person.answered === by) continue;
        person.answered = by;
        touched = true;
      }
    }
    if (touched) book.changed();
  }
}
