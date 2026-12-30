import type { AutoReplySettingsDoc } from '@/types';
import type { AutoReplyStatus } from '@/utils/autoReplyMenu';
import type { ChatMember, MentionMark } from '@/utils/chatMentions';
import { waitForNews } from '@/utils/eventLine';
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

export interface ZaloPerson {
  uid: string;
  name: string;
  avatar: string;
  /** sent = nick này đã gửi lời mời, incoming = người kia đã gửi lời mời cho nick này */
  relation: 'self' | 'friend' | 'sent' | 'incoming' | 'none';
}
type Relation = Pick<ZaloPerson, 'relation'>;

export interface ZaloFriendItem {
  id: string;
  phone: string;
  name: string;
  /** already = đã là bạn bè hoặc đã gửi lời mời từ trước */
  state: 'waiting' | 'sending' | 'sent' | 'friend' | 'already' | 'failed';
  error: string;
  /** Gửi lại có thể được */
  retry: boolean;
  at: number;
}

/** Hàng chờ gửi lời mời của một nick, chạy trên worker */
export interface ZaloFriendQueue {
  account: string;
  minMinutes: number;
  maxMinutes: number;
  paused: boolean;
  /** Vì sao tự dừng, rỗng = người dùng tự bấm */
  pauseReason: string;
  nextAt: number;
  /** Nick chưa nối được tới Zalo, hàng chờ đứng yên */
  offline: string;
  items: ZaloFriendItem[];
}

export const zaloFriendApi = {
  find: (id: string, phone: string) =>
    callWorker<ZaloPerson>('zalo/friend/find', { id, phone }, 100_000),
  add: (id: string, uid: string, message: string) =>
    callWorker<Relation>('zalo/friend/add', { id, uid, message }, 100_000),
  accept: (id: string, uid: string) =>
    callWorker<Relation>('zalo/friend/accept', { id, uid }, 100_000),
  queues: () => callWorker<ZaloFriendQueue[]>('zalo/friend/queue'),
  addBatch: (
    id: string,
    input: { phones: string[]; message: string; minMinutes: number; maxMinutes: number }
  ) => callWorker<ZaloFriendQueue[]>('zalo/friend/queue/add', { id, ...input }),
  control: (id: string, action: 'pause' | 'resume' | 'retry' | 'clear') =>
    callWorker<ZaloFriendQueue[]>('zalo/friend/queue/control', { id, action }),
  /** Bỏ các số chưa gửi, không truyền mã nào = bỏ hết */
  drop: (id: string, items: string[] = []) =>
    callWorker<ZaloFriendQueue[]>('zalo/friend/queue/drop', { id, items }),
};

export interface ZaloGroup {
  /** g + mã nhóm */
  chat: string;
  name: string;
  avatar: string;
  total: number;
  /** Nick này là trưởng hoặc phó nhóm */
  admin: boolean;
  /** Trưởng nhóm không cho thành viên xem danh sách */
  locked: boolean;
}
export interface ZaloGroupMember {
  uid: string;
  /** Rỗng = chưa đọc được tên */
  name: string;
  avatar: string;
  role: 'owner' | 'deputy' | 'member';
  friend: boolean;
}
export const zaloGroupApi = {
  list: (id: string) => callWorker<ZaloGroup[]>(`zalo/groups?${qs({ id })}`, undefined, 120_000),
  members: (id: string, chat: string) =>
    callWorker<{ group: ZaloGroup; members: ZaloGroupMember[] }>(
      `zalo/groups/members?${qs({ id, chat })}`,
      undefined,
      240_000
    ),
};

/** Bài đăng hoặc tin chia sẻ vào nhiều nhóm, worker tự canh giờ và giãn cách */
export type ZaloRepeat =
  | { kind: 'none' }
  /** 0 = Chủ nhật … 6 = Thứ bảy */
  | { kind: 'days'; days: number[] }
  | { kind: 'hours'; hours: number };
