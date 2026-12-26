<script setup lang="ts">
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import { usePlatformTabs } from '@/utils/platformTabs';

/**
 * Sáu ô đổi nền tảng, mỗi ô ghi nick đang chạy trên tổng số.
 * Tự xếp theo chỗ rộng hẹp: cột nick 3 ô một hàng, cột thu hẹp 2 ô, đầu trang đủ 6 ô.
 */
const { tabs } = usePlatformTabs();
</script>

<template>
  <div class="@container">
    <div
      role="group"
      aria-label="Chọn nền tảng"
      class="grid grid-cols-2 gap-[5px] @min-[120px]:grid-cols-3 @min-[480px]:grid-cols-6"
    >
      <RouterLink
        v-for="t in tabs"
        :key="t.id"
        :to="t.to"
        :title="`${t.label}: ${t.running.hint}${t.unread ? `, ${t.unread} chưa đọc` : ''}`"
        :aria-label="`${t.label}, ${t.running.hint}${t.unread ? `, ${t.unread} chưa đọc` : ''}`"
        :aria-current="t.active ? 'true' : undefined"
        class="ptab"
        :class="t.active ? 'is-on' : ''"
      >
        <PlatformIcon :name="t.id" class="shrink-0" />
        <span aria-hidden="true" :class="t.running.tone">{{ t.running.text }}</span>
        <span
          v-if="t.unread && !t.active"
          class="count is-corner absolute -top-2 -right-1.5 [--row-bg:#17212b]"
          >{{ t.unread > 99 ? '99+' : t.unread }}</span
        >
      </RouterLink>
    </div>
  </div>
</template>
