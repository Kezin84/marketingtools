<script setup lang="ts">
import { computed } from 'vue';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import EveryField from '@/components/composer/EveryField.vue';
import TimePicks from '@/components/composer/TimePicks.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import type { StoryScriptScheduleConfig } from '@/types';
import { addDaysToYmd, diffDaysInclusive, todayLocalDateInput } from '@/utils/composerDraft';
import { getStorySlotGeneratedTimes } from '@/utils/storyScript';

/** Đăng Story ngay hay hẹn giờ, nghỉ bao lâu giữa hai nick */
const props = defineProps<{ config: StoryScriptScheduleConfig; nicks: number; sub: string }>();
defineEmits<{ close: [] }>();
const send = defineModel<string>('send', { required: true });
const from = defineModel<string>('from', { required: true });
const to = defineModel<string>('to', { required: true });
const at = defineModel<string>('at', { required: true });
const min = defineModel<number>('min', { required: true });
const max = defineModel<number>('max', { required: true });
const mix = defineModel<boolean>('mix', { required: true });
const name = defineModel<string>('name', { required: true });

const WEEK = [
  [1, 'T2'],
  [2, 'T3'],
  [3, 'T4'],
  [4, 'T5'],
  [5, 'T6'],
  [6, 'T7'],
  [0, 'CN'],
] as const;
const DAYS = [3, 5, 7, 14, 30];
const spread = computed(() => getStorySlotGeneratedTimes(props.config));
const daysNow = computed(() =>
  to.value && from.value ? diffDaysInclusive(from.value, to.value) : 0
);
const takes = computed(() => {
  const n = props.nicks - 1;
  if (n < 1) return '';
  const m = (s: number): number => Math.max(1, Math.round((n * s) / 60));
  return `${props.nicks} nick đăng xong trong khoảng ${m(min.value)} đến ${m(max.value)} phút.`;
});

function setFrom(day: string): void {
  from.value = day;
  if (day && to.value && to.value < day) to.value = day;
}
function setTo(day: string): void {
  to.value = day && from.value && day < from.value ? from.value : day;
}
function setDays(n: number): void {
  if (!from.value) from.value = todayLocalDateInput();
  to.value = n ? addDaysToYmd(from.value, n - 1) : '';
}
function flip(day: number): void {
  const c = props.config;
  if (!c.daysOfWeek.includes(day)) c.daysOfWeek = [...c.daysOfWeek, day];
  else if (c.daysOfWeek.length > 1) c.daysOfWeek = c.daysOfWeek.filter((d) => d !== day);
}
const val = (e: Event): string => (e.target as HTMLInputElement).value;
</script>

