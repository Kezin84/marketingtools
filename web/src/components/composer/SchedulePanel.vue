<script setup lang="ts">
import { computed } from 'vue';
import { X } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import EveryField from '@/components/composer/EveryField.vue';
import TimePicks from '@/components/composer/TimePicks.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import {
  addDaysToYmd,
  diffDaysInclusive,
  formatYmdVN,
  generateNativeBatchSlotsForDraft,
  getDraftBatchIntervalDailyTimes,
  getDraftRecurringSlotGeneratedTimes,
  getValidDraftPosts,
  parseLocalYmd,
  todayLocalDateInput,
  type ComposerDraftConfig,
} from '@/utils/composerDraft';
import { toLocalDateTimeInput } from '@/utils/time';

/** Đăng lúc nào: đăng ngay, hẹn trên Telegram, hoặc lặp lại qua worker */
const props = defineProps<{
  draft: ComposerDraftConfig;
  groups: number;
  sub?: string;
  /** Bài do điện thoại đăng, không cần mở trang này */
  byWorker?: boolean;
  /** Điện thoại tự đăng tới hết, đóng trang cũng được */
  kept?: boolean;
}>();
defineEmits<{ close: [] }>();

const NOTE = {
  now: 'Đăng lần lượt từng nhóm. Giữ trang này mở tới khi đăng xong.',
  native_schedule: 'Bài nằm sẵn trên Telegram, tắt máy vẫn đăng. Mỗi nhóm chứa tối đa 100 bài hẹn.',
  recurring_campaign:
    'Lặp lại lâu dài, không giới hạn số bài. Điện thoại phải đang bật lúc tới giờ.',
};
const DAYS = [
  [1, 'Hôm nay'],
  [3, '3 ngày'],
  [5, '5 ngày'],
  [7, '7 ngày'],
  [14, '14 ngày'],
  [30, '30 ngày'],
] as const;
const WEEK = [
  [1, 'T2'],
  [2, 'T3'],
  [3, 'T4'],
  [4, 'T5'],
  [5, 'T6'],
  [6, 'T7'],
  [0, 'CN'],
] as const;
const PACE = [
  [0, 0, 'Liền nhau'],
  [3, 6, '3 đến 6 giây'],
  [8, 15, '8 đến 15 giây'],
  [20, 40, '20 đến 40 giây'],
  [45, 90, '45 đến 90 giây'],
] as const;
const SOON = [
  ['15m', '15 phút nữa'],
  ['30m', '30 phút nữa'],
  ['1h', '1 giờ nữa'],
  ['12:00', '12:00'],
  ['18:00', '18:00'],
  ['20:00', '20:00'],
  ['mai', '8:00 sáng mai'],
] as const;

const slots = computed(() => generateNativeBatchSlotsForDraft(props.draft));
const posts = computed(() => getValidDraftPosts(props.draft).length);
const dayTimes = computed(() => getDraftBatchIntervalDailyTimes(props.draft));
const loopTimes = computed(() => getDraftRecurringSlotGeneratedTimes(props.draft));
const nowTakes = computed(() => {
  const n = props.groups - 1;
  if (n < 1) return '';
  const min = Math.max(0, Number(props.draft.nowDelayMinSec) || 0);
  const max = Math.max(min, Number(props.draft.nowDelayMaxSec) || 0);
  if (!max) return 'Đăng liền nhau dễ bị Telegram chặn, chỉ nên dùng khi dưới 3 nhóm.';
  const say = (s: number): string => (s < 60 ? `${s} giây` : `${Math.round(s / 60)} phút`);
  return `${props.groups} nhóm đăng xong trong khoảng ${say(n * min)} đến ${say(n * max)}.`;
});

function soon(id: (typeof SOON)[number][0]): void {
  const at = new Date();
  if (id === '15m' || id === '30m' || id === '1h') {
    at.setMinutes(at.getMinutes() + { '15m': 15, '30m': 30, '1h': 60 }[id]);
  } else if (id === 'mai') {
    at.setDate(at.getDate() + 1);
    at.setHours(8, 0, 0, 0);
  } else {
    at.setHours(...(id.split(':').map(Number) as [number, number]), 0, 0);
    if (at.getTime() <= Date.now() + 60_000) at.setDate(at.getDate() + 1);
  }
  props.draft.nativeDateTime = toLocalDateTimeInput(at);
}

