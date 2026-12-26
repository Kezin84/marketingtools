<script setup lang="ts">
import { computed } from 'vue';
import { PanelLeftOpen, Search, X } from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import { useLayoutStore } from '@/stores/layout';
import type { MoreItem } from '@/utils/moreMenu';

/** Đầu danh sách tin nhắn của mọi nền tảng: tên, vài nút hay dùng, ô tìm, một hàng lọc. */
const props = withDefaults(
  defineProps<{
    title: string;
    sub: string;
    menu: MoreItem[];
    /** Trang này có cột nick */
    rail?: boolean;
    placeholder?: string;
  }>(),
  { placeholder: 'Tìm tên, số, nội dung' }
);
const search = defineModel<string>('search', { required: true });

const layout = useLayoutStore();
const showRail = (): void => {
  layout.accountRailHidden = false;
};
const items = computed<MoreItem[]>(() =>
  props.rail && layout.isDesktop && layout.accountRailHidden
    ? [...props.menu, { label: 'Hiện cột nick', icon: PanelLeftOpen, run: showRail }]
    : props.menu
);
</script>

<template>
  <header class="shrink-0">
    <div class="flex h-[61px] items-center gap-0.5 pr-1.5 pl-4">
      <slot name="lead" />
      <button
        v-if="rail && layout.accountRailHidden"
        type="button"
        class="icon-btn mr-1 -ml-2.5 max-lg:hidden"
        title="Mở lại cột nick"
        aria-label="Mở lại cột nick"
        @click="showRail"
      >
        <PanelLeftOpen class="h-4.5 w-4.5" />
      </button>
      <div class="min-w-0 flex-1">
        <h1 class="truncate text-[15.5px] leading-snug font-bold text-white">{{ title }}</h1>
        <p class="truncate text-xs text-[#93a3b4]">{{ sub }}</p>
      </div>
      <NewsBell class="lg:hidden" />
      <slot name="actions" />
      <MoreMenu :items="items" label="Tuỳ chọn danh sách" />
    </div>
    <label
      class="mx-3 mb-2.5 flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1 max-lg:h-[42px]"
    >
      <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
      <input
        v-model="search"
        type="search"
        :placeholder="placeholder"
        class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px] [&::-webkit-search-cancel-button]:hidden"
      />
      <button
        v-if="search"
        type="button"
        class="shrink-0 cursor-pointer text-[#93a3b4] hover:text-white"
        aria-label="Xoá ô tìm"
        @click.prevent="search = ''"
      >
        <X class="h-4 w-4" />
      </button>
    </label>
    <slot />
  </header>
</template>
