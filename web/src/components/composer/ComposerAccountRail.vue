<script setup lang="ts">
import { computed } from 'vue';
import { CheckCircle2, Trash2 } from 'lucide-vue-next';
import RailItem from '@/components/layout/RailItem.vue';
import TelegramRail from '@/components/layout/TelegramRail.vue';
import type { CampaignTarget } from '@/types';

const props = defineProps<{
  selectedAccountId: string;
  targets: CampaignTarget[];
  scriptBadgeByAccount?: Record<string, { postsCount: number; scriptsCount: number }>;
}>();

const emit = defineEmits<{
  (e: 'select', accountId: string): void;
  (e: 'clear-targets'): void;
}>();

const targetCountByAccount = computed<Record<string, number>>(() => {
  const counts: Record<string, number> = {};
  for (const t of props.targets) counts[t.accountId] = (counts[t.accountId] || 0) + 1;
  return counts;
});

/** Nhãn nhỏ cạnh tên: nick này đã lưu kịch bản hay soạn bài riêng */
function scriptTag(accountId: string) {
  const b = props.scriptBadgeByAccount?.[accountId];
  if (!b) return null;
  if (b.scriptsCount > 0) {
    return {
      text: `${b.scriptsCount} KB`,
      cls: 'bg-violet-500/20 text-violet-300',
      title: `${b.scriptsCount} kịch bản (nhóm + lịch) đã lưu cho nick này`,
    };
  }
  return {
    text: b.postsCount > 1 ? `${b.postsCount} bài` : 'Riêng',
    cls: 'bg-emerald-500/20 text-emerald-300',
    title: `Đã soạn riêng (${b.postsCount} bài)`,
  };
}
</script>

<template>
  <TelegramRail
    :selected="selectedAccountId"
    :counts="targetCountByAccount"
    count-title="Nhóm đã chọn để đăng"
    :menu="[
      {
        label: 'Bỏ chọn mọi nhóm đích',
        icon: Trash2,
        disabled: targets.length === 0,
        run: () => emit('clear-targets'),
      },
    ]"
    @select="emit('select', $event)"
  >
    <template #top>
      <RailItem
        name="Đích đã chọn"
        :sub="
          targets.length
            ? `${targets.length} đích · ${Object.keys(targetCountByAccount).length} nick`
            : 'Chưa chọn nhóm nào'
        "
        :on="selectedAccountId === '__selected__'"
        :count="targets.length"
        @click="emit('select', '__selected__')"
      >
        <span class="rail-all"><CheckCircle2 class="h-1/2 w-1/2" /></span>
      </RailItem>
    </template>
    <template #tag="{ acc }">
      <span
        v-if="scriptTag(acc.id)"
        class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-3 font-bold"
        :class="scriptTag(acc.id)!.cls"
        :title="scriptTag(acc.id)!.title"
        >{{ scriptTag(acc.id)!.text }}</span
      >
    </template>
  </TelegramRail>
</template>
