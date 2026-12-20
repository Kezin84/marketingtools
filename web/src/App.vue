<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppSidebar from '@/components/layout/AppSidebar.vue';
import ConfirmModal from '@/components/layout/ConfirmModal.vue';
import MessagePopupBanner from '@/components/layout/MessagePopupBanner.vue';
import MobileBottomNav from '@/components/layout/MobileBottomNav.vue';
import ToastContainer from '@/components/layout/ToastContainer.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useCrmStore } from '@/stores/crm';
import { useInboxStore } from '@/stores/inbox';
import { useMonitorStore } from '@/stores/monitor';
import { useRingtonesStore } from '@/stores/ringtones';
import { useSchedulesStore } from '@/stores/schedules';
import { initPwaListeners, syncAppBadge } from '@/utils/pwa';
import { initAudioUnlock } from '@/utils/sound';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const crmStore = useCrmStore();
const inboxStore = useInboxStore();
const monitorStore = useMonitorStore();
const ringtonesStore = useRingtonesStore();
const schedulesStore = useSchedulesStore();

// On mobile (< lg), hide bottom tab bar when inside an active Telegram chat conversation
const hideMobileNav = computed(
  () => route.path.startsWith('/inbox') && Boolean(inboxStore.activeConversationId)
);

watch(
  () => authStore.user,
  (u) => {
    if (u) {
      accountsStore.start();
      crmStore.start();
      inboxStore.start();
      monitorStore.start();
      ringtonesStore.start();
      schedulesStore.start();
    } else {
      accountsStore.stop();
      crmStore.stop();
      inboxStore.stop();
      monitorStore.stop();
      ringtonesStore.stop();
      schedulesStore.stop();
    }
  },
  { immediate: true }
);

// Update browser tab title & PWA Home Screen icon unread badge
watch(
  () => inboxStore.totalUnread,
  (count) => {
    document.title =
      count > 0
        ? `(${count}) TeleHub — Quản lý 11 Tài Khoản Telegram`
        : 'TeleHub — Quản lý 11 Tài Khoản Telegram';
    void syncAppBadge(count);
  },
  { immediate: true }
);

onMounted(() => {
  initPwaListeners();
  initAudioUnlock();

  // Handle Service Worker notification click deep-linking
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (ev) => {
      if (ev.data?.type === 'OPEN_CONVERSATION' && ev.data.conversationId) {
        inboxStore.selectConversation(ev.data.conversationId);
        void router.push({ path: '/inbox', query: { conv: ev.data.conversationId } });
      }
    });
  }
});
</script>

<template>
  <div v-if="!authStore.ready" class="flex min-h-dvh items-center justify-center bg-slate-950 text-sm text-slate-400">
    Đang khởi tạo TeleHub...
  </div>

  <div v-else-if="route.meta.public" class="min-h-dvh bg-slate-950">
    <RouterView />
    <ToastContainer />
  </div>

  <div v-else class="flex h-dvh w-screen flex-col overflow-hidden bg-slate-950 text-slate-100 lg:flex-row">
    <AppSidebar />
    <main class="min-h-0 min-w-0 flex-1 overflow-hidden">
      <RouterView />
    </main>
    <MobileBottomNav v-if="!hideMobileNav" />
    <ConfirmModal />
    <MessagePopupBanner />
    <ToastContainer />
  </div>
</template>
