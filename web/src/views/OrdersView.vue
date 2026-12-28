<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { CalendarDays, ClipboardList, Plus, SlidersHorizontal } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import OrderCalendar from '@/components/orders/OrderCalendar.vue';
import OrderSettings from '@/components/orders/OrderSettings.vue';
import OrderStage from '@/components/orders/OrderStage.vue';
import OrderWhen from '@/components/orders/OrderWhen.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useCrmStore } from '@/stores/crm';
import { useLayoutStore } from '@/stores/layout';
import { orderConvId, useOrdersStore, type OrderDoc } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import { CRM_PLATFORM_NAMES, crmPlatformOf, crmTabOf, customerName } from '@/utils/crmTarget';
import { foldText } from '@/utils/listChips';
import { useNoPlatformBar } from '@/utils/noPlatformBar';
import { dayStart, isRunning, orderTitle, whenText } from '@/utils/orderCalendar';
import { orderState } from '@/utils/orderStatus';
import { formatRelativeTime } from '@/utils/time';

const store = useOrdersStore();
const crm = useCrmStore();
const layout = useLayoutStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();
useNoPlatformBar();

onMounted(() => {
  void store.load();
  void crm.refreshState(Object.keys(crm.customers).length === 0);
});

const tab = ref('open');
const search = ref('');
const picked = ref('');
/** Điện thoại đang hiện phần chính */
const open = ref(false);
const settings = ref(false);
const calendar = ref(false);
const day = ref(dayStart(Date.now()));
const SPAN_KEY = 'orders-span';
const span = ref(localStorage.getItem(SPAN_KEY) || (layout.isDesktop ? 'week' : 'day'));
watch(span, (v) => localStorage.setItem(SPAN_KEY, v));

