<script setup lang="ts">
import { computed } from 'vue';
import { Bookmark, Check, Plus } from 'lucide-vue-next';
import BulkStep from '@/components/outreach/BulkStep.vue';

/** Bước 1: bấm các bộ nhóm đã lưu, hoặc tự chọn nhóm */
const props = defineProps<{
  sets: Array<{ id: string; name: string; count: number; on: boolean }>;
  total: number;
  /** "Đăng bằng 3 nick" */
  by: string;
  wide: boolean;
  setsTitle?: string;
}>();
const emit = defineEmits<{ toggle: [id: string]; pick: []; list: []; sets: [] }>();
defineSlots<{ faces(p: { max: number }): unknown }>();

const MAX = 8;
/** Bộ đang chọn đứng trước, để không bị khuất khi có nhiều bộ */
const shown = computed(() => {
  const all = props.sets.filter((s) => s.count);
  if (all.length <= MAX) return all;
  return [...all].sort((a, b) => Number(b.on) - Number(a.on)).slice(0, MAX);
});
</script>

<template>
  <BulkStep
    :n="1"
    title="Đăng ở đâu"
    :sub="shown.length ? 'Bấm một bộ nhóm đã lưu, hoặc tự chọn' : 'Chọn nhóm muốn đăng'"
  >
    <template #end>
      <button type="button" class="pbtn" @click="emit('pick')">
        <Plus class="h-4 w-4" /> Chọn nhóm
      </button>
    </template>
    <div v-if="sets.length" class="flex flex-wrap gap-1.5">
      <button
        v-for="s in shown"
        :key="s.id"
        type="button"
        class="chip min-w-0"
        :class="s.on ? 'is-on' : ''"
        :aria-pressed="s.on"
        @click="emit('toggle', s.id)"
      >
        <Check v-if="s.on" class="h-3.5 w-3.5 shrink-0" />
        <span class="max-w-44 truncate">{{ s.name }}</span>
        <span class="tabular-nums opacity-75">{{ s.count }}</span>
      </button>
      <button type="button" class="chip" :title="setsTitle" @click="emit('sets')">
        <Bookmark class="h-3.5 w-3.5" /> Bộ đã lưu
      </button>
    </div>
    <div v-if="total" class="flex min-w-0 items-center gap-3">
      <span class="faces flex shrink-0 -space-x-2" style="--av: 34px" aria-hidden="true">
        <slot name="faces" :max="wide ? 6 : 3" />
      </span>
      <div class="min-w-0 flex-1">
        <b class="block truncate text-white">{{ total }} nơi sẽ đăng</b>
        <span class="block truncate text-[13px] text-[#93a3b4]">{{ by }}</span>
      </div>
      <button
        type="button"
        class="shrink-0 cursor-pointer text-[13px] text-(--chat-tick) hover:underline"
        @click="emit('list')"
      >
        Xem danh sách
      </button>
    </div>
  </BulkStep>
</template>

<style scoped>
.faces > :slotted(*) {
  border-radius: 9999px;
  box-shadow: 0 0 0 2px #17212b;
}
</style>
