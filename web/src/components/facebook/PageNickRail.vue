<script setup lang="ts">
import { Plus } from 'lucide-vue-next';
import FacebookPageRail from '@/components/facebook/FacebookPageRail.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useFacebookStore } from '@/stores/facebook';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import type { RailNick } from '@/utils/facebookRail';

/** Cột Trang và nick của Đăng bài và Bình luận, cùng độ rộng với hộp thư. */
defineProps<{
  scope: string;
  total: number;
  counts: Record<string, number>;
  countTitle: string;
  errors: Record<string, string>;
  nicks: RailNick[];
}>();
const emit = defineEmits<{ select: [scope: string] }>();

const fb = useFacebookStore();
const layoutStore = useLayoutStore();
</script>

<template>
  <template v-if="!layoutStore.accountRailHidden && (fb.enabledPages.length || nicks.length)">
    <FacebookPageRail
      class="hidden lg:flex"
      :scope="scope"
      all-name="Tất cả Trang"
      :total="total"
      :counts="counts"
      :count-title="countTitle"
      :errors="errors"
      :nicks="nicks"
      @select="emit('select', $event)"
    >
      <template #default="{ compact }">
        <RouterLink
          to="/facebook/personal"
          class="flex items-center gap-2 rounded-xl py-2 text-xs font-semibold text-violet-300 transition hover:bg-slate-800/50"
          :class="compact ? 'justify-center px-1.5' : 'px-3'"
          title="Thêm nick cá nhân"
        >
          <Plus class="h-4 w-4 shrink-0" />
          <span v-if="!compact">Thêm nick cá nhân</span>
        </RouterLink>
      </template>
    </FacebookPageRail>
    <PaneResizer
      v-model="layoutStore.accountRailWidth"
      :min="172"
      :max="340"
      :default-width="LAYOUT_DEFAULTS.accountRailWidth"
      :collapsed="layoutStore.accountRailCompact"
      :collapsed-width="72"
      :collapse-threshold="125"
      :expand-threshold="140"
      tooltip="Kéo đổi rộng cột này · Kéo sát trái để thu gọn · Nhấn đúp để mặc định"
      @collapse="layoutStore.accountRailCompact = true"
      @expand="layoutStore.accountRailCompact = false"
    />
  </template>
</template>
