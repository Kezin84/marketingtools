import { ZaloApiError } from 'zca-js';
import { Api, utils } from 'teleproto';
import type { GroupLink } from '../inbox/nickInbox';
import { outreachChannel } from '../outreach/outreachChannels';
import { accountManager } from '../telegram/accountManager';
import { fetchChatHistoryToFirestore } from '../telegram/inboxHandler';
import { normalizePhone } from '../utils/phone';
import { whatsappNicks } from '../whatsapp/whatsapp';
import { askZalo, isZaloLocked, openZaloChat, requireLive } from '../zalo/zaloChat';

/** Mở người hoặc nhóm trong một link của nền tảng, bằng nick đã chọn. Chỉ vào nhóm khi join = true. */
export interface LinkRequest {
  platform: string;
  account: string;
  kind: string;
  /** Tên, số điện thoại, hoặc mã của link mời */
  to: string;
  join: boolean;
}
export interface OpenedLink extends GroupLink {
  /** Telegram trả luôn cuộc trò chuyện và tin gần đây */
  conversation?: Record<string, unknown>;
  messages?: Array<Record<string, unknown>>;
}

const CODE = /^[\w-]{4,64}$/;
const HISTORY = 40;

// ---- Telegram ----

async function openTelegram(account: string, chat: string): Promise<OpenedLink> {
  const res = await fetchChatHistoryToFirestore(account, chat, HISTORY);
  return {
    chat,
    name: String(res.conversation.chatTitle || ''),
    conversation: res.conversation,
    messages: res.messages,
  };
}

async function telegramPhone(account: string, to: string): Promise<OpenedLink> {
  const client = accountManager.requireOnlineClient(account);
  try {
    const res = await client.invoke(new Api.contacts.ResolvePhone({ phone: normalizePhone(to) }));
    return await openTelegram(account, utils.getPeerId(res.peer).toString());
  } catch (err) {
    if (/PHONE_NOT_OCCUPIED/.test((err as Error).message)) {
      throw new Error('Số này chưa dùng Telegram hoặc không cho tìm qua số điện thoại');
    }
    throw err;
  }
}

function inviteError(err: unknown): Error {
  const { message } = err as Error;
  if (/INVITE_HASH_(EXPIRED|INVALID|EMPTY)/.test(message)) {
    return new Error('Link mời này đã hết hạn hoặc không đúng');
  }
  if (/CHANNELS_TOO_MUCH/.test(message)) return new Error('Nick này đã ở trong quá nhiều nhóm');
  if (/USERS_TOO_MUCH/.test(message)) return new Error('Nhóm này đã đủ người');
  const wait = /FLOOD_WAIT_(\d+)|wait of (\d+) seconds/i.exec(message);
  if (wait) {
    const minutes = Math.ceil(Number(wait[1] || wait[2]) / 60);
    return new Error(`Telegram bắt nick này chờ khoảng ${minutes} phút rồi mới vào nhóm được`);
  }
  return err as Error;
}

async function telegramInvite(account: string, hash: string, join: boolean): Promise<OpenedLink> {
  const client = accountManager.requireOnlineClient(account);
  try {
    const found = await client.invoke(new Api.messages.CheckChatInvite({ hash }));
    if (found instanceof Api.ChatInviteAlready) {
      return await openTelegram(account, utils.getPeerId(found.chat).toString());
    }
    const info = found instanceof Api.ChatInvite ? found : null;
    const chat =
      found instanceof Api.ChatInvitePeek &&
      (found.chat instanceof Api.Channel || found.chat instanceof Api.Chat)
        ? found.chat
        : null;
    const name = info?.title || chat?.title || 'Nhóm Telegram';
    if (!join) {
      return {
        invite: {
          name,
          about: info?.about || '',
          members: info?.participantsCount || chat?.participantsCount || 0,
          approval: Boolean(info?.requestNeeded),
        },
      };
    }
    if (info?.subscriptionPricing)
      throw new Error('Nhóm này phải trả phí nên không vào từ đây được');
    const done = await client.invoke(new Api.messages.ImportChatInvite({ hash }));
    const chats: unknown[] = 'chats' in done && Array.isArray(done.chats) ? done.chats : [];
    const joined = chats.find((c) => c instanceof Api.Channel || c instanceof Api.Chat);
    if (!joined) throw new Error('Đã vào nhóm. Nhóm sẽ hiện trong danh sách tin nhắn sau ít phút.');
    return await openTelegram(account, utils.getPeerId(joined).toString());
  } catch (err) {
    if (/INVITE_REQUEST_SENT/.test((err as Error).message)) return { waiting: true };
    throw inviteError(err);
  }
}

// ---- Zalo ----

/** Mã Zalo trả về khi vào nhóm bằng link */
const ZALO_INSIDE = 178;
const ZALO_WAITING = 240;

async function openZalo(account: string, chat: string, name: string): Promise<OpenedLink> {
  if (isZaloLocked(account, chat, '')) {
    throw new Error('Cuộc trò chuyện này đang ẩn. Mở tab Ẩn và nhập mã PIN trước.');
  }
  await openZaloChat(account, chat);
  return { chat, name };
}

async function zaloInvite(account: string, code: string, join: boolean): Promise<OpenedLink> {
  const { api } = requireLive(account);
  const link = `https://zalo.me/g/${code}`;
  const info = await askZalo(api.getGroupLinkInfo({ link }));
  if (!/^\d+$/.test(String(info?.groupId || '')))
    throw new Error('Link mời này không còn dùng được');
  const chat = `g${info.groupId}`;
  const open = (): Promise<OpenedLink> => openZalo(account, chat, info.name);
  const mine = (await askZalo(api.getAllGroups())).gridVerMap || {};
  if (Object.hasOwn(mine, String(info.groupId))) return open();
  if (!join) {
    return {
      invite: {
        name: info.name || 'Nhóm Zalo',
        about: info.desc || '',
        members: Number(info.totalMember) || 0,
        approval: Number(info.setting?.joinAppr) === 1,
      },
    };
  }
  const waiting = await askZalo(
    api.joinGroupLink(link).then(
      () => false,
      (err: unknown) => {
        const status = err instanceof ZaloApiError ? Number(err.code) : 0;
        if (status === ZALO_INSIDE) return false;
        if (status === ZALO_WAITING) return true;
        throw err;
      }
    )
  );
  return waiting ? { waiting: true } : open();
}

// ---- Chung ----

async function openPerson(platform: string, account: string, to: string): Promise<OpenedLink> {
  if (platform === 'page') throw new Error('Trang Facebook không nhắn trước cho khách được');
  const channel = outreachChannel(platform);
  const { chat, name } = await channel.find(account, channel.normalize(to));
  const title = name || to.replace(/^@/, '');
  return platform === 'zalo' ? openZalo(account, chat, title) : { chat, name: title };
}

export async function openLink(r: LinkRequest): Promise<OpenedLink> {
  if (!r.account || !r.to) throw new Error('Link này chưa đúng');
  if (r.kind === 'person') {
    return r.platform === 'telegram'
      ? telegramPhone(r.account, r.to)
      : openPerson(r.platform, r.account, r.to);
  }
  if (r.kind !== 'invite' || !CODE.test(r.to)) throw new Error('Link này chưa đúng');
  if (r.platform === 'telegram') return telegramInvite(r.account, r.to, r.join);
  if (r.platform === 'zalo') return zaloInvite(r.account, r.to, r.join);
  if (r.platform === 'whatsapp') return whatsappNicks.inbox.inboxGroupLink(r.account, r.to, r.join);
  throw new Error('Nền tảng này không có link mời');
}
