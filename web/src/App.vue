<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import CallCenter from '@/components/calls/CallCenter.vue';
import SpinAssist from '@/components/ai/SpinAssist.vue';
import LinkOpener from '@/components/common/LinkOpener.vue';
import AppSidebar from '@/components/layout/AppSidebar.vue';
import ConfirmModal from '@/components/layout/ConfirmModal.vue';
import MessagePopupBanner from '@/components/layout/MessagePopupBanner.vue';
import MobileBottomNav from '@/components/layout/MobileBottomNav.vue';
import RenameChat from '@/components/common/RenameChat.vue';
import NewsBoard from '@/components/layout/NewsBoard.vue';
import PageTabs from '@/components/layout/PageTabs.vue';
import PlatformBar from '@/components/layout/PlatformBar.vue';
import ToastContainer from '@/components/layout/ToastContainer.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useAiReplyStore } from '@/stores/aiReply';
import { useAuthStore } from '@/stores/auth';
import { useCallsStore } from '@/stores/calls';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useChatNamesStore } from '@/stores/chatNames';
import { useCrmStore } from '@/stores/crm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useInboxStore } from '@/stores/inbox';
import { useKhoStore } from '@/stores/kho';
import { useLayoutStore } from '@/stores/layout';
import { useMonitorStore } from '@/stores/monitor';
import { useOrdersStore } from '@/stores/orders';
import { usePlaybooksStore } from '@/stores/playbooks';
import { useRingtonesStore } from '@/stores/ringtones';
import { useSchedulesStore } from '@/stores/schedules';
import { useSeedingStore } from '@/stores/seeding';
import { useSplitStore } from '@/stores/split';
import { useStoriesStore } from '@/stores/stories';
import { useTodosStore } from '@/stores/todos';
import { useSocialStore } from '@/stores/social';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { startDirect } from '@/utils/direct';
import { callWorker } from '@/utils/facebookApi';
import { currentPlatform } from '@/utils/platform';
import { useOpenChatNotifications } from '@/utils/openChatNotifications';
import { usePlatformTabs } from '@/utils/platformTabs';
import { SOCIAL_IDS } from '@/utils/socialApi';
import { initPwaListeners, syncAppBadge } from '@/utils/pwa';
import { initAudioUnlock } from '@/utils/sound';

const KhoEditor = defineAsyncComponent(() => import('@/components/kho/KhoEditor.vue'));
const TodoPanel = defineAsyncComponent(() => import('@/components/todo/TodoPanel.vue'));

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const aiReply = useAiReplyStore();
const bulkDmStore = useBulkDmStore();
const callsStore = useCallsStore();
const chatNames = useChatNamesStore();
const crmStore = useCrmStore();
const facebookStore = useFacebookStore();
const facebookComments = useFacebookCommentsStore();
const facebookPersonal = useFacebookPersonalStore();
const messengerStore = useMessengerStore();
const inboxStore = useInboxStore();
const khoStore = useKhoStore();
const layoutStore = useLayoutStore();
const monitorStore = useMonitorStore();
const ordersStore = useOrdersStore();
const playbooksStore = usePlaybooksStore();
const ringtonesStore = useRingtonesStore();
const schedulesStore = useSchedulesStore();
const seedingStore = useSeedingStore();
const splitStore = useSplitStore();
const storiesStore = useStoriesStore();
const todosStore = useTodosStore();
const zaloStore = useZaloStore();
const zaloChat = useZaloChatStore();
const { totalUnread } = usePlatformTabs();
useOpenChatNotifications();
const socialStores = SOCIAL_IDS.map((id) => ({ id, store: useSocialStore(id) }));

// Màu theo nền tảng đang xem cho menu, cột nick, danh sách và các bảng nổi
watch(
  () => currentPlatform(route.path),
  (at) => {
    document.documentElement.dataset.chat = at === 'facebook' ? 'page' : at;
  },
  { immediate: true }
);

