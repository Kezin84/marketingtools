<script setup lang="ts">
import { computed } from 'vue';
import { Download } from 'lucide-vue-next';
import { formatFileSize } from '@/utils/time';

/** Tệp kèm trong tin: tên, dung lượng, bấm để tải. */
const props = defineProps<{ src: string; name?: string; size?: number }>();

const ext = computed(() => /\.(\w{1,5})$/.exec(props.name || '')?.[1]?.toUpperCase() || '');
</script>

<template>
  <a
    :href="src"
    :download="name || true"
    target="_blank"
    rel="noopener noreferrer"
    class="flex max-w-72 min-w-44 items-center gap-2.5"
  >
    <span
      class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-(--chat-accent) text-[11px] font-bold text-white"
    >
      <template v-if="ext">{{ ext }}</template>
      <Download v-else class="h-5 w-5" />
    </span>
    <span class="min-w-0">
      <span class="line-clamp-2 text-sm leading-snug font-medium break-words">
        {{ name || 'Tệp đính kèm' }}
      </span>
      <span class="block text-xs text-white/60">
        {{ size ? `${formatFileSize(size)}, bấm để tải` : 'Bấm để tải' }}
      </span>
    </span>
  </a>
</template>
