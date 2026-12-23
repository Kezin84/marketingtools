<script setup lang="ts">
import { ref, watch } from 'vue';
import TimeInput24 from './TimeInput24.vue';

/** Thay cho type="datetime-local": giá trị vẫn là "YYYY-MM-DDTHH:mm", thiếu ngày hoặc giờ thì là '' */
const model = defineModel<string>();

const date = ref('');
const time = ref('');
const joined = () => (date.value && time.value ? `${date.value}T${time.value}` : '');

watch(
  model,
  (value) => {
    const next = (value || '').slice(0, 16);
    if (next === joined()) return;
    [date.value, time.value] = next ? [next.slice(0, 10), next.slice(11)] : ['', ''];
  },
  { immediate: true }
);
watch([date, time], () => {
  if (joined() !== (model.value || '').slice(0, 16)) model.value = joined();
});
</script>

<template>
  <div class="flex items-center gap-2">
    <input
      v-model="date"
      type="date"
      aria-label="Ngày"
      class="min-w-0 flex-1 bg-transparent outline-none [color-scheme:dark]"
    />
    <TimeInput24 v-model="time" class="shrink-0 border-l border-slate-700 pl-2" />
  </div>
</template>
