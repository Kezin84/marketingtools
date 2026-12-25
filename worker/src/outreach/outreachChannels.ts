import {
  listConversations,
  sendAttachment,
  sendText,
  sendTyping,
  type FacebookConversation,
  type UploadedFile,
} from '../facebook/facebookService';
import { getPersonalRecord, listPersonalRecords } from '../facebook/facebookPersonalStore';
import { getFacebookState } from '../facebook/facebookStore';
import { FacebookError } from '../facebook/graphClient';
import {
  inboxMessages,
  inboxOpen,
  inboxReady,
  inboxSend,
  type InboxMessage,
} from '../facebook/personalInbox';
import { openPage } from '../facebook/personalWeb';
import { wait } from '../autoReply/plainSend';
import { listZaloAccounts } from '../zalo/zaloAccounts';
import { openZaloChat, requireLive, sendZalo, typeZalo, zaloContacts } from '../zalo/zaloChat';
import { findZaloPerson, toZaloPhone, ZaloPersonError } from '../zalo/zaloFriends';
import { threadsOf } from '../zalo/zaloThreads';

/** Mỗi nền tảng tìm người và gửi tin một kiểu, phần chạy chiến dịch chỉ cần biết giao diện này. */

export type OutreachPlatform = 'zalo' | 'messenger' | 'page';

/** Lỗi do chính người nhận này, nick vẫn gửi cho người khác bình thường */
export class PersonError extends Error {}
/** Đã đẩy tin đi nhưng không biết tới nơi chưa, gửi lại dễ bị trùng */
export class UnsureError extends Error {}

export interface OutreachNick {
  id: string;
  name: string;
  /** Rỗng = gửi được ngay */
  offline: string;
}
export interface OutreachTarget {
  chat: string;
  /** Tên trên nền tảng, rỗng = không đọc được */
  name: string;
  /** Nick này đã từng trò chuyện với người đó */
  known: boolean;
}
/** Người chọn từ danh bạ hoặc hộp thư, chỉ đúng nick đó nhắn được */
export interface OutreachPerson {
  to: string;
  name: string;
  avatar: string;
  account: string;
  /** Hết giờ này thì nền tảng không cho gửi nữa, 0 = không giới hạn */
  until: number;
  /** Khách nhắn mà chưa ai trả lời */
  unanswered: boolean;
}
export interface OutreachChannel {
  minGapSec: number;
  /** Tối đa bao nhiêu người mỗi nick trong 24 giờ */
  dayMax: number;
  nicks(): OutreachNick[];
  /** Chuẩn hóa người nhận, sai thì ném lỗi */
  normalize(to: string): string;
  /** Người này chỉ nhắn được từ đúng nick đã chọn */
  isBound(to: string): boolean;
  find(account: string, to: string): Promise<OutreachTarget>;
  typing?(account: string, chat: string): Promise<void>;
  send(account: string, chat: string, text: string, file?: UploadedFile): Promise<void>;
  people?(account: string): Promise<OutreachPerson[]>;
  url(account: string): string;
}

const DAY = 24 * 3600_000;
export const channelTiming = { messengerPoll: 1_000, messengerWait: 60_000 };

const reasonOf = (fn: () => unknown): string => {
  try {
    fn();
    return '';
  } catch (err) {
    return (err as Error).message;
  }
};

// ---- Zalo ----
const ZALO_UID = /^u\d{1,30}$/;
/** Người nhận chặn người lạ, khóa tài khoản...: không phải do nick gửi */
const ZALO_PERSON = /người lạ|người này|người dùng này|người nhận|chặn/i;

