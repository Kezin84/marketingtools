<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import AccountTopicRail from '@/components/inbox/AccountTopicRail.vue';
import ChatWindow from '@/components/inbox/ChatWindow.vue';
import ConversationList from '@/components/inbox/ConversationList.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useInboxStore } from '@/stores/inbox';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useTelegramPresenceStore } from '@/stores/telegramPresence';

const route = useRoute();
const inboxStore = useInboxStore();
const layoutStore = useLayoutStore();
const mobileAcc = useMobileAccountStore();
const presence = useTelegramPresenceStore();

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
  <div class="flex h-full w-full overflow-hidden">
    <!-- Pane 1: Desktop Vertical Account Rail (Collapsible + Resizable) -->
    <AccountTopicRail
      v-if="!layoutStore.accountRailHidden"
      class="hidden lg:flex"
      :selected-account-id="selectedAccountId"
      @select="handleSelectAccount"
    />
    <PaneResizer
      v-if="!layoutStore.accountRailHidden"
      v-model="layoutStore.accountRailWidth"
      :min="172"
      :max="340"
      :default-width="LAYOUT_DEFAULTS.accountRailWidth"
      :collapsed="layoutStore.accountRailCompact"
      :collapsed-width="72"
      :collapse-threshold="125"
      :expand-threshold="140"
      tooltip="Kéo đổi rộng cột tài khoản · Kéo sát trái để thu gọn avatar · Nhấn đúp để mặc định"
      @collapse="layoutStore.accountRailCompact = true"
      @expand="layoutStore.accountRailCompact = false"
    />

    <!-- Pane 2: Conversation List (Collapsible + Resizable on PC, Fullscreen on Mobile) -->
    <div
      v-if="!layoutStore.isDesktop || layoutStore.inboxListOpen"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
      class="min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden lg:flex lg:flex-none"
      :class="[
        inboxStore.activeConversationId ? 'hidden lg:flex' : 'flex',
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
      tooltip="Kéo đổi rộng danh sách hội thoại · Kéo sát trái để ẩn · Nhấn đúp để mặc định"
      @collapse="layoutStore.inboxListOpen = false"
    />

    <!-- Pane 3: Chat Window (Fills remaining width smoothly) -->
    <div
      class="chat-pane min-h-0 min-w-0 flex-1 overflow-hidden"
      :class="inboxStore.activeConversationId ? 'flex' : 'hidden lg:flex'"
    >
      <ChatWindow />
    </div>
  </div>
</template>
