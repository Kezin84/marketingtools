import { createRouter, createWebHistory } from 'vue-router';
import { setupPageLoading } from '@/router/pageLoading';
import { useAuthStore } from '@/stores/auth';
import { rememberPageTab } from '@/utils/pageTabs';
import { rememberPlatformPath } from '@/utils/platform';
import { SOCIAL_IDS } from '@/utils/socialApi';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { public: true },
    },
    {
      path: '/',
      redirect: '/inbox',
    },
    {
      path: '/inbox',
      name: 'inbox',
      component: () => import('@/views/InboxView.vue'),
    },
    {
      path: '/split',
      name: 'split',
      component: () => import('@/views/SplitView.vue'),
    },
    {
      path: '/browser',
      name: 'pc-browser',
      component: () => import('@/views/PcBrowserView.vue'),
    },
    {
      path: '/pc-power',
      name: 'pc-power',
      component: () => import('@/views/PcPowerView.vue'),
    },
    {
      path: '/monitor',
      name: 'monitor',
      component: () => import('@/views/MonitorView.vue'),
    },
    {
      path: '/outreach',
      name: 'outreach',
      component: () => import('@/views/OutreachView.vue'),
    },
    {
      path: '/auto-reply',
      name: 'auto-reply',
      component: () => import('@/views/AutoReplyView.vue'),
    },
    {
      path: '/composer',
      name: 'composer',
      component: () => import('@/views/ComposerView.vue'),
    },
    {
      // Lịch đã hẹn giờ là một phần của trang Đăng bài
      path: '/scheduler',
      redirect: (to) => ({ path: '/composer', query: { ...to.query, tab: 'plan' } }),
    },
    {
      path: '/stories',
      name: 'stories',
      component: () => import('@/views/StoriesView.vue'),
    },
    {
      path: '/seeding',
      name: 'seeding',
      component: () => import('@/views/SeedingView.vue'),
    },
    {
      path: '/playbooks',
      name: 'playbooks',
      component: () => import('@/views/PlaybooksView.vue'),
    },
    {
      path: '/accounts',
      name: 'accounts',
      component: () => import('@/views/AccountsView.vue'),
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/views/SettingsView.vue'),
    },
    {
      path: '/guide',
      name: 'guide',
      component: () => import('@/views/GuideView.vue'),
    },
    {
      path: '/facebook',
      name: 'facebook',
      component: () => import('@/views/FacebookInboxView.vue'),
    },
    {
      path: '/facebook/posts',
      name: 'facebook-posts',
      component: () => import('@/views/FacebookPostsView.vue'),
    },
    {
      path: '/facebook/groups',
      name: 'facebook-groups',
      component: () => import('@/views/FacebookGroupsView.vue'),
    },
    {
      path: '/facebook/bump',
      name: 'facebook-bump',
      component: () => import('@/views/FacebookBumpView.vue'),
    },
    {
      path: '/facebook/people',
      name: 'facebook-people',
      component: () => import('@/views/FacebookPeopleView.vue'),
    },
    {
      path: '/facebook/roam',
      name: 'facebook-roam',
      component: () => import('@/views/FacebookRoamView.vue'),
    },
    {
      path: '/facebook/browser',
      redirect: '/browser',
    },
    {
      path: '/facebook/stories',
      name: 'facebook-stories',
      component: () => import('@/views/FacebookStoriesView.vue'),
    },
    {
      path: '/facebook/auto-reply',
      name: 'facebook-auto-reply',
      component: () => import('@/views/FacebookAutoReplyView.vue'),
    },
    {
      path: '/facebook/comments',
      name: 'facebook-comments',
      component: () => import('@/views/FacebookCommentsView.vue'),
    },
    {
      path: '/facebook/pages',
      name: 'facebook-pages',
      component: () => import('@/views/FacebookPagesView.vue'),
    },
    {
      path: '/facebook/messages',
      // Đã gộp vào hộp thư chung; thông báo từ worker vẫn mở đường dẫn cũ này
      redirect: (to) => ({ path: '/facebook', query: to.query }),
    },
    {
      path: '/facebook/personal',
      name: 'facebook-personal',
      component: () => import('@/views/FacebookPersonalView.vue'),
    },
    {
      path: '/zalo',
      name: 'zalo',
      component: () => import('@/views/ZaloView.vue'),
    },
    // Một trang chung, mỗi nền tảng một đường dẫn để menu vẫn đứng ở nền tảng đang xem
    ...['/ai-reply', '/facebook/ai', '/zalo/ai', ...SOCIAL_IDS.map((id) => `/${id}/ai`)].map((path) => ({
      path,
      component: () => import('@/views/AiReplyView.vue'),
    })),
    ...[
      '/ai-settings',
      '/facebook/ai-settings',
      '/zalo/ai-settings',
      ...SOCIAL_IDS.map((id) => `/${id}/ai-settings`),
    ].map((path) => ({
      path,
      component: () => import('@/views/AiSettingsView.vue'),
    })),
    ...['', '/facebook', '/zalo', ...SOCIAL_IDS.map((id) => `/${id}`)].flatMap((base) => [
      { path: `${base}/customers`, component: () => import('@/views/CustomersView.vue') },
      { path: `${base}/orders`, component: () => import('@/views/OrdersView.vue') },
      { path: `${base}/todos`, component: () => import('@/views/TodosView.vue') },
    ]),
    ...(['facebook', 'zalo', ...SOCIAL_IDS] as const).map((group) => ({
      path: `/${group}/outreach`,
      name: `${group}-outreach`,
      component: () => import('@/views/ChatOutreachView.vue'),
      props: { group },
    })),
    // Khóa theo nền tảng để đổi tab thì trang được tạo lại
    ...SOCIAL_IDS.flatMap((platform) => [
      {
        path: `/${platform}`,
        name: platform,
        component: () => import('@/views/SocialNicksView.vue'),
        props: { platform, key: platform },
      },
      {
        path: `/${platform}/chat`,
        name: `${platform}-chat`,
        component: () => import('@/views/SocialChatView.vue'),
        props: { platform, key: platform },
      },
      {
        path: `/${platform}/auto-reply`,
        name: `${platform}-auto-reply`,
        component: () => import('@/views/SocialAutoReplyView.vue'),
        props: { platform, key: platform },
      },
    ]),
    {
      path: '/zalo/auto-reply',
      name: 'zalo-auto-reply',
      component: () => import('@/views/ZaloAutoReplyView.vue'),
    },
    {
      path: '/zalo/posts',
      name: 'zalo-posts',
      component: () => import('@/views/ZaloPostsView.vue'),
    },
    {
      path: '/zalo/friends',
      name: 'zalo-friends',
      component: () => import('@/views/ZaloFriendsView.vue'),
    },
    {
      path: '/zalo/groups',
      name: 'zalo-groups',
      component: () => import('@/views/ZaloGroupsView.vue'),
    },
    {
      path: '/zalo/chat',
      name: 'zalo-chat',
      component: () => import('@/views/ZaloChatView.vue'),
    },
  ],
});

router.beforeEach(async (to) => {
  const authStore = useAuthStore();
  if (!authStore.ready) {
    await authStore.init();
  }
  if (!to.meta.public && !authStore.user) {
    return { name: 'login' };
  }
  if (to.name === 'login' && authStore.user) {
    return { name: 'inbox' };
  }
  return true;
});

router.afterEach((to) => {
  rememberPlatformPath(to.path);
  rememberPageTab(to.path);
});
setupPageLoading(router);

export default router;
