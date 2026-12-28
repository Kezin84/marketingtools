<script setup lang="ts">
import { PanelLeftOpen, Search, X } from 'lucide-vue-next';
import NewsBell from '@/components/layout/NewsBell.vue';
import { useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';

/** Cột danh sách của các trang: tên trang, nút, ô tìm, hàng lọc, rồi tới các dòng. */
withDefaults(
  defineProps<{
    title: string;
    sub?: string;
    /** Trang này có cột nick */
    rail?: boolean;
    /** Nằm trong một bảng khác, không phải danh sách chính của trang */
    inside?: boolean;
    /** Có thì hiện ô tìm */
    placeholder?: string;
  }>(),
  { sub: '', placeholder: '' }
);
const search = defineModel<string>('search', { default: '' });
defineSlots<{
  lead?(): unknown;
  actions?(): unknown;
  top?(): unknown;
  filters?(): unknown;
  default(): unknown;
  foot?(): unknown;
}>();
const layout = useLayoutStore();
const mobile = useMobileAccountStore();
</script>

<template>
  <section
    class="flex h-full min-h-0 w-full min-w-0 flex-col border-r border-black/30 bg-[#17212b]"
    :aria-label="title"
  >
    <header class="shrink-0">
      <div class="flex h-[61px] items-center gap-0.5 pr-2 pl-4">
        <button
          v-if="rail && layout.accountRailHidden"
          type="button"
          class="icon-btn mr-1 -ml-2.5 max-lg:hidden"
          title="Mở lại cột nick"
          aria-label="Mở lại cột nick"
          @click="layout.accountRailHidden = false"
        >
          <PanelLeftOpen class="h-4.5 w-4.5" />
        </button>
        <button
          v-if="$slots.lead"
          type="button"
          class="mr-2.5 shrink-0 cursor-pointer lg:hidden"
          style="--av: 38px"
          aria-label="Đổi nick"
          @click="mobile.sheetOpen = true"
        >
          <slot name="lead" />
        </button>
        <div class="min-w-0 flex-1">
          <h1 class="truncate text-[15.5px] leading-snug font-bold text-white">{{ title }}</h1>
          <p class="truncate text-xs text-[#93a3b4]">{{ sub }}</p>
        </div>
        <NewsBell v-if="!inside" class="lg:hidden" />
        <slot name="actions" />
      </div>
      <slot name="top" />
      <label
        v-if="placeholder"
        class="mx-3 mb-2.5 flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1 max-lg:h-[42px]"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          :placeholder="placeholder"
          :aria-label="placeholder"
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
      <slot name="filters" />
    </header>
    <div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2.5"><slot /></div>
    <footer v-if="$slots.foot" class="shrink-0 border-t border-black/25 px-3 py-2.5">
      <slot name="foot" />
    </footer>
  </section>
</template>
