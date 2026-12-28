<script setup lang="ts">
import { computed } from 'vue';
import { Users } from 'lucide-vue-next';
import { useMembersStore } from '@/stores/members';
import { usePane } from '@/utils/splitPane';

/** Nút bật tắt danh sách thành viên trên đầu khung chat nhóm. */
const members = useMembersStore();
const pane = usePane();
const shown = computed(() => members.open && (!pane || pane.selected.value));
function toggle(): void {
  // Bấm từ ô khác sang: bảng đang mở thì đổi sang nhóm này, đừng đóng
  if (members.open && pane?.justPicked()) return;
  members.open = !members.open;
}
</script>

<template>
  <button
    type="button"
    class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95"
    :class="
      shown
        ? 'bg-(--chat-accent)/25 text-(--chat-tick)'
        : 'text-slate-400 hover:bg-slate-800 hover:text-white'
    "
    title="Thành viên trong nhóm"
    aria-label="Thành viên trong nhóm"
    :aria-expanded="shown"
    @click="toggle"
  >
    <Users class="h-4.5 w-4.5" />
  </button>
</template>
