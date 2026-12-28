import bigInt from 'big-integer';
import { Api, utils, type TelegramClient } from 'teleproto';
import { Dialog } from 'teleproto/tl/custom/dialog';
import { localVault } from '../db/localStore';
import { onWake } from '../utils/wakeWatch';
import { accountManager, delay } from './accountManager';
import { catchUpChat } from './catchUp';
import { allChats } from './chatBook';
import { applyDialogStateChange, listenForMoves, loadGroupDefault } from './dialogState';

/**
 * Lưu trữ và lấy ra. Telegram chỉ báo "nhóm này đã đổi chỗ", không kèm tin cuối, nên sau mỗi lần đổi
 * chỗ phải hỏi lại cả dòng: nhóm nằm trong mục lưu trữ lâu ngày thì dòng cũ của nó đã lạc hậu,
 * có nhóm còn chưa có dòng nào.
 */
export const folderTiming = {
  /** Lấy ra nhiều nhóm một lúc thì gom lại hỏi một lần */
  gather: 1_200,
  retry: 60_000,
  /** Soát lại toàn bộ mục lưu trữ, phòng khi lời báo bị lỡ */
  sweepAfterConnect: 40_000,
  sweepEvery: 60 * 60_000,
  sweepAfterWake: 30_000,
  betweenAsks: 500,
  /** Nối lại liên tục thì khỏi soát mỗi lần */
  sweepAgain: 30 * 60_000,
};
const PER_ASK = 50;
const MAX_ARCHIVED = 1_000;
const MAX_TRIES = 3;

/** Nhóm đã rời hoặc bị đuổi thì Telegram trả lời trống, đừng coi là vừa được lấy ra */
const isGone = (e: unknown): boolean =>
  e instanceof Api.ChannelForbidden ||
  e instanceof Api.ChatForbidden ||
  ((e instanceof Api.Channel || e instanceof Api.Chat) && Boolean(e.left));

/** Đọc lại nguyên dòng của các cuộc này từ Telegram. Trả về các cuộc hỏi không được */
async function reload(client: TelegramClient, accountId: string, ids: string[]): Promise<string[]> {
  const peers: Api.TypeInputPeer[] = [];
  const failed: string[] = [];
  for (const id of ids) {
    try {
      peers.push(await client.getInputEntity(bigInt(id)));
    } catch {
      failed.push(id);
    }
  }
  if (peers.length === 0) return failed;
  const asOf = Date.now();
  let res: Api.messages.PeerDialogs;
  try {
    res = await client.invoke(new Api.messages.GetPeerDialogs({ peers }));
  } catch (err) {
    if (peers.length === 1 || !/CHANNEL_|CHAT_|PEER_|USER_/.test((err as Error).message)) throw err;
    // Một nhóm đã rời làm hỏng cả lượt hỏi, nên hỏi riêng từng nhóm
    for (const id of ids) {
      if (failed.includes(id)) continue;
      await delay(folderTiming.betweenAsks);
      await reload(client, accountId, [id]).catch(() => failed.push(id));
    }
    return failed;
  }
  const entities = new Map<string, Api.TypeUser | Api.TypeChat>();
  for (const e of [...res.users, ...res.chats]) entities.set(utils.getPeerId(e), e);
  for (const d of res.dialogs) {
    if (!(d instanceof Api.Dialog)) continue;
    const id = utils.getPeerId(d.peer);
    const entity = entities.get(id);
    if (!entity) continue;
    if (isGone(entity)) {
      failed.push(id);
      continue;
    }
    const top = res.messages.find(
      (m) => m.id === d.topMessage && m.peerId && utils.getPeerId(m.peerId) === id
    );
    if (top instanceof Api.Message || top instanceof Api.MessageService) {
      top._finishInit(client, entities as never, undefined);
    }
    const dialog = new Dialog(client, d, entities as never, top as Api.Message | undefined);
    await catchUpChat(client, accountId, dialog, d.folderId === 1, { asOf, moved: true });
    // Sửa trạng thái ở trên cũng báo là vừa đổi chỗ, mà dòng thì vừa đọc xong
    waiting.get(accountId)?.ids.delete(id);
  }
  return failed;
}

