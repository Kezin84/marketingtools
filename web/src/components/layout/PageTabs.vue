<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { useAiReplyStore } from '@/stores/aiReply';
import { useLayoutStore } from '@/stores/layout';
import { pageTabs } from '@/utils/pageTabs';
import { platformOf } from '@/utils/platform';

/** Thanh tab của các trang đã gộp: Trả lời tự động, Đăng bài. */
const props = defineProps<{
  /** Nằm trong cột danh sách của trang */
  embedded?: boolean;
}>();
const route = useRoute();
const aiReply = useAiReplyStore();
const layout = useLayoutStore();
onMounted(() => props.embedded && layout.tabsInPage++);
onBeforeUnmount(() => props.embedded && layout.tabsInPage--);

const page = computed(() => (props.embedded || !layout.tabsInPage ? pageTabs(route.path) : null));
/** Bản nháp AI chờ duyệt, để đang ở tab Theo mẫu vẫn thấy */
const drafts = computed(() =>
  page.value?.pair === 'reply' ? aiReply.draftCount(platformOf(route.path)) : 0
);
</script>

<template>
  <nav
    v-if="page"
    :class="embedded ? '' : 'shrink-0 border-b border-black/25 bg-[#17212b] px-3 py-2'"
    :aria-label="page.pair === 'reply' ? 'Cách trả lời' : 'Phần đăng bài'"
  >
    <div class="flex gap-1 rounded-xl bg-[#0e1621] p-1" :class="embedded ? '' : 'sm:w-fit'">
      <RouterLink
        v-for="t in page.tabs"
        :key="t.to"
        :to="t.to"
        class="flex h-8 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-[13px] font-semibold whitespace-nowrap transition"
        :class="
          t.to === route.path
            ? 'bg-(--chat-own) text-white'
            : 'text-[#b7c4d1] hover:bg-white/5 hover:text-white'
        "
        :aria-current="t.to === route.path ? 'page' : undefined"
      >
        {{ t.label }}
        <span
          v-if="drafts && t.label === 'AI'"
          class="count !h-[18px] !min-w-[18px] !px-1 !text-[11px]"
        >
          {{ drafts }}
        </span>
      </RouterLink>
    </div>
  </nav>
</template>
