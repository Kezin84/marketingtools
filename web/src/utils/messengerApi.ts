import { getWorkerBaseUrl } from '@/config/firebase';
import type { CallInfo, VoiceInfo } from '@/types';
import type { ChatMember, MentionMark } from '@/utils/chatMentions';
import { waitForNews } from '@/utils/eventLine';
import { callWorker, qs, type UploadedFile } from '@/utils/facebookApi';
import type { PersonalPresence, RemoveScope } from '@/utils/personalChat';

export type MessengerPhase = 'starting' | 'connecting' | 'connected' | 'logged_out' | 'error';

export const PHASE_LABEL: Record<MessengerPhase, string> = {
  starting: 'Đang khởi động',
  connecting: 'Đang kết nối',
  connected: 'Đang nhận tin',
  logged_out: 'Mất đăng nhập',
  error: 'Đang lỗi',
};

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
  /** Ảnh người gửi trong nhóm. Worker cũ không gửi */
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
  /** Ảnh động hoặc video ngắn tự chạy */
  gif?: boolean;
  /** Nhãn dán của nền tảng, pack rỗng = không rõ thuộc bộ nào */
  sticker?: { id: string; pack: string; emoji?: string };
  call?: CallInfo;
  replyTo?: string;
  /** Nội dung tin được trả lời, có khi tin đó không nằm trong danh sách */
  replyText?: string;
  /** Chỉ có trên web: tệp vừa gửi, mở từ bản đã tải lên worker */
  localUrl?: string;
  /** Chỉ có trên web: tin thoại vừa gửi */
  voice?: VoiceInfo;
  status?: 'sending' | 'sent' | 'delivered' | 'failed';
  error?: string;
  edited?: boolean;
  forwarded?: boolean;
  /** Tin do AI hoặc phần tự động gửi. Worker cũ không gửi */
  sentBy?: string;
  deleted?: boolean;
  reactions?: Array<{ emoji: string; name: string; mine: boolean }>;
}

export interface MessengerChat {
  id: string;
  name: string;
  avatar: string;
  /** Nhóm chưa có ảnh: ảnh vài thành viên để ghép. Worker cũ không gửi */
  faces?: string[];
  dm: boolean;
  muted: boolean;
  unread: number;
  /** Ba mục dưới chỉ có ở Zalo */
  pinned?: boolean;
  hidden?: boolean;
  blocked?: boolean;
  /** Người kia đã xem tới giờ này */
  otherReadTs: number;
  /** Nhóm: ai đã xem tin cuối mình gửi. Worker cũ không gửi */
  seenBy?: {
    id: string;
    count: number;
    people?: { id: string; name: string; avatar: string }[];
    /** Worker v71 gửi cái này thay cho people */
    names?: string[];
  };
  last: MessengerMessage;
}

export type MessengerRecent = { account: string; chat: string; text: string } & (
  | {
      type: 'message';
      accountName: string;
      chatName: string;
      dm: boolean;
      name: string;
      at: number;
    }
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

/** Lệnh tin nhắn của nick cá nhân, base là đường dẫn trên worker tính từ /api/ */
export const createInboxApi = (base: string) => ({
  /** Worker giữ yêu cầu tới khi có thay đổi, tối đa khoảng 25 giây */
  events: (since: number, boot: string, abort: AbortController) =>
    waitForNews<MessengerEvents>(`${base}/events`, { since: String(since), boot }, abort),
  presence: (id: string, chat: string) =>
    callWorker<PersonalPresence>(`${base}/presence?${qs({ id, chat })}`),
  chats: (id: string) => callWorker<MessengerChat[]>(`${base}/chats?${qs({ id })}`),
  messages: (id: string, chat: string, before?: MessengerMessage) =>
    callWorker<MessengerMessage[]>(
      `${base}/messages?${qs({
        id,
        chat,
        before: String(before?.ts || 0),
        beforeId: before?.id || '',
      })}`
    ),
  members: (id: string, chat: string) =>
    callWorker<ChatMember[]>(`${base}/members?${qs({ id, chat })}`),
  /** Mở cuộc trò chuyện riêng với một người trong nhóm */
  person: (id: string, member: string) =>
    callWorker<{ chat: string; name: string }>(`${base}/person`, { id, member }, 90_000),
  send: (
    id: string,
    input: {
      chat: string;
      text: string;
      replyTo?: string;
      file?: UploadedFile;
      mentions?: MentionMark[];
    }
  ) => callWorker<MessengerMessage>(`${base}/send`, { id, ...input }, 90_000),
  react: (id: string, _chat: string, message: string, emoji: string) =>
    callWorker<null>(`${base}/react`, { id, message, emoji }),
  /** all = thu hồi với mọi người, không thì chỉ xóa khỏi SUPER SONAI */
  remove: (id: string, _chat: string, message: string, scope: RemoveScope) =>
    callWorker<null>(`${base}/remove`, { id, message, all: scope === 'all' }, 95_000),
  /** seen = báo "Đã xem" cho người kia, không thì chỉ xóa số chưa đọc trên SUPER SONAI */
  read: (id: string, chat: string, seen: boolean) =>
    callWorker<null>(`${base}/read`, { id, chat, seen }),
});

export const MESSENGER_BASE = 'facebook/personal/inbox';
export const messengerApi = {
  ...createInboxApi(MESSENGER_BASE),
  enable: (id: string) =>
    callWorker<{ needPin: boolean }>(`${MESSENGER_BASE}/enable`, { id }, LOGIN_TIMEOUT_MS),
  pin: (id: string, pin: string) =>
    callWorker<MessengerPinResult>(`${MESSENGER_BASE}/pin`, { id, pin }, LOGIN_TIMEOUT_MS),
  disable: (id: string) => callWorker<null>(`${MESSENGER_BASE}/disable`, { id }),
};

export function inboxMediaUrl(
  id: string,
  uri: string | undefined,
  idToken: string,
  name = '',
  base = MESSENGER_BASE
): string {
  if (!uri) return '';
  return `${getWorkerBaseUrl()}/api/${base}/media?${qs({ id, uri, name, token: idToken })}`;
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
