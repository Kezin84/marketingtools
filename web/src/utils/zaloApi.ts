import type { AutoReplySettingsDoc } from '@/types';
import type { AutoReplyStatus } from '@/utils/autoReplyMenu';
import { callWorker, qs, type UploadedFile } from '@/utils/facebookApi';
import type { MessengerChat, MessengerMessage } from '@/utils/messengerApi';
import type {
  PersonalChatEvents,
  PersonalChatState,
  PersonalPresence,
  RemoveScope,
} from '@/utils/personalChat';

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
  autoReply: () => callWorker<AutoReplyStatus>('zalo/auto-reply'),
  saveAutoReply: (settings: AutoReplySettingsDoc) =>
    callWorker<AutoReplySettingsDoc>('zalo/auto-reply/settings', { settings }),
};

export interface ZaloContact {
  /** u… = một người, g… = nhóm */
  chat: string;
  name: string;
  avatar: string;
}

export interface ZaloFlagPatch {
  pinned?: boolean;
  hidden?: boolean;
  blocked?: boolean;
  /** Đánh dấu chưa đọc, chỉ có trên TeleHub */
  unread?: true;
  mute?: '1h' | '4h' | '8am' | 'forever' | 'off';
}

export type ZaloChatState = PersonalChatState & {
  /** Nick có cuộc trò chuyện ẩn. Worker cũ không có mục này */
  hasHidden?: boolean;
};

/** Chìa khóa xem trò chuyện ẩn của từng nick. Chỉ nằm trong bộ nhớ, tải lại trang là mất. */
const hiddenKeys = new Map<string, string>();
const keyOf = (id: string): { key?: string } => {
  const key = hiddenKeys.get(id);
  return key ? { key } : {};
};

export const zaloChatApi = {
  /** Sai mã PIN thì báo lỗi */
  unlock: async (id: string, pin: string): Promise<void> => {
    const { key } = await callWorker<{ key: string }>('zalo/chat/unlock', { id, pin }, 100_000);
    hiddenKeys.set(id, key);
  },
  lock: (id: string): void => {
    const key = hiddenKeys.get(id);
    hiddenKeys.delete(id);
    if (key) void callWorker<null>('zalo/chat/lock', { key }).catch(() => {});
  },
  /** wait = worker giữ yêu cầu tới khi có thay đổi, tối đa khoảng 25 giây */
  events: (since: number, boot: string, abort: AbortController, wait: boolean) =>
    callWorker<PersonalChatEvents<ZaloChatState>>(
      `zalo/chat/events?${qs({ since: String(since), boot, wait: wait ? '1' : '0' })}`,
      undefined,
      45_000,
      abort
    ),
  chats: (id: string) => callWorker<MessengerChat[]>(`zalo/chat/chats?${qs({ id, ...keyOf(id) })}`),
  messages: (id: string, chat: string, before?: MessengerMessage) =>
    callWorker<MessengerMessage[]>(
      `zalo/chat/messages?${qs({
        id,
        chat,
        before: String(before?.ts || 0),
        beforeId: before?.id || '',
        ...keyOf(id),
      })}`
    ),
  presence: (id: string, chat: string) =>
    callWorker<PersonalPresence>(`zalo/chat/presence?${qs({ id, chat, ...keyOf(id) })}`),
  contacts: (id: string) => callWorker<ZaloContact[]>(`zalo/chat/contacts?${qs({ id })}`),
  open: (id: string, chat: string) =>
    callWorker<null>('zalo/chat/open', { id, chat, ...keyOf(id) }),
  reconnect: (id: string) => callWorker<null>('zalo/chat/reconnect', { id }, 90_000),
  send: (
    id: string,
    input: { chat: string; text: string; replyTo?: string; file?: UploadedFile }
  ) => callWorker<MessengerMessage>('zalo/chat/send', { id, ...input, ...keyOf(id) }, 100_000),
  react: (id: string, chat: string, message: string, emoji: string) =>
    callWorker<null>('zalo/chat/react', { id, chat, message, emoji, ...keyOf(id) }),
  remove: (id: string, chat: string, message: string, scope: RemoveScope) =>
    scope === 'mine'
      ? callWorker<null>('zalo/chat/delete-message', { id, chat, message, ...keyOf(id) }, 100_000)
      : callWorker<null>(
          'zalo/chat/remove',
          { id, chat, message, all: scope === 'all', ...keyOf(id) },
          100_000
        ),
  /** Xóa cả cuộc trò chuyện ở phía mình */
  removeChat: (id: string, chat: string) =>
    callWorker<null>('zalo/chat/delete-chat', { id, chat, ...keyOf(id) }, 100_000),
  flag: (id: string, chat: string, patch: ZaloFlagPatch) =>
    callWorker<null>('zalo/chat/flag', { id, chat, ...patch, ...keyOf(id) }, 100_000),
  /** seen = báo "Đã xem" cho người kia, không thì chỉ xóa số chưa đọc trên TeleHub */
  read: (id: string, chat: string, seen: boolean) =>
    callWorker<null>('zalo/chat/read', { id, chat, seen, ...keyOf(id) }),
};
