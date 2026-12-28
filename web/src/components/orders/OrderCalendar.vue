<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { CalendarPlus, Check, ChevronLeft, ChevronRight, Plus } from 'lucide-vue-next';
import PageHead from '@/components/page/PageHead.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useLayoutStore } from '@/stores/layout';
import { useOrdersStore, type OrderDoc } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import {
  calendarDays,
  clockOf,
  dayInText,
  dayName,
  dayStart,
  isLate,
  isRunning,
  orderTitle,
  stepDay,
  timeOnDay,
  WEEKDAYS,
  whenText,
  type CalendarSpan,
} from '@/utils/orderCalendar';

/** Lịch giao hàng theo tháng hoặc tuần. Máy tính kéo thả đơn vào ngày, điện thoại chọn ngày rồi xếp. */
const emit = defineEmits<{ back: []; pick: [id: string, day?: number] }>();
/** Ngày đang xem, giữ ở trang ngoài để mở đơn rồi quay lại vẫn đúng chỗ */
const day = defineModel<number>('day', { required: true });
const span = defineModel<string>('span', { required: true });

/** Ô ngày của tháng chỉ đủ chỗ cho ngần này đơn */
const MOST = 3;

const store = useOrdersStore();
const layout = useLayoutStore();
const toast = useToastStore();

const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 30_000)));
onBeforeUnmount(() => window.clearInterval(clock));

const mode = computed<CalendarSpan>(() => (span.value === 'week' ? 'week' : 'month'));
const days = computed(() => calendarDays(day.value, mode.value));
const today = computed(() => dayStart(now.value));
const heading = computed(() => {
  const d = new Date(day.value);
  if (mode.value === 'month') return `Tháng ${d.getMonth() + 1}, ${d.getFullYear()}`;
  const text = (ms: number): string => {
    const x = new Date(ms);
    return `${x.getDate()}/${x.getMonth() + 1}`;
  };
  return `${text(days.value[0]!)} đến ${text(days.value[6]!)}`;
});

/** Đơn hết hàng và đơn đã huỷ thì không còn gì để giao */
const byDay = computed(() => {
  const map = new Map<number, OrderDoc[]>();
  for (const o of store.orders) {
    if (!o.deliverAt || o.status === 'out' || o.status === 'cancelled') continue;
    const at = dayStart(o.deliverAt);
    map.set(at, [...(map.get(at) || []), o]);
  }
  for (const list of map.values()) list.sort((a, b) => a.deliverAt! - b.deliverAt!);
  return map;
});
const on = (at: number): OrderDoc[] => byDay.value.get(at) || [];
const chosen = computed(() => on(dayStart(day.value)));
const waiting = computed(() => store.orders.filter((o) => isRunning(o) && !o.deliverAt));
const sub = computed(() => {
  const due = on(today.value).filter(isRunning).length;
  const late = store.orders.filter((o) => isLate(o, now.value)).length;
  return [
    due ? `${due} đơn giao hôm nay` : 'Hôm nay không có đơn giao',
    late && `${late} đơn quá giờ`,
  ]
    .filter(Boolean)
    .join(', ');
});
const tone = (o: OrderDoc): string =>
  !isRunning(o)
    ? 'bg-[#1f7a45]/25 text-[#9fd9b4]'
    : isLate(o, now.value)
      ? 'bg-[#a03434]/55 text-[#ffd3cb]'
      : 'bg-(--chat-own) text-white';

function zoom(at: number): void {
  day.value = at;
  span.value = 'week';
}

/* Xếp đơn vào một ngày */
const picking = ref(false);
function add(at: number): void {
  day.value = at;
  if (waiting.value.length) picking.value = true;
  else toast.info('Mọi đơn đang xử lý đều đã xếp lịch.');
}
function pick(id: string): void {
  picking.value = false;
  emit('pick', id, dayStart(day.value));
}
const rows = computed(() =>
  waiting.value.map((o) => ({
    id: o.id,
    title: orderTitle(o),
    sub: [o.customerName, o.address].filter(Boolean).join(', '),
  }))
);

/* Kéo thả */
const over = ref(0);
function onDrag(e: DragEvent, o: OrderDoc): void {
  e.dataTransfer?.setData('text/plain', o.id);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}
