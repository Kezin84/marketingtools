<script setup lang="ts">
import { computed } from 'vue';
import { ExternalLink } from 'lucide-vue-next';
import SidePanel from '@/components/page/SidePanel.vue';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { timeAgo } from '@/utils/clock';
import type { BumpLog } from '@/utils/facebookApi';

/** Các lượt đã chấm của một bài */
const props = defineProps<{ postId: string }>();
const emit = defineEmits<{ close: [] }>();
const store = useFacebookBumpStore();

const logs = computed(() =>
  (store.state?.log || []).filter((l) => l.postId === props.postId).slice(0, 30)
);
const STATE: Record<BumpLog['state'], { label: string; tone: string }> = {
  done: { label: 'Đã chấm', tone: 'text-[#7ee0a0]' },
  failed: { label: 'Lỗi', tone: 'text-[#ffb4a8]' },
  unsure: { label: 'Chưa chắc', tone: 'text-[#ffc857]' },
  skipped: { label: 'Bỏ lượt', tone: 'text-[#93a3b4]' },
};
const MEDIA = { photo: 'Ảnh', video: 'Video', sticker: 'Nhãn dán' } as const;
const content = (l: BumpLog): string =>
  [l.media && `[${MEDIA[l.media]}]`, l.text].filter(Boolean).join(' ');
</script>

<template>
  <SidePanel title="Đã chấm" sub="30 lượt gần nhất" @close="emit('close')">
    <p v-if="!logs.length" class="py-10 text-center text-[#93a3b4]">Chưa chấm lượt nào.</p>
    <ul v-else class="-my-3 divide-y divide-black/25">
      <li v-for="l in logs" :key="l.id" class="py-3">
        <p class="flex items-baseline gap-2">
          <b class="min-w-0 truncate text-white">{{ l.actorName }}</b>
          <span class="shrink-0 text-[13px] font-semibold" :class="STATE[l.state].tone">{{
            STATE[l.state].label
          }}</span>
          <span class="ml-auto shrink-0 text-xs text-[#93a3b4]">{{ timeAgo(l.at) }}</span>
        </p>
        <p v-if="content(l)" class="mt-0.5 line-clamp-2 break-words">{{ content(l) }}</p>
        <p v-if="l.error" class="mt-0.5 text-[13px] break-words text-[#93a3b4]">{{ l.error }}</p>
        <a
          v-if="l.url"
          :href="l.url"
          target="_blank"
          rel="noopener noreferrer"
          class="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-(--chat-tick) hover:underline"
          >Xem trên Facebook<ExternalLink class="h-3 w-3"
        /></a>
      </li>
    </ul>
  </SidePanel>
</template>
