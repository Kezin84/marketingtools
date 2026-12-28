<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  AlarmClock,
  AtSign,
  Cake,
  Check,
  Copy,
  Hash,
  Loader2,
  MapPin,
  Package,
  Phone,
  Plus,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-vue-next';
import ReminderModal from '@/components/inbox/ReminderModal.vue';
import { useChatNamesStore } from '@/stores/chatNames';
import { useConfirmStore } from '@/stores/confirm';
import { CRM_TAG_PALETTE, useCrmStore } from '@/stores/crm';
import { orderConvId, useOrdersStore } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import type { CrmReminderDoc, CrmTagDef } from '@/types';
import {
  CRM_STAGES,
  crmPlatformOf,
  customerUid,
  isStage,
  stageOf,
  type CrmTarget,
} from '@/utils/crmTarget';
import { whenText } from '@/utils/orderCalendar';
import { readCustomerAccount, type CustomerAccount } from '@/utils/customerAccount';
import { suggestContact, type CustomerLine } from '@/utils/customerText';
import { ORDER_STATUS } from '@/utils/orderStatus';
import { sharedPath } from '@/utils/platform';
import { formatDateTimeVN } from '@/utils/time';

/** Nội dung hồ sơ của một khách. Đổi khách thì phần này được tạo lại nên không lẫn dữ liệu. */
const props = defineProps<{
  target: CrmTarget;
  lines: CustomerLine[];
  /** Nằm trong bảng đã có sẵn tên khách và nút đóng */
  bare?: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

const AUTO_SAVE_MS = 900;
const SHOWN_ORDERS = 3;

const crm = useCrmStore();
const ordersStore = useOrdersStore();
const confirm = useConfirmStore();
const names = useChatNamesStore();
const toast = useToastStore();
const route = useRoute();

const customer = computed(() => crm.getCustomer(props.target.convId));
const isPrivate = computed(() => props.target.chatType === 'private');
const shownName = computed(() => names.of(props.target.convId, props.target.chatTitle));

async function attempt(work: () => Promise<unknown>, done = ''): Promise<boolean> {
  try {
    await work();
    if (done) toast.success(done);
    return true;
  } catch (err) {
    toast.error((err as Error).message);
    return false;
  }
}

// ---- Bước và nhãn ----
const stage = computed(() => stageOf(customer.value?.tags));
const labels = computed(() =>
  crm.getCustomerTags(props.target.convId).filter((t) => !isStage(t.id))
);
const otherLabels = computed(() =>
  crm.tags.filter((t) => !isStage(t.id) && !customer.value?.tags.includes(t.id))
);
const savingTag = ref('');
const pickingLabel = ref(false);
const newLabel = ref('');
const newColor = ref(CRM_TAG_PALETTE[0]);

async function pickTag(id: string, work: () => Promise<unknown>): Promise<void> {
  if (savingTag.value) return;
  savingTag.value = id;
  await attempt(work);
  savingTag.value = '';
}
/** Bấm lại đúng bước đang ở thì bỏ, để gỡ khách lỡ bấm nhầm */
const pickStage = (s: CrmTagDef): Promise<void> =>
  pickTag(s.id, () => crm.setStage(props.target, stage.value?.id === s.id ? '' : s.id));
const toggleLabel = (t: CrmTagDef): Promise<void> =>
  pickTag(t.id, () => crm.toggleLabel(props.target, t.id));

async function addLabel(): Promise<void> {
  const label = newLabel.value.trim();
  if (!label) return;
  const id = `tag_${Date.now().toString(36)}`;
  await pickTag(id, async () => {
    await crm.saveTags([...crm.tags, { id, label, color: newColor.value }]);
    await crm.toggleLabel(props.target, id);
    newLabel.value = '';
  });
}
async function removeLabel(t: CrmTagDef): Promise<void> {
  const ok = await confirm.ask({
    title: `Xóa nhãn ${t.label}?`,
    message: 'Mọi khách đang có nhãn này đều bị gỡ nhãn.',
    confirmText: 'Xóa nhãn',
    variant: 'danger',
  });
  if (ok) await attempt(() => crm.saveTags(crm.tags.filter((x) => x.id !== t.id)), 'Đã xóa nhãn');
}

// ---- Thông tin khách, gõ xong tự lưu ----
type Field = 'name' | 'username' | 'birthday' | 'phone' | 'address' | 'note';
const FIELDS: Field[] = ['name', 'username', 'birthday', 'phone', 'address', 'note'];
const read = (): Record<Field, string> => ({
  name: customer.value?.name || '',
  username: customer.value?.username || props.target.chatUsername || '',
  birthday: customer.value?.birthday || '',
  phone: customer.value?.phone || '',
  address: customer.value?.address || '',
  note: customer.value?.note || props.target.note || '',
});
const form = reactive(read());
const saved = ref(read());
const saveState = ref<'' | 'saving' | 'saved' | 'error'>('');
let saveTimer: number | null = null;

// Máy khác sửa thì hiện ra, nhưng không đè ô mình đang gõ dở
watch(customer, () => {
  const fresh = read();
  for (const f of FIELDS) if (form[f] === saved.value[f]) form[f] = fresh[f];
  saved.value = fresh;
});

/** Hay gõ kèm @ ở đầu username */
const clean = (f: Field): string =>
  f === 'username' ? form[f].trim().replace(/^@+/, '') : form[f].trim();
const changed = (): Partial<Record<Field, string>> =>
  Object.fromEntries(
    FIELDS.filter((f) => clean(f) !== saved.value[f].trim()).map((f) => [f, clean(f)])
  );

async function save(): Promise<void> {
  if (saveTimer) window.clearTimeout(saveTimer);
  saveTimer = null;
  const patch = changed();
  if (saveState.value === 'saving' || Object.keys(patch).length === 0) return;
  saveState.value = 'saving';
  try {
    await crm.patchCustomer(props.target, patch);
    saved.value = { ...saved.value, ...patch };
    saveState.value = 'saved';
  } catch (err) {
    saveState.value = 'error';
    toast.error(`Chưa lưu được hồ sơ khách: ${(err as Error).message}`);
    return;
  }
  // Gõ thêm trong lúc đang lưu
  if (Object.keys(changed()).length > 0) saveSoon();
}
function saveSoon(): void {
  if (saveTimer) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void save(), AUTO_SAVE_MS);
}
onBeforeUnmount(() => {
  if (saveTimer) window.clearTimeout(saveTimer);
  // Đang lưu dở thì gửi thẳng phần mới nhất, không đợi lượt trước
  const patch = changed();
  if (Object.keys(patch).length > 0) {
    void attempt(() => crm.patchCustomer(props.target, patch));
  }
});

