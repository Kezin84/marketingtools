import admin from 'firebase-admin';
import { Api, TelegramClient, utils } from 'teleproto';
import {
  MessageRead,
  NewMessage,
  Raw,
  type MessageReadEvent,
  type NewMessageEvent,
} from 'teleproto/events';
import {
  dispatchPushNotification,
  getDb,
  getNotificationSettings,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';
import { localVault } from '../db/localStore';
import { accountManager } from './accountManager';
import {
  handleAutoReplyForIncomingDm,
  notifyManualOutgoingDm,
} from './autoReplyEngine';
import { handleKeywordMonitorIncomingGroupMessage } from './keywordMonitorEngine';
import {
  detectMediaKind,
  entityHasPhoto,
  getCachedDialogMeta,
  setCachedDialogMeta,
} from './dialogSync';
import { buildSnippet, entitiesToTelegramHtml, SAVED_MESSAGES_TITLE } from './formatHelper';
import { mediaField, type MessageMediaInfo } from './messageMedia';
import { extractMessageReactions } from './messageSender';
import { attachPresenceListener, clearTyping } from './presence';
import { invalidateReadReceiptsCache } from './readReceipts';
import { formatExternalPushNotification } from '../utils/notificationFormat';

const attachedClients = new WeakSet<TelegramClient>();
/** Tracks conversations recently opened on Web UI so live replies appear even in unwatchlisted groups */
const recentlyOpenedChats = new Map<string, number>();
let lastQuotaWarnAt = 0;

export function markChatActiveInUi(accountId: string, chatId: string): void {
  recentlyOpenedChats.set(`${accountId}__${chatId}`, Date.now());
  takePendingGroupUnread(`${accountId}__${chatId}`);
}

/** Nhiều nick cùng ở một nhóm: mỗi tin nhóm chỉ báo 1 lần, nick nào nhận trước thì báo. */
const GROUP_ALERT_DEDUPE_MS = 10 * 60_000;
/** Tin cũ dồn về sau khi worker mất mạng thì không đổ chuông nữa */
const GROUP_ALERT_MAX_AGE_MS = 10 * 60_000;
const recentGroupAlerts = new Map<string, number>();

function claimGroupAlert(chatId: string, msg: Api.Message): boolean {
  const now = Date.now();
  if (recentGroupAlerts.size > 3000) {
    for (const [k, ts] of recentGroupAlerts) {
      if (now - ts > GROUP_ALERT_DEDUPE_MS) recentGroupAlerts.delete(k);
    }
  }
  // Supergroup dùng chung id tin nhắn cho mọi nick, còn nhóm thường thì mỗi nick một id riêng
  const key = msg.groupedId
    ? `${chatId}:album:${msg.groupedId}`
    : chatId.startsWith('-100')
      ? `${chatId}:${msg.id}`
      : `${chatId}:${msg.senderId}:${msg.date}:${(msg.message || '').slice(0, 80)}`;
  const seenAt = recentGroupAlerts.get(key);
  if (seenAt && now - seenAt < GROUP_ALERT_DEDUPE_MS) return false;
  recentGroupAlerts.set(key, now);
  return true;
}

function isOwnManagedSender(senderId: string | undefined): boolean {
  if (!senderId) return false;
  return localVault
    .getAll()
    .some((acc) => accountManager.getRuntime(acc.id).telegramUserId === senderId);
}

/**
 * Nhóm đông tin: gộp cập nhật hội thoại, tối đa 1 lượt ghi mỗi 15 giây cho mỗi nhóm để giữ hạn mức
 * Firestore. Push vẫn gửi ngay từng tin vì không đi qua Firestore.
 */
const GROUP_WRITE_GAP_MS = 15_000;
interface PendingGroupWrite {
  data: Record<string, unknown>;
  unread: number;
  timer: NodeJS.Timeout;
}
const pendingGroupWrites = new Map<string, PendingGroupWrite>();
const lastGroupWriteAt = new Map<string, number>();

/** Huỷ lượt ghi đang chờ và trả về số tin chưa đọc mà nó đang giữ. */
function takePendingGroupUnread(convId: string): number {
  const pending = pendingGroupWrites.get(convId);
  if (!pending) return 0;
  clearTimeout(pending.timer);
  pendingGroupWrites.delete(convId);
  return pending.unread;
}

async function writeGroupConversation(
  convId: string,
  data: Record<string, unknown>,
  unread: number
): Promise<void> {
  lastGroupWriteAt.set(convId, Date.now());
  await getDb()
    .collection('conversations')
    .doc(convId)
    .set(
      {
        ...data,
        unreadCount: admin.firestore.FieldValue.increment(unread),
        updatedAt: Date.now(),
      },
      { merge: true }
    );
}

async function queueGroupConversationWrite(
  accountId: string,
  chatId: string,
  data: Record<string, unknown>
): Promise<void> {
  const convId = `${accountId}__${chatId}`;
  const pending = pendingGroupWrites.get(convId);
  if (pending) {
    pending.data = data;
    pending.unread++;
    return;
  }
  const waitMs = (lastGroupWriteAt.get(convId) || 0) + GROUP_WRITE_GAP_MS - Date.now();
  if (waitMs <= 0) {
    await writeGroupConversation(convId, data, 1);
    return;
  }
  const timer = setTimeout(() => {
    const item = pendingGroupWrites.get(convId);
    pendingGroupWrites.delete(convId);
    if (!item || isFirestoreQuotaExceeded()) return;
    // Nhóm vừa bị archive/tắt tiếng trong lúc chờ: bỏ, kẻo ghi đè trạng thái cũ
    const meta = getCachedDialogMeta(accountId, chatId);
    if (meta?.archived || meta?.muted) return;
    writeGroupConversation(convId, item.data, item.unread).catch((err) => {
      if (isQuotaError(err)) markFirestoreQuotaExceeded();
      else console.warn(`[Inbox][${accountId}] Lỗi ghi hội thoại nhóm:`, (err as Error).message);
    });
  }, waitMs);
  pendingGroupWrites.set(convId, { data, unread: 1, timer });
}

/** Sửa tên hội thoại Saved Messages đã lưu trước đây dưới tên của chính nick. */
export async function fixSavedMessagesTitle(accountId: string): Promise<void> {
  const selfId = accountManager.getRuntime(accountId).telegramUserId;
  if (!selfId || isFirestoreQuotaExceeded()) return;
  const db = getDb();
  const convRef = db.collection('conversations').doc(`${accountId}__${selfId}`);
  const snap = await convRef.get();
  if (!snap.exists || snap.get('chatTitle') === SAVED_MESSAGES_TITLE) return;
  await convRef.update({ chatTitle: SAVED_MESSAGES_TITLE, unreadCount: 0, updatedAt: Date.now() });
  await db
    .collection('accounts')
    .doc(accountId)
    .collection('dialogs')
    .doc(selfId)
    .update({ title: SAVED_MESSAGES_TITLE, unreadCount: 0, updatedAt: Date.now() })
    .catch(() => undefined); // Có thể chưa từng đồng bộ dialog này
}

/** Archive/tắt tiếng ngay trong app Telegram thì áp dụng liền, không phải đợi lần đồng bộ sau. */
function applyDialogStateChange(
  accountId: string,
  chatId: string,
  patch: { archived?: boolean; muted?: boolean; muteUntil?: number | null }
): void {
  setCachedDialogMeta(accountId, chatId, patch, true);
  if (isFirestoreQuotaExceeded()) return;
  const data = {
    ...patch,
    ...(patch.archived !== undefined ? { folderId: patch.archived ? 1 : 0 } : {}),
    updatedAt: Date.now(),
  };
  const db = getDb();
  // update() chỉ sửa document đã có, không tạo hội thoại rỗng
  for (const ref of [
    db.collection('conversations').doc(`${accountId}__${chatId}`),
    db.collection('accounts').doc(accountId).collection('dialogs').doc(chatId),
  ]) {
    ref.update(data).catch((err) => {
      if (isQuotaError(err)) markFirestoreQuotaExceeded();
    });
  }
}

function isChatRecentlyOpened(accountId: string, chatId: string): boolean {
  const ts = recentlyOpenedChats.get(`${accountId}__${chatId}`);
  return Boolean(ts && Date.now() - ts < 15 * 60 * 1000);
}

export function attachInboxListener(accountId: string, client: TelegramClient): void {
  if (attachedClients.has(client)) return;
  attachedClients.add(client);
  attachPresenceListener(accountId, client);

  client.addEventHandler(
    async (event: NewMessageEvent) => {
      try {
        await handleIncomingMessage(accountId, client, event);
      } catch (err) {
        const msg = (err as Error).message || String(err);
        if (isQuotaError(err)) {
          markFirestoreQuotaExceeded();
          if (Date.now() - lastQuotaWarnAt > 60_000) {
            lastQuotaWarnAt = Date.now();
            console.warn('[Inbox] ⚠️ Firestore tạm hết hạn mức (RESOURCE_EXHAUSTED). Tạm bỏ qua ghi cho tới khi quota phục hồi.');
          }
          return;
        }
        console.warn(`[Inbox][${accountId}] Lỗi xử lý tin nhắn mới:`, msg);
      }
    },
    new NewMessage({})
  );

  // Realtime archive / mute changes made in the real Telegram app
  client.addEventHandler(
    async (update: Api.TypeUpdate) => {
      if (update instanceof Api.UpdateFolderPeers) {
        for (const fp of update.folderPeers) {
          const chatId = utils.getPeerId(fp.peer).toString();
          applyDialogStateChange(accountId, chatId, { archived: fp.folderId === 1 });
        }
      } else if (
        update instanceof Api.UpdateNotifySettings &&
        update.peer instanceof Api.NotifyPeer &&
        update.notifySettings instanceof Api.PeerNotifySettings
      ) {
        const { muteUntil, silent } = update.notifySettings;
        const until = typeof muteUntil === 'number' ? muteUntil : 0;
        const muted = Boolean(silent) || until > Math.floor(Date.now() / 1000);
        applyDialogStateChange(accountId, utils.getPeerId(update.peer.peer).toString(), {
          muted,
          muteUntil: muted ? until || 2147483647 : null,
        });
      }
    },
    new Raw({ types: [Api.UpdateFolderPeers, Api.UpdateNotifySettings] })
  );

  // Realtime outbox read receipts for non-archived (Main / Bên ngoài) chats
  client.addEventHandler(
    async (event: MessageReadEvent) => {
      try {
        if (!event.outbox || !event.chatId || !event.maxId) return;
        const chatId = event.chatId.toString();
        const maxId = Number(event.maxId);
        if (!Number.isFinite(maxId) || maxId <= 0) return;

        const meta = getCachedDialogMeta(accountId, chatId);
        // Only track read status for Main (Bên ngoài), skip Archive
        if (meta?.archived) return;

        const nextMaxId = Math.max(meta?.readOutboxMaxId || 0, maxId);
        setCachedDialogMeta(accountId, chatId, { readOutboxMaxId: nextMaxId });
        invalidateReadReceiptsCache(accountId, chatId);

        if (isFirestoreQuotaExceeded()) return;
        const convId = `${accountId}__${chatId}`;
        const lastMsgRead =
          meta?.lastMessageOut && meta?.lastMessageId
            ? nextMaxId >= meta.lastMessageId
            : undefined;

        await getDb()
          .collection('conversations')
          .doc(convId)
          .set(
            {
              readOutboxMaxId: nextMaxId,
              ...(lastMsgRead !== undefined ? { lastMessageRead: lastMsgRead } : {}),
              updatedAt: Date.now(),
            },
            { merge: true }
          );
      } catch (err) {
        if (isQuotaError(err)) {
          markFirestoreQuotaExceeded();
        }
      }
    },
    new MessageRead({ inbox: false })
  );

  // Realtime Telegram reactions listener for non-archived (Main) chats
  client.addEventHandler(
    async (update: Api.TypeUpdate) => {
      try {
        if (!(update instanceof Api.UpdateMessageReactions) || !update.peer || !update.msgId) {
          return;
        }
        const chatId = utils.getPeerId(update.peer).toString();
        const meta = getCachedDialogMeta(accountId, chatId);
        if (meta?.archived || isFirestoreQuotaExceeded()) return;

        const reactions = extractMessageReactions(update.reactions);
        const convId = `${accountId}__${chatId}`;
        await getDb()
          .collection('conversations')
          .doc(convId)
          .collection('messages')
          .doc(String(update.msgId))
          .set({ reactions }, { merge: true });
      } catch (err) {
        if (isQuotaError(err)) markFirestoreQuotaExceeded();
      }
    },
    new Raw({ types: [Api.UpdateMessageReactions] })
  );

  // Realtime Telegram Channel post views listener for non-archived (Main) chats
  client.addEventHandler(
    async (update: Api.TypeUpdate) => {
      try {
        if (
          !(update instanceof Api.UpdateChannelMessageViews) ||
          !update.channelId ||
          !update.id ||
          typeof update.views !== 'number'
        ) {
          return;
        }
        const chatId = `-100${update.channelId.toString()}`;
        const meta = getCachedDialogMeta(accountId, chatId);
        if (meta?.archived || isFirestoreQuotaExceeded()) return;
        // Only persist live view ticks if this chat was opened recently or is watched (keeps Firestore writes lean)
        if (!meta?.watchInbox && !isChatRecentlyOpened(accountId, chatId)) return;

        const convId = `${accountId}__${chatId}`;
        await getDb()
          .collection('conversations')
          .doc(convId)
          .collection('messages')
          .doc(String(update.id))
          .set({ views: update.views }, { merge: true });
      } catch (err) {
        if (isQuotaError(err)) markFirestoreQuotaExceeded();
      }
    },
    new Raw({ types: [Api.UpdateChannelMessageViews] })
  );
}

function extractMessageViews(msg: Api.Message): number | null {
  return typeof msg.views === 'number' && msg.views > 0 ? msg.views : null;
}

function extractMessageForwards(msg: Api.Message): number | null {
  return typeof msg.forwards === 'number' && msg.forwards > 0 ? msg.forwards : null;
}

/** Tin chuyển tiếp thì trả về tên người gửi gốc, rỗng = Telegram không cho biết. Tin thường = null */
export function forwardedFrom(msg: Api.Message): string | null {
  const { fwdFrom, forward } = msg;
  if (!fwdFrom) return null;
  return extractSenderName(forward?.chat || forward?.sender, '') || fwdFrom.fromName || '';
}
const forwardField = (msg: Api.Message): { forwardFrom?: string } => {
  const forwardFrom = forwardedFrom(msg);
  return forwardFrom === null ? {} : { forwardFrom };
};

async function handleIncomingMessage(
  accountId: string,
  _client: TelegramClient,
  event: NewMessageEvent
): Promise<void> {
  const msg = event.message;
  if (!msg || !msg.chatId) return;

  const chatId = msg.chatId.toString();
  const isPrivate = Boolean(event.isPrivate);
  // Telegram không đánh dấu tin trong Saved Messages là tin gửi đi, nên phải tự nhận ra
  // để không báo chuông / cộng chưa đọc cho ghi chú của chính mình
  const isSaved = accountManager.isSavedMessages(accountId, chatId);
  const isOutgoing = Boolean(msg.out) || isSaved;
  const runtime = accountManager.getRuntime(accountId);
  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const accountColor = vaultAcc?.color || '#0ea5e9';
  const db = getDb();
  const convId = `${accountId}__${chatId}`;

  // Use local RAM/disk cache ONLY — NEVER read Firestore on every incoming group message!
  const meta = getCachedDialogMeta(accountId, chatId);
  const isArchived = Boolean(meta?.archived);
  const nowSec = Math.floor(Date.now() / 1000);
  const isMuted = Boolean(
    meta?.muted && (!meta.muteUntil || meta.muteUntil > nowSec)
  );

  // Hook Auto-Reply Engine for Private DMs & Keyword Monitor Engine for Groups/Channels
  // BEFORE archive/muted/quota skips so muted marketing groups are scanned in 0.001ms RAM!
  if (isPrivate) {
    if (isOutgoing) {
      notifyManualOutgoingDm(accountId, chatId, msg.id);
    } else {
      clearTyping(accountId, chatId);
      void handleAutoReplyForIncomingDm({
        accountId,
        client: _client,
        msg,
        chatId,
        isArchived,
      }).catch((err) => {
        console.warn(`[AutoReply][${accountId}] Lỗi xử lý DM đến:`, (err as Error).message);
      });
    }
  } else if (!isOutgoing) {
    void handleKeywordMonitorIncomingGroupMessage({
      accountId,
      msg,
      chatId,
      isArchived,
    }).catch((err) => {
      console.warn(`[KeywordMonitor][${accountId}] Lỗi quét từ khoá:`, (err as Error).message);
    });
  }

  // Immediately skip all incoming junk in Archive (0 RPC calls, 0 Firestore reads/writes)
  if (isArchived && !isOutgoing && !meta?.watchInbox && !isChatRecentlyOpened(accountId, chatId)) {
    return;
  }

  // Also skip noisy incoming group messages from muted groups (unless explicitly watchlisted or currently open)
  if (!isPrivate && isMuted && !isOutgoing && !meta?.watchInbox && !isChatRecentlyOpened(accountId, chatId)) {
    return;
  }

  let triggerReason:
    | 'dm'
    | 'reply'
    | 'mention'
    | 'keyword'
    | 'watchlist'
    | 'active_chat'
    | 'group'
    | 'outgoing'
    | null = null;
  let replyPreview: string | null = null;
  let replyToMsgId: number | null = null;

  if (msg.replyTo instanceof Api.MessageReplyHeader) {
    replyToMsgId = msg.replyTo.replyToMsgId ?? null;
  }

  const text = msg.message || '';
  const settings = getNotificationSettings();

  if (isPrivate) {
    triggerReason = 'dm';
  } else {
    if (replyToMsgId) {
      try {
        const replied = await msg.getReplyMessage();
        if (replied) {
          replyPreview = buildSnippet(replied.message || '', detectMediaKind(replied.media));
          if (
            replied.out ||
            (runtime.telegramUserId && replied.senderId?.toString() === runtime.telegramUserId)
          ) {
            triggerReason = 'reply';
          }
        }
      } catch {
        // Ignore reply lookup failures
      }
    }

    if (!triggerReason && msg.mentioned) {
      triggerReason = 'mention';
    }

    if (!triggerReason && !isOutgoing && settings.keywords.length > 0 && text) {
      const lower = text.toLowerCase();
      if (settings.keywords.some((kw) => kw && lower.includes(kw))) {
        triggerReason = 'keyword';
      }
    }

    if (!triggerReason && meta?.watchInbox) {
      triggerReason = 'watchlist';
    }

    if (!triggerReason && isOutgoing) {
      triggerReason = 'outgoing';
    }

    if (!triggerReason && isChatRecentlyOpened(accountId, chatId)) {
      triggerReason = 'active_chat';
    }
  }

  // Nhóm ngoài Archive, không tắt tiếng: báo mọi tin như tin nhắn riêng.
  // Bỏ qua bài đăng của kênh, tin do chính các nick của mình gửi, và tin nick khác đã báo rồi.
  let notifyAsGroup = false;
  if (!isPrivate && !isOutgoing && !isArchived && !isMuted) {
    if (!triggerReason || triggerReason === 'active_chat') {
      notifyAsGroup =
        settings.notifyMainGroups &&
        !msg.post &&
        Date.now() - msg.date * 1000 < GROUP_ALERT_MAX_AGE_MS &&
        !settings.displayFormat?.byAccount?.[accountId]?.muted &&
        !isOwnManagedSender(msg.senderId?.toString()) &&
        claimGroupAlert(chatId, msg);
      if (notifyAsGroup && !triggerReason) triggerReason = 'group';
    } else {
      // Reply/tag/từ khoá/theo dõi có thông báo riêng, các nick khác khỏi báo lại tin này
      claimGroupAlert(chatId, msg);
    }
  }

  // Skip untargeted noisy chatter in unwatched groups to protect Firestore free quota
  if (!triggerReason) return;

  // Outgoing messages never notify, so skip them early while quota cooldown is active
  if (isOutgoing && isFirestoreQuotaExceeded()) return;

  const chat = await msg.getChat().catch(() => undefined);
  const sender = await msg.getSender().catch(() => undefined);
  const chatTitle = isSaved ? SAVED_MESSAGES_TITLE : extractChatTitle(chat, chatId);
  const senderName = extractSenderName(sender, isOutgoing ? accountNick : chatTitle);
  const senderUsername =
    sender && 'username' in sender && typeof sender.username === 'string'
      ? sender.username
      : null;
  const chatHasPhoto = entityHasPhoto(chat) || Boolean(meta?.hasPhoto);
  const senderHasPhoto = entityHasPhoto(sender);
  const mediaKind = detectMediaKind(msg.media);
  const groupedId = msg.groupedId ? String(msg.groupedId) : null;
  const html = entitiesToTelegramHtml(text, msg.entities);
  const snippet = buildSnippet(text, mediaKind);
  const timestampMs = msg.date ? msg.date * 1000 : Date.now();
  const chatType = isPrivate
    ? 'private'
    : chat instanceof Api.Channel
      ? chat.megagroup
        ? 'supergroup'
        : 'channel'
      : 'group';

  const category = isPrivate
    ? 'dm'
    : triggerReason === 'reply' || triggerReason === 'mention' || triggerReason === 'keyword'
      ? 'mention_reply'
      : 'group';

  // Push FIRST: must never wait for (or be blocked by) Firestore writes/quota
  if (!isOutgoing) {
    // Hard mute checks: per-chat mute OR master Archive mute suppresses all push/bot alerts
    let shouldNotify = false;
    if (!isMuted && !(isArchived && settings.muteArchive)) {
      if (triggerReason === 'dm') {
        shouldNotify = isArchived ? settings.notifyArchivedDm : settings.notifyDm;
      } else if (triggerReason === 'reply') {
        shouldNotify = settings.notifyGroupReply;
      } else if (triggerReason === 'mention') {
        shouldNotify = settings.notifyGroupMention;
      } else if (triggerReason === 'keyword') {
        shouldNotify = true;
      } else if (triggerReason === 'watchlist') {
        shouldNotify = isArchived
          ? settings.notifyArchivedGroups
          : settings.notifyWatchlistGroups;
      } else {
        shouldNotify = notifyAsGroup;
      }
    }

    if (shouldNotify) {
      const archiveTag = isArchived ? ' [Archive]' : '';
      const prefix = isPrivate
        ? `[${accountNick}]${archiveTag} ${senderName}`
        : `[${accountNick}]${archiveTag} ${senderName} @ ${chatTitle}`;
      const extPush = formatExternalPushNotification(settings.displayFormat, {
        accountId,
        isPrivate,
        isArchived,
        accountNick,
        senderName,
        chatTitle,
        messageText: snippet,
      });
      void dispatchPushNotification({
        title: prefix,
        body: snippet,
        fcmTitle: extPush.title,
        fcmBody: extPush.body,
        fcmEnabled: extPush.enabled && !extPush.muted,
        fcmTag: extPush.groupByChat ? convId : `${convId}_${Date.now()}`,
        conversationId: convId,
        accountId,
        accountNick,
      }).catch((err) => console.warn('[Push] Lỗi gửi thông báo:', (err as Error).message));
    }
  }

  // Avoid piling up 600s Firestore retries while quota cooldown is active
  if (isFirestoreQuotaExceeded()) return;

  const convRef = db.collection('conversations').doc(convId);
  const msgRef = convRef.collection('messages').doc(String(msg.id));

  setCachedDialogMeta(accountId, chatId, {
    lastMessageId: msg.id,
    lastMessageOut: isOutgoing,
  });
  invalidateReadReceiptsCache(accountId, chatId);

  const convData = {
    id: convId,
    accountId,
    accountNick,
    accountColor,
    chatId,
    chatTitle,
    chatUsername:
      chat && 'username' in chat && typeof chat.username === 'string' ? chat.username : null,
    chatType,
    category,
    ...(meta
      ? {
          archived: isArchived,
          pinned: Boolean(meta.pinned),
          ...(meta.pinnedOrder !== undefined ? { pinnedOrder: meta.pinnedOrder } : {}),
          muted: isMuted,
          muteUntil: isMuted ? meta.muteUntil ?? 2147483647 : null,
          folderId: isArchived ? 1 : 0,
        }
      : {}),
    hasPhoto: chatHasPhoto,
    lastMessageText: snippet,
    lastMessageSender: senderName,
    lastMessageOut: isOutgoing,
    lastMessageAt: timestampMs,
    lastMessageId: msg.id,
    ...(isOutgoing ? { lastMessageRead: isSaved } : {}),
    lastTriggerReason: triggerReason,
  };

  // Tin nhóm thường: chỉ cập nhật hội thoại, nội dung được tải từ Telegram khi mở nhóm
  if (triggerReason === 'group') {
    await queueGroupConversationWrite(accountId, chatId, convData);
    return;
  }
  const carriedUnread = takePendingGroupUnread(convId);

  await Promise.all([
    msgRef.set(
      {
        id: String(msg.id),
        telegramMsgId: msg.id,
        accountId,
        chatId,
        senderId: msg.senderId?.toString() || null,
        senderName,
        senderUsername,
        senderHasPhoto,
        isOutgoing,
        text,
        html,
        mediaKind,
        hasMedia: Boolean(mediaKind),
        groupedId,
        replyToMsgId,
        replyPreview,
        reactions: extractMessageReactions(msg.reactions),
        ...(extractMessageViews(msg) !== null ? { views: extractMessageViews(msg) } : {}),
        ...(extractMessageForwards(msg) !== null ? { forwards: extractMessageForwards(msg) } : {}),
        ...forwardField(msg),
        ...mediaField(msg.media),
        triggerReason,
        createdAt: timestampMs,
      },
      { merge: true }
    ),
    convRef.set(
      {
        ...convData,
        unreadCount: isOutgoing ? 0 : admin.firestore.FieldValue.increment(1 + carriedUnread),
        updatedAt: Date.now(),
      },
      { merge: true }
    ),
  ]);
}

export async function fetchChatHistoryToFirestore(
  accountId: string,
  chatId: string,
  limit = 25,
  aroundMsgId?: number | null
): Promise<{
  count: number;
  hasMore: boolean;
  conversationId: string;
  conversation: Record<string, unknown>;
  messages: Array<Record<string, unknown>>;
}> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const entity = await client.getEntity(peer).catch(() => undefined);
  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const accountColor = vaultAcc?.color || '#0ea5e9';
  const convId = `${accountId}__${chatId}`;
  const db = getDb();

  markChatActiveInUi(accountId, chatId);

  const latestMessages = await client.getMessages(peer, { limit });
  const messageMap = new Map<number, Api.Message>();
  for (const m of latestMessages) {
    if (m instanceof Api.Message) messageMap.set(m.id, m);
  }

  // If jumping to a specific older message (e.g. from Keyword Monitor), fetch ~35 surrounding messages too!
  if (aroundMsgId && aroundMsgId > 0 && !messageMap.has(aroundMsgId)) {
    try {
      const around = await client.getMessages(peer, {
        offsetId: aroundMsgId + 15,
        limit: 35,
      });
      for (const m of around) {
        if (m instanceof Api.Message) messageMap.set(m.id, m);
      }
      if (!messageMap.has(aroundMsgId)) {
        const direct = await client.getMessages(peer, { ids: [aroundMsgId] });
        for (const m of direct) {
          if (m instanceof Api.Message) messageMap.set(m.id, m);
        }
      }
    } catch {
      // Fall back gracefully to latest messages
    }
  }
  const messages = Array.from(messageMap.values());
  const isSaved = accountManager.isSavedMessages(accountId, chatId);
  const chatTitle = isSaved ? SAVED_MESSAGES_TITLE : extractChatTitle(entity, chatId);
  const chatHasPhoto = entityHasPhoto(entity);
  const chatType =
    entity instanceof Api.User
      ? 'private'
      : entity instanceof Api.Channel
        ? entity.megagroup
          ? 'supergroup'
          : 'channel'
        : 'group';

  const meta = getCachedDialogMeta(accountId, chatId);
  const convRef = db.collection('conversations').doc(convId);
  const batch = db.batch();
  const collectedMessages: Array<Record<string, unknown>> = [];
  let newest: { snippet: string; senderName: string; out: boolean; createdAt: number; msgId: number } | null =
    null;

  for (const m of messages) {
    if (!(m instanceof Api.Message)) continue;
    const sender = await m.getSender().catch(() => undefined);
    const senderName = extractSenderName(sender, m.out || isSaved ? accountNick : chatTitle);
    const senderUsername =
      sender && 'username' in sender && typeof sender.username === 'string'
        ? sender.username
        : null;
    const senderHasPhoto = entityHasPhoto(sender);
    const mediaKind = detectMediaKind(m.media);
    const groupedId = m.groupedId ? String(m.groupedId) : null;
    const text = m.message || '';
    const html = entitiesToTelegramHtml(text, m.entities);
    const createdAt = m.date ? m.date * 1000 : Date.now();
    const replyToMsgId =
      m.replyTo instanceof Api.MessageReplyHeader ? m.replyTo.replyToMsgId ?? null : null;

    if (!newest || createdAt > newest.createdAt) {
      newest = {
        snippet: buildSnippet(text, mediaKind),
        senderName,
        out: Boolean(m.out) || isSaved,
        createdAt,
        msgId: m.id,
      };
    }

    const views = extractMessageViews(m);
    const forwards = extractMessageForwards(m);
    const msgDoc = {
      id: String(m.id),
      telegramMsgId: m.id,
      accountId,
      chatId,
      senderId: m.senderId?.toString() || null,
      senderName,
      senderUsername,
      senderHasPhoto,
      isOutgoing: Boolean(m.out) || isSaved,
      text,
      html,
      mediaKind,
      hasMedia: Boolean(mediaKind),
      groupedId,
      replyToMsgId,
      replyPreview: null,
      reactions: extractMessageReactions(m.reactions),
      ...(views !== null ? { views } : {}),
      ...(forwards !== null ? { forwards } : {}),
      ...forwardField(m),
      ...mediaField(m.media),
      createdAt,
    };
    collectedMessages.push(msgDoc);
    batch.set(convRef.collection('messages').doc(String(m.id)), msgDoc, { merge: true });
  }

  const convDocPayload = {
    id: convId,
    accountId,
    accountNick,
    accountColor,
    chatId,
    chatTitle,
    chatUsername:
      entity && 'username' in entity && typeof entity.username === 'string'
        ? entity.username
        : null,
    chatType,
    category: chatType === 'private' ? 'dm' : 'group',
    hasPhoto: chatHasPhoto || Boolean(meta?.hasPhoto),
    ...(meta
      ? {
          archived: meta.archived,
          pinned: meta.pinned,
          ...(meta.pinnedOrder !== undefined ? { pinnedOrder: meta.pinnedOrder } : {}),
          folderId: meta.archived ? 1 : 0,
        }
      : {}),
    lastMessageText: newest?.snippet || '',
    lastMessageSender: newest?.senderName || '',
    lastMessageOut: newest?.out ?? false,
    lastMessageAt: newest?.createdAt || Date.now(),
    ...(newest?.msgId ? { lastMessageId: newest.msgId } : {}),
    unreadCount: 0,
    updatedAt: Date.now(),
  };

  batch.set(convRef, convDocPayload, { merge: true });

  if (!isFirestoreQuotaExceeded()) {
    try {
      await Promise.race([
        batch.commit(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('fetchHistory Firestore commit timeout')), 6_000)
        ),
      ]);
    } catch (err) {
      if (isQuotaError(err)) markFirestoreQuotaExceeded();
    }
  }

  collectedMessages.sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  return {
    count: collectedMessages.length,
    hasMore: latestMessages.length >= limit,
    conversationId: convId,
    conversation: convDocPayload,
    messages: collectedMessages,
  };
}

