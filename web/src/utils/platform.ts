import { reactive } from 'vue';

export const isFacebookPath = (path: string): boolean => path.startsWith('/facebook');

/** Trang đang xem gần nhất của mỗi nền tảng, để đổi tab qua lại không mất chỗ. */
export const lastPlatformPath = reactive({ telegram: '/inbox', facebook: '/facebook' });

export function rememberPlatformPath(path: string): void {
  if (isFacebookPath(path)) lastPlatformPath.facebook = path;
  else if (path !== '/login') lastPlatformPath.telegram = path;
}
