<script setup lang="ts">
import { ref } from 'vue';
import type { ListChip } from '@/utils/listChips';

/** Một hàng nút lọc, dài quá thì cuộn ngang (lăn chuột cũng được). */
defineProps<{ chips: ListChip[] }>();
const emit = defineEmits<{ pick: [id: string] }>();
const row = ref<HTMLElement | null>(null);

function onWheel(e: WheelEvent): void {
  const el = row.value!;
  if (e.deltaX || el.scrollWidth <= el.clientWidth) return;
  e.preventDefault();
  el.scrollLeft += e.deltaY;
}
function pick(e: MouseEvent, id: string): void {
  emit('pick', id);
  (e.currentTarget as HTMLElement).scrollIntoView({
    behavior: 'smooth',
    inline: 'center',
    block: 'nearest',
  });
}
</script>

<template>
  <div
    ref="row"
    role="group"
    aria-label="Lọc cuộc trò chuyện"
    class="no-scrollbar flex gap-1.5 overflow-x-auto px-3 pb-2.5 [mask-image:linear-gradient(to_right,transparent,#000_12px,#000_calc(100%-20px),transparent)]"
    @wheel="onWheel"
  >
    <button
      v-for="c in chips"
      :key="c.id"
      type="button"
      class="chip"
      :class="c.on ? 'is-on' : ''"
      :title="c.title"
      :aria-pressed="c.on"
      @click="pick($event, c.id)"
    >
      <component :is="c.icon" v-if="c.icon" class="h-3.5 w-3.5 shrink-0" />
      {{ c.label }}
      <span
        v-if="c.count"
        class="tabular-nums"
        :class="c.on ? 'opacity-85' : 'text-(--chat-tick)'"
        >{{ c.count > 99 ? '99+' : c.count }}</span
      >
    </button>
  </div>
</template>