const dismissed = ref('');
const found = computed(() =>
  isPrivate.value
    ? suggestContact(props.lines, { ...saved.value, at: customer.value?.updatedAt || 0 })
    : { phone: '', address: '' }
);
const foundText = computed(() =>
  [found.value.phone, found.value.address].filter(Boolean).join(', ')
);
function takeFound(): void {
  if (found.value.phone) form.phone = found.value.phone;
  if (found.value.address) form.address = found.value.address;
  void save();
}

// ---- Lấy từ tài khoản của khách: điền ô trống, ô đã ghi thì chỉ gợi ý ----
const platform = computed(() => crmPlatformOf(props.target.convId));
/** WhatsApp dùng số điện thoại, không có username */
const hasUsername = computed(() => isPrivate.value && platform.value !== 'whatsapp');
const FROM_ACCOUNT = [
  { key: 'name', label: 'tên' },
  { key: 'username', label: 'username' },
  { key: 'birthday', label: 'ngày sinh' },
  { key: 'phone', label: 'số điện thoại' },
] as const;
/** Facebook không cho biết username, WhatsApp không có, thiếu thì khỏi nhắc */
const tellsUsername = computed(() => ['telegram', 'instagram', 'threads'].includes(platform.value));
const account = ref<CustomerAccount | null>(null);
const readingAccount = ref(false);
const sameText = (a: string, b: string): boolean => {
  const plain = (s: string): string => s.toLowerCase().replace(/[\s.()@-]/g, '');
  return plain(a).replace(/^\+84/, '0') === plain(b).replace(/^\+84/, '0');
};
const differs = computed(() =>
  FROM_ACCOUNT.flatMap(({ key, label }) => {
    const value = account.value?.[key] || '';
    return value && !sameText(value, form[key]) ? [{ key, label, value }] : [];
  })
);
const bio = computed(() => {
  const text = account.value?.bio || '';
  return form.note.includes(text) ? '' : text;
});
function takeBio(): void {
  form.note = [form.note.trim(), bio.value].filter(Boolean).join('\n').slice(0, 600);
  account.value = account.value && { ...account.value, bio: '' };
  void save();
}
function takeFromAccount(key: (typeof FROM_ACCOUNT)[number]['key'], value: string): void {
  form[key] = value;
  void save();
}
const foundUid = ref('');
const uid = computed(() => foundUid.value || customer.value?.uid || customerUid(props.target));
/** Khách đã có hồ sơ thì cất luôn mã, để trang Khách hàng tìm được theo mã */
function keepUid(id: string): void {
  foundUid.value = id;
  if (id && customer.value && customer.value.uid !== id) {
    crm.patchCustomer(props.target, { uid: id }).catch(() => undefined);
  }
}
onMounted(async () => {
  if (!isPrivate.value || uid.value) return;
  try {
    keepUid((await readCustomerAccount(props.target)).uid);
  } catch {
    // Chưa đọc được mã thì thôi, bấm Lấy từ tài khoản sẽ báo rõ lý do
  }
});
async function readAccount(): Promise<void> {
  if (readingAccount.value) return;
  readingAccount.value = true;
  await attempt(async () => {
    const got = await readCustomerAccount(props.target);
    account.value = got;
    const filled = FROM_ACCOUNT.filter(({ key }) => got[key] && !form[key].trim());
    for (const { key } of filled) form[key] = got[key];
    keepUid(got.uid);
    const hidden = FROM_ACCOUNT.filter(
      ({ key }) => !got[key] && (key !== 'username' || tellsUsername.value)
    ).map((f) => f.label);
    const no = hidden.length ? `Tài khoản không cho xem ${hidden.join(', ')}.` : '';
    if (filled.length) {
      await save();
      if (saveState.value === 'error') return;
      toast.success(`Đã điền ${filled.map((f) => f.label).join(', ')}. ${no}`.trim());
    } else {
      toast.info(`Không có ô trống nào để điền thêm. ${no}`.trim());
    }
  });
  readingAccount.value = false;
}

