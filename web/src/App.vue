<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppSidebar from '@/components/layout/AppSidebar.vue';
import ToastContainer from '@/components/layout/ToastContainer.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useInboxStore } from '@/stores/inbox';
import { useSchedulesStore } from '@/stores/schedules';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();
const schedulesStore = useSchedulesStore();

watch(
  () => authStore.user,
  (u) => {
    if (u) {
      accountsStore.start();
      inboxStore.start();
      schedulesStore.start();
    } else {
      accountsStore.stop();
      inboxStore.stop();
      schedulesStore.stop();
    }
  },
  { immediate: true }
);

// Update browser tab title with live unread count
watch(
  () => inboxStore.totalUnread,
  (count) => {
    document.title =
      count > 0
        ? `(${count}) TeleHub — Quản lý 11 Tài Khoản Telegram`
        : 'TeleHub — Quản lý 11 Tài Khoản Telegram';
  },
  { immediate: true }
);

onMounted(() => {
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
  <div v-if="!authStore.ready" class="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
    Đang khởi tạo TeleHub...
  </div>

  <div v-else-if="route.meta.public" class="min-h-screen bg-slate-950">
    <RouterView />
    <ToastContainer />
  </div>

  <div v-else class="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
    <AppSidebar />
    <main class="min-w-0 flex-1 overflow-hidden">
      <RouterView />
    </main>
    <ToastContainer />
  </div>
</template>
