<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  BookOpen,
  Bot,
  CalendarClock,
  ClipboardList,
  Contact,
  Flag,
  Heart,
  Inbox,
  LogOut,
  MessageCircle,
  MessageSquareHeart,
  PanelLeftClose,
  PanelLeftOpen,
  GalleryVerticalEnd,
  PenSquare,
  Radar,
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
  WifiOff,
  Workflow,
} from 'lucide-vue-next';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import PlatformTabs from '@/components/layout/PlatformTabs.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useAiReplyStore } from '@/stores/aiReply';
import { useAuthStore } from '@/stores/auth';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useInboxStore } from '@/stores/inbox';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMonitorStore } from '@/stores/monitor';
import { useCrmStore } from '@/stores/crm';
import { useOrdersStore } from '@/stores/orders';
import { usePlaybooksStore } from '@/stores/playbooks';
import { useSeedingStore } from '@/stores/seeding';
import { useStoriesStore } from '@/stores/stories';
import { useSocialStore } from '@/stores/social';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { isFacebookPath, isZaloPath, socialOf } from '@/utils/platform';
import { SOCIALS } from '@/utils/socialApi';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const aiReply = useAiReplyStore();
const bulkDmStore = useBulkDmStore();
const facebookStore = useFacebookStore();
const facebookBump = useFacebookBumpStore();
const facebookComments = useFacebookCommentsStore();
const facebookPersonal = useFacebookPersonalStore();
const messengerStore = useMessengerStore();
const inboxStore = useInboxStore();
const monitorStore = useMonitorStore();
const ordersStore = useOrdersStore();
const playbooksStore = usePlaybooksStore();
const seedingStore = useSeedingStore();
const storiesStore = useStoriesStore();
const zaloStore = useZaloStore();
const zaloChat = useZaloChatStore();
const layoutStore = useLayoutStore();
const crmStore = useCrmStore();

const NAV_COLLAPSED_WIDTH = 68;

const sidebarStyle = computed(() => {
  if (!layoutStore.isDesktop) return undefined;
  return {
    width: `${layoutStore.navCollapsed ? NAV_COLLAPSED_WIDTH : layoutStore.navWidth}px`,
  };
});

interface NavItem {
  to: string;
  label: string;
  icon: typeof Inbox;
  badge: number | null;
  badgeTone?: 'alert' | 'active' | 'warn' | 'muted';
}

interface NavSection {
  id: string;
  title: string;
  items: NavItem[];
}

const facebookSections = computed<NavSection[]>(() => [
  {
    id: 'facebook',
    title: 'Facebook',
    items: [
      {
        to: '/facebook',
        label: 'Hộp thư',
        icon: Inbox,
        badge: facebookStore.waitingCount + messengerStore.unreadCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/facebook/comments',
        label: 'Bình luận',
        icon: MessageCircle,
        badge: facebookComments.waitingCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/facebook/customers',
        label: 'Khách hàng',
        icon: Contact,
        badge: crmStore.dueCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/facebook/orders',
        label: 'Đơn hàng',
        icon: ClipboardList,
        badge: ordersStore.todoCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/facebook/outreach',
        label: 'Chào khách',
        icon: Send,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/facebook/auto-reply',
        label: 'Tự động trả lời',
        icon: MessageSquareHeart,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/facebook/ai',
        label: 'Phản hồi AI',
        icon: Bot,
        badge: aiReply.draftCount('facebook') || null,
        badgeTone: 'alert',
      },
      {
        to: '/facebook/ai-settings',
        label: 'Cài đặt AI',
        icon: SlidersHorizontal,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/facebook/posts',
        label: 'Đăng bài',
        icon: PenSquare,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/facebook/groups',
        label: 'Share vào nhóm',
        icon: Share2,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/facebook/bump',
        label: 'Up bài',
        icon: TrendingUp,
        badge: facebookBump.dueCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/facebook/stories',
        label: 'Story & Reel',
        icon: GalleryVerticalEnd,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/facebook/pages',
        label: 'Trang & kết nối',
        icon: Flag,
        badge: facebookStore.enabledPages.length || null,
        badgeTone: 'muted',
      },
    ],
  },
  {
    id: 'facebook-personal',
    title: 'Facebook Cá nhân',
    items: [
      {
        to: '/facebook/personal',
        label: 'Nick cá nhân',
        icon: UserRound,
        badge: facebookPersonal.liveCount || facebookPersonal.accounts.length || null,
        badgeTone: facebookPersonal.liveCount > 0 ? 'active' : 'muted',
      },
    ],
  },
]);

