<script setup lang="ts">
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { LAYOUT_DEFAULTS, RAIL_NARROW, useLayoutStore } from '@/stores/layout';

/** Mép kéo của cột nick, mọi trang dùng chung một độ rộng */
const layout = useLayoutStore();
</script>

<template>
  <PaneResizer
    v-model="layout.accountRailWidth"
    :min="172"
    :max="340"
    :default-width="LAYOUT_DEFAULTS.accountRailWidth"
    :collapsed="layout.accountRailCompact"
    :collapsed-width="RAIL_NARROW"
    :collapse-threshold="130"
    :expand-threshold="150"
    tooltip="Kéo đổi rộng cột nick · Kéo sát trái để thu hẹp · Nhấn đúp để mặc định"
    @collapse="layout.accountRailCompact = true"
    @expand="layout.accountRailCompact = false"
  />
</template>
