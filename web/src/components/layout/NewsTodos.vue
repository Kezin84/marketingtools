<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Check, Flag, Layers, ListTodo, Plus } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import TodoKindTag from '@/components/todo/TodoKindTag.vue';
import { useOrdersStore } from '@/stores/orders';
import { useTodosStore } from '@/stores/todos';
import { platformTabOf } from '@/utils/crmTarget';
import { isRunning } from '@/utils/orderCalendar';
import { sharedPath } from '@/utils/platform';
import { isTodoLate, todoPlace, todoTime } from '@/utils/todoLook';

/** Việc trễ và việc hôm nay trong bảng tin mới. Màn hẹp chỉ hiện vài việc đầu, bấm mới xem hết. */
const emit = defineEmits<{ close: [] }>();
const store = useTodosStore();
const orders = useOrdersStore();
const route = useRoute();
onMounted(() => void store.refresh());

const SHORT = 3;
const full = ref(false);
/** Lọc nhanh các đơn phải giao */
const pick = ref('all');
const onlyOrders = computed(() => pick.value === 'order');
const deliveries = computed(() => store.today.filter((i) => i.kind === 'don'));
const tabs = computed(() => [
  { id: 'all', label: 'Tất cả', count: store.today.length },
  { id: 'order', label: 'Đơn hàng', count: deliveries.value.length },
]);
const rows = computed(() =>
  (onlyOrders.value ? deliveries.value : store.today).map((item, i, all) => {
    const late = isTodoLate(item, store.now);
    const starts = !i || isTodoLate(all[i - 1]!, store.now) !== late;
    return { item, late, heading: starts ? (late ? 'Quá hạn' : 'Hôm nay') : '' };
  })
);
const others = computed(() =>
  onlyOrders.value
    ? orders.orders.filter(isRunning).length - deliveries.value.length
    : store.items.filter((i) => i.column !== 'done').length - store.today.length
);
const linkText = computed(() => {
  const page = onlyOrders.value ? 'Đơn hàng' : 'Việc cần làm';
  const rest = `Còn ${others.value} ${onlyOrders.value ? 'đơn' : 'việc'} khác`;
  return others.value > 0 ? `${rest}, mở trang ${page}` : `Mở trang ${page}`;
});
const empty = computed(() => {
  if (rows.value.length) return '';
  if (!store.ready && !store.loadError) return 'Đang tải';
  return (
    store.loadError ||
    (onlyOrders.value ? 'Hôm nay không có đơn nào phải giao' : 'Hôm nay không còn việc nào')
  );
});
</script>

<template>
  <section
    aria-label="Việc cần làm"
    class="flex min-h-0 shrink-0 flex-col overflow-hidden rounded-2xl bg-[#17212b]"
  >
    <header class="flex h-12 shrink-0 items-center gap-2.5 pr-1.5 pl-3.5">
      <ListTodo class="h-[22px] w-[22px] shrink-0 text-(--chat-tick)" />
      <h2 class="truncate text-[15px] font-bold text-white">Việc cần làm</h2>
      <span v-if="store.today.length" class="count">{{
        store.today.length > 99 ? '99+' : store.today.length
      }}</span>
      <button
        type="button"
        class="icon-btn ml-auto"
        title="Thêm việc"
        aria-label="Thêm việc"
        @click="store.add()"
      >
        <Plus class="h-5 w-5" />
      </button>
    </header>
    <SegTabs v-model="pick" :tabs="tabs" label="Lọc việc" class="mx-2.5 mb-1.5 shrink-0" />

    <p v-if="empty" class="flex-1 px-4 pt-1 pb-3 text-[13px] text-[#93a3b4]">{{ empty }}</p>
    <ul v-else class="min-h-0 flex-1 px-1.5 pb-1.5 @min-[1000px]:overflow-y-auto">
      <li
        v-for="(r, i) in rows"
        :key="r.item.key"
        :class="i >= SHORT && !full ? '@max-[1000px]:hidden' : ''"
      >
        <h3
          v-if="r.heading"
          class="px-2 pt-2 pb-1 text-[13px] font-semibold"
          :class="r.late ? 'text-[#ff9d8f]' : 'text-[#93a3b4]'"
        >
          {{ r.heading }}
        </h3>
        <div
          class="side-row relative flex items-center gap-1 pr-2.5"
          :class="store.moving === r.item.key ? 'opacity-50' : ''"
        >
          <button
            type="button"
            class="group z-1 flex h-14 w-11 shrink-0 cursor-pointer items-center justify-center"
            title="Đánh dấu xong"
            :aria-label="`Đánh dấu xong: ${r.item.title}`"
            @click="store.move(r.item, 'done')"
          >
            <span
              class="flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#7f8fa0] text-transparent transition group-hover:border-[#5fd38a] group-hover:text-[#5fd38a]"
            >
              <Check class="h-3.5 w-3.5" stroke-width="3" />
            </span>
          </button>
          <button
            type="button"
            class="min-w-0 flex-1 cursor-pointer py-2 text-left after:absolute after:inset-0"
            @click="store.open(r.item.key)"
          >
            <span class="flex items-baseline gap-2">
              <span
                class="line-clamp-2 min-w-0 flex-1 text-[14.5px] leading-5 font-semibold break-words text-white"
                >{{ r.item.title }}</span
              >
              <span
                class="shrink-0 text-[13px] font-semibold tabular-nums"
                :class="r.late ? 'text-[#ff9d8f]' : 'text-[#dbe4ec]'"
                >{{ todoTime(r.item.dueAt, store.now) }}</span
              >
            </span>
            <span class="mt-1 flex items-center gap-2 text-[13px] text-[#93a3b4]">
              <TodoKindTag :kind="r.item.kind" />
              <Flag
                v-if="r.item.todo?.urgent"
                class="h-3.5 w-3.5 shrink-0 text-[#ff9d8f]"
                aria-label="Gấp"
              />
              <span class="flex min-w-0 items-center gap-1.5">
                <PlatformIcon
                  v-if="r.item.platform"
                  :name="platformTabOf(r.item.platform)"
                  class="h-4 w-4 shrink-0"
                />
                <Layers v-else class="h-4 w-4 shrink-0" />
                <span class="truncate">{{ todoPlace(r.item) }}</span>
              </span>
            </span>
          </button>
        </div>
      </li>
    </ul>
    <p v-if="!empty && store.loadError" class="shrink-0 px-4 pb-2 text-[13px] text-[#ffd685]">
      {{ store.loadError }}
    </p>
    <button
      v-if="rows.length > SHORT && !full"
      type="button"
      class="h-11 shrink-0 cursor-pointer text-[13.5px] text-(--chat-tick) hover:bg-white/5 @min-[1000px]:hidden"
      @click="full = true"
    >
      Xem thêm {{ rows.length - SHORT }} {{ onlyOrders ? 'đơn' : 'việc' }}
    </button>
    <RouterLink
      :to="sharedPath(route.path, onlyOrders ? 'orders' : 'todos')"
      class="flex h-11 shrink-0 items-center justify-center border-t border-black/25 text-[13.5px] text-(--chat-tick) hover:bg-white/5"
      :class="rows.length > SHORT && !full ? '@max-[1000px]:hidden' : ''"
      @click="emit('close')"
      >{{ linkText }}</RouterLink
    >
  </section>
</template>
