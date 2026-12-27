import { Api, type TelegramClient } from 'teleproto';
import {
  getDb,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';
import { onWake } from '../utils/wakeWatch';
import { accountManager } from './accountManager';
import { getCachedDialogMeta, setCachedDialogMeta } from './dialogSync';

/**
 * Lưu trữ và tắt thông báo làm trong app Telegram. Bình thường Telegram báo ngay, nhưng lúc điện thoại
 * ngủ hay rớt mạng thì lời báo đó mất luôn, nên trước khi báo tin mới phải hỏi lại Telegram.
 */
export const dialogStateTiming = {
  /** Vừa đối chiếu trong khoảng này thì tin luôn */
  fresh: 10 * 60_000,
  /** Telegram trả lời lâu hơn thì dùng trạng thái đang nhớ */
  ask: 3_000,
};
/** Mỗi nick chỉ hỏi chừng này lần trong một phút, tránh bị Telegram bắt chờ */
const MAX_ASKS = 20;
const FOREVER = 2147483647;

export interface DialogState {
  archived?: boolean;
  muted?: boolean;
  muteUntil?: number | null;
}

export function muteStateOf(settings: unknown): Required<Pick<DialogState, 'muted' | 'muteUntil'>> {
  if (!(settings instanceof Api.PeerNotifySettings)) return { muted: false, muteUntil: null };
  const until = Number(settings.muteUntil || 0);
  const timed = until > Math.floor(Date.now() / 1000);
  const muted = Boolean(settings.silent) || timed;
  return { muted, muteUntil: muted ? (timed ? until : FOREVER) : null };
}

export const dialogStateOf = (d: Api.Dialog): Required<DialogState> => ({
  archived: d.folderId === 1,
  ...muteStateOf(d.notifySettings),
});

export const isDialogMuted = (meta?: { muted: boolean; muteUntil: number | null }): boolean =>
  Boolean(meta?.muted && (!meta.muteUntil || meta.muteUntil > Math.floor(Date.now() / 1000)));

const checkedAt = new Map<string, number>();
/** Đã đổi mà Firestore đang hết hạn mức nên web chưa biết */
const unsaved = new Set<string>();
const keyOf = (accountId: string, chatId: string): string => `${accountId}__${chatId}`;
onWake(() => checkedAt.clear());

/** Archive/tắt tiếng ngay trong app Telegram thì áp dụng liền, không phải đợi lần đồng bộ sau. */
export function applyDialogStateChange(
  accountId: string,
  chatId: string,
  patch: DialogState
): void {
  setCachedDialogMeta(accountId, chatId, patch, true);
  const key = keyOf(accountId, chatId);
  if (isFirestoreQuotaExceeded()) {
    unsaved.add(key);
    return;
  }
  unsaved.delete(key);
  const data = {
    ...patch,
    ...(patch.archived !== undefined ? { folderId: patch.archived ? 1 : 0 } : {}),
    updatedAt: Date.now(),
  };
  const db = getDb();
  // update() chỉ sửa document đã có, không tạo hội thoại rỗng
  for (const ref of [
    db.collection('conversations').doc(key),
    db.collection('accounts').doc(accountId).collection('dialogs').doc(chatId),
  ]) {
    ref.update(data).catch((err) => {
      if (!isQuotaError(err)) return;
      unsaved.add(key);
      markFirestoreQuotaExceeded();
    });
  }
}

/** Trạng thái vừa đọc từ Telegram: khác với đang nhớ thì sửa lại */
export function noteDialogState(
  accountId: string,
  chatId: string,
  state: Required<DialogState>
): void {
  const key = keyOf(accountId, chatId);
  checkedAt.set(key, Date.now());
  const meta = getCachedDialogMeta(accountId, chatId);
  const same =
    Boolean(meta?.archived) === state.archived &&
    isDialogMuted(meta) === state.muted &&
    (!state.muted || (meta?.muteUntil || FOREVER) === state.muteUntil);
  if (same && !unsaved.has(key)) return;
  applyDialogStateChange(accountId, chatId, state);
}

const asking = new Map<string, Promise<void>>();
const asks = new Map<string, number[]>();

async function ask(accountId: string, client: TelegramClient, chatId: string): Promise<void> {
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const res = await client.invoke(
    new Api.messages.GetPeerDialogs({ peers: [peer] })
  );
  const dialog = res.dialogs.find((d) => d instanceof Api.Dialog);
  if (dialog instanceof Api.Dialog) noteDialogState(accountId, chatId, dialogStateOf(dialog));
}

/** Gọi trước khi báo một tin. Không hỏi được thì thôi, tin vẫn phải tới. */
export async function confirmDialogState(
  accountId: string,
  client: TelegramClient,
  chatId: string
): Promise<void> {
  const key = keyOf(accountId, chatId);
  const now = Date.now();
  if (now - (checkedAt.get(key) || 0) < dialogStateTiming.fresh) return;
  let job = asking.get(key);
  if (!job) {
    const recent = (asks.get(accountId) || []).filter((t) => now - t < 60_000);
    if (recent.length >= MAX_ASKS) return;
    asks.set(accountId, [...recent, now]);
    job = ask(accountId, client, chatId)
      .catch((err) => {
        console.warn(`[Inbox][${accountId}] Chưa hỏi được trạng thái:`, (err as Error).message);
      })
      .finally(() => asking.delete(key));
    asking.set(key, job);
  }
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    job,
    new Promise<void>((resolve) => (timer = setTimeout(resolve, dialogStateTiming.ask))),
  ]);
  clearTimeout(timer);
}
