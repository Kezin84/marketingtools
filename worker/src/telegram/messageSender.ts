import fs from 'node:fs';
import path from 'node:path';
import { Api, errors, utils } from 'teleproto';
import { trackSent } from '../autoReply/sentBy';
import { env } from '../config/env';
import {
  getDb,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';
import { localVault } from '../db/localStore';
import { invalidateTelegramMediaCache } from '../server/mediaServer';
import type { MediaAttachment, PostPayload } from '../types';
import { telegramScope, telegramSentBy } from './messageDoc';
import { accountManager } from './accountManager';
import { detectMediaKind } from './dialogSync';
import {
  applyVariables,
  buildSnippet,
  entitiesToTelegramHtml,
  parseTelegramHtml,
  validateTelegramLength,
} from './formatHelper';
import { recordOutgoingMessagesToFirestore } from './inboxHandler';
import { forwardedFrom } from './messageDoc';
import { describeMedia, mediaField, type MessageMediaInfo } from './messageMedia';

export interface SendPostResult {
  ok: true;
  messageIds: number[];
  scheduled: boolean;
  scheduleDate: number | null;
  sentMessages?: Array<Record<string, unknown>>;
}

export interface TelegramSendError {
  code:
    | 'FLOOD_WAIT'
    | 'SLOW_MODE'
    | 'PEER_FLOOD'
    | 'PRIVACY_RESTRICTED'
    | 'PAYMENT_REQUIRED'
    | 'NOT_FOUND'
    | 'USER_DEACTIVATED'
    | 'FORBIDDEN'
    | 'VALIDATION'
    | 'UNKNOWN';
  message: string;
  waitSeconds?: number;
}

export interface OutgoingChatMeta {
  chatTitle?: string;
  chatUsername?: string | null;
  chatType?: 'private' | 'group' | 'supergroup' | 'channel';
  category?: 'dm' | 'mention_reply' | 'group';
  hasPhoto?: boolean;
  archived?: boolean;
}

export async function sendTelegramPost(
  accountId: string,
  chatId: string,
  payload: PostPayload,
  context?: { groupName?: string; timezone?: string; chatMeta?: OutgoingChatMeta }
): Promise<SendPostResult> {
  const client = accountManager.requireOnlineClient(accountId);
  const runtime = accountManager.getRuntime(accountId);

  const renderedHtml = applyVariables(payload.html || '', {
    groupName: context?.groupName,
    timezone: context?.timezone,
  });
  const parsed = parseTelegramHtml(renderedHtml);
  const resolvedEntities = await resolveMentionEntities(client, parsed.entities);
  const attachments = payload.attachments || [];
  const hasMedia = attachments.length > 0;

  if (!hasMedia && !parsed.text.trim()) {
    throw createSendError('VALIDATION', 'Nội dung bài đăng không được để trống.');
  }

  const lengthError = validateTelegramLength(
    parsed.plainLength,
    hasMedia,
    Boolean(runtime.isPremium)
  );
  if (lengthError) {
    throw createSendError('VALIDATION', lengthError);
  }

  const peer = await accountManager.resolveInputPeer(client, chatId);
  const scheduleUnix =
    payload.scheduleDate && payload.scheduleDate > Math.floor(Date.now() / 1000) + 10
      ? Math.floor(payload.scheduleDate)
      : undefined;

  const repeatSec =
    scheduleUnix && payload.scheduleRepeatPeriod && payload.scheduleRepeatPeriod >= 86400
      ? Math.floor(payload.scheduleRepeatPeriod)
      : undefined;

  const scope = telegramScope(accountId, chatId);
  const track = scheduleUnix ? () => undefined : trackSent(scope, parsed.text);
  if (attachments.length > 1 && !scheduleUnix) trackSent(scope, '');
  try {
    // Case 1: Text-only message
    if (!hasMedia) {
      const sent = await client.sendMessage(peer, {
        message: parsed.text,
        formattingEntities: resolvedEntities.length > 0 ? resolvedEntities : undefined,
        linkPreview: payload.linkPreview !== false,
        silent: Boolean(payload.silent),
        invertMedia: Boolean(payload.invertMedia),
        replyTo: payload.replyToMsgId || undefined,
        quoteText: payload.quoteText || undefined,
        topMsgId: payload.topMsgId || undefined,
        schedule: scheduleUnix,
        scheduleRepeatPeriod: repeatSec,
      });

      const msgIds = sent?.id ? [sent.id] : [];
      track(...msgIds);
      const createdAtMs = sent?.date ? sent.date * 1000 : Date.now();
      let sentMessages: Array<Record<string, unknown>> | undefined;
      if (!scheduleUnix && msgIds.length > 0) {
        const syncedHtml = entitiesToTelegramHtml(parsed.text, parsed.entities);
        const accountNick = localVault.getById(accountId)?.nick || accountId;
        sentMessages = [
          {
            id: String(msgIds[0]),
            telegramMsgId: msgIds[0],
            accountId,
            chatId,
            senderId: runtime.telegramUserId || null,
            senderName: accountNick,
            senderHasPhoto: Boolean(runtime.hasPhoto),
            isOutgoing: true,
            text: parsed.text,
            html: syncedHtml,
            ...telegramSentBy(accountId, chatId, msgIds[0]),
            mediaKind: null,
            hasMedia: false,
            replyToMsgId: payload.replyToMsgId ?? null,
            replyPreview: payload.replyPreview ?? null,
            triggerReason: 'outgoing',
            createdAt: createdAtMs,
          },
        ];
        // Persist to Firestore in background so HTTP send_reply returns immediately after Telegram ACK
        void recordOutgoingMessagesToFirestore({
          accountId,
          chatId,
          messageIds: msgIds,
          text: parsed.text,
          html: syncedHtml,
          replyToMsgId: payload.replyToMsgId ?? null,
          replyPreview: payload.replyPreview ?? null,
          createdAtMs,
          chatMeta: context?.chatMeta,
        }).catch(() => undefined);
      }

      return {
        ok: true,
        messageIds: msgIds,
        scheduled: Boolean(scheduleUnix),
        scheduleDate: scheduleUnix ?? null,
        sentMessages,
      };
    }

    // Resolve uploaded local file paths
    const filePaths: string[] = [];
    for (const att of attachments.slice(0, 10)) {
      const safeName = path.basename(att.filename);
      const fullPath = path.join(env.uploadsDir, safeName);
      if (!fs.existsSync(fullPath)) {
        throw createSendError(
          'VALIDATION',
          `Không tìm thấy file đính kèm "${att.originalName}" trên Worker. Hãy upload lại.`
        );
      }
      filePaths.push(fullPath);
    }

    // Case 2: Single media or Album (up to 10 items)
    const isAlbum = filePaths.length > 1;
    const result = await client.sendFile(peer, {
      file: isAlbum ? filePaths : filePaths[0],
      caption: isAlbum
        ? [parsed.text, ...Array(filePaths.length - 1).fill('')]
        : parsed.text,
      formattingEntities: resolvedEntities.length > 0 ? resolvedEntities : undefined,
      silent: Boolean(payload.silent),
      invertMedia: Boolean(payload.invertMedia),
      spoiler: Boolean(attachments[0]?.spoiler),
      supportsStreaming: true,
      forceDocument:
        !isAlbum && attachments[0]?.kind === 'document',
      replyTo: payload.replyToMsgId || undefined,
      quoteText: payload.quoteText || undefined,
      topMsgId: payload.topMsgId || undefined,
      scheduleDate: scheduleUnix,
      scheduleRepeatPeriod: repeatSec,
    });

    const ids: number[] = [];
    let sentDateMs = Date.now();
    let groupedId: string | null = null;
    if (Array.isArray(result)) {
      for (const m of result) {
        if (m && 'id' in m && typeof m.id === 'number') {
          ids.push(m.id);
          if ('date' in m && typeof m.date === 'number') sentDateMs = m.date * 1000;
          if (!groupedId && 'groupedId' in m && m.groupedId) {
            groupedId = String(m.groupedId);
          }
        }
      }
      if (!groupedId && ids.length > 1) {
        groupedId = `album_${ids[0]}`;
      }
    } else if (result && 'id' in result && typeof result.id === 'number') {
      ids.push(result.id);
      if ('date' in result && typeof result.date === 'number') sentDateMs = result.date * 1000;
      if ('groupedId' in result && result.groupedId) {
        groupedId = String(result.groupedId);
      }
    }

    track(...ids);
    let sentMessages: Array<Record<string, unknown>> | undefined;
    if (!scheduleUnix && ids.length > 0) {
      const syncedHtml = entitiesToTelegramHtml(parsed.text, parsed.entities);
      const accountNick = localVault.getById(accountId)?.nick || accountId;
      const mediaKinds = attachments.slice(0, ids.length).map((a) => a.kind);
      const medias = (Array.isArray(result) ? result : [result]).map((m) =>
        m instanceof Api.Message ? (describeMedia(m.media) ?? undefined) : undefined
      );
      sentMessages = ids.map((id, idx) => ({
        id: String(id),
        telegramMsgId: id,
        accountId,
        chatId,
        senderId: runtime.telegramUserId || null,
        senderName: accountNick,
        senderHasPhoto: Boolean(runtime.hasPhoto),
        isOutgoing: true,
        text: idx === 0 ? parsed.text : '',
        html: idx === 0 ? syncedHtml : '',
        ...telegramSentBy(accountId, chatId, id),
        mediaKind: mediaKinds[idx] ?? null,
        hasMedia: Boolean(mediaKinds[idx]),
        ...(medias[idx] ? { media: medias[idx] } : {}),
        groupedId,
        replyToMsgId: idx === 0 ? payload.replyToMsgId ?? null : null,
        replyPreview: idx === 0 ? payload.replyPreview ?? null : null,
        triggerReason: 'outgoing',
        createdAt: sentDateMs + idx,
      }));
      // Persist to Firestore in background so HTTP send_reply returns immediately after Telegram ACK
      void recordOutgoingMessagesToFirestore({
        accountId,
        chatId,
        messageIds: ids,
        text: parsed.text,
        html: syncedHtml,
        mediaKinds,
        medias,
        groupedId,
        replyToMsgId: payload.replyToMsgId ?? null,
        replyPreview: payload.replyPreview ?? null,
        createdAtMs: sentDateMs,
        chatMeta: context?.chatMeta,
      }).catch(() => undefined);
    }

    return {
      ok: true,
      messageIds: ids,
      scheduled: Boolean(scheduleUnix),
      scheduleDate: scheduleUnix ?? null,
      sentMessages,
    };
  } catch (err) {
    throw normalizeTelegramError(accountId, err);
  }
}

export function normalizeTelegramError(
  accountId: string,
  err: unknown
): Error & { telegramError?: TelegramSendError } {
  if (err && typeof err === 'object' && 'telegramError' in err) {
    return err as Error & { telegramError?: TelegramSendError };
  }

  if (err instanceof errors.FloodWaitError) {
    const sec = Number(err.seconds || 60);
    accountManager.recordFloodWait(accountId, sec).catch(() => undefined);
    return createSendError('FLOOD_WAIT', `Telegram FloodWait: cần chờ ${sec} giây`, sec);
  }

  if (err instanceof errors.SlowModeWaitError) {
    const sec = Number(err.seconds || 30);
    return createSendError(
      'SLOW_MODE',
      `Nhóm đang bật SlowMode: cần chờ ${sec} giây trước khi gửi tiếp`,
      sec
    );
  }

  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('PEER_FLOOD')) {
    return createSendError(
      'PEER_FLOOD',
      'Tài khoản bị Telegram hạn chế gửi tin cho người lạ (PEER_FLOOD). Hãy kiểm tra @SpamBot hoặc đổi nick khác.'
    );
  }
  if (msg.includes('ALLOW_PAYMENT_REQUIRED') || msg.includes('PRIVACY_PREMIUM_REQUIRED')) {
    return createSendError(
      'PAYMENT_REQUIRED',
      'Người nhận bật thu phí Telegram Stars / yêu cầu Premium mới cho nhắn tin.'
    );
  }
  if (msg.includes('USER_PRIVACY_RESTRICTED')) {
    return createSendError(
      'PRIVACY_RESTRICTED',
      'Người nhận bật quyền riêng tư chặn tin nhắn từ người lạ.'
    );
  }
  if (
    msg.includes('USERNAME_NOT_OCCUPIED') ||
    msg.includes('USERNAME_INVALID') ||
    msg.includes('Could not find the input entity')
  ) {
    return createSendError(
      'NOT_FOUND',
      'Không tìm thấy @username này trên Telegram (sai chính tả hoặc đã đổi tên).'
    );
  }
  if (msg.includes('INPUT_USER_DEACTIVATED') || msg.includes('USER_IS_DELETED')) {
    return createSendError(
      'USER_DEACTIVATED',
      'Tài khoản Telegram người nhận đã bị xoá hoặc vô hiệu hoá.'
    );
  }
  if (msg.includes('USER_IS_BLOCKED')) {
    return createSendError('FORBIDDEN', 'Tài khoản gửi đã bị người nhận chặn (USER_IS_BLOCKED).');
  }
  if (
    msg.includes('CHAT_WRITE_FORBIDDEN') ||
    msg.includes('USER_BANNED_IN_CHANNEL') ||
    msg.includes('CHANNEL_PRIVATE') ||
    msg.includes('CHAT_SEND_MEDIA_FORBIDDEN')
  ) {
    return createSendError('FORBIDDEN', `Không có quyền gửi tin vào cuộc trò chuyện này (${msg})`);
  }

  return createSendError('UNKNOWN', msg);
}

