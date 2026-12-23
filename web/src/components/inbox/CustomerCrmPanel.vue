<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlarmClock,
  Check,
  ClipboardList,
  Copy,
  Loader2,
  MapPin,
  Phone,
  Plus,
  Save,
  StickyNote,
  Tag,
  Trash2,
  X,
} from 'lucide-vue-next';
import { useRouter } from 'vue-router';
import { CRM_TAG_PALETTE, useCrmStore } from '@/stores/crm';
import { useOrdersStore } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import type { ConversationDoc } from '@/types';
import { formatDateTimeVN } from '@/utils/time';

const props = defineProps<{
  conv: ConversationDoc;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'open-reminder'): void;
}>();

const crmStore = useCrmStore();
const toast = useToastStore();
const ordersStore = useOrdersStore();
const router = useRouter();
const creatingOrder = ref(false);

async function createOrder(): Promise<void> {
  if (creatingOrder.value) return;
  creatingOrder.value = true;
  try {
    const order = await ordersStore.saveOrder({
      accountId: props.conv.accountId,
      chatId: props.conv.chatId,
      customerName: props.conv.chatTitle,
      phone: phone.value,
      address: address.value,
    });
    await router.push({ path: '/orders', query: { id: order.id } });
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    creatingOrder.value = false;
  }
}

const phone = ref('');
const address = ref('');
const note = ref('');
const savingProfile = ref(false);
const togglingTagId = ref<string | null>(null);

// Inline add new custom tag
const addingTag = ref(false);
const newTagLabel = ref('');
const newTagColor = ref(CRM_TAG_PALETTE[0]);
const savingTag = ref(false);

const customer = computed(() => crmStore.getCustomer(props.conv.id));
const selectedTagIds = computed(() => customer.value?.tags || []);
const convReminders = computed(() => crmStore.getConvReminders(props.conv.id));

function hydrateFromStore() {
  const c = crmStore.getCustomer(props.conv.id);
  phone.value = c?.phone || '';
  address.value = c?.address || '';
  note.value = c?.note || props.conv.note || '';
}

watch(
  () => [props.conv.id, customer.value?.updatedAt] as const,
  () => {
    hydrateFromStore();
  },
  { immediate: true }
);

const isProfileDirty = computed(() => {
  const c = customer.value;
  return (
    phone.value.trim() !== (c?.phone || '').trim() ||
    address.value.trim() !== (c?.address || '').trim() ||
    note.value.trim() !== (c?.note || props.conv.note || '').trim()
  );
});

async function handleToggleTag(tagId: string) {
  togglingTagId.value = tagId;
  try {
    await crmStore.toggleCustomerTag(props.conv, tagId);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    togglingTagId.value = null;
  }
}