/**
 * Lazy-load older messages strictly before `beforeMsgId` directly from Telegram.
 * Performs 0 Firestore writes so scrolling through long chat history never burns quota
 * or overwrites live conversation unread/snippet metadata.
 */
export async function fetchOlderChatMessages(
  accountId: string,
  chatId: string,
  beforeMsgId: number,
  limit = 25
): Promise<{
  count: number;
  hasMore: boolean;
  conversationId: string;
  messages: Array<Record<string, unknown>>;
}> {
  const safeLimit = Math.max(5, Math.min(50, Math.round(limit || 25)));
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const entity = await client.getEntity(peer).catch(() => undefined);
  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const convId = `${accountId}__${chatId}`;
  const isSaved = accountManager.isSavedMessages(accountId, chatId);
  const chatTitle = isSaved ? SAVED_MESSAGES_TITLE : extractChatTitle(entity, chatId);

  markChatActiveInUi(accountId, chatId);

  const rawMessages = await client.getMessages(peer, {
    offsetId: beforeMsgId,
    limit: safeLimit,
  });

  const collectedMessages: Array<Record<string, unknown>> = [];
  for (const m of rawMessages) {
    if (!(m instanceof Api.Message)) continue;
    if (m.id >= beforeMsgId) continue;

    const sender = await m.getSender().catch(() => undefined);
    const senderName = extractSenderName(sender, m.out || isSaved ? accountNick : chatTitle);
    const senderUsername =
      sender && 'username' in sender && typeof sender.username === 'string'
        ? sender.username
        : null;
    const senderHasPhoto = entityHasPhoto(sender);
    const mediaKind = detectMediaKind(m.media);
    const groupedId = m.groupedId ? String(m.groupedId) : null;
    const text = m.message || '';
    const html = entitiesToTelegramHtml(text, m.entities);
    const createdAt = m.date ? m.date * 1000 : Date.now();
    const replyToMsgId =
      m.replyTo instanceof Api.MessageReplyHeader ? m.replyTo.replyToMsgId ?? null : null;

    const views = extractMessageViews(m);
    const forwards = extractMessageForwards(m);
    collectedMessages.push({
      id: String(m.id),
      telegramMsgId: m.id,
      accountId,
      chatId,
      senderId: m.senderId?.toString() || null,
      senderName,
      senderUsername,
      senderHasPhoto,
      isOutgoing: Boolean(m.out) || isSaved,
      text,
      html,
      mediaKind,
      hasMedia: Boolean(mediaKind),
      groupedId,
      replyToMsgId,
      replyPreview: null,
      reactions: extractMessageReactions(m.reactions),
      ...(views !== null ? { views } : {}),
      ...(forwards !== null ? { forwards } : {}),
      ...forwardField(m),
      ...mediaField(m.media),
      createdAt,
    });
  }

  collectedMessages.sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  return {
    count: collectedMessages.length,
    hasMore: rawMessages.length >= safeLimit && collectedMessages.length > 0,
    conversationId: convId,
    messages: collectedMessages,
  };
}