function createSendError(
  code: TelegramSendError['code'],
  message: string,
  waitSeconds?: number
): Error & { telegramError: TelegramSendError } {
  const e = new Error(message) as Error & { telegramError: TelegramSendError };
  e.telegramError = { code, message, waitSeconds };
  return e;
}

async function resolveMentionEntities(
  client: ReturnType<typeof accountManager.requireOnlineClient>,
  entities: Api.TypeMessageEntity[]
): Promise<Api.TypeMessageEntity[]> {
  if (!entities.length) return [];
  const out: Api.TypeMessageEntity[] = [];
  for (const entity of entities) {
    if (entity instanceof Api.MessageEntityMentionName) {
      try {
        const inputPeer = await client.getInputEntity(entity.userId);
        const inputUser = utils.getInputUser(inputPeer);
        out.push(
          new Api.InputMessageEntityMentionName({
            offset: entity.offset,
            length: entity.length,
            userId: inputUser,
          })
        );
      } catch {
        // Fallback: drop mention entity if user cannot be resolved in peer cache
      }
    } else {
      out.push(entity);
    }
  }
  return out;
}

export async function editTelegramMessage(
  accountId: string,
  chatId: string,
  messageId: number,
  html: string,
  options?: {
    replacementAttachment?: MediaAttachment | null;
    hasExistingMedia?: boolean;
  }
): Promise<{
  ok: true;
  messageId: number;
  text: string;
  html: string;
  editedAt: number;
  hasMedia?: boolean;
  mediaKind?: string | null;
  media?: MessageMediaInfo;
}> {
  const client = accountManager.requireOnlineClient(accountId);
  const runtime = accountManager.getRuntime(accountId);
  const parsed = parseTelegramHtml(html || '');
  const replacement = options?.replacementAttachment || null;
  const isMediaMessage = Boolean(replacement || options?.hasExistingMedia);

  if (!parsed.text.trim() && !isMediaMessage) {
    throw createSendError('VALIDATION', 'Nội dung tin nhắn sau khi sửa không được để trống.');
  }

  const lengthError = validateTelegramLength(
    parsed.plainLength,
    isMediaMessage,
    Boolean(runtime.isPremium)
  );
  if (lengthError) {
    throw createSendError('VALIDATION', lengthError);
  }

  let replacementFilePath: string | undefined;
  if (replacement) {
    const safeName = path.basename(replacement.filename);
    const fullPath = path.join(env.uploadsDir, safeName);
    if (!fs.existsSync(fullPath)) {
      throw createSendError(
        'VALIDATION',
        `Không tìm thấy file thay thế "${replacement.originalName}" trên Worker. Hãy tải lên lại.`
      );
    }
    replacementFilePath = fullPath;
  }

  const peer = await accountManager.resolveInputPeer(client, chatId);
  const resolvedEntities = await resolveMentionEntities(client, parsed.entities);

  try {
    const edited = await client.editMessage(peer, {
      message: messageId,
      text: parsed.text,
      formattingEntities: resolvedEntities.length > 0 ? resolvedEntities : undefined,
      file: replacementFilePath,
      forceDocument: replacement ? replacement.kind === 'document' : undefined,
    });

    if (replacement) {
      invalidateTelegramMediaCache(accountId, chatId, messageId);
    }

    const syncedHtml = entitiesToTelegramHtml(parsed.text, parsed.entities);
    const now = Date.now();
    const updatedMediaKind = replacement
      ? replacement.kind
      : edited instanceof Api.Message && edited.media
        ? detectMediaKind(edited.media)
        : undefined;
    const updatedHasMedia = replacement
      ? true
      : updatedMediaKind !== undefined
        ? Boolean(updatedMediaKind)
        : undefined;

    const updatedMedia = edited instanceof Api.Message ? mediaField(edited.media) : {};

    if (!isFirestoreQuotaExceeded()) {
      try {
        const db = getDb();
        const convId = `${accountId}__${chatId}`;
        const patchDoc: Record<string, unknown> = {
          text: parsed.text,
          html: syncedHtml,
          editedAt: now,
          ...updatedMedia,
        };
        if (updatedHasMedia !== undefined) {
          patchDoc.hasMedia = updatedHasMedia;
        }
        if (updatedMediaKind !== undefined) {
          patchDoc.mediaKind = updatedMediaKind;
        }
        await Promise.race([
          db
            .collection('conversations')
            .doc(convId)
            .collection('messages')
            .doc(String(messageId))
            .set(patchDoc, { merge: true }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('editMessage Firestore timeout')), 5_000)
          ),
        ]);
      } catch (fsErr) {
        if (isQuotaError(fsErr)) markFirestoreQuotaExceeded();
      }
    }

    return {
      ok: true,
      messageId,
      text: parsed.text,
      html: syncedHtml,
      editedAt: now,
      ...(updatedHasMedia !== undefined ? { hasMedia: updatedHasMedia } : {}),
      ...(updatedMediaKind !== undefined ? { mediaKind: updatedMediaKind } : {}),
      ...updatedMedia,
    };
  } catch (err) {
    throw normalizeTelegramError(accountId, err);
  }
}

