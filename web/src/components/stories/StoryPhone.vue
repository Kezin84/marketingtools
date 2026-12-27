<script setup lang="ts">
import { useSlots } from 'vue';

/** Khung Story dọc như trên điện thoại: vạch ở đầu, nick, chữ ở dưới. */
withDefaults(
  defineProps<{
    name?: string;
    note?: string;
    caption?: string;
    /** Nút mở link của nick Premium */
    link?: boolean;
    /** Số Story và Story đang xem */
    total?: number;
    at?: number;
  }>(),
  { name: '', note: 'vừa xong', caption: '', total: 1, at: 0 }
);
defineSlots<{ default(): unknown; avatar?(): unknown }>();
const slots = useSlots();
</script>

<template>
  <div
    class="relative mx-auto aspect-[9/16] h-full max-h-[720px] max-w-full overflow-hidden rounded-3xl bg-[#17212b] shadow-xl"
  >
    <slot />
    <div
      class="pointer-events-none absolute inset-x-0 top-0 bg-linear-to-b from-black/55 to-transparent p-3 pb-8 text-white"
    >
      <div class="flex gap-1">
        <span
          v-for="i in Math.min(total, 12)"
          :key="i"
          class="h-[3px] flex-1 rounded-full"
          :class="i - 1 <= at ? 'bg-white' : 'bg-white/40'"
        />
      </div>
      <div class="mt-2.5 flex items-center gap-2" style="--av: 32px">
        <slot v-if="slots.avatar" name="avatar" />
        <span class="truncate text-sm font-bold">{{ name }}</span>
        <span class="shrink-0 text-xs opacity-85">{{ note }}</span>
      </div>
    </div>
    <div
      v-if="caption || link"
      class="pointer-events-none absolute inset-x-0 bottom-0 space-y-2 p-3"
    >
      <span
        v-if="link"
        class="mx-auto block w-fit rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-slate-900"
        >Mở link</span
      >
      <p
        v-if="caption"
        class="max-h-36 overflow-hidden rounded-xl bg-black/60 px-3 py-2 text-sm leading-snug break-words whitespace-pre-wrap text-white"
      >
        {{ caption }}
      </p>
    </div>
  </div>
</template>