const zaloSections = computed<NavSection[]>(() => [
  {
    id: 'zalo',
    title: 'Zalo',
    items: [
      {
        to: '/zalo/chat',
        label: 'Tin nhắn',
        icon: Inbox,
        badge: zaloChat.unreadCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/zalo/customers',
        label: 'Khách hàng',
        icon: Contact,
        badge: crmStore.dueCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/zalo/orders',
        label: 'Đơn hàng',
        icon: ClipboardList,
        badge: ordersStore.todoCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/zalo/posts',
        label: 'Soạn & Đăng bài',
        icon: PenSquare,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/zalo/friends',
        label: 'Kết bạn',
        icon: UserPlus,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/zalo/groups',
        label: 'Quét nhóm',
        icon: ScanSearch,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/zalo/outreach',
        label: 'Chào khách',
        icon: Send,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/zalo/auto-reply',
        label: 'Tự động trả lời',
        icon: MessageSquareHeart,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/zalo/ai',
        label: 'Phản hồi AI',
        icon: Bot,
        badge: aiReply.draftCount('zalo') || null,
        badgeTone: 'alert',
      },
      {
        to: '/zalo/ai-settings',
        label: 'Cài đặt AI',
        icon: SlidersHorizontal,
        badge: null,
        badgeTone: 'muted',
      },
      {
        to: '/zalo',
        label: 'Nick Zalo',
        icon: UserRound,
        badge: zaloStore.accounts.length || null,
        badgeTone: 'muted',
      },
    ],
  },
]);

/** Instagram, Threads, WhatsApp có cùng bộ trang */
const socialSections = computed<NavSection[]>(() => {
  const id = socialOf(route.path);
  if (!id) return [];
  const store = useSocialStore(id);
  const item = (
    page: string,
    label: string,
    icon: NavSection['items'][number]['icon'],
    badge = 0,
    badgeTone: 'alert' | 'muted' = 'muted'
  ) => ({ to: `/${id}${page}`, label, icon, badge: badge || null, badgeTone });
  return [
    {
      id,
      title: SOCIALS[id].name,
      items: [
        item('/chat', 'Tin nhắn', Inbox, store.unreadCount, 'alert'),
        item('/customers', 'Khách hàng', Contact, crmStore.dueCount, 'alert'),
        item('/orders', 'Đơn hàng', ClipboardList, ordersStore.todoCount, 'alert'),
        item('/outreach', 'Chào khách', Send),
        item('/auto-reply', 'Tự động trả lời', MessageSquareHeart),
        item('/ai', 'Phản hồi AI', Bot, aiReply.draftCount(id), 'alert'),
        item('/ai-settings', 'Cài đặt AI', SlidersHorizontal),
        item('', `Nick ${SOCIALS[id].name}`, UserRound, store.accounts.length),
      ],
    },
  ];
});

const navSections = computed<NavSection[]>(() => {
  if (isFacebookPath(route.path)) return facebookSections.value;
  if (socialOf(route.path)) return socialSections.value;
  return isZaloPath(route.path) ? zaloSections.value : telegramSections.value;
});

function isActive(to: string): boolean {
  if (route.path === to) return true;
  // Có dấu / để /zalo/ai không sáng theo /zalo/ai-settings
  const home = to === '/facebook' || to === '/zalo' || to === `/${socialOf(to)}`;
  return !home && route.path.startsWith(`${to}/`);
}

