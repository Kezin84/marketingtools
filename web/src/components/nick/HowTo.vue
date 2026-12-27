<script setup lang="ts">
/** Khung hướng dẫn cạnh phần đăng nhập. */
defineProps<{ title: string }>();
defineSlots<{ default(): unknown; note?(): unknown }>();
</script>

<template>
  <aside class="pcard self-start text-[13.5px] text-slate-300">
    <h3 class="font-semibold text-white">{{ title }}</h3>
    <ol class="mt-2 list-decimal space-y-1.5 pl-4.5 marker:text-[#7f8fa0]">
      <slot />
    </ol>
    <div v-if="$slots.note" class="mt-3 space-y-2 text-[13px] text-[#93a3b4]">
      <slot name="note" />
    </div>
  </aside>
</template>
