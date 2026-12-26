import { useAuthStore } from '@/stores/auth';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useSocialStore } from '@/stores/social';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { facebookPersonalAvatarUrl } from '@/utils/facebookApi';
import { inboxMediaUrl } from '@/utils/messengerApi';
import { socialInboxBase, SOCIALS, type SocialId } from '@/utils/socialApi';

/** Ảnh ghép cho nhóm chưa đặt ảnh */
const facesWith =
  (mediaUrl: (account: string, uri?: string) => string) =>
  (row: { account: string; faces?: string[] }): string[] =>
    (row.faces || []).map((uri) => mediaUrl(row.account, uri));

export type ChatPlatformId = 'messenger' | 'zalo' | SocialId;

/** Những chỗ khung chat của từng nền tảng khác nhau. */
export function useChatPlatform(id: ChatPlatformId) {
  if (id === 'zalo') {
    const zalo = useZaloStore();
    return {
      name: 'Zalo',
      service: 'Zalo',
      stranger: 'Người dùng Zalo',
      /** Đúng bộ cảm xúc mặc định của Zalo */
      reactions: ['❤️', '👍', '😆', '😮', '😢', '😡'],
      /** Loại tệp gửi được, rỗng = mọi loại, null = chỉ gửi được chữ */
      accept: '' as string | null,
      store: useZaloChatStore(),
      // Zalo đưa sẵn đường dẫn mở thẳng được
      mediaUrl: (_account: string, uri?: string, _name?: string): string => uri || '',
      faces: facesWith((_account, uri) => uri || ''),
      /** Ảnh của chính nick */
      nickAvatar: (account: string): string =>
        zalo.accounts.find((a) => a.id === account)?.avatarUrl || '',
    };
  }
  const auth = useAuthStore();
  if (id === 'messenger') {
    const personal = useFacebookPersonalStore();
    return {
      name: 'Messenger',
      service: 'Facebook',
      stranger: 'Người dùng Facebook',
      /** Đúng bộ cảm xúc mặc định của Messenger */
      reactions: ['❤️', '😆', '😮', '😢', '😡', '👍', '👎'],
      accept: '' as string | null,
      store: useMessengerStore(),
      mediaUrl: (account: string, uri?: string, name?: string): string =>
        inboxMediaUrl(account, uri, auth.idToken || '', name),
      faces: facesWith((account, uri) => inboxMediaUrl(account, uri, auth.idToken || '')),
      nickAvatar: (account: string): string =>
        personal.accounts.find((a) => a.id === account)?.hasAvatar
          ? facebookPersonalAvatarUrl(account, auth.idToken || '')
          : '',
    };
  }
  const info = SOCIALS[id];
  const store = useSocialStore(id);
  const mediaUrl = (account: string, uri?: string, name?: string): string =>
    inboxMediaUrl(account, uri, auth.idToken || '', name, socialInboxBase(id));
  return {
    name: info.name,
    service: info.name,
    stranger: `Người dùng ${info.name}`,
    reactions: info.reactions,
    accept: info.accept,
    store,
    mediaUrl,
    faces: facesWith(mediaUrl),
    nickAvatar: (account: string): string =>
      mediaUrl(account, store.accounts.find((a) => a.id === account)?.avatar),
  };
}