const zalo: OutreachChannel = {
  minGapSec: 30,
  dayMax: 100,
  nicks: () =>
    listZaloAccounts().map((a) => ({
      id: a.id,
      name: a.note || a.name || 'Zalo',
      offline: reasonOf(() => requireLive(a.id)),
    })),
  normalize: (to) => (ZALO_UID.test(to) ? to : toZaloPhone(to)),
  isBound: (to) => ZALO_UID.test(to),
  async find(account, to) {
    let [chat, name] = [to, ''];
    if (!ZALO_UID.test(to)) {
      try {
        const p = await findZaloPerson(account, to);
        if (p.relation === 'self') throw new PersonError('Đây là chính nick này');
        [chat, name] = [`u${p.uid}`, p.name === 'Người dùng Zalo' ? '' : p.name];
      } catch (err) {
        if (err instanceof ZaloPersonError) throw new PersonError(err.message);
        throw err;
      }
    }
    const thread = threadsOf(account).get(chat);
    return {
      chat,
      name: name || thread?.name || '',
      known: Boolean(thread?.messages.some((m) => m.kind !== 'notice')),
    };
  },
  typing: typeZalo,
  async send(account, chat, text, file) {
    await openZaloChat(account, chat);
    try {
      await sendZalo(account, { chat, text, replyTo: '', file });
    } catch (err) {
      const { message } = err as Error;
      if (!message.startsWith('Zalo không nhận') && !message.startsWith('Zalo không cho gửi')) {
        throw new UnsureError(message);
      }
      throw ZALO_PERSON.test(message) ? new PersonError(message) : err;
    }
  },
  people: async (account) =>
    (await zaloContacts(account))
      .filter((c) => ZALO_UID.test(c.chat))
      .map((c) => ({
        to: c.chat,
        name: c.name,
        avatar: c.avatar,
        account,
        until: 0,
        unanswered: false,
      })),
  url: (account) => `/zalo/outreach?acc=${encodeURIComponent(account)}`,
};

// ---- Nick Facebook ----
const FB_UID = /^[1-9]\d{3,19}$/;
const FB_NAME = /^[A-Za-z0-9.]{3,60}$/;
/** Đường dẫn không phải trang cá nhân */
const FB_NOT_PERSON =
  /^(groups|events|pages|watch|marketplace|gaming|reel|reels|stories|story|photo|photos|video|videos|share|sharer|hashtag|login|help|settings|notifications|messages|search|friends|permalink)(\.php)?$/i;

/** Link trang cá nhân, m.me, tên người dùng hay UID đều quy về UID hoặc "@tên" */
export function toFacebookPerson(input: string): string {
  const wrong = new Error('Link hoặc UID Facebook chưa đúng');
  const raw = input.trim().replace(/^@/, '');
  let name = raw;
  if (/[/:]/.test(raw)) {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw wrong;
    }
    if (!/(^|\.)(facebook\.com|fb\.com|m\.me|messenger\.com)$/i.test(url.hostname)) throw wrong;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 't') parts.shift();
    if (parts[0] === 'profile.php') name = url.searchParams.get('id') || '';
    else if (parts[0] === 'people') name = parts[2] || '';
    else if (FB_NOT_PERSON.test(parts[0] || '')) throw new Error('Đây không phải link trang cá nhân');
    else name = parts[0] || '';
  }
  if (FB_UID.test(name)) return name;
  if (/^\d+$/.test(name) || !FB_NAME.test(name) || FB_NOT_PERSON.test(name)) throw wrong;
  return `@${name.toLowerCase()}`;
}

/** Trang cá nhân ghi UID chủ trang ngay cạnh tên người dùng */
export function uidInProfile(html: string): string {
  return (
    html.match(/"userID":"(\d+)","userVanity":"[^"]+"/)?.[1] ||
    html.match(/"userVanity":"[^"]+","userID":"(\d+)"/)?.[1] ||
    html.match(/fb:\/\/profile\/(\d+)/)?.[1] ||
    ''
  );
}

async function waitForMessenger(account: string, chat: string, sent: InboxMessage): Promise<void> {
  const until = Date.now() + channelTiming.messengerWait;
  let m: InboxMessage | undefined = sent;
  while (m?.status === 'sending' && Date.now() < until) {
    await wait(channelTiming.messengerPoll);
    const list = await inboxMessages(account, chat, 0, '').catch(() => null);
    if (list) m = (list as InboxMessage[]).find((x) => x.id === sent.id) || m;
  }
  if (m?.status === 'failed') throw new Error(m.error || 'Facebook không nhận tin');
  if (m?.status === 'sending') throw new UnsureError('Facebook chưa báo đã nhận tin này');
}

