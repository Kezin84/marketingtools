import { shallowReactive } from 'vue';
import { useRouter } from 'vue-router';
import { useFacebookStore } from '@/stores/facebook';
import { useInboxStore } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useChatPlatform } from '@/utils/chatPlatform';
import { crmChatRoute, crmConvId, type CrmPlatform } from '@/utils/crmTarget';
import { useFacebookInbox } from '@/utils/facebookInbox';
import { revealChat } from '@/utils/revealChat';

export interface ChatPlace {
  platform: CrmPlatform;
  account: string;
  chat: string;
}

/** Chữ điền sẵn cho cuộc Telegram sắp mở, khung chat lấy xong thì xoá */
export const telegramDrafts = shallowReactive(new Map<string, string>());
/** Tin cần nhảy tới trong ô của trang chia màn hình */
export const paneJumps = shallowReactive(new Map<string, number>());

/**
 * Mở đúng cuộc trò chuyện, cột nick và cột tin nhắn nhảy tới theo.
 * Không có cột nick (điện thoại, hoặc đã ẩn) thì đang lọc nick khác mới trả về tất cả nick.
 */
export function useOpenChat(): (r: ChatPlace) => void {
  const router = useRouter();
  const fb = useFacebookStore();
  const inbox = useInboxStore();
  const layout = useLayoutStore();
  const mobile = useMobileAccountStore();
  const messenger = useChatPlatform('messenger').store;
  const { scope } = useFacebookInbox();

  return (r) => {
    const id = crmConvId(r.platform, r.account, r.chat);
    layout.boardOpen = false;
    const railShown = layout.isDesktop && !layout.accountRailHidden;
    const pick = (now: string, own: string): string => (railShown || now === own ? own : 'all');
    revealChat(r);
    if (r.platform === 'telegram') {
      const nick = pick(mobile.inboxAccountId, r.account);
      if (nick !== mobile.inboxAccountId) mobile.pickInboxAccount(nick);
      inbox.selectConversation(id);
      void router.push({ path: '/inbox', query: { conv: id } });
      return;
    }
    if (r.platform === 'page') {
      scope.value = pick(scope.value, `page:${r.account}`);
      messenger.select(null);
      fb.select(r.chat);
      void router.push('/facebook');
      return;
    }
    if (r.platform === 'messenger') {
      scope.value = pick(scope.value, `nick:${r.account}`);
    } else {
      const { store } = useChatPlatform(r.platform);
      store.selectedAccount = pick(store.selectedAccount, r.account);
    }
    void router.push(crmChatRoute({ convId: id, accountId: r.account, chatId: r.chat }));
  };
}
