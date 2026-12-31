<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, X } from 'lucide-vue-next';
import type { PcSchedule } from '@/utils/pcBrowserApi';
import { everyText, hourText } from '@/utils/pcSchedule';

/** Khi nào chạy: bấm mới chạy, lặp lại, hoặc đúng giờ mỗi ngày. */
defineProps<{ onceLabel?: string }>();
const schedule = defineModel<PcSchedule>({ required: true });
const HOURS = [0.5, 1, 2, 3, 4, 6, 8, 12, 24];
const gaps = computed(() => {
  const s = schedule.value;
  return s.kind === 'every' && !HOURS.includes(s.hours)
    ? [...HOURS, s.hours].sort((a, b) => a - b)
    : HOURS;
});
const newTime = ref('09:00');

function pick(kind: PcSchedule['kind']): void {
  if (schedule.value.kind === kind) return;
  schedule.value =
    kind === 'every'
      ? { kind, hours: 3, fromHour: 8, toHour: 23 }
      : kind === 'times'
        ? { kind, times: ['09:00'] }
        : { kind: 'manual' };
}
function addTime(): void {
  const s = schedule.value;
  if (s.kind !== 'times' || !newTime.value || s.times.includes(newTime.value)) return;
  schedule.value = { kind: 'times', times: [...s.times, newTime.value].sort() };
}
function dropTime(t: string): void {
  const s = schedule.value;
  if (s.kind === 'times') schedule.value = { kind: 'times', times: s.times.filter((x) => x !== t) };
}
const patch = (key: 'hours' | 'fromHour' | 'toHour', e: Event): void => {
  if (schedule.value.kind !== 'every') return;
  schedule.value = { ...schedule.value, [key]: Number((e.target as HTMLSelectElement).value) };
};
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Khi nào chạy">
      <button
        v-for="k in [
          { id: 'manual' as const, label: onceLabel || 'Bấm mới chạy' },
          { id: 'every' as const, label: 'Lặp lại' },
          { id: 'times' as const, label: 'Đúng giờ' },
        ]"
        :key="k.id"
        type="button"
        role="radio"
        :aria-checked="schedule.kind === k.id"
        class="chip"
        :class="schedule.kind === k.id ? 'is-on' : ''"
        @click="pick(k.id)"
      >
        {{ k.label }}
      </button>
    </div>

    <template v-if="schedule.kind === 'every'">
      <label class="flex items-center justify-between gap-3">
        <span class="text-[#b7c4d1]">Cách nhau</span>
        <select
          class="field !w-auto font-semibold"
          :value="schedule.hours"
          @change="patch('hours', $event)"
        >
          <option v-for="h in gaps" :key="h" :value="h">{{ everyText(h) }}</option>
        </select>
      </label>
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span class="text-[#b7c4d1]">Chỉ chạy trong khoảng</span>
        <span class="flex items-center gap-1.5">
          <select
            class="field !w-auto !px-2.5 font-semibold"
            aria-label="Từ giờ"
            :value="schedule.fromHour"
            @change="patch('fromHour', $event)"
          >
            <option v-for="h in 24" :key="h" :value="h - 1">{{ hourText(h - 1) }}</option>
          </select>
          <span class="text-[#93a3b4]">tới</span>
          <select
            class="field !w-auto !px-2.5 font-semibold"
            aria-label="Tới giờ"
            :value="schedule.toHour"
            @change="patch('toHour', $event)"
          >
            <option v-for="h in 24" :key="h" :value="h">{{ hourText(h) }}</option>
          </select>
        </span>
      </div>
    </template>

    <div v-else-if="schedule.kind === 'times'" class="flex flex-wrap items-center gap-1.5">
      <span v-for="t in schedule.times" :key="t" class="chip !pr-1.5 tabular-nums">
        {{ t }}
        <button
          type="button"
          class="cursor-pointer rounded-full p-0.5 hover:bg-white/15"
          :aria-label="`Bỏ giờ ${t}`"
          @click="dropTime(t)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </span>
      <span class="flex items-center gap-1.5">
        <input
          v-model="newTime"
          type="time"
          class="field !w-auto !py-1"
          aria-label="Giờ muốn thêm"
        />
        <button type="button" class="chip" @click="addTime">
          <Plus class="h-3.5 w-3.5" />
          Thêm giờ
        </button>
      </span>
    </div>

    <p v-if="schedule.kind !== 'manual'" class="text-xs text-[#93a3b4]">
      Máy tính phải đang bật thì mới tự chạy.
    </p>
  </div>
</template>
