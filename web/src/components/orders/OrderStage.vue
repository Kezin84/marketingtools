<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  CalendarClock,
  Check,
  Inbox,
  Loader2,
  MessageCircle,
  Pencil,
  RotateCcw,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PageHead from '@/components/page/PageHead.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import StageBubble from '@/components/page/StageBubble.vue';
import { useConfirmStore } from '@/stores/confirm';
import {
  ORDER_OPEN,
  orderConvId,
  useOrdersStore,
  type OrderAction,
  type OrderDoc,
} from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import { readChatLink } from '@/utils/chatLink';
import { CRM_PLATFORM_NAMES, crmChatRoute, crmTabOf } from '@/utils/crmTarget';
import type { MoreItem } from '@/utils/moreMenu';
import { isLate, isRunning, whenText } from '@/utils/orderCalendar';
import { ORDER_STATUS, orderState } from '@/utils/orderStatus';
import { formatRelativeTime } from '@/utils/time';

/** Một đơn, hiện như cuộc trò chuyện: khách hỏi gì, mình hỏi nguồn câu gì, báo khách câu gì. */
const props = defineProps<{ order: OrderDoc; edit?: boolean }>();
const emit = defineEmits<{ back: []; settings: []; when: [] }>();
const store = useOrdersStore();
const toast = useToastStore();
const confirm = useConfirmStore();
const router = useRouter();

const FIELDS = [
  { key: 'item', label: 'Món' },
  { key: 'quantity', label: 'Số lượng' },
  { key: 'price', label: 'Giá báo khách' },
  { key: 'phone', label: 'Số điện thoại nhận hàng' },
  { key: 'address', label: 'Địa chỉ giao' },
  { key: 'note', label: 'Ghi chú riêng, khách không thấy' },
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
const editing = ref(props.edit);

const supplierId = ref(props.order.supplierId);
watch(
  () => props.order.supplierId,
  (id) => (supplierId.value = id)
);
const suppliers = computed(() => store.config?.suppliers || []);
const supplier = computed(
  () =>
    suppliers.value.find((s) => s.id === supplierId.value) ||
    (suppliers.value.length === 1 ? suppliers.value[0] : null)
);
/** Đã hỏi một nguồn rồi, đang soạn câu hỏi cho nguồn khác */
const again = ref(false);
const askingNow = computed(() => props.order.status === 'draft' || again.value);
/** Chỉ gửi món và số lượng cho nguồn, không kèm thông tin khách */
const question = computed(() =>
  (supplier.value?.template || 'Còn {item} không ạ? Mình cần {quantity}.')
    .replace(/\{item\}/g, form.item || 'hàng')
    .replace(/\{quantity\}/g, form.quantity || '(chưa rõ số lượng)')
);

const isOpen = computed(() => ORDER_OPEN.includes(props.order.status));
const state = computed(() => orderState(props.order));
const platform = computed(() => crmTabOf(orderConvId(props.order)));
const title = computed(
  () => [form.item, form.quantity].filter(Boolean).join(', ') || 'Chưa rõ khách cần gì'
);

const STEPS = ['Hỏi hàng', 'Báo khách', 'Khách chốt', 'Giao hàng'];
/** Bước đang làm, 0 tới 3. 4 là xong hết, -1 là đơn đã dừng */
const at = computed(
  () =>
    ({ draft: 0, asking: 1, offered: 2, confirmed: 3, delivered: 4, out: -1, cancelled: -1 })[
      props.order.status
    ]
);
const hint = computed(() => {
  switch (props.order.status) {
    case 'draft':
      if (props.order.step) return 'Bot đang hỏi khách thêm thông tin';
      if (!suppliers.value.length) return 'Chưa có nguồn hàng nào';
      return supplier.value ? '' : 'Chọn nguồn hàng để hỏi';
    case 'asking':
      return again.value ? '' : 'Nguồn trả lời rồi thì bấm Còn hàng hoặc Hết hàng';
    case 'offered':
      return 'Đang chờ khách trả lời';
    case 'confirmed':
      return 'Giao xong thì bấm Đã giao';
    default:
      return '';
  }
});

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
async function save(): Promise<void> {
  if (await run(persist, 'Đã lưu đơn')) editing.value = false;
}
const act = (action: OrderAction, done: string) =>
  run(async () => {
    if (dirty.value) await persist();
    await store.act(props.order.id, action);
  }, done);

/** Gọi ngay lúc bấm link: chép xong thì trình duyệt tự mở khung chat với nguồn */
function askSupplier(): void {
  const id = supplier.value?.id || '';
  navigator.clipboard
    .writeText(question.value)
    .then(() => toast.success('Đã chép câu hỏi, dán vào khung chat với nguồn rồi gửi'))
    .catch(() => toast.error('Không chép được, hãy bôi đen câu hỏi rồi chép tay'));
  void run(async () => {
    if (dirty.value) await persist();
    await store.act(props.order.id, 'asked', { supplierId: id });
    again.value = false;
  });
}
function pickSupplier(id: string): void {
  supplierId.value = id;
  if (props.order.status === 'asking') again.value = true;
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
    title: 'Xoá đơn này?',
    message: `Đơn của ${props.order.customerName} sẽ mất hẳn, không lấy lại được.`,
    confirmText: 'Xoá đơn',
    cancelText: 'Giữ lại',
    variant: 'danger',
  });
  if (ok && (await run(() => store.remove(props.order.id), 'Đã xoá đơn'))) emit('back');
}
const openChat = (): void =>
  void router.push(crmChatRoute({ ...props.order, convId: orderConvId(props.order) }));

