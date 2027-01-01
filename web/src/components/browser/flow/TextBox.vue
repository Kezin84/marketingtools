<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import InsertName from '@/components/browser/flow/InsertName.vue';

/** Ô chữ có nút Chèn để đặt thứ kịch bản đang nhớ vào chỗ con trỏ. */
const props = defineProps<{
  label: string;
  ph?: string;
  rows?: number;
  hint?: string;
  bare?: boolean;
}>();
const text = defineModel<string>({ required: true });
const box = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);
const tag = computed(() => (props.rows ? 'textarea' : 'input'));

async function insert(name: string): Promise<void> {
  const el = box.value;
  const word = `{{${name}}}`;
  const from = el?.selectionStart ?? text.value.length;
  const to = el?.selectionEnd ?? from;
  text.value = text.value.slice(0, from) + word + text.value.slice(to);
  await nextTick();
  el?.focus();
  el?.setSelectionRange(from + word.length, from + word.length);
}
</script>

<template>
  <div>
    <div class="mb-1.5 flex min-h-[30px] items-center justify-between gap-2">
      <span class="font-semibold text-white" :class="bare ? 'sr-only' : ''">{{ label }}</span>
      <InsertName class="ml-auto" @pick="insert" />
    </div>
    <component
      :is="tag"
      ref="box"
      class="field block"
      :rows="rows"
      :value="text"
      :placeholder="ph"
      :aria-label="label"
      @input="text = ($event.target as HTMLInputElement).value"
    />
    <p v-if="hint" class="mt-1.5 text-[13px] text-[#93a3b4]">{{ hint }}</p>
  </div>
</template>