export async function deleteTelegramMessages(
  accountId: string,
  chatId: string,
  messageIds: number[],
  revoke = true
): Promise<{ ok: true; deleted: number }> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);

  try {
    await client.deleteMessages(peer, messageIds, { revoke });

    if (!isFirestoreQuotaExceeded()) {
      try {
        const db = getDb();
        const convRef = db.collection('conversations').doc(`${accountId}__${chatId}`);
        const batch = db.batch();
        for (const id of messageIds) {
          batch.delete(convRef.collection('messages').doc(String(id)));
        }
        await Promise.race([
          batch.commit(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('deleteMessage Firestore timeout')), 5_000)
          ),
        ]);
      } catch (fsErr) {
        if (isQuotaError(fsErr)) markFirestoreQuotaExceeded();
      }
    }

    return { ok: true, deleted: messageIds.length };
  } catch (err) {
    throw normalizeTelegramError(accountId, err);
  }
}

export interface MessageReactionItem {
  emoji: string;
  count: number;
  chosen: boolean;
  recentPeerIds: string[];
}

export function extractMessageReactions(
  raw?: Api.TypeMessageReactions | null
): MessageReactionItem[] {
  if (!raw || !(raw instanceof Api.MessageReactions)) return [];
  const recentByEmoji = new Map<string, string[]>();

  for (const r of raw.recentReactions || []) {
    if (
      r instanceof Api.MessagePeerReaction &&
      r.reaction instanceof Api.ReactionEmoji &&
      r.peerId
    ) {
      const em = r.reaction.emoticon;
      const pid = utils.getPeerId(r.peerId).toString();
      const list = recentByEmoji.get(em) || [];
      if (pid && !list.includes(pid)) list.push(pid);
      recentByEmoji.set(em, list);
    }
  }

  const out: MessageReactionItem[] = [];
  for (const rc of raw.results || []) {
    if (rc instanceof Api.ReactionCount && rc.reaction instanceof Api.ReactionEmoji) {
      const emoji = rc.reaction.emoticon;
      if (!emoji) continue;
      out.push({
        emoji,
        count: Number(rc.count || 0),
        chosen: rc.chosenOrder !== undefined && rc.chosenOrder !== null,
        recentPeerIds: (recentByEmoji.get(emoji) || []).slice(0, 5),
      });
    }
  }
  return out;
}