// Bấm mục nào trong menu cũng đóng bảng tin mới, kể cả mục đang mở
router.afterEach(() => {
  layoutStore.boardOpen = false;
});

// On mobile (< lg), hide bottom tab bar when inside an active chat conversation
const hideMobileNav = computed(
  () =>
    layoutStore.paneOpen ||
    (route.path.startsWith('/inbox') && Boolean(inboxStore.activeConversationId)) ||
    (route.path === '/facebook' && Boolean(facebookStore.activeId || messengerStore.active)) ||
    (route.path === '/zalo/chat' && Boolean(zaloChat.active)) ||
    (route.path === '/split' && !splitStore.listOpen && Boolean(splitStore.current)) ||
    socialStores.some(({ id, store }) => route.path === `/${id}/chat` && Boolean(store.active)) ||
    (route.path === '/facebook/comments' && facebookComments.viewing && Boolean(facebookComments.activeId))
);

watch(
  () => authStore.user,
  (u) => {
    if (u) {
      accountsStore.start();
      bulkDmStore.start();
      callsStore.begin();
      chatNames.start();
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
      todosStore.start();
      zaloChat.start();
      for (const { store } of socialStores) store.start();
      aiReply.start();
      startDirect(() => callWorker('direct'));
    } else {
      accountsStore.stop();
      bulkDmStore.stop();
      callsStore.stop();
      chatNames.stop();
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
      todosStore.stop();
      aiReply.stop();
      zaloChat.stop();
      zaloStore.stop();
      for (const { store } of socialStores) store.stop();
    }
  },
  { immediate: true }
);

// Số chưa đọc của mọi nền tảng trên tên trang và trên icon app ngoài màn hình chính
watch(
  totalUnread,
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
      if (ev.data?.type === 'OPEN_URL') {
        // Chỉ mở đường dẫn trong chính app
        const url = String(ev.data.url);
        if (/^\/(?![/\\])/.test(url)) void router.push(url);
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
  <div v-if="!authStore.ready" class="flex min-h-dvh items-center justify-center bg-[#0e1621] text-sm text-[#93a3b4]">
    Đang khởi tạo SUPER SONAI...
  </div>

  <div v-else-if="route.meta.public" class="min-h-dvh bg-[#0e1621]">
    <RouterView />
    <ToastContainer />
  </div>

  <div v-else class="flex h-dvh w-screen flex-col overflow-hidden bg-[#0e1621] text-slate-100 lg:flex-row">
    <!-- Global Mobile Safe-Area Status Bar Shield:
         Opaque fixed bar at top:0 suppresses iOS 26 progressive Liquid Glass blur over headers,
         and the flex spacer ensures every view header starts cleanly below the notch/status bar. -->
    <div
      aria-hidden="true"
      class="pointer-events-none fixed inset-x-0 top-0 z-50 bg-[#17212b] lg:hidden"
      style="height: env(safe-area-inset-top)"
    />
    <div
      aria-hidden="true"
      class="w-full shrink-0 bg-[#17212b] lg:hidden"
      style="height: env(safe-area-inset-top)"
    />
    <AppSidebar />
    <main class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <PlatformBar v-if="!layoutStore.railCount && route.path !== '/split'" />
      <PageTabs />
      <div class="min-h-0 flex-1"><RouterView /></div>
      <Transition name="board"><NewsBoard v-if="layoutStore.boardOpen" /></Transition>
    </main>
    <MobileBottomNav v-if="!hideMobileNav || layoutStore.chatSliding" />
    <ConfirmModal />
    <KhoEditor v-if="khoStore.draft" />
    <TodoPanel v-if="todosStore.draft || todosStore.opened" />
    <RenameChat
      v-if="chatNames.asking"
      :key="chatNames.asking.convId"
      :target="chatNames.asking"
      @close="chatNames.asking = null"
    />
    <LinkOpener />
    <SpinAssist />
    <CallCenter />
    <MessagePopupBanner />
    <ToastContainer />
  </div>
</template>
