<script setup lang="ts">
import { computed } from 'vue';
import { shortAgo, timeAgoAt } from '@/utils/clock';

/** Góc ảnh đại diện: chấm xanh = đang hoạt động, "12p" = hoạt động 12 phút trước. */
const props = defineProps<{ online?: boolean; at?: number }>();

const ago = computed(() => (props.online ? '' : shortAgo(props.at)));
const title = computed(() =>
  props.online ? 'Đang hoạt động' : `Hoạt động ${timeAgoAt(props.at || 0)}`
);
</script>

<template>
  <span
    v-if="online"
    role="img"
    class="absolute -right-px -bottom-px h-3.5 w-3.5 rounded-full border-2 border-(--row-bg,#17212b) bg-emerald-500"
    :title="title"
    :aria-label="title"
  />
  <span
    v-else-if="ago"
    role="img"
    class="absolute -right-1.5 -bottom-1 rounded-full border-2 border-(--row-bg,#17212b) bg-green-900 px-1 text-[9.5px] leading-[13px] font-bold whitespace-nowrap text-green-300"
    :title="title"
    :aria-label="title"
    >{{ ago }}</span
  >
</template>
