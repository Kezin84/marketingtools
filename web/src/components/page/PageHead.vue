<script setup lang="ts">
import { ArrowLeft } from 'lucide-vue-next';

/** Đầu phần chính, cao bằng đầu khung chat. Có `back` thì điện thoại hiện nút quay lại danh sách. */
withDefaults(defineProps<{ title?: string; sub?: string; back?: boolean }>(), {
  title: '',
  sub: '',
});
defineEmits<{ back: [] }>();
defineSlots<{ lead?(): unknown; title?(): unknown; sub?(): unknown; default?(): unknown }>();
</script>

<template>
  <header
    class="flex h-[61px] shrink-0 items-center gap-3 border-b border-black/30 bg-[#17212b] pr-2 pl-4 max-lg:pl-2"
  >
    <button
      v-if="back"
      type="button"
      class="icon-btn -mr-1.5 lg:hidden"
      aria-label="Quay lại danh sách"
      @click="$emit('back')"
    >
      <ArrowLeft class="h-5 w-5" />
    </button>
    <span v-if="$slots.lead" class="shrink-0" style="--av: 40px"><slot name="lead" /></span>
    <div class="min-w-0 flex-1">
      <slot name="title">
        <h2 class="truncate text-[15.5px] leading-snug font-bold text-white">{{ title }}</h2>
      </slot>
      <slot name="sub">
        <p class="truncate text-xs text-[#93a3b4]">{{ sub }}</p>
      </slot>
    </div>
    <div class="flex shrink-0 items-center gap-1"><slot /></div>
  </header>
</template>
