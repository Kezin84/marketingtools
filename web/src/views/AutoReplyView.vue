<script setup lang="ts">
import { computed } from 'vue';
import AutoReplyEditor from '@/components/autoreply/AutoReplyEditor.vue';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import type { AutoReplyAccount, AutoReplyStatus } from '@/utils/autoReplyMenu';
import { dispatchWorkerCommand } from '@/utils/commands';

const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();

const accounts = computed<AutoReplyAccount[]>(() =>
  accountsStore.orderedAccounts.map((a) => ({ id: a.id, name: a.nick, channel: 'telegram' }))
);
const loadStatus = () =>
  dispatchWorkerCommand<AutoReplyStatus>('get_auto_reply_status', {}, undefined, 8_000);
</script>

<template>
  <AutoReplyEditor
    platform="telegram"
    :accounts="accounts"
    :settings="inboxStore.autoReplySettings"
    :save="inboxStore.saveAutoReplySettings"
    :load-status="loadStatus"
  >
    <template #avatar="{ account }">
      <TelegramAvatar
        :account-id="account.id"
        entity-id="me"
        :has-photo="accountsStore.getAccountById(account.id)?.hasPhoto !== false"
        :name="account.name"
        :fallback-color="accountsStore.getAccountById(account.id)?.color"
        size="sm"
      />
    </template>
    <template #picker="{ scope, select, status, template }">
      <AccountSelectDropdown
        :model-value="scope"
        :top-option="{
          value: 'default',
          label: `Mẫu chung (Mặc định · ${accounts.length} acc)`,
          subtitle: 'Áp dụng cho các nick chọn dùng mẫu chung',
          badge: template.enabled ? 'Đang bật' : 'Tắt',
          badgeActive: template.enabled,
        }"
        :status-by-account="status"
        @update:model-value="select"
      />
    </template>
  </AutoReplyEditor>
</template>
