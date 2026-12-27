<script setup lang="ts">
import SeenFaces from '@/components/common/SeenFaces.vue';
import type { Viewer } from '@/utils/viewers';

/** Dòng dưới tin của mình: chat riêng là ảnh khách, nhóm bấm vào xem được tên từng người */
defineProps<{ viewers: Viewer[]; count?: number; group: boolean }>();
defineEmits<{ open: [] }>();
</script>

<template>
  <div class="seen-mark mt-1 flex justify-end text-[11px] text-[#8a9bac]">
    <button
      v-if="group"
      type="button"
      class="flex cursor-pointer items-center gap-1.5 transition hover:text-slate-200"
      @click="$emit('open')"
    >
      <span>Đã xem</span>
      <SeenFaces :viewers="viewers" :count="count" :max="5" />
    </button>
    <SeenFaces v-else :viewers="viewers" />
  </div>
</template>
