<script setup lang="ts">
import { computed, ref } from 'vue';
import { CalendarClock, Pause, Repeat, Search } from 'lucide-vue-next';
import ListRow from '@/components/page/ListRow.vue';
import type { ScheduledCampaignDoc } from '@/types';
import { foldText } from '@/utils/listChips';
import {
  campaignState,
  campaignTitle,
  sayMoment,
  sayRepeat,
  type CalendarCard,
} from '@/utils/postCalendar';

/** Mọi lịch dưới dạng danh sách, có cả lịch đã xong và lịch ở xa hơn tuần đang xem. */
const props = defineProps<{
  cards: CalendarCard[];
  campaigns: ScheduledCampaignDoc[];
  picked: string;
}>();
const emit = defineEmits<{ card: [c: CalendarCard]; campaign: [id: string] }>();
const search = ref('');
const has = (s: string): boolean => foldText(s).includes(foldText(search.value.trim()));

const once = computed(() =>
  props.cards.filter((c) => has(`${c.title} ${c.items!.map((i) => i.chatTitle).join(' ')}`))
);
const lots = computed(() =>
  props.campaigns.filter((c) =>
    has(`${campaignTitle(c)} ${c.targets.map((t) => t.chatTitle).join(' ')}`)
  )
);
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-3 lg:p-5">
    <label class="relative block max-w-md">
      <Search class="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#93a3b4]" />
      <input
        v-model="search"
        type="search"
        class="field !bg-[#17212b] !pl-9"
        placeholder="Tìm bài hoặc nhóm"
        aria-label="Tìm bài hoặc nhóm"
      />
    </label>
    <div class="mt-4 grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
      <section class="rounded-2xl bg-[#17212b] p-2">
        <h2 class="px-2.5 pt-1.5 pb-1 font-bold text-white">Hẹn trên Telegram</h2>
        <ListRow
          v-for="c in once"
          :key="c.key"
          :title="c.title"
          :sub="`${sayMoment(c.at)} · ${c.sub}`"
          :icon="CalendarClock"
          :on="picked === c.key"
          :tone="c.tone === 'done' ? 'mute' : 'main'"
          @click="emit('card', c)"
        />
        <p v-if="!once.length" class="px-4 py-8 text-center text-[#93a3b4]">
          {{ search ? 'Không có bài nào khớp.' : 'Chưa hẹn bài nào.' }}
        </p>
      </section>
      <section class="rounded-2xl bg-[#17212b] p-2">
        <h2 class="px-2.5 pt-1.5 pb-1 font-bold text-white">App tự đăng</h2>
        <ListRow
          v-for="c in lots"
          :key="c.id"
          :title="campaignTitle(c)"
          :icon="c.enabled ? (c.mode === 'once_multi' ? CalendarClock : Repeat) : Pause"
          :tone="c.enabled && c.nextRunAt ? (c.mode === 'once_multi' ? 'main' : 'good') : 'mute'"
          :on="picked === c.id"
          @click="emit('campaign', c.id)"
        >
          <template #sub>
            <span class="block truncate text-[13px] text-(--dim)"
              >{{ sayRepeat(c) }} · {{ c.targets.length }} nhóm</span
            >
            <span
              class="block truncate text-[13px]"
              :class="c.enabled ? 'text-(--dim)' : 'text-[#ffc857]'"
              >{{ campaignState(c) }}</span
            >
          </template>
        </ListRow>
        <p v-if="!lots.length" class="px-4 py-8 text-center text-[#93a3b4]">
          {{ search ? 'Không có lịch nào khớp.' : 'Chưa có lịch lặp hoặc lịch nhiều nhóm.' }}
        </p>
      </section>
    </div>
  </div>
</template>
