<script setup lang="ts">
import { PanelLeftOpen } from 'lucide-vue-next';
import NewsBell from '@/components/layout/NewsBell.vue';
import RailResizer from '@/components/layout/RailResizer.vue';
import { useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';

/** Khung của các trang không có cột danh sách: cột nick rồi tới một vùng rộng. */
withDefaults(defineProps<{ title: string; sub?: string }>(), { sub: '' });
defineSlots<{
  rail?(): unknown;
  /** Ảnh nick đang chọn, điện thoại bấm vào để đổi nick */
  lead?(): unknown;
  /** Hàng tab: máy tính nằm trên đầu trang, điện thoại xuống hàng riêng */
  tabs?(): unknown;
  actions?(): unknown;
  filters?(): unknown;
  default(): unknown;
}>();
const layout = useLayoutStore();
const mobile = useMobileAccountStore();
</script>

<template>
  <div class="flex h-full w-full overflow-hidden bg-[#0e1621] text-sm text-slate-200">
    <template v-if="$slots.rail && !(layout.accountRailHidden && layout.isDesktop)">
      <slot name="rail" />
      <RailResizer />
    </template>
    <section class="chat-pane relative flex min-h-0 min-w-0 flex-1 flex-col" :aria-label="title">
      <header
        class="flex min-h-[61px] shrink-0 flex-wrap items-center gap-x-2 gap-y-2.5 border-b border-black/30 bg-[#17212b] pr-2 pl-4 max-lg:pb-2.5"
      >
        <button
          v-if="$slots.rail && layout.accountRailHidden"
          type="button"
          class="icon-btn -ml-2.5 max-lg:hidden"
          title="Mở lại cột nick"
          aria-label="Mở lại cột nick"
          @click="layout.accountRailHidden = false"
        >
          <PanelLeftOpen class="h-4.5 w-4.5" />
        </button>
        <button
          v-if="$slots.lead"
          type="button"
          class="shrink-0 cursor-pointer lg:hidden"
          style="--av: 38px"
          aria-label="Đổi nick"
          @click="mobile.sheetOpen = true"
        >
          <slot name="lead" />
        </button>
        <div class="min-w-0 flex-1 max-lg:h-[61px] max-lg:content-center">
          <h1 class="truncate text-[15.5px] leading-snug font-bold text-white">{{ title }}</h1>
          <p class="truncate text-xs text-[#93a3b4]">{{ sub }}</p>
        </div>
        <NewsBell class="lg:hidden" />
        <div v-if="$slots.tabs" class="max-lg:order-last max-lg:w-full max-lg:pr-2">
          <slot name="tabs" />
        </div>
        <slot name="actions" />
      </header>
      <div v-if="$slots.filters" class="shrink-0 px-3 pt-3 lg:px-5 lg:pt-4">
        <slot name="filters" />
      </div>
      <slot />
    </section>
  </div>
</template>
