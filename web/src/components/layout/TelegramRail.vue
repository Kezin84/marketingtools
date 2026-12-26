<script setup lang="ts">
import { computed } from 'vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import RailItem from '@/components/layout/RailItem.vue';
import RailShell from '@/components/layout/RailShell.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { AccountDoc } from '@/types';
import type { MoreItem } from '@/utils/moreMenu';
import { useTelegramRailDrag } from '@/utils/railDrag';
import { telegramNickState } from '@/utils/nickState';

/** Cột nick Telegram của Tin nhắn, Đăng bài, Lịch hẹn và Chào khách. Dòng đầu đặt vào slot `top`. */
const props = defineProps<{
  selected: string;
  /** Số ở từng nick */
  counts: Record<string, number>;
  countTitle: string;
  /** Dòng nhỏ dưới tên, thay cho @username */
  subs?: Record<string, string>;
  menu?: MoreItem[];
}>();
const emit = defineEmits<{ select: [accountId: string] }>();

const accounts = useAccountsStore();
const drag = useTelegramRailDrag();
const rows = computed(() =>
  accounts.orderedAccounts.map((acc) => {
    const state = telegramNickState(acc);
    return { acc, state, sub: state.off ? state.sub : props.subs?.[acc.id] || state.sub };
  })
);
defineSlots<{ top(): unknown; tag(p: { acc: AccountDoc }): unknown }>();
</script>

<template>
  <RailShell title="Nick Telegram" add-to="/accounts" add-label="Thêm nick Telegram" :menu="menu">
    <slot name="top" />
    <RailItem
      v-for="{ acc, state, sub } in rows"
      :key="acc.id"
      v-bind="drag(acc.id)"
      :name="acc.nick"
      :sub="sub"
      :on="selected === acc.id"
      :live="state.live"
      :off="state.off"
      :count="counts[acc.id]"
      :count-title="countTitle"
      @click="emit('select', acc.id)"
    >
      <TelegramAvatar
        :account-id="acc.id"
        entity-id="me"
        :has-photo="acc.hasPhoto"
        :name="acc.nick"
        :fallback-color="acc.color"
        size="rail"
      />
      <template #tag><slot name="tag" :acc="acc" /></template>
    </RailItem>
  </RailShell>
</template>
