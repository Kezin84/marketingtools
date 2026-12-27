<script setup lang="ts">
/** Nền khung chat có hoa văn, nội dung dồn xuống dưới như cuộc trò chuyện thật. */
withDefaults(defineProps<{ note?: string }>(), { note: '' });
defineSlots<{ default(): unknown }>();
</script>

<template>
  <div class="tg-chat-bg min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 py-4 lg:px-5">
    <div class="flex min-h-full flex-col justify-end gap-2.5">
      <span
        v-if="note"
        class="mx-auto rounded-full bg-[#1c2935]/90 px-3 py-1 text-center text-xs font-semibold text-slate-200"
        >{{ note }}</span
      >
      <slot />
    </div>
  </div>
</template>
