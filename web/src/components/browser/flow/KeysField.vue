<script setup lang="ts">
import { computed, ref } from 'vue';
import { Keyboard } from 'lucide-vue-next';
import { keyLabel } from '@/utils/pcSteps';

/** Chọn phím: bấm phím có sẵn, hoặc nhấn thử để app ghi lại. */
const props = defineProps<{ combo: boolean }>();
const keys = defineModel<string>({ required: true });
const SINGLE = [
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'Space',
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'PageDown',
  'PageUp',
  'Home',
  'End',
];
const COMBO = [
  'Control+A',
  'Control+C',
  'Control+V',
  'Control+X',
  'Control+Z',
  'Control+Enter',
  'Shift+Enter',
  'Shift+Tab',
];
const ready = computed(() => (props.combo ? COMBO : SINGLE));

const listening = ref(false);
const MODS = ['Control', 'Shift', 'Alt', 'Meta'];
function record(e: KeyboardEvent): void {
  if (!listening.value) return;
  e.preventDefault();
  e.stopPropagation();
  if (MODS.includes(e.key)) return;
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  // Giữ Shift thì phím số cho ra dấu lạ, lấy đúng phím trên bàn phím
  const plain = /^(Key|Digit)(.)$/.exec(e.code)?.[2] || (e.key === ' ' ? 'Space' : e.key);
  if (props.combo && !mods.length) return;
  keys.value = [...(props.combo ? mods : []), plain].join('+');
  listening.value = false;
}
</script>

<template>
  <div>
    <p class="mb-1.5 font-semibold text-white">{{ combo ? 'Tổ hợp phím' : 'Phím' }}</p>
    <button
      type="button"
      class="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-xl bg-[#0e1621] px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
      :class="listening ? 'ring-2 ring-[#ffc857]' : ''"
      @click="listening = !listening"
      @keydown="record"
      @blur="listening = false"
    >
      <Keyboard class="h-4.5 w-4.5 shrink-0 text-[#93a3b4]" />
      <span v-if="listening" class="text-[#ffc857]">{{
        combo ? 'Giữ Ctrl, Shift hoặc Alt rồi nhấn một phím' : 'Nhấn một phím'
      }}</span>
      <template v-else-if="keys">
        <template v-for="(k, i) in keys.split('+')" :key="k">
          <span v-if="i" class="text-[#93a3b4]">+</span>
          <kbd class="rounded-lg bg-[#2b3d50] px-2.5 py-1 font-sans font-semibold text-white">{{
            keyLabel(k)
          }}</kbd>
        </template>
        <span class="ml-auto hidden text-[13px] text-[#93a3b4] lg:inline">Bấm để ghi lại</span>
      </template>
      <span v-else class="text-[#93a3b4]">Bấm vào đây rồi nhấn phím</span>
    </button>
    <div class="mt-2 flex flex-wrap gap-1.5">
      <button
        v-for="k in ready"
        :key="k"
        type="button"
        class="chip"
        :class="keys === k ? 'is-on' : ''"
        @click="keys = k"
      >
        {{ keyLabel(k) }}
      </button>
    </div>
  </div>
</template>
