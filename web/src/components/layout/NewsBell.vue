<script setup lang="ts">
import { Bell } from 'lucide-vue-next';
import { useLayoutStore } from '@/stores/layout';
import { usePlatformTabs } from '@/utils/platformTabs';

/** Chuông gom tin mới của mọi nền tảng, bấm vào mở bảng tin mới */
const layout = useLayoutStore();
const { totalUnread } = usePlatformTabs();
</script>

<template>
  <button
    type="button"
    class="icon-btn relative [--row-bg:#17212b]"
    :class="layout.boardOpen ? 'is-on' : ''"
    title="Tin mới của mọi nền tảng"
    :aria-label="`Tin mới của mọi nền tảng, ${totalUnread} chưa đọc`"
    :aria-expanded="layout.boardOpen"
    @click="layout.boardOpen = !layout.boardOpen"
  >
    <Bell class="h-5 w-5" />
    <span v-if="totalUnread" class="count is-corner absolute -top-1 left-4">{{
      totalUnread > 99 ? '99+' : totalUnread
    }}</span>
  </button>
</template>
