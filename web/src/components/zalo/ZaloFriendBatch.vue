<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Loader2, Pause, Play, RotateCcw, Trash2, UserPlus, X } from 'lucide-vue-next';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { longestSpin } from '@/utils/spintax';
import { formatDateTimeVN } from '@/utils/time';
import { zaloFriendApi, type ZaloFriendItem, type ZaloFriendQueue } from '@/utils/zaloApi';
import {
  firstFriendMessage,
  friendError,
  MAX_FRIEND_MESSAGE,
  readPhones,
  saveFriendMessage,
} from '@/utils/zaloFriend';

/** Gửi lời mời cho nhiều số. Worker gửi lần lượt, tắt web vẫn chạy. */
const props = defineProps<{ nick: string }>();
/** Danh sách đang dán dở, nơi gọi giữ để đổi nick không bị mất */
const text = defineModel<string>({ required: true });

const GAP_KEY = 'telehub_zalo_friend_gap';
const POLL_MS = 5_000;
const MAX_SHOWN = 100;
const STATES: Record<ZaloFriendItem['state'], { label: string; tone: string }> = {
  waiting: { label: 'Đang chờ', tone: 'bg-slate-800 text-slate-300' },
  sending: { label: 'Đang gửi', tone: 'bg-sky-500/15 text-sky-300' },
  sent: { label: 'Đã gửi', tone: 'bg-emerald-500/15 text-emerald-300' },
  friend: { label: 'Đã kết bạn', tone: 'bg-emerald-500/15 text-emerald-300' },
  already: { label: 'Có từ trước', tone: 'bg-slate-800 text-slate-300' },
  failed: { label: 'Lỗi', tone: 'bg-rose-500/15 text-rose-300' },
};

const confirm = useConfirmStore();
const toast = useToastStore();

const [savedMin, savedMax] = (localStorage.getItem(GAP_KEY) || '').split('-').map(Number);
const minMinutes = ref<number | ''>(savedMin || 5);
const maxMinutes = ref<number | ''>(savedMax || 10);
const message = ref(firstFriendMessage(props.nick, true));
/** Có {câu 1|câu 2} thì mỗi người chỉ nhận một câu, nên tính câu dài nhất */
const messageLength = computed(() => longestSpin(message.value.trim()).length);
const queues = ref<ZaloFriendQueue[]>([]);
const busy = ref(false);
const error = ref('');
let timer = 0;

const parsed = computed(() => readPhones(text.value));
const gapOk = computed(() => {
  const [min, max] = [Number(minMinutes.value), Number(maxMinutes.value)];
  return min >= 1 && max >= min && max <= 1440;
});
const queue = computed(() => queues.value.find((q) => q.account === props.nick));
const items = computed(() => queue.value?.items || []);
const waiting = computed(() => items.value.filter((i) => i.state === 'waiting').length);
const open = computed(
  () => waiting.value + items.value.filter((i) => i.state === 'sending').length
);
const failedRetry = computed(() => items.value.filter((i) => i.retry).length);
const finished = computed(() => items.value.length - open.value);
/** Số đang chờ theo đúng thứ tự gửi, rồi tới các số đã xong, mới nhất trước */
const shown = computed(() => [
  ...items.value.filter((i) => i.state === 'sending' || i.state === 'waiting'),
  ...items.value.filter((i) => i.state !== 'sending' && i.state !== 'waiting').reverse(),
]);

