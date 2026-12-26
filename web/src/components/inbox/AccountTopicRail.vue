<script setup lang="ts">
import { computed, ref } from 'vue';
import { CheckCheck, Layers } from 'lucide-vue-next';
import RailItem from '@/components/layout/RailItem.vue';
import TelegramRail from '@/components/layout/TelegramRail.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import { dispatchWorkerCommand } from '@/utils/commands';
import type { MoreItem } from '@/utils/moreMenu';

const props = defineProps<{
  selectedAccountId: string;
}>();

const emit = defineEmits<{
  (e: 'select', accountId: string): void;
}>();

const accountsStore = useAccountsStore();
const confirmModal = useConfirmStore();
const inboxStore = useInboxStore();
const toast = useToastStore();

const markingAll = ref(false);
const picked = computed(() => (props.selectedAccountId === 'all' ? '' : props.selectedAccountId));

async function handleMarkAllRead() {
  const scopeLabel = picked.value
    ? `nick "${accountsStore.getAccountById(picked.value)?.nick || picked.value}"`
    : `tất cả ${accountsStore.orderedAccounts.length} nick`;

  const ok = await confirmModal.ask({
    title: 'Đánh dấu đã xem tất cả',
    message: `Đánh dấu ĐÃ XEM toàn bộ tin nhắn chưa đọc của ${scopeLabel}, cả trong Archive?`,
    detail: 'Trạng thái đã đọc sẽ đồng bộ trực tiếp lên Telegram.',
    confirmText: 'Đã xem hết',
    variant: 'primary',
  });
  if (!ok) return;

  markingAll.value = true;
  try {
    const res = await dispatchWorkerCommand<{ cleared?: number }>(
      'mark_all_read',
      { accountId: props.selectedAccountId, folder: 'all', syncTelegram: true },
      picked.value || undefined
    );
    toast.success(`Đã đánh dấu đã xem ${res.cleared ?? 0} cuộc trò chuyện!`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    markingAll.value = false;
  }
}

const menu = computed<MoreItem[]>(() => [
  {
    label: picked.value ? 'Đã xem hết nick này' : 'Đã xem hết mọi nick',
    icon: CheckCheck,
    disabled: markingAll.value,
    title: 'Tính cả trong Archive',
    run: handleMarkAllRead,
  },
]);
</script>

<template>
  <TelegramRail
    :selected="selectedAccountId"
    :counts="inboxStore.unreadByAccount"
    count-title="Tin chưa đọc"
    :menu="menu"
    @select="emit('select', $event)"
  >
    <template #top>
      <RailItem
        name="Tất cả nick"
        :sub="`${accountsStore.orderedAccounts.length} nick`"
        :on="!picked"
        :count="inboxStore.totalUnread"
        count-title="Tin chưa đọc"
        @click="emit('select', 'all')"
      >
        <span class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
      </RailItem>
    </template>
  </TelegramRail>
</template>
