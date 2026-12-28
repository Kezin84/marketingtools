<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { AlertTriangle, CheckCircle2, Trash2, X } from 'lucide-vue-next';
import { useConfirmStore } from '@/stores/confirm';

const confirmStore = useConfirmStore();

function handleKeydown(ev: KeyboardEvent) {
  if (!confirmStore.open) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    confirmStore.respond(false);
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    confirmStore.respond(true);
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="confirm-fade">
      <div
        v-if="confirmStore.open"
        class="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-3 backdrop-blur-xs sm:items-center sm:p-4"
        @click.self="confirmStore.respond(false)"
      >
        <div
          role="dialog"
          aria-modal="true"
          class="confirm-card w-full max-w-md overflow-hidden rounded-3xl border border-white/10 bg-[#1d2935] shadow-2xl sm:rounded-2xl"
          style="padding-bottom: env(safe-area-inset-bottom)"
        >
          <!-- Top Body -->
          <div class="p-5">
            <div class="flex items-start gap-3.5">
              <!-- Variant Icon Badge -->
              <div
                class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
                :class="{
                  'bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/30':
                    confirmStore.options.variant === 'danger',
                  'bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30':
                    confirmStore.options.variant === 'warning',
                  'bg-(--chat-main)/20 text-(--chat-tick) ring-1 ring-(--chat-main)/50':
                    confirmStore.options.variant === 'primary',
                }"
              >
                <Trash2 v-if="confirmStore.options.variant === 'danger'" class="h-5 w-5" />
                <AlertTriangle
                  v-else-if="confirmStore.options.variant === 'warning'"
                  class="h-5 w-5"
                />
                <CheckCircle2 v-else class="h-5 w-5" />
              </div>

              <!-- Title + Description -->
              <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-2">
                  <h3 class="text-sm font-bold text-white sm:text-base">
                    {{ confirmStore.options.title }}
                  </h3>
                  <button
                    type="button"
                    class="-mt-1 -mr-1 rounded-lg p-1 text-[#93a3b4] transition hover:bg-white/8 hover:text-white"
                    @click="confirmStore.respond(false)"
                  >
                    <X class="h-4 w-4" />
                  </button>
                </div>

                <p class="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {{ confirmStore.options.message }}
                </p>

                <!-- Optional Selectable Choices (e.g. Delete 1-side vs 2-side) -->
                <div v-if="confirmStore.options.choices.length > 0" class="mt-3 space-y-2">
                  <button
                    v-for="ch in confirmStore.options.choices"
                    :key="ch.value"
                    type="button"
                    class="flex w-full items-start gap-2.5 rounded-xl border p-2.5 text-left transition"
                    :class="
                      confirmStore.selectedChoice === ch.value
                        ? confirmStore.options.variant === 'danger'
                          ? 'border-rose-500/60 bg-rose-500/12 text-white ring-1 ring-inset ring-rose-500/25'
                          : 'border-(--chat-main)/50 bg-(--chat-main)/20 text-white ring-1 ring-inset ring-(--chat-main)/50'
                        : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/10 hover:bg-[#1d2935]'
                    "
                    @click="confirmStore.selectedChoice = ch.value"
                  >
                    <span
                      class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition"
                      :class="
                        confirmStore.selectedChoice === ch.value
                          ? confirmStore.options.variant === 'danger'
                            ? 'border-rose-400 bg-rose-500'
                            : 'border-(--chat-main) bg-(--chat-main)'
                          : 'border-white/10 bg-[#0e1621]'
                      "
                    >
                      <span
                        v-if="confirmStore.selectedChoice === ch.value"
                        class="h-1.5 w-1.5 rounded-full bg-white"
                      />
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="text-xs font-semibold">{{ ch.label }}</p>
                      <p v-if="ch.description" class="mt-0.5 text-[11px] leading-snug text-[#93a3b4]">
                        {{ ch.description }}
                      </p>
                    </div>
                  </button>
                </div>

                <p
                  v-if="confirmStore.options.detail"
                  class="mt-2.5 rounded-xl border border-white/10 bg-[#0e1621] px-3 py-2 text-[11px] leading-relaxed text-[#93a3b4]"
                >
                  {{ confirmStore.options.detail }}
                </p>
              </div>
            </div>
          </div>

          <!-- Footer Actions -->
          <div class="flex flex-col-reverse gap-2 border-t border-white/10 bg-[#0e1621] px-5 py-3.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              class="rounded-xl border border-white/10 bg-white/8 px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/13 active:scale-[0.98] sm:py-2"
              @click="confirmStore.respond(false)"
            >
              {{ confirmStore.options.cancelText }}
            </button>

            <button
              type="button"
              class="rounded-xl px-4 py-2.5 text-xs font-bold shadow-lg transition active:scale-[0.98] sm:py-2"
              :class="{
                'bg-rose-500 text-white shadow-rose-500/20 hover:bg-rose-400':
                  confirmStore.options.variant === 'danger',
                'bg-amber-500 text-slate-950 shadow-amber-500/20 hover:bg-amber-400':
                  confirmStore.options.variant === 'warning',
                'bg-(--chat-main) text-white shadow-black/20 hover:brightness-110':
                  confirmStore.options.variant === 'primary',
              }"
              @click="confirmStore.respond(true)"
            >
              {{ confirmStore.options.confirmText }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.confirm-fade-enter-active,
.confirm-fade-leave-active {
  transition: opacity 0.18s ease;
}
.confirm-fade-enter-active .confirm-card,
.confirm-fade-leave-active .confirm-card {
  transition: transform 0.18s ease, opacity 0.18s ease;
}
.confirm-fade-enter-from,
.confirm-fade-leave-to {
  opacity: 0;
}
.confirm-fade-enter-from .confirm-card,
.confirm-fade-leave-to .confirm-card {
  opacity: 0;
  transform: translateY(12px) scale(0.97);
}
</style>
