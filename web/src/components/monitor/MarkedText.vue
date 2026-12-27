<script setup lang="ts">
import { computed } from 'vue';
import { markWords } from '@/utils/hitText';

/** Chữ thường, từ khoá tô vàng */
const props = defineProps<{ text: string; words: string[] }>();
const parts = computed(() => markWords(props.text, props.words));
</script>

<template>
  <span class="block"
    ><template v-for="(p, i) in parts" :key="i"
      ><b v-if="p.hit" class="font-bold text-[#ffc857]">{{ p.text }}</b
      ><template v-else>{{ p.text }}</template></template
    ></span
  >
</template>
