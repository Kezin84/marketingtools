<script setup lang="ts">
import { computed } from 'vue';
import ReplyEditor from '@/components/autoreply/ReplyEditor.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import type { AutoReplyAccount, AutoReplyStatus } from '@/utils/autoReplyMenu';
import { dispatchWorkerCommand } from '@/utils/commands';

const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();

const accounts = computed<AutoReplyAccount[]>(() =>
  accountsStore.orderedAccounts.map((a) => ({
    id: a.id,
    name: a.nick,
    channel: 'telegram',
    acc: a,
    live: a.status === 'online',
  }))
);
const loadStatus = () =>
  dispatchWorkerCommand<AutoReplyStatus>('get_auto_reply_status', {}, undefined, 8_000);
</script>

<template>
  <ReplyEditor
    platform="telegram"
    :accounts="accounts"
    :settings="inboxStore.autoReplySettings"
    :save="inboxStore.saveAutoReplySettings"
    :load-status="loadStatus"
  />
</template>
