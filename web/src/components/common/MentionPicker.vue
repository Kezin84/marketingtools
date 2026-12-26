<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { AtSign, Loader2 } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import type { ChatMember } from '@/utils/chatMentions';

/** Danh sách người trong nhóm, hiện trên ô nhập khi gõ @ */
const props = defineProps<{
  list: ChatMember[];
  index: number;
  loading: boolean;
  error: string;
  photo: (m: ChatMember) => string;
}>();
const emit = defineEmits<{ pick: [m: ChatMember] }>();

const box = ref<HTMLElement | null>(null);
watch(
  () => props.index,
  () =>
    void nextTick(() =>
      box.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    )
);
</script>

<template>
  <div
    ref="box"
    role="listbox"
    aria-label="Tag thành viên trong nhóm"
    class="absolute right-2.5 bottom-full left-2.5 z-30 mb-2 max-h-64 overflow-y-auto rounded-2xl border border-slate-700/90 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur lg:right-auto lg:left-4 lg:w-80"
  >
    <p class="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-(--chat-tick)">
      <AtSign class="h-3 w-3" /> Tag thành viên trong nhóm
      <Loader2 v-if="loading" class="ml-auto h-3 w-3 animate-spin text-slate-400" />
    </p>
    <p v-if="error && !list.length" class="px-2.5 py-2 text-xs text-slate-300">{{ error }}</p>
    <button
      v-for="(m, i) in list"
      :key="m.id"
      type="button"
      role="option"
      :aria-selected="i === index"
      class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-sm transition"
      :class="
        i === index ? 'bg-(--chat-accent)/25 text-white' : 'text-slate-200 hover:bg-slate-800'
      "
      @mousedown.prevent
      @click="emit('pick', m)"
    >
      <FacebookAvatar :src="photo(m)" :name="m.name" size="sm" />
      <span class="min-w-0 truncate font-medium">{{ m.name }}</span>
    </button>
  </div>
</template>