interface Waiting {
  ids: Map<string, number>;
  timer: NodeJS.Timeout | null;
}
const waiting = new Map<string, Waiting>();

function later(accountId: string, wait: number): void {
  const w = waiting.get(accountId);
  if (!w || w.timer || w.ids.size === 0) return;
  w.timer = setTimeout(() => {
    void flush(accountId, w);
  }, wait);
  w.timer.unref?.();
}

async function flush(accountId: string, w: Waiting): Promise<void> {
  const batch = [...w.ids].slice(0, PER_ASK);
  for (const [id] of batch) w.ids.delete(id);
  let wait = folderTiming.gather;
  try {
    const client = accountManager.getClient(accountId);
    if (!client?.connected) throw new Error('nick đang mất kết nối');
    const failed = await reload(
      client,
      accountId,
      batch.map(([id]) => id)
    );
    if (failed.length) {
      console.warn(`[Lưu trữ][${accountId}] ${failed.length} cuộc không đọc lại được`);
    }
  } catch (err) {
    console.warn(`[Lưu trữ][${accountId}] Chưa đọc lại được:`, (err as Error).message);
    for (const [id, tries] of batch) {
      if (tries + 1 < MAX_TRIES && !w.ids.has(id)) w.ids.set(id, tries + 1);
    }
    wait = folderTiming.retry;
  }
  w.timer = null;
  later(accountId, wait);
}

function refreshSoon(accountId: string, chatId: string): void {
  const w = waiting.get(accountId) || { ids: new Map<string, number>(), timer: null };
  waiting.set(accountId, w);
  w.ids.set(chatId, 0);
  later(accountId, folderTiming.gather);
}

/** Nhóm đã rời thì Telegram không trả lời, khỏi hỏi lại ở mỗi lần soát */
const unknown = new Set<string>();
const sweptAt = new Map<string, number>();

/** Đối chiếu cả mục lưu trữ: cuộc nào web đang để sai chỗ thì sửa */
export async function sweepArchive(accountId: string, again = 0): Promise<void> {
  const client = accountManager.getClient(accountId);
  if (!client?.connected) return;
  if (Date.now() - (sweptAt.get(accountId) || 0) < again) return;
  sweptAt.set(accountId, Date.now());
  await loadGroupDefault(accountId, client);
  try {
    const list = await client.getDialogs({ archived: true, limit: MAX_ARCHIVED });
    const inside = new Set(list.map((d) => d.id?.toString()));
    const wrong = allChats()
      .filter((c) => c.accountId === accountId && Boolean(c.archived) !== inside.has(String(c.chatId)))
      .map((c) => String(c.chatId))
      .filter((id) => !unknown.has(`${accountId}__${id}`));
    if (wrong.length === 0) return;
    console.log(`[Lưu trữ][${accountId}] ${wrong.length} cuộc đang để sai chỗ, đang sửa`);
    for (let i = 0; i < wrong.length; i += PER_ASK) {
      const failed = await reload(client, accountId, wrong.slice(i, i + PER_ASK));
      for (const id of failed) unknown.add(`${accountId}__${id}`);
      await delay(folderTiming.betweenAsks);
    }
  } catch (err) {
    sweptAt.delete(accountId);
    console.warn(`[Lưu trữ][${accountId}] Chưa soát được:`, (err as Error).message);
  }
}

async function sweepAll(): Promise<void> {
  for (const acc of localVault.getAll()) await sweepArchive(acc.id);
}

let timer: NodeJS.Timeout | null = null;

export function startFolderMoves(): void {
  if (timer) return;
  listenForMoves(refreshSoon);
  timer = setInterval(() => void sweepAll(), folderTiming.sweepEvery);
  timer.unref?.();
  onWake(() => setTimeout(() => void sweepAll(), folderTiming.sweepAfterWake));
}

/** Bấm lưu trữ hoặc bỏ lưu trữ trên SUPER SONAI */
export async function setChatArchived(
  accountId: string,
  chatId: string,
  archived: boolean
): Promise<void> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  await client.invoke(
    new Api.folders.EditPeerFolders({
      folderPeers: [new Api.InputFolderPeer({ peer, folderId: archived ? 1 : 0 })],
    })
  );
  applyDialogStateChange(accountId, chatId, { archived });
}