const telegramSections = computed<NavSection[]>(() => [
  {
    id: 'engagement',
    title: 'Tương tác khách',
    items: [
      {
        to: '/inbox',
        label: 'Hộp thư (Rep)',
        icon: Inbox,
        badge: inboxStore.totalUnread > 0 ? inboxStore.totalUnread : null,
        badgeTone: 'alert',
      },
      {
        to: '/customers',
        label: 'Khách hàng',
        icon: Contact,
        badge: crmStore.dueCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/orders',
        label: 'Đơn hàng',
        icon: ClipboardList,
        badge: ordersStore.todoCount || null,
        badgeTone: 'alert',
      },
      {
        to: '/monitor',
        label: 'Lọc từ khoá',
        icon: Radar,
        badge: monitorStore.unreadCount > 0 ? monitorStore.unreadCount : null,
        badgeTone: 'alert',
      },
      {
        to: '/outreach',
        label: 'Chào khách DM',
        icon: Send,
        badge: bulkDmStore.runningCount > 0 ? bulkDmStore.runningCount : null,
        badgeTone: 'active',
      },
      {
        to: '/auto-reply',
        label: 'Tự động trả lời',
        icon: MessageSquareHeart,
        badge: inboxStore.autoReplyEnabledCount || null,
        badgeTone: 'muted',
      },
      {
        to: '/ai-reply',
        label: 'Phản hồi AI',
        icon: Bot,
        badge: aiReply.draftCount('telegram') || null,
        badgeTone: 'alert',
      },
      {
        to: '/ai-settings',
        label: 'Cài đặt AI',
        icon: SlidersHorizontal,
        badge: null,
        badgeTone: 'muted',
      },
    ],
  },
  {
    id: 'growth',
    title: 'Nội dung & Quy trình',
    items: [
      {
        to: '/composer',
        label: 'Soạn & Đăng bài',
        icon: PenSquare,
        badge: null,
      },
      {
        to: '/scheduler',
        label: 'Lịch hẹn bài',
        icon: CalendarClock,
        badge: null,
      },
      {
        to: '/stories',
        label: 'Đăng Story',
        icon: Sparkles,
        badge: storiesStore.runningCount > 0 ? storiesStore.runningCount : null,
        badgeTone: 'active',
      },
      {
        to: '/seeding',
        label: 'Tương tác link',
        icon: Heart,
        badge: seedingStore.runningCount > 0 ? seedingStore.runningCount : null,
        badgeTone: 'active',
      },
      {
        to: '/playbooks',
        label: 'Kịch bản',
        icon: Workflow,
        badge: playbooksStore.attentionCount > 0 ? playbooksStore.attentionCount : null,
        badgeTone: playbooksStore.awaitingApprovalCount > 0 ? 'warn' : 'active',
      },
    ],
  },
  {
    id: 'system',
    title: 'Hệ thống',
    items: [
      {
        to: '/accounts',
        label: 'Tài khoản',
        icon: Users,
        badge: accountsStore.accounts.length || null,
        badgeTone: 'muted',
      },
      {
        to: '/settings',
        label: 'Cài đặt',
        icon: Settings,
        badge: null,
      },
    ],
  },
]);

function badgeClasses(tone?: NavItem['badgeTone'], collapsed = false): string {
  const ring = collapsed ? ' ring-2 ring-slate-900' : '';
  if (tone === 'muted') {
    return collapsed
      ? 'bg-slate-800 text-slate-300 ring-1 ring-slate-700'
      : 'bg-slate-800 text-slate-300';
  }
  if (tone === 'active') {
    return `bg-emerald-500 text-slate-950 shadow-sm shadow-emerald-500/30${ring}`;
  }
  if (tone === 'warn') {
    return `bg-amber-400 text-slate-950 shadow-sm shadow-amber-400/30${ring}`;
  }
  return `bg-red-500 text-white shadow-sm shadow-red-500/30${ring}`;
}

const workerTrouble = computed(() => {
  if (accountsStore.firestoreQuotaExceeded) {
    return {
      text: 'Hết Quota Firebase',
      hint: 'Firebase Firestore đã hết hạn mức miễn phí ngày (RESOURCE_EXHAUSTED). Nâng cấp Blaze hoặc đợi 15:00 giờ VN để reset.',
      cls: 'text-rose-300',
    };
  }
  if (!accountsStore.workerChecked || accountsStore.isWorkerOnline) return null;
  return {
    text: 'Worker không chạy',
    hint: 'Không liên lạc được với worker trên điện thoại',
    cls: 'text-amber-300',
  };
});

async function handleSignOut() {
  await authStore.logout();
  await router.push('/login');
}
</script>