export async function sendTelegramReaction(
  accountId: string,
  chatId: string,
  messageId: number,
  emoji: string | null
): Promise<{ ok: true; messageId: number; reactions: MessageReactionItem[] }> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const cleanEmoji = (emoji || '').trim();

  try {
    const updates = await client.invoke(
      new Api.messages.SendReaction({
        peer,
        msgId: messageId,
        reaction: cleanEmoji ? [new Api.ReactionEmoji({ emoticon: cleanEmoji })] : [],
        addToRecent: Boolean(cleanEmoji),
      })
    );

    // Extract fresh reactions directly from returned Updates (or fetch single message fallback)
    let reactions: MessageReactionItem[] | null = null;
    if (
      (updates instanceof Api.Updates || updates instanceof Api.UpdatesCombined) &&
      Array.isArray(updates.updates)
    ) {
      for (const u of updates.updates) {
        if (u instanceof Api.UpdateMessageReactions && u.msgId === messageId) {
          reactions = extractMessageReactions(u.reactions);
          break;
        }
      }
    }

    if (reactions === null) {
      const fetched = await client.getMessages(peer, { ids: [messageId] }).catch(() => []);
      const targetMsg = fetched[0];
      if (targetMsg instanceof Api.Message) {
        reactions = extractMessageReactions(targetMsg.reactions);
      } else {
        reactions = cleanEmoji
          ? [{ emoji: cleanEmoji, count: 1, chosen: true, recentPeerIds: [] }]
          : [];
      }
    }

    if (!isFirestoreQuotaExceeded()) {
      try {
        const db = getDb();
        const convId = `${accountId}__${chatId}`;
        await Promise.race([
          db
            .collection('conversations')
            .doc(convId)
            .collection('messages')
            .doc(String(messageId))
            .set({ reactions }, { merge: true }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('sendReaction Firestore timeout')), 5_000)
          ),
        ]);
      } catch (fsErr) {
        if (isQuotaError(fsErr)) markFirestoreQuotaExceeded();
      }
    }

    return { ok: true, messageId, reactions };
  } catch (err) {
    throw normalizeTelegramError(accountId, err);
  }
}

