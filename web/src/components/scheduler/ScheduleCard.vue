<script setup lang="ts">
import { clockOf, type CalendarCard } from '@/utils/postCalendar';

defineProps<{ card: CalendarCard; on?: boolean }>();
const TONE = {
  once: 'bg-(--chat-own) text-white',
  repeat: 'bg-[#1f5c3a] text-white',
  paused: 'bg-[#3b4754] text-[#d5dde5]',
  done: 'bg-white/5 text-[#b7c4d1]',
};
</script>

<template>
  <button
    type="button"
    class="block w-full cursor-pointer rounded-xl px-2.5 py-2 text-left text-[13px] leading-snug outline-offset-2 transition hover:brightness-115 focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
    :class="[TONE[card.tone], on ? 'outline-2 outline-(--chat-tick)' : '']"
    :title="`${clockOf(card.at)} ${card.title}, ${card.sub}`"
  >
    <span class="block font-bold tabular-nums">{{ clockOf(card.at) }}</span>
    <span class="line-clamp-2 font-semibold break-words">{{ card.title }}</span>
    <span class="line-clamp-2 text-xs break-words opacity-85">{{ card.sub }}</span>
  </button>
</template>
