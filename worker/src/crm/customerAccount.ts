import { Api, utils } from 'teleproto';
import { messengerInbox } from '../facebook/personalInbox';
import { memberUser, type NickInbox } from '../inbox/nickInbox';
import { instagramNicks } from '../instagram/instagram';
import { accountManager } from '../telegram/accountManager';
import { threadsNicks } from '../threads/threads';
import { whatsappNicks } from '../whatsapp/whatsapp';
import { askZalo, isZaloLocked, requireLive } from '../zalo/zaloChat';

/** Thông tin khách để công khai trên tài khoản của họ. Rỗng = nền tảng không cho biết. */
export interface CustomerAccount {
  name: string;
  phone: string;
  /** ngày/tháng hoặc ngày/tháng/năm */
  birthday: string;
  bio: string;
  username: string;
  /** Mã người dùng trên nền tảng */
  uid: string;
}

const EMPTY: CustomerAccount = {
  name: '',
  phone: '',
  birthday: '',
  bio: '',
  username: '',
  uid: '',
};

/** 84901234567 thành 0901234567, số nước khác thì giữ mã nước */
export function readablePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return '';
  if (/^84\d{9}$/.test(digits)) return `0${digits.slice(2)}`;
  return digits.startsWith('0') ? digits : `+${digits}`;
}

const date = (day: number, month: number, year?: number): string =>
  day >= 1 && day <= 31 && month >= 1 && month <= 12
    ? [
        String(day).padStart(2, '0'),
        String(month).padStart(2, '0'),
        ...(year && year > 1900 ? [year] : []),
      ].join('/')
    : '';

async function telegramAccount(account: string, chat: string): Promise<CustomerAccount> {
  const client = accountManager.requireOnlineClient(account);
  const peer = await accountManager.resolveInputPeer(client, chat);
  const full = await client.invoke(new Api.users.GetFullUser({ id: utils.getInputUser(peer) }));
  const user = full.users.find(
    (u): u is Api.User => u instanceof Api.User && String(u.id) === chat
  );
  const { birthday, about } = full.fullUser;
  return {
    name: [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim(),
    phone: readablePhone(user?.phone || ''),
    birthday:
      birthday instanceof Api.Birthday ? date(birthday.day, birthday.month, birthday.year) : '',
    bio: (about || '').trim(),
    username: user?.username || user?.usernames?.find((n) => n.active)?.username || '',
    uid: chat,
  };
}

async function zaloAccount(account: string, chat: string): Promise<CustomerAccount> {
  const uid = /^u(\d+)$/.exec(chat)?.[1];
  if (!uid) throw new Error('Chỉ lấy được thông tin của khách nhắn riêng');
  if (isZaloLocked(account, chat, '')) throw new Error('Cuộc trò chuyện này đang ẩn bằng mã PIN');
  const { changed_profiles: found } = await askZalo(requireLive(account).api.getUserInfo(uid));
  const u = Object.values(found || {})[0];
  if (!u) throw new Error('Zalo không cho xem thông tin của khách này');
  const [day, month, year] = (u.sdob || '').split(/\D+/).map(Number);
  return {
    // Tên khách tự đặt, không phải tên gợi nhớ mình đặt cho họ
    name: u.zaloName || u.displayName || '',
    phone: readablePhone(u.phoneNumber || ''),
    birthday: date(day, month, year),
    bio: (u.status || '').trim(),
    // Nhiều người chỉ có mã máy đặt dạng t.0123456789, không phải tên họ chọn
    username: /^t\.|^\d+$/.test(u.username || '') ? '' : u.username || '',
    uid,
  };
}

/** Các nền tảng này chỉ cho biết tên và mã. WhatsApp thì có thêm số điện thoại */
async function inboxAccount(
  inbox: NickInbox,
  account: string,
  chat: string,
  isPhone = false
): Promise<CustomerAccount> {
  const [person] = await inbox.inboxMembers(account, chat);
  if (!person) return EMPTY;
  const id = memberUser(person.id);
  const phone = isPhone ? readablePhone(person.phone || (/^\d+$/.test(id) ? id : '')) : '';
  // Chưa có tên thì WhatsApp để luôn số điện thoại vào chỗ tên
  const name = /^\+?[\d\s().-]+$/.test(person.name) ? '' : person.name;
  return {
    ...EMPTY,
    name,
    phone,
    username: person.username || '',
    uid: person.uid || id.replace(/^lid-/, ''),
  };
}

export function customerAccount(
  platform: string,
  account: string,
  chat: string
): Promise<CustomerAccount> {
  if (!account || !chat) throw new Error('Thiếu cuộc trò chuyện');
  switch (platform) {
    case 'telegram':
      return telegramAccount(account, chat);
    case 'zalo':
      return zaloAccount(account, chat);
    case 'messenger':
      return inboxAccount(messengerInbox, account, chat);
    case 'instagram':
      return inboxAccount(instagramNicks.inbox, account, chat);
    case 'threads':
      return inboxAccount(threadsNicks.inbox, account, chat);
    case 'whatsapp':
      return inboxAccount(whatsappNicks.inbox, account, chat, true);
    default:
      return Promise.resolve(EMPTY);
  }
}
