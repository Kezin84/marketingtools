<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { X } from 'lucide-vue-next';

/** Hộp nhỏ giữa màn hình, điện thoại thì trượt từ dưới lên. */
withDefaults(defineProps<{ title: string; sub?: string; wide?: boolean; size?: 'big' | 'huge' }>(), {
  sub: '',
  size: undefined,
});
const emit = defineEmits<{ close: [] }>();
defineSlots<{ default(): unknown; foot?(): unknown; actions?(): unknown }>();
const root = ref<HTMLElement | null>(null);
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (document.querySelector('[role="alertdialog"]')) return;
  // Có hộp khác đang mở chồng lên trên thì để hộp đó đóng trước
  const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  if (open[open.length - 1] !== root.value) return;
  emit('close');
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/55 lg:items-center lg:p-6"
      @click.self="emit('close')"
    >
      <div
        ref="root"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        class="flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-[#17212b] pb-[env(safe-area-inset-bottom)] text-sm text-slate-200 shadow-2xl lg:rounded-2xl"
        :class="
          size === 'huge'
            ? 'max-w-[1180px]'
            : size === 'big'
              ? 'max-w-5xl'
              : wide
                ? 'max-w-xl'
                : 'max-w-md'
        "
      >
        <header
          class="flex h-[61px] shrink-0 items-center gap-1 border-b border-black/30 pr-2 pl-4"
        >
          <div class="min-w-0 flex-1">
            <h3 class="truncate text-[15.5px] leading-snug font-bold text-white">{{ title }}</h3>
            <p v-if="sub" class="truncate text-xs text-[#93a3b4]">{{ sub }}</p>
          </div>
          <slot name="actions" />
          <button type="button" class="icon-btn" aria-label="Đóng" @click="emit('close')">
            <X class="h-5 w-5" />
          </button>
        </header>
        <div class="min-h-0 flex-1 overflow-y-auto p-4"><slot /></div>
        <footer v-if="$slots.foot" class="shrink-0 border-t border-black/30 p-3">
          <slot name="foot" />
        </footer>
      </div>
    </div>
  </Teleport>
</template>
