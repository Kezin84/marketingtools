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
import { buildSnippet, entitiesToTelegramHtml } from './formatHelper';
import { extractMessageReactions } from './messageSender';
import { invalidateReadReceiptsCache } from './readReceipts';
import { formatExternalPushNotification } from '../utils/notificationFormat';

const attachedClients = new WeakSet<TelegramClient>();
/** Tracks conversations recently opened on Web UI so live replies appear even in unwatchlisted groups */
const recentlyOpenedChats = new Map<string, number>();
let lastQuotaWarnAt = 0;

export function markChatActiveInUi(accountId: string, chatId: string): void {
  recentlyOpenedChats.set(`${accountId}__${chatId}`, Date.now());
}

function isChatRecentlyOpened(accountId: string, chatId: string): boolean {
  const ts = recentlyOpenedChats.get(`${accountId}__${chatId}`);
  return Boolean(ts && Date.now() - ts < 15 * 60 * 1000);
}

export function attachInboxListener(accountId: string, client: TelegramClient): void {
  if (attachedClients.has(client)) return;
  attachedClients.add(client);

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

async function handleIncomingMessage(
  accountId: string,
  _client: TelegramClient,
  event: NewMessageEvent
): Promise<void> {
  const msg = event.message;
  if (!msg || !msg.chatId) return;

  const chatId = msg.chatId.toString();
  const isPrivate = Boolean(event.isPrivate);
  const isOutgoing = Boolean(msg.out);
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
      notifyManualOutgoingDm(accountId, chatId);
    } else {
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

  // Skip untargeted noisy chatter in unwatched groups to protect Firestore free quota
  if (!triggerReason) return;

  // Outgoing messages never notify, so skip them early while quota cooldown is active
  if (isOutgoing && isFirestoreQuotaExceeded()) return;

  const chat = await msg.getChat().catch(() => undefined);
  const sender = await msg.getSender().catch(() => undefined);
  const chatTitle = extractChatTitle(chat, chatId);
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
        triggerReason,
        createdAt: timestampMs,
      },
      { merge: true }
    ),
    convRef.set(
      {
        id: convId,
        accountId,
        accountNick,
        accountColor,
        chatId,
        chatTitle,
        chatUsername:
          chat && 'username' in chat && typeof chat.username === 'string'
            ? chat.username
            : null,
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
        ...(isOutgoing ? { lastMessageRead: false } : {}),
        lastTriggerReason: triggerReason,
        unreadCount: isOutgoing ? 0 : admin.firestore.FieldValue.increment(1),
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
  const chatTitle = extractChatTitle(entity, chatId);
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
    const senderName = extractSenderName(sender, m.out ? accountNick : chatTitle);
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
        out: Boolean(m.out),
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
      isOutgoing: Boolean(m.out),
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
  const chatTitle = extractChatTitle(entity, chatId);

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
    const senderName = extractSenderName(sender, m.out ? accountNick : chatTitle);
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
      isOutgoing: Boolean(m.out),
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
    const itemText = isPrimary ? text : '';
    const itemHtml = isPrimary ? html : '';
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
        groupedId: params.groupedId ?? null,
        replyToMsgId: isPrimary ? params.replyToMsgId ?? null : null,
        replyPreview: isPrimary ? params.replyPreview ?? null : null,
        ...(params.chatMeta?.chatType === 'channel' ? { views: 1 } : {}),
        triggerReason: 'outgoing',
        createdAt: createdAt + idx,
      },
      { merge: true }
    );
  });

  const primaryMediaKind = mediaKinds[0] ?? null;
  const snippet = buildSnippet(text, primaryMediaKind);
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
      lastMessageRead: false,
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