const lists = computed(() => ({
  // Đơn chưa giao xong nằm ở "Đang xử lý"
  open: store.orders.filter(isRunning),
  done: store.orders.filter((o) => !isRunning(o)),
}));
const tabs = computed(() => [
  { id: 'open', label: 'Đang xử lý', count: lists.value.open.length },
  { id: 'done', label: 'Đã xong', count: lists.value.done.length },
]);
const shown = computed(() => {
  const words = foldText(search.value).split(/\s+/).filter(Boolean);
  return (tab.value === 'done' ? lists.value.done : lists.value.open)
    .filter((o) => {
      const hay = foldText(`${o.customerName} ${o.item} ${o.phone} ${o.address} ${o.note}`);
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => b.createdAt - a.createdAt);
});
const order = computed(() => {
  const mine = store.orders.find((o) => o.id === picked.value);
  return mine || shown.value[0];
});
const sub = computed(() =>
  store.todoCount ? `${store.todoCount} đơn cần anh làm` : 'Không có đơn nào phải làm ngay'
);

function choose(id: string): void {
  picked.value = id;
  settings.value = false;
  calendar.value = false;
  open.value = true;
}
function openSettings(): void {
  settings.value = true;
  open.value = true;
}
function openCalendar(): void {
  settings.value = false;
  calendar.value = true;
  open.value = true;
}

/* Chọn giờ giao */
const timing = ref<{ id: string; day?: number } | null>(null);
const timed = computed(() => store.orders.find((o) => o.id === timing.value?.id));
function openTimed(id: string): void {
  timing.value = null;
  choose(id);
}
function onDrag(e: DragEvent, o: OrderDoc): void {
  e.dataTransfer?.setData('text/plain', o.id);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}
const rightText = (o: OrderDoc): string =>
  o.deliverAt && isRunning(o)
    ? `Giao ${whenText(o.deliverAt)}`
    : formatRelativeTime(o.updatedAt).replace(' trước', '');
function back(): void {
  open.value = false;
  settings.value = false;
  calendar.value = false;
}

// Bấm thông báo thì mở đúng đơn đó
watch(
  [() => route.query.id, () => store.orders.length],
  ([id]) => {
    if (typeof id !== 'string') return;
    const found = store.orders.find((o) => o.id === id);
    if (!found) return;
    tab.value = isRunning(found) ? 'open' : 'done';
    choose(id);
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

/* Tạo đơn: chọn khách đã có trong trang Khách hàng */
const adding = ref(false);
/** Đơn vừa tạo: mở sẵn phần điền thông tin */
const fresh = ref('');
const customers = computed(() =>
  Object.values(crm.customers)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((c) => ({
      id: c.convId,
      title: customerName(c),
      sub: [CRM_PLATFORM_NAMES[crmPlatformOf(c.convId)], c.phone, c.note]
        .filter(Boolean)
        .join(' · '),
    }))
);
function startAdd(): void {
  if (customers.value.length) adding.value = true;
  else toast.info('Chưa có khách nào. Mở cuộc trò chuyện, vào hồ sơ khách rồi bấm Tạo đơn.');
}
async function create(convId: string): Promise<void> {
  adding.value = false;
  const c = crm.customers[convId];
  if (!c) return;
  try {
    const made = await store.saveOrder({
      platform: crmPlatformOf(convId),
      accountId: c.accountId,
      chatId: c.chatId,
      customerName: customerName(c),
      phone: c.phone,
      address: c.address,
      item: '',
    });
    tab.value = 'open';
    fresh.value = made.id;
    choose(made.id);
    toast.success('Đã tạo đơn, điền món khách cần');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <PageColumns :open="open">
    <template #list>
      <ListPane
        v-model:search="search"
        title="Đơn hàng"
        :sub="sub"
        placeholder="Tìm khách, món hàng"
      >
        <template #actions>
          <NewsBell class="max-lg:hidden" />
          <button
            type="button"
            class="icon-btn"
            :class="calendar ? 'is-on' : ''"
            title="Lịch giao hàng"
            aria-label="Lịch giao hàng"
            @click="openCalendar"
          >
            <CalendarDays class="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            class="icon-btn"
            :class="settings ? 'is-on' : ''"
            title="Nguồn hàng và bot hỏi đơn"
            aria-label="Nguồn hàng và bot hỏi đơn"
            @click="openSettings"
          >
            <SlidersHorizontal class="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Tạo đơn"
            aria-label="Tạo đơn"
            @click="startAdd"
          >
            <Plus class="h-5 w-5" />
          </button>
        </template>
        <template #top>
          <SegTabs v-model="tab" :tabs="tabs" label="Lọc đơn" class="mx-3 mb-2.5" />
        </template>
        <p
          v-if="store.loadError"
          class="mx-1 mb-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
        >
          {{ store.loadError }}
        </p>
        <ListRow
          v-for="o in shown"
          :key="o.id"
          :title="orderTitle(o)"
          :right="rightText(o)"
          :on="layout.isDesktop && !settings && !calendar && order?.id === o.id"
          :draggable="calendar && layout.isDesktop && isRunning(o)"
          @dragstart="onDrag($event, o)"
          @click="choose(o.id)"
        >
          <template #lead>
            <span class="relative block">
              <FacebookAvatar :name="o.customerName" size="rail" />
              <PlatformIcon
                :name="crmTabOf(orderConvId(o))"
                class="absolute -right-1 -bottom-1 h-4.5 w-4.5 rounded-full ring-2 ring-(--row-bg)"
              />
            </span>
          </template>
          <template #sub>
            <span class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate text-[13px] text-(--dim)">{{
                o.customerName
              }}</span>
              <span
                class="side-chip shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                :class="orderState(o).cls"
                >{{ orderState(o).label }}</span
              >
            </span>
          </template>
        </ListRow>
        <p
          v-if="!shown.length && !store.loadError"
          class="px-4 py-10 text-center text-sm text-[#93a3b4]"
        >
          {{
            store.loading
              ? 'Đang tải đơn hàng...'
              : search
                ? 'Không có đơn nào khớp.'
                : tab === 'done'
                  ? 'Chưa có đơn nào xong.'
                  : 'Chưa có đơn nào.'
          }}
        </p>
      </ListPane>
    </template>

    <template v-if="settings">
      <PageHead title="Nguồn hàng và bot hỏi đơn" sub="Dùng chung cho mọi đơn" back @back="back">
        <button v-if="layout.isDesktop" type="button" class="pbtn" @click="back">Đóng</button>
      </PageHead>
      <OrderSettings />
    </template>
    <OrderCalendar
      v-else-if="calendar"
      v-model:day="day"
      v-model:span="span"
      @back="back"
      @pick="(id, on) => (timing = { id, day: on })"
    />
    <OrderStage
      v-else-if="order"
      :key="order.id"
      :order="order"
      :edit="fresh === order.id"
      @back="back"
      @settings="openSettings"
      @when="timing = { id: order.id }"
    />
    <div v-else class="m-auto max-w-sm space-y-2 p-6 text-center text-sm">
      <ClipboardList class="mx-auto h-10 w-10 text-[#42525f]" />
      <p class="font-semibold text-white">Chưa có đơn nào</p>
      <p class="text-[#93a3b4]">
        Bấm dấu cộng để tạo đơn cho khách đã lưu, hoặc mở cuộc trò chuyện, vào hồ sơ khách rồi bấm
        Tạo đơn.
      </p>
    </div>

    <OrderWhen
      v-if="timing && timed"
      :key="timed.id"
      :order="timed"
      :day="timing.day"
      :can-open="calendar"
      @close="timing = null"
      @open="openTimed(timed.id)"
    />
    <PickDialog
      v-if="adding"
      title="Tạo đơn cho khách nào?"
      :rows="customers"
      @pick="create"
      @close="adding = false"
    />
  </PageColumns>
</template>
