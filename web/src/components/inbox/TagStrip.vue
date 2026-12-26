<script setup lang="ts">
import { useCrmStore } from '@/stores/crm';

/** Hàng nhãn khách, hiện khi bấm nút lọc Nhãn */
defineProps<{ count?: (tagId: string) => number }>();
/** Mã nhãn đang lọc, rỗng = mọi nhãn */
const picked = defineModel<string>({ required: true });
const crm = useCrmStore();
</script>

<template>
  <div
    role="group"
    aria-label="Lọc theo nhãn"
    class="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto px-3 pb-2.5"
  >
    <button
      v-for="tag in crm.tags"
      :key="tag.id"
      type="button"
      :aria-pressed="picked === tag.id"
      class="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition max-lg:min-h-9"
      :class="picked === tag.id ? 'text-white' : 'text-[#b7c4d1] hover:text-white'"
      :style="{
        backgroundColor: `${tag.color}${picked === tag.id ? '66' : '1c'}`,
        boxShadow: picked === tag.id ? `inset 0 0 0 1px ${tag.color}` : undefined,
      }"
      @click="picked = picked === tag.id ? '' : tag.id"
    >
      <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: tag.color }" />
      {{ tag.label }}
      <span v-if="count?.(tag.id)" class="opacity-70">{{ count(tag.id) }}</span>
    </button>
  </div>
</template>
