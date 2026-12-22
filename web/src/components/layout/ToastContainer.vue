<script setup lang="ts">
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-vue-next';
import { useToastStore } from '@/stores/toast';

const toastStore = useToastStore();
</script>

<template>
  <div class="pointer-events-none fixed right-3 bottom-20 z-[70] flex w-80 max-w-[92vw] flex-col gap-2 lg:right-4 lg:bottom-4">
    <TransitionGroup name="toast">
      <div
        v-for="item in toastStore.items"
        :key="item.id"
        class="pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm shadow-xl backdrop-blur"
        :class="{
          'border-emerald-500/40 bg-slate-900/95 text-emerald-200': item.type === 'success',
          'border-rose-500/40 bg-slate-900/95 text-rose-200': item.type === 'error',
          'border-sky-500/40 bg-slate-900/95 text-sky-200': item.type === 'info',
        }"
      >
        <CheckCircle2 v-if="item.type === 'success'" class="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        <AlertCircle v-else-if="item.type === 'error'" class="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
        <Info v-else class="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
        <p class="flex-1 text-xs leading-relaxed text-slate-100">{{ item.message }}</p>
        <button
          type="button"
          class="text-slate-400 hover:text-white"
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
  transform: translateY(8px);
}
</style>
