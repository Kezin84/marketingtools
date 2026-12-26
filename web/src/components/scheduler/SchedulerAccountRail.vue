<script setup lang="ts">
import { computed } from 'vue';
import { Repeat } from 'lucide-vue-next';
import RailItem from '@/components/layout/RailItem.vue';
import TelegramRail from '@/components/layout/TelegramRail.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useSchedulesStore } from '@/stores/schedules';

const props = defineProps<{
  selectedAccountId: string;
  activeMode: 'native' | 'recurring';
}>();

const emit = defineEmits<{
  (e: 'select', accountId: string): void;
  (e: 'select-all-recurring'): void;
}>();

const accountsStore = useAccountsStore();
const schedulesStore = useSchedulesStore();

const activeCampaignsCount = computed(
  () => schedulesStore.campaigns.filter((c) => c.enabled).length
);

const badgeCountByAccount = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {};
  if (props.activeMode === 'native') {
    for (const [accId, list] of Object.entries(accountsStore.nativeScheduledByAccount)) {
      if (list.length > 0) map[accId] = list.length;
    }
  } else {
    for (const c of schedulesStore.campaigns) {
      for (const id of new Set((c.targets || []).map((t) => t.accountId))) {
        map[id] = (map[id] || 0) + 1;
      }
    }
  }
  return map;
});
</script>

<template>
  <TelegramRail
    :selected="selectedAccountId"
    :counts="badgeCountByAccount"
    :count-title="activeMode === 'native' ? 'Bài đang chờ gửi' : 'Lịch lặp có nick này'"
    @select="emit('select', $event)"
  >
    <template #top>
      <RailItem
        name="Tất cả lịch lặp"
        :sub="`${activeCampaignsCount} đang bật · ${schedulesStore.campaigns.length} tổng`"
        :on="selectedAccountId === 'all' && activeMode === 'recurring'"
        :count="schedulesStore.campaigns.length"
        @click="emit('select-all-recurring')"
      >
        <span class="rail-all"><Repeat class="h-1/2 w-1/2" /></span>
      </RailItem>
    </template>
  </TelegramRail>
</template>
