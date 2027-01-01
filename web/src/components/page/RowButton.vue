<script setup lang="ts">
import type { Component } from 'vue';
import { ChevronRight } from 'lucide-vue-next';

/** Một dòng trong thẻ cài đặt, bấm vào thì mở bảng chi tiết. */
defineProps<{ icon: Component; title: string; sub: string; warn?: boolean }>();
</script>

<template>
  <button
    type="button"
    class="flex w-full cursor-pointer items-center gap-3.5 py-3 text-left disabled:pointer-events-none disabled:opacity-40"
  >
    <component :is="icon" class="h-5.5 w-5.5 shrink-0 text-[#a9b8c7]" />
    <span class="min-w-0 flex-1">
      <span class="block text-[15px] leading-5 font-semibold text-white">{{ title }}</span>
      <span
        class="block text-[13.5px] leading-[18px]"
        :class="warn ? 'text-[#ffc857]' : 'text-[#a9b8c7]'"
        >{{ sub }}</span
      >
    </span>
    <ChevronRight class="h-5 w-5 shrink-0 text-[#a9b8c7]" />
  </button>
</template>
