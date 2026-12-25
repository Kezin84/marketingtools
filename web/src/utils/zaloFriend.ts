import { useZaloStore } from '@/stores/zalo';
import { WorkerOutdatedError } from '@/utils/facebookApi';

/** Phần dùng chung khi kết bạn Zalo với một số và với nhiều số. */
export const MAX_FRIEND_MESSAGE = 150;
const MESSAGE_KEY = 'telehub_zalo_friend_message_';
/** Gửi nhiều số nhớ riêng, vì lời nhắn có thể là {câu 1|câu 2} */
const MANY = '_many';

/** Lời nhắn đã dùng lần trước của nick, chưa có thì câu mẫu. Không dùng ghi chú nick vì người lạ sẽ đọc. */
export function firstFriendMessage(account: string, many = false): string {
  const saved =
    (many ? localStorage.getItem(MESSAGE_KEY + account + MANY) : null) ??
    localStorage.getItem(MESSAGE_KEY + account);
  if (saved !== null) return saved;
  const name = useZaloStore().accounts.find((a) => a.id === account)?.name;
  const text = `Xin chào${name ? `, mình là ${name}` : ''}. Kết bạn với mình nhé!`;
  return text.slice(0, MAX_FRIEND_MESSAGE);
}

export const saveFriendMessage = (account: string, text: string, many = false): void =>
  localStorage.setItem(MESSAGE_KEY + account + (many ? MANY : ''), text);

export const friendError = (err: unknown): string =>
  err instanceof WorkerOutdatedError
    ? 'Worker trên điện thoại chưa có chức năng này. Cài bản worker mới rồi thử lại.'
    : (err as Error).message;

const PHONE = /\+?\d[\d\s.()-]{6,}\d/;
const MAX_DIGITS = 15;

/** Lấy số điện thoại từ danh sách dán vào, có lẫn tên cũng được. unread = số dòng không thấy số nào. */
export function readPhones(text: string): { phones: string[]; unread: number } {
  const phones = new Map<string, string>();
  let unread = 0;
  for (const part of text.split(/[\n\r,;|\t]+/)) {
    if (!part.trim()) continue;
    const whole = part.match(PHONE)?.[0] || '';
    // Nhiều số viết liền một dòng, cách nhau bằng dấu cách
    const found =
      whole.replace(/\D/g, '').length > MAX_DIGITS
        ? part.split(/\s+/).flatMap((w) => w.match(PHONE)?.[0] || [])
        : whole
          ? [whole]
          : [];
    if (found.length === 0 && /\d/.test(part)) unread++;
    for (const p of found) {
      const key = p.replace(/\D/g, '').replace(/^(0084|840|84|0)/, '');
      if (!phones.has(key)) phones.set(key, p.trim());
    }
  }
  return { phones: [...phones.values()], unread };
}
