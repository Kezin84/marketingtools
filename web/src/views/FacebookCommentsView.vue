<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import FacebookCommentList from '@/components/facebook/FacebookCommentList.vue';
import FacebookCommentThread from '@/components/facebook/FacebookCommentThread.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';

const fb = useFacebookStore();
const store = useFacebookCommentsStore();
const layoutStore = useLayoutStore();
const route = useRoute();
const router = useRouter();

// Bấm vào thông báo: mở đúng bình luận, chờ biết Trang nào đang bật nếu vừa mở web
watch(
  () => [route.query, fb.enabledPages] as const,
  ([{ page, post, comment }]) => {
    if (typeof page !== 'string' || typeof post !== 'string') return;
    if (!fb.enabledPages.some((p) => p.id === page)) return;
    store.focusById(page, post, typeof comment === 'string' ? comment : null);
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

onMounted(() => (store.viewing = true));
onBeforeUnmount(() => (store.viewing = false));
</script>

<template>
  <FacebookGate need="comment">
    <div class="flex h-full w-full overflow-hidden">
      <div
        :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
        class="min-h-0 w-full shrink-0 lg:flex"
        :class="store.activeId ? 'hidden' : 'flex'"
      >
        <FacebookCommentList />
      </div>
      <PaneResizer
        v-model="layoutStore.inboxListWidth"
        :min="240"
        :max="560"
        :default-width="LAYOUT_DEFAULTS.inboxListWidth"
        tooltip="Kéo đổi rộng danh sách bình luận · Nhấn đúp để mặc định"
      />
      <div class="min-h-0 min-w-0 flex-1 lg:flex" :class="store.activeId ? 'flex' : 'hidden'">
        <FacebookCommentThread />
      </div>
    </div>
  </FacebookGate>
</template>
