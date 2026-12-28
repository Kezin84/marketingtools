<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { CalendarPlus, Check, ChevronLeft, ChevronRight, Plus } from 'lucide-vue-next';
import OrderHours from '@/components/orders/OrderHours.vue';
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
  timeAtHour,
  timeOnDay,
  WEEKDAYS,
  whenText,
  type CalendarSpan,
} from '@/utils/orderCalendar';
import { useTouchDrag } from '@/utils/touchDrag';

/** Lịch giao hàng theo tháng, tuần hoặc ngày. Kéo đơn vào ngày hay ô giờ, điện thoại thì giữ rồi kéo. */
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

const mode = computed<CalendarSpan>(() =>
  span.value === 'month' || span.value === 'day' ? span.value : 'week'
);
const STEPS = { month: 'Tháng', week: 'Tuần', day: 'Ngày' };
const days = computed(() => calendarDays(day.value, mode.value));
/** Dải ngày để chọn: cả tháng, hoặc tuần có ngày đang xem */
const strip = computed(() => calendarDays(day.value, mode.value === 'month' ? 'month' : 'week'));
const today = computed(() => dayStart(now.value));
const heading = computed(() => {
  const d = new Date(day.value);
  if (mode.value === 'month') return `Tháng ${d.getMonth() + 1}, ${d.getFullYear()}`;
  if (mode.value === 'day') {
    const name = dayName(day.value, now.value);
    return /\d/.test(name) ? name : `${name}, ${d.getDate()}/${d.getMonth() + 1}`;
  }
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
  span.value = 'day';
}

/* Xếp đơn vào một ngày */
const slot = ref(0);
const picking = ref(false);
/** Giờ của ô vừa bấm, không có thì hỏi giờ ở bảng Giờ giao */
const hour = ref<number>();
function add(at: number, h?: number): void {
  // Đang xem tuần thì đứng yên, đừng nhảy cột
  slot.value = at;
  hour.value = h;
  if (waiting.value.length) picking.value = true;
  else toast.info('Mọi đơn đang xử lý đều đã xếp lịch.');
}
function pick(id: string): void {
  picking.value = false;
  if (hour.value === undefined) emit('pick', id, dayStart(slot.value));
  else void place(id, `${dayStart(slot.value)}-${hour.value}`);
}
const rows = computed(() =>
  waiting.value.map((o) => ({
    id: o.id,
    title: orderTitle(o),
    sub: [o.customerName, o.address].filter(Boolean).join(', '),
  }))
);

/* Kéo thả */
/** Chỗ đang kéo tới: "ngày" hoặc "ngày-giờ" */
const over = ref('');
const moving = ref('');
const canDrag = computed(() => layout.isDesktop && !window.matchMedia('(pointer: coarse)').matches);
const onTouch = useTouchDrag({
  over: (key) => (over.value = key),
  drop: (id, key) => void place(id, key),
});
function onDrag(e: DragEvent, o: OrderDoc): void {
  e.dataTransfer?.setData('text/plain', o.id);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}
function onDrop(e: DragEvent, key: string): void {
  over.value = '';
  void place(e.dataTransfer?.getData('text/plain') || '', key);
}
async function place(id: string, key: string): Promise<void> {
  const [at = 0, h] = key.split('-').map(Number);
  const order = store.orders.find((o) => o.id === id);
  if (!order || moving.value) return;
  if (!isRunning(order)) {
    toast.info('Đơn này xong rồi. Muốn xếp lịch lại thì mở lại đơn trước.');
    return;
  }
  const old = order.deliverAt ? new Date(order.deliverAt) : null;
  if (old && dayStart(+old) === at && (h === undefined || old.getHours() === h)) return;
  const when =
    h === undefined ? timeOnDay(at, order.deliverAt) : timeAtHour(at, h, order.deliverAt);
  if (when < Date.now()) {
    toast.info('Giờ này đã qua, chọn giờ khác.');
    return;
  }
  moving.value = id;
  try {
    await store.schedule(order.id, when);
    toast.success(`Sẽ giao lúc ${whenText(when)}.${old ? '' : ' Bấm vào đơn để đổi giờ.'}`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    moving.value = '';
  }
}
</script>

<template>
  <PageHead title="Lịch giao hàng" :sub="sub" back @back="emit('back')">
    <button
      v-if="waiting.length && mode === 'month'"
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

  <div class="flex shrink-0 flex-wrap items-center gap-1 px-3 pt-3 pb-2 lg:px-4">
    <button
      type="button"
      class="icon-btn"
      :aria-label="`${STEPS[mode]} trước`"
      @click="day = stepDay(day, mode, -1)"
    >
      <ChevronLeft class="h-5 w-5" />
    </button>
    <button
      type="button"
      class="icon-btn"
      :aria-label="`${STEPS[mode]} sau`"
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
        { id: 'day', label: 'Ngày' },
      ]"
      label="Kiểu lịch"
      class="shrink-0 max-lg:mt-1 max-lg:w-full lg:ml-1 lg:w-56"
    />
  </div>

  <!-- Đơn chưa có giờ, cầm kéo thẳng vào ô giờ -->
  <div
    v-if="waiting.length && mode !== 'month'"
    class="flex shrink-0 items-center gap-1.5 overflow-x-auto px-3 pb-2.5 lg:px-4"
    aria-label="Đơn chưa xếp lịch"
  >
    <span class="shrink-0 pr-1 text-[13px] text-[#93a3b4]"
      >Chưa xếp lịch <b class="text-white tabular-nums">{{ waiting.length }}</b></span
    >
    <button
      v-for="o in waiting"
      :key="o.id"
      type="button"
      :data-order="o.id"
      :draggable="canDrag"
      class="max-w-52 shrink-0 rounded-xl bg-[#24384c] px-3 py-1.5 text-left text-xs text-white transition select-none [-webkit-touch-callout:none] hover:brightness-110"
      :class="[
        moving === o.id ? 'opacity-50' : '',
        canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
      ]"
      @dragstart="onDrag($event, o)"
      @dragend="over = ''"
      @touchstart.passive="onTouch($event, o.id)"
      @click="emit('pick', o.id, dayStart(day))"
    >
      <span class="block truncate text-[13px] font-semibold">{{ orderTitle(o) }}</span>
      <span class="block truncate opacity-85">{{ o.customerName }}</span>
    </button>
  </div>

  <div
    v-if="mode === 'month' || mode === 'day'"
    class="flex min-h-0 flex-col px-2 lg:px-4"
    :class="!layout.isDesktop || mode === 'day' ? 'shrink-0 pb-2' : 'flex-1 overflow-y-auto pb-4'"
  >
    <div class="grid shrink-0 grid-cols-7 pb-1.5 text-center text-xs font-semibold text-[#93a3b4]">
      <span v-for="w in WEEKDAYS" :key="w">{{ w }}</span>
    </div>
    <div
      class="grid grid-cols-7 gap-1 lg:gap-1.5"
      :class="mode === 'month' ? 'lg:min-h-0 lg:flex-1 lg:auto-rows-[minmax(112px,1fr)]' : ''"
    >
      <template v-if="layout.isDesktop && mode === 'month'">
        <section
          v-for="d in days"
          :key="d"
          :data-day="new Date(d).getDate()"
          :aria-label="`${dayName(d)}, ${on(d).length} đơn`"
          class="group flex min-w-0 flex-col gap-1 rounded-xl bg-[#17212b] p-1.5 transition"
          :class="[
            over === String(d)
              ? 'ring-2 ring-(--chat-accent)'
              : d === today
                ? 'ring-1 ring-(--chat-tick)'
                : '',
            new Date(d).getMonth() !== new Date(day).getMonth() ? 'opacity-50' : '',
          ]"
          @dragover.prevent="over = String(d)"
          @dragleave.self="over = ''"
          @drop.prevent="onDrop($event, String(d))"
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
            v-for="o in on(d).slice(0, MOST)"
            :key="o.id"
            type="button"
            :draggable="canDrag && isRunning(o)"
            class="w-full shrink-0 cursor-pointer rounded-lg px-2 py-1 text-left text-xs transition hover:brightness-110"
            :class="[tone(o), moving === o.id ? 'opacity-50' : '']"
            :title="`${clockOf(o.deliverAt!)} ${orderTitle(o)}, ${o.customerName}`"
            @dragstart="onDrag($event, o)"
            @dragend="over = ''"
            @click="emit('pick', o.id)"
          >
            <span class="flex min-w-0 items-center gap-1">
              <Check v-if="!isRunning(o)" class="h-3 w-3 shrink-0" />
              <b class="shrink-0 font-semibold tabular-nums">{{ clockOf(o.deliverAt!) }}</b>
              <span class="truncate">{{ orderTitle(o) }}</span>
            </span>
          </button>
          <button
            v-if="on(d).length > MOST"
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
          v-for="d in strip"
          :key="d"
          type="button"
          :data-drop="d"
          :data-day="new Date(d).getDate()"
          :aria-label="`${dayName(d)}, ${on(d).length} đơn`"
          :aria-pressed="d === dayStart(day)"
          class="flex h-12 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl text-sm tabular-nums"
          :class="[
            d === dayStart(day) ? 'bg-(--chat-main) font-bold text-white' : 'bg-[#0e1621]',
            over === String(d)
              ? 'ring-2 ring-(--chat-tick)'
              : d === today && d !== dayStart(day)
                ? 'ring-1 ring-(--chat-tick)'
                : '',
            mode === 'month' && new Date(d).getMonth() !== new Date(day).getMonth()
              ? 'opacity-45'
              : '',
          ]"
          @click="day = d"
          @dragover.prevent="over = String(d)"
          @dragleave.self="over = ''"
          @drop.prevent="onDrop($event, String(d))"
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
    <p
      v-if="layout.isDesktop && mode === 'month'"
      class="shrink-0 pt-2.5 text-[13px] text-[#7f8fa0]"
    >
      Kéo đơn ở danh sách bên trái vào ngày muốn giao. Kéo đơn trong lịch sang ngày khác để đổi
      ngày.
    </p>
  </div>

  <div v-if="mode !== 'month'" class="flex min-h-0 flex-1 flex-col px-2 pb-2 lg:px-4 lg:pb-3">
    <OrderHours
      :days="days"
      :now="now"
      :on="on"
      :tone="tone"
      :over="over"
      :moving="moving"
      :can-drag="canDrag"
      @over="over = $event"
      @drop="onDrop"
      @lift="onDrag"
      @touch="onTouch"
      @pick="emit('pick', $event)"
      @add="add"
      @day="zoom"
    />
    <p class="shrink-0 pt-2 text-[13px] text-[#7f8fa0]">
      {{
        layout.isDesktop
          ? 'Kéo đơn vào ô giờ muốn giao. Thả vào tên ngày ở trên thì đổi ngày, giữ nguyên giờ.'
          : 'Giữ tay vào đơn rồi kéo tới ô giờ. Thả vào ngày ở trên là đổi ngày.'
      }}
    </p>
  </div>

  <section
    v-if="!layout.isDesktop && mode === 'month'"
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
      class="flex w-full cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 text-left select-none [-webkit-touch-callout:none]"
      :class="[tone(o), moving === o.id ? 'opacity-50' : '']"
      @touchstart.passive="isRunning(o) && onTouch($event, o.id)"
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
    :title="`Giao đơn nào ${hour === undefined ? '' : `lúc ${hour} giờ `}${dayInText(slot)}?`"
    :rows="rows"
    @pick="pick"
    @close="picking = false"
  />
</template>
