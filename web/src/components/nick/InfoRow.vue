<script setup lang="ts">
/** Một dòng trong thẻ chi tiết: tên việc, tình trạng, nút bên phải. */
withDefaults(
  defineProps<{ title: string; sub?: string; tone?: 'dim' | 'good' | 'wait' | 'bad' }>(),
  {
    sub: '',
    tone: 'dim',
  }
);
defineSlots<{ default?(): unknown; sub?(): unknown; more?(): unknown }>();
const TONE = {
  dim: 'text-[#93a3b4]',
  good: 'text-[#7ee0a0]',
  wait: 'text-[#ffc857]',
  bad: 'text-[#ffb4a8]',
};
</script>

<template>
  <div class="border-t border-black/25 py-3 first:border-t-0 first:pt-0 last:pb-0">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div class="min-w-[170px] flex-1">
        <p class="text-sm font-semibold text-white">{{ title }}</p>
        <div class="text-[13px] break-words" :class="TONE[tone]">
          <slot name="sub">{{ sub }}</slot>
        </div>
      </div>
      <div v-if="$slots.default" class="flex shrink-0 flex-wrap items-center gap-2"><slot /></div>
    </div>
    <slot name="more" />
  </div>
</template>
