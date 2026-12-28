<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, Sparkles, Trash2 } from 'lucide-vue-next';
import AskSetList from './AskSetList.vue';
import MenuOptionList from './MenuOptionList.vue';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import type { AutoReplyAskAnswer, AutoReplyRuleConfig } from '@/types';
import {
  channelName,
  createSampleMenu,
  FOLLOW_MAX_STEPS,
  isNickChannel,
  PAGE_FOLLOW_LIMIT_MINUTES,
  whoOf,
  type AutoReplyChannel,
} from '@/utils/autoReplyMenu';
import type { ReplyPart } from '@/utils/replyParts';

/** Cài đặt của từng phần. Lời nhắn thì nhập ở cột mở ra khi bấm vào tin, ở đây chỉ có điều kiện và các mục. */
const props = defineProps<{ part: ReplyPart; channel: AutoReplyChannel }>();
const rule = defineModel<AutoReplyRuleConfig>('rule', { required: true });

const who = computed(() => whoOf(props.channel));
const isPlain = computed(() => props.channel !== 'telegram');
const hasPage = computed(() => props.channel === 'page' || props.channel === 'facebook');

const DAYS = [3, 7, 14, 30];
const WEEKDAYS = [
  { value: 1, label: 'T2' },
  { value: 2, label: 'T3' },
  { value: 3, label: 'T4' },
  { value: 4, label: 'T5' },
  { value: 5, label: 'T6' },
  { value: 6, label: 'T7' },
  { value: 0, label: 'CN' },
];
const TIMES = [
  { label: 'Đêm', start: '22:00', end: '07:00' },
  { label: 'Nghỉ trưa', start: '11:30', end: '13:30' },
  { label: 'Giờ hành chính', start: '08:00', end: '17:30' },
  { label: 'Cả ngày', start: '00:00', end: '23:59' },
];
const COOLDOWNS = [1, 3, 6, 12, 24];
const cooldowns = computed(() =>
  [...new Set([...COOLDOWNS, rule.value.timedCooldownHours])].sort((a, b) => a - b)
);
const overnight = computed(() => rule.value.timedStartTime > rule.value.timedEndTime);
function toggleDay(day: number): void {
  const list = rule.value.timedDaysOfWeek || [];
  if (!list.includes(day)) rule.value.timedDaysOfWeek = [...list, day];
  // Luôn còn ít nhất một ngày
  else if (list.length > 1) rule.value.timedDaysOfWeek = list.filter((d) => d !== day);
}

const ANSWERS: { value: AutoReplyAskAnswer; label: string; hint: string }[] = [
  { value: 'check', label: 'Báo chờ kiểm tra', hint: 'An toàn nhất, không hứa còn hay hết.' },
  { value: 'yes', label: 'Có', hint: 'Hợp khi hàng gần như lúc nào cũng có.' },
  { value: 'no', label: 'Không', hint: 'Dùng khi đang hết hàng hoặc nghỉ bán.' },
];

const AFTER = [
  { value: 'auto', label: 'Chỉ khi máy tự trả lời', hint: 'Khách nhận tin chào hoặc menu rồi im.' },
  {
    value: 'all',
    label: 'Cả khi bạn trả lời tay',
    hint: 'Bạn báo giá xong mà khách im cũng hỏi lại.',
  },
] as const;
const UNITS = [
  { minutes: 1, label: 'phút' },
  { minutes: 60, label: 'giờ' },
  { minutes: 1440, label: 'ngày' },
];
const MIN_DELAY = 10;
const MAX_DELAY = 43_200;
const bestUnit = (m: number): number => (m % 1440 === 0 ? 1440 : m % 60 === 0 ? 60 : 1);
// Nhớ đơn vị người dùng chọn, để gõ 60 phút không tự nhảy thành 1 giờ
const units = ref<number[]>(rule.value.followSteps.map((s) => bestUnit(s.delayMinutes)));
const unitOf = (i: number): number =>
  units.value[i] ?? bestUnit(rule.value.followSteps[i]!.delayMinutes);
