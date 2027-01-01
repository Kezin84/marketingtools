import { Api, TelegramClient, utils } from 'teleproto';
import {
  MessageRead,
  NewMessage,
  Raw,
  type MessageReadEvent,
  type NewMessageEvent,
} from 'teleproto/events';
import { getNotificationSettings } from '../db/firebase';
import { localVault } from '../db/localStore';
import { bulkTalk } from '../outreach/bulkReplies';
import { accountManager } from './accountManager';
import {
  handleAutoReplyForIncomingDm,
  notifyManualOutgoingDm,
} from './autoReplyEngine';
import { handleKeywordMonitorIncomingGroupMessage } from './keywordMonitorEngine';
import { callField, callOf, isChatMessage, textOf } from './callMessage';
import {
  allChats,
  convIdOf,
  editChat,
  getChat,
  getDialogs,
  noteGap,
  noteWhole,
  putChat,
  putDialog,
  putMessage,
} from './chatBook';
import {
  applyDialogStateChange,
  confirmDialogState,
  isDialogMuted,
  isGroupQuiet,
  loadGroupDefault,
  muteStateOf,
  noteGroupDefault,
  noteOwnMute,
} from './dialogState';
import {
  detectMediaKind,
  entityHasPhoto,
  getCachedDialogMeta,
  setCachedDialogMeta,
} from './dialogSync';
import { buildSnippet, entitiesToTelegramHtml, SAVED_MESSAGES_TITLE } from './formatHelper';
import { mediaField, type MessageMediaInfo } from './messageMedia';
import {
  chatTitleOf,
  countsOf,
  forwardField,
  senderNameOf,
  telegramSentBy,
  toMessageDoc,
} from './messageDoc';
import { extractMessageReactions } from './messageSender';
import { attachPresenceListener, clearTyping } from './presence';
import { invalidateReadReceiptsCache, noteOutboxRead } from './readReceipts';
import { markSaved } from './savedMessages';
import { noteUnread, onReadElsewhere } from './unreadChats';
import { isHeard } from '../utils/callInfo';
import { pushChat } from '../utils/chatPush';

const attachedClients = new WeakSet<TelegramClient>();
/** Tracks conversations recently opened on Web UI so live replies appear even in unwatchlisted groups */
const recentlyOpenedChats = new Map<string, number>();

