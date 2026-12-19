import admin from 'firebase-admin';
import { Api, TelegramClient } from 'teleproto';
import { NewMessage, type NewMessageEvent } from 'teleproto/events';
import {
  dispatchPushNotification,
  getDb,
  getNotificationSettings,
} from '../db/firebase';
import { localVault } from '../db/localStore';
import { accountManager } from './accountManager';
import { detectMediaKind } from './dialogSync';
import { buildSnippet, entitiesToTelegramHtml } from './formatHelper';

const attachedClients = new WeakSet<TelegramClient>();

export function attachInboxListener(accountId: string, client: TelegramClient): void {
  if (attachedClients.has(client)) return;
  attachedClients.add(client);

  client.addEventHandler(
    async (event: NewMessageEvent) => {
      try {
        await handleIncomingMessage(accountId, client, event);
      } catch (err) {
        console.warn(`[Inbox][${accountId}] Lỗi xử lý tin nhắn mới:`, (err as Error).message);
      }
    },
    new NewMessage({})
  );
}

async function handleIncomingMessage(
  accountId: string,
  client: TelegramClient,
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

  // Determine whether this message should be saved to Firestore (protects Firestore free quota!)
  let triggerReason: 'dm' | 'reply' | 'mention' | 'keyword' | 'watchlist' | 'tracked' | null = null;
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
    // Check if reply to one of our own messages
    if (replyToMsgId) {
      try {
        const replied = await msg.getReplyMessage();
        if (replied) {
          replyPreview = buildSnippet(replied.message || '', detectMediaKind(replied.media));
          if (replied.out || (runtime.telegramUserId && replied.senderId?.toString() === runtime.telegramUserId)) {
            triggerReason = 'reply';
          }
        }
      } catch {
        // Ignore reply lookup failures
      }
    }

    // Check mention
    if (!triggerReason && msg.mentioned) {
      triggerReason = 'mention';
    }

    // Check configured notification keywords
    if (!triggerReason && !isOutgoing && settings.keywords.length > 0 && text) {
      const lower = text.toLowerCase();
      if (settings.keywords.some((kw) => kw && lower.includes(kw))) {
        triggerReason = 'keyword';
      }
    }

    // Check if dialog is explicitly watchlisted for Inbox
    if (!triggerReason) {
      const dialogSnap = await db
        .collection('accounts')
        .doc(accountId)
        .collection('dialogs')
        .doc(chatId)
        .get();
      if (dialogSnap.exists && dialogSnap.data()?.watchInbox === true) {
        triggerReason = 'watchlist';
      } else if (isOutgoing) {
        // Sync outgoing replies from phone only if conversation already exists in Inbox
        const convSnap = await db.collection('conversations').doc(convId).get();
        if (convSnap.exists) {
          triggerReason = 'tracked';
        }
      }
    }
  }

  // Skip untargeted noisy group chatter to keep Inbox clean & Firestore free!
  if (!triggerReason) return;

  const chat = await msg.getChat().catch(() => undefined);
  const sender = await msg.getSender().catch(() => undefined);
  const chatTitle = extractChatTitle(chat, chatId);
  const senderName = extractSenderName(sender, isOutgoing ? accountNick : chatTitle);
  const mediaKind = detectMediaKind(msg.media);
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

  const convRef = db.collection('conversations').doc(convId);
  const msgRef = convRef.collection('messages').doc(String(msg.id));

  await Promise.all([
    msgRef.set(
      {
        id: String(msg.id),
        telegramMsgId: msg.id,
        accountId,
        chatId,
        senderId: msg.senderId?.toString() || null,
        senderName,
        isOutgoing,
        text,
        html,
        mediaKind,
        hasMedia: Boolean(mediaKind),
        replyToMsgId,
        replyPreview,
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
        lastMessageText: snippet,
        lastMessageSender: senderName,
        lastMessageOut: isOutgoing,
        lastMessageAt: timestampMs,
        lastTriggerReason: triggerReason,
        unreadCount: isOutgoing ? 0 : admin.firestore.FieldValue.increment(1),
        updatedAt: Date.now(),
      },
      { merge: true }
    ),
  ]);

  // Decide whether to push notification for incoming messages
  if (!isOutgoing) {
    const shouldNotify =
      (triggerReason === 'dm' && settings.notifyDm) ||
      (triggerReason === 'reply' && settings.notifyGroupReply) ||
      (triggerReason === 'mention' && settings.notifyGroupMention) ||
      triggerReason === 'keyword' ||
      (triggerReason === 'watchlist' && settings.notifyWatchlistGroups);

    if (shouldNotify) {
      const prefix = isPrivate
        ? `[${accountNick}] ${senderName}`
        : `[${accountNick}] ${senderName} @ ${chatTitle}`;
      await dispatchPushNotification({
        title: prefix,
        body: snippet,
        conversationId: convId,
        accountId,
        accountNick,
      });
    }
  }
}

