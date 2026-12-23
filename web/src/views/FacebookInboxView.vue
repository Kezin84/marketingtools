<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import FacebookChat from '@/components/facebook/FacebookChat.vue';
import FacebookConversationList from '@/components/facebook/FacebookConversationList.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import FacebookPageRail from '@/components/facebook/FacebookPageRail.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useFacebookStore } from '@/stores/facebook';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';

const fb = useFacebookStore();
const layoutStore = useLayoutStore();
const route = useRoute();
const router = useRouter();

// Bấm vào thông báo: mở đúng khách, chờ danh sách tải xong nếu vừa mở web
watch(
  () => [route.query.conv, fb.allConversations] as const,
  ([conv]) => {
    if (typeof conv !== 'string' || !fb.allConversations.some((c) => c.id === conv)) return;
    fb.select(conv);
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

onMounted(() => fb.setViewing(true));
onBeforeUnmount(() => fb.setViewing(false));
</script>

<template>
  <FacebookGate>
    <div class="flex h-full w-full overflow-hidden">
      <!-- Cột Trang, dùng chung độ rộng với cột tài khoản bên Telegram -->
      <FacebookPageRail v-if="!layoutStore.accountRailHidden" class="hidden lg:flex" />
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
        tooltip="Kéo đổi rộng cột Trang · Kéo sát trái để thu gọn · Nhấn đúp để mặc định"
        @collapse="layoutStore.accountRailCompact = true"
        @expand="layoutStore.accountRailCompact = false"
      />
      <div
        :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
        class="min-h-0 w-full shrink-0 lg:flex"
        :class="fb.activeId ? 'hidden' : 'flex'"
      >
        <FacebookConversationList />
      </div>
      <PaneResizer
        v-model="layoutStore.inboxListWidth"
        :min="240"
        :max="560"
        :default-width="LAYOUT_DEFAULTS.inboxListWidth"
        tooltip="Kéo đổi rộng danh sách hội thoại · Nhấn đúp để mặc định"
      />
      <div
        class="min-h-0 min-w-0 flex-1 lg:flex"
        :class="fb.activeId ? 'flex' : 'hidden'"
      >
        <FacebookChat />
      </div>
    </div>
  </FacebookGate>
</template>
