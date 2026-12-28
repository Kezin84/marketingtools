<script setup lang="ts">
/** Một khối có đánh số của trang soạn đợt nhắn. */
defineProps<{ n: number; title: string; sub?: string }>();
defineSlots<{ default(): unknown; end?(): unknown }>();
</script>

<template>
  <section :aria-label="title" class="space-y-3 rounded-2xl bg-[#17212b] px-4 py-3.5">
    <header class="flex min-h-[34px] flex-wrap items-center gap-x-3 gap-y-2">
      <span
        aria-hidden="true"
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-(--chat-main) text-sm font-bold text-white"
        >{{ n }}</span
      >
      <div class="min-w-0 flex-1">
        <h2 class="text-[15px] leading-snug font-bold whitespace-nowrap text-white">{{ title }}</h2>
        <p v-if="sub" class="truncate text-[13px] leading-snug text-[#93a3b4]">{{ sub }}</p>
      </div>
      <slot name="end" />
    </header>
    <slot />
  </section>
</template>
