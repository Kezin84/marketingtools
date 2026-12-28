import { Api, type TelegramClient } from 'teleproto';
import { onWake } from '../utils/wakeWatch';
import { accountManager } from './accountManager';
import { editChat, getChat, putDialog } from './chatBook';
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
/** Cuộc đang lưu trữ thì hỏi ít hơn, để dành lượt cho các cuộc bên ngoài */
const MAX_ARCHIVED_ASKS = 8;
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

/** Nick tắt tiếng mọi nhóm trong Cài đặt của Telegram: tắt tới lúc này (giây) */
const groupsMutedUntil = new Map<string, number>();
/** Cuộc không đặt tắt/mở tiếng riêng, nên theo cài đặt chung ở trên */
const followsDefault = new Set<string>();

/** Mọi chỗ đọc cài đặt thông báo của một cuộc từ Telegram đều báo về đây */
export function noteOwnMute(accountId: string, chatId: string, settings: unknown): void {
  if (!(settings instanceof Api.PeerNotifySettings)) return;
  const own = settings.muteUntil != null || settings.silent != null;
  if (own) followsDefault.delete(keyOf(accountId, chatId));
  else followsDefault.add(keyOf(accountId, chatId));
}

export function noteGroupDefault(accountId: string, settings: unknown): void {
  const { muted, muteUntil } = muteStateOf(settings);
  groupsMutedUntil.set(accountId, muted ? muteUntil || FOREVER : 0);
}

export async function loadGroupDefault(accountId: string, client: TelegramClient): Promise<void> {
  try {
    noteGroupDefault(accountId, await client.getNotifySettings(new Api.InputNotifyChats()));
  } catch (err) {
    console.warn(
      `[Inbox][${accountId}] Chưa đọc được cài đặt thông báo chung:`,
      (err as Error).message
    );
  }
}

/** Nick này không muốn nghe nhóm này: đã lưu trữ, tắt tiếng riêng, hoặc tắt tiếng mọi nhóm */
export function isGroupQuiet(accountId: string, chatId: string, archiveCounts = true): boolean {
  const meta = getCachedDialogMeta(accountId, chatId);
  if ((archiveCounts && meta?.archived) || isDialogMuted(meta)) return true;
  return (
    followsDefault.has(keyOf(accountId, chatId)) &&
    (groupsMutedUntil.get(accountId) || 0) > Math.floor(Date.now() / 1000)
  );
}

const checkedAt = new Map<string, number>();
const keyOf = (accountId: string, chatId: string): string => `${accountId}__${chatId}`;
onWake(() => checkedAt.clear());

/** Lần cuối đổi chỗ lưu trữ: danh sách hỏi Telegram trước lúc đó là danh sách cũ */
const movedAt = new Map<string, number>();
export const movedSince = (accountId: string, chatId: string, asOf: number): boolean =>
  (movedAt.get(keyOf(accountId, chatId)) || 0) >= asOf;

type MoveListener = (accountId: string, chatId: string) => void;
let onMove: MoveListener = () => {};
/** Báo khi một cuộc vừa vào hoặc ra khỏi mục lưu trữ, xem folderMoves.ts */
export const listenForMoves = (fn: MoveListener): void => void (onMove = fn);

/** Archive/tắt tiếng ngay trong app Telegram thì áp dụng liền, không phải đợi lần đồng bộ sau. */
export function applyDialogStateChange(
  accountId: string,
  chatId: string,
  patch: DialogState
): void {
  const key = keyOf(accountId, chatId);
  const { archived } = patch;
  const moved =
    archived !== undefined &&
    (Boolean(getCachedDialogMeta(accountId, chatId)?.archived) !== archived ||
      Boolean(getChat(key)?.archived) !== archived ||
      !getChat(key));
  setCachedDialogMeta(accountId, chatId, patch, true);
  const data = {
    ...patch,
    ...(patch.archived !== undefined ? { folderId: patch.archived ? 1 : 0 } : {}),
    updatedAt: Date.now(),
  };
  editChat(key, data);
  putDialog(accountId, chatId, data);
  if (!moved) return;
  movedAt.set(key, Date.now());
  onMove(accountId, chatId);
}

const sameState = (known: DialogState | undefined, state: Required<DialogState>): boolean => {
  const muted = isDialogMuted({ muted: Boolean(known?.muted), muteUntil: known?.muteUntil || null });
  return (
    Boolean(known?.archived) === state.archived &&
    muted === state.muted &&
    (!muted || (known?.muteUntil || FOREVER) === state.muteUntil)
  );
};

/** Trạng thái hỏi Telegram lúc asOf: khác với đang nhớ hoặc đang hiện trên web thì sửa lại */
export function noteDialogState(
  accountId: string,
  chatId: string,
  state: Required<DialogState>,
  asOf = Date.now()
): void {
  // Vừa lưu trữ hay lấy ra trong lúc chờ Telegram trả lời
  if (movedSince(accountId, chatId, asOf)) return;
  const key = keyOf(accountId, chatId);
  checkedAt.set(key, Date.now());
  const row = getChat(key) as DialogState | undefined;
  if (sameState(getCachedDialogMeta(accountId, chatId), state) && (!row || sameState(row, state))) {
    return;
  }
  applyDialogStateChange(accountId, chatId, state);
}

const asking = new Map<string, Promise<void>>();
const asks = new Map<string, number[]>();

async function ask(accountId: string, client: TelegramClient, chatId: string): Promise<void> {
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const asOf = Date.now();
  const res = await client.invoke(
    new Api.messages.GetPeerDialogs({ peers: [peer] })
  );
  const dialog = res.dialogs.find((d) => d instanceof Api.Dialog);
  if (!(dialog instanceof Api.Dialog)) return;
  noteOwnMute(accountId, chatId, dialog.notifySettings);
  noteDialogState(accountId, chatId, dialogStateOf(dialog), asOf);
}

/** Gọi trước khi báo một tin. Trả về false khi chưa hỏi được, tức là trạng thái đang nhớ có thể sai. */
export async function confirmDialogState(
  accountId: string,
  client: TelegramClient,
  chatId: string
): Promise<boolean> {
  const key = keyOf(accountId, chatId);
  const now = Date.now();
  const isSure = (): boolean => now - (checkedAt.get(key) || 0) < dialogStateTiming.fresh;
  if (isSure()) return true;
  let job = asking.get(key);
  if (!job) {
    const recent = (asks.get(accountId) || []).filter((t) => now - t < 60_000);
    const archived = getCachedDialogMeta(accountId, chatId)?.archived;
    if (recent.length >= (archived ? MAX_ARCHIVED_ASKS : MAX_ASKS)) return false;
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
  return isSure() || movedSince(accountId, chatId, now);
}
