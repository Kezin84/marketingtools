import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useFacebookStore } from '@/stores/facebook';
import { useInboxStore } from '@/stores/inbox';
import { useMessengerStore } from '@/stores/messenger';
import { useSocialStore } from '@/stores/social';
import { useSplitStore } from '@/stores/split';
import { useZaloChatStore } from '@/stores/zaloChat';
import { closeChatNotifications } from '@/utils/pwa';
import { SOCIAL_IDS, SOCIALS } from '@/utils/socialApi';

/**
 * Đang xem cuộc trò chuyện nào thì gỡ thông báo của nó khỏi điện thoại, để lần nhắn sau đếm lại từ đầu.
 * Mã thông báo phải khớp với worker (xem tag ở các chỗ gọi pushChat).
 */
export function useOpenChatNotifications(): void {
  const route = useRoute();
  const inbox = useInboxStore();
  const fb = useFacebookStore();
  const messenger = useMessengerStore();
  const zalo = useZaloChatStore();
  const split = useSplitStore();
  const socials = SOCIAL_IDS.map((id) => ({ id, store: useSocialStore(id) }));

  const visible = ref(!document.hidden);
  const onVisible = (): void => {
    visible.value = !document.hidden;
  };
  onMounted(() => document.addEventListener('visibilitychange', onVisible));
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible));

  const personal = (tag: string, open: { account: string; chat: string } | null): string =>
    open ? `${tag}_${open.account}_${open.chat}` : '';
  const tag = computed(() => {
    if (!visible.value) return '';
    const { path } = route;
    if (path === '/split') {
      const open = split.current;
      if (!open) return '';
      if (open.platform === 'telegram') return `${open.account}__${open.chat}`;
      if (open.platform === 'page') return `fb_${open.chat}`;
      if (open.platform === 'zalo') return personal('zalo', open);
      if (open.platform === 'messenger') return personal('fbm', open);
      return personal(SOCIALS[open.platform].alertTag, open);
    }
    if (path.startsWith('/inbox')) return inbox.activeConversationId || '';
    if (path === '/zalo/chat') return personal('zalo', zalo.active);
    if (path === '/facebook' || path === '/facebook/messages')
      return fb.activeId ? `fb_${fb.activeId}` : personal('fbm', messenger.active);
    const social = socials.find(({ id }) => path === `/${id}/chat`);
    return social ? personal(SOCIALS[social.id].alertTag, social.store.active) : '';
  });
  watch(tag, (now) => now && void closeChatNotifications(now), { immediate: true });
}
