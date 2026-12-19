<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import AccountTopicRail from '@/components/inbox/AccountTopicRail.vue';
import ChatWindow from '@/components/inbox/ChatWindow.vue';
import ConversationList from '@/components/inbox/ConversationList.vue';
import { useInboxStore } from '@/stores/inbox';

const route = useRoute();
const inboxStore = useInboxStore();
const selectedAccountId = ref<string>('all');

function handleSelectAccount(accountId: string) {
  selectedAccountId.value = accountId;
  if (accountId && accountId !== 'all') {
    inboxStore.watchAccountConversations(accountId);
  }
}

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
    <AccountTopicRail
      :selected-account-id="selectedAccountId"
      @select="handleSelectAccount"
    />
    <ConversationList :selected-account-id="selectedAccountId" />
    <ChatWindow />
  </div>
</template>
