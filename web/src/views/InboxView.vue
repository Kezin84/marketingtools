<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import ChatWindow from '@/components/inbox/ChatWindow.vue';
import ConversationList from '@/components/inbox/ConversationList.vue';
import { useInboxStore } from '@/stores/inbox';

const route = useRoute();
const inboxStore = useInboxStore();

onMounted(() => {
  const convParam = route.query.conv;
  if (typeof convParam === 'string' && convParam) {
    inboxStore.selectConversation(convParam);
  }
});

watch(
  () => route.query.conv,
  (val) => {
    if (typeof val === 'string' && val) {
      inboxStore.selectConversation(val);
    }
  }
);
</script>

<template>
  <div class="flex h-screen w-full overflow-hidden">
    <ConversationList />
    <ChatWindow />
  </div>
</template>
