<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import AccountTopicRail from '@/components/inbox/AccountTopicRail.vue';
import ChatWindow from '@/components/inbox/ChatWindow.vue';
import ConversationList from '@/components/inbox/ConversationList.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import RailResizer from '@/components/layout/RailResizer.vue';
import { useInboxStore } from '@/stores/inbox';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useTelegramPresenceStore } from '@/stores/telegramPresence';
import { useChatStage } from '@/utils/chatStage';

const route = useRoute();
const inboxStore = useInboxStore();
const layoutStore = useLayoutStore();
const mobileAcc = useMobileAccountStore();
const presence = useTelegramPresenceStore();

const { listEl, paneEl, listClass, paneClass } = useChatStage({
  chat: () => inboxStore.activeConversationId || '',
  close: () => inboxStore.selectConversation(null),
});

const selectedAccountId = computed(() => mobileAcc.inboxAccountId || 'all');

function handleSelectAccount(accountId: string) {
  mobileAcc.inboxAccountId = accountId;
}

watch(
  selectedAccountId,
  (accountId) => {
    if (accountId && accountId !== 'all') {
      inboxStore.watchAccountConversations(accountId);
    }
  },
  { immediate: true }
);

function applyRouteQueryTarget() {
  const convParam = route.query.conv;
  const msgParam = route.query.msgId;
  const parsedMsgId =
    typeof msgParam === 'string' && /^\d+$/.test(msgParam) ? Number(msgParam) : null;

  if (typeof convParam === 'string' && convParam) {
    if (parsedMsgId && parsedMsgId > 0) {
      inboxStore.pendingJumpMsgId = parsedMsgId;
    }
    inboxStore.selectConversation(convParam);
  }
}

onMounted(() => {
  applyRouteQueryTarget();
  presence.setViewing(true);
});
onBeforeUnmount(() => presence.setViewing(false));

watch(
  () => [route.query.conv, route.query.msgId],
  () => {
    applyRouteQueryTarget();
  }
);
</script>

<template>
  <div class="relative flex h-full w-full overflow-hidden">
    <!-- Pane 1: Desktop Vertical Account Rail (Collapsible + Resizable) -->
    <AccountTopicRail
      v-if="!layoutStore.accountRailHidden"
      class="hidden lg:flex"
      :selected-account-id="selectedAccountId"
      @select="handleSelectAccount"
    />
    <RailResizer v-if="!layoutStore.accountRailHidden" />

    <!-- Pane 2: Conversation List (Collapsible + Resizable on PC, Fullscreen on Mobile) -->
    <div
      v-if="!layoutStore.isDesktop || layoutStore.inboxListOpen"
      ref="listEl"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
      class="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden lg:flex-none"
      :class="[
        listClass,
        layoutStore.isResizing ? '' : 'lg:transition-[width] lg:duration-150',
      ]"
    >
      <ConversationList
        :selected-account-id="selectedAccountId"
        class="min-h-0 flex-1"
      />
    </div>
    <PaneResizer
      v-if="layoutStore.inboxListOpen"
      v-model="layoutStore.inboxListWidth"
      :min="240"
      :max="560"
      :default-width="LAYOUT_DEFAULTS.inboxListWidth"
      :collapse-threshold="160"
      tooltip="Kéo đổi rộng danh sách tin nhắn · Kéo sát trái để ẩn · Nhấn đúp để mặc định"
      @collapse="layoutStore.inboxListOpen = false"
    />

    <!-- Pane 3: Chat Window (Fills remaining width smoothly) -->
    <div ref="paneEl" class="min-h-0 min-w-0 flex-1 overflow-hidden" :class="paneClass">
      <ChatWindow />
    </div>
  </div>
</template>
