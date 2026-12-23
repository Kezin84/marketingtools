<script setup lang="ts">
import { computed } from 'vue';

/**
 * Ô chọn giờ luôn hiện 00-23. Ô type="time" của trình duyệt theo ngôn ngữ của máy nên có máy hiện SA/CH.
 * Giá trị vẫn là "HH:mm", để trống là ''.
 */
defineProps<{ disabled?: boolean }>();
const model = defineModel<string>();

const two = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => two(i));
const MINUTES = Array.from({ length: 60 }, (_, i) => two(i));

const parts = computed(() => /^(\d{2}):(\d{2})/.exec(model.value || ''));
const hour = computed({
  get: () => parts.value?.[1] || '',
  set: (h: string) => (model.value = `${h}:${minute.value || '00'}`),
});
const minute = computed({
  get: () => parts.value?.[2] || '',
  set: (m: string) => (model.value = `${hour.value}:${m}`),
});

const selectClass =
  'min-w-0 cursor-pointer appearance-none rounded bg-transparent px-1.5 text-center tabular-nums outline-none hover:bg-slate-700/50 focus:bg-slate-700/70 disabled:cursor-not-allowed disabled:hover:bg-transparent';
</script>

<template>
  <span class="inline-flex items-center" :class="disabled ? 'opacity-45' : ''" role="group">
    <select v-model="hour" :disabled="disabled" aria-label="Giờ" :class="selectClass">
      <option v-if="!hour" value="" disabled class="bg-slate-900">--</option>
      <option v-for="h in HOURS" :key="h" :value="h" class="bg-slate-900 text-slate-100">{{ h }}</option>
    </select>
    <span aria-hidden="true">:</span>
    <select v-model="minute" :disabled="disabled || !hour" aria-label="Phút" :class="selectClass">
      <option v-if="!minute" value="" disabled class="bg-slate-900">--</option>
      <option v-for="m in MINUTES" :key="m" :value="m" class="bg-slate-900 text-slate-100">{{ m }}</option>
    </select>
  </span>
</template>