const messenger: OutreachChannel = {
  minGapSec: 30,
  dayMax: 100,
  nicks: () =>
    listPersonalRecords()
      .filter((r) => r.inboxEnabled)
      .map((r) => ({
        id: r.id,
        name: r.note || r.name || 'Facebook',
        offline: inboxReady(r.id) ? '' : 'Tin nhắn của nick này chưa kết nối',
      })),
  normalize: toFacebookPerson,
  isBound: () => false,
  async find(account, to) {
    let uid = to;
    if (to.startsWith('@')) {
      const { html } = await openPage(account, `https://www.facebook.com/${to.slice(1)}`);
      uid = uidInProfile(html);
      if (!uid) throw new PersonError('Không mở được trang cá nhân này, có thể đã khóa hoặc sai link');
    }
    if (uid === getPersonalRecord(account)?.uid) throw new PersonError('Đây là chính nick này');
    const { chat, name } = await inboxOpen(account, uid);
    const list = (await inboxMessages(account, chat, 0, '')) as InboxMessage[];
    return { chat, name, known: list.some((m) => m.kind !== 'notice' && m.status !== 'failed') };
  },
  async send(account, chat, text, file) {
    let sent: InboxMessage;
    try {
      sent = (await inboxSend(account, { chat, text, replyTo: '', file })) as InboxMessage;
    } catch (err) {
      throw new UnsureError((err as Error).message);
    }
    await waitForMessenger(account, chat, sent);
  },
  url: (account) => `/facebook/outreach?acc=${encodeURIComponent(account)}`,
};

// ---- Trang Facebook ----
/** Facebook chỉ cho Trang nhắn khách đã nhắn trong 24 giờ, chừa vài phút cho chắc */
const PAGE_WINDOW = DAY - 5 * 60_000;
const PAGE_LISTS = 20;

const page: OutreachChannel = {
  minGapSec: 5,
  dayMax: 1000,
  nicks() {
    const s = getFacebookState();
    return s.pages
      .filter((p) => p.enabled)
      .map((p) => ({
        id: p.id,
        name: p.name,
        offline: s.needsReconnect ? 'Cần kết nối lại Facebook ở trang Nền tảng' : '',
      }));
  },
  normalize(to) {
    if (!/^\d{1,30}$/.test(to)) throw new Error('Khách này không hợp lệ');
    return to;
  },
  isBound: () => true,
  find: async (_account, to) => ({ chat: to, name: '', known: false }),
  typing: sendTyping,
  async send(account, chat, text, file) {
    try {
      await (file ? sendAttachment(account, chat, file) : sendText(account, chat, text));
    } catch (err) {
      if (!(err instanceof FacebookError)) throw err;
      if (err.isUnsure) throw new UnsureError(err.message);
      if (err.subcode === 2018278 || err.subcode === 2018001 || err.code === 551) {
        throw new PersonError(err.message);
      }
      throw err;
    }
  },
  async people(account) {
    const since = Date.now() - PAGE_WINDOW;
    const found = new Map<string, FacebookConversation>();
    let after = '';
    for (let i = 0; i < PAGE_LISTS; i++) {
      const list = await listConversations(account, after);
      for (const c of list.items) if (c.lastCustomerAt > since) found.set(c.customerId, c);
      after = list.after;
      // Danh sách xếp theo tin mới nhất, tin ghim cũ có thể chen vào trang đầu
      if (!after || list.items.every((c) => c.updatedAt < since)) break;
    }
    return [...found.values()].map((c) => ({
      to: c.customerId,
      name: c.customerName,
      avatar: '',
      account,
      until: c.lastCustomerAt + PAGE_WINDOW,
      unanswered: c.lastFromCustomer,
    }));
  },
  url: (account) => `/facebook/outreach?acc=${encodeURIComponent(account)}`,
};

const channels: Record<OutreachPlatform, OutreachChannel> = { zalo, messenger, page };
export function outreachChannel(platform: string): OutreachChannel {
  if (!Object.hasOwn(channels, platform)) throw new Error('Nền tảng không đúng');
  return channels[platform as OutreachPlatform];
}
