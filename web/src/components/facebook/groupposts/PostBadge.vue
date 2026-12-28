<script setup lang="ts">
import { POST_COLORS } from '@/utils/groupPlan';

/** Số thứ tự của bài, mỗi bài một màu */
defineProps<{ post: number; big?: boolean }>();
</script>

<template>
  <span
    class="flex shrink-0 items-center justify-center font-bold text-[#0e1621] tabular-nums"
    :class="big ? 'h-(--av) w-(--av) rounded-xl text-base' : 'h-6 w-6 rounded-[7px] text-[13px]'"
    :style="{ backgroundColor: POST_COLORS[post % POST_COLORS.length] }"
    :title="`Bài ${post + 1}`"
    ><span class="sr-only">Bài </span>{{ post + 1 }}</span
  >
</template>
