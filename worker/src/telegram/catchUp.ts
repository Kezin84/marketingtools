import admin from 'firebase-admin';
import { Api, type TelegramClient } from 'teleproto';
import type { Dialog } from 'teleproto/tl/custom/dialog';
import { getNotificationSettings } from '../db/firebase';
import { localVault } from '../db/localStore';
import { bulkTalk } from '../outreach/bulkReplies';
import { onWake } from '../utils/wakeWatch';
import { accountManager, delay } from './accountManager';
import { isChatMessage, textOf } from './callMessage';
import { convIdOf, getChat, noteGap, putChat, putMessage } from './chatBook';
import { muteStateOf, noteDialogState, noteOwnMute } from './dialogState';
import {
  detectMediaKind,
  entityHasPhoto,
  getCachedDialogMeta,
  saveDialogMetaCacheToDisk,
  setCachedDialogMeta,
} from './dialogSync';
import { buildSnippet, SAVED_MESSAGES_TITLE } from './formatHelper';
import { chatTitleOf, senderNameOf, toMessageDoc } from './messageDoc';
import { noteOutboxRead } from './readReceipts';
import { dropSaved, isSaved } from './savedMessages';
import { noteUnread, readElsewhere } from './unreadChats';

/**
 * Lấy bù tin bị lỡ. Bình thường Telegram báo từng tin, nhưng lúc worker tắt, điện thoại ngủ hay
 * Firestore hết hạn mức thì tin lọt mất. Phần này đối chiếu tin cuối của từng cuộc trò chuyện
 * với Telegram rồi ghi thêm đúng những tin còn thiếu.
 */
export const catchUpTiming = {
  afterConnect: 5_000,
  every: 10 * 60_000,
  betweenAccounts: 3_000,
  betweenChats: 300,
};
const MAIN_CHATS = 50;
const ARCHIVED_CHATS = 30;
/** Lỡ nhiều hơn thì phần cũ hơn được tải khi mở cuộc trò chuyện */
const MAX_PER_CHAT = 60;
/** Tin vừa tới thì phần nhận trực tiếp đang ghi, để lượt sau đối chiếu */
const TOO_NEW_S = 20;
/** Mỗi lượt của một nick không ghi quá mức này, để dành hạn mức Firestore */
const MAX_WRITES = 400;

const running = new Map<string, Promise<number>>();

type ChatType = 'private' | 'group' | 'supergroup' | 'channel';
const typeOf = (entity: unknown): ChatType => {
  if (entity instanceof Api.User) return 'private';
  if (entity instanceof Api.Channel) return entity.megagroup ? 'supergroup' : 'channel';
  return 'group';
};

const muteOf = (d: Dialog) =>
  muteStateOf(d.dialog instanceof Api.Dialog ? d.dialog.notifySettings : undefined);

/** Phần của dòng ở danh sách không dính tới tin nhắn */
function rowOf(accountId: string, dialog: Dialog) {
  const { entity } = dialog;
  const chatId = String(dialog.id);
  const nick = localVault.getById(accountId);
  const type = typeOf(entity);
  const archived = Boolean(getCachedDialogMeta(accountId, chatId)?.archived);
  return {
    accountId,
    accountNick: nick?.nick || accountId,
    accountColor: nick?.color || '#0ea5e9',
    chatId,
    chatTitle: accountManager.isSavedMessages(accountId, chatId)
      ? SAVED_MESSAGES_TITLE
      : chatTitleOf(entity, dialog.title || chatId),
    chatUsername:
      entity && 'username' in entity && typeof entity.username === 'string'
        ? entity.username
        : null,
    chatType: type,
    category: type === 'private' ? 'dm' : 'group',
    archived,
    folderId: archived ? 1 : 0,
    pinned: Boolean(dialog.pinned),
    ...muteOf(dialog),
    hasPhoto: entityHasPhoto(entity),
  };
}

export interface CatchUpOptions {
  /** Lúc hỏi Telegram, trạng thái đổi sau đó thì không đè lại */
  asOf: number;
  /** Vừa vào hoặc ra khỏi mục lưu trữ: ghi lại cả dòng dù không có tin mới */
  moved?: boolean;
}

