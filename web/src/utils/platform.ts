import { reactive } from 'vue';

export const isFacebookPath = (path: string): boolean => path.startsWith('/facebook');
export const isZaloPath = (path: string): boolean => path.startsWith('/zalo');

/** Trang Cài đặt AI dùng chung, mỗi nền tảng một đường dẫn để menu vẫn đứng ở chỗ đang xem */
export const aiSettingsPath = (path: string): string =>
  `${isFacebookPath(path) ? '/facebook' : isZaloPath(path) ? '/zalo' : ''}/ai-settings`;

/** Trang đang xem gần nhất của mỗi nền tảng, để đổi tab qua lại không mất chỗ. */
export const lastPlatformPath = reactive({
  telegram: '/inbox',
  facebook: '/facebook',
  zalo: '/zalo/chat',
});

export function rememberPlatformPath(path: string): void {
  if (isFacebookPath(path)) lastPlatformPath.facebook = path;
  else if (isZaloPath(path)) lastPlatformPath.zalo = path;
  else if (path !== '/login') lastPlatformPath.telegram = path;
}
