<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { Check, Plus } from 'lucide-vue-next';
import { useLayoutStore } from '@/stores/layout';
import type { OrderDoc } from '@/stores/orders';
import { clockOf, dayName, dayStart, isRunning, orderTitle, WEEKDAYS } from '@/utils/orderCalendar';

/** Lịch chia cột ngày, hàng giờ. Một ngày thì cột rộng, bảy ngày thì mỗi ngày một cột. */
const props = defineProps<{
  days: number[];
  now: number;
  on: (day: number) => OrderDoc[];
  tone: (o: OrderDoc) => string;
  /** Ô đang được kéo tới: "ngày" hoặc "ngày-giờ" */
  over: string;
  /** Đơn đang gửi giờ mới sang điện thoại */
  moving: string;
  canDrag: boolean;
}>();
const emit = defineEmits<{
  over: [key: string];
  drop: [e: DragEvent, key: string];
  lift: [e: DragEvent, o: OrderDoc];
  touch: [e: TouchEvent, id: string];
  pick: [id: string];
  add: [day: number, hour: number];
  day: [at: number];
}>();
const layout = useLayoutStore();

const week = computed(() => props.days.length > 1);
const today = computed(() => dayStart(props.now));
const thisHour = computed(() => new Date(props.now).getHours());
const hourOf = (o: OrderDoc): number => new Date(o.deliverAt!).getHours();
const two = (n: number): string => String(n).padStart(2, '0');

/** Giờ khuya ít ai giao nên gấp lại, có đơn thì vẫn hiện */
const EARLY = 6;
const LATE = 21;
const allHours = ref(false);
const hours = computed(() => {
  const used = props.days.flatMap((d) => props.on(d).map(hourOf));
  const from = allHours.value ? 0 : Math.min(EARLY, ...used);
  const to = allHours.value ? 23 : Math.max(LATE, ...used);
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
});
const cells = computed(() => {
  const map = new Map<string, OrderDoc[]>();
  for (const d of props.days) {
    for (const o of props.on(d)) {
      const key = `${d}-${hourOf(o)}`;
      map.set(key, [...(map.get(key) || []), o]);
    }
  }
  return map;
});
const gone = (d: number, h: number): boolean =>
  d < today.value || (d === today.value && h < thisHour.value);
const columns = computed(() => {
  const width = week.value ? (layout.isDesktop ? 104 : 128) : 0;
  return `52px repeat(${props.days.length}, minmax(${width}px, 1fr))`;
});
const weekday = (d: number): string => WEEKDAYS[(new Date(d).getDay() + 6) % 7]!;

const box = ref<HTMLElement | null>(null);
/** Mở ra thấy ngay giờ hiện tại hoặc đơn sắp giao sớm nhất trong ngày */
async function reveal(): Promise<void> {
  await nextTick();
  const el = box.value;
  if (!el) return;
  const coming = props.days
    .flatMap(props.on)
    .filter((o) => o.deliverAt! >= props.now)
    .map(hourOf);
  if (props.days.includes(today.value)) coming.push(thisHour.value);
  const hour = coming.length ? Math.min(...coming) : 8;
  const row = el.querySelector<HTMLElement>(`[data-hour="${Math.max(hour - 1, hours.value[0]!)}"]`);
  const head = el.querySelector<HTMLElement>('[data-head]');
  if (row) el.scrollTop = row.offsetTop - (head?.offsetHeight || 0);
  const col = el.querySelector<HTMLElement>(`[data-head="${today.value}"]`);
  el.scrollLeft = col ? col.offsetLeft - 52 : 0;
}
onMounted(reveal);
watch(() => props.days.join(), reveal);
</script>