const localPhone = (phone: string): string => phone.replace(/^84(?=\d{9,10}$)/, '0');
function duration(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h} giờ${m % 60 ? ` ${m % 60} phút` : ''}` : `${m} phút`;
}
const estimate = computed(() => {
  const gaps = parsed.value.phones.length + waiting.value - 1;
  if (!gapOk.value || gaps < 1) return '';
  return duration((gaps * (Number(minMinutes.value) + Number(maxMinutes.value))) / 2);
});
const status = computed(() => {
  const q = queue.value;
  if (!q || open.value === 0) return '';
  if (q.paused) return q.pauseReason || 'Đang tạm dừng';
  if (q.offline) return `Đang chờ nick kết nối: ${q.offline}`;
  if (items.value.some((i) => i.state === 'sending')) return 'Đang gửi';
  return q.nextAt > Date.now()
    ? `Số tiếp theo gửi lúc ${formatDateTimeVN(q.nextAt)}`
    : 'Sắp gửi số tiếp theo';
});

async function run(fn: () => Promise<ZaloFriendQueue[]>): Promise<boolean> {
  if (busy.value) return false;
  busy.value = true;
  error.value = '';
  try {
    queues.value = await fn();
    return true;
  } catch (err) {
    error.value = friendError(err);
    return false;
  } finally {
    busy.value = false;
  }
}

async function poll(): Promise<void> {
  if (busy.value) return;
  try {
    const list = await zaloFriendApi.queues();
    // Vừa bấm một lệnh thì kết quả của lệnh đó mới hơn
    if (!busy.value) queues.value = list;
  } catch (err) {
    if (!queues.value.length && !error.value) error.value = friendError(err);
  }
}

async function start(): Promise<void> {
  const { phones } = parsed.value;
  if (phones.length === 0 || !gapOk.value || messageLength.value > MAX_FRIEND_MESSAGE) return;
  const gap = { minMinutes: Number(minMinutes.value), maxMinutes: Number(maxMinutes.value) };
  const body = message.value.trim();
  const ok = await run(() => zaloFriendApi.addBatch(props.nick, { phones, message: body, ...gap }));
  if (!ok) return;
  saveFriendMessage(props.nick, body, true);
  localStorage.setItem(GAP_KEY, `${gap.minMinutes}-${gap.maxMinutes}`);
  text.value = '';
  toast.success('Đã đưa vào hàng chờ gửi lời mời');
}

async function dropAll(): Promise<void> {
  const ok = await confirm.ask({
    title: `Bỏ ${waiting.value} số chưa gửi?`,
    message: 'Các lời mời đã gửi vẫn giữ nguyên.',
    confirmText: 'Bỏ hết',
    variant: 'danger',
  });
  if (ok) await run(() => zaloFriendApi.drop(props.nick));
}

onMounted(() => {
  void poll();
  timer = window.setInterval(() => void poll(), POLL_MS);
});
onBeforeUnmount(() => window.clearInterval(timer));

const field =
  'w-full resize-none rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const gapField =
  'w-16 rounded-lg border border-slate-700 bg-slate-900 py-1.5 text-center text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm';
const smallBtn =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-60';
</script>

<template>
  <div class="space-y-3">
    <div>
      <div class="mb-1.5 flex justify-between text-xs text-slate-400">
        <label for="zalo-friend-phones">Danh sách số điện thoại</label>
        <span>{{ parsed.phones.length }} số</span>
      </div>
      <textarea
        id="zalo-friend-phones"
        v-model="text"
        rows="4"
        placeholder="Mỗi dòng một số, có kèm tên cũng được"
        :class="field"
      />
      <p v-if="parsed.unread" class="mt-1 text-xs text-amber-200">
        {{ parsed.unread }} dòng không đọc được số điện thoại, sẽ bị bỏ qua.
      </p>
    </div>

    <div>
      <div class="mb-1.5 flex justify-between text-xs text-slate-400">
        <label for="zalo-friend-batch-message">Lời nhắn kết bạn</label>
        <span :class="{ 'text-rose-300': messageLength > MAX_FRIEND_MESSAGE }">{{ messageLength }}/{{ MAX_FRIEND_MESSAGE }}</span>
      </div>
      <textarea
        id="zalo-friend-batch-message"
        data-spin="many"
        data-spin-max="150"
        v-model="message"
        rows="2"
        maxlength="1200"
        :class="field"
      />
    </div>

    <div>
      <div class="flex flex-wrap items-center gap-2 text-sm text-slate-300">
        <span>Cách nhau từ</span>
        <input
          v-model.number="minMinutes"
          type="number"
          inputmode="decimal"
          min="1"
          max="1440"
          step="any"
          aria-label="Ít nhất bao nhiêu phút"
          :class="gapField"
        />
        <span>đến</span>
        <input
          v-model.number="maxMinutes"
          type="number"
          inputmode="decimal"
          min="1"
          max="1440"
          step="any"
          aria-label="Nhiều nhất bao nhiêu phút"
          :class="gapField"
        />
        <span>phút</span>
      </div>
      <p class="mt-1 text-xs" :class="gapOk ? 'text-slate-400' : 'text-rose-300'">
        <template v-if="gapOk">
          Mỗi lần chờ một khoảng ngẫu nhiên.
          <template v-if="estimate">Gửi hết khoảng {{ estimate }}.</template>
        </template>
        <template v-else>Nhập từ 1 tới 1440 phút, số sau không nhỏ hơn số trước.</template>
      </p>
    </div>

    <p v-if="error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
      {{ error }}
    </p>

    <button
      type="button"
      :disabled="busy || !gapOk || parsed.phones.length === 0 || messageLength > MAX_FRIEND_MESSAGE"
      class="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-40"
      @click="start"
    >
      <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
      <UserPlus v-else class="h-4 w-4" />
      {{ open ? 'Thêm vào hàng chờ' : 'Bắt đầu gửi' }}
    </button>

    <section v-if="queue && items.length" class="border-t border-slate-800 pt-3">
      <p class="text-sm font-semibold text-slate-100">
        Đã xử lý {{ finished }}/{{ items.length }} số
      </p>
      <p
        v-if="status"
        class="mt-0.5 text-xs break-words"
        :class="queue.paused || queue.offline ? 'text-amber-200' : 'text-slate-400'"
      >
        {{ status }}
      </p>
      <div class="mt-2 flex flex-wrap gap-2">
        <button
          v-if="open"
          type="button"
          :disabled="busy"
          :class="smallBtn"
          @click="run(() => zaloFriendApi.control(nick, queue?.paused ? 'resume' : 'pause'))"
        >
          <Play v-if="queue.paused" class="h-3.5 w-3.5" />
          <Pause v-else class="h-3.5 w-3.5" />
          {{ queue.paused ? 'Chạy tiếp' : 'Tạm dừng' }}
        </button>
        <button
          v-if="failedRetry"
          type="button"
          :disabled="busy"
          :class="smallBtn"
          @click="run(() => zaloFriendApi.control(nick, 'retry'))"
        >
          <RotateCcw class="h-3.5 w-3.5" /> Gửi lại {{ failedRetry }} số lỗi
        </button>
        <button v-if="waiting" type="button" :disabled="busy" :class="smallBtn" @click="dropAll">
          <Trash2 class="h-3.5 w-3.5" /> Bỏ số chưa gửi
        </button>
        <button
          v-if="finished"
          type="button"
          :disabled="busy"
          :class="smallBtn"
          @click="run(() => zaloFriendApi.control(nick, 'clear'))"
        >
          Dọn số đã xong
        </button>
      </div>
      <ul class="mt-2 divide-y divide-slate-800/80">
        <li v-for="i in shown.slice(0, MAX_SHOWN)" :key="i.id" class="py-2">
          <div class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm text-slate-100">{{ i.name || localPhone(i.phone) }}</p>
              <p v-if="i.name" class="text-xs text-slate-400">{{ localPhone(i.phone) }}</p>
            </div>
            <span
              class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              :class="STATES[i.state].tone"
              >{{ STATES[i.state].label }}</span
            >
            <button
              v-if="i.state === 'waiting'"
              type="button"
              :disabled="busy"
              class="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
              :aria-label="`Bỏ số ${localPhone(i.phone)}`"
              @click="run(() => zaloFriendApi.drop(nick, [i.id]))"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
          <p v-if="i.error" class="mt-1 text-xs break-words text-rose-200">{{ i.error }}</p>
        </li>
      </ul>
      <p v-if="shown.length > MAX_SHOWN" class="py-2 text-center text-xs text-slate-400">
        Còn {{ shown.length - MAX_SHOWN }} số nữa.
      </p>
    </section>
  </div>
</template>
