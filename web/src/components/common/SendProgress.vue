<script setup lang="ts">
import { computed } from 'vue';
import { sendNotes } from '@/utils/sendNotes';
import { uploads } from '@/utils/uploads';

/** Dưới tin mình gửi: phần trăm đang tải, hoặc lý do gửi chậm */
const props = defineProps<{ id: string }>();

const note = computed(() => sendNotes.get(props.id));
const files = computed(() => (note.value?.uploads || []).flatMap((id) => uploads.get(id) || []));
const percent = computed(() => {
  if (!files.value.length || files.value.every((f) => f.phase === 'done')) return null;
  return Math.floor((files.value.reduce((sum, f) => sum + f.sent, 0) / files.value.length) * 100);
});
</script>

<template>
  <div v-if="percent !== null" class="send-progress mt-1 flex items-center justify-end gap-2 px-1">
    <span class="h-1 w-24 overflow-hidden rounded-full bg-white/15">
      <span
        class="block h-full rounded-full bg-(--chat-tick,#7dd3fc) transition-[width] duration-200"
        :style="{ width: `${percent}%` }"
      />
    </span>
    <span class="text-[11px] text-slate-400 tabular-nums">Đang tải {{ percent }}%</span>
  </div>
  <p v-else-if="note?.text" class="send-slow mt-1 px-1 text-right text-[11px] text-slate-400">
    {{ note.text }}
  </p>
</template>
