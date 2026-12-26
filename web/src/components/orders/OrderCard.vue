<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Bot, Check, Loader2, MessageCircle, RotateCcw, Send, Trash2, X } from 'lucide-vue-next';
import { useConfirmStore } from '@/stores/confirm';
import { orderConvId, useOrdersStore, type OrderAction, type OrderDoc } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import { CRM_PLATFORM_NAMES, crmChatRoute } from '@/utils/crmTarget';
import { ORDER_STATUS } from '@/utils/orderStatus';
import { formatRelativeTime } from '@/utils/time';

const props = defineProps<{ order: OrderDoc; highlight?: boolean }>();
const store = useOrdersStore();
const toast = useToastStore();
const confirm = useConfirmStore();
const router = useRouter();

const FIELDS = [
  { key: 'item', label: 'Món', wide: false },
  { key: 'quantity', label: 'Số lượng', wide: false },
  { key: 'phone', label: 'SĐT nhận hàng', wide: false },
  { key: 'price', label: 'Giá báo khách', wide: false },
  { key: 'address', label: 'Địa chỉ giao', wide: true },
  { key: 'note', label: 'Ghi chú riêng, khách không thấy', wide: true },
] as const;
type Field = (typeof FIELDS)[number]['key'];
const read = (o: OrderDoc) =>
  Object.fromEntries(FIELDS.map((f) => [f.key, o[f.key]])) as Record<Field, string>;

const form = reactive(read(props.order));
const base = ref(read(props.order));
// Bot điền thêm thông tin thì hiện ra, nhưng không đè ô mình đang sửa dở
watch(
  () => props.order,
  (o) => {
    const fresh = read(o);
    for (const { key } of FIELDS) if (form[key] === base.value[key]) form[key] = fresh[key];
    base.value = fresh;
  }
);
const dirty = computed(() => FIELDS.some((f) => form[f.key] !== base.value[f.key]));

const supplierId = ref(props.order.supplierId);
watch(() => props.order.supplierId, (id) => (supplierId.value = id));
const suppliers = computed(() => store.config?.suppliers || []);
const supplier = computed(
  () => suppliers.value.find((s) => s.id === supplierId.value) || (suppliers.value.length === 1 ? suppliers.value[0] : null)
);
/** Chỉ gửi món và số lượng cho NCC, không kèm thông tin khách */
const question = computed(() =>
  (supplier.value?.template || 'Còn {item} không ạ? Mình cần {quantity}.')
    .replace(/\{item\}/g, form.item || 'hàng')
    .replace(/\{quantity\}/g, form.quantity || '(chưa rõ số lượng)')
);

const status = computed(() => {
  const o = props.order;
  if (o.status === 'draft' && o.step) return { label: 'Bot đang hỏi khách', cls: 'bg-sky-500/15 text-sky-300' };
  if (o.status === 'asking' && o.remindedAt) return { label: 'NCC lâu chưa trả lời', cls: 'bg-rose-500/15 text-rose-300' };
  return ORDER_STATUS[o.status];
});
const platformName = computed(() => CRM_PLATFORM_NAMES[props.order.platform || 'telegram']);

const busy = ref(false);
const reply = ref<{ action: 'in_stock' | 'out'; text: string } | null>(null);

async function run(fn: () => Promise<unknown>, done = ''): Promise<boolean> {
  if (busy.value) return false;
  busy.value = true;
  try {
    await fn();
    if (done) toast.success(done);
    return true;
  } catch (err) {
    toast.error((err as Error).message);
    return false;
  } finally {
    busy.value = false;
  }
}

const persist = () => store.saveOrder({ id: props.order.id, ...form });
const save = () => run(persist, 'Đã lưu đơn');
const act = (action: OrderAction, done: string) =>
  run(async () => {
    if (dirty.value) await persist();
    await store.act(props.order.id, action);
  }, done);

