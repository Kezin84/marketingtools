<script setup lang="ts">
import { computed } from 'vue';
import { Bell } from 'lucide-vue-next';
import { useLayoutStore } from '@/stores/layout';
import { useTodosStore } from '@/stores/todos';
import { usePlatformTabs } from '@/utils/platformTabs';
import { isTodoLate } from '@/utils/todoLook';

/** Chuông gom tin mới của mọi nền tảng. Số đỏ chỉ đếm tin, có việc trễ thì thêm chấm vàng */
const layout = useLayoutStore();
const { totalUnread } = usePlatformTabs();
const todos = useTodosStore();
const late = computed(() => todos.today.filter((i) => isTodoLate(i, todos.now)).length);
</script>

<template>
  <button
    type="button"
    class="icon-btn relative [--row-bg:#17212b]"
    :class="layout.boardOpen ? 'is-on' : ''"
    :title="late ? `Tin mới và việc cần làm, ${late} việc quá hạn` : 'Tin mới và việc cần làm'"
    :aria-label="`Tin mới và việc cần làm, ${totalUnread} tin chưa đọc${late ? `, ${late} việc quá hạn` : ''}`"
    :aria-expanded="layout.boardOpen"
    @click="layout.boardOpen = !layout.boardOpen"
  >
    <Bell class="h-5 w-5" />
    <span v-if="totalUnread" class="count is-corner absolute -top-1 left-4">{{
      totalUnread > 99 ? '99+' : totalUnread
    }}</span>
    <span
      v-if="late"
      class="absolute right-1 bottom-1 box-content h-2 w-2 rounded-full border-2 border-(--row-bg) bg-[#f5c451]"
    />
  </button>
</template>
