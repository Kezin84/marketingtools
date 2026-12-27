<script setup lang="ts">
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import { usePane } from '@/utils/splitPane';

/** Logo nền tảng ở góc ảnh khách, nhìn vào ô là biết đang nhắn ở đâu. */
const pane = usePane()!;
const name = pane.platform === 'page' || pane.platform === 'messenger' ? 'facebook' : pane.platform;
</script>

<template>
  <PlatformIcon
    :name="name"
    class="z-10 -ml-6 h-[18px] w-[18px] shrink-0 self-end rounded-md ring-2 ring-[#17212b]"
  />
</template>