const menu = computed<MoreItem[]>(() => [
  { label: 'Sửa thông tin đơn', icon: Pencil, run: () => (editing.value = true) },
  ...(isRunning(props.order)
    ? [{ label: 'Chọn giờ giao', icon: CalendarClock, run: () => emit('when') }]
    : []),
  ...(isOpen.value
    ? []
    : [{ label: 'Mở lại đơn', icon: RotateCcw, run: () => void act('reopen', 'Đã mở lại đơn') }]),
  { label: 'Xoá đơn', icon: Trash2, run: () => void remove() },
]);
</script>

<template>
  <PageHead :title="title" back @back="emit('back')">
    <template #lead>
      <span class="relative block">
        <FacebookAvatar :name="order.customerName" size="rail" />
        <PlatformIcon
          :name="platform"
          class="absolute -right-1 -bottom-1 h-4.5 w-4.5 rounded-full ring-2 ring-[#17212b]"
        />
      </span>
    </template>
    <template #sub>
      <p class="truncate text-xs text-[#93a3b4]">
        {{ order.customerName }}, {{ CRM_PLATFORM_NAMES[order.platform || 'telegram'] }}, nick
        {{ order.accountNick }}
      </p>
    </template>
    <button type="button" class="pbtn" @click="openChat">
      <Inbox class="h-4 w-4" /> <span class="max-sm:hidden">Mở tin nhắn</span>
    </button>
    <MoreMenu :items="menu" />
  </PageHead>

  <ol
    class="grid shrink-0 grid-cols-4 gap-1.5 bg-[#17212b] px-3 py-2.5 lg:px-4"
    aria-label="Các bước"
  >
    <li
      v-for="(s, i) in STEPS"
      :key="s"
      :aria-current="at === i ? 'step' : undefined"
      class="flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-xl px-1 text-[13px] font-semibold max-lg:text-xs"
      :class="
        at === i
          ? 'bg-(--chat-main) text-white'
          : at > i
            ? 'bg-(--chat-own) text-white'
            : 'bg-[#0e1621] text-[#93a3b4]'
      "
    >
      <Check v-if="at > i" class="h-4 w-4 shrink-0" />
      <span class="truncate"
        ><span v-if="at <= i" class="max-lg:hidden">{{ i + 1 }}. </span>{{ s }}</span
      >
    </li>
  </ol>

  <ChatStage :note="at === -1 ? ORDER_STATUS[order.status].label : ''">
    <StageBubble
      side="other"
      press
      :name="`Khách, ${order.customerName}`"
      :time="formatRelativeTime(order.createdAt)"
      :tag="order.source === 'bot' ? 'bot ghi lại' : ''"
      title="Bấm để sửa thông tin đơn"
      @click="editing = true"
    >
      <template #avatar><FacebookAvatar :name="order.customerName" size="rail" /></template>
      <p class="break-words">{{ title }}</p>
      <p v-if="form.address" class="break-words text-[13.5px] text-slate-300">
        Giao tới: {{ form.address }}
      </p>
      <p v-if="order.deliverAt" class="text-[13.5px] text-slate-300">
        Hẹn giao: {{ whenText(order.deliverAt) }}
      </p>
      <p v-if="form.phone" class="text-[13.5px] text-slate-300">Số điện thoại: {{ form.phone }}</p>
      <p v-if="form.note" class="mt-1 text-[13.5px] break-words text-[#ffd685]">
        Ghi chú riêng: {{ form.note }}
      </p>
    </StageBubble>

    <StageBubble
      v-if="order.askedAt || askingNow"
      :name="
        supplier
          ? `${askingNow ? 'Sẽ hỏi' : 'Đã hỏi'} ${supplier.name}`
          : askingNow
            ? 'Câu hỏi nguồn hàng'
            : 'Đã hỏi nguồn hàng'
      "
      :time="askingNow ? '' : formatRelativeTime(order.askedAt)"
      :tag="askingNow ? 'chưa gửi' : ''"
      :on="askingNow"
    >
      <p class="break-words select-text">{{ question }}</p>
    </StageBubble>
    <span
      v-if="order.status === 'asking' && order.remindedAt"
      class="mx-auto rounded-full bg-[#a03434]/60 px-3 py-1 text-xs font-semibold text-[#ffd3cb]"
      >Nguồn lâu chưa trả lời, nên hỏi lại</span
    >

    <StageBubble v-if="reply" :name="`Sẽ nhắn ${order.customerName}`" tag="chưa gửi" on>
      <p class="break-words whitespace-pre-line">{{ reply.text }}</p>
    </StageBubble>
    <StageBubble
      v-else-if="['offered', 'confirmed', 'delivered'].includes(order.status)"
      name="Đã báo khách còn hàng"
      :tag="order.price ? `giá ${order.price}` : ''"
    >
      <p class="break-words">{{ title }}{{ form.price ? `, tổng ${form.price}` : '' }}</p>
    </StageBubble>
  </ChatStage>

  <form
    v-if="reply"
    class="shrink-0 space-y-2.5 bg-[#17212b] px-3 py-3 lg:px-4"
    @submit.prevent="sendReply"
  >
    <textarea
      v-model="reply.text"
      data-spin="one"
      rows="4"
      :aria-label="`Tin gửi ${order.customerName}`"
      class="field"
    />
    <p v-if="reply.action === 'in_stock' && !form.price" class="text-[13px] text-[#ffc857]">
      Anh chưa điền giá báo khách.
    </p>
    <div class="flex justify-end gap-2">
      <button type="button" class="pbtn" @click="reply = null">Khoan gửi</button>
      <button type="submit" class="pbtn is-main" :disabled="busy || !reply.text.trim()">
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" /> Gửi khách
      </button>
    </div>
  </form>

  <footer v-else class="shrink-0 space-y-2.5 bg-[#17212b] px-3 py-3 lg:px-4">
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="chip" @click="editing = true">
        {{ form.price ? `Giá báo khách ${form.price}` : 'Điền giá báo khách' }}
      </button>
      <button
        v-if="isRunning(order)"
        type="button"
        class="chip"
        :class="isLate(order, Date.now()) ? '!text-[#ffb4a8]' : ''"
        @click="emit('when')"
      >
        <CalendarClock class="h-4 w-4" />
        {{ order.deliverAt ? `Giao ${whenText(order.deliverAt)}` : 'Chọn giờ giao' }}
      </button>
      <span class="chip !cursor-default" :class="state.cls">{{ state.label }}</span>
      <span v-if="hint" class="ml-auto text-[13px] text-[#93a3b4]">{{ hint }}</span>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <template v-if="isOpen">
        <button
          type="button"
          class="pbtn is-bad"
          :disabled="busy"
          @click="act('cancel', 'Đã huỷ đơn')"
        >
          <X class="h-4 w-4" /> Huỷ đơn
        </button>
        <template v-if="order.status !== 'offered'">
          <ChipPop
            v-if="suppliers.length > 1"
            v-slot="{ close }"
            :label="
              supplier && askingNow
                ? supplier.name
                : order.askedAt
                  ? 'Hỏi nguồn khác'
                  : 'Chọn nguồn'
            "
            :icon="Users"
            title="Chọn nguồn hàng để hỏi"
          >
            <button
              v-for="s in suppliers"
              :key="s.id"
              type="button"
              class="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-3 text-left hover:bg-white/8"
              @click="
                pickSupplier(s.id);
                close();
              "
            >
              <span class="min-w-0 flex-1 truncate">{{ s.name }}</span>
              <Check v-if="supplier?.id === s.id" class="h-4 w-4 text-(--chat-tick)" />
            </button>
          </ChipPop>
          <button v-if="!suppliers.length" type="button" class="pbtn" @click="emit('settings')">
            Thêm nguồn hàng
          </button>
        </template>
        <div class="flex flex-wrap gap-2 max-lg:w-full max-lg:[&>*]:flex-1 lg:ml-auto">
          <button type="button" class="pbtn" :disabled="busy" @click="startReply('out')">
            Hết hàng
          </button>
          <button
            type="button"
            class="pbtn"
            :class="order.status === 'asking' && !again ? 'is-main' : ''"
            :disabled="busy"
            @click="startReply('in_stock')"
          >
            {{ order.status === 'offered' ? 'Báo giá lại' : 'Còn hàng' }}
          </button>
          <button
            v-if="order.status === 'offered'"
            type="button"
            class="pbtn is-main"
            :disabled="busy"
            @click="act('confirm', 'Đã chốt đơn')"
          >
            <Check class="h-4 w-4" /> Khách đã chốt
          </button>
          <template v-else-if="askingNow && supplier">
            <a
              v-if="supplier.link"
              :href="supplier.link"
              :data-in-app="readChatLink(supplier.link) ? '' : undefined"
              target="_blank"
              rel="noopener noreferrer"
              class="pbtn is-main"
              @click="askSupplier"
            >
              <MessageCircle class="h-4 w-4" /> Chép và hỏi {{ supplier.name }}
            </a>
            <button v-else type="button" class="pbtn is-main" :disabled="busy" @click="askSupplier">
              <MessageCircle class="h-4 w-4" /> Chép câu hỏi
            </button>
          </template>
        </div>
      </template>
      <template v-else>
        <button type="button" class="pbtn" :disabled="busy" @click="act('reopen', 'Đã mở lại đơn')">
          <RotateCcw class="h-4 w-4" /> Mở lại đơn
        </button>
        <button
          v-if="order.status === 'confirmed'"
          type="button"
          class="pbtn is-main ml-auto"
          :disabled="busy"
          @click="act('deliver', 'Đã ghi là đã giao')"
        >
          <Check class="h-4 w-4" /> Đã giao cho khách
        </button>
      </template>
    </div>
  </footer>

  <SidePanel
    v-if="editing"
    title="Thông tin đơn"
    :sub="order.customerName"
    @close="editing = false"
  >
    <form id="order-form" class="space-y-3.5" autocomplete="off" @submit.prevent="save">
      <label v-for="f in FIELDS" :key="f.key" class="block text-[13px] text-[#93a3b4]">
        {{ f.label }}
        <input v-model="form[f.key]" type="text" class="field mt-1.5" />
      </label>
    </form>
    <template #foot>
      <button
        type="submit"
        form="order-form"
        class="pbtn is-main w-full"
        :disabled="busy || !dirty"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> {{ dirty ? 'Lưu' : 'Đã lưu' }}
      </button>
    </template>
  </SidePanel>
</template>
