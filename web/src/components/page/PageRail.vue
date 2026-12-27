<script setup lang="ts">
import { computed, type Component } from 'vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import RailItem from '@/components/layout/RailItem.vue';
import RailShell from '@/components/layout/RailShell.vue';
import { useLayoutStore } from '@/stores/layout';
import type { MoreItem } from '@/utils/moreMenu';
import type { PickRow } from '@/utils/nickPicker';
import { usePagePicker } from '@/utils/pagePicker';
import { useTelegramRailDrag } from '@/utils/railDrag';

/**
 * Cột nick của các trang. Nền tảng nào cũng dùng được, có thể thêm nút gạt ở cuối mỗi dòng.
 * Điện thoại không hiện cột, thay vào đó danh sách này nằm trong nút Nick ở thanh dưới.
 */
const props = defineProps<{
  title: string;
  addTo: string;
  rows: PickRow[];
  /** Dòng đầu: tất cả nick, mẫu chung... */
  top?: { id: string; name: string; short: string; sub: string; count?: number; icon: Component };
  countTitle?: string;
  menu?: MoreItem[];
  /** Nick Telegram: kéo để đổi thứ tự */
  sortable?: boolean;
}>();
const picked = defineModel<string>({ required: true });
defineSlots<{ end?(p: { id: string }): unknown }>();

const layout = useLayoutStore();
const drag = useTelegramRailDrag();
const heads = computed(() =>
  props.rows.map((r, i) => (r.section && r.section !== props.rows[i - 1]?.section ? r.section : ''))
);
usePagePicker(() => ({
  title: props.title,
  sub: `${props.rows.filter((r) => r.live).length}/${props.rows.length} nick đang chạy`,
  top: props.top && { ...props.top, count: props.top.count || 0 },
  picked: picked.value,
  rows: props.rows,
  addTo: props.addTo,
  pick: (id) => (picked.value = id),
}));
</script>

<template>
  <RailShell class="hidden lg:flex" :title="title" :add-to="addTo" :menu="menu">
    <RailItem
      v-if="top"
      :name="top.name"
      :sub="top.sub"
      :on="picked === top.id"
      :count="top.count"
      :count-title="countTitle"
      @click="picked = top.id"
    >
      <span class="rail-all"><component :is="top.icon" class="h-1/2 w-1/2" /></span>
      <template v-if="$slots.end" #end><slot name="end" :id="top.id" /></template>
    </RailItem>
    <template v-for="(r, i) in rows" :key="r.id">
      <p
        v-if="heads[i] && !layout.accountRailCompact"
        class="px-2 pt-3 pb-1 text-xs font-semibold text-[#93a3b4]"
      >
        {{ heads[i] }}
      </p>
      <RailItem
        v-bind="sortable ? drag(r.id) : {}"
        :name="r.name"
        :sub="r.sub"
        :on="picked === r.id"
        :live="r.live"
        :off="r.off"
        :count="r.count"
        :count-title="countTitle"
        @click="picked = r.id"
      >
        <TelegramAvatar
          v-if="r.acc"
          :account-id="r.acc.id"
          entity-id="me"
          :has-photo="r.acc.hasPhoto"
          :name="r.name"
          :fallback-color="r.acc.color"
          size="rail"
        />
        <AccountPicture v-else :src="r.src" :name="r.name" size="rail" />
        <template v-if="$slots.end" #end><slot name="end" :id="r.id" /></template>
      </RailItem>
    </template>
  </RailShell>
</template>
