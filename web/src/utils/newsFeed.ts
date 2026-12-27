import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useInboxStore } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useChatPlatform, type ChatPlatformId } from '@/utils/chatPlatform';
import { dispatchWorkerCommand } from '@/utils/commands';
import { crmChatRoute, crmConvId, type CrmPlatform } from '@/utils/crmTarget';
import { useFacebookInbox } from '@/utils/facebookInbox';
import { messengerPreview } from '@/utils/messengerApi';
import { plainName } from '@/utils/plainName';
import type { PlatformTab } from '@/utils/platform';
import { revealChat } from '@/utils/revealChat';
import { SOCIAL_IDS } from '@/utils/socialApi';

/** Một cuộc trò chuyện trong bảng tin mới, nền tảng nào cũng quy về dạng này */
export interface NewsRow {
  id: string;
  platform: CrmPlatform;
  account: string;
  chat: string;
  name: string;
  nick: string;
  text: string;
  /** Người gửi trong nhóm */
  sender: string;
  group: boolean;
  at: number;
  /** Rỗng = đã đọc, "•" = có tin nhưng không rõ số */
  count: string;
  src?: string;
  faces?: string[];
  /** Ảnh Telegram lấy theo nick và màu */
  telegram?: { hasPhoto: boolean; color: string };
}
export type NewsTab = 'unread' | 'recent';

/** Mục Gần đây: máy tính mỗi ô cuộn riêng, điện thoại xếp dọc nên lấy ít cho khỏi dài */
const RECENT_MAX = { desktop: 30, phone: 6 };
const num = (n: number): string => (n > 99 ? '99+' : n > 0 ? String(n) : '');

