<script setup lang="ts">
import { computed } from 'vue';
import { AlarmClock } from 'lucide-vue-next';
import { useCrmStore } from '@/stores/crm';
import { stageOf } from '@/utils/crmTarget';
import { formatDateTimeVN } from '@/utils/time';

/** Bước của khách và hẹn nhắc, hiện ở dòng cuộc trò chuyện. Chưa có hồ sơ thì không hiện gì. */
const props = defineProps<{ convId: string }>();
const crm = useCrmStore();
const stage = computed(() => stageOf(crm.getCustomer(props.convId)?.tags));
const reminder = computed(() => crm.getConvReminders(props.convId)[0]);
</script>

<template>
  <span v-if="stage || reminder" class="side-chips ml-auto flex shrink-0 items-center gap-1">
    <span
      v-if="reminder"
      class="side-chip flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] leading-4 font-semibold"
      :class="reminder.status === 'due' ? 'bg-rose-500/20 text-rose-300' : 'text-amber-300'"
      :title="`${formatDateTimeVN(reminder.dueAt)}: ${reminder.note}`"
    >
      <AlarmClock class="h-3 w-3" aria-label="Có hẹn nhắc" />
      <template v-if="reminder.status === 'due'">Đến hẹn</template>
    </span>
    <span
      v-if="stage"
      class="side-chip rounded-full px-2 py-0.5 text-[11px] leading-4 font-semibold"
      :style="{ backgroundColor: `${stage.color}24`, color: stage.color }"
    >
      {{ stage.label }}
    </span>
  </span>
</template>
