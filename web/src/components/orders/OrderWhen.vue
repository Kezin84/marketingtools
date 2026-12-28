<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useOrdersStore, type OrderDoc } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import { clockOf, dayStart, orderTitle, timeOnDay, whenText } from '@/utils/orderCalendar';
import { orderState } from '@/utils/orderStatus';
import { toLocalDateTimeInput } from '@/utils/time';

/** Bảng chọn giờ giao của một đơn. */
const props = defineProps<{
  order: OrderDoc;
  /** Ngày vừa bấm trên lịch, dùng khi đơn chưa có giờ */
  day?: number;
  /** Đang ở lịch thì có thêm nút mở đơn */
  canOpen?: boolean;
}>();
const emit = defineEmits<{ close: []; open: [] }>();
const store = useOrdersStore();
const toast = useToastStore();

const input = ref(
  toLocalDateTimeInput(
    new Date(props.order.deliverAt || timeOnDay(props.day || dayStart(Date.now(), 1)))
  )
);
const at = computed(() => (input.value ? new Date(input.value).getTime() : 0));

const DAYS = ['Hôm nay', 'Ngày mai', 'Ngày kia'].map((label, i) => ({
  label,
  start: dayStart(Date.now(), i),
}));
const HOURS = ['08:00', '09:00', '11:00', '14:00', '17:00', '19:00'];
const setDay = (start: number): void => {
  input.value = toLocalDateTimeInput(new Date(timeOnDay(start, at.value)));
};
const setHour = (hour: string): void => {
  const base = at.value || dayStart(Date.now(), 1);
  input.value = `${toLocalDateTimeInput(new Date(base)).slice(0, 10)}T${hour}`;
};

const busy = ref(false);
async function save(when: number): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await store.schedule(props.order.id, when);
    toast.success(when ? `Sẽ giao lúc ${whenText(when)}` : 'Đã bỏ đơn khỏi lịch');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SidePanel title="Giờ giao" :sub="orderTitle(order)" @close="emit('close')">
    <div class="space-y-4">
      <div class="space-y-1 rounded-xl bg-[#0e1621] p-3">
        <p class="font-semibold text-white">{{ order.customerName }}</p>
        <p v-if="order.phone" class="text-[#b7c4d1]">{{ order.phone }}</p>
        <p v-if="order.address" class="break-words text-[#b7c4d1]">{{ order.address }}</p>
        <p class="pt-1">
          <span
            class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
            :class="orderState(order).cls"
            >{{ orderState(order).label }}</span
          >
        </p>
      </div>
      <div class="space-y-2">
        <p class="text-[13px] text-[#93a3b4]">Ngày</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="d in DAYS"
            :key="d.label"
            type="button"
            class="chip"
            :class="at && dayStart(at) === d.start ? 'is-on' : ''"
            :aria-pressed="Boolean(at) && dayStart(at) === d.start"
            @click="setDay(d.start)"
          >
            {{ d.label }}
          </button>
        </div>
      </div>
      <div class="space-y-2">
        <p class="text-[13px] text-[#93a3b4]">Giờ</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="h in HOURS"
            :key="h"
            type="button"
            class="chip tabular-nums"
            :class="at && clockOf(at) === h ? 'is-on' : ''"
            :aria-pressed="Boolean(at) && clockOf(at) === h"
            @click="setHour(h)"
          >
            {{ h }}
          </button>
        </div>
      </div>
      <div class="space-y-2">
        <p class="text-[13px] text-[#93a3b4]">Hoặc tự chọn</p>
        <DateTimeInput24 v-model="input" class="field" />
      </div>
      <p v-if="at && at < Date.now()" class="text-[13px] text-[#ffc857]">Giờ này đã qua.</p>
    </div>
    <template #foot>
      <div class="flex flex-wrap gap-2 [&>*]:flex-1">
        <button v-if="canOpen" type="button" class="pbtn" @click="emit('open')">Mở đơn</button>
        <button
          v-if="order.deliverAt"
          type="button"
          class="pbtn is-bad"
          :disabled="busy"
          @click="save(0)"
        >
          Bỏ khỏi lịch
        </button>
        <button
          type="button"
          class="pbtn is-main"
          :disabled="busy || !at || at === order.deliverAt"
          @click="save(at)"
        >
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu giờ giao
        </button>
      </div>
    </template>
  </SidePanel>
</template>
