<script setup lang="ts">
import { ExternalLink } from 'lucide-vue-next';
import { openableLink } from '@/utils/telegramLink';

/** Bài đang được thả tim, bình luận. App chỉ giữ link nên không hiện được chữ và ảnh của bài. */
defineProps<{ label: string; link: string; hearts?: Array<{ icon: string; n?: number }> }>();
</script>

<template>
  <div class="max-w-[min(430px,92%)] rounded-2xl rounded-bl-md bg-[#1c2a37] p-3 text-sm">
    <p class="font-bold text-(--chat-tick)">{{ label }}</p>
    <a
      :href="openableLink(link)"
      target="_blank"
      rel="noopener noreferrer"
      class="mt-1.5 flex items-center gap-2.5 rounded-xl bg-white/5 px-3 py-2.5 text-slate-200 hover:bg-white/10"
    >
      <ExternalLink class="h-4 w-4 shrink-0 text-slate-400" />
      <span class="min-w-0 truncate">{{ link.replace(/^https?:\/\//, '') }}</span>
    </a>
    <div v-if="hearts?.length" class="mt-2.5 flex flex-wrap gap-1.5">
      <span
        v-for="h in hearts"
        :key="h.icon"
        class="rounded-full bg-(--chat-own)/70 px-2.5 py-1 text-[13px] font-semibold tabular-nums"
        >{{ h.icon }}<template v-if="h.n"> {{ h.n }}</template></span
      >
    </div>
  </div>
</template>
