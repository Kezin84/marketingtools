import { useAuthStore } from '@/stores/auth';
import { useMessengerStore } from '@/stores/messenger';
import { useZaloChatStore } from '@/stores/zaloChat';
import { messengerMediaUrl } from '@/utils/messengerApi';

export type ChatPlatformId = 'messenger' | 'zalo';

/** Những chỗ khung chat của Messenger và Zalo khác nhau. */
export function useChatPlatform(id: ChatPlatformId) {
  if (id === 'zalo') {
    return {
      name: 'Zalo',
      service: 'Zalo',
      stranger: 'Người dùng Zalo',
      /** Đúng bộ cảm xúc mặc định của Zalo */
      reactions: ['❤️', '👍', '😆', '😮', '😢', '😡'],
      store: useZaloChatStore(),
      // Zalo đưa sẵn đường dẫn mở thẳng được
      mediaUrl: (_account: string, uri?: string, _name?: string): string => uri || '',
    };
  }
  const auth = useAuthStore();
  return {
    name: 'Messenger',
    service: 'Facebook',
    stranger: 'Người dùng Facebook',
    /** Đúng bộ cảm xúc mặc định của Messenger */
    reactions: ['❤️', '😆', '😮', '😢', '😡', '👍', '👎'],
    store: useMessengerStore(),
    mediaUrl: (account: string, uri?: string, name?: string): string =>
      messengerMediaUrl(account, uri, auth.idToken || '', name),
  };
}
