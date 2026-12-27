<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import { useLayoutStore } from '@/stores/layout';

/** Khi trang chưa có gì để hiện: đang hỏi worker, chưa kết nối được, chưa có nick. */
const props = defineProps<{ loading?: boolean; title?: string; text?: string }>();
// Đang tải thì chưa hiện hàng tab ở đầu trang, để lúc xong nội dung không bị xô xuống rồi xô lên
const layout = useLayoutStore();
watch(
  () => Boolean(props.loading),
  (now, was) => {
    if (now) layout.tabsInPage++;
    else if (was) layout.tabsInPage--;
  },
  { immediate: true }
);
onBeforeUnmount(() => props.loading && layout.tabsInPage--);
</script>

<template>
  <div class="flex h-full flex-col items-center justify-center gap-3 bg-[#0e1621] p-6 text-center">
    <template v-if="loading">
      <Loader2 class="h-6 w-6 animate-spin text-(--chat-tick)" />
      <p class="text-sm text-slate-400">Đang kết nối điện thoại...</p>
    </template>
    <template v-else>
      <h1 class="text-base font-bold text-white">{{ title }}</h1>
      <p class="max-w-md text-sm text-slate-400">{{ text }}</p>
      <div class="flex flex-wrap justify-center gap-2"><slot /></div>
    </template>
  </div>
</template>
