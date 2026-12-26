<script setup lang="ts">
import type { NavItem, NavTone } from '@/utils/navMenu';

/** Một mục trong menu trái */
defineProps<{
  item: NavItem;
  active: boolean;
  thin: boolean;
  /** Nằm trên nền tối của ô Dùng chung */ ground?: boolean;
}>();
const TONE: Record<NavTone, string> = {
  todo: '',
  run: '!bg-emerald-500 !text-slate-950',
  wait: '',
  info: 'is-mute',
};
</script>

<template>
  <RouterLink
    :to="item.to"
    :title="thin ? item.label : item.desc"
    :aria-label="thin ? item.label : undefined"
    :aria-current="active ? 'page' : undefined"
    class="side-row relative flex h-[34px] items-center gap-[11px] text-[13.5px] font-semibold"
    :class="[active ? 'is-on' : '', ground ? 'is-ground' : '', thin ? 'justify-center' : 'px-2.5']"
  >
    <component :is="item.icon" class="h-4.5 w-4.5 shrink-0" />
    <span v-if="!thin" class="min-w-0 flex-1 truncate">{{ item.label }}</span>
    <!-- Menu thu gọn thì bỏ các số chỉ để biết cho đỡ rối -->
    <span
      v-if="item.count && !(thin && item.tone === 'info')"
      class="count"
      :class="[TONE[item.tone], thin ? 'is-corner absolute -top-1.5 -right-0.5 !h-4 !min-w-4 !text-[10px]' : '']"
      >{{ item.count > 99 ? '99+' : item.count }}</span
    >
  </RouterLink>
</template>