export function markChatActiveInUi(accountId: string, chatId: string): void {
  recentlyOpenedChats.set(`${accountId}__${chatId}`, Date.now());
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




/** Sửa tên hội thoại Saved Messages đã lưu trước đây dưới tên của chính nick. */
export function fixSavedMessagesTitle(accountId: string): void {
  const selfId = accountManager.getRuntime(accountId).telegramUserId;
  if (!selfId) return;
  const convId = convIdOf(accountId, selfId);
  const row = getChat(convId);
  if (!row || row.chatTitle === SAVED_MESSAGES_TITLE) return;
  const patch = { unreadCount: 0, updatedAt: Date.now() };
  editChat(convId, { chatTitle: SAVED_MESSAGES_TITLE, ...patch });
  if (getDialogs(accountId)?.some((d) => d.id === selfId)) {
    putDialog(accountId, selfId, { title: SAVED_MESSAGES_TITLE, ...patch });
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
  void loadGroupDefault(accountId, client);

  const receive = async (msg: Api.Message, isPrivate: boolean): Promise<void> => {
    try {
      await handleIncomingMessage(accountId, client, msg, isPrivate);
    } catch (err) {
      const reason = (err as Error).message || String(err);
      console.warn(`[Inbox][${accountId}] Lỗi xử lý tin nhắn mới:`, reason);
    }
  };

  client.addEventHandler(
    (event: NewMessageEvent) => receive(event.message, Boolean(event.isPrivate)),
    new NewMessage({})
  );

  // Cuộc gọi không nằm trong sự kiện tin nhắn mới ở trên
  client.addEventHandler(
    async (update: Api.TypeUpdate) => {
      if (!(update instanceof Api.UpdateNewMessage)) return;
      const msg: unknown = update.message;
      if (!callOf(msg) || !isChatMessage(msg)) return;
      // Như NewMessage tự làm, có vậy tin mới biết đọc tên người gọi
      const { _entities } = update as { _entities?: Map<string, unknown> };
      (msg as unknown as { _finishInit(...args: unknown[]): void })._finishInit(
        client,
        _entities || new Map(),
        undefined
      );
      await receive(msg, msg.peerId instanceof Api.PeerUser);
    },
    new Raw({ types: [Api.UpdateNewMessage] })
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
        update.peer instanceof Api.NotifyChats
      ) {
        noteGroupDefault(accountId, update.notifySettings);
      } else if (
        update instanceof Api.UpdateNotifySettings &&
        update.peer instanceof Api.NotifyPeer &&
        update.notifySettings instanceof Api.PeerNotifySettings
      ) {
        const chatId = utils.getPeerId(update.peer.peer).toString();
        noteOwnMute(accountId, chatId, update.notifySettings);
        applyDialogStateChange(accountId, chatId, muteStateOf(update.notifySettings));
      }
    },
    new Raw({ types: [Api.UpdateFolderPeers, Api.UpdateNotifySettings] })
  );

  // Đọc tin ở app Telegram thì số chưa đọc trên SUPER SONAI cũng về theo.
  client.addEventHandler(
    async (update: Api.TypeUpdate) => {
      const channel = update instanceof Api.UpdateReadChannelInbox;
      if (!channel && !(update instanceof Api.UpdateReadHistoryInbox)) return;
      const chatId = channel
        ? utils.getPeerId(new Api.PeerChannel({ channelId: update.channelId })).toString()
        : utils.getPeerId(update.peer).toString();
      const isPrivate = !channel && update.peer instanceof Api.PeerUser;
      const left = update.stillUnreadCount || 0;
      onReadElsewhere(accountId, chatId, { left, maxId: update.maxId, isPrivate });
    },
    new Raw({ types: [Api.UpdateReadHistoryInbox, Api.UpdateReadChannelInbox] })
  );

  // Realtime outbox read receipts for non-archived (Main / Bên ngoài) chats
  client.addEventHandler(
    (event: MessageReadEvent) => {
      if (!event.outbox || !event.chatId || !event.maxId) return;
      const maxId = Number(event.maxId);
      if (Number.isFinite(maxId) && maxId > 0) {
        noteOutboxRead(accountId, event.chatId.toString(), maxId);
      }
    },
    new MessageRead({ inbox: false })
  );

  // Realtime Telegram reactions listener for non-archived (Main) chats
  client.addEventHandler(
    (update: Api.TypeUpdate) => {
      if (!(update instanceof Api.UpdateMessageReactions) || !update.peer || !update.msgId) return;
      const chatId = utils.getPeerId(update.peer).toString();
      if (getCachedDialogMeta(accountId, chatId)?.archived) return;
      const reactions = extractMessageReactions(update.reactions);
      putMessage(convIdOf(accountId, chatId), update.msgId, { reactions });
    },
    new Raw({ types: [Api.UpdateMessageReactions] })
  );

  // Realtime Telegram Channel post views listener for non-archived (Main) chats
  client.addEventHandler(
    (update: Api.TypeUpdate) => {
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
      if (meta?.archived) return;
      // Kênh không ai mở gần đây thì bỏ qua, lượt xem nhảy liên tục
      if (!meta?.watchInbox && !isChatRecentlyOpened(accountId, chatId)) return;
      putMessage(convIdOf(accountId, chatId), update.id, { views: update.views });
    },
    new Raw({ types: [Api.UpdateChannelMessageViews] })
  );
}

