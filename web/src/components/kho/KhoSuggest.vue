<script setup lang="ts">
import { filesText, khoText, type KhoItem } from '@/utils/kho';

/** Gõ / trong ô nhắn thì hiện các mẫu khớp, Enter lấy mẫu đầu tiên. */
defineProps<{ items: KhoItem[] }>();
const emit = defineEmits<{ pick: [item: KhoItem] }>();
const about = (item: KhoItem): string =>
  [filesText(item.attachments), khoText(item)].filter(Boolean).join(', ');
</script>

<template>
  <div
    v-if="items.length"
    class="kho-suggest chat-pop absolute right-3 bottom-full left-3 z-20 mb-2 max-h-64 overflow-y-auto rounded-2xl bg-[#1c2835] p-1.5 shadow-2xl ring-1 ring-black/30"
  >
    <button
      v-for="(item, i) in items"
      :key="item.id"
      type="button"
      class="flex w-full cursor-pointer items-baseline gap-3 rounded-xl px-3 py-2 text-left text-[13px] hover:bg-white/7"
      :class="i === 0 && 'bg-white/5'"
      @mousedown.prevent
      @click="emit('pick', item)"
    >
      <span class="min-w-0 flex-1">
        <span class="block truncate font-semibold text-white">{{ item.title }}</span>
        <span class="block truncate text-xs text-[#93a3b4]">{{ about(item) }}</span>
      </span>
      <span class="shrink-0 font-semibold text-(--chat-tick)">/{{ item.shortcut }}</span>
    </button>
  </div>
</template>
