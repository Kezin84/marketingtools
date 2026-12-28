<script setup lang="ts">
import { computed } from 'vue';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import type { ZaloPostDraft } from '@/stores/zaloPosts';
import { toLocalDateTimeInput } from '@/utils/time';

/** Bài đăng lúc nào, lặp lại ra sao, nghỉ bao lâu giữa hai nhóm */
const props = defineProps<{ draft: ZaloPostDraft; sub?: string; takes?: string }>();
defineEmits<{ close: [] }>();

const GAPS = [
  { label: 'Nhanh', min: 10, max: 30 },
  { label: 'Vừa', min: 30, max: 90 },
  { label: 'Chậm', min: 120, max: 300 },
];
const REPEATS = [
  { id: 'none', label: 'Không lặp' },
  { id: 'daily', label: 'Mỗi ngày' },
  { id: 'days', label: 'Chọn thứ' },
  { id: 'hours', label: 'Mỗi vài giờ' },
] as const;
const DAYS = [
  [1, 'T2'],
  [2, 'T3'],
  [3, 'T4'],
  [4, 'T5'],
  [5, 'T6'],
  [6, 'T7'],
  [0, 'CN'],
] as const;

const start = computed({
  get: () => (props.draft.scheduleOn ? 'later' : 'now'),
  set: (v: string) => {
    const d = props.draft;
    d.scheduleOn = v === 'later';
    if (d.scheduleOn && !d.scheduleAt) {
      d.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
    }
  },
});
function flipDay(day: number): void {
  const d = props.draft;
  d.days = d.days.includes(day) ? d.days.filter((x) => x !== day) : [...d.days, day];
}
</script>

<template>
  <SidePanel title="Đăng lúc nào" :sub="sub" @close="$emit('close')">
    <div class="space-y-6">
      <section class="space-y-3">
        <SegTabs
          v-model="start"
          label="Đăng lúc nào"
          :tabs="[
            { id: 'now', label: 'Đăng ngay' },
            { id: 'later', label: 'Hẹn giờ' },
          ]"
        />
        <DateTimeInput24 v-if="draft.scheduleOn" v-model="draft.scheduleAt" class="field" />
      </section>

      <section class="space-y-3">
        <h4 class="text-sm font-semibold text-white">Lặp lại</h4>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="r in REPEATS"
            :key="r.id"
            type="button"
            class="chip"
            :class="draft.repeat === r.id ? 'is-on' : ''"
            :aria-pressed="draft.repeat === r.id"
            @click="draft.repeat = r.id"
          >
            {{ r.label }}
          </button>
        </div>
        <div v-if="draft.repeat === 'days'" class="flex flex-wrap gap-1.5">
          <button
            v-for="[id, label] in DAYS"
            :key="id"
            type="button"
            class="chip"
            :class="draft.days.includes(id) ? 'is-on' : ''"
            :aria-pressed="draft.days.includes(id)"
            @click="flipDay(id)"
          >
            {{ label }}
          </button>
        </div>
        <label v-else-if="draft.repeat === 'hours'" class="flex items-center gap-2.5">
          Mỗi
          <input
            v-model.number="draft.hours"
            type="number"
            min="1"
            max="72"
            aria-label="Số giờ"
            class="field !w-20 text-center"
          />
          giờ
        </label>
      </section>

      <section class="space-y-3">
        <h4 class="text-sm font-semibold text-white">Nghỉ giữa hai nhóm</h4>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="g in GAPS"
            :key="g.label"
            type="button"
            class="chip"
            :class="draft.minSec === g.min && draft.maxSec === g.max ? 'is-on' : ''"
            @click="
              draft.minSec = g.min;
              draft.maxSec = g.max;
            "
          >
            {{ g.label }}
          </button>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (giây)</span>
            <input v-model.number="draft.minSec" type="number" min="3" max="3600" class="field" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (giây)</span>
            <input v-model.number="draft.maxSec" type="number" min="3" max="3600" class="field" />
          </label>
        </div>
      </section>
      <p class="text-[13px] text-slate-400">
        {{ takes ? `Đăng hết khoảng ${takes}. ` : '' }}Điện thoại phải đang bật lúc đăng, trang này
        đóng cũng được.
      </p>
    </div>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="$emit('close')">Xong</button>
    </template>
  </SidePanel>
</template>