<template>
  <aside
    :style="sidebarStyle"
    class="hidden h-full shrink-0 flex-col overflow-hidden border-r border-slate-800/80 bg-slate-900/95 text-slate-200 lg:flex"
    :class="layoutStore.isResizing ? '' : 'transition-[width] duration-200 ease-out'"
  >
    <!-- Brand + Collapse Toggle -->
    <div
      class="flex items-center border-b border-slate-800/80 py-3.5"
      :class="layoutStore.navCollapsed ? 'flex-col gap-2 px-2' : 'justify-between gap-2 px-3.5'"
    >
      <div class="flex min-w-0 items-center gap-2.5">
        <div
          class="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white shadow-lg shadow-sky-500/20 ring-1 ring-white/15"
          title="SUPER SONAI — Multi-Account Console"
        >
          <img
            src="/icon-192.png?v=3"
            alt="SUPER SONAI"
            class="h-full w-full object-cover"
          />
        </div>
        <div v-if="!layoutStore.navCollapsed" class="min-w-0">
          <h1 class="truncate text-sm font-bold tracking-tight text-white">SUPER SONAI</h1>
          <p class="truncate text-[11px] text-slate-400">Multi-Account Console</p>
        </div>
      </div>

      <button
        type="button"
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
        :title="layoutStore.navCollapsed ? 'Mở rộng menu chính' : 'Thu gọn menu chính'"
        @click="layoutStore.navCollapsed = !layoutStore.navCollapsed"
      >
        <PanelLeftOpen v-if="layoutStore.navCollapsed" class="h-4 w-4" />
        <PanelLeftClose v-else class="h-4 w-4" />
      </button>
    </div>

    <div :class="layoutStore.navCollapsed ? 'px-2 pt-2.5' : 'px-3 pt-2.5'">
      <PlatformTabs :collapsed="layoutStore.navCollapsed" />
      <!-- Chỉ hiện khi có chuyện -->
      <p
        v-if="workerTrouble"
        role="status"
        :title="workerTrouble.hint"
        class="mt-1.5 flex items-center justify-center gap-1.5 text-[11px] font-medium"
        :class="workerTrouble.cls"
      >
        <WifiOff class="h-3.5 w-3.5 shrink-0" />
        <span :class="layoutStore.navCollapsed ? 'sr-only' : 'truncate'">{{
          workerTrouble.text
        }}</span>
      </p>
    </div>

    <!-- Navigation -->
    <nav
      class="mt-3 flex-1 overflow-y-auto pb-2"
      :class="layoutStore.navCollapsed ? 'space-y-2 px-2' : 'space-y-3.5 px-2.5'"
    >
      <div v-for="(section, sIdx) in navSections" :key="section.id" class="space-y-0.5">
        <div
          v-if="!layoutStore.navCollapsed"
          class="px-3 pb-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase"
        >
          {{ section.title }}
        </div>
        <div
          v-else-if="sIdx > 0"
          class="mx-2 my-1.5 border-t border-slate-800/80"
        />

        <RouterLink
          v-for="item in section.items"
          :key="item.to"
          :to="item.to"
          :title="item.label"
          class="group relative flex items-center rounded-xl text-sm font-medium transition-colors"
          :class="[
            layoutStore.navCollapsed
              ? 'justify-center px-0 py-2.5'
              : 'justify-between gap-2 px-3 py-2',
            isActive(item.to)
              ? 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/30'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white',
          ]"
        >
          <span class="flex min-w-0 items-center gap-2.5">
            <component :is="item.icon" class="h-4.5 w-4.5 shrink-0" />
            <span v-if="!layoutStore.navCollapsed" class="truncate">{{ item.label }}</span>
          </span>
          <span
            v-if="item.badge && !layoutStore.navCollapsed"
            class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
            :class="badgeClasses(item.badgeTone, false)"
          >
            {{ item.badge > 99 ? '99+' : item.badge }}
          </span>
          <span
            v-else-if="item.badge && layoutStore.navCollapsed"
            class="absolute top-1 right-1 rounded-full px-1 text-[9px] font-bold leading-4"
            :class="badgeClasses(item.badgeTone, true)"
          >
            {{ item.badge > 99 ? '99+' : item.badge }}
          </span>
        </RouterLink>
      </div>
    </nav>

    <!-- User Footer -->
    <div class="border-t border-slate-800/80" :class="layoutStore.navCollapsed ? 'p-2' : 'p-3'">
      <RouterLink
        to="/guide"
        title="Hướng dẫn"
        class="mb-2 flex items-center gap-2.5 rounded-xl py-2 text-sm font-medium transition-colors"
        :class="[
          layoutStore.navCollapsed ? 'justify-center' : 'px-3',
          route.path === '/guide'
            ? 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/30'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white',
        ]"
      >
        <BookOpen class="h-4.5 w-4.5 shrink-0" />
        <span :class="layoutStore.navCollapsed ? 'sr-only' : ''">Hướng dẫn</span>
      </RouterLink>
      <div
        class="flex items-center rounded-xl bg-slate-800/50"
        :class="layoutStore.navCollapsed ? 'justify-center p-1.5' : 'justify-between gap-2 px-2.5 py-2'"
      >
        <div v-if="!layoutStore.navCollapsed" class="min-w-0">
          <p class="truncate text-xs font-medium text-slate-200">
            {{ authStore.user?.email || 'Admin' }}
          </p>
          <p class="truncate text-[11px] text-slate-400">Firebase Authenticated</p>
        </div>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-700 hover:text-rose-300"
          :title="`Đăng xuất (${authStore.user?.email || 'Admin'})`"
          @click="handleSignOut"
        >
          <LogOut class="h-4 w-4" />
        </button>
      </div>
    </div>
  </aside>

  <!-- Desktop Drag Resizer for Main Navigation Sidebar -->
  <PaneResizer
    v-model="layoutStore.navWidth"
    :min="176"
    :max="320"
    :default-width="LAYOUT_DEFAULTS.navWidth"
    :collapsed="layoutStore.navCollapsed"
    :collapsed-width="NAV_COLLAPSED_WIDTH"
    :collapse-threshold="125"
    :expand-threshold="140"
    tooltip="Kéo đổi rộng menu chính · Kéo sát trái để thu gọn icon · Nhấn đúp để mặc định"
    @collapse="layoutStore.navCollapsed = true"
    @expand="layoutStore.navCollapsed = false"
  />
</template>
