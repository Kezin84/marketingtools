<script setup lang="ts">
import { computed } from 'vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import type { MediaAttachment } from '@/types';
import type { OutreachFile } from '@/utils/outreachApi';

/** Bong bóng xem trước cho tin chữ thường kèm tệp */
const props = withDefaults(
  defineProps<{ text: string; files?: OutreachFile[]; tag?: string; time?: string; on?: boolean; press?: boolean }>(),
  { files: () => [], tag: '', time: '' }
);
defineSlots<{ avatar?(): unknown }>();
const html = computed(() =>
  props.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
);
const media = computed<MediaAttachment[]>(() =>
  props.files.map((f) => ({
    id: f.filename,
    filename: f.filename,
    originalName: f.name,
    mimeType: f.mimeType,
    size: 0,
    kind: f.mimeType.startsWith('image/')
      ? 'photo'
      : f.mimeType.startsWith('video/')
        ? 'video'
        : 'document',
  }))
);
</script>

<template>
  <TelegramBubble :html="html" :files="media" :tag="tag" :time="time" :on="on" :press="press">
    <template v-if="$slots.avatar" #avatar><slot name="avatar" /></template>
  </TelegramBubble>
</template>
