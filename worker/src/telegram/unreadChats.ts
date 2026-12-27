import {
  getDb,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';

/**
 * Các cuộc trò chuyện đang có số chưa đọc trên SUPER SONAI. Đọc tin ở app Telegram thì xóa số theo,
 * nhớ sẵn ở đây để khỏi ghi Firestore cho những cuộc vốn đã bằng 0.
 */
const unread = new Set<string>();
let primed: Promise<void> | null = null;
const MAX_PRIMED = 500;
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
  const key = keyOf(accountId, chatId);
  unread.add(key);
  // Tin mới tới trong lúc chờ ghi thì phải tính thêm, không thì bị xóa mất
  const wait = pending.get(key);
  if (wait && msgId > wait.maxId) wait.left++;
};
export const noteRead = (accountId: string, chatId: string): void => {
  unread.delete(keyOf(accountId, chatId));
};

/** Worker vừa bật thì hỏi một lần xem cuộc nào còn số chưa đọc */
function prime(): Promise<void> {
  primed ??= getDb()
    .collection('conversations')
    .where('unreadCount', '>', 0)
    .limit(MAX_PRIMED)
    .get()
    .then((snap) => {
      for (const doc of snap.docs) unread.add(doc.id);
    })
    .catch((err) => {
      primed = null;
      throw err;
    });
  return primed;
}

/** Đã đọc ở app Telegram, left = số tin còn chưa đọc */
export async function readElsewhere(
  accountId: string,
  chatId: string,
  left: number,
  exact = true
): Promise<void> {
  if (isFirestoreQuotaExceeded() || !exact) return;
  const key = keyOf(accountId, chatId);
  try {
    await prime();
    if (!unread.has(key)) return;
    if (left === 0) unread.delete(key);
    await getDb()
      .collection('conversations')
      .doc(key)
      .set(
        {
          unreadCount: left,
          ...(left === 0 ? { unreadMentionsCount: 0 } : {}),
          updatedAt: Date.now(),
        },
        { merge: true }
      );
  } catch (err) {
    unread.add(key);
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
    else console.warn(`[Inbox][${accountId}] Chưa xóa được số chưa đọc:`, (err as Error).message);
  }
}

/** Telegram vừa báo đã đọc ở nơi khác */
export function onReadElsewhere(
  accountId: string,
  chatId: string,
  { left, maxId, isPrivate }: { left: number; maxId: number; isPrivate: boolean },
  onAllRead: () => void
): void {
  const key = keyOf(accountId, chatId);
  clearTimeout(pending.get(key)?.timer);
  const timer = setTimeout(() => {
    const wait = pending.get(key);
    pending.delete(key);
    if (!wait) return;
    if (wait.left === 0) onAllRead();
    void readElsewhere(accountId, chatId, wait.left, wait.exact);
  }, readTiming.gather);
  // Nhóm ở đây chỉ đếm một phần tin nên không lấy số của Telegram, chờ đọc hết mới xóa
  pending.set(key, { left, maxId, exact: isPrivate || left === 0, timer });
}
