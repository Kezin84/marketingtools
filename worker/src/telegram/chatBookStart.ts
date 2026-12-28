import { getDb, isQuotaError, markFirestoreQuotaExceeded } from '../db/firebase';
import { localVault } from '../db/localStore';
import { accountManager } from './accountManager';
import {
  fillChats,
  fillDialogs,
  getDialogs,
  isBookComplete,
  isBookReady,
  type Row,
} from './chatBook';
import { syncAccountDialogs } from './dialogSync';

export const bookStartTiming = { read: 60_000, again: 60 * 60_000 };
const DIALOGS = 200;

const within = <T>(job: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    job,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Firestore trả lời quá lâu')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

async function copyOldChats(): Promise<boolean> {
  try {
    const snap = await within(getDb().collection('conversations').get(), bookStartTiming.read);
    fillChats(
      snap.docs.map((d): [string, Row] => [d.id, d.data()]),
      true
    );
    console.log(`[Sổ tin] Đã chép ${snap.size} cuộc trò chuyện Telegram từ Firestore về máy.`);
    return true;
  } catch (err) {
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
    console.warn('[Sổ tin] Chưa chép được từ Firestore, sẽ thử lại:', (err as Error).message);
    return false;
  }
}

/** Chạy trước khi nối các nick, để tin mới cộng đúng vào số chưa đọc cũ */
export async function openBook(): Promise<void> {
  if (!isBookReady()) await copyOldChats();
}

/** Chạy sau khi nối các nick. Firestore đang hết lượt thì lấy danh sách từ chính Telegram */
export async function finishBook(): Promise<void> {
  if (!isBookReady()) {
    for (const acc of localVault.getAll()) {
      if (!accountManager.getClient(acc.id)?.connected) continue;
      try {
        await syncAccountDialogs(acc.id, DIALOGS, true);
      } catch (err) {
        console.warn(`[Sổ tin][${acc.nick}] Chưa lấy được danh sách:`, (err as Error).message);
      }
    }
    fillChats([], false);
    console.log('[Sổ tin] Đã lập danh sách trò chuyện từ Telegram.');
  }
  if (isBookComplete()) return;
  const timer = setInterval(() => {
    void copyOldChats().then((ok) => ok && clearInterval(timer));
  }, bookStartTiming.again);
  timer.unref();
}

const loading = new Map<string, Promise<Row[]>>();

async function fetchDialogs(accountId: string): Promise<Row[]> {
  try {
    const col = getDb().collection('accounts').doc(accountId).collection('dialogs');
    const snap = await within(col.get(), 20_000);
    if (!snap.empty) {
      fillDialogs(
        accountId,
        snap.docs.map((d): Row => ({ ...d.data(), id: d.id }))
      );
      return getDialogs(accountId) || [];
    }
  } catch (err) {
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
  }
  await syncAccountDialogs(accountId, DIALOGS);
  return getDialogs(accountId) || [];
}

/** Nhóm và người của một nick. Lần đầu thì chép về máy, sau đó đọc ngay trong sổ */
export async function loadDialogs(accountId: string): Promise<Row[]> {
  const have = getDialogs(accountId);
  if (have) return have;
  const job = loading.get(accountId) || fetchDialogs(accountId);
  loading.set(accountId, job);
  return job.finally(() => loading.delete(accountId));
}