<template>
  <div
    ref="box"
    data-drag-scroll
    class="relative min-h-0 flex-1 overflow-auto rounded-2xl bg-[#17212b]"
  >
    <div class="grid min-w-full" :style="{ gridTemplateColumns: columns }">
      <template v-if="week">
        <div class="sticky top-0 left-0 z-20 bg-[#17212b]" />
        <button
          v-for="d in days"
          :key="d"
          type="button"
          :data-head="d"
          :data-drop="d"
          class="sticky top-0 z-10 flex h-12 cursor-pointer items-center justify-center gap-1.5 bg-[#17212b] text-[13px] hover:bg-[#1f2c3a]"
          :class="over === String(d) ? 'ring-2 ring-(--chat-accent) ring-inset' : ''"
          :title="`Xem riêng ${dayName(d)}`"
          :aria-label="`${dayName(d)}, ${on(d).length} đơn, xem riêng ngày này`"
          @click="emit('day', d)"
          @dragover.prevent="emit('over', String(d))"
          @dragleave.self="emit('over', '')"
          @drop.prevent="emit('drop', $event, String(d))"
        >
          <span class="text-[#93a3b4]">{{ weekday(d) }}</span>
          <b
            class="flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-[15px] tabular-nums"
            :class="d === today ? 'bg-(--chat-main) text-white' : 'text-white'"
            >{{ new Date(d).getDate() }}</b
          >
          <span v-if="on(d).length" class="text-xs text-[#93a3b4] tabular-nums"
            >{{ on(d).length }} đơn</span
          >
        </button>
      </template>

      <template v-for="h in hours" :key="h">
        <div
          :data-hour="h"
          class="sticky left-0 z-5 border-t border-white/7 bg-[#17212b] pt-1.5 pr-2 text-right text-xs tabular-nums"
          :class="
            days.includes(today) && h === thisHour
              ? 'font-bold text-(--chat-tick)'
              : 'text-[#93a3b4]'
          "
        >
          {{ two(h) }}:00
        </div>
        <div
          v-for="d in days"
          :key="d"
          :data-drop="`${d}-${h}`"
          class="group relative min-h-14 min-w-0 gap-1 border-t border-l border-white/7 p-1"
          :class="[
            week ? 'flex flex-col' : 'grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))]',
            over === `${d}-${h}`
              ? 'bg-(--chat-accent)/30 ring-2 ring-(--chat-accent) ring-inset'
              : gone(d, h)
                ? 'bg-[#0e1621]/45'
                : d === today && h === thisHour
                  ? 'bg-(--chat-accent)/14'
                  : '',
          ]"
          @dragover.prevent="emit('over', `${d}-${h}`)"
          @dragleave.self="emit('over', '')"
          @drop.prevent="emit('drop', $event, `${d}-${h}`)"
        >
          <button
            v-if="!gone(d, h)"
            type="button"
            class="absolute inset-0 flex cursor-pointer items-end justify-end p-1.5 text-[#93a3b4]"
            :tabindex="week ? -1 : 0"
            :aria-label="`Xếp đơn vào ${h} giờ ${dayName(d)}`"
            @click="emit('add', d, h)"
          >
            <Plus class="h-4 w-4 opacity-0 transition group-hover:opacity-100" />
          </button>
          <button
            v-for="o in cells.get(`${d}-${h}`)"
            :key="o.id"
            type="button"
            :data-order="o.id"
            :draggable="canDrag && isRunning(o)"
            class="relative z-1 min-w-0 self-start rounded-lg px-2 py-1.5 text-left text-xs transition select-none [-webkit-touch-callout:none] hover:brightness-110"
            :class="[
              tone(o),
              moving === o.id ? 'opacity-50' : '',
              week ? 'w-full' : '',
              canDrag && isRunning(o) ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
            ]"
            :title="`${clockOf(o.deliverAt!)} ${orderTitle(o)}, ${o.customerName}`"
            @dragstart="emit('lift', $event, o)"
            @dragend="emit('over', '')"
            @touchstart.passive="isRunning(o) && emit('touch', $event, o.id)"
            @click="emit('pick', o.id)"
          >
            <span class="flex items-center gap-1">
              <Check v-if="!isRunning(o)" class="h-3 w-3 shrink-0" aria-label="Đã giao" />
              <b class="shrink-0 tabular-nums">{{ clockOf(o.deliverAt!) }}</b>
              <span class="truncate opacity-85">{{ o.customerName }}</span>
            </span>
            <span class="line-clamp-2 text-[13px] leading-[18px] font-semibold break-words">{{
              orderTitle(o)
            }}</span>
            <span v-if="!week && o.address" class="block truncate opacity-85">{{ o.address }}</span>
          </button>
        </div>
      </template>
    </div>
    <button
      v-if="!allHours && hours.length < 24"
      type="button"
      class="sticky left-0 h-11 w-full cursor-pointer border-t border-white/7 text-[13px] text-(--chat-tick) hover:bg-white/5"
      @click="allHours = true"
    >
      Hiện cả giờ khuya
    </button>
  </div>
</template>
