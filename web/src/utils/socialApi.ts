import type { AutoReplySettingsDoc } from '@/types';
import type { AutoReplyStatus } from '@/utils/autoReplyMenu';
import { callWorker, type FacebookPersonalProxyInput } from '@/utils/facebookApi';
import { createInboxApi } from '@/utils/messengerApi';

/** Các nền tảng dùng chung một bộ trang: tin nhắn, chào khách, tự trả lời và quản lý nick. */
export type SocialId = 'instagram' | 'threads' | 'whatsapp';

export interface SocialInfo {
  name: string;
  site: string;
  /** Đúng bộ cảm xúc mặc định của nền tảng */
  reactions: string[];
  /** Loại tệp gửi được, rỗng = mọi loại, null = chỉ gửi được chữ */
  accept: string | null;
  alertTag: string;
  /** Đăng nhập bằng cách liên kết thiết bị (mã QR, mã 8 ký tự) thay vì cookie */
  linked?: boolean;
  /** Gợi ý ở ô tìm người */
  findHint: string;
}
export const SOCIALS: Record<SocialId, SocialInfo> = {
  instagram: {
    name: 'Instagram',
    site: 'instagram.com',
    reactions: ['❤️', '😂', '😮', '😢', '😡', '👍'],
    accept: 'image/*,video/*,audio/*',
    alertTag: 'igm',
    findHint: 'Tên người dùng, ví dụ shop.abc',
  },
  threads: {
    name: 'Threads',
    site: 'threads.com',
    reactions: ['❤️', '😂', '😮', '😢', '😡', '👍'],
    accept: null,
    alertTag: 'thm',
    findHint: 'Tên người dùng, ví dụ shop.abc',
  },
  whatsapp: {
    name: 'WhatsApp',
    site: 'whatsapp.com',
    reactions: ['👍', '❤️', '😂', '😮', '😢', '🙏'],
    accept: '',
    alertTag: 'wam',
    linked: true,
    findHint: 'Số điện thoại hoặc tên đã lưu',
  },
};
export const SOCIAL_IDS = Object.keys(SOCIALS) as SocialId[];

export interface SocialAccount {
  id: string;
  uid: string;
  name: string;
  username: string;
  avatar: string;
  note: string;
  proxySummary: string;
  addedAt: number;
  cookieUpdatedAt: number;
}

export interface SocialPerson {
  id: string;
  name: string;
  username: string;
  avatar: string;
}

export interface SocialLogin {
  /** Rỗng = thêm nick */
  id: string;
  cookie: string;
  note?: string;
  proxy?: FacebookPersonalProxyInput | null;
}

/** Tên người dùng để hiện ra, ở WhatsApp là số điện thoại nên không có @ */
export const socialHandle = (platform: SocialId, username: string): string =>
  username && !SOCIALS[platform].linked ? `@${username}` : username;

export interface SocialLink {
  key: string;
  status: 'waiting' | 'done' | 'failed';
  kind: 'qr' | 'code';
  /** Nội dung mã QR hoặc mã 8 ký tự */
  data: string;
  error: string;
  account: SocialAccount | null;
}
export interface SocialLinkInput {
  /** Rỗng = thêm nick */
  id: string;
  /** Rỗng = quét mã QR, có = xin mã 8 ký tự */
  phone: string;
  note?: string;
  proxy?: FacebookPersonalProxyInput | null;
}

export const socialInboxBase = (platform: SocialId): string => `${platform}/inbox`;

export const createSocialApi = (platform: SocialId) => ({
  chat: createInboxApi(socialInboxBase(platform)),
  list: () => callWorker<SocialAccount[]>(`${platform}/accounts`),
  login: (input: SocialLogin) => callWorker<SocialAccount>(`${platform}/login`, input, 100_000),
  link: (input: SocialLinkInput) => callWorker<SocialLink>(`${platform}/link`, input, 60_000),
  linkStatus: (key: string) =>
    callWorker<SocialLink>(`${platform}/link?key=${encodeURIComponent(key)}`),
  cancelLink: (key: string) => callWorker<null>(`${platform}/link/cancel`, { key }),
  update: (id: string, patch: { note?: string; proxy?: FacebookPersonalProxyInput | null }) =>
    callWorker<SocialAccount>(`${platform}/update`, { id, ...patch }),
  remove: (id: string) => callWorker<null>(`${platform}/delete`, { id }),
  reconnect: (id: string) => callWorker<null>(`${platform}/reconnect`, { id }, 100_000),
  autoReply: () => callWorker<AutoReplyStatus>(`${platform}/auto-reply`),
  saveAutoReply: (settings: AutoReplySettingsDoc) =>
    callWorker<AutoReplySettingsDoc>(`${platform}/auto-reply/settings`, { settings }),
  find: (id: string, query: string) =>
    callWorker<SocialPerson[]>(`${platform}/find`, { id, query }, 90_000),
  open: (id: string, user: string) =>
    callWorker<{ chat: string; name: string }>(`${platform}/open`, { id, user }, 90_000),
});

/** Tên nền tảng nếu ở đó chỉ gửi được chữ, không thì rỗng */
export const textOnlyName = (platform: string): string =>
  platform in SOCIALS && SOCIALS[platform as SocialId].accept === null
    ? SOCIALS[platform as SocialId].name
    : '';
