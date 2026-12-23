<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { RefreshCw } from 'lucide-vue-next';
import OrderCard from '@/components/orders/OrderCard.vue';
import OrderSettings from '@/components/orders/OrderSettings.vue';
import { ORDER_OPEN, useOrdersStore } from '@/stores/orders';

const store = useOrdersStore();
const route = useRoute();
const router = useRouter();

type Tab = 'open' | 'done' | 'settings';
const tab = ref<Tab>('open');
const focusId = ref('');
const open = computed(() => store.orders.filter((o) => ORDER_OPEN.includes(o.status)));
const done = computed(() => store.orders.filter((o) => !ORDER_OPEN.includes(o.status)));
const shown = computed(() => {
  const list = tab.value === 'done' ? done.value : open.value;
  return [...list].sort(
    (a, b) => Number(b.id === focusId.value) - Number(a.id === focusId.value) || b.createdAt - a.createdAt
  );
});
const tabs = computed(() => [
  { id: 'open' as const, label: `Đang xử lý (${open.value.length})` },
  { id: 'done' as const, label: 'Đã xong' },
  { id: 'settings' as const, label: 'Cài đặt đơn' },
]);

onMounted(() => void store.load());

// Bấm thông báo thì đưa đúng đơn đó lên đầu
watch(
  [() => route.query.id, () => store.orders.length],
  ([id]) => {
    if (typeof id !== 'string') return;
    const order = store.orders.find((o) => o.id === id);
    if (!order) return;
    focusId.value = id;
    tab.value = ORDER_OPEN.includes(order.status) ? 'open' : 'done';
    void router.replace({ path: route.path });
  },
  { immediate: true }
);
</script>

<template>
  <div class="h-full w-full overflow-y-auto bg-slate-950 p-3 text-sm text-slate-200 lg:p-5">
    <div class="mx-auto max-w-5xl space-y-3 pb-24 lg:pb-6">
      <div class="flex items-center justify-between">
        <h1 class="text-lg font-bold text-white">Đơn hàng</h1>
        <button type="button" class="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700 hover:bg-slate-800" aria-label="Tải lại đơn hàng" @click="store.load()">
          <RefreshCw class="h-4 w-4" :class="store.loading ? 'animate-spin' : ''" />
        </button>
      </div>
      <div class="grid grid-cols-3 gap-1 rounded-xl bg-slate-900 p-1 text-xs font-semibold">
        <button
          v-for="t in tabs"
          :key="t.id"
          type="button"
          class="rounded-lg py-2.5 transition"
          :class="tab === t.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'"
          :aria-pressed="tab === t.id"
          @click="tab = t.id"
        >
          {{ t.label }}
        </button>
      </div>
      <p v-if="store.loadError" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">{{ store.loadError }}</p>

      <OrderSettings v-if="tab === 'settings'" />
      <template v-else>
        <div class="grid items-start gap-3 lg:grid-cols-2">
          <OrderCard v-for="o in shown" :key="o.id" :order="o" :highlight="o.id === focusId" />
        </div>
        <p v-if="!shown.length && !store.loadError" class="py-12 text-center text-slate-400">
          <template v-if="store.loading">Đang tải đơn hàng...</template>
          <template v-else-if="tab === 'done'">Chưa có đơn nào xong.</template>
          <template v-else>Chưa có đơn nào. Mở chat với khách, vào hồ sơ khách rồi bấm Tạo đơn.</template>
        </p>
      </template>
    </div>
  </div>
</template>