/** Khoảng ngày của bài hẹn trên Telegram, tối đa 100 ngày */
function setDays(n: number): void {
  const d = props.draft;
  d.batchDaysCount = Math.min(100, Math.max(1, Math.floor(Number(n) || 1)));
  if (d.batchStartDate) d.batchEndDate = addDaysToYmd(d.batchStartDate, d.batchDaysCount - 1);
}
function setFrom(day: string): void {
  if (!parseLocalYmd(day)) return;
  const d = props.draft;
  d.batchStartDate = day;
  setDays(d.batchEndDate >= day ? diffDaysInclusive(day, d.batchEndDate) : d.batchDaysCount);
}
function setTo(day: string): void {
  if (!parseLocalYmd(day)) return;
  const from = props.draft.batchStartDate;
  setDays(from && day < from ? 1 : diffDaysInclusive(from, day));
}
function setLoopFrom(day: string): void {
  const d = props.draft;
  d.recurringStartDate = day;
  if (day && d.recurringEndDate && d.recurringEndDate < day) d.recurringEndDate = day;
}
function setLoopTo(day: string): void {
  const from = props.draft.recurringStartDate;
  props.draft.recurringEndDate = day && from && day < from ? from : day;
}
function setLoopDays(n: number): void {
  const d = props.draft;
  if (!d.recurringStartDate) d.recurringStartDate = todayLocalDateInput();
  d.recurringEndDate = n ? addDaysToYmd(d.recurringStartDate, n - 1) : '';
}
function flipDay(day: number): void {
  const d = props.draft;
  d.daysOfWeek = d.daysOfWeek.includes(day)
    ? d.daysOfWeek.filter((x) => x !== day)
    : [...d.daysOfWeek, day];
}
function editByHand(): void {
  props.draft.batchTimes = [...dayTimes.value];
  props.draft.batchTimeMode = 'manual';
}
const val = (e: Event): string => (e.target as HTMLInputElement).value;
</script>

