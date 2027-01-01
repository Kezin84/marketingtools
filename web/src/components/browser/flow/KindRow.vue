<script setup lang="ts">
import { GripVertical, Image as ImageIcon } from 'lucide-vue-next';
import type { StepKind } from '@/utils/pcStepKinds';

/** Một việc trong bảng Thêm bước. */
defineProps<{ kind: StepKind; on?: boolean; grip?: boolean; pic?: boolean }>();
const emit = defineEmits<{ pick: []; look: []; sample: []; hold: [e: PointerEvent] }>();
</script>

<template>
  <div
    class="flex items-center rounded-2xl"
    :class="on ? 'bg-(--chat-own)' : 'bg-[#0e1621] hover:bg-[#121d2a]'"
    @pointerenter="emit('look')"
  >
    <button
      type="button"
      class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl py-2 pl-2.5 text-left focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
      @focus="emit('look')"
      @click="emit('pick')"
      @pointerdown="grip && $event.pointerType === 'mouse' && emit('hold', $event)"
    >
      <span
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
        :class="on ? 'bg-white/20 text-white' : 'bg-[#24384c] text-(--chat-tick)'"
      >
        <component :is="kind.icon" class="h-4.5 w-4.5" />
      </span>
      <span class="min-w-0 flex-1 pr-2">
        <span class="block font-semibold text-white">{{ kind.name }}</span>
        <span class="block text-[13px]" :class="on ? 'text-[#d5e6f6]' : 'text-[#a9b8c7]'">{{
          kind.hint
        }}</span>
      </span>
    </button>
    <span
      v-if="grip"
      class="flex w-8 shrink-0 cursor-grab touch-none items-center justify-center self-stretch text-[#93a3b4]"
      title="Kéo vào chỗ cần đặt"
      @pointerdown="emit('hold', $event)"
      ><GripVertical class="h-4.5 w-4.5"
    /></span>
    <button
      v-if="pic"
      type="button"
      class="icon-btn mr-1 !h-10 !w-10"
      :title="`Ảnh mẫu: ${kind.name}`"
      :aria-label="`Ảnh mẫu của bước ${kind.name}`"
      @click="emit('sample')"
    >
      <ImageIcon class="h-4.5 w-4.5" />
    </button>
  </div>
</template>
