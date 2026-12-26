<script setup lang="ts">
import { X } from 'lucide-vue-next';

/** Bảng trượt lên từ dưới, chỉ dùng trên điện thoại */
defineProps<{ title: string; sub?: string }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-end bg-black/60 lg:hidden"
      @click.self="emit('close')"
    >
      <section
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        class="flex max-h-[82dvh] w-full flex-col rounded-t-[22px] bg-[#17212b] text-slate-100 shadow-2xl"
        style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom))"
      >
        <div class="flex shrink-0 items-center gap-2 py-3 pr-2.5 pl-5">
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-base font-bold text-white">{{ title }}</h2>
            <p v-if="sub" class="truncate text-[13px] text-[#93a3b4]">{{ sub }}</p>
          </div>
          <button type="button" class="icon-btn" aria-label="Đóng" @click="emit('close')">
            <X class="h-5 w-5" />
          </button>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto px-3"><slot /></div>
      </section>
    </div>
  </Teleport>
</template>
