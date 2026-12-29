<script setup lang="ts">
import { computed } from 'vue';
import { Layers, Plus } from 'lucide-vue-next';
import FacebookPageRail from '@/components/facebook/FacebookPageRail.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useChatPlatform } from '@/utils/chatPlatform';
import { facebookPagePicture, type FacebookStatus } from '@/utils/facebookApi';
import type { RailNick } from '@/utils/facebookRail';
import { usePagePicker } from '@/utils/pagePicker';

/** Cột Trang và nick của Đăng bài, Bình luận. Điện thoại thì chọn ở nút Nick thanh dưới. */
const props = withDefaults(
  defineProps<{
    scope: string;
    nicks: RailNick[];
    allName?: string;
    total?: number;
    counts?: Record<string, number>;
    countTitle?: string;
    errors?: Record<string, string>;
    pages?: FacebookStatus['pages'];
  }>(),
  {
    allName: 'Tất cả Trang',
    total: 0,
    counts: () => ({}),
    countTitle: '',
    errors: () => ({}),
  }
);
const emit = defineEmits<{ select: [scope: string] }>();
const fb = useFacebookStore();
const messenger = useChatPlatform('messenger');
const menu = [{ label: 'Thêm nick cá nhân', icon: Plus, to: '/facebook/personal' }];
const pageList = computed(() => props.pages ?? fb.apiEnabledPages);
const sub = computed(() => `${pageList.value.length} Trang`);

usePagePicker(() => ({
  title: 'Chọn Trang hoặc nick',
  sub: `${pageList.value.length} Trang, ${props.nicks.length} nick`,
  top: {
    id: 'all',
    name: props.allName,
    short: 'Trang',
    sub: sub.value,
    count: props.total,
    icon: Layers,
  },
  picked: props.scope,
  addTo: '/facebook/pages',
  rows: [
    ...props.nicks.map((n) => ({
      id: `nick:${n.id}`,
      name: n.name,
      live: !n.bad && !n.busy,
      off: n.bad,
      sub: n.label,
      count: n.count,
      src: messenger.nickAvatar(n.id),
      section: 'Nick cá nhân',
    })),
    ...pageList.value.map((p) => ({
      id: `page:${p.id}`,
      name: p.name,
      live: !props.errors[p.id],
      off: Boolean(props.errors[p.id]),
      sub: props.errors[p.id] ? 'Đang lỗi' : 'Trang',
      count: props.counts[p.id] || 0,
      src: facebookPagePicture(p.id),
      section: 'Trang',
    })),
  ],
  pick: (id) => emit('select', id),
}));
</script>

<template>
  <FacebookPageRail
    class="hidden lg:flex"
    :scope="scope"
    :all-name="allName"
    :total="total"
    :counts="counts"
    :count-title="countTitle"
    :errors="errors"
    :nicks="nicks"
    :pages="pageList"
    :menu="menu"
    @select="emit('select', $event)"
  />
</template>
