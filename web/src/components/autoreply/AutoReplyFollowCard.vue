<script setup lang="ts">
import { computed, ref } from 'vue';
import { BellRing, Plus, Trash2, TriangleAlert } from 'lucide-vue-next';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import type { AutoReplyRuleConfig } from '@/types';
import {
  FOLLOW_MAX_STEPS,
  PAGE_FOLLOW_LIMIT_MINUTES,
  whoOf,
  type AutoReplyChannel,
} from '@/utils/autoReplyMenu';

const props = defineProps<{ workerOutdated: boolean; channel: AutoReplyChannel }>();
const who = computed(() => whoOf(props.channel));
const hasPage = computed(() => props.channel === 'page' || props.channel === 'facebook');
/** Lần hỏi lại đầu tiên rơi ra ngoài 24 giờ Facebook cho phép, 0 = không có */
const lateStep = computed(() => {
  let total = 0;
  return (
    rule.value.followSteps.findIndex((s) => (total += s.delayMinutes) > PAGE_FOLLOW_LIMIT_MINUTES) + 1
  );
});
const rule = defineModel<AutoReplyRuleConfig>('rule', { required: true });

const UNITS = [
  { minutes: 1, label: 'phút' },
  { minutes: 60, label: 'giờ' },
  { minutes: 1440, label: 'ngày' },
];
const MIN_DELAY = 10;
const MAX_DELAY = 43_200;

function bestUnit(minutes: number): number {
  return minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1;
}
// Nhớ đơn vị người dùng chọn, để gõ 60 phút không tự nhảy thành 1 giờ
const units = ref<number[]>(rule.value.followSteps.map((s) => bestUnit(s.delayMinutes)));
const unitOf = (i: number) => units.value[i] ?? bestUnit(rule.value.followSteps[i].delayMinutes);
const amountOf = (i: number) =>
  Math.round((rule.value.followSteps[i].delayMinutes / unitOf(i)) * 100) / 100;

function setDelay(i: number, input: HTMLInputElement) {
  const minutes = Math.round(Number(input.value) * unitOf(i)) || MIN_DELAY;
  rule.value.followSteps[i].delayMinutes = Math.max(MIN_DELAY, Math.min(MAX_DELAY, minutes));
  input.value = String(amountOf(i));
}

function setUnit(i: number, unit: number) {
  const minutes = amountOf(i) * unit;
  units.value[i] = unit;
  rule.value.followSteps[i].delayMinutes = Math.max(MIN_DELAY, Math.min(MAX_DELAY, Math.round(minutes)));
}

function addStep() {
  rule.value.followSteps.push({ delayMinutes: 1440, html: '', attachments: [] });
  units.value[rule.value.followSteps.length - 1] = 1440;
}

function removeStep(i: number) {
  rule.value.followSteps.splice(i, 1);
  units.value.splice(i, 1);
}

const AFTER = [
  { value: 'auto', label: 'Chỉ khi máy tự trả lời', hint: 'Khách nhận tin chào hoặc menu rồi im.' },
  { value: 'all', label: 'Cả khi bạn rep tay', hint: 'Bạn báo giá xong mà khách im cũng hỏi lại.' },
] as const;
</script>

