<script setup lang="ts">
import type { Component } from 'vue';

/** Hai ba mục đổi qua lại, dạng thanh liền nhau. */
defineProps<{
  tabs: Array<{ id: string; label: string; count?: number; icon?: Component }>;
  label?: string;
  /** Mỗi mục rộng theo chữ của nó thay vì chia đều */
  fit?: boolean;
}>();
const picked = defineModel<string>({ required: true });
</script>

<template>
  <div role="tablist" :aria-label="label" class="flex gap-1 rounded-xl bg-[#0e1621] p-1">
    <button
      v-for="t in tabs"
      :key="t.id"
      type="button"
      role="tab"
      :aria-selected="picked === t.id"
      class="flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold whitespace-nowrap transition"
      :class="[
        fit ? 'flex-auto' : 'flex-1',
        picked === t.id
          ? 'bg-(--chat-own) text-white'
          : 'text-[#b7c4d1] hover:bg-white/5 hover:text-white',
      ]"
      @click="picked = t.id"
    >
      <component :is="t.icon" v-if="t.icon" class="h-4 w-4 shrink-0" />
      <span class="truncate">{{ t.label }}</span>
      <span v-if="t.count" class="tabular-nums opacity-85">{{ t.count }}</span>
    </button>
  </div>
</template>
