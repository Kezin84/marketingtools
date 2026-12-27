<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { X } from 'lucide-vue-next';

/** Bảng trượt ra bên phải phần chính. Điện thoại thì che cả màn hình. */
withDefaults(defineProps<{ title: string; sub?: string; wide?: boolean }>(), { sub: '' });
const emit = defineEmits<{ close: [] }>();
defineSlots<{ default(): unknown; foot?(): unknown; actions?(): unknown }>();
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (document.querySelector('[role="alertdialog"],[role="dialog"][aria-modal="true"]')) return;
  emit('close');
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="absolute inset-0 z-30 flex justify-end">
    <button
      type="button"
      class="absolute inset-0 cursor-default bg-black/40"
      aria-label="Đóng bảng"
      tabindex="-1"
      @click="emit('close')"
    />
    <aside
      :aria-label="title"
      class="chat-pane !relative flex h-full w-full flex-col border-l border-black/30 bg-[#17212b] shadow-2xl"
      :class="wide ? 'lg:w-[min(560px,100%)]' : 'lg:w-[min(420px,100%)]'"
    >
      <header class="flex h-[61px] shrink-0 items-center gap-1 border-b border-black/30 pr-2 pl-4">
        <div class="min-w-0 flex-1">
          <h3 class="truncate text-[15.5px] leading-snug font-bold text-white">{{ title }}</h3>
          <p v-if="sub" class="truncate text-xs text-[#93a3b4]">{{ sub }}</p>
        </div>
        <slot name="actions" />
        <button type="button" class="icon-btn" aria-label="Đóng" @click="emit('close')">
          <X class="h-5 w-5" />
        </button>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto p-4 text-sm"><slot /></div>
      <footer v-if="$slots.foot" class="shrink-0 border-t border-black/30 p-3">
        <slot name="foot" />
      </footer>
    </aside>
  </div>
</template>