<template>
  <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 lg:p-5">
    <div class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5">
        <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-400 ring-1 ring-violet-500/30">
          <BellRing class="h-4.5 w-4.5" />
        </div>
        <div>
          <h3 class="text-sm font-bold text-white">5. Hỏi lại khi khách im lặng</h3>
          <p class="text-[11px] text-slate-400">Khách không trả lời sau một thời gian thì {{ who }} nhắn hỏi thăm.</p>
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-label="Bật hỏi lại khi khách im lặng"
        :aria-checked="rule.followEnabled"
        class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
        :class="rule.followEnabled ? 'bg-violet-500' : 'bg-slate-700'"
        @click="rule.followEnabled = !rule.followEnabled"
      >
        <span
          class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
          :class="rule.followEnabled ? 'translate-x-5.5' : 'translate-x-1'"
        />
      </button>
    </div>

    <div v-if="rule.followEnabled" class="space-y-4 border-t border-slate-800 pt-3.5">
      <p
        v-if="workerOutdated"
        class="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-amber-200"
      >
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
        <span>Worker trên điện thoại chưa có tính năng này. Bạn lưu trước được, phần này chỉ chạy sau khi cập nhật worker.</span>
      </p>

      <div>
        <p class="mb-1.5 font-semibold text-slate-200">Hỏi lại khi nào</p>
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            v-for="a in AFTER"
            :key="a.value"
            type="button"
            :aria-pressed="rule.followAfter === a.value"
            class="rounded-xl border px-3.5 py-2.5 text-left transition"
            :class="
              rule.followAfter === a.value
                ? 'border-violet-500/60 bg-violet-500/15'
                : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
            "
            @click="rule.followAfter = a.value"
          >
            <span class="block font-bold" :class="rule.followAfter === a.value ? 'text-violet-200' : 'text-slate-200'">{{ a.label }}</span>
            <span class="block text-[11px] text-slate-400">{{ a.hint }}</span>
          </button>
        </div>
        <p v-if="rule.followAfter === 'all'" class="mt-2 flex items-start gap-1.5 text-[11px] text-amber-300">
          <TriangleAlert class="mt-px h-3.5 w-3.5 shrink-0" />
          <span>Áp dụng cho mọi người nhắn riêng với {{ who }}, kể cả người quen. Thêm họ vào Danh sách ngoại lệ ở phần 7.</span>
        </p>
      </div>

      <div v-for="(s, i) in rule.followSteps" :key="i" class="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-semibold text-slate-100">Lần {{ i + 1 }}: {{ i === 0 ? 'khách im' : 'im tiếp thêm' }}</span>
          <input
            :value="amountOf(i)"
            type="number"
            min="0.5"
            step="any"
            :aria-label="`Thời gian chờ lần ${i + 1}`"
            class="w-18 text-center font-bold rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 outline-none focus:border-violet-500"
            @change="setDelay(i, $event.target as HTMLInputElement)"
          />
          <select
            :value="unitOf(i)"
            :aria-label="`Đơn vị thời gian lần ${i + 1}`"
            class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 outline-none focus:border-violet-500"
            @change="setUnit(i, Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="u in UNITS" :key="u.minutes" :value="u.minutes">{{ u.label }}</option>
          </select>
          <button
            v-if="rule.followSteps.length > 1"
            type="button"
            class="ml-auto rounded-lg p-2 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
            :aria-label="`Xoá lần ${i + 1}`"
            @click="removeStep(i)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </div>
        <TelegramEditor
          v-model="s.html"
          v-model:attachments="s.attachments"
          :compact="true"
          placeholder="VD: Dạ {name} ơi, bạn còn cần mình tư vấn thêm không ạ?"
        />
      </div>

      <p v-if="hasPage && lateStep" class="flex items-start gap-1.5 text-[11px] text-amber-300">
        <TriangleAlert class="mt-px h-3.5 w-3.5 shrink-0" />
        <span>
          Facebook chỉ cho Trang nhắn trong 24 giờ từ tin cuối của khách, nên với Trang thì từ lần {{ lateStep }} trở đi sẽ không gửi.
        </span>
      </p>

      <button
        v-if="rule.followSteps.length < FOLLOW_MAX_STEPS"
        type="button"
        class="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-700 text-xs font-semibold text-slate-300 transition hover:border-violet-500/60 hover:text-violet-200"
        @click="addStep"
      >
        <Plus class="h-3.5 w-3.5" />
        Thêm lần hỏi lại
      </button>

      <div class="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-slate-300">
        <div class="flex items-center gap-1.5">
          Chỉ gửi từ
          <TimeInput24 v-model="rule.followStartTime" aria-label="Gửi từ giờ" class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 focus-within:border-violet-500" />
          đến
          <TimeInput24 v-model="rule.followEndTime" aria-label="Gửi đến giờ" class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 focus-within:border-violet-500" />
        </div>
        <label class="flex items-center gap-1.5">
          Mỗi {{ who }} tối đa
          <input v-model.number="rule.followDailyMax" type="number" min="1" max="200" class="w-16 text-center rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 outline-none focus:border-violet-500" />
          khách/ngày
        </label>
      </div>

      <ul class="list-disc space-y-1 pl-4 text-[11px] text-slate-400">
        <li>Khách nhắn lại bất cứ câu gì là dừng ngay.</li>
        <li>Không hỏi lại khi khách đang chờ bạn trả lời, hoặc đã nhắn kiểu "cảm ơn", "ok", "không cần", "để sau".</li>
        <li>Chỉ hỏi người đã nhắn cho {{ who }} trong 7 ngày qua. Hỏi xong một đợt thì ít nhất 3 ngày sau mới có đợt mới.</li>
        <li>Mỗi {{ who }} gửi cách nhau ít nhất 1 phút. {{ channel === 'telegram' ? 'Telegram' : channel === 'zalo' ? 'Zalo' : 'Facebook' }} báo hạn chế thì {{ who }} tự nghỉ hỏi lại 24 giờ.</li>
      </ul>
    </div>
  </div>
</template>
