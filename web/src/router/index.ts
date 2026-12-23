import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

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
      path: '/scheduler',
      name: 'scheduler',
      component: () => import('@/views/SchedulerView.vue'),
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

export default router;
