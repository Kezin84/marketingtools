<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  BookOpen,
  Bot,
  CalendarClock,
  Check,
  ClipboardList,
  Contact,
  Flag,
  Heart,
  Inbox,
  Layers,
  LayoutGrid,
  MessageCircle,
  MessageSquareHeart,
  GalleryVerticalEnd,
  PenSquare,
  Radar,
  Repeat,
  ScanSearch,
  Send,
  Settings,
  Share2,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  UserPlus,
  UserRound,
  Users,
  Workflow,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import PlatformTabs from '@/components/layout/PlatformTabs.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useCrmStore } from '@/stores/crm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useInboxStore } from '@/stores/inbox';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useMonitorStore } from '@/stores/monitor';
import { useOrdersStore } from '@/stores/orders';
import { usePlaybooksStore } from '@/stores/playbooks';
import { useSchedulesStore } from '@/stores/schedules';
import { useSeedingStore } from '@/stores/seeding';
import { useStoriesStore } from '@/stores/stories';
import { useAiReplyStore } from '@/stores/aiReply';
import { useSocialStore } from '@/stores/social';
import { useZaloChatStore } from '@/stores/zaloChat';
import { isFacebookPath, isZaloPath, sharedPath, socialOf } from '@/utils/platform';
import { SOCIALS } from '@/utils/socialApi';

const route = useRoute();
const router = useRouter();
const accountsStore = useAccountsStore();
const bulkDmStore = useBulkDmStore();
const crmStore = useCrmStore();
const facebookStore = useFacebookStore();
const facebookBump = useFacebookBumpStore();
const facebookComments = useFacebookCommentsStore();
const facebookPersonal = useFacebookPersonalStore();
const messengerStore = useMessengerStore();
const zaloChat = useZaloChatStore();
const aiReply = useAiReplyStore();
const inboxStore = useInboxStore();
const monitorStore = useMonitorStore();
const ordersStore = useOrdersStore();
const playbooksStore = usePlaybooksStore();
const schedulesStore = useSchedulesStore();
const seedingStore = useSeedingStore();
const storiesStore = useStoriesStore();
const mobileAcc = useMobileAccountStore();

const moreSheetOpen = ref(false);
const onFacebook = computed(() => isFacebookPath(route.path));
const onZalo = computed(() => isZaloPath(route.path));

const facebookNavItems = computed(() => [
  {
    to: '/facebook',
    label: 'Hộp thư',
    icon: Inbox,
    badge: facebookStore.waitingCount + messengerStore.unreadCount,
    badgeClass: 'bg-red-500 text-white',
  },
  {
    to: '/facebook/comments',
    label: 'Bình luận',
    icon: MessageCircle,
    badge: facebookComments.waitingCount,
    badgeClass: 'bg-red-500 text-white',
  },
  { to: '/facebook/posts', label: 'Đăng bài', icon: PenSquare, badge: 0, badgeClass: '' },
  { to: '/facebook/stories', label: 'Story', icon: GalleryVerticalEnd, badge: 0, badgeClass: '' },
  { to: '/facebook/auto-reply', label: 'Tự rep', icon: MessageSquareHeart, badge: 0, badgeClass: '' },
]);

const zaloNavItems = computed(() => [
  { to: '/zalo/chat', label: 'Tin nhắn', icon: Inbox, badge: zaloChat.unreadCount },
  { to: '/zalo/customers', label: 'Khách', icon: Contact, badge: crmStore.dueCount },
  { to: '/zalo/posts', label: 'Đăng', icon: PenSquare, badge: 0 },
  { to: '/zalo/groups', label: 'Nhóm', icon: ScanSearch, badge: 0 },
  { to: '/zalo/auto-reply', label: 'Tự rep', icon: MessageSquareHeart, badge: 0 },
]);

