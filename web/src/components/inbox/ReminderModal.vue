<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlarmClock,
  Bot,
  Check,
  Clock,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import { useCrmStore } from '@/stores/crm';
import { useToastStore } from '@/stores/toast';
import type { ConversationDoc } from '@/types';
import { formatDateTimeVN, toLocalDateTimeInput } from '@/utils/time';

const props = defineProps<{
  open: boolean;
  conv: ConversationDoc | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const crmStore = useCrmStore();
const toast = useToastStore();

const dueInput = ref('');
const note = ref('');
const creating = ref(false);

const QUICK_NOTES = [
  'Hỏi lại khách chốt đơn',
  'Nhắc giờ giao hàng',
  'Gửi menu đồ tươi hôm nay',
  'Xác nhận chuyển khoản / thanh toán',
];

const convReminders = computed(() =>
  props.conv ? crmStore.getConvReminders(props.conv.id) : []
);

function setPreset(kind: '30m' | '2h' | 'today17' | 'tomorrow9' | 'tomorrow14') {
  const now = new Date();
  let target = new Date(now.getTime() + 30 * 60_000);
  if (kind === '2h') {
    target = new Date(now.getTime() + 120 * 60_000);
  } else if (kind === 'today17') {
    target = new Date(now);
    target.setHours(17, 0, 0, 0);
    if (target.getTime() <= now.getTime() + 5 * 60_000) {
      target.setDate(target.getDate() + 1);
    }
  } else if (kind === 'tomorrow9') {
    target = new Date(now);
    target.setDate(target.getDate() + 1);
    target.setHours(9, 0, 0, 0);
  } else if (kind === 'tomorrow14') {
    target = new Date(now);
    target.setDate(target.getDate() + 1);
    target.setHours(14, 0, 0, 0);
  }
  dueInput.value = toLocalDateTimeInput(target);
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    setPreset('2h');
    note.value = '';
  }
);

