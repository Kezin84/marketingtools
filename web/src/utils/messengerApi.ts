import { getWorkerBaseUrl } from '@/config/firebase';
import { call, qs, type UploadedFile } from '@/utils/facebookApi';
import type { PersonalPresence } from '@/utils/personalChat';

export type MessengerPhase = 'starting' | 'connecting' | 'connected' | 'logged_out' | 'error';

export interface MessengerState {
  phase: MessengerPhase;
  error: string;
  /** Đã nhập mã PIN nên đọc được tin mã hóa cũ */
  history: boolean;
}

export interface MessengerMessage {
  id: string;
  ts: number;
  senderName: string;
  /** Ảnh người gửi trong nhóm Zalo. Worker cũ không gửi */
  senderAvatar?: string;
  mine: boolean;
  kind: 'text' | 'image' | 'video' | 'audio' | 'file' | 'sticker' | 'notice';
  text: string;
  media?: string;
  mime?: string;
  fileName?: string;
  size?: number;
  width?: number;
  height?: number;
  replyTo?: string;
  /** Nội dung tin được trả lời, có khi tin đó không nằm trong danh sách */
  replyText?: string;
  /** Chỉ có trên web: tệp vừa gửi, mở từ bản đã tải lên worker */
  localUrl?: string;
  status?: 'sending' | 'sent' | 'delivered' | 'failed';
  error?: string;
  edited?: boolean;
  forwarded?: boolean;
  deleted?: boolean;
  reactions?: Array<{ emoji: string; name: string; mine: boolean }>;
}

export interface MessengerChat {
  id: string;
  name: string;
  avatar: string;
  dm: boolean;
  muted: boolean;
  unread: number;
  /** Ba mục dưới chỉ có ở Zalo */
  pinned?: boolean;
  hidden?: boolean;
  blocked?: boolean;
  /** Người kia đã xem tới giờ này */
  otherReadTs: number;
  last: MessengerMessage;
}

export type MessengerRecent = { account: string; chat: string; text: string } & (
  | { type: 'message'; accountName: string; chatName: string; dm: boolean; name: string; at: number }
  | { type: 'error' }
);

export interface MessengerEvents {
  boot: string;
  seq: number;
  states: Record<string, MessengerState>;
  changes: Array<{ account: string; chat: string }>;
  recent: MessengerRecent[];
}

export interface MessengerPinResult {
  outcome: 'ok' | 'wrong' | 'no-backup' | 'not-ready' | 'failed';
  attemptsLeft: number;
}

const LOGIN_TIMEOUT_MS = 95_000;

export const messengerApi = {
  enable: (id: string) =>
    call<{ needPin: boolean }>('personal/inbox/enable', { id }, LOGIN_TIMEOUT_MS),
  pin: (id: string, pin: string) =>
    call<MessengerPinResult>('personal/inbox/pin', { id, pin }, LOGIN_TIMEOUT_MS),
  disable: (id: string) => call<null>('personal/inbox/disable', { id }),
  /** Worker giữ yêu cầu tới khi có thay đổi, tối đa khoảng 25 giây */
  events: (since: number, boot: string, abort: AbortController) =>
    call<MessengerEvents>(
      `personal/inbox/events?${qs({ since: String(since), boot })}`,
      undefined,
      45_000,
      abort
    ),
  presence: (id: string, chat: string) =>
    call<PersonalPresence>(`personal/inbox/presence?${qs({ id, chat })}`),
  chats: (id: string) => call<MessengerChat[]>(`personal/inbox/chats?${qs({ id })}`),
  messages: (id: string, chat: string, before?: MessengerMessage) =>
    call<MessengerMessage[]>(
      `personal/inbox/messages?${qs({
        id,
        chat,
        before: String(before?.ts || 0),
        beforeId: before?.id || '',
      })}`
    ),
  send: (
    id: string,
    input: { chat: string; text: string; replyTo?: string; file?: UploadedFile }
  ) => call<MessengerMessage>('personal/inbox/send', { id, ...input }, 90_000),
  react: (id: string, message: string, emoji: string) =>
    call<null>('personal/inbox/react', { id, message, emoji }),
  /** all = thu hồi với mọi người, không thì chỉ xóa khỏi SUPER SONAI */
  remove: (id: string, message: string, all: boolean) =>
    call<null>('personal/inbox/remove', { id, message, all }, 95_000),
  /** seen = báo "Đã xem" cho người kia, không thì chỉ xóa số chưa đọc trên SUPER SONAI */
  read: (id: string, chat: string, seen: boolean) =>
    call<null>('personal/inbox/read', { id, chat, seen }),
};

export function messengerMediaUrl(
  id: string,
  uri: string | undefined,
  idToken: string,
  name = ''
): string {
  if (!uri) return '';
  return `${getWorkerBaseUrl()}/api/facebook/personal/inbox/media?${qs({ id, uri, name, token: idToken })}`;
}

const KIND_LABEL: Partial<Record<MessengerMessage['kind'], string>> = {
  image: '[Ảnh]',
  video: '[Video]',
  audio: '[Tin thoại]',
  file: '[Tệp]',
  sticker: '[Nhãn dán]',
};

export function messengerPreview(m: MessengerMessage): string {
  if (m.deleted) return 'Tin nhắn đã thu hồi';
  return m.text || KIND_LABEL[m.kind] || '[Tin nhắn]';
}
