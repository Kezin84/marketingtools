<script setup lang="ts">
import { computed } from 'vue';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import { clockOf, dayStart, timeOnDay } from '@/utils/orderCalendar';
import { toLocalDateTimeInput } from '@/utils/time';

/** Chọn ngày giờ của một việc: bấm nhanh hoặc tự chọn. 0 là không hẹn. */
defineProps<{ canClear?: boolean }>();
const at = defineModel<number>({ required: true });

const DAYS = ['Hôm nay', 'Ngày mai', 'Ngày kia'].map((label, i) => ({
  label,
  start: dayStart(Date.now(), i),
}));
const HOURS = ['08:00', '10:00', '14:00', '17:00', '20:00'];
const input = computed({
  get: () => (at.value ? toLocalDateTimeInput(new Date(at.value)) : ''),
  set: (v) => {
    const ms = v ? new Date(v).getTime() : 0;
    // Đang gõ dở ngày giờ thì chờ gõ xong
    if (ms) at.value = ms;
  },
});
const setDay = (start: number): void => {
  at.value = timeOnDay(start, at.value);
};
const setHour = (hour: string): void => {
  const day = toLocalDateTimeInput(new Date(at.value || Date.now())).slice(0, 10);
  at.value = new Date(`${day}T${hour}`).getTime();
};
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap gap-2">
      <button
        v-for="d in DAYS"
        :key="d.label"
        type="button"
        class="chip"
        :class="at && dayStart(at) === d.start ? 'is-on' : ''"
        :aria-pressed="Boolean(at) && dayStart(at) === d.start"
        @click="setDay(d.start)"
      >
        {{ d.label }}
      </button>
      <button
        v-if="canClear"
        type="button"
        class="chip"
        :class="at ? '' : 'is-on'"
        :aria-pressed="!at"
        @click="at = 0"
      >
        Không hẹn
      </button>
    </div>
    <template v-if="at">
      <div class="flex flex-wrap gap-2">
        <button
          v-for="h in HOURS"
          :key="h"
          type="button"
          class="chip tabular-nums"
          :class="clockOf(at) === h ? 'is-on' : ''"
          :aria-pressed="clockOf(at) === h"
          @click="setHour(h)"
        >
          {{ h }}
        </button>
      </div>
      <DateTimeInput24 v-model="input" class="field" />
    </template>
  </div>
</template>