const amountOf = (i: number): number =>
  Math.round((rule.value.followSteps[i]!.delayMinutes / unitOf(i)) * 100) / 100;
const clamp = (m: number): number => Math.max(MIN_DELAY, Math.min(MAX_DELAY, Math.round(m)));
function setDelay(i: number, input: HTMLInputElement): void {
  rule.value.followSteps[i]!.delayMinutes = clamp(Number(input.value) * unitOf(i) || MIN_DELAY);
  input.value = String(amountOf(i));
}
function setUnit(i: number, unit: number): void {
  const minutes = amountOf(i) * unit;
  units.value[i] = unit;
  rule.value.followSteps[i]!.delayMinutes = clamp(minutes);
}
function addStep(): void {
  rule.value.followSteps.push({ delayMinutes: 1440, html: '', attachments: [] });
  units.value[rule.value.followSteps.length - 1] = 1440;
}
function removeStep(i: number): void {
  rule.value.followSteps.splice(i, 1);
  units.value.splice(i, 1);
}
/** Lần hỏi lại đầu tiên rơi ra ngoài 24 giờ Facebook cho phép, 0 = không có */
const lateStep = computed(() => {
  let total = 0;
  return (
    rule.value.followSteps.findIndex((s) => (total += s.delayMinutes) > PAGE_FOLLOW_LIMIT_MINUTES) +
    1
  );
});

const WAITS = [5, 10, 15, 30];
const PAUSES = [1, 3, 6, 12, 24, 48, 72];
const pauses = computed(() =>
  [...new Set([...PAUSES, rule.value.menuPauseHours])].sort((a, b) => a - b)
);

const skipOwn = computed({
  get: () => rule.value.skipBots && rule.value.skipOwnAccounts,
  set: (on: boolean) => {
    rule.value.skipBots = on;
    rule.value.skipOwnAccounts = on;
  },
});
const excluded = computed({
  get: () => (rule.value.excludedTargets || []).join(', '),
  set: (val: string) => {
    rule.value.excludedTargets = val
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  },
});
</script>