/** Gọi ngay lúc bấm link: chép xong thì trình duyệt tự mở khung chat NCC */
function askSupplier(): void {
  const id = supplier.value?.id || '';
  navigator.clipboard
    .writeText(question.value)
    .then(() => toast.success('Đã chép câu hỏi, dán vào khung chat NCC rồi gửi'))
    .catch(() => toast.error('Không chép được, hãy bôi đen câu hỏi rồi chép tay'));
  void run(async () => {
    if (dirty.value) await persist();
    await store.act(props.order.id, 'asked', { supplierId: id });
  });
}

function startReply(action: 'in_stock' | 'out'): void {
  const item = form.item || 'món này';
  const text =
    action === 'out'
      ? `Dạ ${item} hiện bên mình hết hàng rồi ạ. Bạn cần món khác cứ nhắn mình nhé.`
      : [
          `Dạ ${item} còn hàng ạ.`,
          form.quantity ? `Số lượng: ${form.quantity}` : '',
          form.price ? `Tổng tiền: ${form.price}` : '',
          form.address ? `Giao tới: ${form.address}` : '',
          'Bạn xác nhận giúp mình để mình chốt đơn nhé.',
        ]
          .filter(Boolean)
          .join('\n');
  reply.value = { action, text };
}

async function sendReply(): Promise<void> {
  const r = reply.value;
  if (!r || !r.text.trim()) return;
  const ok = await run(async () => {
    if (dirty.value) await persist();
    await store.act(props.order.id, r.action, { message: r.text, price: form.price });
  }, `Đã nhắn ${props.order.customerName}`);
  if (ok) reply.value = null;
}

async function remove(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xóa đơn này?',
    message: `Đơn của ${props.order.customerName} sẽ mất hẳn, không lấy lại được.`,
    confirmText: 'Xóa đơn',
    cancelText: 'Giữ lại',
    variant: 'danger',
  });
  if (ok) await run(() => store.remove(props.order.id), 'Đã xóa đơn');
}

const openChat = () =>
  void router.push(crmChatRoute({ ...props.order, convId: orderConvId(props.order) }));

const btn =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50';
const ghost = `${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`;
const input =
  'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-sky-500 lg:text-sm';
</script>