export async function forwardTelegramMessages(params: {
  accountId: string;
  fromChatId: string;
  messageIds: number[];
  targets: Array<{ chatId: string; topMsgId?: number | null }>;
  dropAuthor?: boolean;
}): Promise<{ ok: true; forwarded: number; failed: number; errors: string[] }> {
  const { accountId, fromChatId, messageIds, targets, dropAuthor } = params;
  const client = accountManager.requireOnlineClient(accountId);
  const fromPeer = await accountManager.resolveInputPeer(client, fromChatId);

  let forwarded = 0;
  let failed = 0;
  const errorList: string[] = [];

  for (const target of targets) {
    try {
      const toPeer = await accountManager.resolveInputPeer(client, target.chatId);
      const sentList = await client.forwardMessages(toPeer, {
        messages: messageIds,
        fromPeer,
        dropAuthor: Boolean(dropAuthor),
        topMsgId: target.topMsgId || undefined,
      });

      // Immediately sync forwarded messages into target conversation in Firestore
      const validSent = (sentList || []).filter((m): m is Api.Message => m instanceof Api.Message);
      if (validSent.length > 0) {
        const first = validSent[0];
        const text = first.message || '';
        const html = entitiesToTelegramHtml(text, first.entities);
        const mediaKinds = validSent.map((m) => detectMediaKind(m.media));
        await recordOutgoingMessagesToFirestore({
          accountId,
          chatId: target.chatId,
          messageIds: validSent.map((m) => m.id),
          text,
          html,
          mediaKinds,
          medias: validSent.map((m) => describeMedia(m.media) ?? undefined),
          parts: validSent.map((m) => ({
            text: m.message || '',
            html: entitiesToTelegramHtml(m.message || '', m.entities),
            groupedId: m.groupedId ? String(m.groupedId) : null,
            forwardFrom: forwardedFrom(m),
          })),
          createdAtMs: first.date ? first.date * 1000 : Date.now(),
        }).catch(() => undefined);
      }

      forwarded++;
    } catch (err) {
      failed++;
      const normalized = normalizeTelegramError(accountId, err);
      errorList.push(`${target.chatId}: ${normalized.message}`);
    }
  }

  return {
    ok: true,
    forwarded,
    failed,
    errors: errorList,
  };
}
