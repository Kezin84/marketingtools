<script setup lang="ts">
import { Check } from 'lucide-vue-next';

/** Ô tròn chọn nick ở cuối dòng */
defineProps<{ on: boolean; label: string }>();
defineEmits<{ flip: [] }>();
</script>

<template>
  <button
    type="button"
    role="checkbox"
    :aria-checked="on"
    :aria-label="label"
    class="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full"
    :class="on ? 'bg-(--chat-main) text-white' : 'border-2 border-white/25 hover:border-white/50'"
    @click.stop="$emit('flip')"
  >
    <Check v-if="on" class="h-3.5 w-3.5" />
  </button>
</template>
