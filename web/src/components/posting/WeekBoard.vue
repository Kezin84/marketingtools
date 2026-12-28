<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-vue-next';
import { useToastStore } from '@/stores/toast';
import {
  clockOf,
  dateOf,
  dayName,
  dayStart,
  shortWeekday,
  type CalendarCard,
} from '@/utils/postCalendar';

/** Lịch đăng bài bảy ngày. Kéo một bài sang ngày khác thì đổi ngày, giữ nguyên giờ. */
const props = defineProps<{
  /** Các ô trong khoảng [from, to) */
  between: (from: number, to: number) => CalendarCard[];
  now: number;
  /** Mã ô đang mở */
  picked: string;
  /** Mã ô đang đổi ngày */
  moving?: string;
  /** Bày dạng khác thay cho các cột ngày */
  asList?: boolean;
}>();
const emit = defineEmits<{
  open: [card: CalendarCard];
  add: [at: number];
  move: [card: CalendarCard, at: number];
}>();
defineSlots<{ filters?(): unknown; list?(): unknown }>();
const toast = useToastStore();

const week = ref(0);
/** Điện thoại chỉ hiện một ngày */
const day = ref(0);
function go(step: number): void {
  week.value += step;
  day.value = 0;
}
const today = computed(() => dayStart(0, props.now));
const days = computed(() => {
  const list = Array.from({ length: 7 }, (_, i) => dayStart(week.value * 7 + i, props.now));
  const all = props.between(list[0]!, dayStart(1, list[6]!)).sort((a, b) => a.at - b.at);
  return list.map((at) => ({
    at,
    name: dayName(at).replace(/ \d+$/, ''),
    cards: all.filter((c) => dayStart(0, c.at) === at),
  }));
});
const range = computed(() => `${dateOf(days.value[0]!.at)} tới ${dateOf(days.value[6]!.at)}`);

const HOUR = 3_600_000;
/** Bài mới của một ngày: 20 giờ, hôm nay mà quá giờ thì một tiếng nữa */
function add(at: number): void {
  const evening = at + 20 * HOUR;
  emit(
    'add',
    evening > props.now + 10 * 60_000
      ? evening
      : Math.ceil((props.now + HOUR) / (HOUR / 4)) * (HOUR / 4)
  );
}

const held = ref<CalendarCard | null>(null);
const over = ref(0);
function drop(at: number): void {
  const card = held.value;
  held.value = null;
  over.value = 0;
  if (!card || dayStart(0, card.at) === at) return;
  const d = new Date(at);
  const from = new Date(card.at);
  d.setHours(from.getHours(), from.getMinutes(), 0, 0);
  if (d.getTime() < props.now + 60_000) {
    toast.info(`${clockOf(card.at)} ngày đó đã qua, chọn ngày sau.`);
    return;
  }
  emit('move', card, d.getTime());
}
function grab(e: DragEvent, card: CalendarCard): void {
  if (!card.movable) return e.preventDefault();
  held.value = card;
  e.dataTransfer?.setData('text/plain', card.title);
}
const MOOD = {
  dim: 'text-[#b7c4d1]',
  good: 'text-[#4dcd7e]',
  bad: 'text-[#ff8a7a]',
  wait: 'text-[#ffc857]',
  main: 'text-(--chat-tick)',
};
</script>

