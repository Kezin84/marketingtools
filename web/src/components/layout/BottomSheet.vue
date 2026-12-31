<script setup lang="ts">
import { X } from 'lucide-vue-next';
import { vSheetDrag } from '@/utils/sheetDrag';

/** Bảng trượt lên từ dưới, kéo xuống để đóng, chỉ dùng trên điện thoại */
defineProps<{ open: boolean; title: string; sub?: string }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end bg-black/60 lg:hidden"
        @click.self="emit('close')"
      >
        <section
          v-sheet-drag="() => emit('close')"
          role="dialog"
          aria-modal="true"
          :aria-label="title"
          class="relative flex max-h-[82dvh] w-full flex-col rounded-t-[22px] bg-[#17212b] text-slate-100 shadow-2xl"
          style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom))"
        >
          <div
            class="absolute top-1.5 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-white/20"
          />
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
    </Transition>
  </Teleport>
</template>
