<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus } from 'lucide-vue-next';
import TimeInput24 from '@/components/common/TimeInput24.vue';

/** Bấm chọn nhiều giờ trong ngày, giờ nào không có sẵn thì thêm tay */
const times = defineModel<string[]>({ required: true });
const READY = [
  '07:30',
  '08:30',
  '10:00',
  '11:30',
  '12:00',
  '14:00',
  '16:00',
  '18:00',
  '20:00',
  '21:30',
];
const typed = ref('09:00');
const all = computed(() => [...new Set([...READY, ...times.value])].sort());
function flip(t: string): void {
  times.value = times.value.includes(t)
    ? times.value.filter((x) => x !== t)
    : [...times.value, t].sort();
}
function add(): void {
  if (/^\d{2}:\d{2}$/.test(typed.value) && !times.value.includes(typed.value)) flip(typed.value);
}
</script>

<template>
  <div class="space-y-2.5">
    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="t in all"
        :key="t"
        type="button"
        class="chip tabular-nums"
        :class="times.includes(t) ? 'is-on' : ''"
        :aria-pressed="times.includes(t)"
        @click="flip(t)"
      >
        {{ t }}
      </button>
    </div>
    <div class="flex items-center gap-2">
      <span class="field flex !w-auto items-center"><TimeInput24 v-model="typed" /></span>
      <button type="button" class="pbtn" @click="add"><Plus class="h-4 w-4" /> Thêm giờ</button>
    </div>
  </div>
</template>
