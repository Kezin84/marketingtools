<script setup lang="ts">
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';

/** Một bình luận: ảnh người viết, bong bóng chữ, dòng giờ và nút ở dưới. */
defineProps<{
  name: string;
  src?: string;
  own?: boolean;
  /** Câu trả lời thì lùi vào */
  nested?: boolean;
  faded?: boolean;
  on?: boolean;
}>();
defineSlots<{ default(): unknown; foot?(): unknown }>();
</script>

<template>
  <article class="flex max-w-3xl items-start gap-2.5" :class="nested ? 'ml-9 lg:ml-12' : ''">
    <span class="shrink-0" style="--av: 34px"
      ><FacebookAvatar :src="src || ''" :name="name" size="rail"
    /></span>
    <div class="min-w-0">
      <div
        class="inline-block max-w-full rounded-2xl rounded-tl-md px-3.5 py-2 text-[14.5px] leading-snug shadow-sm outline-offset-2"
        :class="[
          own ? 'tg-out bg-(--chat-own) text-white' : 'bg-[#1c2a37] text-slate-100',
          faded ? 'opacity-60' : '',
          on ? 'outline-2 outline-(--chat-tick)' : '',
        ]"
      >
        <p class="text-[13px] font-bold" :class="own ? 'text-white' : 'text-(--chat-tick)'">
          {{ name }}
        </p>
        <slot />
      </div>
      <div
        v-if="$slots.foot"
        class="mt-0.5 flex flex-wrap items-center gap-x-1 px-1 text-xs text-[#93a3b4] [&>a]:cursor-pointer [&>a]:rounded [&>a]:px-1.5 [&>a]:py-1 [&>a]:font-semibold [&>a:hover]:text-white [&>button]:cursor-pointer [&>button]:rounded [&>button]:px-1.5 [&>button]:py-1 [&>button]:font-semibold [&>button:hover]:text-white"
      >
        <slot name="foot" />
      </div>
    </div>
  </article>
</template>
