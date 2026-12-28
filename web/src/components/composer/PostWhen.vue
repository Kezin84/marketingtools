<script setup lang="ts">
import { computed } from 'vue';
import { CalendarClock, ChevronDown, Clock, Repeat, Send } from 'lucide-vue-next';
import BulkStep from '@/components/outreach/BulkStep.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import GapBox from '@/components/posting/GapBox.vue';
import { useComposerStore } from '@/stores/composer';
import { sayWhen, type ComposerDraftConfig } from '@/utils/composerDraft';

/** Bước 3: đăng ngay, hẹn giờ hoặc lặp lại */
defineProps<{ wide: boolean }>();
const emit = defineEmits<{ time: [] }>();
const store = useComposerStore();
const d = computed(() => store.draft);
const MODES = [
  { id: 'now', label: 'Đăng ngay', icon: Send },
  { id: 'native_schedule', label: 'Hẹn giờ', icon: Clock },
  { id: 'recurring_campaign', label: 'Lặp lại', icon: Repeat },
];
const mode = computed({
  get: () => d.value.dispatchMode as string,
  set: (id) => (d.value.dispatchMode = id as ComposerDraftConfig['dispatchMode']),
});
const loop = computed(() => mode.value === 'recurring_campaign');
const min = computed({
  get: () => (loop.value ? d.value.delayMinSec : d.value.nowDelayMinSec),
  set: (n) => (loop.value ? (d.value.delayMinSec = n) : (d.value.nowDelayMinSec = n)),
});
const max = computed({
  get: () => (loop.value ? d.value.delayMaxSec : d.value.nowDelayMaxSec),
  set: (n) => (loop.value ? (d.value.delayMaxSec = n) : (d.value.nowDelayMaxSec = n)),
});
const SPEEDS = [
  ['Liền nhau', 0, 0],
  ['Nhanh', 8, 15],
  ['Vừa', 20, 40],
  ['Chậm', 45, 90],
  ['Rất chậm', 120, 300],
] as const;
const speeds = computed(() => (loop.value ? SPEEDS.slice(1) : SPEEDS));
</script>

<template>
  <BulkStep
    :n="3"
    title="Khi nào đăng"
    :sub="store.own ? `Giờ riêng của ${store.nickName(store.editingNick)}` : ''"
  >
    <template #end>
      <SegTabs
        v-model="mode"
        fit
        label="Khi nào đăng"
        :tabs="MODES"
        :class="wide ? '' : 'w-full'"
      />
    </template>
    <div class="grid gap-2.5" :class="wide && mode !== 'now' ? 'grid-cols-2' : ''">
      <button
        v-if="mode !== 'now'"
        type="button"
        class="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl bg-[#0e1621] px-3 py-2.5 text-left hover:bg-[#121d2a] focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
        aria-haspopup="dialog"
        @click="emit('time')"
      >
        <CalendarClock class="h-4.5 w-4.5 shrink-0 text-(--chat-tick)" />
        <span class="min-w-0 flex-1">
          <span class="block text-[12.5px] leading-snug text-[#93a3b4]">{{
            loop ? 'Lịch lặp' : 'Ngày giờ'
          }}</span>
          <span class="block truncate font-semibold text-white">{{ sayWhen(d) }}</span>
        </span>
        <ChevronDown class="h-4 w-4 shrink-0 text-[#93a3b4]" />
      </button>
      <GapBox v-model:min="min" v-model:max="max" :speeds="speeds" :floor="loop ? 2 : 0" />
    </div>
  </BulkStep>
</template>
