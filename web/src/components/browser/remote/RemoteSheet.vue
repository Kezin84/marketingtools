<script setup lang="ts">
import { X } from 'lucide-vue-next';

/** Bảng trượt từ dưới lên, nằm ngay trong màn hình điều khiển để xoay theo nó. */
defineProps<{ title: string; sub?: string }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <div
    class="absolute inset-0 z-20 flex items-end justify-center bg-black/55"
    @click.self="emit('close')"
  >
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      class="flex max-h-[86%] w-full max-w-lg flex-col rounded-t-2xl bg-[#17212b] pb-[env(safe-area-inset-bottom)]"
    >
      <header class="flex shrink-0 items-center gap-2 py-2 pr-2 pl-4">
        <div class="min-w-0 flex-1">
          <h3 class="truncate text-base font-bold text-white">{{ title }}</h3>
          <p v-if="sub" class="text-[13px] text-[#a9b8c7]">{{ sub }}</p>
        </div>
        <button type="button" class="icon-btn !h-11 !w-11" aria-label="Đóng" @click="emit('close')">
          <X class="h-5 w-5" />
        </button>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3"><slot /></div>
    </section>
  </div>
</template>
