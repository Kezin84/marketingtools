<script setup lang="ts">
import { computed } from 'vue';
import { Timer } from 'lucide-vue-next';
import ChipPop from '@/components/page/ChipPop.vue';

/** Ô "Nghỉ giữa hai nhóm" */
const props = withDefaults(
  defineProps<{
    speeds: ReadonlyArray<readonly [name: string, min: number, max: number]>;
    floor: number;
    note?: string;
    over?: string;
    unit?: 'giây' | 'phút';
  }>(),
  { note: '', over: 'Nghỉ giữa hai nhóm', unit: 'giây' }
);
const min = defineModel<number | ''>('min', { required: true });
const max = defineModel<number | ''>('max', { required: true });
const label = computed(() =>
  Number(max.value) ? `${min.value || 0} tới ${max.value} ${props.unit}` : 'Đăng liền nhau'
);
const isOn = (a: number, b: number): boolean => min.value === a && max.value === b;
function pick(a: number, b: number): void {
  min.value = a;
  max.value = b;
}
</script>

<template>
  <ChipPop :over="over" :label="label" :icon="Timer">
    <p class="font-semibold text-white">{{ over }}</p>
    <div class="mt-2.5 flex flex-wrap gap-1.5">
      <button
        v-for="[name, a, b] in speeds"
        :key="name"
        type="button"
        class="chip"
        :class="isOn(a, b) ? 'is-on' : ''"
        :aria-pressed="isOn(a, b)"
        @click="pick(a, b)"
      >
        {{ name }}
      </button>
    </div>
    <div class="mt-3 flex items-center gap-2">
      Từ
      <input
        v-model.number="min"
        type="number"
        inputmode="numeric"
        :min="floor"
        :aria-label="`Ít nhất bao nhiêu ${unit}`"
        class="field !w-20 text-center"
      />
      tới
      <input
        v-model.number="max"
        type="number"
        inputmode="numeric"
        :min="floor"
        :aria-label="`Nhiều nhất bao nhiêu ${unit}`"
        class="field !w-20 text-center"
      />
      {{ unit }}
    </div>
    <p class="mt-3 text-xs text-[#93a3b4]">
      {{
        note || 'Nghỉ ngẫu nhiên trong khoảng này cho giống người thật. Mỗi nick một hàng riêng.'
      }}
    </p>
  </ChipPop>
</template>
