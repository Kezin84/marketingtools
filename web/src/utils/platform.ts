import { reactive } from 'vue';
import { SOCIAL_IDS, type SocialId } from '@/utils/socialApi';

export const isFacebookPath = (path: string): boolean => path.startsWith('/facebook');
export const isZaloPath = (path: string): boolean => path.startsWith('/zalo');
/** Nền tảng dùng bộ trang chung đang xem, rỗng = không phải */
export const socialOf = (path: string): SocialId | '' =>
  SOCIAL_IDS.find((id) => path === `/${id}` || path.startsWith(`/${id}/`)) || '';

export type PlatformTab = 'telegram' | 'facebook' | 'zalo' | SocialId;
export const platformOf = (path: string): PlatformTab =>
  isFacebookPath(path) ? 'facebook' : isZaloPath(path) ? 'zalo' : socialOf(path) || 'telegram';

/** Trang Cài đặt AI dùng chung, mỗi nền tảng một đường dẫn để menu vẫn đứng ở chỗ đang xem */
export const aiSettingsPath = (path: string): string => {
  const at = platformOf(path);
  return `${at === 'telegram' ? '' : `/${at}`}/ai-settings`;
};

/** Trang Khách hàng và Đơn hàng cũng dùng chung như vậy */
export const sharedPath = (path: string, page: 'customers' | 'orders'): string => {
  const at = platformOf(path);
  return `${at === 'telegram' ? '' : `/${at}`}/${page}`;
};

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
  // Trang Hướng dẫn mở được từ mọi nền tảng nên không tính là chỗ đang xem
  if (path !== '/login' && path !== '/guide') lastPlatformPath[platformOf(path)] = path;
}