async function onDrop(e: DragEvent, at: number): Promise<void> {
  over.value = 0;
  const order = store.orders.find((o) => o.id === e.dataTransfer?.getData('text/plain'));
  if (!order) return;
  if (!isRunning(order)) {
    toast.info('Đơn này xong rồi. Muốn xếp lịch lại thì mở lại đơn trước.');
    return;
  }
  if (order.deliverAt && dayStart(order.deliverAt) === at) return;
  const when = timeOnDay(at, order.deliverAt);
  try {
    await store.schedule(order.id, when);
    toast.success(
      `Sẽ giao lúc ${whenText(when)}.${order.deliverAt ? '' : ' Bấm vào đơn để đổi giờ.'}`
    );
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <PageHead title="Lịch giao hàng" :sub="sub" back @back="emit('back')">
    <button
      v-if="waiting.length"
      type="button"
      class="pbtn"
      :title="`${waiting.length} đơn chưa có giờ giao`"
      @click="add(day)"
    >
      <CalendarPlus class="h-4 w-4" />
      <span class="max-sm:hidden">Chưa xếp lịch</span>
      <span class="count">{{ waiting.length }}</span>
    </button>
    <button v-if="layout.isDesktop" type="button" class="pbtn" @click="emit('back')">Đóng</button>
  </PageHead>

  <div class="flex shrink-0 items-center gap-1 px-3 pt-3 pb-2 lg:px-4">
    <button
      type="button"
      class="icon-btn"
      :aria-label="mode === 'month' ? 'Tháng trước' : 'Tuần trước'"
      @click="day = stepDay(day, mode, -1)"
    >
      <ChevronLeft class="h-5 w-5" />
    </button>
    <button
      type="button"
      class="icon-btn"
      :aria-label="mode === 'month' ? 'Tháng sau' : 'Tuần sau'"
      @click="day = stepDay(day, mode, 1)"
    >
      <ChevronRight class="h-5 w-5" />
    </button>
    <h3 class="min-w-0 flex-1 truncate px-1 text-[15px] font-bold text-white" aria-live="polite">
      {{ heading }}
    </h3>
    <button
      v-if="!days.includes(today) || dayStart(day) !== today"
      type="button"
      class="chip"
      @click="day = today"
    >
      Hôm nay
    </button>
    <SegTabs
      v-model="span"
      :tabs="[
        { id: 'month', label: 'Tháng' },
        { id: 'week', label: 'Tuần' },
      ]"
      label="Kiểu lịch"
      class="ml-1 w-40 shrink-0"
    />
  </div>

  <div
    class="flex min-h-0 flex-col px-2 lg:flex-1 lg:px-4 lg:pb-4"
    :class="layout.isDesktop ? 'overflow-y-auto' : 'shrink-0'"
  >
    <div class="grid shrink-0 grid-cols-7 pb-1.5 text-center text-xs font-semibold text-[#93a3b4]">
      <span v-for="w in WEEKDAYS" :key="w">{{ w }}</span>
    </div>
    <div
      class="grid grid-cols-7 gap-1 lg:min-h-0 lg:flex-1 lg:gap-1.5"
      :class="mode === 'month' ? 'lg:auto-rows-[minmax(112px,1fr)]' : 'lg:auto-rows-fr'"
    >
      <template v-if="layout.isDesktop">
        <section
          v-for="d in days"
          :key="d"
          :data-day="new Date(d).getDate()"
          :aria-label="`${dayName(d)}, ${on(d).length} đơn`"
          class="group flex min-w-0 flex-col gap-1 rounded-xl bg-[#17212b] p-1.5 transition"
          :class="[
            over === d
              ? 'ring-2 ring-(--chat-accent)'
              : d === today
                ? 'ring-1 ring-(--chat-tick)'
                : '',
            mode === 'month' && new Date(d).getMonth() !== new Date(day).getMonth()
              ? 'opacity-50'
              : '',
          ]"
          @dragover.prevent="over = d"
          @dragleave.self="over = 0"
          @drop.prevent="onDrop($event, d)"
        >
          <header class="flex h-6 shrink-0 items-center pl-1">
            <span
              class="flex-1 text-[13px] font-semibold tabular-nums"
              :class="d === today ? 'text-(--chat-tick)' : 'text-[#b7c4d1]'"
              >{{ new Date(d).getDate() }}</span
            >
            <button
              type="button"
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[#93a3b4] opacity-0 transition group-hover:opacity-100 hover:bg-white/10 hover:text-white focus-visible:opacity-100"
              :aria-label="`Xếp đơn vào ${dayName(d)}`"
              title="Xếp đơn vào ngày này"
              @click="add(d)"
            >
              <Plus class="h-4 w-4" />
            </button>
          </header>
          <button
            v-for="o in mode === 'month' ? on(d).slice(0, MOST) : on(d)"
            :key="o.id"
            type="button"
            :draggable="isRunning(o)"
            class="w-full shrink-0 cursor-pointer rounded-lg px-2 py-1 text-left text-xs transition hover:brightness-110"
            :class="tone(o)"
            :title="`${clockOf(o.deliverAt!)} ${orderTitle(o)}, ${o.customerName}`"
            @dragstart="onDrag($event, o)"
            @dragend="over = 0"
            @click="emit('pick', o.id)"
          >
            <span class="flex min-w-0 items-center gap-1">
              <Check v-if="!isRunning(o)" class="h-3 w-3 shrink-0" />
              <b class="shrink-0 font-semibold tabular-nums">{{ clockOf(o.deliverAt!) }}</b>
              <span v-if="mode === 'month'" class="truncate">{{ orderTitle(o) }}</span>
            </span>
            <template v-if="mode === 'week'">
              <span class="mt-0.5 line-clamp-2 font-semibold break-words">{{ orderTitle(o) }}</span>
              <span class="block truncate opacity-85">{{ o.customerName }}</span>
              <span v-if="o.address" class="line-clamp-2 break-words opacity-85">{{
                o.address
              }}</span>
            </template>
          </button>
          <button
            v-if="mode === 'month' && on(d).length > MOST"
            type="button"
            class="cursor-pointer px-2 text-left text-xs font-semibold text-(--chat-tick) hover:underline"
            @click="zoom(d)"
          >
            Thêm {{ on(d).length - MOST }} đơn
          </button>
        </section>
      </template>
      <template v-else>
        <button
          v-for="d in days"
          :key="d"
          type="button"
          :data-day="new Date(d).getDate()"
          :aria-label="`${dayName(d)}, ${on(d).length} đơn`"
          :aria-pressed="d === dayStart(day)"
          class="flex h-12 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl text-sm tabular-nums"
          :class="[
            d === dayStart(day) ? 'bg-(--chat-main) font-bold text-white' : 'bg-[#0e1621]',
            d === today && d !== dayStart(day) ? 'ring-1 ring-(--chat-tick)' : '',
            mode === 'month' && new Date(d).getMonth() !== new Date(day).getMonth()
              ? 'opacity-45'
              : '',
          ]"
          @click="day = d"
        >
          {{ new Date(d).getDate() }}
          <span
            v-if="on(d).length"
            class="min-w-4 rounded-full px-1 text-center text-[11px] leading-4 font-bold"
            :class="
              on(d).some((o) => isLate(o, now))
                ? 'bg-[#dc2f2f] text-white'
                : on(d).some(isRunning)
                  ? 'bg-(--chat-accent) text-white'
                  : 'bg-[#1f7a45] text-white'
            "
            >{{ on(d).length }}</span
          >
          <span v-else class="h-4" />
        </button>
      </template>
    </div>
    <p v-if="layout.isDesktop" class="shrink-0 pt-2.5 text-[13px] text-[#7f8fa0]">
      Kéo đơn ở danh sách bên trái vào ngày muốn giao. Kéo đơn trong lịch sang ngày khác để đổi
      ngày.
    </p>
  </div>

  <section
    v-if="!layout.isDesktop"
    class="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pt-4 pb-4"
    :aria-label="`Đơn giao ${dayName(day)}`"
  >
    <h3 class="text-sm font-bold text-white">
      {{ dayName(day) }}, {{ chosen.length ? `${chosen.length} đơn` : 'chưa có đơn' }}
    </h3>
    <button
      v-for="o in chosen"
      :key="o.id"
      type="button"
      class="flex w-full cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 text-left"
      :class="tone(o)"
      @click="emit('pick', o.id)"
    >
      <b class="shrink-0 tabular-nums">{{ clockOf(o.deliverAt!) }}</b>
      <span class="min-w-0 flex-1">
        <span class="block truncate font-semibold">{{ orderTitle(o) }}</span>
        <span class="block truncate text-[13px] opacity-85">{{
          [o.customerName, o.address].filter(Boolean).join(', ')
        }}</span>
      </span>
      <Check v-if="!isRunning(o)" class="mt-0.5 h-4 w-4 shrink-0" aria-label="Đã giao" />
    </button>
    <button v-if="waiting.length" type="button" class="pbtn is-main w-full" @click="add(day)">
      <Plus class="h-4 w-4" /> Xếp đơn vào ngày này
    </button>
  </section>

  <PickDialog
    v-if="picking"
    :title="`Giao đơn nào ${dayInText(day)}?`"
    :rows="rows"
    @pick="pick"
    @close="picking = false"
  />
</template>
