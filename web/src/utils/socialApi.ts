import type { AutoReplySettingsDoc } from '@/types';
import type { AutoReplyStatus } from '@/utils/autoReplyMenu';
import { callWorker } from '@/utils/facebookApi';
import { createInboxApi } from '@/utils/messengerApi';

/** Các nền tảng đăng nhập bằng cookie, dùng chung một bộ trang: tin nhắn và quản lý nick. */
export type SocialId = 'instagram' | 'threads';

export interface SocialInfo {
  name: string;
  site: string;
  /** Đúng bộ cảm xúc mặc định của nền tảng */
  reactions: string[];
  /** Loại tệp gửi được, null = chỉ gửi được chữ */
  accept: string | null;
  alertTag: string;
}
export const SOCIALS: Record<SocialId, SocialInfo> = {
  instagram: {
    name: 'Instagram',
    site: 'instagram.com',
    reactions: ['❤️', '😂', '😮', '😢', '😡', '👍'],
    accept: 'image/*,video/*,audio/*',
    alertTag: 'igm',
  },
  threads: {
    name: 'Threads',
    site: 'threads.com',
    reactions: ['❤️', '😂', '😮', '😢', '😡', '👍'],
    accept: null,
    alertTag: 'thm',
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
  proxy?: string | null;
}

export const socialInboxBase = (platform: SocialId): string => `${platform}/inbox`;

export const createSocialApi = (platform: SocialId) => ({
  chat: createInboxApi(socialInboxBase(platform)),
  list: () => callWorker<SocialAccount[]>(`${platform}/accounts`),
  login: (input: SocialLogin) => callWorker<SocialAccount>(`${platform}/login`, input, 100_000),
  update: (id: string, patch: { note?: string; proxy?: string | null }) =>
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