export async function recordOutgoingMessagesToFirestore(params: {
  accountId: string;
  chatId: string;
  messageIds: number[];
  text: string;
  html: string;
  mediaKinds?: Array<string | null>;
  medias?: Array<MessageMediaInfo | undefined>;
  /** Mỗi tin một nội dung riêng, dùng khi chuyển tiếp nhiều tin một lúc */
  parts?: Array<{ text: string; html: string; groupedId: string | null; forwardFrom: string | null }>;
  groupedId?: string | null;
  replyToMsgId?: number | null;
  replyPreview?: string | null;
  createdAtMs?: number;
  chatMeta?: {
    chatTitle?: string;
    chatUsername?: string | null;
    chatType?: 'private' | 'group' | 'supergroup' | 'channel';
    category?: 'dm' | 'mention_reply' | 'group';
    hasPhoto?: boolean;
    archived?: boolean;
  };
}): Promise<void> {
  const { accountId, chatId, messageIds, text, html } = params;
  if (!messageIds || messageIds.length === 0) return;

  const db = getDb();
  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const accountColor = vaultAcc?.color || '#0ea5e9';
  const runtime = accountManager.getRuntime(accountId);
  const convId = `${accountId}__${chatId}`;
  const createdAt = params.createdAtMs || Date.now();
  const mediaKinds = params.mediaKinds || [];

  const convRef = db.collection('conversations').doc(convId);
  const batch = db.batch();

  messageIds.forEach((msgId, idx) => {
    const isPrimary = idx === 0;
    const part = params.parts?.[idx];
    const itemText = part ? part.text : isPrimary ? text : '';
    const itemHtml = part ? part.html : isPrimary ? html : '';
    const itemMediaKind = mediaKinds[idx] ?? null;

    batch.set(
      convRef.collection('messages').doc(String(msgId)),
      {
        id: String(msgId),
        telegramMsgId: msgId,
        accountId,
        chatId,
        senderId: runtime.telegramUserId || null,
        senderName: accountNick,
        senderHasPhoto: Boolean(runtime.hasPhoto),
        isOutgoing: true,
        text: itemText,
        html: itemHtml,
        mediaKind: itemMediaKind,
        hasMedia: Boolean(itemMediaKind),
        ...(params.medias?.[idx] ? { media: params.medias[idx] } : {}),
        groupedId: part ? part.groupedId : params.groupedId ?? null,
        ...(typeof part?.forwardFrom === 'string' ? { forwardFrom: part.forwardFrom } : {}),
        replyToMsgId: isPrimary ? params.replyToMsgId ?? null : null,
        replyPreview: isPrimary ? params.replyPreview ?? null : null,
        ...(params.chatMeta?.chatType === 'channel' ? { views: 1 } : {}),
        triggerReason: 'outgoing',
        createdAt: createdAt + idx,
      },
      { merge: true }
    );
  });

  const lastPart = params.parts?.at(-1);
  const snippet = lastPart
    ? buildSnippet(lastPart.text, mediaKinds.at(-1) ?? null)
    : buildSnippet(text, mediaKinds[0] ?? null);
  const newestMsgId = messageIds[messageIds.length - 1] ?? null;

  if (newestMsgId) {
    setCachedDialogMeta(accountId, chatId, {
      lastMessageId: newestMsgId,
      lastMessageOut: true,
    });
    invalidateReadReceiptsCache(accountId, chatId);
  }

  if (isFirestoreQuotaExceeded()) return;

  const chatMeta = params.chatMeta;
  batch.set(
    convRef,
    {
      id: convId,
      accountId,
      accountNick,
      accountColor,
      chatId,
      ...(chatMeta?.chatTitle ? { chatTitle: chatMeta.chatTitle } : {}),
      ...(chatMeta?.chatUsername !== undefined ? { chatUsername: chatMeta.chatUsername } : {}),
      ...(chatMeta?.chatType ? { chatType: chatMeta.chatType } : {}),
      ...(chatMeta?.category ? { category: chatMeta.category } : {}),
      ...(chatMeta?.hasPhoto !== undefined ? { hasPhoto: chatMeta.hasPhoto } : {}),
      ...(chatMeta?.archived !== undefined ? { archived: chatMeta.archived } : {}),
      lastMessageText: snippet,
      lastMessageSender: accountNick,
      lastMessageOut: true,
      lastMessageAt: createdAt,
      ...(newestMsgId ? { lastMessageId: newestMsgId } : {}),
      lastMessageRead: accountManager.isSavedMessages(accountId, chatId),
      unreadCount: 0,
      updatedAt: Date.now(),
    },
    { merge: true }
  );

  try {
    await Promise.race([
      batch.commit(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('recordOutgoing Firestore commit timeout')), 6_000)
      ),
    ]);
  } catch (err) {
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
  }
}

