<script setup lang="ts">
import { computed } from 'vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import PageWide from '@/components/page/PageWide.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import type { MoreItem } from '@/utils/moreMenu';
import type { PostTab } from '@/utils/postView';

/** Khung trang Đăng bài của mọi nền tảng: soạn bài, đã hẹn, đang đăng, đã đăng. */
const props = defineProps<{
  sub: string;
  /** Số bài đang hẹn, đang đăng */
  plans: number;
  live: number;
  menu?: MoreItem[];
}>();
const tab = defineModel<PostTab>({ required: true });
defineSlots<{
  rail(): unknown;
  lead?(): unknown;
  compose(): unknown;
  plan(): unknown;
  live(): unknown;
  done(): unknown;
}>();
const picked = computed({
  get: () => tab.value,
  set: (id: string) => (tab.value = id as PostTab),
});
const tabs = computed(() => [
  { id: 'new', label: 'Soạn bài' },
  { id: 'plan', label: 'Đã hẹn', count: props.plans },
  // Chỉ hiện khi đang có đợt chạy, để hàng tab khỏi dài
  ...(props.live || tab.value === 'live'
    ? [{ id: 'live', label: 'Đang đăng', count: props.live }]
    : []),
  { id: 'done', label: 'Đã đăng' },
]);
</script>

<template>
  <PageWide title="Đăng bài" :sub="sub">
    <template #rail><slot name="rail" /></template>
    <template v-if="$slots.lead" #lead><slot name="lead" /></template>
    <template #tabs><SegTabs v-model="picked" fit label="Phần của trang" :tabs="tabs" /></template>
    <template #actions>
      <NewsBell class="max-lg:hidden" />
      <MoreMenu v-if="menu?.length" :items="menu" label="Tuỳ chọn" />
    </template>
    <slot v-if="tab === 'new'" name="compose" />
    <slot v-else-if="tab === 'plan'" name="plan" />
    <slot v-else-if="tab === 'live'" name="live" />
    <slot v-else name="done" />
  </PageWide>
</template>