/** Instagram, Threads, WhatsApp có cùng bộ trang */
const social = computed(() => socialOf(route.path));
const socialNavItems = computed(() => {
  const id = social.value;
  if (!id) return [];
  return [
    { to: `/${id}/chat`, label: 'Tin nhắn', icon: Inbox, badge: useSocialStore(id).unreadCount },
    { to: `/${id}/customers`, label: 'Khách', icon: Contact, badge: crmStore.dueCount },
    { to: `/${id}/outreach`, label: 'Chào', icon: Send, badge: 0 },
    { to: `/${id}/auto-reply`, label: 'Tự rep', icon: MessageSquareHeart, badge: 0 },
    { to: `/${id}/ai`, label: 'AI', icon: Bot, badge: aiReply.draftCount(id) },
  ];
});
/** Thanh dưới của các nền tảng ngoài Telegram: 5 mục hay dùng, còn lại nằm trong Thêm */
const tabNav = computed(() => {
  if (onFacebook.value) return { items: facebookNavItems.value, on: 'text-blue-300' };
  if (onZalo.value) return { items: zaloNavItems.value, on: 'text-cyan-300' };
  if (!social.value) return null;
  return {
    items: socialNavItems.value,
    on: social.value === 'whatsapp' ? 'text-green-300' : 'text-pink-300',
  };
});

/** Mục giống nhau ở mọi nền tảng */
const sharedMoreItems = computed(() => ({
  customers: {
    to: sharedPath(route.path, 'customers'),
    label: 'Khách hàng',
    desc: 'Khách đang ở bước nào, hôm nay cần nhắn ai',
    icon: Contact,
    badge: crmStore.dueCount || null,
    badgeColor: 'bg-red-500 text-white',
    statusDot: '',
  },
  orders: {
    to: sharedPath(route.path, 'orders'),
    label: 'Đơn hàng',
    desc: 'Hỏi NCC rồi báo lại khách',
    icon: ClipboardList,
    badge: ordersStore.todoCount || null,
    badgeColor: 'bg-red-500 text-white',
    statusDot: '',
  },
}));
const more = (to: string, label: string, desc: string, icon: typeof Inbox, badge = 0) => ({
  to,
  label,
  desc,
  icon,
  badge: badge || null,
  badgeColor: 'bg-red-500 text-white',
  statusDot: '',
});
const zaloMoreItems = computed(() => [
  sharedMoreItems.value.orders,
  more('/zalo/outreach', 'Chào khách', 'Nhắn lời chào cho cả danh sách', Send),
  more('/zalo/friends', 'Kết bạn', 'Kết bạn theo số điện thoại', UserPlus),
  more('/zalo/ai', 'Phản hồi AI', 'AI soạn hoặc tự trả lời khách', Bot, aiReply.draftCount('zalo')),
  more('/zalo/ai-settings', 'Cài đặt AI', 'Model, khóa API và số token còn lại', SlidersHorizontal),
  more('/zalo', 'Nick Zalo', 'Thêm nick, đăng nhập lại, proxy', UserRound),
]);
const socialMoreItems = computed(() => {
  const id = social.value;
  if (!id) return [];
  return [
    sharedMoreItems.value.orders,
    more(`/${id}/ai-settings`, 'Cài đặt AI', 'Model, khóa API và số token còn lại', SlidersHorizontal),
    more(`/${id}`, `Nick ${SOCIALS[id].name}`, 'Thêm nick, đăng nhập lại, proxy', UserRound),
  ];
});

type SwitcherContext = 'inbox' | 'outreach' | 'composer' | 'scheduler' | 'other';

const currentContext = computed<SwitcherContext>(() => {
  if (route.path.startsWith('/inbox')) return 'inbox';
  if (route.path.startsWith('/outreach')) return 'outreach';
  if (route.path.startsWith('/composer')) return 'composer';
  if (route.path.startsWith('/scheduler')) return 'scheduler';
  return 'other';
});

const activeAccountId = computed<string>(() => {
  if (currentContext.value === 'outreach') return mobileAcc.outreachAccountId || '__multi__';
  if (currentContext.value === 'composer') return mobileAcc.composerAccountId;
  if (currentContext.value === 'scheduler') return mobileAcc.schedulerAccountId;
  return mobileAcc.inboxAccountId || 'all';
});

const activeAccount = computed(() => {
  const id = activeAccountId.value;
  if (!id || id === 'all' || id === '__selected__' || id === '__multi__') return null;
  return accountsStore.getAccountById(id) || null;
});

const nativeCountByAccount = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {};
  for (const [accId, list] of Object.entries(accountsStore.nativeScheduledByAccount)) {
    map[accId] = list.length;
  }
  return map;
});

const switcherLabel = computed(() => {
  if (activeAccount.value) return activeAccount.value.nick;
  if (currentContext.value === 'outreach') return 'Đa nick';
  if (currentContext.value === 'composer') return 'Đã chọn';
  if (currentContext.value === 'scheduler') return 'Lịch lặp';
  return 'Tất cả';
});

