<script setup lang="ts">
import { computed } from 'vue';
import { Ellipsis, Maximize2, Minimize2, UserRoundSearch, X } from 'lucide-vue-next';
import { paneKey, useSplitStore } from '@/stores/split';
import { useLayoutStore } from '@/stores/layout';
import { useSplitChats } from '@/utils/splitChats';
import { usePane } from '@/utils/splitPane';

/** Các nút của ô, nằm cuối dòng tên khách: khách chờ, nút phụ, phóng to, đóng. */
const pane = usePane()!;
const split = useSplitStore();
const layout = useLayoutStore();
const { queue, openNext, byKey } = useSplitChats();

const row = computed(() => {
  const chat = split.shown[pane.index.value];
  return chat ? byKey.value.get(paneKey(chat)) : undefined;
});
const oldest = computed(() => queue.value[0]);
</script>

<template>
  <span
    v-if="row && !pane.selected.value && (row.unread || row.someUnread)"
    class="count"
    :class="[row.muted ? 'is-mute' : '', row.unread ? '' : 'is-dot']"
    title="Tin chưa đọc"
    >{{ row.unread > 99 ? '99+' : row.unread || '' }}</span
  >
  <div class="pane-tools flex shrink-0 items-center">
    <button
      v-if="oldest && pane.selected.value"
      type="button"
      class="pane-next mr-1 flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-white/8 px-2.5 text-xs font-semibold whitespace-nowrap text-slate-100 transition hover:bg-white/14"
      :title="`Mở khách chờ lâu nhất vào ô này: ${oldest.name}`"
      :aria-label="`Khách chờ, còn ${queue.length}`"
      @click="openNext(pane.index.value)"
    >
      <UserRoundSearch class="h-4 w-4 shrink-0 text-amber-300" />
      <span class="pane-next-text">Khách chờ</span>
      <span class="pane-next-count tabular-nums">{{ queue.length }}</span>
    </button>
    <button
      type="button"
      class="pane-more icon-btn"
      :class="pane.more.value ? 'is-on' : ''"
      title="Gọi, hồ sơ khách, trả lời AI"
      aria-label="Gọi, hồ sơ khách, trả lời AI"
      :aria-expanded="pane.more.value"
      @click="pane.more.value = !pane.more.value"
    >
      <Ellipsis class="h-4.5 w-4.5" />
    </button>
    <button
      v-if="layout.isDesktop && split.board.size > 1"
      type="button"
      class="pane-zoom icon-btn"
      :title="split.zoomed ? 'Trở lại chia ô' : 'Phóng to ô này'"
      :aria-label="split.zoomed ? 'Trở lại chia ô' : 'Phóng to ô này'"
      @click="split.toggleZoom(pane.index.value)"
    >
      <component :is="split.zoomed ? Minimize2 : Maximize2" class="h-4 w-4" />
    </button>
    <button
      type="button"
      class="icon-btn"
      title="Đóng ô này"
      aria-label="Đóng ô này"
      @click="split.close(pane.index.value)"
    >
      <X class="h-4.5 w-4.5" />
    </button>
  </div>
</template>
