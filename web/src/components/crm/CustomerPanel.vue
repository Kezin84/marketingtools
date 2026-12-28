<script setup lang="ts">
import ChatSidePanel from '@/components/common/ChatSidePanel.vue';
import CustomerProfile from '@/components/crm/CustomerProfile.vue';
import { useCrmStore } from '@/stores/crm';
import type { CrmTarget } from '@/utils/crmTarget';
import type { CustomerLine } from '@/utils/customerText';

/** Hồ sơ khách ở cột bên phải khung chat. */
defineProps<{ target: CrmTarget; lines: CustomerLine[] }>();

const crm = useCrmStore();
const close = (): void => {
  crm.panelOpen = false;
};
</script>

<template>
  <ChatSidePanel :open="crm.panelOpen" label="Hồ sơ khách" :conv-id="target.convId" @close="close">
    <CustomerProfile :key="target.convId" :target="target" :lines="lines" @close="close" />
  </ChatSidePanel>
</template>