const switcherBadge = computed<number | null>(() => {
  const id = activeAccountId.value;
  if (currentContext.value === 'outreach') {
    if (!id || id === '__multi__') return bulkDmStore.runningCount || null;
    return bulkDmStore.runningCountByAccount[id] || null;
  }
  if (currentContext.value === 'composer') {
    if (id === '__selected__') return mobileAcc.composerTargetCountTotal || null;
    return id ? mobileAcc.composerTargetCountByAccount[id] || null : null;
  }
  if (currentContext.value === 'scheduler') {
    if (id === 'all') return schedulesStore.campaigns.length || null;
    return id ? nativeCountByAccount.value[id] || null : null;
  }
  if (!id || id === 'all') return inboxStore.totalUnread || null;
  return inboxStore.unreadByAccount[id] || null;
});

const switcherBadgeColor = computed(() => {
  if (currentContext.value === 'outreach') return 'bg-emerald-500';
  if (currentContext.value === 'composer') return 'bg-sky-500';
  if (currentContext.value === 'scheduler') {
    return activeAccountId.value === 'all' ? 'bg-emerald-500' : 'bg-sky-500';
  }
  return 'bg-red-500';
});

const sheetTitle = computed(() => {
  if (currentContext.value === 'outreach') return 'Chọn tài khoản · Chào khách DM';
  if (currentContext.value === 'composer') return 'Chọn tài khoản · Soạn bài';
  if (currentContext.value === 'scheduler') return 'Chọn tài khoản · Lịch hẹn';
  if (currentContext.value === 'inbox') return 'Chọn tài khoản · Hộp thư';
  return 'Chuyển nhanh tài khoản';
});

const sheetSubtitle = computed(() => {
  if (currentContext.value === 'outreach') {
    return `${bulkDmStore.runningCount} chiến dịch đang chạy · ${accountsStore.onlineAccounts.length}/${accountsStore.orderedAccounts.length} nick online`;
  }
  if (currentContext.value === 'composer') {
    return `Đã tích chọn ${mobileAcc.composerTargetCountTotal} nhóm đích`;
  }
  if (currentContext.value === 'scheduler') {
    return `${accountsStore.onlineAccounts.length}/${accountsStore.orderedAccounts.length} nick đang online`;
  }
  return `${accountsStore.onlineAccounts.length}/${accountsStore.orderedAccounts.length} nick online · ${inboxStore.totalUnread} tin chưa đọc`;
});

const primaryNavItems = computed(() => [
  {
    to: '/inbox',
    label: 'Hộp thư',
    icon: Inbox,
    badge: inboxStore.totalUnread > 0 ? inboxStore.totalUnread : null,
    badgeColor: 'bg-red-500 text-white',
    statusDot: '',
  },
  {
    to: '/outreach',
    label: 'DM list',
    icon: Send,
    badge: bulkDmStore.runningCount > 0 ? bulkDmStore.runningCount : null,
    badgeColor: 'bg-emerald-500 text-slate-950',
    statusDot: '',
  },
  {
    to: '/stories',
    label: 'Story',
    icon: Sparkles,
    badge: storiesStore.runningCount > 0 ? storiesStore.runningCount : null,
    badgeColor: 'bg-emerald-500 text-slate-950',
    statusDot: '',
  },
  {
    to: '/playbooks',
    label: 'Kịch bản',
    icon: Workflow,
    badge: playbooksStore.attentionCount > 0 ? playbooksStore.attentionCount : null,
    badgeColor:
      playbooksStore.awaitingApprovalCount > 0
        ? 'bg-amber-400 text-slate-950'
        : 'bg-emerald-500 text-slate-950',
  },
]);

