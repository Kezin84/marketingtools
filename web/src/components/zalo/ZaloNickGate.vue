<script setup lang="ts">
import PageGate from '@/components/page/PageGate.vue';
import { useZaloStore } from '@/stores/zalo';

/** Chưa đọc được nick Zalo nào thì hiện lý do, có nick rồi mới hiện trang. */
defineProps<{ ready: boolean }>();
defineSlots<{ default(): unknown }>();
const zalo = useZaloStore();
</script>

<template>
  <slot v-if="ready" />
  <PageGate v-else-if="zalo.loadState === 'idle' || zalo.loadState === 'loading'" loading />
  <PageGate
    v-else-if="zalo.loadState === 'ready'"
    title="Chưa có nick Zalo nào"
    text="Thêm nick Zalo rồi quay lại đây."
  >
    <RouterLink to="/zalo" class="pbtn is-main">Thêm nick Zalo</RouterLink>
  </PageGate>
  <PageGate v-else title="Chưa kết nối được điện thoại" :text="zalo.loadError">
    <button type="button" class="pbtn is-main" @click="zalo.load()">Thử lại</button>
  </PageGate>
</template>
