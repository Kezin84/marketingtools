<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, type Component } from 'vue';

/** Nút ở chân trang, bấm thì mở bảng nhỏ ngay phía trên (hoặc dưới nếu nút nằm trên cao). */
defineProps<{ label: string; icon?: Component; on?: boolean; title?: string }>();
defineSlots<{ default(p: { close: () => void }): unknown }>();
const open = ref(false);
const root = ref<HTMLElement | null>(null);
const box = ref<HTMLElement | null>(null);
const at = ref<Record<string, string>>({});

function place(): void {
  const btn = root.value?.getBoundingClientRect();
  if (!btn) return;
  const w = Math.min(340, window.innerWidth - 16);
  const left = Math.max(8, Math.min(btn.left, window.innerWidth - w - 8));
  const up = btn.top > window.innerHeight / 2;
  at.value = {
    width: `${w}px`,
    left: `${left}px`,
    maxHeight: `${Math.max(160, (up ? btn.top : window.innerHeight - btn.bottom) - 20)}px`,
    ...(up ? { bottom: `${window.innerHeight - btn.top + 8}px` } : { top: `${btn.bottom + 8}px` }),
  };
}
function outside(e: PointerEvent): void {
  const t = e.target as Node;
  if (!root.value?.contains(t) && !box.value?.contains(t)) close();
}
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  close();
}
function close(): void {
  open.value = false;
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', close);
}
async function toggle(): Promise<void> {
  if (open.value) return close();
  place();
  open.value = true;
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', close);
  await nextTick();
}
onBeforeUnmount(close);
</script>

<template>
  <span ref="root" class="inline-flex min-w-0">
    <button
      type="button"
      class="chip min-w-0"
      :class="on ? 'is-on' : ''"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :title="title"
      @click="toggle"
    >
      <component :is="icon" v-if="icon" class="h-3.5 w-3.5 shrink-0" />
      <span class="truncate">{{ label }}</span>
    </button>
    <Teleport to="body">
      <div
        v-if="open"
        ref="box"
        role="dialog"
        :aria-label="label"
        :style="at"
        class="fixed z-50 overflow-y-auto rounded-2xl border border-white/10 bg-[#1d2935] p-3.5 text-sm text-slate-200 shadow-2xl"
      >
        <slot :close="close" />
      </div>
    </Teleport>
  </span>
</template>