const facebookMoreItems = computed(() => [
  sharedMoreItems.value.customers,
  sharedMoreItems.value.orders,
  {
    to: '/facebook/outreach',
    label: 'Chào khách',
    desc: 'Nhắn lời chào cho cả danh sách',
    icon: Send,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
  {
    to: '/facebook/ai',
    label: 'Phản hồi AI',
    desc: 'AI soạn hoặc tự trả lời khách',
    icon: Bot,
    badge: aiReply.draftCount('facebook') || null,
    badgeColor: 'bg-red-500 text-white',
    statusDot: '',
  },
  {
    to: '/facebook/ai-settings',
    label: 'Cài đặt AI',
    desc: 'Model, khóa API và số token còn lại',
    icon: SlidersHorizontal,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
  {
    to: '/facebook/groups',
    label: 'Share vào nhóm',
    desc: 'Đưa bài của Trang vào nhóm Facebook',
    icon: Share2,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
  {
    to: '/facebook/bump',
    label: 'Up bài',
    desc: 'Bình luận cho bài đã đăng nổi lên lại',
    icon: TrendingUp,
    badge: facebookBump.dueCount || null,
    badgeColor: 'bg-rose-500 text-white',
    statusDot: '',
  },
  {
    to: '/facebook/pages',
    label: 'Trang & kết nối',
    desc: `Đang bật ${facebookStore.enabledPages.length} Trang`,
    icon: Flag,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
  {
    to: '/facebook/personal',
    label: 'Nick cá nhân',
    desc: `${facebookPersonal.liveCount}/${facebookPersonal.accounts.length} nick đang dùng được`,
    icon: UserRound,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
]);

const moreNavItems = computed(() => [
  sharedMoreItems.value.customers,
  sharedMoreItems.value.orders,
  {
    to: '/auto-reply',
    label: 'Tự động trả lời',
    desc:
      inboxStore.autoReplyEnabledCount > 0
        ? `Đang bật ${inboxStore.autoReplyEnabledCount}/${accountsStore.accounts.length} nick`
        : 'Chào khách mới & trả lời ngoài giờ',
    icon: MessageSquareHeart,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
  {
    to: '/ai-reply',
    label: 'Phản hồi AI',
    desc: 'AI soạn hoặc tự trả lời khách',
    icon: Bot,
    badge: aiReply.draftCount('telegram') || null,
    badgeColor: 'bg-red-500 text-white',
    statusDot: '',
  },
  {
    to: '/ai-settings',
    label: 'Cài đặt AI',
    desc: 'Model, khóa API và số token còn lại',
    icon: SlidersHorizontal,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
  {
    to: '/seeding',
    label: 'Tương tác link',
    desc: 'Reaction & Comment vào link Telegram',
    icon: Heart,
    badge: seedingStore.runningCount > 0 ? seedingStore.runningCount : null,
    badgeColor: 'bg-emerald-500 text-slate-950',
    statusDot: '',
  },
  {
    to: '/monitor',
    label: 'Lọc từ khoá',
    desc: 'Bắt khách tìm sản phẩm trong nhóm',
    icon: Radar,
    badge: monitorStore.unreadCount > 0 ? monitorStore.unreadCount : null,
    badgeColor: 'bg-red-500 text-white',
    statusDot: '',
  },
  {
    to: '/composer',
    label: 'Soạn & Đăng bài',
    desc: 'Đăng đồng loạt vào nhiều nhóm',
    icon: PenSquare,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
  {
    to: '/scheduler',
    label: 'Lịch hẹn bài',
    desc: 'Lịch đăng tự động lặp lại',
    icon: CalendarClock,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
  {
    to: '/accounts',
    label: 'Tài khoản',
    desc: `${accountsStore.onlineAccounts.length}/${accountsStore.accounts.length} nick online`,
    icon: Users,
    badge: null,
    badgeColor: '',
    statusDot: accountsStore.firestoreQuotaExceeded
      ? 'bg-rose-500'
      : accountsStore.isWorkerOnline
        ? 'bg-emerald-400'
        : 'bg-amber-400',
  },
  {
    to: '/settings',
    label: 'Cài đặt',
    desc: 'Âm thanh, giao diện & cấu hình',
    icon: Settings,
    badge: null,
    badgeColor: '',
    statusDot: '',
  },
]);

const guideItem = {
  to: '/guide',
  label: 'Hướng dẫn',
  desc: 'Cài đặt, cập nhật và sửa lỗi',
  icon: BookOpen,
  badge: null,
  badgeColor: '',
  statusDot: '',
};
const sheetItems = computed(() => [
  ...(onFacebook.value
    ? facebookMoreItems.value
    : onZalo.value
      ? zaloMoreItems.value
      : social.value
        ? socialMoreItems.value
        : moreNavItems.value),
  guideItem,
]);
/** Trang nick của Zalo, Instagram... là đường dẫn gốc nên phải khớp hẳn */
const isAt = (to: string): boolean =>
  to === '/zalo' || to === `/${social.value}` ? route.path === to : route.path.startsWith(to);
const isMoreRouteActive = computed(() => sheetItems.value.some((item) => isAt(item.to)));

const moreBadgeTotal = computed(() =>
  sheetItems.value.reduce((sum, item) => sum + (item.badge || 0), 0)
);

function navigateFromMore(to: string) {
  moreSheetOpen.value = false;
  void router.push(to);
}

function handlePickSpecialTop() {
  mobileAcc.sheetOpen = false;
  if (currentContext.value === 'outreach') {
    mobileAcc.pickOutreachAccount('__multi__');
    return;
  }
  if (currentContext.value === 'composer') {
    mobileAcc.pickComposerAccount('__selected__');
    return;
  }
  if (currentContext.value === 'scheduler') {
    mobileAcc.pickSchedulerAccount('all', 'recurring');
    return;
  }
  mobileAcc.pickInboxAccount('all');
  if (currentContext.value === 'other') {
    void router.push('/inbox');
  }
}

function handlePickAccount(accountId: string) {
  mobileAcc.sheetOpen = false;
  if (currentContext.value === 'outreach') {
    mobileAcc.pickOutreachAccount(accountId);
    return;
  }
  if (currentContext.value === 'composer') {
    mobileAcc.pickComposerAccount(accountId);
    return;
  }
  if (currentContext.value === 'scheduler') {
    mobileAcc.pickSchedulerAccount(accountId);
    return;
  }
  mobileAcc.pickInboxAccount(accountId);
  if (currentContext.value === 'other') {
    void router.push('/inbox');
  }
}

function getRowBadge(accountId: string): { value: number; colorClass: string } | null {
  if (currentContext.value === 'outreach') {
    const c = bulkDmStore.runningCountByAccount[accountId] || 0;
    return c > 0 ? { value: c, colorClass: 'bg-emerald-500 text-slate-950' } : null;
  }
  if (currentContext.value === 'composer') {
    const c = mobileAcc.composerTargetCountByAccount[accountId] || 0;
    return c > 0 ? { value: c, colorClass: 'bg-sky-500 text-white' } : null;
  }
  if (currentContext.value === 'scheduler') {
    const c = nativeCountByAccount.value[accountId] || 0;
    return c > 0 ? { value: c, colorClass: 'bg-sky-500 text-white' } : null;
  }
  const c = inboxStore.unreadByAccount[accountId] || 0;
  return c > 0 ? { value: c, colorClass: 'bg-red-500 text-white' } : null;
}
</script>

<template>
  <nav
    aria-label="Điều hướng chính"
    class="z-30 shrink-0 border-t border-slate-800/90 bg-slate-900/95 backdrop-blur-md lg:hidden"
    style="padding-bottom: env(safe-area-inset-bottom)"
  >
    <div class="px-2 pt-1.5">
      <PlatformTabs />
    </div>
    <div v-if="tabNav" class="grid h-15 grid-cols-6 items-center px-1">
      <RouterLink
        v-for="item in tabNav.items"
        :key="item.to"
        :to="item.to"
        class="flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition-colors"
        :class="route.path === item.to ? tabNav.on : 'text-slate-400 active:bg-slate-800/60'"
      >
        <span class="relative">
          <component :is="item.icon" class="h-4.5 w-4.5" />
          <span
            v-if="item.badge"
            class="absolute -top-1.5 left-3 rounded-full bg-red-500 px-1 text-[9px] leading-4 font-bold text-white ring-2 ring-slate-900"
          >
            {{ item.badge > 99 ? '99+' : item.badge }}
          </span>
        </span>
        <span class="truncate">{{ item.label }}</span>
      </RouterLink>
      <button
        type="button"
        class="flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition-colors"
        :class="isMoreRouteActive ? tabNav.on : 'text-slate-400 active:bg-slate-800/60'"
        @click="moreSheetOpen = true"
      >
        <span class="relative">
          <LayoutGrid class="h-4.5 w-4.5" />
          <span
            v-if="moreBadgeTotal > 0"
            class="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-red-500 ring-2 ring-slate-900"
          />
        </span>
        <span class="truncate">Thêm</span>
      </button>
    </div>
    <div v-else class="grid h-15 grid-cols-6 items-center px-1">
      <!-- Slot #1 (First): Active Account Avatar Switcher -->
      <button
        type="button"
        class="relative flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[10px] font-semibold transition active:bg-slate-800/70"
        :class="mobileAcc.sheetOpen ? 'text-sky-300' : 'text-sky-300'"
        :title="`Đang chọn: ${switcherLabel} — Nhấn để đổi tài khoản`"
        @click="mobileAcc.sheetOpen = true"
      >
        <span class="relative flex items-center justify-center">
          <!-- Specific Account Real Avatar -->
          <template v-if="activeAccount">
            <TelegramAvatar
              :account-id="activeAccount.id"
              entity-id="me"
              :has-photo="activeAccount.hasPhoto"
              :name="activeAccount.nick"
              :fallback-color="activeAccount.color"
              size="sm"
              class="!h-7 !w-7 ring-2 ring-sky-400/80 ring-offset-1 ring-offset-slate-900"
            />
            <span
              class="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-slate-900"
              :class="
                activeAccount.status === 'online'
                  ? 'bg-emerald-400'
                  : activeAccount.status === 'connecting'
                    ? 'bg-amber-400'
                    : 'bg-slate-500'
              "
            />
          </template>

          <!-- Special Mode Icon Avatar (All / Selected / Recurring) -->
          <span
            v-else
            class="flex h-7 w-7 items-center justify-center rounded-full text-white shadow ring-2 ring-offset-1 ring-offset-slate-900"
            :class="
              currentContext === 'scheduler' || currentContext === 'outreach'
                ? 'bg-gradient-to-br from-emerald-500 to-teal-600 ring-emerald-400/80'
                : 'bg-gradient-to-br from-sky-500 to-indigo-600 ring-sky-400/80'
            "
          >
            <Send v-if="currentContext === 'outreach'" class="h-3.5 w-3.5" />
            <Check v-else-if="currentContext === 'composer'" class="h-3.5 w-3.5" />
            <Repeat v-else-if="currentContext === 'scheduler'" class="h-3.5 w-3.5" />
            <Layers v-else class="h-3.5 w-3.5" />
          </span>

          <!-- Unread / Target / Scheduled Badge -->
          <span
            v-if="switcherBadge"
            class="absolute -top-1.5 -right-2 flex min-w-[16px] items-center justify-center rounded-full px-1 py-[1px] text-[9px] font-bold leading-none text-white ring-2 ring-slate-900"
            :class="switcherBadgeColor"
          >
            {{ switcherBadge > 99 ? '99+' : switcherBadge }}
          </span>
        </span>
        <span class="w-full truncate text-center leading-tight">{{ switcherLabel }}</span>
      </button>

      <!-- Primary App Tabs -->
      <RouterLink
        v-for="item in primaryNavItems"
        :key="item.to"
        :to="item.to"
        class="relative flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[10px] font-medium transition-colors"
        :class="
          route.path.startsWith(item.to)
            ? 'text-sky-400'
            : 'text-slate-400 active:bg-slate-800/60 active:text-slate-200'
        "
      >
        <span class="relative flex items-center justify-center">
          <component :is="item.icon" class="h-4.5 w-4.5" />
          <span
            v-if="item.badge"
            class="absolute -top-1.5 -right-2 flex min-w-[16px] items-center justify-center rounded-full px-1 py-[1px] text-[8.5px] font-bold leading-none ring-2 ring-slate-900"
            :class="item.badgeColor || 'bg-red-500 text-white'"
          >
            {{ item.badge > 99 ? '99+' : item.badge }}
          </span>
        </span>
        <span class="w-full truncate text-center leading-tight">{{ item.label }}</span>
      </RouterLink>

      <!-- More Drawer Trigger -->
      <button
        type="button"
        class="relative flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[10px] font-medium transition-colors"
        :class="
          moreSheetOpen || isMoreRouteActive
            ? 'text-sky-400'
            : 'text-slate-400 active:bg-slate-800/60 active:text-slate-200'
        "
        @click="moreSheetOpen = true"
      >
        <span class="relative flex items-center justify-center">
          <LayoutGrid class="h-4.5 w-4.5" />
          <span
            v-if="moreBadgeTotal > 0"
            class="absolute -top-1.5 -right-2 flex min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 py-[1px] text-[8.5px] font-bold leading-none text-white ring-2 ring-slate-900"
          >
            {{ moreBadgeTotal > 99 ? '99+' : moreBadgeTotal }}
          </span>
          <span
            v-else
            class="absolute -top-0.5 -right-1 h-2 w-2 rounded-full ring-2 ring-slate-900"
            :class="
              accountsStore.firestoreQuotaExceeded
                ? 'bg-rose-500'
                : accountsStore.isWorkerOnline
                  ? 'bg-emerald-400'
                  : 'bg-amber-400'
            "
          />
        </span>
        <span class="w-full truncate text-center leading-tight">Thêm</span>
      </button>
    </div>
  </nav>

  <!-- More Navigation Bottom Sheet -->
  <Teleport to="body">
    <div
      v-if="moreSheetOpen"
      class="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-xs lg:hidden"
      @click.self="moreSheetOpen = false"
    >
      <div
        class="flex max-h-[82dvh] w-full flex-col rounded-t-3xl border-t border-slate-700/80 bg-slate-900 shadow-2xl"
        style="padding-bottom: max(0.85rem, env(safe-area-inset-bottom))"
      >
        <div class="mx-auto mt-2.5 mb-2 h-1 w-10 shrink-0 rounded-full bg-slate-700" />
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-4 pb-3">
          <div>
            <h3 class="text-sm font-bold text-white">Công cụ khác</h3>
            <p v-if="!tabNav" class="mt-0.5 text-[11px] text-slate-400">
              Worker {{ accountsStore.isWorkerOnline ? 'Online' : 'Offline' }} ·
              {{ accountsStore.onlineAccounts.length }}/{{ accountsStore.accounts.length }} nick online
            </p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-300 active:bg-slate-700"
            @click="moreSheetOpen = false"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
        <div class="grid grid-cols-2 gap-2 overflow-y-auto p-3.5">
          <button
            v-for="item in sheetItems"
            :key="item.to"
            type="button"
            class="relative flex items-start gap-2.5 rounded-2xl border p-3 text-left transition active:scale-[0.98]"
            :class="
              isAt(item.to)
                ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                : 'border-slate-800 bg-slate-950/70 text-slate-200 active:bg-slate-800/80'
            "
            @click="navigateFromMore(item.to)"
          >
            <span
              class="relative mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
              :class="
                isAt(item.to)
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'bg-slate-800 text-slate-300'
              "
            >
              <component :is="item.icon" class="h-4 w-4" />
              <span
                v-if="item.statusDot"
                class="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-slate-900"
                :class="item.statusDot"
              />
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-1">
                <p class="truncate text-xs font-bold">{{ item.label }}</p>
                <span
                  v-if="item.badge"
                  class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none"
                  :class="item.badgeColor || 'bg-red-500 text-white'"
                >
                  {{ item.badge > 99 ? '99+' : item.badge }}
                </span>
              </div>
              <p class="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-slate-400">
                {{ item.desc }}
              </p>
            </div>
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Account Picker Bottom Sheet (Teleported to body to avoid nav stacking context clipping) -->
  <Teleport to="body">
    <div
      v-if="mobileAcc.sheetOpen"
      class="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-xs lg:hidden"
      @click.self="mobileAcc.sheetOpen = false"
    >
      <div
        class="flex max-h-[82dvh] w-full flex-col rounded-t-3xl border-t border-slate-700/80 bg-slate-900 shadow-2xl"
        style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom))"
      >
        <!-- Drag Handle -->
        <div class="mx-auto mt-2.5 mb-2 h-1 w-10 shrink-0 rounded-full bg-slate-700" />

        <!-- Sheet Header -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-4 pb-3">
          <div class="min-w-0">
            <h3 class="truncate text-sm font-bold text-white">{{ sheetTitle }}</h3>
            <p class="mt-0.5 truncate text-[11px] text-slate-400">{{ sheetSubtitle }}</p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-300 active:bg-slate-700"
            @click="mobileAcc.sheetOpen = false"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Scrollable Account List -->
        <div class="flex-1 space-y-1 overflow-y-auto px-3 py-2.5">
          <!-- Special Top Option (All / Selected / Recurring / Multi-nick Outreach) -->
          <button
            type="button"
            class="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition"
            :class="
              (currentContext === 'outreach' && activeAccountId === '__multi__') ||
              (currentContext === 'composer' && activeAccountId === '__selected__') ||
              (currentContext === 'scheduler' && activeAccountId === 'all') ||
              ((currentContext === 'inbox' || currentContext === 'other') &&
                (!activeAccountId || activeAccountId === 'all'))
                ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-500/40'
                : 'active:bg-slate-800/70'
            "
            @click="handlePickSpecialTop"
          >
            <div
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow"
              :class="
                currentContext === 'scheduler' || currentContext === 'outreach'
                  ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
                  : 'bg-gradient-to-br from-sky-500 to-indigo-600'
              "
            >
              <Send v-if="currentContext === 'outreach'" class="h-5 w-5" />
              <Check v-else-if="currentContext === 'composer'" class="h-5 w-5" />
              <Repeat v-else-if="currentContext === 'scheduler'" class="h-5 w-5" />
              <Layers v-else class="h-5 w-5" />
            </div>

            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-bold text-white">
                {{
                  currentContext === 'outreach'
                    ? 'Tổng quan & Chia đa nick'
                    : currentContext === 'composer'
                      ? 'Đích đã chọn'
                      : currentContext === 'scheduler'
                        ? 'Tất cả lịch lặp'
                        : 'Tất cả tài khoản'
                }}
              </p>
              <p class="truncate text-xs text-slate-400">
                {{
                  currentContext === 'outreach'
                    ? 'Xem mọi chiến dịch hoặc chia 1 list cho nhiều nick'
                    : currentContext === 'composer'
                      ? 'Xem toàn bộ nhóm/kênh đã tích chọn'
                      : currentContext === 'scheduler'
                        ? 'Chiến dịch lặp hàng ngày, tuần, đa nhóm'
                        : `${accountsStore.orderedAccounts.length} tài khoản Telegram`
                }}
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <span
                v-if="currentContext === 'outreach' && bulkDmStore.runningCount > 0"
                class="rounded-full bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-slate-950"
              >
                {{ bulkDmStore.runningCount }}
              </span>
              <span
                v-else-if="currentContext === 'composer' && mobileAcc.composerTargetCountTotal > 0"
                class="rounded-full bg-sky-500 px-2 py-0.5 text-[11px] font-bold text-white"
              >
                {{ mobileAcc.composerTargetCountTotal }}
              </span>
              <span
                v-else-if="currentContext === 'scheduler' && schedulesStore.campaigns.length > 0"
                class="rounded-full bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-white"
              >
                {{ schedulesStore.campaigns.length }}
              </span>
              <span
                v-else-if="
                  (currentContext === 'inbox' || currentContext === 'other') &&
                  inboxStore.totalUnread > 0
                "
                class="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white"
              >
                {{ inboxStore.totalUnread > 99 ? '99+' : inboxStore.totalUnread }}
              </span>

              <Check
                v-if="
                  (currentContext === 'outreach' && activeAccountId === '__multi__') ||
                  (currentContext === 'composer' && activeAccountId === '__selected__') ||
                  (currentContext === 'scheduler' && activeAccountId === 'all') ||
                  ((currentContext === 'inbox' || currentContext === 'other') &&
                    (!activeAccountId || activeAccountId === 'all'))
                "
                class="h-4 w-4 text-sky-400"
              />
            </div>
          </button>

          <div class="my-1.5 border-t border-slate-800/80" />

          <!-- Individual Accounts (ordered by user's saved account order) -->
          <button
            v-for="acc in accountsStore.orderedAccounts"
            :key="acc.id"
            type="button"
            class="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition"
            :class="
              activeAccountId === acc.id
                ? 'bg-slate-800/90 ring-1 ring-inset ring-sky-500/40'
                : 'active:bg-slate-800/60'
            "
            @click="handlePickAccount(acc.id)"
          >
            <div class="relative shrink-0">
              <TelegramAvatar
                :account-id="acc.id"
                entity-id="me"
                :has-photo="acc.hasPhoto"
                :name="acc.nick"
                :fallback-color="acc.color"
                size="md"
              />
              <span
                class="absolute right-0 bottom-0 h-3 w-3 rounded-full ring-2 ring-slate-900"
                :class="
                  acc.status === 'online'
                    ? 'bg-emerald-400'
                    : acc.status === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-slate-500'
                "
              />
            </div>

            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-semibold text-white">{{ acc.nick }}</p>
              <p class="truncate text-xs text-slate-400">
                <span v-if="acc.username">@{{ acc.username }}</span>
                <span v-else>{{ acc.status === 'online' ? 'Online' : 'Offline' }}</span>
                <span v-if="acc.dialogsCount"> · {{ acc.dialogsCount }} nhóm</span>
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <span
                v-if="getRowBadge(acc.id)"
                class="rounded-full px-2 py-0.5 text-[11px] font-bold"
                :class="getRowBadge(acc.id)!.colorClass"
              >
                {{ getRowBadge(acc.id)!.value > 99 ? '99+' : getRowBadge(acc.id)!.value }}
              </span>
              <Check v-if="activeAccountId === acc.id" class="h-4 w-4 text-sky-400" />
            </div>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