async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Đã chép ${what}`);
  } catch {
    toast.error('Không chép được');
  }
}
const copyDelivery = (): Promise<void> =>
  copy(
    [
      `Khách: ${form.name.trim() || shownName.value}`,
      form.phone.trim() && `SĐT: ${form.phone.trim()}`,
      form.address.trim() && `Địa chỉ: ${form.address.trim()}`,
      form.note.trim() && `Ghi chú: ${form.note.trim()}`,
    ]
      .filter(Boolean)
      .join('\n'),
    'thông tin giao hàng'
  );

// ---- Hẹn nhắc ----
const reminders = computed(() => crm.getConvReminders(props.target.convId));
const choosingTime = ref(false);
const reminding = ref(false);
const quickTimes = computed(() => {
  // Tính lại mỗi khi danh sách đổi là đủ, bảng này không mở cả ngày
  void reminders.value.length;
  const now = new Date();
  const at = (days: number, hour: number): number =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();
  const later =
    now.getHours() < 14
      ? [{ label: 'Chiều nay', at: at(0, 15) }]
      : now.getHours() < 18
        ? [{ label: 'Tối nay', at: at(0, 19) }]
        : [];
  return [{ label: '1 giờ nữa', at: 0 }, ...later, { label: 'Sáng mai', at: at(1, 9) }];
});
async function remind(at: number): Promise<void> {
  if (reminding.value) return;
  reminding.value = true;
  const due = at || Date.now() + 3600_000;
  await attempt(
    () => crm.createReminder(props.target, due),
    `Sẽ nhắc bạn lúc ${formatDateTimeVN(due)}`
  );
  reminding.value = false;
}
function renameReminder(r: CrmReminderDoc, e: Event): void {
  const input = e.target as HTMLInputElement;
  const note = input.value.trim();
  if (!note) input.value = r.note;
  else if (note !== r.note) void attempt(() => crm.updateReminder(r.id, { note }));
}

// ---- Đơn hàng ----
const orders = computed(() =>
  ordersStore.orders.filter((o) => orderConvId(o) === props.target.convId)
);
const ordersPath = computed(() => sharedPath(route.path, 'orders'));
const ordering = ref(false);
const savingOrder = ref(false);
const order = reactive({ item: '', quantity: '', price: '' });
async function createOrder(): Promise<void> {
  if (savingOrder.value || !order.item.trim()) return;
  savingOrder.value = true;
  try {
    await ordersStore.saveOrder({
      platform: crmPlatformOf(props.target.convId),
      accountId: props.target.accountId,
      chatId: props.target.chatId,
      customerName: form.name.trim() || shownName.value,
      phone: form.phone.trim(),
      address: form.address.trim(),
      ...order,
    });
    Object.assign(order, { item: '', quantity: '', price: '' });
    ordering.value = false;
    toast.success('Đã tạo đơn');
  } catch (err) {
    const { message } = err as Error;
    toast.error(
      message.startsWith('Nick Telegram này') || message.includes('không được hỗ trợ')
        ? 'Cần cài gói mới trên điện thoại để tạo đơn cho nền tảng này.'
        : message
    );
  } finally {
    savingOrder.value = false;
  }
}
onMounted(() => {
  if (ordersStore.orders.length === 0) void ordersStore.load();
});

const title = 'text-xs font-semibold text-slate-400';
const chip =
  'inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition disabled:opacity-60 lg:py-1';
const plain = 'bg-white/7 text-slate-300 hover:bg-white/12 hover:text-white';
const field =
  'min-w-0 flex-1 bg-transparent text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-[13px]';
const icon =
  'flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white lg:h-7 lg:w-7';
const box = 'rounded-xl bg-black/20';
</script>

<template>
  <div class="space-y-4 px-4 pt-3 pb-4 text-[13px] text-slate-200">
    <header v-if="!bare || saveState" class="flex items-center gap-2">
      <div class="min-w-0 flex-1">
        <h2 v-if="!bare" class="truncate text-sm font-bold text-white">
          {{ isPrivate ? 'Hồ sơ khách' : 'Hồ sơ nhóm' }}
        </h2>
        <p class="truncate text-xs text-slate-400" aria-live="polite">
          <template v-if="saveState === 'saving'">Đang lưu...</template>
          <span v-else-if="saveState === 'saved'" class="text-emerald-400">Đã tự lưu</span>
          <button
            v-else-if="saveState === 'error'"
            type="button"
            class="cursor-pointer font-semibold text-rose-300 underline"
            @click="save"
          >
            Chưa lưu được, thử lại
          </button>
          <template v-else>{{ shownName }}</template>
        </p>
      </div>
      <button
        v-if="!bare"
        type="button"
        :class="icon"
        aria-label="Đóng hồ sơ"
        @click="emit('close')"
      >
        <X class="h-4.5 w-4.5" />
      </button>
    </header>

    <section class="space-y-2">
      <h3 :class="title">Đang ở bước nào</h3>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="s in CRM_STAGES"
          :key="s.id"
          type="button"
          :disabled="Boolean(savingTag)"
          :aria-pressed="stage?.id === s.id"
          :class="[chip, stage?.id === s.id ? 'text-slate-950' : plain]"
          :style="stage?.id === s.id ? { backgroundColor: s.color } : undefined"
          @click="pickStage(s)"
        >
          <Loader2 v-if="savingTag === s.id" class="h-3 w-3 animate-spin" />{{ s.label }}
        </button>
      </div>
    </section>

    <section class="space-y-2">
      <div class="flex items-center justify-between">
        <h3 :class="title">Nhãn thêm</h3>
        <button
          type="button"
          class="cursor-pointer text-xs font-semibold text-(--chat-tick) hover:underline"
          :aria-expanded="pickingLabel"
          @click="pickingLabel = !pickingLabel"
        >
          {{ pickingLabel ? 'Xong' : '+ Nhãn' }}
        </button>
      </div>
      <div v-if="labels.length" class="flex flex-wrap gap-1.5">
        <button
          v-for="t in labels"
          :key="t.id"
          type="button"
          :class="chip"
          :style="{ backgroundColor: `${t.color}26`, color: t.color }"
          :title="`Bỏ nhãn ${t.label}`"
          @click="toggleLabel(t)"
        >
          {{ t.label }}<X class="h-3 w-3 opacity-70" />
        </button>
      </div>
      <p v-else-if="!pickingLabel" class="text-xs text-slate-500">Ví dụ Khách VIP, Bom hàng</p>
      <div v-if="pickingLabel" class="space-y-2.5 p-2.5" :class="box">
        <div v-if="otherLabels.length" class="flex flex-wrap gap-1.5">
          <span v-for="t in otherLabels" :key="t.id" :class="[chip, plain, '!p-0']">
            <button
              type="button"
              class="flex cursor-pointer items-center gap-1.5 py-1.5 pl-3 lg:py-1"
              :class="t.id.startsWith('tag_') ? '' : 'pr-3'"
              @click="toggleLabel(t)"
            >
              <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: t.color }" />{{
                t.label
              }}
            </button>
            <button
              v-if="t.id.startsWith('tag_')"
              type="button"
              class="cursor-pointer py-1.5 pr-2 pl-1 text-slate-500 hover:text-rose-300 lg:py-1"
              :aria-label="`Xóa hẳn nhãn ${t.label}`"
              @click="removeLabel(t)"
            >
              <Trash2 class="h-3 w-3" />
            </button>
          </span>
        </div>
        <form class="flex items-center gap-2" @submit.prevent="addLabel">
          <input
            v-model="newLabel"
            maxlength="24"
            placeholder="Tên nhãn mới"
            aria-label="Tên nhãn mới"
            :class="field"
          />
          <button
            type="submit"
            :disabled="!newLabel.trim() || Boolean(savingTag)"
            class="cursor-pointer text-xs font-semibold text-(--chat-tick) disabled:cursor-not-allowed disabled:opacity-40"
          >
            Thêm
          </button>
        </form>
        <div v-if="newLabel.trim()" class="flex gap-1.5">
          <button
            v-for="c in CRM_TAG_PALETTE"
            :key="c"
            type="button"
            class="h-5 w-5 cursor-pointer rounded-full"
            :class="newColor === c ? 'ring-2 ring-white' : ''"
            :style="{ backgroundColor: c }"
            :aria-label="`Chọn màu ${c}`"
            @click="newColor = c"
          />
        </div>
      </div>
    </section>

    <section class="space-y-2">
      <div class="flex items-center justify-between">
        <h3 :class="title">{{ isPrivate ? 'Thông tin khách' : 'Liên hệ' }}</h3>
        <button
          v-if="form.phone.trim() || form.address.trim()"
          type="button"
          class="cursor-pointer text-xs font-semibold text-(--chat-tick) hover:underline"
          @click="copyDelivery"
        >
          Chép để giao hàng
        </button>
      </div>
      <div
        v-if="foundText && foundText !== dismissed"
        class="flex items-start gap-2 rounded-xl bg-(--chat-accent)/15 p-2.5 text-xs"
      >
        <Sparkles class="mt-0.5 h-3.5 w-3.5 shrink-0 text-(--chat-tick)" />
        <div class="min-w-0 flex-1">
          <p class="break-words">Khách có gửi: {{ foundText }}</p>
          <button
            type="button"
            class="mt-1 cursor-pointer font-semibold text-(--chat-tick) hover:underline"
            @click="takeFound"
          >
            Lưu vào hồ sơ
          </button>
        </div>
        <button
          type="button"
          class="cursor-pointer text-slate-400 hover:text-white"
          aria-label="Bỏ gợi ý này"
          @click="dismissed = foundText"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
      <button
        v-if="isPrivate"
        type="button"
        :disabled="readingAccount"
        :class="[chip, plain]"
        title="Điền các ô đang trống bằng thông tin trên tài khoản của khách"
        @click="readAccount"
      >
        <Loader2 v-if="readingAccount" class="h-3.5 w-3.5 animate-spin" />
        <UserRound v-else class="h-3.5 w-3.5" />Lấy từ tài khoản
      </button>
      <ul v-if="differs.length || bio" class="space-y-1.5 p-2.5 text-xs" :class="box">
        <li v-for="d in differs" :key="d.key" class="flex items-start gap-2">
          <span class="min-w-0 flex-1 break-words">Tài khoản ghi {{ d.label }}: {{ d.value }}</span>
          <button
            type="button"
            class="shrink-0 cursor-pointer font-semibold text-(--chat-tick) hover:underline"
            :aria-label="`Dùng ${d.label} này`"
            @click="takeFromAccount(d.key, d.value)"
          >
            Dùng
          </button>
        </li>
        <li v-if="bio">
          <p class="break-words whitespace-pre-line">Lời giới thiệu: {{ bio }}</p>
          <button
            type="button"
            class="mt-1 cursor-pointer font-semibold text-(--chat-tick) hover:underline"
            @click="takeBio"
          >
            Thêm vào ghi chú
          </button>
        </li>
      </ul>
      <div class="px-3 py-1" :class="box">
        <template v-if="isPrivate">
          <div class="flex items-center gap-2.5 border-b border-white/6 py-1">
            <UserRound class="h-4 w-4 shrink-0 text-slate-400" />
            <input
              v-model="form.name"
              maxlength="120"
              placeholder="Tên khách"
              aria-label="Tên khách"
              :class="[field, 'h-8 lg:h-7']"
              @input="saveSoon"
              @change="save"
            />
          </div>
          <div v-if="hasUsername" class="flex items-center gap-2.5 border-b border-white/6 py-1">
            <AtSign class="h-4 w-4 shrink-0 text-slate-400" />
            <input
              v-model="form.username"
              maxlength="80"
              placeholder="Username"
              aria-label="Username"
              autocapitalize="off"
              spellcheck="false"
              :class="[field, 'h-8 lg:h-7']"
              @input="saveSoon"
              @change="save"
            />
            <button
              v-if="form.username.trim()"
              type="button"
              :class="icon"
              aria-label="Chép username"
              @click="copy(form.username.trim(), 'username')"
            >
              <Copy class="h-3.5 w-3.5" />
            </button>
          </div>
          <div v-if="uid" class="flex items-center gap-2.5 border-b border-white/6 py-1">
            <Hash class="h-4 w-4 shrink-0 text-slate-400" />
            <p class="min-w-0 flex-1 truncate leading-8 lg:leading-7" :title="uid">
              <span class="text-slate-400">UID</span> <span class="select-text">{{ uid }}</span>
            </p>
            <button type="button" :class="icon" aria-label="Chép UID" @click="copy(uid, 'UID')">
              <Copy class="h-3.5 w-3.5" />
            </button>
          </div>
          <div class="flex items-center gap-2.5 border-b border-white/6 py-1">
            <Cake class="h-4 w-4 shrink-0 text-slate-400" />
            <input
              v-model="form.birthday"
              maxlength="30"
              placeholder="Ngày sinh"
              aria-label="Ngày sinh"
              :class="[field, 'h-8 lg:h-7']"
              @input="saveSoon"
              @change="save"
            />
          </div>
        </template>
        <div class="flex items-center gap-2.5 border-b border-white/6 py-1">
          <Phone class="h-4 w-4 shrink-0 text-slate-400" />
          <input
            v-model="form.phone"
            type="tel"
            maxlength="60"
            placeholder="Số điện thoại"
            aria-label="Số điện thoại"
            :class="[field, 'h-8 lg:h-7']"
            @input="saveSoon"
            @change="save"
          />
          <button
            v-if="form.phone.trim()"
            type="button"
            :class="icon"
            aria-label="Chép số điện thoại"
            @click="copy(form.phone.trim(), 'số điện thoại')"
          >
            <Copy class="h-3.5 w-3.5" />
          </button>
        </div>
        <div class="flex items-center gap-2.5 py-1">
          <MapPin class="h-4 w-4 shrink-0 text-slate-400" />
          <textarea
            v-model="form.address"
            maxlength="300"
            rows="1"
            placeholder="Địa chỉ giao hàng"
            aria-label="Địa chỉ giao hàng"
            :class="[field, 'field-sizing-content max-h-24 resize-none py-1']"
            @input="saveSoon"
            @change="save"
          />
          <button
            v-if="form.address.trim()"
            type="button"
            :class="icon"
            aria-label="Chép địa chỉ"
            @click="copy(form.address.trim(), 'địa chỉ')"
          >
            <Copy class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <textarea
        v-model="form.note"
        maxlength="600"
        rows="2"
        placeholder="Ghi chú: hay lấy size L, giao giờ hành chính..."
        aria-label="Ghi chú"
        class="field-sizing-content max-h-40 min-h-16 w-full resize-none rounded-xl bg-black/20 px-3 py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-[13px]"
        @input="saveSoon"
        @change="save"
      />
    </section>

    <section class="space-y-2">
      <h3 :class="title">Hẹn nhắc</h3>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="q in quickTimes"
          :key="q.label"
          type="button"
          :disabled="reminding"
          :class="[chip, plain]"
          @click="remind(q.at)"
        >
          {{ q.label }}
        </button>
        <button type="button" :class="[chip, plain]" @click="choosingTime = true">Chọn giờ</button>
      </div>
      <div
        v-for="r in reminders"
        :key="r.id"
        class="flex items-center gap-2 py-1.5 pr-1 pl-3"
        :class="box"
      >
        <AlarmClock
          class="h-4 w-4 shrink-0"
          :class="r.status === 'due' ? 'text-rose-300' : 'text-amber-300'"
        />
        <div class="min-w-0 flex-1">
          <p class="text-xs" :class="r.status === 'due' ? 'text-rose-300' : 'text-slate-400'">
            {{ formatDateTimeVN(r.dueAt) }}{{ r.status === 'due' ? ', đã tới giờ' : '' }}
          </p>
          <input
            :value="r.note"
            maxlength="400"
            aria-label="Nội dung nhắc"
            :class="[field, 'w-full']"
            @change="renameReminder(r, $event)"
          />
        </div>
        <button
          type="button"
          :class="[icon, 'hover:!text-emerald-300']"
          title="Đã làm xong"
          aria-label="Đã làm xong"
          @click="attempt(() => crm.markReminderDone(r.id))"
        >
          <Check class="h-4 w-4" />
        </button>
        <button
          type="button"
          :class="[icon, '-ml-2 hover:!text-rose-300']"
          title="Xóa nhắc này"
          aria-label="Xóa nhắc này"
          @click="attempt(() => crm.deleteReminder(r.id))"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
      </div>
    </section>

    <section v-if="isPrivate" class="space-y-2">
      <div class="flex items-center justify-between">
        <h3 :class="title">Đơn hàng</h3>
        <RouterLink
          v-if="orders.length > SHOWN_ORDERS"
          :to="ordersPath"
          class="text-xs font-semibold text-(--chat-tick) hover:underline"
        >
          Xem cả {{ orders.length }} đơn
        </RouterLink>
      </div>
      <RouterLink
        v-for="o in orders.slice(0, SHOWN_ORDERS)"
        :key="o.id"
        :to="{ path: ordersPath, query: { id: o.id } }"
        class="flex items-center gap-2.5 px-3 py-2 transition hover:bg-black/35"
        :class="box"
      >
        <Package class="h-4 w-4 shrink-0 text-slate-400" />
        <span class="min-w-0 flex-1">
          <span class="block truncate font-semibold text-slate-100">
            {{ o.item || 'Chưa ghi món' }}{{ o.quantity ? `, ${o.quantity}` : '' }}
          </span>
          <span class="block truncate text-xs text-slate-400">
            {{ o.deliverAt ? `Giao ${whenText(o.deliverAt)}` : formatDateTimeVN(o.createdAt)
            }}{{ o.price ? `, ${o.price}` : '' }}
          </span>
        </span>
        <span
          class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
          :class="ORDER_STATUS[o.status].cls"
        >
          {{ ORDER_STATUS[o.status].label }}
        </span>
      </RouterLink>
      <form v-if="ordering" class="space-y-1 p-3" :class="box" @submit.prevent="createOrder">
        <input
          v-model="order.item"
          maxlength="200"
          placeholder="Món khách đặt"
          aria-label="Món khách đặt"
          :class="[field, 'h-8 w-full']"
        />
        <div class="flex gap-3 border-t border-white/6">
          <input
            v-model="order.quantity"
            maxlength="60"
            placeholder="Số lượng"
            aria-label="Số lượng"
            :class="[field, 'h-8 w-0']"
          />
          <input
            v-model="order.price"
            maxlength="60"
            placeholder="Giá báo khách"
            aria-label="Giá báo khách"
            :class="[field, 'h-8 w-0']"
          />
        </div>
        <p class="text-xs text-slate-400">Số điện thoại và địa chỉ lấy từ hồ sơ ở trên.</p>
        <div class="flex gap-2 pt-1.5">
          <button
            type="submit"
            :disabled="savingOrder || !order.item.trim()"
            class="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-(--chat-accent) py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Loader2 v-if="savingOrder" class="h-3.5 w-3.5 animate-spin" />Lưu đơn
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-xl px-3 text-xs font-semibold text-slate-300 hover:bg-white/10"
            @click="ordering = false"
          >
            Thôi
          </button>
        </div>
      </form>
      <button
        v-else
        type="button"
        class="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-(--chat-accent) py-2.5 text-[13px] font-semibold text-white transition hover:brightness-110"
        @click="ordering = true"
      >
        <Plus class="h-4 w-4" />Tạo đơn cho khách này
      </button>
    </section>

    <ReminderModal :open="choosingTime" :target="target" @close="choosingTime = false" />
  </div>
</template>
