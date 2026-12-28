<script setup lang="ts">
import { computed } from 'vue';
import { TriangleAlert } from 'lucide-vue-next';
import { useKhoNicks } from '@/utils/kho';

/** Nhắc khi nội dung đang soạn lấy từ kho của nick khác. */
const props = defineProps<{ nicks: string[] }>();
const all = useKhoNicks();
const names = computed(() =>
  props.nicks
    .map((key) => all.value.find((n) => n.key === key)?.name || 'một nick đã gỡ')
    .join(', ')
);
</script>

<template>
  <p
    v-if="nicks.length"
    role="status"
    class="kho-note mb-2 flex items-center gap-2.5 rounded-xl bg-amber-500/14 px-3 py-2 text-[13px] font-semibold text-amber-200"
  >
    <TriangleAlert class="h-4 w-4 shrink-0" />
    <span class="min-w-0">Nội dung này lấy từ kho {{ names }}</span>
  </p>
</template>
