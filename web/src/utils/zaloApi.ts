import { callWorker, qs, type UploadedFile } from '@/utils/facebookApi';
import type { MessengerChat, MessengerMessage } from '@/utils/messengerApi';
import type { PersonalChatEvents, PersonalChatState } from '@/utils/personalChat';

/** Nick Zalo cá nhân, đăng nhập bằng mã QR hoặc cookie. Worker không bao giờ gửi giá trị cookie ra đây. */
export interface ZaloAccount {
  id: string;
  uid: string;
  name: string;
  avatarUrl: string;
  phone: string;
  note: string;
  cookieNames: string[];
  /** error = chưa nối được tới Zalo, chưa biết cookie còn sống hay không */
  status: 'live' | 'expired' | 'error';
  lastError: string;
  addedAt: number;
  lastCheckedAt: number;
  cookieUpdatedAt: number;
}

export interface ZaloQr {
  job: string;
  status: 'waiting' | 'scanned' | 'done' | 'expired' | 'declined' | 'failed';
  scannedBy: string;
  secondsLeft: number;
  error: string;
  /** Có khi status = done */
  account: ZaloAccount | null;
}

export const zaloApi = {
  list: () => callWorker<ZaloAccount[]>('zalo/accounts'),
  /** id = cập nhật cookie cho nick đã có, rỗng = thêm nick */
  login: (raw: string, note = '', id = '') =>
    callWorker<ZaloAccount>('zalo/login', { raw, note, id }, 90_000),
  /** image = ảnh PNG dạng base64 */
  qrStart: (note = '', id = '') =>
    callWorker<ZaloQr & { image: string }>('zalo/qr/start', { note, id }),
  qrStatus: (job: string) => callWorker<ZaloQr>('zalo/qr/status', { job }, 15_000),
  qrCancel: (job: string) => callWorker<null>('zalo/qr/cancel', { job }, 15_000),
  check: (id: string) => callWorker<ZaloAccount>('zalo/check', { id }, 90_000),
  note: (id: string, note: string) => callWorker<ZaloAccount>('zalo/note', { id, note }),
  remove: (id: string) => callWorker<null>('zalo/delete', { id }),
};

export interface ZaloContact {
  /** u… = một người, g… = nhóm */
  chat: string;
  name: string;
  avatar: string;
}

export const zaloChatApi = {
  /** wait = worker giữ yêu cầu tới khi có thay đổi, tối đa khoảng 25 giây */
  events: (since: number, boot: string, abort: AbortController, wait: boolean) =>
    callWorker<PersonalChatEvents<PersonalChatState>>(
      `zalo/chat/events?${qs({ since: String(since), boot, wait: wait ? '1' : '0' })}`,
      undefined,
      45_000,
      abort
    ),
  chats: (id: string) => callWorker<MessengerChat[]>(`zalo/chat/chats?${qs({ id })}`),
  messages: (id: string, chat: string, before?: MessengerMessage) =>
    callWorker<MessengerMessage[]>(
      `zalo/chat/messages?${qs({
        id,
        chat,
        before: String(before?.ts || 0),
        beforeId: before?.id || '',
      })}`
    ),
  contacts: (id: string) => callWorker<ZaloContact[]>(`zalo/chat/contacts?${qs({ id })}`),
  open: (id: string, chat: string) => callWorker<null>('zalo/chat/open', { id, chat }),
  reconnect: (id: string) => callWorker<null>('zalo/chat/reconnect', { id }, 90_000),
  send: (
    id: string,
    input: { chat: string; text: string; replyTo?: string; file?: UploadedFile }
  ) => callWorker<MessengerMessage>('zalo/chat/send', { id, ...input }, 100_000),
  react: (id: string, chat: string, message: string, emoji: string) =>
    callWorker<null>('zalo/chat/react', { id, chat, message, emoji }),
  /** all = thu hồi với mọi người, không thì chỉ xóa khỏi TeleHub */
  remove: (id: string, chat: string, message: string, all: boolean) =>
    callWorker<null>('zalo/chat/remove', { id, chat, message, all }),
  /** seen = báo "Đã xem" cho người kia, không thì chỉ xóa số chưa đọc trên TeleHub */
  read: (id: string, chat: string, seen: boolean) =>
    callWorker<null>('zalo/chat/read', { id, chat, seen }),
};