export async function markAllConversationsRead(params: {
  accountId?: string; // "all" or specific accountId
  folder?: 'all' | 'main' | 'archived';
  syncTelegram?: boolean;
}): Promise<{ cleared: number }> {
  const db = getDb();
  const accountId = params.accountId && params.accountId !== 'all' ? params.accountId : null;
  const folder = params.folder || 'all';

  let snap;
  if (accountId) {
    snap = await db
      .collection('conversations')
      .where('accountId', '==', accountId)
      .get();
  } else {
    snap = await db
      .collection('conversations')
      .where('unreadCount', '>', 0)
      .get();
  }

  const targets: Array<{ accountId: string; chatId: string; convId: string }> = [];
  for (const doc of snap.docs) {
    const d = doc.data();
    const unread = Number(d.unreadCount || 0);
    const mentions = Number(d.unreadMentionsCount || 0);
    if (unread <= 0 && mentions <= 0) continue;

    const isArchived = Boolean(d.archived);
    if (folder === 'main' && isArchived) continue;
    if (folder === 'archived' && !isArchived) continue;

    if (d.accountId && d.chatId) {
      targets.push({
        accountId: String(d.accountId),
        chatId: String(d.chatId),
        convId: doc.id,
      });
    }
  }

  if (targets.length === 0) {
    return { cleared: 0 };
  }

  // 1. Immediately clear unread badges in Firestore in batches (<500 ops each)
  const now = Date.now();
  const batchLimit = 200; // 2 writes per target => 400 ops
  for (let i = 0; i < targets.length; i += batchLimit) {
    const chunk = targets.slice(i, i + batchLimit);
    const batch = db.batch();
    for (const t of chunk) {
      batch.set(
        db.collection('conversations').doc(t.convId),
        { unreadCount: 0, unreadMentionsCount: 0, updatedAt: now },
        { merge: true }
      );
      batch.set(
        db.collection('accounts').doc(t.accountId).collection('dialogs').doc(t.chatId),
        { unreadCount: 0, unreadMentionsCount: 0, updatedAt: now },
        { merge: true }
      );
    }
    await batch.commit();
  }
  for (const t of targets) takePendingGroupUnread(t.convId);

  // 2. Sync markAsRead to Telegram gently in background (paced to avoid FloodWait)
  if (params.syncTelegram !== false) {
    void (async () => {
      for (const t of targets) {
        const client = accountManager.getClient(t.accountId);
        if (!client || !client.connected) continue;
        try {
          const peer = await accountManager.resolveInputPeer(client, t.chatId);
          await client.markAsRead(peer);
        } catch {
          // Ignore individual read errors or transient flood waits
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    })();
  }

  return { cleared: targets.length };
}

export async function markConversationRead(accountId: string, chatId: string): Promise<void> {
  takePendingGroupUnread(`${accountId}__${chatId}`);
  const client = accountManager.getClient(accountId);
  if (client && client.connected) {
    try {
      const peer = await accountManager.resolveInputPeer(client, chatId);
      await client.markAsRead(peer);
    } catch {
      // Ignore read-receipt failures
    }
  }

  if (isFirestoreQuotaExceeded()) return;
  const db = getDb();
  const convId = `${accountId}__${chatId}`;
  try {
    await Promise.race([
      Promise.all([
        db
          .collection('conversations')
          .doc(convId)
          .set({ unreadCount: 0, unreadMentionsCount: 0, updatedAt: Date.now() }, { merge: true }),
        db
          .collection('accounts')
          .doc(accountId)
          .collection('dialogs')
          .doc(chatId)
          .set({ unreadCount: 0, unreadMentionsCount: 0, updatedAt: Date.now() }, { merge: true }),
      ]),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('markConversationRead Firestore timeout')), 5_000)
      ),
    ]);
  } catch (err) {
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
  }
}

function extractChatTitle(chat: unknown, fallback: string): string {
  if (chat instanceof Api.User) {
    return [chat.firstName, chat.lastName].filter(Boolean).join(' ') || chat.username || fallback;
  }
  if (chat instanceof Api.Channel || chat instanceof Api.Chat) {
    return chat.title || fallback;
  }
  return fallback;
}

function extractSenderName(sender: unknown, fallback: string): string {
  if (sender instanceof Api.User) {
    return (
      [sender.firstName, sender.lastName].filter(Boolean).join(' ') ||
      sender.username ||
      fallback
    );
  }
  if (sender instanceof Api.Channel || sender instanceof Api.Chat) {
    return sender.title || fallback;
  }
  return fallback;
}