<template>
  <SidePanel title="Đăng lúc nào" :sub="sub" wide @close="$emit('close')">
    <div class="space-y-5">
      <div>
        <SegTabs
          v-model="draft.dispatchMode"
          label="Đăng lúc nào"
          :tabs="[
            { id: 'now', label: 'Đăng ngay' },
            { id: 'native_schedule', label: 'Hẹn giờ' },
            { id: 'recurring_campaign', label: 'Lặp lại' },
          ]"
        />
        <p class="mt-2.5 text-[13px] text-slate-400">
          {{
            byWorker && draft.dispatchMode === 'now'
              ? 'Tới lượt việc này thì đăng lần lượt từng nhóm.'
              : kept && draft.dispatchMode === 'now'
                ? 'Đăng lần lượt từng nhóm. Đóng trang này điện thoại vẫn đăng tiếp.'
                : NOTE[draft.dispatchMode]
          }}
        </p>
      </div>

      <!-- Đăng ngay -->
      <section v-if="draft.dispatchMode === 'now'" class="space-y-3">
        <h4 class="text-sm font-semibold text-white">Nghỉ giữa hai nhóm</h4>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="[min, max, label] in PACE"
            :key="min"
            type="button"
            class="chip"
            :class="draft.nowDelayMinSec === min && draft.nowDelayMaxSec === max ? 'is-on' : ''"
            @click="
              draft.nowDelayMinSec = min;
              draft.nowDelayMaxSec = max;
            "
          >
            {{ label }}
          </button>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (giây)</span>
            <input
              v-model.number="draft.nowDelayMinSec"
              type="number"
              min="0"
              max="600"
              class="field"
            />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (giây)</span>
            <input
              v-model.number="draft.nowDelayMaxSec"
              type="number"
              min="0"
              max="900"
              class="field"
            />
          </label>
        </div>
        <p v-if="nowTakes" class="text-[13px] text-slate-400">{{ nowTakes }}</p>
      </section>

      <!-- Hẹn trên Telegram -->
      <template v-else-if="draft.dispatchMode === 'native_schedule'">
        <SegTabs
          v-model="draft.nativeSubMode"
          label="Hẹn mấy lần"
          :tabs="[
            { id: 'single', label: 'Một lần' },
            { id: 'batch', label: 'Nhiều giờ, nhiều ngày' },
          ]"
        />
        <section v-if="draft.nativeSubMode === 'single'" class="space-y-3">
          <DateTimeInput24 v-model="draft.nativeDateTime" class="field" />
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="[id, label] in SOON"
              :key="id"
              type="button"
              class="chip"
              @click="soon(id)"
            >
              {{ label }}
            </button>
          </div>
          <label class="block">
            <span class="mb-1.5 block text-[13px] text-slate-400">
              Telegram tự đăng lại (chỉ nick Premium)
            </span>
            <select v-model.number="draft.nativeRepeatSec" class="field">
              <option :value="0">Không</option>
              <option :value="86400">Mỗi ngày</option>
              <option :value="604800">Mỗi tuần</option>
            </select>
          </label>
        </section>

        <template v-else>
          <section class="space-y-3">
            <h4 class="text-sm font-semibold text-white">Giờ đăng mỗi ngày</h4>
            <SegTabs
              v-model="draft.batchTimeMode"
              label="Cách chọn giờ"
              :tabs="[
                { id: 'manual', label: 'Chọn từng giờ' },
                { id: 'interval', label: 'Cách đều' },
              ]"
            />
            <TimePicks v-if="draft.batchTimeMode === 'manual'" v-model="draft.batchTimes" />
            <template v-else>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <span class="mb-1.5 block text-[13px] text-slate-400">Từ giờ</span>
                  <div class="field"><TimeInput24 v-model="draft.batchIntervalStartTime" /></div>
                </div>
                <div>
                  <span class="mb-1.5 block text-[13px] text-slate-400">Tới giờ</span>
                  <div class="field">
                    <TimeInput24
                      v-model="draft.batchIntervalEndTime"
                      :disabled="draft.batchIntervalContinuous"
                    />
                  </div>
                </div>
              </div>
              <EveryField
                v-model:value="draft.batchRepeatValue"
                v-model:unit="draft.batchRepeatUnit"
              />
              <div class="flex items-center justify-between gap-3">
                <span>Đăng cả ban đêm, không nghỉ</span>
                <SwitchToggle v-model="draft.batchIntervalContinuous" label="Đăng cả ban đêm" />
              </div>
              <template v-if="!draft.batchIntervalContinuous">
                <p v-if="!dayTimes.length" class="text-[13px] text-[#ffc857]">
                  "Tới giờ" phải sau "Từ giờ".
                </p>
                <p v-else class="text-[13px] text-slate-400">
                  Mỗi ngày {{ dayTimes.length }} lần: {{ dayTimes.join(', ') }}.
                  <button
                    type="button"
                    class="cursor-pointer font-semibold text-(--chat-tick) hover:underline"
                    @click="editByHand"
                  >
                    Sửa từng giờ
                  </button>
                </p>
              </template>
            </template>
          </section>

          <section class="space-y-3">
            <h4 class="text-sm font-semibold text-white">Trong những ngày nào</h4>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="[n, label] in DAYS"
                :key="n"
                type="button"
                class="chip"
                :class="draft.batchDaysCount === n ? 'is-on' : ''"
                @click="setDays(n)"
              >
                {{ label }}
              </button>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <label>
                <span class="mb-1.5 block text-[13px] text-slate-400">Từ ngày</span>
                <input
                  type="date"
                  class="field"
                  :value="draft.batchStartDate"
                  @input="setFrom(val($event))"
                />
              </label>
              <label>
                <span class="mb-1.5 block text-[13px] text-slate-400">Tới ngày</span>
                <input
                  type="date"
                  class="field"
                  :value="draft.batchEndDate"
                  :min="draft.batchStartDate"
                  @input="setTo(val($event))"
                />
              </label>
              <label>
                <span class="mb-1.5 block text-[13px] text-slate-400">Số ngày</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  class="field"
                  :value="draft.batchDaysCount"
                  @change="setDays(Number(val($event)))"
                />
              </label>
              <label>
                <span class="mb-1.5 block text-[13px] text-slate-400">Lệch giờ cho tự nhiên</span>
                <select v-model.number="draft.batchJitterMin" class="field">
                  <option :value="0">Đúng giờ</option>
                  <option :value="2">Lệch tới 2 phút</option>
                  <option :value="5">Lệch tới 5 phút</option>
                  <option :value="10">Lệch tới 10 phút</option>
                </select>
              </label>
            </div>
          </section>

          <section class="space-y-2.5">
            <h4 class="text-sm font-semibold text-white">
              {{ slots.slots.length }}{{ slots.truncated ? '+' : '' }} lần đăng
              <template v-if="groups > 0"
                >× {{ groups }} nhóm = {{ slots.slots.length * groups }} bài</template
              >
            </h4>
            <p v-if="slots.slots.length > 90 || slots.truncated" class="text-[13px] text-[#ffc857]">
              Mỗi nhóm chỉ hẹn được tối đa 100 bài. Hãy giãn giờ ra hoặc bớt ngày.
            </p>
            <p v-if="!slots.slots.length" class="text-[13px] text-[#ffc857]">
              Chưa có giờ nào ở phía trước. Giờ đã qua trong hôm nay thì tự bỏ.
            </p>
            <div v-else class="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto">
              <span
                v-for="s in slots.slots"
                :key="s.key"
                class="chip !cursor-default !pr-1.5 tabular-nums"
              >
                {{ s.label }}<template v-if="posts > 1"> · {{ s.postTag }}</template>
                <button
                  type="button"
                  class="cursor-pointer rounded-full p-1 hover:bg-white/10"
                  :aria-label="`Bỏ giờ ${s.label}`"
                  @click="draft.excludedSlotKeys = [...draft.excludedSlotKeys, s.key]"
                >
                  <X class="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
            <button
              v-if="draft.excludedSlotKeys.length"
              type="button"
              class="cursor-pointer text-[13px] font-semibold text-(--chat-tick) hover:underline"
              @click="draft.excludedSlotKeys = []"
            >
              Lấy lại {{ draft.excludedSlotKeys.length }} giờ đã bỏ
            </button>
          </section>
        </template>
      </template>

      <!-- Lặp lại qua worker -->
      <template v-else>
        <div class="grid gap-3 sm:grid-cols-2">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Kiểu lặp</span>
            <select v-model="draft.recurringType" class="field">
              <option value="daily">Hằng ngày</option>
              <option value="weekly">Theo thứ trong tuần</option>
              <option value="interval">Cách đều cả ngày đêm</option>
              <option value="once_multi">Chỉ một lần</option>
            </select>
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Tên lịch, không bắt buộc</span>
            <input
              v-model="draft.campaignName"
              type="text"
              class="field"
              placeholder="Ví dụ: Menu sáng"
            />
          </label>
        </div>

        <div v-if="draft.recurringType === 'weekly'" class="flex flex-wrap gap-1.5">
          <button
            v-for="[d, label] in WEEK"
            :key="d"
            type="button"
            class="chip"
            :class="draft.daysOfWeek.includes(d) ? 'is-on' : ''"
            :aria-pressed="draft.daysOfWeek.includes(d)"
            @click="flipDay(d)"
          >
            {{ label }}
          </button>
        </div>

        <section
          v-if="draft.recurringType === 'daily' || draft.recurringType === 'weekly'"
          class="space-y-3"
        >
          <h4 class="text-sm font-semibold text-white">Giờ đăng trong ngày</h4>
          <SegTabs
            v-model="draft.recurringSlotMode"
            label="Cách chọn giờ"
            :tabs="[
              { id: 'single', label: 'Một giờ' },
              { id: 'multi', label: 'Nhiều giờ' },
              { id: 'interval_slots', label: 'Cách đều' },
            ]"
          />
          <div v-if="draft.recurringSlotMode === 'single'" class="field !w-32">
            <TimeInput24 v-model="draft.timeOfDay" />
          </div>
          <TimePicks
            v-else-if="draft.recurringSlotMode === 'multi'"
            v-model="draft.recurringMultiTimes"
          />
          <template v-else>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <span class="mb-1.5 block text-[13px] text-slate-400">Từ giờ</span>
                <div class="field"><TimeInput24 v-model="draft.recurringSlotStartTime" /></div>
              </div>
              <div>
                <span class="mb-1.5 block text-[13px] text-slate-400">Tới giờ</span>
                <div class="field"><TimeInput24 v-model="draft.recurringSlotEndTime" /></div>
              </div>
            </div>
            <EveryField
              v-model:value="draft.recurringSlotRepeatValue"
              v-model:unit="draft.recurringSlotRepeatUnit"
            />
            <p class="text-[13px]" :class="loopTimes.length ? 'text-slate-400' : 'text-[#ffc857]'">
              {{
                loopTimes.length
                  ? `Mỗi ngày ${loopTimes.length} lần: ${loopTimes.join(', ')}.`
                  : '"Tới giờ" phải sau "Từ giờ".'
              }}
            </p>
          </template>
        </section>

        <section v-else-if="draft.recurringType === 'interval'" class="space-y-3">
          <EveryField
            v-model:value="draft.recurringIntervalValue"
            v-model:unit="draft.recurringIntervalUnit"
          />
          <div>
            <span class="mb-1.5 block text-[13px] text-slate-400">
              Bắt đầu lúc, để trống thì đăng sau một lượt chờ
            </span>
            <div class="flex items-center gap-2">
              <div class="field !w-32">
                <TimeInput24 v-model="draft.recurringIntervalStartTime" />
              </div>
              <button
                v-if="draft.recurringIntervalStartTime"
                type="button"
                class="icon-btn"
                aria-label="Xoá giờ bắt đầu"
                @click="draft.recurringIntervalStartTime = ''"
              >
                <X class="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>
        <DateTimeInput24 v-else v-model="draft.onceMultiDateTime" class="field" />

        <section v-if="draft.recurringType !== 'once_multi'" class="space-y-3">
          <h4 class="text-sm font-semibold text-white">
            {{
              draft.recurringEndDate
                ? `Tới hết ${formatYmdVN(draft.recurringEndDate)} thì ngừng`
                : 'Lặp mãi tới khi tắt'
            }}
          </h4>
          <div class="flex flex-wrap gap-1.5">
            <button
              type="button"
              class="chip"
              :class="draft.recurringEndDate ? '' : 'is-on'"
              @click="setLoopDays(0)"
            >
              Lặp mãi
            </button>
            <button
              v-for="[n, label] in DAYS.slice(1)"
              :key="n"
              type="button"
              class="chip"
              :class="
                draft.recurringEndDate &&
                diffDaysInclusive(draft.recurringStartDate, draft.recurringEndDate) === n
                  ? 'is-on'
                  : ''
              "
              @click="setLoopDays(n)"
            >
              {{ label }}
            </button>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Từ ngày</span>
              <input
                type="date"
                class="field"
                :value="draft.recurringStartDate"
                @input="setLoopFrom(val($event))"
              />
            </label>
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Tới ngày</span>
              <input
                type="date"
                class="field"
                :value="draft.recurringEndDate"
                :min="draft.recurringStartDate || undefined"
                @input="setLoopTo(val($event))"
              />
            </label>
          </div>
        </section>

        <section class="space-y-3">
          <h4 class="text-sm font-semibold text-white">Nghỉ giữa hai nhóm</h4>
          <div class="grid grid-cols-2 gap-3">
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (giây)</span>
              <input v-model.number="draft.delayMinSec" type="number" min="2" class="field" />
            </label>
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (giây)</span>
              <input v-model.number="draft.delayMaxSec" type="number" min="2" class="field" />
            </label>
          </div>
        </section>
      </template>
    </div>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="$emit('close')">Xong</button>
    </template>
  </SidePanel>
</template>