async function handleSaveProfile() {
  savingProfile.value = true;
  try {
    await crmStore.upsertCustomer({
      convId: props.conv.id,
      accountId: props.conv.accountId,
      chatId: props.conv.chatId,
      chatTitle: props.conv.chatTitle,
      chatUsername: props.conv.chatUsername ?? null,
      chatType: props.conv.chatType,
      tags: selectedTagIds.value,
      phone: phone.value.trim(),
      address: address.value.trim(),
      note: note.value.trim(),
    });
    toast.success('Đã lưu hồ sơ khách hàng.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingProfile.value = false;
  }
}

async function handleCopyDeliveryInfo() {
  const parts = [
    `Khách: ${props.conv.chatTitle}${props.conv.chatUsername ? ` (@${props.conv.chatUsername})` : ''}`,
  ];
  if (phone.value.trim()) parts.push(`SĐT: ${phone.value.trim()}`);
  if (address.value.trim()) parts.push(`Địa chỉ: ${address.value.trim()}`);
  if (note.value.trim()) parts.push(`Ghi chú: ${note.value.trim()}`);

  if (parts.length === 1) {
    toast.info('Chưa có SĐT, địa chỉ hoặc ghi chú để sao chép.');
    return;
  }
  try {
    await navigator.clipboard.writeText(parts.join('\n'));
    toast.success('Đã sao chép thông tin giao hàng của khách!');
  } catch {
    toast.error('Không thể sao chép vào clipboard.');
  }
}

async function handleCreateTag() {
  const label = newTagLabel.value.trim();
  if (!label) return;
  const id = `tag_${Date.now().toString(36)}`;
  savingTag.value = true;
  try {
    await crmStore.saveTags([...crmStore.tags, { id, label, color: newTagColor.value }]);
    newTagLabel.value = '';
    addingTag.value = false;
    toast.success(`Đã thêm nhãn "${label}".`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingTag.value = false;
  }
}

async function handleDeleteCustomTag(tagId: string) {
  if (crmStore.tags.length <= 1) {
    toast.info('Cần giữ lại ít nhất 1 nhãn CRM.');
    return;
  }
  try {
    await crmStore.saveTags(crmStore.tags.filter((t) => t.id !== tagId));
    toast.success('Đã xoá nhãn.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function handleCompleteReminder(id: string) {
  try {
    await crmStore.markReminderDone(id);
    toast.success('Đã hoàn tất nhắc hẹn.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <div class="shrink-0 border-b border-slate-800 bg-slate-900/95 px-3.5 py-3 text-xs lg:px-5">
    <div class="space-y-3">
      <!-- Row 1: CRM Tags -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="mr-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400">
            <Tag class="h-3.5 w-3.5 text-sky-400" />
            <span>Nhãn:</span>
          </span>

          <button
            v-for="tag in crmStore.tags"
            :key="tag.id"
            type="button"
            :disabled="togglingTagId === tag.id"
            class="group inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition"
            :style="
              selectedTagIds.includes(tag.id)
                ? {
                    backgroundColor: `${tag.color}28`,
                    color: tag.color,
                    boxShadow: `inset 0 0 0 1px ${tag.color}80`,
                  }
                : undefined
            "
            :class="
              selectedTagIds.includes(tag.id)
                ? ''
                : 'bg-slate-800/80 text-slate-400 ring-1 ring-slate-700/70 hover:bg-slate-800 hover:text-slate-200'
            "
            @click="handleToggleTag(tag.id)"
          >
            <Check v-if="selectedTagIds.includes(tag.id)" class="h-3 w-3 stroke-[3]" />
            <span
              v-else
              class="h-1.5 w-1.5 rounded-full"
              :style="{ backgroundColor: tag.color }"
            />
            <span>{{ tag.label }}</span>
            <span
              v-if="tag.id.startsWith('tag_')"
              class="ml-0.5 hidden rounded-full p-0.5 hover:bg-black/30 group-hover:inline-flex"
              title="Xoá nhãn tuỳ chỉnh này"
              @click.stop="handleDeleteCustomTag(tag.id)"
            >
              <X class="h-2.5 w-2.5" />
            </span>
          </button>

          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-700 px-2 py-0.5 text-[10.5px] font-medium text-slate-400 transition hover:border-sky-500/50 hover:text-sky-300"
            @click="addingTag = !addingTag"
          >
            <Plus class="h-3 w-3" />
            <span>Nhãn mới</span>
          </button>
        </div>

        <button
          type="button"
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-800 hover:text-white"
          title="Đóng bảng hồ sơ CRM"
          @click="emit('close')"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>

      <!-- Inline New Tag Creator -->
      <div
        v-if="addingTag"
        class="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/90 p-2"
      >
        <input
          v-model="newTagLabel"
          type="text"
          maxlength="24"
          placeholder="Tên nhãn (VD: Khách sỉ, Khu BGC)..."
          class="min-w-36 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-100 outline-none focus:border-sky-500"
          @keydown.enter.prevent="handleCreateTag"
        />
        <div class="flex items-center gap-1">
          <button
            v-for="color in CRM_TAG_PALETTE"
            :key="color"
            type="button"
            class="h-4.5 w-4.5 rounded-full transition"
            :style="{ backgroundColor: color }"
            :class="newTagColor === color ? 'scale-110 ring-2 ring-white ring-offset-1 ring-offset-slate-950' : 'opacity-70 hover:opacity-100'"
            @click="newTagColor = color"
          />
        </div>
        <button
          type="button"
          :disabled="savingTag || !newTagLabel.trim()"
          class="rounded-lg bg-sky-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-400 disabled:opacity-45"
          @click="handleCreateTag"
        >
          Thêm
        </button>
      </div>

      <!-- Row 2: Fixed Customer Delivery Profile (Phone + Address + Note) -->
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <div class="relative sm:col-span-3">
          <Phone class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            v-model="phone"
            type="text"
            placeholder="SĐT khách..."
            class="w-full rounded-xl border border-slate-700/80 bg-slate-950 py-1.5 pr-2.5 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
            @keydown.enter.prevent="handleSaveProfile"
          />
        </div>

        <div class="relative sm:col-span-4">
          <MapPin class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            v-model="address"
            type="text"
            placeholder="Toà nhà / Địa chỉ giao cố định..."
            class="w-full rounded-xl border border-slate-700/80 bg-slate-950 py-1.5 pr-2.5 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
            @keydown.enter.prevent="handleSaveProfile"
          />
        </div>

        <div class="relative sm:col-span-5">
          <StickyNote class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            v-model="note"
            type="text"
            placeholder="Ghi chú khẩu vị, khung giờ nhận..."
            class="w-full rounded-xl border border-slate-700/80 bg-slate-950 py-1.5 pr-2.5 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
            @keydown.enter.prevent="handleSaveProfile"
          />
        </div>
      </div>

      <!-- Row 3: Active Reminders Strip + Action Buttons -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 flex-wrap items-center gap-1.5">
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-500/20"
            @click="emit('open-reminder')"
          >
            <AlarmClock class="h-3.5 w-3.5" />
            <span>+ Hẹn nhắc chăm khách</span>
          </button>
          <button
            v-if="conv.chatType === 'private'"
            type="button"
            :disabled="creatingOrder"
            class="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
            @click="createOrder"
          >
            <ClipboardList class="h-3.5 w-3.5" />
            <span>+ Tạo đơn</span>
          </button>

          <div
            v-for="rem in convReminders.slice(0, 2)"
            :key="rem.id"
            class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px]"
            :class="
              rem.status === 'due'
                ? 'bg-rose-500/15 text-rose-200 ring-1 ring-rose-500/40'
                : 'bg-slate-800/80 text-slate-300 ring-1 ring-slate-700/70'
            "
          >
            <span class="font-semibold">{{ formatDateTimeVN(rem.dueAt) }}:</span>
            <span class="max-w-44 truncate">{{ rem.note }}</span>
            <button
              type="button"
              class="rounded p-0.5 text-emerald-400 hover:bg-emerald-500/20"
              title="Đánh dấu đã xử lý"
              @click="handleCompleteReminder(rem.id)"
            >
              <Check class="h-3 w-3" />
            </button>
            <button
              type="button"
              class="rounded p-0.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
              title="Xoá nhắc hẹn"
              @click="crmStore.deleteReminder(rem.id)"
            >
              <Trash2 class="h-3 w-3" />
            </button>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <button
            v-if="phone.trim() || address.trim() || note.trim()"
            type="button"
            class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
            title="Copy SĐT, địa chỉ & ghi chú để gửi bếp / shipper"
            @click="handleCopyDeliveryInfo"
          >
            <Copy class="h-3 w-3 text-sky-400" />
            <span>Copy TT giao</span>
          </button>

          <button
            v-if="isProfileDirty"
            type="button"
            :disabled="savingProfile"
            class="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-3 py-1 text-[11px] font-bold text-white shadow shadow-sky-500/20 transition hover:bg-sky-400 disabled:opacity-50"
            @click="handleSaveProfile"
          >
            <Loader2 v-if="savingProfile" class="h-3 w-3 animate-spin" />
            <Save v-else class="h-3 w-3" />
            <span>Lưu hồ sơ</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
