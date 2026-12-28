<script setup lang="ts">
import { computed } from 'vue';
import { FolderOpen } from 'lucide-vue-next';
import { useKhoStore } from '@/stores/kho';
import { usePane } from '@/utils/splitPane';

/** Nút bật tắt Kho nội dung: máy tính nằm trên đầu khung chat, điện thoại nằm trong ô nhắn. */
defineProps<{ foot?: boolean }>();

const kho = useKhoStore();
const pane = usePane();
const shown = computed(() => kho.open && (!pane || pane.selected.value));
function toggle(): void {
  // Bấm từ ô khác sang: kho đang mở thì đổi sang nick của ô này, đừng đóng
  if (kho.open && pane?.justPicked()) return;
  kho.open = !kho.open;
}
</script>

<template>
  <button
    type="button"
    class="kho-open h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95"
    :class="[
      foot ? 'flex lg:hidden' : 'hidden lg:flex',
      shown
        ? 'bg-(--chat-accent)/25 text-(--chat-tick)'
        : 'text-slate-400 hover:bg-slate-800 hover:text-white',
    ]"
    title="Kho nội dung: mẫu câu, ảnh, tệp soạn sẵn"
    aria-label="Kho nội dung"
    :aria-expanded="shown"
    @click="toggle"
  >
    <FolderOpen class="h-4.5 w-4.5" />
  </button>
</template>