async function handleIncomingMessage(
  accountId: string,
  _client: TelegramClient,
  msg: Api.Message,
  isPrivate: boolean
): Promise<void> {
  if (!msg || !msg.chatId) return;

  const chatId = msg.chatId.toString();
  // Telegram không đánh dấu tin trong Saved Messages là tin gửi đi, nên phải tự nhận ra
  // để không báo chuông / cộng chưa đọc cho ghi chú của chính mình
  const isSaved = accountManager.isSavedMessages(accountId, chatId);
  const isOutgoing = Boolean(msg.out) || isSaved;
  const runtime = accountManager.getRuntime(accountId);
  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const accountColor = vaultAcc?.color || '#0ea5e9';
  const convId = convIdOf(accountId, chatId);

  // Use local RAM/disk cache ONLY — NEVER read Firestore on every incoming group message!
  let meta = getCachedDialogMeta(accountId, chatId);
  let isArchived = Boolean(meta?.archived);
  let isMuted = isDialogMuted(meta);
  /** Tin sắp được báo: hỏi lại Telegram xem khách này vừa bị lưu trữ hay tắt thông báo không */
  let isSure = true;
  const confirmQuiet = async (): Promise<void> => {
    // Đang lưu trữ mà không tắt tiếng thì Telegram có thể vừa tự đưa ra ngoài
    if (isOutgoing || isMuted) return;
    isSure = await confirmDialogState(accountId, _client, chatId);
    meta = getCachedDialogMeta(accountId, chatId);
    isArchived = Boolean(meta?.archived);
    isMuted = isDialogMuted(meta);
  };
  if (isPrivate) await confirmQuiet();

  // Hook Auto-Reply Engine for Private DMs & Keyword Monitor Engine for Groups/Channels
  // BEFORE archive/muted/quota skips so muted marketing groups are scanned in 0.001ms RAM!
  const call = callOf(msg);
  const heard = isHeard(call, isOutgoing);
  if (call && isPrivate && !isOutgoing) clearTyping(accountId, chatId);
  if (!isPrivate && !isOutgoing && msg.senderId) {
    clearTyping(accountId, chatId, msg.senderId.toString());
  }
  if (isPrivate && !isSaved) {
    const [text, at] = [textOf(msg), (msg.date || 0) * 1000];
    const { sentBy } = telegramSentBy(accountId, chatId, msg.id, { mine: isOutgoing, text, at });
    if (sentBy !== 'greet') {
      const said = buildSnippet(text, detectMediaKind(msg.media));
      const auto = Boolean(sentBy && sentBy !== 'ai-ok');
      bulkTalk('telegram', accountId, chatId, [{ mine: isOutgoing, text: said, at, auto }]);
    }
  }
  if (call && !isOutgoing) {
    // Khách gọi thì chủ nick tự gọi lại, không để máy trả lời thay
  } else if (isPrivate) {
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

  if (!isPrivate) await confirmQuiet();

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

  const text = textOf(msg, isOutgoing);
  const settings = getNotificationSettings();

  if (isPrivate) {
    triggerReason = 'dm';
  } else {
    if (replyToMsgId) {
      try {
        const replied = await msg.getReplyMessage();
        if (replied) {
          replyPreview = buildSnippet(textOf(replied), detectMediaKind(replied.media));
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
        // Chưa chắc nhóm có bị tắt tiếng không thì nhường nick khác báo
        (!isSure || claimGroupAlert(chatId, msg));
      if (notifyAsGroup && !triggerReason) triggerReason = 'group';
    } else {
      // Reply/tag/từ khoá/theo dõi có thông báo riêng, các nick khác khỏi báo lại tin này
      claimGroupAlert(chatId, msg);
    }
  }

  // Skip untargeted noisy chatter in unwatched groups to protect Firestore free quota
  if (!triggerReason) return;

  // Nhóm đã lưu trữ hay tắt tiếng ở một nick thì các nick khác cũng im, trừ khi có người trả lời,
  // nhắc tên nick đó hoặc nhóm đang được theo dõi. Tin vẫn hiện trong danh sách.
  const hushed =
    !isPrivate &&
    !isOutgoing &&
    ['group', 'active_chat', 'keyword'].includes(triggerReason) &&
    (!isSure ||
      localVault.getAll().some((acc) => isGroupQuiet(acc.id, chatId, settings.muteArchive)));

  const chat = await msg.getChat().catch(() => undefined);
  const sender = await msg.getSender().catch(() => undefined);
  const chatTitle = isSaved ? SAVED_MESSAGES_TITLE : chatTitleOf(chat, chatId);
  const senderName = senderNameOf(sender, isOutgoing ? accountNick : chatTitle);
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
    if (!heard && !hushed && !isMuted && !(isArchived && settings.muteArchive)) {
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
      pushChat({
        platform: 'telegram',
        account: accountId,
        nick: accountNick,
        dm: isPrivate,
        archived: isArchived,
        sender: senderName,
        chatTitle,
        text: snippet,
        botTitle: prefix,
        tag: convId,
        url: `/inbox?conv=${encodeURIComponent(convId)}`,
        ref: { c: chatId, ...(mediaKind === 'photo' ? { m: String(msg.id) } : {}) },
      });
    }
  }

  setCachedDialogMeta(accountId, chatId, {
    lastMessageId: msg.id,
    lastMessageOut: isOutgoing,
  });
  invalidateReadReceiptsCache(accountId, chatId);
  // Có thể vừa được lưu trữ hay lấy ra trong lúc xử lý tin này
  if (meta) isArchived = Boolean(getCachedDialogMeta(accountId, chatId)?.archived);

  const convData = {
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
    hushed,
    updatedAt: Date.now(),
  };

  // Tin nhóm thường: chỉ cập nhật hội thoại, nội dung được tải từ Telegram khi mở nhóm
  if (triggerReason === 'group') {
    noteUnread(accountId, chatId, msg.id);
    putChat(convId, convData, { add: 1 });
    noteGap(convId);
    return;
  }
  if (!isOutgoing && !heard) noteUnread(accountId, chatId, msg.id);

  putMessage(convId, msg.id, {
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
        ...countsOf(msg),
        ...forwardField(msg),
        ...mediaField(msg.media),
        ...callField(msg),
        ...telegramSentBy(accountId, chatId, msg.id, { mine: isOutgoing, text, at: timestampMs }),
        triggerReason,
        createdAt: timestampMs,
  });
  putChat(
    convId,
    isOutgoing ? { ...convData, unreadCount: 0 } : convData,
    isOutgoing || heard ? {} : { add: 1 }
  );
  markSaved(accountId, chatId, [msg.id]);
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
  const convId = convIdOf(accountId, chatId);

  markChatActiveInUi(accountId, chatId);

  const latestMessages = await client.getMessages(peer, { limit });
  const messageMap = new Map<number, Api.Message>();
  for (const m of latestMessages) {
    if (isChatMessage(m)) messageMap.set(m.id, m);
  }

  // If jumping to a specific older message (e.g. from Keyword Monitor), fetch ~35 surrounding messages too!
  if (aroundMsgId && aroundMsgId > 0 && !messageMap.has(aroundMsgId)) {
    try {
      const around = await client.getMessages(peer, {
        offsetId: aroundMsgId + 15,
        limit: 35,
      });
      for (const m of around) {
        if (isChatMessage(m)) messageMap.set(m.id, m);
      }
      if (!messageMap.has(aroundMsgId)) {
        const direct = await client.getMessages(peer, { ids: [aroundMsgId] });
        for (const m of direct) {
          if (isChatMessage(m)) messageMap.set(m.id, m);
        }
      }
    } catch {
      // Fall back gracefully to latest messages
    }
  }
  const messages = Array.from(messageMap.values());
  const isSaved = accountManager.isSavedMessages(accountId, chatId);
  const chatTitle = isSaved ? SAVED_MESSAGES_TITLE : chatTitleOf(entity, chatId);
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
  const collectedMessages: Array<Record<string, unknown>> = [];
  let newest: { snippet: string; senderName: string; out: boolean; createdAt: number; msgId: number } | null =
    null;

  for (const m of messages) {
    if (!isChatMessage(m)) continue;
    const msgDoc = await toMessageDoc(m, { accountId, chatId, accountNick, chatTitle, self: isSaved });
    if (!newest || msgDoc.createdAt > newest.createdAt) {
      newest = {
        snippet: buildSnippet(msgDoc.text, msgDoc.mediaKind),
        senderName: msgDoc.senderName,
        out: msgDoc.isOutgoing,
        createdAt: msgDoc.createdAt,
        msgId: m.id,
      };
    }
    collectedMessages.push(msgDoc);
    putMessage(convId, m.id, msgDoc, true);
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

  putChat(convId, convDocPayload);
  noteWhole(convId);
  markSaved(accountId, chatId, [...messageMap.keys()]);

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
  const chatTitle = isSaved ? SAVED_MESSAGES_TITLE : chatTitleOf(entity, chatId);

  markChatActiveInUi(accountId, chatId);

  const rawMessages = await client.getMessages(peer, {
    offsetId: beforeMsgId,
    limit: safeLimit,
  });

  const collectedMessages: Array<Record<string, unknown>> = [];
  for (const m of rawMessages) {
    if (!isChatMessage(m)) continue;
    if (m.id >= beforeMsgId) continue;
    collectedMessages.push(
      await toMessageDoc(m, { accountId, chatId, accountNick, chatTitle, self: isSaved })
    );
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

  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const accountColor = vaultAcc?.color || '#0ea5e9';
  const runtime = accountManager.getRuntime(accountId);
  const convId = `${accountId}__${chatId}`;
  const createdAt = params.createdAtMs || Date.now();
  const mediaKinds = params.mediaKinds || [];

  messageIds.forEach((msgId, idx) => {
    const isPrimary = idx === 0;
    const part = params.parts?.[idx];
    const itemText = part ? part.text : isPrimary ? text : '';
    const itemHtml = part ? part.html : isPrimary ? html : '';
    const itemMediaKind = mediaKinds[idx] ?? null;

    putMessage(convId, msgId, {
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
        ...telegramSentBy(accountId, chatId, msgId),
        triggerReason: 'outgoing',
        createdAt: createdAt + idx,
    });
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

  const chatMeta = params.chatMeta;
  const archived = getCachedDialogMeta(accountId, chatId)?.archived ?? chatMeta?.archived;
  putChat(convId, {
      accountId,
      accountNick,
      accountColor,
      chatId,
      ...(chatMeta?.chatTitle ? { chatTitle: chatMeta.chatTitle } : {}),
      ...(chatMeta?.chatUsername !== undefined ? { chatUsername: chatMeta.chatUsername } : {}),
      ...(chatMeta?.chatType ? { chatType: chatMeta.chatType } : {}),
      ...(chatMeta?.category ? { category: chatMeta.category } : {}),
      ...(chatMeta?.hasPhoto !== undefined ? { hasPhoto: chatMeta.hasPhoto } : {}),
      ...(archived !== undefined ? { archived, folderId: archived ? 1 : 0 } : {}),
      lastMessageText: snippet,
      lastMessageSender: accountNick,
      lastMessageOut: true,
      lastMessageAt: createdAt,
      ...(newestMsgId ? { lastMessageId: newestMsgId } : {}),
      lastMessageRead: accountManager.isSavedMessages(accountId, chatId),
      unreadCount: 0,
      updatedAt: Date.now(),
  });
  markSaved(accountId, chatId, messageIds);
}

export async function markAllConversationsRead(params: {
  accountId?: string; // "all" or specific accountId
  folder?: 'all' | 'main' | 'archived';
  syncTelegram?: boolean;
}): Promise<{ cleared: number }> {
  const accountId = params.accountId && params.accountId !== 'all' ? params.accountId : null;
  const folder = params.folder || 'all';

  const targets: Array<{ accountId: string; chatId: string; convId: string }> = [];
  for (const d of allChats()) {
    if (accountId && d.accountId !== accountId) continue;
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
        convId: String(d.id),
      });
    }
  }

  if (targets.length === 0) {
    return { cleared: 0 };
  }

  // 1. Xóa số chưa đọc trên SUPER SONAI trước
  const patch = { unreadCount: 0, unreadMentionsCount: 0, updatedAt: Date.now() };
  for (const t of targets) {
    putChat(t.convId, patch);
    putDialog(t.accountId, t.chatId, patch);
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

/** sync = báo cả Telegram, người nhắn sẽ thấy "đã xem" */
export async function markConversationRead(
  accountId: string,
  chatId: string,
  sync = true
): Promise<void> {
  const client = accountManager.getClient(accountId);
  if (sync && client && client.connected) {
    try {
      const peer = await accountManager.resolveInputPeer(client, chatId);
      await client.markAsRead(peer);
    } catch {
      // Ignore read-receipt failures
    }
  }

  const patch = { unreadCount: 0, unreadMentionsCount: 0, updatedAt: Date.now() };
  editChat(convIdOf(accountId, chatId), patch);
  putDialog(accountId, chatId, patch);
}
