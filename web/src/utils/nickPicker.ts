import { computed, type Component } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, Layers, Repeat, Send } from 'lucide-vue-next';
import { useAccountsStore } from '@/stores/accounts';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useFacebookStore } from '@/stores/facebook';
import { useInboxStore } from '@/stores/inbox';
import { useMessengerStore } from '@/stores/messenger';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useSchedulesStore } from '@/stores/schedules';
import type { AccountDoc } from '@/types';
import { useChatNicks } from '@/utils/chatNicks';
import { useChatPlatform } from '@/utils/chatPlatform';
import { facebookPagePicture } from '@/utils/facebookApi';
import { useFacebookInbox } from '@/utils/facebookInbox';
import { phaseNickState, telegramNickState, type NickState } from '@/utils/nickState';
import { pagePicker } from '@/utils/pagePicker';
import { currentPlatform, platformBase } from '@/utils/platform';
import { SOCIALS, type SocialId } from '@/utils/socialApi';

export interface PickRow extends NickState {
  id: string;
  name: string;
  count: number;
  /** Tiêu đề nhóm, dòng đầu mỗi nhóm mới hiện */
  section?: string;
  /** Nick Telegram thì lấy ảnh theo nick, còn lại dùng `src` */
  acc?: AccountDoc;
  src?: string;
}
export interface Picker {
  title: string;
  sub: string;
  /** Dòng đầu: tất cả nick, hoặc mục riêng của trang đang mở */
  top?: { id: string; name: string; short: string; sub: string; count: number; icon: Component };
  picked: string;
  rows: PickRow[];
  /** Trang thêm nick */
  addTo: string;
  pick(id: string): void;
}

