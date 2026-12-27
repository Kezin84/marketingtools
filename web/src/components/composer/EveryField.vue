<script setup lang="ts">
/** Lặp lại sau mỗi bao lâu */
defineProps<{ label?: string }>();
const value = defineModel<number>('value', { required: true });
const unit = defineModel<'minutes' | 'hours'>('unit', { required: true });
const READY = [
  [15, 'minutes'],
  [30, 'minutes'],
  [45, 'minutes'],
  [1, 'hours'],
  [2, 'hours'],
  [3, 'hours'],
  [4, 'hours'],
  [6, 'hours'],
] as const;
function pick(v: number, u: 'minutes' | 'hours'): void {
  value.value = v;
  unit.value = u;
}
</script>

<template>
  <div>
    <label class="block">
      <span class="mb-1.5 block text-[13px] text-slate-400">{{ label || 'Đăng lại sau mỗi' }}</span>
      <span class="flex gap-2">
        <input
          v-model.number="value"
          type="number"
          class="field"
          :min="unit === 'hours' ? 1 : 5"
          :max="unit === 'hours' ? 24 : 1440"
        />
        <select v-model="unit" class="field !w-28" aria-label="Phút hay giờ">
          <option value="minutes">phút</option>
          <option value="hours">giờ</option>
        </select>
      </span>
    </label>
    <div class="mt-2 flex flex-wrap gap-1.5">
      <button
        v-for="[v, u] in READY"
        :key="v + u"
        type="button"
        class="chip"
        :class="value === v && unit === u ? 'is-on' : ''"
        @click="pick(v, u)"
      >
        {{ v }} {{ u === 'hours' ? 'giờ' : 'phút' }}
      </button>
    </div>
  </div>
</template>
