<script setup lang="ts">
import { RotateCcw, SlidersHorizontal } from 'lucide-vue-next';
import {
  resetSlotFrameAdjustments,
  type StoryBgStyle,
  type StoryDraftSlot,
} from '@/utils/storyDraft';

/** Cách đặt ảnh vào khung dọc: vừa khung, phủ đầy hay để nguyên, nền, phóng to thu nhỏ */
defineProps<{ slot_: StoryDraftSlot }>();
const emit = defineEmits<{ edit: [] }>();
const MODES = [
  ['fit_blur', 'Vừa khung'],
  ['cover', 'Phủ đầy'],
  ['original', 'Ảnh gốc'],
] as const;
const GROUNDS: Array<[StoryBgStyle, string]> = [
  ['blur', 'Nền mờ'],
  ['dark', 'Nền đen'],
  ['gradient', 'Nền tím'],
];
</script>

<template>
  <div
    class="no-scrollbar flex shrink-0 items-center gap-2 overflow-x-auto border-b border-black/30 bg-[#17212b] px-4 py-2.5 text-[13px]"
  >
    <button
      v-for="[id, label] in MODES"
      :key="id"
      type="button"
      class="chip"
      :class="slot_.frameMode === id ? 'is-on' : ''"
      :aria-pressed="slot_.frameMode === id"
      @click="slot_.frameMode = id"
    >
      {{ label }}
    </button>
    <select
      v-if="slot_.frameMode === 'fit_blur'"
      v-model="slot_.bgStyle"
      class="field !w-auto !py-1"
      aria-label="Kiểu nền"
    >
      <option v-for="[id, label] in GROUNDS" :key="id" :value="id">{{ label }}</option>
    </select>
    <label v-if="slot_.frameMode !== 'original'" class="flex items-center gap-2 text-slate-300">
      <span class="sr-only 2xl:not-sr-only">Phóng to</span>
      <input
        v-if="slot_.frameMode === 'cover'"
        v-model.number="slot_.coverZoom"
        type="range"
        min="1"
        max="2.4"
        step="0.02"
        class="w-28 accent-(--chat-tick)"
      />
      <input
        v-else
        v-model.number="slot_.fitZoom"
        type="range"
        min="0.72"
        max="1.25"
        step="0.01"
        class="w-28 accent-(--chat-tick)"
      />
    </label>
    <button
      v-if="slot_.frameMode !== 'original'"
      type="button"
      class="icon-btn !h-8 !w-8"
      title="Đặt ảnh về giữa"
      aria-label="Đặt ảnh về giữa"
      @click="resetSlotFrameAdjustments(slot_)"
    >
      <RotateCcw class="h-4 w-4" />
    </button>
    <button
      type="button"
      class="chip lg:ml-auto"
      title="Cắt, thêm chữ, vẽ, che mờ"
      @click="emit('edit')"
    >
      <SlidersHorizontal class="h-3.5 w-3.5" /> Sửa ảnh
    </button>
  </div>
</template>
