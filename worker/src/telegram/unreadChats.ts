import { getChat, putChat } from './chatBook';

/** Cuộn đọc nhiều tin thì Telegram báo liên tiếp, gộp lại lấy lần cuối */
export const readTiming = { gather: 1500 };
interface PendingRead {
  left: number;
  /** Đã đọc tới tin này */
  maxId: number;
  exact: boolean;
  timer: NodeJS.Timeout;
}
const pending = new Map<string, PendingRead>();

const keyOf = (accountId: string, chatId: string): string => `${accountId}__${chatId}`;

export const noteUnread = (accountId: string, chatId: string, msgId: number): void => {
  // Tin mới tới trong lúc chờ ghi thì phải tính thêm, không thì bị xóa mất
  const wait = pending.get(keyOf(accountId, chatId));
  if (wait && msgId > wait.maxId) wait.left++;
};

/** Đã đọc ở app Telegram, left = số tin còn chưa đọc */
export function readElsewhere(
  accountId: string,
  chatId: string,
  left: number,
  exact = true
): void {
  const key = keyOf(accountId, chatId);
  if (!exact || !(Number(getChat(key)?.unreadCount) > 0)) return;
  putChat(key, {
    unreadCount: left,
    ...(left === 0 ? { unreadMentionsCount: 0 } : {}),
    updatedAt: Date.now(),
  });
}

/** Telegram vừa báo đã đọc ở nơi khác */
export function onReadElsewhere(
  accountId: string,
  chatId: string,
  { left, maxId, isPrivate }: { left: number; maxId: number; isPrivate: boolean }
): void {
  const key = keyOf(accountId, chatId);
  clearTimeout(pending.get(key)?.timer);
  const timer = setTimeout(() => {
    const wait = pending.get(key);
    pending.delete(key);
    if (!wait) return;
    readElsewhere(accountId, chatId, wait.left, wait.exact);
  }, readTiming.gather);
  // Nhóm ở đây chỉ đếm một phần tin nên không lấy số của Telegram, chờ đọc hết mới xóa
  pending.set(key, { left, maxId, exact: isPrivate || left === 0, timer });
}
