<script setup lang="ts">
import NewsBell from '@/components/layout/NewsBell.vue';
import PlatformTabs from '@/components/layout/PlatformTabs.vue';

/** Trang không có cột nick thì ô chọn nền tảng và chuông nằm ở đầu trang. Chỉ có trên máy tính. */
</script>

<template>
  <div
    class="hidden h-[61px] shrink-0 items-center gap-4 border-b border-black/30 bg-[#17212b] pr-3 pl-4 lg:flex"
  >
    <PlatformTabs class="max-w-[640px] flex-1" />
    <NewsBell class="ml-auto" />
  </div>
</template>
