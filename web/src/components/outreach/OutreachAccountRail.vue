<script setup lang="ts">
import { computed } from 'vue';
import { Layers } from 'lucide-vue-next';
import RailItem from '@/components/layout/RailItem.vue';
import TelegramRail from '@/components/layout/TelegramRail.vue';
import { useBulkDmStore } from '@/stores/bulkDm';

defineProps<{
  selectedAccountId: string;
}>();

const emit = defineEmits<{
  (e: 'select', accountId: string): void;
}>();

const bulkDmStore = useBulkDmStore();
const subs = computed(() =>
  Object.fromEntries(
    Object.entries(bulkDmStore.statsByAccount).map(([id, s]) => [
      id,
      s.running
        ? 'Đang gửi lời chào'
        : `${s.campaigns} đợt · ${s.sent} gửi${s.failed ? ` · ${s.failed} lỗi` : ''}`,
    ])
  )
);
</script>

<template>
  <TelegramRail
    :selected="selectedAccountId"
    :counts="bulkDmStore.runningCountByAccount"
    count-title="Đợt đang chạy"
    :subs="subs"
    @select="emit('select', $event)"
  >
    <template #top>
      <RailItem
        name="Tổng quan & Đa nick"
        :sub="
          bulkDmStore.runningCount > 0
            ? `${bulkDmStore.runningCount} đang chạy · ${bulkDmStore.campaigns.length} đợt`
            : `${bulkDmStore.campaigns.length} đợt đã lưu`
        "
        :on="selectedAccountId === '__multi__'"
        :count="bulkDmStore.runningCount"
        count-title="Đợt đang chạy"
        @click="emit('select', '__multi__')"
      >
        <span class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
      </RailItem>
    </template>
  </TelegramRail>
</template>
