import { computed } from 'vue';
import { useChatPlatform } from '@/utils/chatPlatform';
import type { MessengerPhase } from '@/utils/messengerApi';
import type { SocialId } from '@/utils/socialApi';

export interface ChatNick {
  id: string;
  name: string;
  avatarUrl: string;
  unread: number;
  phase: MessengerPhase;
}

/** Các nick đang nhận tin của một nền tảng, dùng cho cột nick và bảng chọn nick */
export function useChatNicks(id: 'zalo' | SocialId) {
  const platform = useChatPlatform(id);
  const chat = platform.store;
  return computed<ChatNick[]>(() =>
    chat.enabledIds.map((nick) => ({
      id: nick,
      name: chat.nickName(nick),
      avatarUrl: platform.nickAvatar(nick),
      unread: chat.unreadByAccount[nick] || 0,
      phase: chat.states[nick].phase,
    }))
  );
}