export async function fetchChatHistoryToFirestore(
  accountId: string,
  chatId: string,
  limit = 40
): Promise<{ count: number; conversationId: string }> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const entity = await client.getEntity(peer).catch(() => undefined);
  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const accountColor = vaultAcc?.color || '#0ea5e9';
  const convId = `${accountId}__${chatId}`;
  const db = getDb();

  const messages = await client.getMessages(peer, { limit });
  const chatTitle = extractChatTitle(entity, chatId);
  const chatType =
    entity instanceof Api.User
      ? 'private'
      : entity instanceof Api.Channel
        ? entity.megagroup
          ? 'supergroup'
          : 'channel'
        : 'group';

  const convRef = db.collection('conversations').doc(convId);
  const batch = db.batch();
  let newest: { snippet: string; senderName: string; out: boolean; createdAt: number } | null = null;

  for (const m of messages) {
    if (!(m instanceof Api.Message)) continue;
    const sender = await m.getSender().catch(() => undefined);
    const senderName = extractSenderName(sender, m.out ? accountNick : chatTitle);
    const mediaKind = detectMediaKind(m.media);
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
      };
    }

    batch.set(
      convRef.collection('messages').doc(String(m.id)),
      {
        id: String(m.id),
        telegramMsgId: m.id,
        accountId,
        chatId,
        senderId: m.senderId?.toString() || null,
        senderName,
        isOutgoing: Boolean(m.out),
        text,
        html,
        mediaKind,
        hasMedia: Boolean(mediaKind),
        replyToMsgId,
        replyPreview: null,
        createdAt,
      },
      { merge: true }
    );
  }

  batch.set(
    convRef,
    {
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
      lastMessageText: newest?.snippet || '',
      lastMessageSender: newest?.senderName || '',
      lastMessageOut: newest?.out ?? false,
      lastMessageAt: newest?.createdAt || Date.now(),
      updatedAt: Date.now(),
    },
    { merge: true }
  );

  await batch.commit();
  return { count: messages.length, conversationId: convId };
}

export async function markConversationRead(accountId: string, chatId: string): Promise<void> {
  const db = getDb();
  const convId = `${accountId}__${chatId}`;
  await db
    .collection('conversations')
    .doc(convId)
    .set({ unreadCount: 0, updatedAt: Date.now() }, { merge: true });

  const client = accountManager.getClient(accountId);
  if (client && client.connected) {
    try {
      const peer = await accountManager.resolveInputPeer(client, chatId);
      await client.markAsRead(peer);
    } catch {
      // Ignore read-receipt failures
    }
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
    return [sender.firstName, sender.lastName].filter(Boolean).join(' ') || sender.username || fallback;
  }
  if (sender instanceof Api.Channel || sender instanceof Api.Chat) {
    return sender.title || fallback;
  }
  return fallback;
}
