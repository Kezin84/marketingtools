<script setup lang="ts">
import type { Component } from 'vue';

/** Nút lớn trong bảng chọn: tên việc và một câu nói rõ bấm vào thì sao. */
defineProps<{ icon: Component; title: string; sub: string; danger?: boolean }>();
</script>

<template>
  <button
    type="button"
    class="flex w-full cursor-pointer items-center gap-3.5 rounded-2xl p-3.5 text-left disabled:pointer-events-none disabled:opacity-40"
    :class="danger ? 'bg-[#3a2529] hover:bg-[#482c31]' : 'bg-[#22303d] hover:bg-[#2b3a49]'"
  >
    <span
      class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-white/7"
      :class="danger ? 'text-[#ffb4a8]' : 'text-[#8fd0ff]'"
    >
      <component :is="icon" class="h-5.5 w-5.5" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="block text-base leading-[21px] font-semibold text-white">{{ title }}</span>
      <span class="block text-sm leading-[19px] text-[#b9c6d2]">{{ sub }}</span>
    </span>
  </button>
</template>
