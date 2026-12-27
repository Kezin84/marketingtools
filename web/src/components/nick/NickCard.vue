<script setup lang="ts">
import NickPicture from '@/components/nick/NickPicture.vue';
import type { NickEntry, NickMark } from '@/utils/nickEntry';

/** Thẻ đầu phần chi tiết: ảnh lớn, tên, các nhãn, ghi chú. */
defineProps<{ nick: NickEntry; line: string; marks: NickMark[]; note?: string }>();
defineSlots<{ default?(): unknown; line?(): unknown }>();

const TONE: Record<NickMark['tone'], string> = {
  good: 'bg-[#1f7a45]/35 text-[#7ee0a0]',
  main: 'bg-(--chat-own)/45 text-[color-mix(in_srgb,var(--chat-tick)_55%,#fff)]',
  wait: 'bg-[#8a5d10]/40 text-[#ffd685]',
  bad: 'bg-[#a03434]/40 text-[#ffb4a8]',
  mute: 'bg-white/7 text-[#b7c4d1]',
};
</script>

<template>
  <section class="pcard flex flex-wrap items-center gap-4">
    <NickPicture :nick="nick" big style="--av: 72px" />
    <div class="min-w-[180px] flex-1">
      <h3 class="text-lg leading-snug font-bold break-words text-white">{{ nick.name }}</h3>
      <div class="text-[13px] text-[#93a3b4]">
        <slot name="line">{{ line }}</slot>
      </div>
      <p class="mt-2 flex flex-wrap gap-1.5">
        <span
          v-for="m in marks"
          :key="m.label"
          :title="m.title"
          class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
          :class="TONE[m.tone]"
          >{{ m.label }}</span
        >
      </p>
    </div>
    <slot />
    <p
      v-if="note"
      class="w-full border-t border-black/25 pt-3 text-sm whitespace-pre-line text-slate-300"
    >
      {{ note }}
    </p>
  </section>
</template>
