<script setup lang="ts">
/** Phần cuộn dưới đầu trang, nội dung nằm giữa và không quá rộng. */
defineProps<{ wide?: boolean }>();
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] p-4 text-sm text-slate-200 lg:p-5">
    <div class="mx-auto space-y-3.5" :class="wide ? 'max-w-[920px]' : 'max-w-[760px]'">
      <slot />
    </div>
  </div>
</template>