/** Gom tin mới của mọi nền tảng, lấy từ dữ liệu app đang tải sẵn. Nhóm đã tắt thông báo thì bỏ qua. */
export function useNewsFeed(tab: () => NewsTab) {
  const router = useRouter();
  const comments = useFacebookCommentsStore();
  const fb = useFacebookStore();
  const inbox = useInboxStore();
  const layout = useLayoutStore();
  const mobile = useMobileAccountStore();
  const { scope } = useFacebookInbox();
  const chats = Object.fromEntries(
    (['messenger', 'zalo', ...SOCIAL_IDS] as ChatPlatformId[]).map((id) => [
      id,
      useChatPlatform(id),
    ])
  ) as Record<ChatPlatformId, ReturnType<typeof useChatPlatform>>;

  const telegram = (): NewsRow[] =>
    (tab() === 'unread' ? inbox.unreadConversations : inbox.conversations)
      .filter(
        (c) =>
          inbox.shouldCountUnread(c) && (tab() === 'unread' ? c.unreadCount > 0 : !c.lastMessageOut)
      )
      .map((c) => ({
        id: c.id,
        platform: 'telegram',
        account: c.accountId,
        chat: c.chatId,
        name: c.chatTitle,
        nick: plainName(c.accountNick || ''),
        text: c.lastMessageText || '...',
        sender: c.chatType === 'private' || c.lastMessageOut ? '' : c.lastMessageSender || '',
        group: c.chatType !== 'private',
        at: c.lastMessageAt || 0,
        count: num(c.unreadCount || 0),
        telegram: { hasPhoto: c.hasPhoto !== false, color: c.accountColor },
      }));

  const pages = (): NewsRow[] =>
    fb.allConversations
      .filter(
        (c) =>
          !fb.isMuted(c) &&
          (tab() === 'unread'
            ? fb.isWaiting(c) && fb.isUnseen(c)
            : c.lastFromCustomer && !fb.flagsFor(c).archived && !fb.flagsFor(c).spam)
      )
      .map((c) => ({
        id: crmConvId('page', c.pageId, c.id),
        platform: 'page',
        account: c.pageId,
        chat: c.id,
        name: c.customerName,
        nick: plainName(c.pageName),
        text: c.lastText,
        sender: '',
        group: false,
        at: c.updatedAt,
        count: fb.isUnseen(c) ? fb.waitingLabel(c) || '•' : '',
        src: fb.avatars[c.customerId],
      }));

  const personal = (id: ChatPlatformId): NewsRow[] => {
    const p = chats[id];
    return p.store.rows
      .filter(
        (r) =>
          !r.muted &&
          !r.hidden &&
          (tab() === 'unread'
            ? r.unread > 0
            : !r.blocked && !r.last.mine && r.last.kind !== 'notice')
      )
      .map((r) => ({
        id: crmConvId(id, r.account, r.id),
        platform: id,
        account: r.account,
        chat: r.id,
        name: r.name,
        nick: plainName(r.accountName),
        text: messengerPreview(r.last),
        sender: r.dm || r.last.mine ? '' : r.last.senderName || '',
        group: !r.dm,
        at: r.last.ts,
        count: num(r.unread),
        src: p.mediaUrl(r.account, r.avatar),
        faces: p.faces(r),
      }));
  };

  const rows = computed(() => {
    const top = (list: NewsRow[]): NewsRow[] => {
      const sorted = list.sort((a, b) => b.at - a.at);
      return tab() === 'recent'
        ? sorted.slice(0, RECENT_MAX[layout.isDesktop ? 'desktop' : 'phone'])
        : sorted;
    };
    return {
      telegram: top(telegram()),
      facebook: top([...pages(), ...personal('messenger')]),
      zalo: top(personal('zalo')),
      ...Object.fromEntries(SOCIAL_IDS.map((id) => [id, top(personal(id))])),
    } as Record<PlatformTab, NewsRow[]>;
  });

  /**
   * Mở đúng cuộc trò chuyện, cột nick và cột tin nhắn nhảy tới theo.
   * Không có cột nick (điện thoại, hoặc đã ẩn) thì đang lọc nick khác mới trả về tất cả nick.
   */
  function open(r: NewsRow): void {
    layout.boardOpen = false;
    const railShown = layout.isDesktop && !layout.accountRailHidden;
    const pick = (now: string, own: string): string => (railShown || now === own ? own : 'all');
    revealChat(r);
    if (r.platform === 'telegram') {
      const nick = pick(mobile.inboxAccountId, r.account);
      if (nick !== mobile.inboxAccountId) mobile.pickInboxAccount(nick);
      inbox.selectConversation(r.id);
      void router.push({ path: '/inbox', query: { conv: r.id } });
      return;
    }
    if (r.platform === 'page') {
      scope.value = pick(scope.value, `page:${r.account}`);
      chats.messenger.store.select(null);
      fb.select(r.chat);
      void router.push('/facebook');
      return;
    }
    if (r.platform === 'messenger') {
      scope.value = pick(scope.value, `nick:${r.account}`);
    } else {
      const { store } = chats[r.platform];
      store.selectedAccount = pick(store.selectedAccount, r.account);
    }
    void router.push(crmChatRoute({ convId: r.id, accountId: r.account, chatId: r.chat }));
  }

  /** Chỉ xoá số trên SUPER SONAI, không báo "đã xem" cho ai. Trả về số chỗ chưa xoá được */
  async function clearAll(): Promise<number> {
    const jobs: Array<() => Promise<unknown>> = [
      ...fb.allConversations
        .filter((c) => fb.isWaiting(c) && fb.isUnseen(c) && !fb.isMuted(c))
        .map((c) => () => fb.markRead(c, true)),
      ...Object.values(chats).flatMap(({ store }) =>
        store.rows
          .filter((r) => r.unread > 0 && !r.muted && !r.hidden)
          .map((r) => () => store.clearUnread(r, true))
      ),
    ];
    if (inbox.totalUnread > 0) {
      jobs.push(() =>
        dispatchWorkerCommand('mark_all_read', {
          accountId: 'all',
          folder: 'main',
          syncTelegram: false,
        }).then(
          () => true,
          () => false
        )
      );
      inbox.dropKeptUnread();
    }
    let failed = 0;
    // Vài lệnh một lúc, đừng dồn hết vào điện thoại
    const next = async (): Promise<void> => {
      for (let job = jobs.shift(); job; job = jobs.shift()) if (!(await job())) failed++;
    };
    await Promise.all([next(), next(), next(), next()]);
    return failed;
  }

  return { rows, comments, open, clearAll };
}
