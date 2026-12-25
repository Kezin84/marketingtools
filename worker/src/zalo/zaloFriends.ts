import { ZaloApiError, type API } from 'zca-js';
import { askZalo, requireLive } from './zaloChat';

/** Kết bạn qua số điện thoại. */

/** Bằng giới hạn trong app Zalo */
const MAX_MESSAGE = 150;
/** Mã Zalo trả về khi gửi lời mời */
const BLOCKED = 215;
const ACCEPTED = 222;
const ALREADY_FRIEND = 225;

/** sent = nick này đã gửi lời mời, incoming = người kia đã gửi lời mời cho nick này */
export type ZaloRelation = 'self' | 'friend' | 'sent' | 'incoming' | 'none';

export interface ZaloPerson {
  uid: string;
  name: string;
  avatar: string;
  relation: ZaloRelation;
}

/** Lỗi do chính người này hoặc số này, không phải do mạng hay do nick bị hạn chế */
export class ZaloPersonError extends Error {}

export function checkFriendMessage(message: string): string {
  const text = message.trim();
  if (text.length > MAX_MESSAGE) throw new Error(`Lời nhắn tối đa ${MAX_MESSAGE} ký tự`);
  return text;
}

/** 0912 345 678, +84 912..., 84912..., 912... đều thành 84912345678 */
export function toZaloPhone(input: string): string {
  const compact = input.replace(/[\s.\-()]/g, '');
  const wrong = new Error('Số điện thoại chưa đúng');
  if (!/^\+?\d+$/.test(compact)) throw wrong;
  const digits = compact.replace(/^\+|^00/, '');
  const abroad = digits !== compact;
  let phone = digits;
  if (!abroad && digits.startsWith('0')) phone = `84${digits.slice(1)}`;
  else if (!abroad && digits.length === 9) phone = `84${digits}`;
  phone = phone.replace(/^840/, '84');
  if (phone.startsWith('84') ? !/^84\d{9,10}$/.test(phone) : !/^\d{8,15}$/.test(phone)) throw wrong;
  return phone;
}

async function relationOf(api: API, uid: string): Promise<ZaloRelation> {
  if (uid === String(api.getOwnId())) return 'self';
  try {
    const s = await askZalo(api.getFriendRequestStatus(uid));
    if (Number(s?.is_friend) === 1) return 'friend';
    if (!Number(s?.is_requested) && !Number(s?.is_requesting)) return 'none';
    // Hai cờ trên không có tài liệu nói cờ nào là phía nào, nên đối chiếu với danh sách đã gửi
    const sent = await api.getSentFriendRequest().catch((err) => {
      // 112 = chưa gửi lời mời nào
      if (err instanceof ZaloApiError && Number(err.code) === 112) return {};
      throw err;
    });
    return uid in (sent || {}) ? 'sent' : 'incoming';
  } catch (err) {
    // Không rõ thì vẫn cho gửi, lúc đó Zalo tự báo đã là bạn bè hay chưa
    console.warn('[zalo] Chưa đọc được trạng thái kết bạn:', (err as Error).message);
    return 'none';
  }
}

export async function findZaloPerson(id: string, phone: string): Promise<ZaloPerson> {
  const number = toZaloPhone(phone);
  const { api } = requireLive(id);
  const u = await askZalo(api.findUser(number));
  if (!u?.uid) {
    throw new ZaloPersonError(
      'Không tìm thấy. Số này chưa dùng Zalo hoặc chủ số không cho tìm qua số điện thoại.'
    );
  }
  const uid = String(u.uid);
  return {
    uid,
    name: u.display_name || u.zalo_name || 'Người dùng Zalo',
    avatar: /^https:\/\//.test(u.avatar || '') ? u.avatar : '',
    relation: await relationOf(api, uid),
  };
}

/** Trả về quan hệ sau khi gửi: người kia đã mời trước thì thành bạn bè luôn */
export async function addZaloFriend(
  id: string,
  uid: string,
  message: string
): Promise<{ relation: ZaloRelation }> {
  if (!/^\d+$/.test(uid)) throw new Error('Chưa chọn người để kết bạn');
  const text = checkFriendMessage(message);
  const { api } = requireLive(id);
  if (uid === String(api.getOwnId())) throw new Error('Đây là chính nick này');
  const relation = await askZalo(
    api.sendFriendRequest(text, uid).then(
      (): ZaloRelation => 'sent',
      (err: unknown): ZaloRelation => {
        const code = err instanceof ZaloApiError ? Number(err.code) : 0;
        if (code === ACCEPTED || code === ALREADY_FRIEND) return 'friend';
        if (code === BLOCKED) {
          throw new ZaloPersonError('Người này không nhận lời mời, có thể đã chặn nick này');
        }
        throw err;
      }
    )
  );
  return { relation };
}

/** Đồng ý lời mời mà người kia đã gửi */
export async function acceptZaloFriend(id: string, uid: string): Promise<{ relation: ZaloRelation }> {
  if (!/^\d+$/.test(uid)) throw new Error('Chưa chọn người để kết bạn');
  await askZalo(requireLive(id).api.acceptFriendRequest(uid));
  return { relation: 'friend' };
}
