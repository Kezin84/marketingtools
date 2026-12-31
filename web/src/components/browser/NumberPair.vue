<script setup lang="ts">
/** Hai ô số "từ ... tới ...", số sau không nhỏ hơn số trước. */
const props = withDefaults(
  defineProps<{ label: string; unit: string; min?: number; max?: number }>(),
  { min: 1, max: 600 }
);
const from = defineModel<number>('from', { required: true });
const to = defineModel<number>('to', { required: true });
const clamp = (e: Event): number => {
  const box = e.target as HTMLInputElement;
  const n = Math.max(props.min, Math.min(props.max, Math.round(Number(box.value)) || props.min));
  box.value = String(n);
  return n;
};
function setFrom(e: Event): void {
  from.value = clamp(e);
  if (to.value < from.value) to.value = from.value;
}
function setTo(e: Event): void {
  to.value = clamp(e);
  if (from.value > to.value) from.value = to.value;
}
</script>

<template>
  <div>
    <p class="mb-1.5 font-semibold text-white">{{ label }}</p>
    <div class="flex items-center gap-2 text-[#93a3b4]">
      <input
        type="number"
        class="field !w-19 text-center tabular-nums"
        :min="min"
        :max="max"
        :value="from"
        :aria-label="`${label}, từ`"
        @change="setFrom"
      />
      tới
      <input
        type="number"
        class="field !w-19 text-center tabular-nums"
        :min="min"
        :max="max"
        :value="to"
        :aria-label="`${label}, tới`"
        @change="setTo"
      />
      {{ unit }}
    </div>
  </div>
</template>
