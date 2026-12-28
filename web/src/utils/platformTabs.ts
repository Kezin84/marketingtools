import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useAccountsStore } from '@/stores/accounts';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useInboxStore } from '@/stores/inbox';
import { useMessengerStore } from '@/stores/messenger';
import { useSocialStore } from '@/stores/social';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { currentPlatform, lastPlatformPath, type PlatformTab } from '@/utils/platform';
import { SOCIAL_IDS, SOCIALS } from '@/utils/socialApi';
import { bookMode } from '@/utils/telegramBook';

interface Running {
  on: number;
  all: number;
  /** Chưa hỏi được worker thì chưa biết số */
  known: boolean;
}

/** Các nền tảng với số nick đang chạy và số chưa đọc, dùng cho menu máy tính lẫn điện thoại */
export function usePlatformTabs() {
  const route = useRoute();
  const accounts = useAccountsStore();
  const fb = useFacebookStore();
  const fbComments = useFacebookCommentsStore();
  const fbPersonal = useFacebookPersonalStore();
  const inbox = useInboxStore();
  const messenger = useMessengerStore();
  const zalo = useZaloStore();
  const zaloChat = useZaloChatStore();
  const socials = SOCIAL_IDS.map((id) => ({ id, store: useSocialStore(id) }));

  /** Trang đang bật cộng với nick cá nhân */
  const facebook = computed<Running>(() => {
    const pages = fb.enabledPages.length;
    const pagesOn = fb.status?.connected && !fb.status.needsReconnect ? pages : 0;
    const nicksOn = fbPersonal.accounts.filter(
      (a) =>
        a.status === 'live' &&
        !['logged_out', 'error'].includes(messenger.states[a.id]?.phase || '')
    ).length;
    return {
      on: pagesOn + nicksOn,
      all: pages + fbPersonal.accounts.length,
      known: fb.loadState === 'ready' || fbPersonal.loadState === 'ready',
    };
  });

  /** Số nick đang chạy trên tổng số. Worker tắt thì không nick nào chạy */
  function running({ on, all, known }: Running, unit: string) {
    if (!known || !accounts.workerChecked) {
      return {
        text: '–',
        hint: 'Đang hỏi điện thoại',
        on: 0,
        all,
        known: false,
        tone: 'text-slate-400',
      };
    }
    const now = accounts.isWorkerOnline ? on : 0;
    const off = accounts.isWorkerOnline ? '' : ', điện thoại không chạy';
    return {
      text: `${now}/${all}`,
      hint: all ? `${now}/${all} ${unit} đang chạy${off}` : `Chưa có ${unit} nào`,
      on: now,
      all,
      known: true,
      /** Chạy đủ thì xanh lá, có nick không chạy thì vàng */
      tone: !all ? 'text-slate-400' : now < all ? 'text-amber-400' : 'text-emerald-400',
    };
  }

  const tabs = computed(() => {
    const at = currentPlatform(route.path);
    const tab = (id: PlatformTab, label: string, run: Running, unread: number, unit = 'nick') => ({
      id,
      label,
      to: lastPlatformPath[id],
      active: at === id,
      running: running(run, unit),
      unread,
    });
    return [
      tab(
        'telegram',
        'Telegram',
        { on: accounts.onlineAccounts.length, all: accounts.accounts.length, known: true },
        inbox.totalUnread
      ),
      tab(
        'facebook',
        'Facebook',
        facebook.value,
        fb.waitingCount + fbComments.waitingCount + messenger.unreadCount,
        'Trang và nick'
      ),
      tab(
        'zalo',
        'Zalo',
        {
          on: Object.values(zaloChat.states).filter((s) => s.phase === 'connected').length,
          all: Math.max(zalo.accounts.length, zaloChat.enabledIds.length),
          known: zaloChat.loadState === 'ready',
        },
        zaloChat.unreadCount
      ),
      ...socials.map(({ id, store }) =>
        tab(
          id,
          SOCIALS[id].name,
          {
            on: Object.values(store.states).filter((s) => s.phase === 'connected').length,
            all: Math.max(store.accounts.length, store.enabledIds.length),
            known: store.loadState === 'ready',
          },
          store.unreadCount
        )
      ),
    ];
  });
  const active = computed(() => tabs.value.find((t) => t.active)!);
  const totalUnread = computed(() => tabs.value.reduce((sum, t) => sum + t.unread, 0));

  /** Chỉ có khi đang có chuyện */
  const trouble = computed(() => {
    // Tin Telegram đang đi thẳng từ điện thoại thì hết lượt Firebase không ảnh hưởng tới tin nhắn
    if (accounts.firestoreQuotaExceeded && bookMode.value !== 'direct') {
      return {
        text: 'Hết Quota Firebase',
        hint: 'Firebase Firestore đã hết hạn mức miễn phí ngày (RESOURCE_EXHAUSTED). Nâng cấp Blaze hoặc đợi 15:00 giờ VN để reset.',
        bad: true,
      };
    }
    if (!accounts.workerChecked || accounts.isWorkerOnline) return null;
    return {
      text: 'Điện thoại không chạy',
      hint: 'Không liên lạc được với điện thoại',
      bad: false,
    };
  });
  return { tabs, active, totalUnread, trouble };
}