<template>
  <article
    class="space-y-3 rounded-2xl border bg-slate-900/70 p-3.5"
    :class="highlight ? 'border-sky-500' : 'border-slate-800'"
  >
    <header class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <p class="truncate text-sm font-semibold text-white">{{ order.customerName }}</p>
        <p class="flex items-center gap-1 text-xs text-slate-400">
          <Bot v-if="order.source === 'bot'" class="h-3.5 w-3.5 shrink-0" aria-label="Bot tạo" />
          <span class="truncate">{{ platformName }}, nick {{ order.accountNick }}, {{ formatRelativeTime(order.updatedAt) }}</span>
        </p>
      </div>
      <span class="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold" :class="status.cls">{{ status.label }}</span>
    </header>

    <div class="grid grid-cols-2 gap-2">
      <label v-for="f in FIELDS" :key="f.key" class="space-y-1 text-xs text-slate-400" :class="f.wide ? 'col-span-2' : ''">
        {{ f.label }}
        <input v-model="form[f.key]" type="text" :class="input" />
      </label>
    </div>
    <button v-if="dirty" type="button" :disabled="busy" :class="[btn, 'bg-sky-500 text-white hover:bg-sky-400']" @click="save">
      Lưu thay đổi
    </button>

    <form v-if="reply" class="space-y-2 rounded-xl bg-slate-950/70 p-3" @submit.prevent="sendReply">
      <label class="block space-y-1 text-xs text-slate-400">
        Tin sẽ gửi khách trên {{ platformName }}
        <textarea data-spin="one" v-model="reply.text" rows="5" :class="input" />
      </label>
      <p v-if="reply.action === 'in_stock' && !form.price" class="text-xs text-amber-300">Bạn chưa điền giá báo khách.</p>
      <div class="flex flex-wrap gap-2">
        <button type="submit" :disabled="busy || !reply.text.trim()" :class="[btn, 'bg-emerald-600 text-white hover:bg-emerald-500']">
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /><Send v-else class="h-4 w-4" />Gửi khách
        </button>
        <button type="button" :class="ghost" @click="reply = null">Khoan gửi</button>
      </div>
    </form>

    <template v-else-if="['draft', 'asking', 'offered'].includes(order.status)">
      <div v-if="order.status !== 'offered'" class="space-y-2 rounded-xl bg-slate-950/70 p-3">
        <select v-if="suppliers.length > 1" v-model="supplierId" aria-label="Chọn nhà cung cấp" :class="input">
          <option value="" disabled>Chọn nhà cung cấp</option>
          <option v-for="s in suppliers" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
        <p class="text-sm break-words text-slate-200 select-all">{{ question }}</p>
        <a
          v-if="supplier?.link"
          :href="supplier.link"
          target="_blank"
          rel="noopener noreferrer"
          :class="[btn, 'w-full bg-blue-600 text-white hover:bg-blue-500']"
          @click="askSupplier"
        >
          <MessageCircle class="h-4 w-4" />Chép và hỏi {{ supplier.name }}
        </a>
        <button
          v-else-if="supplier"
          type="button"
          :disabled="busy"
          :class="[btn, 'w-full bg-blue-600 text-white hover:bg-blue-500']"
          @click="askSupplier"
        >
          Chép câu hỏi cho {{ supplier.name }}
        </button>
        <p v-else class="text-xs text-slate-400">
          {{ suppliers.length ? 'Chọn nhà cung cấp để hỏi.' : 'Chưa có nhà cung cấp nào, thêm ở mục Cài đặt đơn.' }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          v-if="order.status === 'offered'"
          type="button"
          :disabled="busy"
          :class="[btn, 'bg-emerald-600 text-white hover:bg-emerald-500']"
          @click="act('confirm', 'Đã chốt đơn')"
        >
          <Check class="h-4 w-4" />Khách đã chốt
        </button>
        <button type="button" :class="order.status === 'offered' ? ghost : [btn, 'bg-emerald-600 text-white hover:bg-emerald-500']" @click="startReply('in_stock')">
          {{ order.status === 'offered' ? 'Báo giá lại' : 'Còn hàng' }}
        </button>
        <button type="button" :class="ghost" @click="startReply('out')">Hết hàng</button>
      </div>
    </template>

    <button
      v-else-if="order.status === 'confirmed'"
      type="button"
      :disabled="busy"
      :class="[btn, 'bg-emerald-600 text-white hover:bg-emerald-500']"
      @click="act('deliver', 'Đã ghi là đã giao')"
    >
      <Check class="h-4 w-4" />Đã giao cho khách
    </button>

    <footer class="flex flex-wrap items-center gap-x-1 border-t border-slate-800 pt-2 text-slate-300">
      <button type="button" :class="[btn, 'px-2.5 hover:bg-slate-800']" @click="openChat"><MessageCircle class="h-4 w-4" />Mở chat</button>
      <button
        v-if="['draft', 'asking', 'offered'].includes(order.status)"
        type="button"
        :disabled="busy"
        :class="[btn, 'px-2.5 hover:bg-slate-800']"
        @click="act('cancel', 'Đã hủy đơn')"
      >
        <X class="h-4 w-4" />Hủy đơn
      </button>
      <button v-else type="button" :disabled="busy" :class="[btn, 'px-2.5 hover:bg-slate-800']" @click="act('reopen', 'Đã mở lại đơn')">
        <RotateCcw class="h-4 w-4" />Mở lại
      </button>
      <button type="button" :disabled="busy" :class="[btn, 'ml-auto px-2.5 text-rose-300 hover:bg-slate-800']" aria-label="Xóa đơn" @click="remove">
        <Trash2 class="h-4 w-4" />
      </button>
    </footer>
  </article>
</template>
