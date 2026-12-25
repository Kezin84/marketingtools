<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import SpinAssist from '@/components/ai/SpinAssist.vue';
import AppSidebar from '@/components/layout/AppSidebar.vue';
import ConfirmModal from '@/components/layout/ConfirmModal.vue';
import MessagePopupBanner from '@/components/layout/MessagePopupBanner.vue';
import MobileBottomNav from '@/components/layout/MobileBottomNav.vue';
import ToastContainer from '@/components/layout/ToastContainer.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useAiReplyStore } from '@/stores/aiReply';
import { useAuthStore } from '@/stores/auth';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useCrmStore } from '@/stores/crm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useInboxStore } from '@/stores/inbox';
import { useMonitorStore } from '@/stores/monitor';
import { useOrdersStore } from '@/stores/orders';
import { usePlaybooksStore } from '@/stores/playbooks';
import { useRingtonesStore } from '@/stores/ringtones';
import { useSchedulesStore } from '@/stores/schedules';
import { useSeedingStore } from '@/stores/seeding';
import { useStoriesStore } from '@/stores/stories';
import { useSocialStore } from '@/stores/social';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { SOCIAL_IDS } from '@/utils/socialApi';
import { initPwaListeners, syncAppBadge } from '@/utils/pwa';
import { initAudioUnlock } from '@/utils/sound';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const aiReply = useAiReplyStore();
const bulkDmStore = useBulkDmStore();
const crmStore = useCrmStore();
const facebookStore = useFacebookStore();
const facebookComments = useFacebookCommentsStore();
const facebookPersonal = useFacebookPersonalStore();
const messengerStore = useMessengerStore();
const inboxStore = useInboxStore();
const monitorStore = useMonitorStore();
const ordersStore = useOrdersStore();
const playbooksStore = usePlaybooksStore();
const ringtonesStore = useRingtonesStore();
const schedulesStore = useSchedulesStore();
const seedingStore = useSeedingStore();
const storiesStore = useStoriesStore();
const zaloStore = useZaloStore();
const zaloChat = useZaloChatStore();
const socialStores = SOCIAL_IDS.map((id) => ({ id, store: useSocialStore(id) }));

// On mobile (< lg), hide bottom tab bar when inside an active chat conversation
const hideMobileNav = computed(
  () =>
    (route.path.startsWith('/inbox') && Boolean(inboxStore.activeConversationId)) ||
    (route.path === '/facebook' && Boolean(facebookStore.activeId || messengerStore.active)) ||
    (route.path === '/zalo/chat' && Boolean(zaloChat.active)) ||
    socialStores.some(({ id, store }) => route.path === `/${id}/chat` && Boolean(store.active)) ||
    (route.path === '/facebook/comments' && facebookComments.viewing && Boolean(facebookComments.activeId))
);

watch(
  () => authStore.user,
  (u) => {
    if (u) {
      accountsStore.start();
      bulkDmStore.start();
      crmStore.start();
      facebookStore.start();
      facebookPersonal.start();
      messengerStore.start();
      inboxStore.start();
      monitorStore.start();
      ordersStore.start();
      playbooksStore.start();
      ringtonesStore.start();
      schedulesStore.start();
      seedingStore.start();
      storiesStore.start();
      zaloChat.start();
      for (const { store } of socialStores) store.start();
      aiReply.start();
    } else {
      accountsStore.stop();
      bulkDmStore.stop();
      crmStore.stop();
      facebookStore.stop();
      facebookPersonal.stop();
      messengerStore.stop();
      inboxStore.stop();
      monitorStore.stop();
      ordersStore.stop();
      playbooksStore.stop();
      ringtonesStore.stop();
      schedulesStore.stop();
      seedingStore.stop();
      storiesStore.stop();
      aiReply.stop();
      zaloChat.stop();
      zaloStore.stop();
      for (const { store } of socialStores) store.stop();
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
        ? `(${count}) SUPER SONAI — Quản lý 11 Tài Khoản Telegram`
        : 'SUPER SONAI — Quản lý 11 Tài Khoản Telegram';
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
      if (ev.data?.type === 'OPEN_URL' && /^\/(facebook(\/(comments|messages|posts|stories))?|(zalo|instagram|threads|whatsapp)\/chat)\?/.test(String(ev.data.url))) {
        void router.push(ev.data.url);
        return;
      }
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
    Đang khởi tạo SUPER SONAI...
  </div>

  <div v-else-if="route.meta.public" class="min-h-dvh bg-slate-950">
    <RouterView />
    <ToastContainer />
  </div>

  <div v-else class="flex h-dvh w-screen flex-col overflow-hidden bg-slate-950 text-slate-100 lg:flex-row">
    <!-- Global Mobile Safe-Area Status Bar Shield:
         Opaque fixed bar at top:0 suppresses iOS 26 progressive Liquid Glass blur over headers,
         and the flex spacer ensures every view header starts cleanly below the notch/status bar. -->
    <div
      aria-hidden="true"
      class="pointer-events-none fixed inset-x-0 top-0 z-50 bg-[#0f172a] lg:hidden"
      style="height: env(safe-area-inset-top)"
    />
    <div
      aria-hidden="true"
      class="w-full shrink-0 bg-[#0f172a] lg:hidden"
      style="height: env(safe-area-inset-top)"
    />
    <AppSidebar />
    <main class="min-h-0 min-w-0 flex-1 overflow-hidden">
      <RouterView />
    </main>
    <MobileBottomNav v-if="!hideMobileNav" />
    <ConfirmModal />
    <SpinAssist />
    <MessagePopupBanner />
    <ToastContainer />
  </div>
</template>
