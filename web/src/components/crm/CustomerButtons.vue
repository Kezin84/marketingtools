<script setup lang="ts">
import { computed, ref } from 'vue';
import { AlarmClock, Tag } from 'lucide-vue-next';
import ReminderModal from '@/components/inbox/ReminderModal.vue';
import { useCrmStore } from '@/stores/crm';
import type { CrmTarget } from '@/utils/crmTarget';
import { usePane } from '@/utils/splitPane';

/** Hai nút Hồ sơ khách và Hẹn nhắc trên đầu khung chat. */
const props = defineProps<{
  target: CrmTarget;
  /** Điện thoại chật nên chỉ để một nút, việc còn lại có trong hồ sơ hoặc nút ba chấm */
  phone: 'profile' | 'reminder';
}>();

const crm = useCrmStore();
const pane = usePane();
const reminding = ref(false);

const labels = computed(() => crm.getCustomerTags(props.target.convId));
const reminders = computed(() => crm.getConvReminders(props.target.convId));
const due = computed(() => crm.getConvDueCount(props.target.convId));
/** Nhiều ô thì hồ sơ chỉ hiện của ô đang chọn */
const shown = computed(() => crm.panelOpen && (!pane || pane.selected.value));
function toggle(): void {
  // Bấm từ ô khác sang: bảng đang mở thì đổi sang khách này, đừng đóng
  if (crm.panelOpen && pane?.justPicked()) return;
  crm.panelOpen = !crm.panelOpen;
}
const known = computed(() => Boolean(crm.getCustomer(props.target.convId)));

const button =
  'relative h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition';
const badge =
  'absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-bold text-white';
const quiet = 'text-slate-400 hover:bg-slate-800 hover:text-white';
</script>

<template>
  <button
    type="button"
    :class="[
      button,
      phone === 'profile' ? 'flex' : 'hidden lg:flex',
      shown
        ? 'bg-(--chat-accent)/25 text-(--chat-tick)'
        : known
          ? 'text-(--chat-tick) hover:bg-slate-800'
          : quiet,
    ]"
    title="Hồ sơ khách: bước, nhãn, số điện thoại, địa chỉ, đơn hàng"
    aria-label="Hồ sơ khách"
    :aria-expanded="shown"
    @click="toggle"
  >
    <Tag class="h-4.5 w-4.5" />
    <span v-if="labels.length" :class="[badge, 'bg-(--chat-accent)']">{{ labels.length }}</span>
  </button>
  <button
    type="button"
    :class="[
      button,
      phone === 'reminder' ? 'flex' : 'hidden lg:flex',
      due ? 'text-rose-300 hover:bg-rose-500/15' : quiet,
    ]"
    title="Hẹn nhắc chăm khách"
    aria-label="Hẹn nhắc"
    @click="reminding = true"
  >
    <AlarmClock class="h-4.5 w-4.5" :class="due ? 'animate-pulse' : ''" />
    <span v-if="reminders.length" :class="[badge, due ? 'bg-[#dc2f2f]' : 'bg-(--chat-accent)']">{{
      reminders.length
    }}</span>
  </button>
  <ReminderModal :open="reminding" :target="target" @close="reminding = false" />
</template>
