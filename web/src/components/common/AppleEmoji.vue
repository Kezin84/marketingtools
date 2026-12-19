<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { getAppleEmojiUrls } from '@/utils/appleEmoji';

const props = withDefaults(
  defineProps<{
    emoji: string;
    size?: number;
  }>(),
  {
    size: 20,
  }
);

const step = ref<0 | 1 | 2>(0);

const urls = computed(() => getAppleEmojiUrls(props.emoji));

watch(
  () => props.emoji,
  () => {
    step.value = 0;
  }
);

const currentSrc = computed(() => {
  if (step.value === 0) return urls.value[0];
  if (step.value === 1) return urls.value[1] || '';
  return '';
});

function handleError() {
  if (step.value === 0 && urls.value[1]) {
    step.value = 1;
  } else {
    step.value = 2;
  }
}
</script>

<template>
  <img
    v-if="currentSrc"
    :src="currentSrc"
    :alt="emoji"
    loading="lazy"
    decoding="async"
    draggable="false"
    class="inline-block shrink-0 select-none object-contain"
    :style="{ width: `${size}px`, height: `${size}px` }"
    @error="handleError"
  />
  <span v-else class="inline-flex items-center justify-center leading-none" :style="{ fontSize: `${size}px` }">
    {{ emoji }}
  </span>
</template>
