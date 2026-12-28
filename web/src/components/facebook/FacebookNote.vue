<script setup lang="ts">
import { Loader2 } from 'lucide-vue-next';

/** Khung nhỏ trong trang: phần Trang Facebook đang thiếu gì, bấm đâu để sửa. */
defineProps<{ loading?: boolean; title?: string; text?: string }>();
</script>

<template>
  <p v-if="loading" class="flex items-center gap-2 px-1 text-[13px] text-[#93a3b4]">
    <Loader2 class="h-4 w-4 animate-spin" /> Đang tải các Trang
  </p>
  <div v-else class="flex flex-wrap items-center gap-3 rounded-xl bg-[#8a5d10]/25 px-3.5 py-3">
    <div class="min-w-0 flex-1 basis-56">
      <b class="block text-white">{{ title }}</b>
      <span class="block text-[13px] leading-snug text-[#ffd685]">{{ text }}</span>
    </div>
    <slot />
  </div>
</template>