/** Số tin vừa ghi thêm của một cuộc trò chuyện */
export async function catchUpChat(
  client: TelegramClient,
  accountId: string,
  dialog: Dialog,
  inArchive: boolean,
  { asOf, moved = false }: CatchUpOptions
): Promise<number> {
  let top = dialog.message;
  const chatId = dialog.id?.toString();
  if (!chatId) return 0;
  // Lưu trữ, tắt thông báo ở app Telegram lúc worker không nghe được, kể cả khi không có tin mới
  const mute = muteOf(dialog);
  if (dialog.dialog instanceof Api.Dialog) {
    noteOwnMute(accountId, chatId, dialog.dialog.notifySettings);
  }
  noteDialogState(accountId, chatId, { archived: inArchive, ...mute }, asOf);
  const lastAt = (dialog.message?.date || 0) * 1000;
  if (moved && !isChatMessage(top)) {
    // Tin cuối chỉ là "ai đó vào nhóm": hiện tin thật gần nhất, không có thì để dòng trống chữ
    const recent = await client.getMessages(dialog.inputEntity, { limit: 20 }).catch(() => []);
    top = [...recent].find(isChatMessage) || top;
    if (!isChatMessage(top)) {
      putChat(convIdOf(accountId, chatId), {
        ...rowOf(accountId, dialog),
        lastMessageAt: lastAt,
        updatedAt: Date.now(),
      });
    }
  }
  if (!isChatMessage(top)) return 0;
  const meta = getCachedDialogMeta(accountId, chatId);
  const archived = Boolean(meta?.archived);
  const convId = convIdOf(accountId, chatId);
  const done = (): void => {
    setCachedDialogMeta(accountId, chatId, { syncedTo: top.id });
    dropSaved(accountId, chatId, top.id);
  };
  const syncedTo = meta?.syncedTo;
  // Đã đọc ở app Telegram lúc worker không nghe được, trừ khi tự đánh dấu chưa đọc
  const flagged = dialog.dialog instanceof Api.Dialog && Boolean(dialog.dialog.unreadMark);
  if (!dialog.unreadCount && !flagged && top.id <= (meta?.lastMessageId || top.id)) {
    readElsewhere(accountId, chatId, 0);
  }
  // Người kia đã xem lúc worker mất mạng
  const seenTo = dialog.dialog instanceof Api.Dialog ? dialog.dialog.readOutboxMaxId : 0;
  if (!archived && top.out && seenTo > (meta?.readOutboxMaxId || 0)) {
    noteOutboxRead(accountId, chatId, seenTo);
  }
  // Tin của cuộc đang lưu trữ bị bỏ qua, nên lúc lấy ra thì dòng ở danh sách còn đứng ở tin cũ
  const behind = !archived && Number(getChat(convId)?.lastMessageId || 0) < top.id;
  const settled = syncedTo !== undefined && top.id <= syncedTo;
  const refresh = moved || (settled && behind);
  if (settled && !refresh) return 0;
  if (!moved && Date.now() / 1000 - top.date < TOO_NEW_S) return 0;

  const { entity } = dialog;
  const type = typeOf(entity);
  const self = accountManager.isSavedMessages(accountId, chatId);
  const out = Boolean(top.out) || self;
  const { muted } = mute;
  // Cùng quy tắc với lúc nhận tin trực tiếp: tin trong Archive và nhóm tắt tiếng thì bỏ qua
  const wanted =
    out ||
    meta?.watchInbox ||
    (type === 'private'
      ? !archived
      : type !== 'channel' && !archived && !muted && getNotificationSettings().notifyMainGroups);
  // Nhóm tắt tiếng và kênh ở ngoài: chỉ sửa dòng ở danh sách cho đúng chỗ, không tốn lượt Firestore
  if (!wanted && !moved && !behind) {
    done();
    return 0;
  }

  const row = rowOf(accountId, dialog);
  const { accountNick, chatTitle } = row;
  const unread = dialog.unreadCount || 0;
  let fresh = 0;
  let missed = 0;
  let answered = false;

  // Tin của nhóm được tải từ Telegram lúc mở nhóm nên chỉ cần sửa dòng ở danh sách.
  // Lần đầu chưa có mốc thì cũng vậy, tránh ghi dồn dập.
  if (type === 'private' && syncedTo !== undefined) {
    const list = await client.getMessages(dialog.inputEntity, {
      minId: syncedTo,
      limit: MAX_PER_CHAT,
    });
    for (const m of [...list].sort((a, b) => a.id - b.id)) {
      if (!isChatMessage(m) || m.id <= syncedTo || m.id > top.id) continue;
      if (isSaved(accountId, chatId, m.id)) continue;
      // Không biết tin được trả lời là gì thì bỏ trống, khỏi đè phần đã có
      const { replyPreview: _none, ...doc } = await toMessageDoc(m, {
        accountId,
        chatId,
        accountNick,
        chatTitle,
        self,
      });
      putMessage(convId, doc.id, doc);
      if (doc.sentBy !== 'greet') {
        bulkTalk('telegram', accountId, chatId, [
          {
            mine: doc.isOutgoing,
            text: buildSnippet(doc.text, detectMediaKind(m.media)),
            at: doc.createdAt,
            auto: Boolean(doc.sentBy && doc.sentBy !== 'ai-ok'),
          },
        ]);
      }
      missed++;
      if (doc.isOutgoing) {
        answered = true;
        fresh = 0;
      } else fresh++;
    }
  }

  const known = meta?.lastMessageId || 0;
  if (missed === 0 && top.id <= known && !moved && !behind) {
    done();
    return 0;
  }
  if (type !== 'private' && known && !out) {
    fresh = chatId.startsWith('-100') ? top.id - known : 1;
  }
  fresh = Math.min(fresh, unread);
  const sender = await top.getSender().catch(() => undefined);
  const quiet = archived || muted;
  if (type !== 'private' || refresh) noteGap(convId);
  putChat(
    convId,
    {
      ...row,
      lastMessageText: buildSnippet(textOf(top, out), detectMediaKind(top.media)),
      lastMessageSender: senderNameOf(sender, out ? accountNick : chatTitle),
      lastMessageOut: out,
      lastMessageAt: top.date ? top.date * 1000 : Date.now(),
      lastMessageId: top.id,
      ...(out ? { lastMessageRead: self || seenTo >= top.id } : {}),
      // Đã trả lời hoặc đã đọc ở app Telegram thì các tin trước đó coi như đã đọc
      ...(out || unread === 0 || (refresh && quiet)
        ? { unreadCount: 0 }
        : quiet
          ? {}
          : refresh
            ? { unreadCount: unread }
          : answered
            ? { unreadCount: fresh }
            : {}),
      updatedAt: Date.now(),
    },
    {
      ...(!out && unread > 0 && !quiet && !answered && !refresh ? { add: fresh } : {}),
      local: !wanted && !moved,
    }
  );
  if (!out && unread > 0 && !quiet) noteUnread(accountId, chatId, top.id);
  setCachedDialogMeta(accountId, chatId, {
    archived,
    ...mute,
    pinned: Boolean(dialog.pinned),
    hasPhoto: entityHasPhoto(entity),
    lastMessageId: Math.max(top.id, getCachedDialogMeta(accountId, chatId)?.lastMessageId || 0),
    lastMessageOut: out,
  });
  done();
  return missed;
}