<template>
  <div class="space-y-5 text-sm text-slate-200">
    <!-- Khách cũ quay lại -->
    <template v-if="part === 'returning'">
      <div>
        <p class="mb-2 font-semibold text-white">Bao lâu không nhắn thì coi là khách quay lại</p>
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            v-for="d in DAYS"
            :key="d"
            type="button"
            class="chip"
            :class="rule.returningDays === d ? 'is-on' : ''"
            :aria-pressed="rule.returningDays === d"
            @click="rule.returningDays = d"
          >
            {{ d }} ngày
          </button>
          <label class="flex items-center gap-2">
            <input
              v-model.number="rule.returningDays"
              type="number"
              min="1"
              max="365"
              inputmode="numeric"
              class="field !w-20 text-center"
            />
            ngày
          </label>
        </div>
      </div>
      <p class="text-[13px] text-slate-400">
        Khách mới và khách cũ dùng chung một lời chào. Khách được gọi là mới khi chưa từng nhắn với
        {{ who }} này.
      </p>
    </template>

    <!-- Menu -->
    <template v-else-if="part === 'menu'">
      <div>
        <div class="mb-2 flex items-center justify-between gap-2">
          <p class="font-semibold text-white">Các mục trong menu</p>
          <button
            v-if="!rule.menuOptions.length"
            type="button"
            class="chip"
            @click="rule.menuOptions = createSampleMenu()"
          >
            <Sparkles class="h-3.5 w-3.5" /> Tạo nhanh 4 mục mẫu
          </button>
        </div>
        <MenuOptionList v-model="rule.menuOptions" />
      </div>
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Dòng nhắc cuối mỗi câu trả lời</span>
        <input v-model="rule.menuFooter" type="text" maxlength="120" class="field" />
      </label>
      <ul class="note-list">
        <li>
          {{
            rule.greetingEnabled
              ? 'Menu gửi ngay sau tin chào.'
              : 'Tin chào đang tắt: menu tự gửi cho khách mới và khách cũ quay lại.'
          }}
        </li>
        <li>Tin ngoài giờ làm cũng kèm menu.</li>
        <li v-if="rule.menuAttachments.length">
          Khách nhắn "menu" thì gửi lại cả ảnh, nhắn "0" thì chỉ gửi lại phần chữ. Tin chào có ảnh
          riêng hoặc chữ quá dài thì menu đi thành tin riêng.
        </li>
        <li>
          Khách nhắn "menu" hoặc "0" để xem lại. Số và từ khoá có tác dụng 24 giờ từ lần dùng menu
          gần nhất.
        </li>
        <li v-if="hasPage">
          Nút{{ channel === 'facebook' ? ' (chỉ có ở Trang)' : '' }} hiện tối đa 20 ký tự và mất đi
          sau khi khách bấm hoặc nhắn tiếp. Danh sách số trong tin thì còn.
        </li>
        <li>
          Khách nhắn câu không khớp mục nào thì {{ who }} im lặng, trừ câu hỏi hàng nếu bật phần đó.
        </li>
      </ul>
    </template>

    <!-- Ngoài giờ làm -->
    <template v-else-if="part === 'timed'">
      <div>
        <p class="mb-2 font-semibold text-white">Tự trả lời trong giờ nào</p>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="p in TIMES"
            :key="p.label"
            type="button"
            class="chip"
            :class="rule.timedStartTime === p.start && rule.timedEndTime === p.end ? 'is-on' : ''"
            @click="
              rule.timedStartTime = p.start;
              rule.timedEndTime = p.end;
            "
          >
            {{ p.label }}
          </button>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          Từ
          <TimeInput24
            v-model="rule.timedStartTime"
            class="field !w-24"
            aria-label="Bắt đầu từ giờ"
          />
          tới
          <TimeInput24 v-model="rule.timedEndTime" class="field !w-24" aria-label="Kết thúc lúc" />
          <span v-if="overnight" class="text-[13px] text-slate-400">hôm sau</span>
        </div>
      </div>
      <div>
        <p class="mb-2 font-semibold text-white">Vào những ngày</p>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="d in WEEKDAYS"
            :key="d.value"
            type="button"
            class="chip"
            :class="rule.timedDaysOfWeek.includes(d.value) ? 'is-on' : ''"
            :aria-pressed="rule.timedDaysOfWeek.includes(d.value)"
            @click="toggleDay(d.value)"
          >
            {{ d.label }}
          </button>
        </div>
      </div>
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Cùng một khách thì</span>
        <select v-model.number="rule.timedCooldownHours" class="field">
          <option v-for="h in cooldowns" :key="h" :value="h">{{ h }} giờ chỉ gửi một lần</option>
        </select>
      </label>
      <div class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Không gửi trùng với tin chào</p>
          <p class="mt-0.5 text-[13px] text-slate-400">
            Khách mới nhắn đúng giờ này thì chỉ nhận tin ngoài giờ, không nhận cả hai.
          </p>
        </div>
        <SwitchToggle
          v-model="rule.timedPriorityOverGreeting"
          label="Không gửi trùng với tin chào"
        />
      </div>
    </template>

    <!-- Từ khoá -->
    <template v-else-if="part === 'ask'">
      <div>
        <p class="font-semibold text-white">
          Bộ từ khoá<span v-if="rule.askSets.length" class="font-normal text-slate-400">
            · {{ rule.askSets.length }} bộ</span
          >
        </p>
        <p class="mt-0.5 mb-2 text-[13px] text-slate-400">
          Khách nhắn trúng từ khoá nào thì trả lời theo bộ đó. Hỏi hai món một lúc thì trả lời cả
          hai.
        </p>
        <AskSetList v-model="rule.askSets" />
      </div>
      <div>
        <p class="mb-2 font-semibold text-white">Không trúng bộ nào mà khách hỏi "còn … không"</p>
        <div class="space-y-1.5">
          <button
            v-for="a in ANSWERS"
            :key="a.value"
            type="button"
            class="pick-card"
            :class="rule.askDefault === a.value ? 'is-on' : ''"
            :aria-pressed="rule.askDefault === a.value"
            @click="rule.askDefault = a.value"
          >
            <b class="block text-white">{{ a.label }}</b>
            <span class="text-[13px]">{{ a.hint }}</span>
          </button>
        </div>
        <p v-if="rule.askDefault === 'yes'" class="mt-2 text-[13px] text-[#ffc857]">
          Máy sẽ nói có với mọi món khách hỏi, kể cả món đã hết hoặc món bạn không bán.
        </p>
      </div>
      <div class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Khách gửi ảnh cũng coi là hỏi món đó còn không</p>
          <p class="mt-0.5 text-[13px] text-slate-400">
            Tắt đi nếu khách hay gửi ảnh chuyển khoản hoặc ảnh khác.
          </p>
        </div>
        <SwitchToggle v-model="rule.askPhotos" label="Khách gửi ảnh cũng trả lời" />
      </div>
      <ul class="note-list">
        <li>
          Khách gõ sai tên món thì vẫn được trả lời bằng câu mặc định. Từ khoá không cần gõ thêm bản
          không dấu.
        </li>
        <li>Từ khoá dài được ưu tiên: khách hỏi "tôm hùm" thì không trả lời nhầm bộ "tôm".</li>
        <li>
          Mỗi bộ trả lời một khách một lần trong 30 phút. Khi bạn đang trả lời tay thì {{ who }} im.
        </li>
        <li>
          Hỏi giá, giảm giá, ship hoặc câu khác thì luôn dùng câu báo chờ, trừ khi khớp một mục
          trong menu. Câu báo chờ chỉ gửi một lần trong 30 phút.
        </li>
        <li>
          Ngoài giờ làm thì chỉ bộ từ khoá còn trả lời, câu mặc định nhường cho tin ngoài giờ.
        </li>
        <li>Đừng hỏi số lượng ở đây: khách nhắn "2" sẽ bị hiểu là chọn mục 2 của menu.</li>
      </ul>
    </template>

    <!-- Hỏi lại -->
    <template v-else-if="part === 'follow'">
      <div>
        <p class="mb-2 font-semibold text-white">Hỏi lại khi nào</p>
        <div class="space-y-1.5">
          <button
            v-for="a in AFTER"
            :key="a.value"
            type="button"
            class="pick-card"
            :class="rule.followAfter === a.value ? 'is-on' : ''"
            :aria-pressed="rule.followAfter === a.value"
            @click="rule.followAfter = a.value"
          >
            <b class="block text-white">{{ a.label }}</b>
            <span class="text-[13px]">{{ a.hint }}</span>
          </button>
        </div>
        <p v-if="rule.followAfter === 'all'" class="mt-2 text-[13px] text-[#ffc857]">
          Áp dụng cho mọi người nhắn riêng với {{ who }}, kể cả người quen. Thêm họ vào phần "Thời
          gian chờ và người bỏ qua".
        </p>
      </div>
      <div>
        <p class="mb-2 font-semibold text-white">Chờ bao lâu</p>
        <div
          v-for="(_, i) in rule.followSteps"
          :key="i"
          class="mb-1.5 flex items-center gap-2 rounded-xl bg-white/4 py-1.5 pr-1.5 pl-3.5"
        >
          <span class="flex-1">Lần {{ i + 1 }}: {{ i === 0 ? 'khách im' : 'im tiếp thêm' }}</span>
          <input
            :value="amountOf(i)"
            type="number"
            min="0.5"
            step="any"
            :aria-label="`Thời gian chờ lần ${i + 1}`"
            class="field !w-18 text-center"
            @change="setDelay(i, $event.target as HTMLInputElement)"
          />
          <select
            :value="unitOf(i)"
            :aria-label="`Đơn vị thời gian lần ${i + 1}`"
            class="field !w-22"
            @change="setUnit(i, Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="u in UNITS" :key="u.minutes" :value="u.minutes">{{ u.label }}</option>
          </select>
          <button
            type="button"
            class="icon-btn"
            :disabled="rule.followSteps.length < 2"
            :aria-label="`Xoá lần ${i + 1}`"
            @click="removeStep(i)"
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
        <button
          v-if="rule.followSteps.length < FOLLOW_MAX_STEPS"
          type="button"
          class="pbtn w-full"
          @click="addStep"
        >
          <Plus class="h-4 w-4" /> Thêm lần hỏi lại
        </button>
        <p v-if="hasPage && lateStep" class="mt-2 text-[13px] text-[#ffc857]">
          Facebook chỉ cho Trang nhắn trong 24 giờ từ tin cuối của khách, nên với Trang thì từ lần
          {{ lateStep }} trở đi sẽ không gửi.
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        Chỉ gửi từ
        <TimeInput24 v-model="rule.followStartTime" aria-label="Gửi từ giờ" class="field !w-24" />
        tới
        <TimeInput24 v-model="rule.followEndTime" aria-label="Gửi đến giờ" class="field !w-24" />
      </div>
      <label class="flex flex-wrap items-center gap-2">
        Mỗi {{ who }} tối đa
        <input
          v-model.number="rule.followDailyMax"
          type="number"
          min="1"
          max="200"
          inputmode="numeric"
          class="field !w-20 text-center"
        />
        khách một ngày
      </label>
      <ul class="note-list">
        <li>Khách nhắn lại bất cứ câu gì là dừng ngay.</li>
        <li>
          Không hỏi lại khi khách đang chờ bạn trả lời, hoặc đã nhắn kiểu "cảm ơn", "ok", "không
          cần", "để sau".
        </li>
        <li>
          Chỉ hỏi người đã nhắn cho {{ who }} trong 7 ngày qua. Hỏi xong một đợt thì ít nhất 3 ngày
          sau mới có đợt mới.
        </li>
        <li>
          Mỗi {{ who }} gửi cách nhau ít nhất 1 phút. {{ channelName(channel) }} báo hạn chế thì
          {{ who }} tự nghỉ hỏi lại 24 giờ.
        </li>
      </ul>
    </template>

    <!-- Cần người thật -->
    <template v-else-if="part === 'handoff'">
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Máy nghỉ bao lâu</span>
        <select v-model.number="rule.menuPauseHours" class="field">
          <option v-for="h in pauses" :key="h" :value="h">{{ h }} giờ</option>
        </select>
        <span class="mt-1.5 block text-[13px] text-slate-400">
          Bạn trả lời tay, hoặc khách cần gặp người thật, thì {{ who }} ngừng tự trả lời menu và câu
          hỏi hàng trong thời gian này.
        </span>
      </label>
      <div class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Nhắc khi khách chờ lâu</p>
          <p class="mt-0.5 text-[13px] text-slate-400">
            Khách chọn mục "Chuyển người thật" hoặc hỏi hàng mà chưa ai trả lời thì báo lại về máy
            bạn. Bạn trả lời là thôi nhắc.
          </p>
        </div>
        <SwitchToggle v-model="rule.waitAlertEnabled" label="Nhắc khi khách chờ lâu" />
      </div>
      <template v-if="rule.waitAlertEnabled">
        <div>
          <p class="mb-2 font-semibold text-white">Khách chờ quá</p>
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              v-for="m in WAITS"
              :key="m"
              type="button"
              class="chip"
              :class="rule.waitAlertMinutes === m ? 'is-on' : ''"
              :aria-pressed="rule.waitAlertMinutes === m"
              @click="rule.waitAlertMinutes = m"
            >
              {{ m }} phút
            </button>
            <label class="flex items-center gap-2">
              <input
                v-model.number="rule.waitAlertMinutes"
                type="number"
                min="1"
                max="1440"
                inputmode="numeric"
                class="field !w-20 text-center"
              />
              phút
            </label>
          </div>
        </div>
        <label class="flex items-center gap-2">
          Nhắc tối đa
          <select v-model.number="rule.waitAlertTimes" class="field !w-24">
            <option v-for="t in 10" :key="t" :value="t">{{ t }} lần</option>
          </select>
        </label>
      </template>
    </template>

    <!-- Thời gian chờ, người bỏ qua -->
    <template v-else-if="part === 'safety'">
      <div>
        <p class="mb-2 font-semibold text-white">Chờ mấy giây rồi mới gửi</p>
        <div class="flex flex-wrap items-center gap-2">
          Từ
          <input
            v-model.number="rule.delayMinSec"
            type="number"
            min="0"
            max="120"
            inputmode="numeric"
            aria-label="Chờ ít nhất bao nhiêu giây"
            class="field !w-20 text-center"
          />
          tới
          <input
            v-model.number="rule.delayMaxSec"
            type="number"
            min="0"
            max="180"
            inputmode="numeric"
            aria-label="Chờ nhiều nhất bao nhiêu giây"
            class="field !w-20 text-center"
          />
          giây
        </div>
        <p class="mt-2 text-[13px] text-slate-400">
          {{
            isNickChannel(channel)
              ? `Nick cá nhân luôn chờ ít nhất ${channel === 'zalo' ? 3 : 5} giây, đặt thấp hơn cũng vậy.`
              : 'Nên để 3 tới 6 giây cho giống người thật.'
          }}
        </p>
      </div>
      <div
        v-if="!isNickChannel(channel) || channel === 'zalo'"
        class="flex items-center justify-between gap-4"
      >
        <div>
          <p class="font-semibold text-white">Hiện "đang nhập" trước khi gửi</p>
          <p class="mt-0.5 text-[13px] text-slate-400">
            Khách thấy bạn đang gõ vài giây rồi mới nhận tin.{{
              channel === 'facebook' ? ' Chỉ có ở Trang.' : ''
            }}
          </p>
        </div>
        <SwitchToggle v-model="rule.simulateTyping" label="Hiện đang nhập trước khi gửi" />
      </div>
      <div class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Bạn trả lời trước thì máy thôi</p>
          <p class="mt-0.5 text-[13px] text-slate-400">
            Đang chờ mà bạn đã trả lời trên web hoặc điện thoại thì máy không gửi nữa.
          </p>
        </div>
        <SwitchToggle v-model="rule.cancelIfManualReply" label="Bạn trả lời trước thì máy thôi" />
      </div>
      <div v-if="!isNickChannel(channel)" class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Bỏ qua cuộc trò chuyện đã lưu trữ</p>
          <p v-if="channel === 'facebook'" class="mt-0.5 text-[13px] text-slate-400">
            Chỉ có ở Trang.
          </p>
        </div>
        <SwitchToggle v-model="rule.skipArchived" label="Bỏ qua cuộc trò chuyện đã lưu trữ" />
      </div>
      <div v-if="!isPlain" class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Bỏ qua bot và các nick của bạn</p>
          <p class="mt-0.5 text-[13px] text-slate-400">
            Để các nick của bạn không tự trả lời qua lại với nhau.
          </p>
        </div>
        <SwitchToggle v-model="skipOwn" label="Bỏ qua bot và các nick của bạn" />
      </div>
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white"
          >Không bao giờ tự trả lời những người này</span
        >
        <input
          v-model.lazy="excluded"
          type="text"
          class="field"
          :placeholder="
            isPlain ? 'VD: Nguyễn Văn A, Trần Thị B' : 'VD: @sep_abc, @nguoi_quen, 123456789'
          "
        />
        <span class="mt-1.5 block text-[13px] text-slate-400">
          {{
            isPlain
              ? 'Nhập đúng tên hiện trong mục Tin nhắn, cách nhau dấu phẩy.'
              : 'Nhập @tên hoặc ID của người thân, đối tác, cách nhau dấu phẩy.'
          }}
        </span>
      </label>
    </template>
  </div>
</template>

<style scoped>
@reference "tailwindcss";

.note-list {
  @apply list-disc space-y-1.5 pl-4 text-[13px] text-slate-400;
}
.pick-card {
  @apply block w-full cursor-pointer rounded-xl bg-white/4 px-3.5 py-2.5 text-left text-slate-400 transition hover:bg-white/8;
}
.pick-card.is-on {
  @apply bg-(--chat-own) text-slate-200;
}
</style>