async function handleCreate() {
  if (!props.conv) return;
  const dueMs = new Date(dueInput.value).getTime();
  if (!Number.isFinite(dueMs) || dueMs <= Date.now() - 60_000) {
    toast.error('Hãy chọn thời điểm nhắc hẹn hợp lệ trong tương lai.');
    return;
  }

  creating.value = true;
  try {
    await crmStore.createReminder({
      convId: props.conv.id,
      accountId: props.conv.accountId,
      chatId: props.conv.chatId,
      chatTitle: props.conv.chatTitle,
      chatUsername: props.conv.chatUsername ?? null,
      chatType: props.conv.chatType,
      note: note.value.trim() || `Chăm sóc lại ${props.conv.chatTitle}`,
      dueAt: dueMs,
    });
    note.value = '';
    toast.success(`Đã đặt lịch nhắc lúc ${formatDateTimeVN(dueMs)}!`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    creating.value = false;
  }
}

async function handleDone(id: string) {
  try {
    await crmStore.markReminderDone(id);
    toast.success('Đã đánh dấu hoàn tất nhắc hẹn.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function handleSnooze(id: string, mins: number) {
  try {
    await crmStore.snoozeReminder(id, mins);
    toast.info(`Đã hoãn nhắc hẹn thêm ${mins} phút.`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && conv"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      @click.self="emit('close')"
    >
      <div
        class="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-slate-700/90 bg-slate-900 shadow-2xl sm:rounded-2xl"
      >
        <!-- Header -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div class="flex min-w-0 items-center gap-2.5">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <AlarmClock class="h-4.5 w-4.5" />
            </div>
            <div class="min-w-0">
              <h3 class="truncate text-sm font-bold text-white">Nhắc hẹn chăm khách</h3>
              <p class="truncate text-[11px] text-slate-400">{{ conv.chatTitle }}</p>
            </div>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Body -->
        <div class="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <!-- Quick Time Presets -->
          <div class="space-y-1.5">
            <label class="block text-[11px] font-semibold text-slate-300">Chọn nhanh thời gian</label>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="p in [
                  { id: '30m', label: '+30 phút' },
                  { id: '2h', label: '+2 tiếng' },
                  { id: 'today17', label: '17:00 hôm nay' },
                  { id: 'tomorrow9', label: '09:00 sáng mai' },
                  { id: 'tomorrow14', label: '14:00 ngày mai' },
                ]"
                :key="p.id"
                type="button"
                class="rounded-xl border border-slate-700/80 bg-slate-950 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:border-amber-500/50 hover:bg-amber-500/15 hover:text-amber-200"
                @click="setPreset(p.id as '30m' | '2h' | 'today17' | 'tomorrow9' | 'tomorrow14')"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <!-- Custom DateTime Picker -->
          <div class="space-y-1.5">
            <label class="block text-[11px] font-semibold text-slate-300">Ngày & giờ nhắc</label>
            <DateTimeInput24
              v-model="dueInput"
              class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus-within:border-amber-500"
            />
          </div>

          <!-- Note + Quick Chips -->
          <div class="space-y-1.5">
            <label class="block text-[11px] font-semibold text-slate-300">Nội dung nhắc việc</label>
            <input
              v-model="note"
              type="text"
              placeholder="VD: Hỏi lại chị đặt rau thịt chiều nay..."
              class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-amber-500"
              @keydown.enter.prevent="handleCreate"
            />
            <div class="flex flex-wrap gap-1 pt-0.5">
              <button
                v-for="q in QUICK_NOTES"
                :key="q"
                type="button"
                class="rounded-full bg-slate-800/80 px-2 py-0.5 text-[10.5px] text-slate-300 transition hover:bg-slate-700 hover:text-white"
                @click="note = q"
              >
                + {{ q }}
              </button>
            </div>
          </div>

          <button
            type="button"
            :disabled="creating"
            class="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-slate-950 shadow shadow-amber-500/20 transition hover:bg-amber-400 disabled:opacity-50"
            @click="handleCreate"
          >
            <Loader2 v-if="creating" class="h-4 w-4 animate-spin" />
            <Plus v-else class="h-4 w-4" />
            <span>Tạo nhắc hẹn ngay</span>
          </button>

          <!-- Bot Notification Info -->
          <div class="flex items-start gap-2 rounded-xl border border-sky-500/20 bg-sky-500/5 p-2.5 text-[11px] text-sky-200/85">
            <Bot class="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
            <span>
              Tới giờ hẹn, Worker tự nổ thông báo trong app <b>và bắn cảnh báo sang Bot Telegram</b> (kèm nhãn, SĐT & địa chỉ khách) kể cả khi bạn đóng trình duyệt.
            </span>
          </div>

          <!-- Existing Active Reminders for This Chat -->
          <div v-if="convReminders.length > 0" class="space-y-2 border-t border-slate-800 pt-3">
            <p class="text-[11px] font-bold text-slate-300">
              Nhắc hẹn đang chờ của khách này ({{ convReminders.length }})
            </p>
            <div
              v-for="rem in convReminders"
              :key="rem.id"
              class="flex items-start justify-between gap-2 rounded-xl border p-2.5"
              :class="
                rem.status === 'due'
                  ? 'border-rose-500/40 bg-rose-500/10'
                  : 'border-slate-800 bg-slate-950/70'
              "
            >
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 text-[11px]">
                  <Clock class="h-3 w-3 shrink-0" :class="rem.status === 'due' ? 'text-rose-400' : 'text-amber-400'" />
                  <span class="font-bold" :class="rem.status === 'due' ? 'text-rose-200' : 'text-amber-300'">
                    {{ formatDateTimeVN(rem.dueAt) }}
                  </span>
                  <span
                    v-if="rem.status === 'due'"
                    class="rounded-full bg-rose-500 px-1.5 py-0.2 text-[9.5px] font-bold text-white"
                  >
                    ĐẾN HẠN
                  </span>
                </div>
                <p class="mt-1 text-xs text-slate-200">{{ rem.note }}</p>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  class="rounded-lg bg-slate-800 px-2 py-1 text-[10.5px] font-semibold text-slate-300 hover:bg-slate-700"
                  title="Hoãn thêm 30 phút"
                  @click="handleSnooze(rem.id, 30)"
                >
                  +30p
                </button>
                <button
                  type="button"
                  class="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500 hover:text-slate-950"
                  title="Đánh dấu xong"
                  @click="handleDone(rem.id)"
                >
                  <Check class="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                  title="Xoá nhắc hẹn"
                  @click="crmStore.deleteReminder(rem.id)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