<template>
  <SidePanel title="Đăng lúc nào" :sub="sub" wide @close="$emit('close')">
    <div class="space-y-5">
      <div>
        <SegTabs
          v-model="send"
          label="Đăng lúc nào"
          :tabs="[
            { id: 'now', label: 'Đăng ngay' },
            { id: 'later', label: 'Hẹn giờ' },
          ]"
        />
        <p v-if="send === 'later'" class="mt-2.5 text-[13px] text-slate-400">
          Worker trên điện thoại phải đang chạy lúc tới giờ.
        </p>
      </div>

      <template v-if="send === 'later'">
        <div class="grid gap-3 sm:grid-cols-2">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Kiểu hẹn</span>
            <select v-model="config.mode" class="field">
              <option value="once">Chỉ một lần</option>
              <option value="daily">Hằng ngày</option>
              <option value="weekly">Theo thứ trong tuần</option>
              <option value="interval">Cách đều cả ngày đêm</option>
            </select>
          </label>
          <div v-if="config.mode === 'once'">
            <span class="mb-1.5 block text-[13px] text-slate-400">Ngày giờ</span>
            <DateTimeInput24 v-model="at" class="field" />
          </div>
        </div>

        <div v-if="config.mode === 'weekly'" class="flex flex-wrap gap-1.5">
          <button
            v-for="[day, label] in WEEK"
            :key="day"
            type="button"
            class="chip"
            :class="config.daysOfWeek.includes(day) ? 'is-on' : ''"
            :aria-pressed="config.daysOfWeek.includes(day)"
            @click="flip(day)"
          >
            {{ label }}
          </button>
        </div>

        <section v-if="config.mode === 'daily' || config.mode === 'weekly'" class="space-y-3">
          <h4 class="text-sm font-semibold text-white">Giờ đăng trong ngày</h4>
          <SegTabs
            v-model="config.slotMode"
            label="Cách chọn giờ"
            :tabs="[
              { id: 'single', label: 'Một giờ' },
              { id: 'multi', label: 'Nhiều giờ' },
              { id: 'interval_slots', label: 'Cách đều' },
            ]"
          />
          <span v-if="config.slotMode === 'single'" class="field flex !w-32 items-center"
            ><TimeInput24 v-model="config.timeOfDay"
          /></span>
          <TimePicks v-else-if="config.slotMode === 'multi'" v-model="config.multiTimes" />
          <template v-else>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <span class="mb-1.5 block text-[13px] text-slate-400">Từ giờ</span>
                <div class="field"><TimeInput24 v-model="config.slotStartTime" /></div>
              </div>
              <div>
                <span class="mb-1.5 block text-[13px] text-slate-400">Tới giờ</span>
                <div class="field"><TimeInput24 v-model="config.slotEndTime" /></div>
              </div>
            </div>
            <EveryField
              v-model:value="config.slotRepeatValue"
              v-model:unit="config.slotRepeatUnit"
            />
            <p v-if="!spread.length" class="text-[13px] text-[#ffc857]">
              "Tới giờ" phải sau "Từ giờ".
            </p>
            <p v-else class="text-[13px] text-slate-400">
              Mỗi ngày {{ spread.length }} lần: {{ spread.join(', ') }}.
            </p>
          </template>
        </section>

        <template v-if="config.mode === 'interval'">
          <EveryField v-model:value="config.intervalValue" v-model:unit="config.intervalUnit" />
          <div>
            <span class="mb-1.5 block text-[13px] text-slate-400"
              >Tính từ mấy giờ, để trống cũng được</span
            >
            <div class="flex items-center gap-2">
              <span class="field flex !w-32 items-center"
                ><TimeInput24
                  :model-value="config.intervalStartTime || ''"
                  @update:model-value="config.intervalStartTime = $event"
              /></span>
              <button
                v-if="config.intervalStartTime"
                type="button"
                class="pbtn"
                @click="config.intervalStartTime = ''"
              >
                Bỏ giờ này
              </button>
            </div>
          </div>
        </template>

        <section v-if="config.mode !== 'once'" class="space-y-3">
          <h4 class="text-sm font-semibold text-white">
            {{ to ? `Chạy ${daysNow} ngày` : 'Lặp mãi tới khi tắt' }}
          </h4>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" class="chip" :class="to ? '' : 'is-on'" @click="setDays(0)">
              Lặp mãi
            </button>
            <button
              v-for="n in DAYS"
              :key="n"
              type="button"
              class="chip"
              :class="daysNow === n ? 'is-on' : ''"
              @click="setDays(n)"
            >
              {{ n }} ngày
            </button>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Từ ngày</span>
              <input type="date" class="field" :value="from" @input="setFrom(val($event))" />
            </label>
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Tới ngày</span>
              <input
                type="date"
                class="field"
                :value="to"
                :min="from || undefined"
                @input="setTo(val($event))"
              />
            </label>
          </div>
        </section>
      </template>

      <section class="space-y-3">
        <h4 class="text-sm font-semibold text-white">Nghỉ giữa hai nick</h4>
        <div class="grid grid-cols-2 gap-3">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (giây)</span>
            <input v-model.number="min" type="number" min="5" max="3600" class="field" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (giây)</span>
            <input v-model.number="max" type="number" min="5" max="3600" class="field" />
          </label>
        </div>
        <p v-if="takes" class="text-[13px] text-slate-400">{{ takes }}</p>
        <div class="flex items-center justify-between gap-3">
          <span>Xáo thứ tự nick</span>
          <SwitchToggle v-model="mix" label="Xáo thứ tự nick" />
        </div>
      </section>

      <label class="block">
        <span class="mb-1.5 block text-[13px] text-slate-400">Tên, không bắt buộc</span>
        <input v-model="name" type="text" class="field" placeholder="Ví dụ Story ưu đãi sáng" />
      </label>
    </div>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="$emit('close')">Xong</button>
    </template>
  </SidePanel>
</template>