async function run(accountId: string): Promise<number> {
  const client = accountManager.getClient(accountId);
  if (!client?.connected) return 0;
  const asOf = Date.now();
  const [main, archived] = await Promise.all([
    client.getDialogs({ archived: false, limit: MAIN_CHATS }),
    client.getDialogs({ archived: true, limit: ARCHIVED_CHATS }),
  ]);
  let total = 0;
  for (const [list, isArchive] of [
    [main, false],
    [archived, true],
  ] as const) {
    for (const dialog of list) {
      if (total >= MAX_WRITES) return total;
      try {
        const missed = await catchUpChat(client, accountId, dialog, isArchive, { asOf });
        total += missed;
        if (missed > 0) await delay(catchUpTiming.betweenChats);
      } catch (err) {
        // Một cuộc trò chuyện hỏng thì lượt sau thử lại, không chặn các cuộc khác
        console.warn(`[CatchUp][${accountId}] Chưa lấy bù được:`, (err as Error).message);
      }
    }
  }
  return total;
}

export function catchUpTelegram(accountId: string): Promise<number> {
  const busy = running.get(accountId);
  if (busy) return busy;
  const job = run(accountId)
    .then((total) => {
      if (total > 0) {
        const nick = localVault.getById(accountId)?.nick || accountId;
        console.log(`[CatchUp][${nick}] Đã lấy bù ${total} tin bị lỡ`);
      }
      return total;
    })
    .catch((err) => {
      console.warn(`[CatchUp][${accountId}] Chưa đối chiếu được:`, (err as Error).message);
      return 0;
    })
    .finally(() => running.delete(accountId));
  running.set(accountId, job);
  return job;
}

let timer: NodeJS.Timeout | null = null;
let round: Promise<void> | null = null;

function catchUpAll(): Promise<void> {
  round ??= (async () => {
    for (const acc of localVault.getAll()) {
      if (!accountManager.getClient(acc.id)?.connected) continue;
      await catchUpTelegram(acc.id);
      await delay(catchUpTiming.betweenAccounts);
    }
    saveDialogMetaCacheToDisk();
  })().finally(() => {
    round = null;
  });
  return round;
}

export function startTelegramCatchUp(): void {
  if (timer) return;
  timer = setInterval(() => void catchUpAll(), catchUpTiming.every);
  onWake(() => setTimeout(() => void catchUpAll(), catchUpTiming.afterConnect));
}

export function stopTelegramCatchUp(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
