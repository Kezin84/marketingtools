<script setup lang="ts">
import type { Component } from 'vue';

/** Một dòng trong cột danh sách: hình tròn, tên, chữ nhỏ bên phải, dòng phụ, thanh tiến độ. */
withDefaults(
  defineProps<{
    title: string;
    sub?: string;
    right?: string;
    on?: boolean;
    /** Hình tròn có icon, muốn ảnh thì dùng slot `lead` */
    icon?: Component;
    tone?: 'main' | 'good' | 'wait' | 'bad' | 'mute';
    /** Màu dòng phụ */
    subTone?: 'dim' | 'wait' | 'bad' | 'good';
    /** 0 tới 100 */
    progress?: number | null;
    count?: number;
    /** Không bấm được cả dòng (dòng chỉ có nút gạt) */
    still?: boolean;
  }>(),
  { sub: '', right: '', tone: 'main', subTone: 'dim', progress: null, count: 0, icon: undefined }
);
defineSlots<{ lead?(): unknown; sub?(): unknown; end?(): unknown }>();

const press = (e: KeyboardEvent): void => (e.currentTarget as HTMLElement).click();
const TONE = {
  main: 'bg-(--chat-main)',
  good: 'bg-[#1f7a45]',
  wait: 'bg-[#8a5d10]',
  bad: 'bg-[#a03434]',
  mute: 'bg-[#42525f]',
};
const SUB = {
  dim: 'text-(--dim)',
  wait: 'text-[#ffc857]',
  bad: 'text-[#ffb4a8]',
  good: 'text-[#7ee0a0]',
};
const BAR = {
  main: 'bg-(--chat-tick)',
  good: 'bg-[#4dcd7e]',
  wait: 'bg-[#ffc857]',
  bad: 'bg-[#ff8a7a]',
  mute: 'bg-[#93a3b4]',
};
</script>

<template>
  <div
    :role="still ? undefined : 'button'"
    :tabindex="still ? undefined : 0"
    :aria-pressed="still ? undefined : on"
    class="side-row flex w-full items-center gap-3 px-2.5 py-2 select-none"
    :class="[on ? 'is-on' : '', still ? '!cursor-default' : '']"
    style="--av: 44px"
    @keydown.enter.self.prevent="!still && press($event)"
    @keydown.space.self.prevent="!still && press($event)"
  >
    <span class="shrink-0">
      <slot name="lead">
        <span
          v-if="icon"
          class="flex h-11 w-11 items-center justify-center rounded-full text-white"
          :class="on && (tone === 'main' || tone === 'mute') ? 'bg-white/20' : TONE[tone]"
          ><component :is="icon" class="h-5 w-5"
        /></span>
      </slot>
    </span>
    <span class="min-w-0 flex-1">
      <span class="flex items-baseline gap-2">
        <span class="min-w-0 flex-1 truncate text-sm font-semibold">{{ title }}</span>
        <span v-if="right" class="shrink-0 text-xs text-(--dim) tabular-nums">{{ right }}</span>
      </span>
      <slot name="sub">
        <span v-if="sub" class="block truncate text-[13px]" :class="on ? 'text-(--dim)' : SUB[subTone]">{{
          sub
        }}</span>
      </slot>
      <span v-if="progress !== null" class="mt-1 block h-1 overflow-hidden rounded-full bg-white/15">
        <span
          class="block h-full rounded-full transition-[width] duration-500"
          :class="BAR[tone]"
          :style="{ width: `${Math.min(100, Math.max(0, progress))}%` }"
        />
      </span>
    </span>
    <span v-if="count" class="count">{{ count > 99 ? '99+' : count }}</span>
    <slot name="end" />
  </div>
</template>
