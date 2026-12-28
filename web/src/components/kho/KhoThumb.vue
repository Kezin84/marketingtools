<script setup lang="ts">
import { ref, watch } from 'vue';
import { Film, Image as ImageIcon } from 'lucide-vue-next';
import type { MediaAttachment } from '@/types';
import { khoThumb } from '@/utils/khoThumb';

/** Ảnh nhỏ của một tệp trong kho. */
const props = defineProps<{ file: MediaAttachment; alt?: string }>();
const src = ref('');
watch(
  () => props.file.filename,
  async (name) => {
    src.value = '';
    const got = await khoThumb(props.file).catch(() => '');
    if (props.file.filename === name) src.value = got;
  },
  { immediate: true }
);
</script>

<template>
  <img v-if="src" :src="src" :alt="alt || ''" class="object-cover" />
  <span v-else class="flex items-center justify-center text-white/50">
    <component :is="file.kind === 'video' ? Film : ImageIcon" class="h-5 w-5" />
  </span>
</template>