<template>
  <div class="shrink-0 px-3 pt-3 lg:px-4 lg:pt-4">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2.5">
      <div v-if="!asList" class="flex items-center gap-1">
        <button
          type="button"
          class="icon-btn -ml-1"
          title="Tuần trước"
          aria-label="Tuần trước"
          @click="go(-1)"
        >
          <ChevronLeft class="h-5 w-5" />
        </button>
        <span class="text-[15px] font-bold text-white tabular-nums">{{ range }}</span>
        <button
          type="button"
          class="icon-btn"
          title="Tuần sau"
          aria-label="Tuần sau"
          @click="go(1)"
        >
          <ChevronRight class="h-5 w-5" />
        </button>
        <button v-if="week" type="button" class="chip ml-1" @click="go(-week)">Về hôm nay</button>
      </div>
      <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto lg:ml-auto">
        <slot name="filters" />
      </div>
    </div>
    <!-- Điện thoại: chọn ngày -->
    <div v-if="!asList" class="mt-3 grid grid-cols-7 gap-1 lg:hidden">
      <button
        v-for="(d, i) in days"
        :key="d.at"
        type="button"
        class="flex min-w-0 flex-col items-center rounded-xl py-1.5"
        :class="day === i ? 'bg-(--chat-own) text-white' : 'bg-[#17212b] text-[#b7c4d1]'"
        :aria-pressed="day === i"
        :aria-label="`${d.name} ${dateOf(d.at)}, ${d.cards.length} bài`"
        @click="day = i"
      >
        <span class="text-[11px]">{{ shortWeekday(d.at) }}</span>
        <span class="text-[15px] font-bold tabular-nums">{{ new Date(d.at).getDate() }}</span>
        <span
          class="mt-0.5 h-1.5 w-1.5 rounded-full"
          :class="d.cards.length ? 'bg-(--chat-tick)' : 'bg-transparent'"
        />
      </button>
    </div>
  </div>

  <slot v-if="asList" name="list" />
  <div v-else class="min-h-0 flex-1 overflow-auto px-3 pt-3 pb-3 lg:px-0 lg:pb-0">
    <div class="lg:grid lg:min-h-full lg:grid-cols-[repeat(7,minmax(128px,1fr))]">
      <section
        v-for="(d, i) in days"
        :key="d.at"
        class="flex-col gap-2 lg:border-l lg:border-white/6 lg:px-2 lg:pb-4 lg:first:border-l-0 lg:first:pl-4 lg:last:pr-4"
        :class="[
          day === i ? 'flex' : 'hidden lg:flex',
          over === d.at ? 'lg:bg-(--chat-tick)/8' : '',
        ]"
        :aria-label="`${d.name} ${dateOf(d.at)}`"
        @dragover="
          if (held) {
            $event.preventDefault();
            over = d.at;
          }
        "
        @dragleave="over === d.at && (over = 0)"
        @drop.prevent="drop(d.at)"
      >
        <h2 class="px-0.5 pb-1 leading-snug font-bold max-lg:hidden">
          <span :class="d.at === today ? 'text-(--chat-tick)' : 'text-white'">{{ d.name }}</span>
          <small class="block text-[12.5px] font-normal text-[#93a3b4]">{{ dateOf(d.at) }}</small>
        </h2>
        <button
          v-for="c in d.cards"
          :key="c.key"
          type="button"
          :draggable="Boolean(c.movable)"
          class="block w-full rounded-[14px] bg-[#1c2935] px-3 py-2.5 text-left leading-snug outline-offset-2 transition hover:bg-[#223241] focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
          :class="[
            c.movable ? 'cursor-grab' : 'cursor-pointer',
            picked === c.key ? 'outline-2 outline-(--chat-tick)' : '',
            moving === c.key || held === c ? 'opacity-50' : '',
          ]"
          :title="c.movable ? 'Bấm để xem, kéo sang ngày khác để đổi ngày' : undefined"
          @click="emit('open', c)"
          @dragstart="grab($event, c)"
          @dragend="
            held = null;
            over = 0;
          "
        >
          <span class="block text-[15px] font-bold text-white tabular-nums">{{
            clockOf(c.at)
          }}</span>
          <span class="mt-0.5 line-clamp-2 break-words text-white">{{ c.title }}</span>
          <span class="mt-0.5 block truncate text-[13px] text-[#93a3b4]">{{ c.sub }}</span>
          <span class="mt-0.5 line-clamp-2 text-[13px] font-semibold" :class="MOOD[c.mood]">{{
            c.state
          }}</span>
        </button>
        <p v-if="!d.cards.length" class="py-6 text-center text-[#93a3b4] lg:hidden">
          Ngày này chưa có bài nào.
        </p>
        <button
          v-if="d.at >= today"
          type="button"
          class="flex min-h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[14px] border border-dashed border-white/15 text-[13px] text-[#93a3b4] hover:border-(--chat-tick) hover:text-white"
          :aria-label="`Thêm bài ${d.name} ${dateOf(d.at)}`"
          @click="add(d.at)"
        >
          <Plus class="h-4 w-4" /> Thêm bài
        </button>
      </section>
    </div>
  </div>
</template>
