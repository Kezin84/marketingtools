<script setup lang="ts">
import { Plus } from 'lucide-vue-next';
import FacebookPageRail from '@/components/facebook/FacebookPageRail.vue';
import RailResizer from '@/components/layout/RailResizer.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useLayoutStore } from '@/stores/layout';
import type { RailNick } from '@/utils/facebookRail';

/** Cột Trang và nick của Đăng bài và Bình luận, cùng độ rộng với trang tin nhắn. */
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
const menu = [{ label: 'Thêm nick cá nhân', icon: Plus, to: '/facebook/personal' }];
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
      :menu="menu"
      @select="emit('select', $event)"
    />
    <RailResizer />
  </template>
</template>
