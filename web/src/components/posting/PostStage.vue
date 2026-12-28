<script setup lang="ts">
/** Nền khung chat của phần xem trước bài */
defineProps<{ empty: boolean }>();
</script>

<template>
  <div class="tg-chat-bg min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5">
    <div class="flex min-h-full flex-col justify-center">
      <p
        v-if="empty"
        class="mx-auto rounded-full bg-[#1c2935]/90 px-3 py-1 text-center text-xs font-semibold text-slate-200"
      >
        Soạn bài rồi xem ở đây
      </p>
      <slot v-else />
    </div>
  </div>
</template>
