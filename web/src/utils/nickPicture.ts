import type { AiPlatform } from '@/utils/aiApi';
import { useChatPlatform } from '@/utils/chatPlatform';
import { facebookPagePicture } from '@/utils/facebookApi';

/** Đường dẫn ảnh đại diện của một nick, trừ Telegram (ảnh lấy theo tài khoản). */
export const nickPicture = (platform: Exclude<AiPlatform, 'telegram'>, id: string): string =>
  platform === 'page' ? facebookPagePicture(id) : useChatPlatform(platform).nickAvatar(id);
