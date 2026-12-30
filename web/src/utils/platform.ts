import { reactive, ref } from 'vue';
import { SOCIAL_IDS, type SocialId } from '@/utils/socialApi';

export const isFacebookPath = (path: string): boolean => path.startsWith('/facebook');
export const isZaloPath = (path: string): boolean => path.startsWith('/zalo');
/** Nền tảng dùng bộ trang chung đang xem, rỗng = không phải */
export const socialOf = (path: string): SocialId | '' =>
  SOCIAL_IDS.find((id) => path === `/${id}` || path.startsWith(`/${id}/`)) || '';

export type PlatformTab = 'telegram' | 'facebook' | 'zalo' | SocialId;
export const platformOf = (path: string): PlatformTab =>
  isFacebookPath(path) ? 'facebook' : isZaloPath(path) ? 'zalo' : socialOf(path) || 'telegram';

/** Trang chung cho cả app, mở ra thì menu vẫn đứng ở nền tảng đang xem */
const NEUTRAL = ['/login', '/guide', '/settings', '/split', '/browser', '/pc-power'];
const PLATFORM_KEY = 'telehub_last_platform';
const saved = sessionStorage.getItem(PLATFORM_KEY) as PlatformTab | null;
const lastPlatform = ref<PlatformTab>(
  saved && ['telegram', 'facebook', 'zalo', ...SOCIAL_IDS].includes(saved) ? saved : 'telegram'
);
/** Nền tảng menu đang đứng */
export const currentPlatform = (path: string): PlatformTab =>
  NEUTRAL.includes(path) ? lastPlatform.value : platformOf(path);
/** Phần đầu đường dẫn, Telegram không có */
export const platformBase = (at: PlatformTab): string => (at === 'telegram' ? '' : `/${at}`);

/** Trang Cài đặt AI dùng chung, mỗi nền tảng một đường dẫn để menu vẫn đứng ở chỗ đang xem */
export const aiSettingsPath = (path: string): string =>
  `${platformBase(currentPlatform(path))}/ai-settings`;

/** Trang Khách hàng, Đơn hàng, Việc cần làm cũng dùng chung như vậy */
export const sharedPath = (path: string, page: 'customers' | 'orders' | 'todos'): string =>
  `${platformBase(currentPlatform(path))}/${page}`;

/** Trang Phản hồi AI của một nền tảng */
export const aiReplyPath = (tab: PlatformTab): string =>
  tab === 'telegram' ? '/ai-reply' : `/${tab}/ai`;

/** Trang đang xem gần nhất của mỗi nền tảng, để đổi tab qua lại không mất chỗ. */
export const lastPlatformPath = reactive<Record<PlatformTab, string>>({
  telegram: '/inbox',
  facebook: '/facebook',
  zalo: '/zalo/chat',
  instagram: '/instagram/chat',
  threads: '/threads/chat',
  whatsapp: '/whatsapp/chat',
});

export function rememberPlatformPath(path: string): void {
  if (NEUTRAL.includes(path)) return;
  lastPlatform.value = platformOf(path);
  sessionStorage.setItem(PLATFORM_KEY, lastPlatform.value);
  lastPlatformPath[lastPlatform.value] = path;
}
