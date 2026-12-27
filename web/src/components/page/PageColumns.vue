<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import RailResizer from '@/components/layout/RailResizer.vue';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';

/**
 * Khung chung của các trang: cột nick, danh sách, phần chính. Rộng hẹp giống trang tin nhắn.
 * Điện thoại chỉ hiện một phần: danh sách, hoặc phần chính khi `open`.
 */
defineSlots<{ rail?(): unknown; list(): unknown; default(): unknown }>();
const props = defineProps<{ open: boolean }>();
const layout = useLayoutStore();
watch(
  () => props.open,
  (open) => (layout.paneOpen = open),
  { immediate: true }
);
onBeforeUnmount(() => (layout.paneOpen = false));
</script>

<template>
  <div class="flex h-full w-full overflow-hidden bg-[#0e1621] text-slate-200">
    <template v-if="$slots.rail && !(layout.accountRailHidden && layout.isDesktop)">
      <slot name="rail" />
      <RailResizer />
    </template>
    <div
      :style="layout.isDesktop ? { width: `${layout.inboxListWidth}px` } : undefined"
      class="min-h-0 w-full shrink-0 lg:flex"
      :class="open ? 'hidden' : 'flex'"
    >
      <slot name="list" />
    </div>
    <PaneResizer
      v-model="layout.inboxListWidth"
      :min="240"
      :max="560"
      :default-width="LAYOUT_DEFAULTS.inboxListWidth"
      tooltip="Kéo đổi rộng danh sách · Nhấn đúp để mặc định"
    />
    <div
      class="chat-pane relative min-h-0 min-w-0 flex-1 flex-col pb-[env(safe-area-inset-bottom)] max-lg:bg-[#17212b] lg:flex"
      :class="open ? 'flex' : 'hidden'"
    >
      <slot />
    </div>
  </div>
</template>
