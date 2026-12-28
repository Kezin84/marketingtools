<script setup lang="ts">
import ChatSidePanel from '@/components/common/ChatSidePanel.vue';
import KhoPanel from '@/components/kho/KhoPanel.vue';
import { useKhoStore } from '@/stores/kho';
import type { KhoComposer } from '@/utils/khoComposer';

/** Kho nội dung ở cột bên phải khung chat. */
defineProps<{ composer: KhoComposer; convId: string }>();

const kho = useKhoStore();
const close = (): void => {
  kho.open = false;
};
</script>

<template>
  <ChatSidePanel :open="kho.open" label="Kho nội dung" :conv-id="convId" wide @close="close">
    <KhoPanel :composer="composer" @close="close" />
  </ChatSidePanel>
</template>