export interface ZaloPostGroup {
  account: string;
  /** g + mã nhóm */
  chat: string;
  name: string;
}
export interface ZaloPostTarget extends ZaloPostGroup {
  state: 'waiting' | 'sending' | 'sent' | 'failed';
  error: string;
  at: number;
}
export interface ZaloPost {
  id: string;
  kind: 'post' | 'share';
  html: string;
  files: UploadedFile[];
  minSec: number;
  maxSec: number;
  repeat: ZaloRepeat;
  /** waiting = chờ tới giờ hẹn */
  state: 'waiting' | 'running' | 'paused' | 'done';
  /** Vì sao tự dừng, rỗng = người dùng tự bấm */
  reason: string;
  /** Đang gửi dở một lượt */
  inRound: boolean;
  startAt: number;
  createdAt: number;
  finishedAt: number;
  rounds: number;
  accounts: string[];
  /** Nick đang mất kết nối, kèm lý do */
  offline: Record<string, string>;
  /** Lúc gửi nhóm kế tiếp, 0 = đang gửi hoặc không chạy */
  nextAt: number;
  /** Tên vài nhóm đầu */
  names: string[];
  count: { total: number; waiting: number; sent: number; failed: number };
}
export type ZaloPostDetail = ZaloPost & { targets: ZaloPostTarget[] };
export interface NewZaloPost {
  /** Có = sửa bài đang chờ */
  post?: string;
  kind: 'post' | 'share';
  html: string;
  files: UploadedFile[];
  targets: ZaloPostGroup[];
  minSec: number;
  maxSec: number;
  /** 0 = gửi ngay */
  startAt: number;
  repeat: ZaloRepeat;
  /** Chia sẻ: lấy ảnh, video, tệp của tin này */
  from?: { id: string; chat: string; message: string };
}
export const zaloPostApi = {
  list: () => callWorker<ZaloPost[]>('zalo/posts'),
  one: (post: string) => callWorker<ZaloPostDetail>(`zalo/posts/one?${qs({ post })}`),
  save: ({ from, ...post }: NewZaloPost) =>
    callWorker<ZaloPost>(
      'zalo/posts/save',
      { ...post, ...(from ? { from: { ...from, ...keyOf(from.id) } } : {}) },
      120_000
    ),
  control: (
    post: string,
    action: 'pause' | 'resume' | 'now' | 'retry' | 'stop' | 'delete',
    /** "nick|nhóm" = chỉ gửi lại nhóm đó */
    target = ''
  ) => callWorker<ZaloPost[]>('zalo/posts/control', { post, action, target }),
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
  /** Đánh dấu chưa đọc, chỉ có trên SUPER SONAI */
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
export { keyOf as zaloHiddenKey };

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
    waitForNews<PersonalChatEvents<ZaloChatState>>(
      'zalo/chat/events',
      { since: String(since), boot, wait: wait ? '1' : '0' },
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
  members: (id: string, chat: string) =>
    callWorker<ChatMember[]>(`zalo/chat/members?${qs({ id, chat, ...keyOf(id) })}`),
  /** Cả nhóm kèm chức vụ, để xem cạnh khung chat. full = đọc đủ tên và bạn bè khi xuất file */
  people: (id: string, chat: string, full = false) =>
    callWorker<{
      members: Array<ChatMember & { role: 'owner' | 'admin' | ''; friend?: boolean }>;
      total: number;
      hidden: boolean;
    }>(
      `zalo/chat/people?${qs({ id, chat, ...(full ? { full: '1' } : {}), ...keyOf(id) })}`,
      undefined,
      full ? 180_000 : undefined
    ),
  send: (
    id: string,
    input: {
      chat: string;
      text: string;
      replyTo?: string;
      file?: UploadedFile;
      mentions?: MentionMark[];
    }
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
  /** seen = báo "Đã xem" cho người kia, không thì chỉ xóa số chưa đọc trên SUPER SONAI */
  read: (id: string, chat: string, seen: boolean) =>
    callWorker<null>('zalo/chat/read', { id, chat, seen, ...keyOf(id) }),
};
