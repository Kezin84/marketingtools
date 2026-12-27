<script setup lang="ts">
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-vue-next';
import { useToastStore } from '@/stores/toast';

const toastStore = useToastStore();
</script>

<template>
  <div
    class="pointer-events-none fixed top-[70px] left-1/2 z-[70] flex w-max max-w-[min(420px,92vw)] -translate-x-1/2 flex-col items-center gap-2"
    aria-live="polite"
  >
    <TransitionGroup name="toast">
      <div
        v-for="item in toastStore.items"
        :key="item.id"
        class="pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-[#1d2935] px-3.5 py-2.5 shadow-2xl"
        :class="{
          'border-emerald-500/40': item.type === 'success',
          'border-rose-500/50': item.type === 'error',
          'border-white/15': item.type === 'info',
        }"
      >
        <CheckCircle2
          v-if="item.type === 'success'"
          class="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
        />
        <AlertCircle
          v-else-if="item.type === 'error'"
          class="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
        />
        <Info v-else class="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
        <p class="flex-1 text-[13.5px] leading-snug text-slate-100">{{ item.message }}</p>
        <button
          type="button"
          class="mt-0.5 cursor-pointer text-slate-400 hover:text-white"
          aria-label="Đóng"
          @click="toastStore.dismiss(item.id)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: all 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}
</style>
