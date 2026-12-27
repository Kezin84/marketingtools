import { Api } from 'teleproto';
import { sentByField } from '../autoReply/sentBy';
import { callField, textOf } from './callMessage';
import { detectMediaKind, entityHasPhoto } from './dialogSync';
import { entitiesToTelegramHtml } from './formatHelper';
import { mediaField } from './messageMedia';
import { extractMessageReactions } from './messageSender';

export function chatTitleOf(chat: unknown, fallback: string): string {
  if (chat instanceof Api.User) {
    return [chat.firstName, chat.lastName].filter(Boolean).join(' ') || chat.username || fallback;
  }
  if (chat instanceof Api.Channel || chat instanceof Api.Chat) {
    return chat.title || fallback;
  }
  return fallback;
}

export function senderNameOf(sender: unknown, fallback: string): string {
  if (sender instanceof Api.User) {
    return (
      [sender.firstName, sender.lastName].filter(Boolean).join(' ') || sender.username || fallback
    );
  }
  if (sender instanceof Api.Channel || sender instanceof Api.Chat) {
    return sender.title || fallback;
  }
  return fallback;
}

/** Lượt xem và lượt chia sẻ của bài trong kênh */
export const countsOf = (msg: Api.Message): { views?: number; forwards?: number } => ({
  ...(typeof msg.views === 'number' && msg.views > 0 ? { views: msg.views } : {}),
  ...(typeof msg.forwards === 'number' && msg.forwards > 0 ? { forwards: msg.forwards } : {}),
});

/** Tin chuyển tiếp thì trả về tên người gửi gốc, rỗng = Telegram không cho biết. Tin thường = null */
export function forwardedFrom(msg: Api.Message): string | null {
  const { fwdFrom, forward } = msg;
  if (!fwdFrom) return null;
  return senderNameOf(forward?.chat || forward?.sender, '') || fwdFrom.fromName || '';
}
export const forwardField = (msg: Api.Message): { forwardFrom?: string } => {
  const forwardFrom = forwardedFrom(msg);
  return forwardFrom === null ? {} : { forwardFrom };
};

export const telegramScope = (accountId: string, chatId: string): string =>
  `telegram:${accountId}:${chatId}`;
/** Tin do máy gửi thì ghi rõ máy nào. Chưa có chữ và giờ gửi thì chỉ tra theo mã */
export const telegramSentBy = (
  accountId: string,
  chatId: string,
  id: number,
  m = { mine: true, text: '', at: 0 }
) => sentByField(telegramScope(accountId, chatId), { id, ...m });

export interface MessageDocContext {
  accountId: string;
  chatId: string;
  accountNick: string;
  chatTitle: string;
  /** Saved Messages: mọi tin đều là của mình */
  self: boolean;
}

/** Đổi tin lấy từ Telegram sang dạng web đọc */
export async function toMessageDoc(m: Api.Message, ctx: MessageDocContext) {
  const sender = await m.getSender().catch(() => undefined);
  const isOutgoing = Boolean(m.out) || ctx.self;
  const text = textOf(m, isOutgoing);
  const mediaKind = detectMediaKind(m.media);
  const createdAt = m.date ? m.date * 1000 : Date.now();
  return {
    id: String(m.id),
    telegramMsgId: m.id,
    accountId: ctx.accountId,
    chatId: ctx.chatId,
    senderId: m.senderId?.toString() || null,
    senderName: senderNameOf(sender, isOutgoing ? ctx.accountNick : ctx.chatTitle),
    senderUsername:
      sender && 'username' in sender && typeof sender.username === 'string'
        ? sender.username
        : null,
    senderHasPhoto: entityHasPhoto(sender),
    isOutgoing,
    text,
    html: entitiesToTelegramHtml(text, m.entities),
    mediaKind,
    hasMedia: Boolean(mediaKind),
    groupedId: m.groupedId ? String(m.groupedId) : null,
    replyToMsgId:
      m.replyTo instanceof Api.MessageReplyHeader ? (m.replyTo.replyToMsgId ?? null) : null,
    replyPreview: null,
    reactions: extractMessageReactions(m.reactions),
    ...countsOf(m),
    ...forwardField(m),
    ...mediaField(m.media),
    ...callField(m),
    ...telegramSentBy(ctx.accountId, ctx.chatId, m.id, { mine: isOutgoing, text, at: createdAt }),
    createdAt,
  };
}
