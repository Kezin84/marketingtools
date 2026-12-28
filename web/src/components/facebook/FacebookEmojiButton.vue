<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { Smile } from 'lucide-vue-next';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import { COMPOSER_EMOJIS } from '@/utils/composerEmojis';

withDefaults(defineProps<{ placement?: 'up' | 'down'; align?: 'left' | 'right' }>(), {
  placement: 'up',
  align: 'right',
});
const emit = defineEmits<{ pick: [emoji: string] }>();

const open = ref(false);
const root = ref<HTMLElement | null>(null);

function onOutside(e: Event): void {
  if (open.value && !root.value?.contains(e.target as Node)) open.value = false;
}
onMounted(() => document.addEventListener('pointerdown', onOutside));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutside));
</script>

<template>
  <div ref="root" class="relative shrink-0" @keydown.esc="open = false">
    <button
      type="button"
      class="flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95"
      :class="
        open
          ? 'bg-white/10 text-white'
          : 'cursor-pointer text-[#93a3b4] hover:bg-white/8 hover:text-white'
      "
      title="Chèn biểu cảm"
      aria-label="Chèn biểu cảm"
      :aria-expanded="open"
      @click="open = !open"
    >
      <Smile class="h-4.5 w-4.5" />
    </button>
    <div
      v-if="open"
      class="absolute z-20 grid w-[232px] grid-cols-6 gap-0.5 rounded-2xl border border-white/10 bg-[#1d2935] p-1.5 shadow-2xl"
      :class="[
        placement === 'up' ? 'bottom-full mb-2' : 'top-full mt-2',
        align === 'left' ? 'left-0' : 'right-0',
      ]"
    >
      <button
        v-for="em in COMPOSER_EMOJIS"
        :key="em"
        type="button"
        class="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/10"
        :aria-label="`Chèn ${em}`"
        @mousedown.prevent
        @click="emit('pick', em)"
      >
        <AppleEmoji :emoji="em" :size="22" />
      </button>
    </div>
  </div>
</template>
