<script setup lang="ts">
import { computed } from 'vue';
import { typingText, type Typer } from '@/utils/typing';

/** Cuối khung chat: ảnh người đang nhập và bong bóng ba chấm, giống app. */
const props = defineProps<{ typers: Typer[]; dm: boolean }>();
defineSlots<{ avatar(p: { who: Typer }): unknown }>();
const MAX = 3;
const shown = computed(() => props.typers.slice(0, MAX));
const text = computed(() => typingText(props.typers, props.dm));
</script>

<template>
  <Transition name="typing">
    <div
      v-if="typers.length"
      class="mt-2 flex items-end gap-1.5 lg:gap-2"
      role="status"
      :aria-label="dm ? 'Người kia đang nhập' : text"
    >
      <span class="flex shrink-0 -space-x-3">
        <span
          v-for="(who, i) in shown"
          :key="who.id"
          class="rounded-full"
          :class="i ? 'ring-2 ring-[#0e1621]' : ''"
          :title="who.name"
        >
          <slot name="avatar" :who="who" />
        </span>
      </span>
      <div class="min-w-0">
        <p v-if="!dm" class="mb-0.5 truncate px-1 text-xs text-[#93a3b4]">{{ text }}</p>
        <span
          aria-hidden="true"
          class="flex h-9 w-fit items-center gap-1 rounded-2xl rounded-bl-md bg-[#182533] px-3.5"
        >
          <i v-for="n in 3" :key="n" class="dot" :style="{ animationDelay: `${n * 0.16}s` }" />
        </span>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #a9b8c7;
  animation: typing-dot 1.2s ease-in-out infinite both;
}
@keyframes typing-dot {
  0%,
  60%,
  100% {
    transform: none;
    opacity: 0.45;
  }
  30% {
    transform: translateY(-4px);
    opacity: 1;
  }
}
.typing-enter-active {
  transition:
    opacity 0.18s ease-out,
    transform 0.18s ease-out;
}
.typing-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
@media (prefers-reduced-motion: reduce) {
  .dot {
    animation: none;
    opacity: 0.8;
  }
  .typing-enter-active {
    transition: none;
  }
}
</style>
