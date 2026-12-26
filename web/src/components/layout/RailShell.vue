<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { PanelLeftClose, PanelLeftOpen, Plus, X } from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import PlatformTabs from '@/components/layout/PlatformTabs.vue';
import { RAIL_NARROW, useLayoutStore } from '@/stores/layout';
import type { MoreItem } from '@/utils/moreMenu';
import { usePlatformTabs } from '@/utils/platformTabs';

/** Khung cột nick: tiêu đề, chuông tin mới, nút ba chấm, ô đổi nền tảng. Kéo hẹp thì còn ảnh và tên ngắn. */
const props = withDefaults(
  defineProps<{
    title: string;
    addTo?: string;
    addLabel?: string;
    menu?: MoreItem[];
  }>(),
  { addTo: '', addLabel: 'Thêm nick', menu: () => [] }
);

const layout = useLayoutStore();
const { active } = usePlatformTabs();
onMounted(() => layout.railCount++);
onBeforeUnmount(() => layout.railCount--);

const compact = computed(() => layout.accountRailCompact);
const width = computed(() =>
  layout.isDesktop
    ? { width: `${compact.value ? RAIL_NARROW : layout.accountRailWidth}px` }
    : undefined
);
const items = computed<MoreItem[]>(() => [
  ...(props.addTo ? [{ label: props.addLabel, icon: Plus, to: props.addTo }] : []),
  ...props.menu,
  {
    label: compact.value ? 'Mở rộng cột nick' : 'Thu hẹp cột nick',
    icon: compact.value ? PanelLeftOpen : PanelLeftClose,
    run: () => {
      layout.accountRailCompact = !layout.accountRailCompact;
    },
  },
  {
    label: 'Ẩn cột nick',
    icon: X,
    run: () => {
      layout.accountRailHidden = true;
    },
  },
]);
</script>

<template>
  <aside
    :aria-label="title"
    :style="width"
    class="h-full shrink-0 flex-col overflow-hidden border-r border-black/30 bg-[#17212b]"
    :class="layout.isResizing ? '' : 'transition-[width] duration-200 ease-out'"
  >
    <div
      class="flex h-[61px] shrink-0 items-center"
      :class="compact ? 'justify-center gap-0.5' : 'gap-0.5 pr-1.5 pl-4'"
    >
      <div v-if="!compact" class="min-w-0 flex-1">
        <h2 class="truncate text-[15.5px] leading-snug font-bold text-white">{{ title }}</h2>
        <p
          class="truncate text-xs"
          :class="active.running.tone"
          :title="active.running.hint"
        >
          {{ active.running.text }} đang chạy
        </p>
      </div>
      <NewsBell />
      <MoreMenu :items="items" label="Tuỳ chọn cột nick" />
    </div>
    <PlatformTabs class="shrink-0 pb-2" :class="compact ? 'px-1.5' : 'px-2'" />
    <div class="min-h-0 flex-1 overflow-y-auto pt-1 pb-2.5" :class="compact ? 'px-1.5' : 'px-2'">
      <slot />
    </div>
  </aside>
</template>