/** Nút Nick ở thanh dưới điện thoại: đang ở nền tảng nào thì chọn nick của nền tảng đó. */
export function useNickPicker() {
  const route = useRoute();
  const router = useRouter();
  const accounts = useAccountsStore();
  const bulkDm = useBulkDmStore();
  const fb = useFacebookStore();
  const inbox = useInboxStore();
  const messenger = useMessengerStore();
  const mobile = useMobileAccountStore();
  const schedules = useSchedulesStore();
  const { scope } = useFacebookInbox();
  const messengerPlatform = useChatPlatform('messenger');
  const chatOf = (id: 'zalo' | SocialId) => ({
    store: useChatPlatform(id).store,
    nicks: useChatNicks(id),
  });
  const chatNicks: Record<'zalo' | SocialId, ReturnType<typeof chatOf>> = {
    zalo: chatOf('zalo'),
    instagram: chatOf('instagram'),
    threads: chatOf('threads'),
    whatsapp: chatOf('whatsapp'),
  };

  /** Chọn nick ở trang khác thì mở luôn tin nhắn của nick đó */
  const openChat = (path: string): void => {
    if (route.path !== path) void router.push(path);
  };

  const allNicks = (n: number, count: number) => ({
    id: 'all',
    name: 'Tất cả nick',
    short: 'Nick',
    sub: `${n} nick`,
    count,
    icon: Layers,
  });

  /** Telegram: Chào khách, Đăng bài, Lịch hẹn mỗi trang nhớ nick riêng */
  const telegram = computed<Picker>(() => {
    const page = ['/outreach', '/composer', '/scheduler'].find((p) => route.path.startsWith(p));
    const base = {
      rows: [] as PickRow[],
      addTo: '/accounts',
    };
    const rows = (counts: Record<string, number>): PickRow[] =>
      accounts.orderedAccounts.map((acc) => ({
        ...telegramNickState(acc),
        id: acc.id,
        name: acc.nick,
        count: counts[acc.id] || 0,
        acc,
      }));
    if (page === '/outreach') {
      return {
        ...base,
        title: 'Chọn nick để nhắn',
        sub: `${bulkDm.runningCount} đợt đang chạy`,
        top: {
          id: '__multi__',
          name: 'Tổng quan & Đa nick',
          short: 'Đa nick',
          sub: 'Xem mọi đợt hoặc chia một danh sách cho nhiều nick',
          count: bulkDm.runningCount,
          icon: Send,
        },
        picked: mobile.outreachAccountId || '__multi__',
        rows: rows(bulkDm.runningCountByAccount),
        pick: (id) => mobile.pickOutreachAccount(id),
      };
    }
    if (page === '/composer') {
      return {
        ...base,
        title: 'Chọn nick để đăng bài',
        sub: `Đã chọn ${mobile.composerTargetCountTotal} nhóm đích`,
        top: {
          id: '__selected__',
          name: 'Đích đã chọn',
          short: 'Đã chọn',
          sub: 'Xem mọi nhóm, kênh đã chọn',
          count: mobile.composerTargetCountTotal,
          icon: Check,
        },
        picked: mobile.composerAccountId,
        rows: rows(mobile.composerTargetCountByAccount),
        pick: (id) => mobile.pickComposerAccount(id),
      };
    }
    if (page === '/scheduler') {
      return {
        ...base,
        title: 'Chọn nick để xem lịch',
        sub: `${accounts.onlineAccounts.length}/${accounts.orderedAccounts.length} nick đang chạy`,
        top: {
          id: 'all',
          name: 'Tất cả lịch lặp',
          short: 'Lịch lặp',
          sub: 'Lịch đăng hàng ngày, hàng tuần, nhiều nhóm',
          count: schedules.campaigns.length,
          icon: Repeat,
        },
        picked: mobile.schedulerAccountId,
        rows: rows(
          Object.fromEntries(
            Object.entries(accounts.nativeScheduledByAccount).map(([id, list]) => [id, list.length])
          )
        ),
        pick: (id) =>
          id === 'all'
            ? mobile.pickSchedulerAccount('all', 'recurring')
            : mobile.pickSchedulerAccount(id),
      };
    }
    return {
      ...base,
      title: 'Chọn nick Telegram',
      sub: `${accounts.onlineAccounts.length}/${accounts.orderedAccounts.length} nick đang chạy`,
      top: allNicks(accounts.orderedAccounts.length, inbox.totalUnread),
      picked: mobile.inboxAccountId || 'all',
      rows: rows(inbox.unreadByAccount),
      pick: (id) => {
        mobile.pickInboxAccount(id);
        openChat('/inbox');
      },
    };
  });

  const facebook = computed<Picker>(() => ({
    title: 'Chọn Trang hoặc nick',
    sub: 'Để xem tin nhắn',
    top: {
      ...allNicks(0, fb.waitingCount + messenger.unreadCount),
      name: 'Tất cả Trang và nick',
      sub: `${fb.enabledPages.length} Trang · ${messenger.enabledIds.length} nick`,
    },
    picked: scope.value,
    addTo: '/facebook/pages',
    rows: [
      ...messenger.enabledIds.map((id) => {
        const state = phaseNickState(messenger.states[id].phase);
        return {
          ...state,
          sub: state.off ? state.sub : `Nick · ${state.sub}`,
          id: `nick:${id}`,
          name: messenger.nickName(id),
          count: messenger.unreadByAccount[id] || 0,
          src: messengerPlatform.nickAvatar(id),
        };
      }),
      ...fb.enabledPages.map((p) => {
        const off = Boolean(fb.pageErrors[p.id]);
        return {
          id: `page:${p.id}`,
          name: p.name,
          live: !off,
          off,
          sub: off ? 'Đang lỗi' : 'Trang · Đang nhận tin',
          count: fb.waitingByPage[p.id] || 0,
          src: facebookPagePicture(p.id),
        };
      }),
    ],
    pick: (id) => {
      scope.value = id;
      openChat('/facebook');
    },
  }));

  return computed<Picker>(() => {
    if (pagePicker.value) return pagePicker.value();
    const at = currentPlatform(route.path);
    if (at === 'telegram') return telegram.value;
    if (at === 'facebook') return facebook.value;
    const { store, nicks } = chatNicks[at];
    const list = nicks.value;
    return {
      title: `Chọn nick ${at === 'zalo' ? 'Zalo' : SOCIALS[at].name}`,
      sub: `${list.filter((n) => n.phase === 'connected').length}/${list.length} nick đang chạy`,
      top: allNicks(list.length, store.unreadCount),
      picked: store.selectedAccount,
      addTo: platformBase(at),
      rows: list.map((n) => ({
        ...phaseNickState(n.phase),
        id: n.id,
        name: n.name,
        count: n.unread,
        src: n.avatarUrl,
      })),
      pick: (id) => {
        store.selectedAccount = id;
        openChat(`${platformBase(at)}/chat`);
      },
    };
  });
}
