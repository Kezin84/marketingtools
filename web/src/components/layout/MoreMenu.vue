<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Check, EllipsisVertical } from 'lucide-vue-next';
import type { MoreItem } from '@/utils/moreMenu';

/** Nút ba chấm. Bảng nằm ngoài cột nên cột hẹp cũng không bị cắt. */
withDefaults(defineProps<{ items: MoreItem[]; label?: string }>(), { label: 'Thêm tuỳ chọn' });

const router = useRouter();
const open = ref(false);
const button = ref<HTMLButtonElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const at = ref({ x: 0, y: 0 });

async function show(): Promise<void> {
  const r = button.value!.getBoundingClientRect();
  open.value = true;
  window.addEventListener('keydown', onKey, true);
  await nextTick();
  const box = panel.value!;
  at.value = {
    x: Math.max(8, Math.min(r.right - box.offsetWidth, innerWidth - box.offsetWidth - 8)),
    y: Math.max(8, Math.min(r.bottom + 4, innerHeight - box.offsetHeight - 8)),
  };
  box.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
}
function close(): void {
  open.value = false;
  window.removeEventListener('keydown', onKey, true);
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation();
    close();
    button.value?.focus();
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const rows = [...panel.value!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
  const next =
    rows.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
  rows[(next + rows.length) % rows.length]?.focus();
}
function pick(item: MoreItem): void {
  close();
  if (item.to) void router.push(item.to);
  else item.run?.();
}
onBeforeUnmount(close);
</script>

<template>
  <button
    ref="button"
    type="button"
    class="icon-btn"
    :class="open ? 'is-on' : ''"
    :title="label"
    :aria-label="label"
    aria-haspopup="menu"
    :aria-expanded="open"
    @click="open ? close() : show()"
  >
    <EllipsisVertical class="h-5 w-5" />
  </button>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-50" @click="close" @contextmenu.prevent="close">
      <div
        ref="panel"
        role="menu"
        :aria-label="label"
        class="fixed w-60 rounded-2xl bg-[#1c2835] p-1.5 text-slate-100 shadow-2xl shadow-black/60 ring-1 ring-white/10"
        :style="{ left: `${at.x}px`, top: `${at.y}px` }"
        @click.stop
      >
        <button
          v-for="item in items"
          :key="item.label"
          type="button"
          role="menuitem"
          :disabled="item.disabled"
          :title="item.title"
          class="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium transition hover:bg-white/8 focus-visible:bg-white/8 focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
          @click="pick(item)"
        >
          <component :is="item.icon" class="h-4.5 w-4.5 shrink-0 text-[#a5b3c2]" />
          <span class="min-w-0 flex-1">{{ item.label }}</span>
          <Check v-if="item.on" class="h-4 w-4 shrink-0 text-(--chat-tick)" />
        </button>
      </div>
    </div>
  </Teleport>
</template>
