<script setup lang="ts">
/** Hai ba mục đổi qua lại, dạng thanh liền nhau. */
defineProps<{ tabs: Array<{ id: string; label: string; count?: number }>; label?: string }>();
const picked = defineModel<string>({ required: true });
</script>

<template>
  <div role="tablist" :aria-label="label" class="flex gap-1 rounded-xl bg-[#0e1621] p-1">
    <button
      v-for="t in tabs"
      :key="t.id"
      type="button"
      role="tab"
      :aria-selected="picked === t.id"
      class="flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold whitespace-nowrap transition"
      :class="
        picked === t.id ? 'bg-(--chat-own) text-white' : 'text-[#b7c4d1] hover:bg-white/5 hover:text-white'
      "
      @click="picked = t.id"
    >
      <span class="truncate">{{ t.label }}</span>
      <span v-if="t.count" class="tabular-nums opacity-85">{{ t.count }}</span>
    </button>
  </div>
</template>
