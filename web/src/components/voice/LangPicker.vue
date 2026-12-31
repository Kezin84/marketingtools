<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, Search } from 'lucide-vue-next';
import { foldText } from '@/utils/listChips';
import { ALL_LANGS, FOREIGN_LANGS, PINNED_LANGS, type LangInfo } from '@/utils/voice/languages';

/** Bộ chọn nhanh trong đủ 75 ngôn ngữ TinyASR, ghim nhóm hay gặp ở Việt Nam lên đầu. */
const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** Cho phép chọn "Tự nhận diện" (dùng cho giọng nói & phụ đề cuộc gọi) */
    allowAuto?: boolean;
    /** Ẩn tiếng Việt khi chỉ cần chọn ngoại ngữ đích */
    foreignOnly?: boolean;
    placeholder?: string;
  }>(),
  { allowAuto: false, foreignOnly: false, placeholder: 'Tìm ngôn ngữ (Anh, Trung, Hàn...)' }
);
const emit = defineEmits<{ 'update:modelValue': [code: string] }>();

const query = ref('');

const source = computed<readonly LangInfo[]>(() => (props.foreignOnly ? FOREIGN_LANGS : ALL_LANGS));
const pinned = computed(() =>
  props.foreignOnly ? PINNED_LANGS.filter((l) => l.code !== 'vi') : PINNED_LANGS
);
const rest = computed(() => source.value.filter((l) => !l.pinned));

const filtered = computed(() => {
  const q = foldText(query.value.trim());
  if (!q) return null;
  return source.value.filter(
    (l) =>
      foldText(l.name).includes(q) ||
      l.code.toLowerCase().includes(q) ||
      l.short.toLowerCase().includes(q)
  );
});

function pick(code: string): void {
  emit('update:modelValue', code);
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <div
      class="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0e1621] px-2.5 py-1.5"
    >
      <Search class="h-3.5 w-3.5 shrink-0 text-slate-400" />
      <input
        v-model="query"
        type="text"
        :placeholder="placeholder"
        class="min-w-0 flex-1 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-500"
      />
    </div>

    <div class="max-h-56 overflow-y-auto pr-0.5">
      <button
        v-if="allowAuto && !filtered"
        type="button"
        class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-white/10"
        :class="modelValue === 'auto' || !modelValue ? 'bg-(--chat-accent)/25 text-white' : 'text-slate-200'"
        @click="pick('auto')"
      >
        <span>Tự nhận diện (78 ngôn ngữ)</span>
        <Check v-if="modelValue === 'auto' || !modelValue" class="h-3.5 w-3.5 shrink-0 text-(--chat-tick)" />
      </button>

      <template v-if="filtered">
        <p v-if="!filtered.length" class="py-4 text-center text-xs text-slate-400">
          Không tìm thấy ngôn ngữ nào khớp
        </p>
        <button
          v-for="l in filtered"
          :key="l.code"
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-white/10"
          :class="modelValue === l.code ? 'bg-(--chat-accent)/25 text-white' : 'text-slate-200'"
          @click="pick(l.code)"
        >
          <span class="truncate">{{ l.name }}</span>
          <span class="flex shrink-0 items-center gap-1.5">
            <span class="text-[10px] font-semibold text-slate-400">{{ l.short }}</span>
            <Check v-if="modelValue === l.code" class="h-3.5 w-3.5 text-(--chat-tick)" />
          </span>
        </button>
      </template>

      <template v-else>
        <p class="mt-1 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
          Phổ biến
        </p>
        <button
          v-for="l in pinned"
          :key="l.code"
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-white/10"
          :class="modelValue === l.code ? 'bg-(--chat-accent)/25 text-white' : 'text-slate-200'"
          @click="pick(l.code)"
        >
          <span class="truncate">{{ l.name }}</span>
          <span class="flex shrink-0 items-center gap-1.5">
            <span class="text-[10px] font-semibold text-slate-400">{{ l.short }}</span>
            <Check v-if="modelValue === l.code" class="h-3.5 w-3.5 text-(--chat-tick)" />
          </span>
        </button>

        <p class="mt-2 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
          Các ngôn ngữ khác ({{ rest.length }})
        </p>
        <button
          v-for="l in rest"
          :key="l.code"
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-white/10"
          :class="modelValue === l.code ? 'bg-(--chat-accent)/25 text-white' : 'text-slate-200'"
          @click="pick(l.code)"
        >
          <span class="truncate">{{ l.name }}</span>
          <span class="flex shrink-0 items-center gap-1.5">
            <span class="text-[10px] font-semibold text-slate-400">{{ l.short }}</span>
            <Check v-if="modelValue === l.code" class="h-3.5 w-3.5 text-(--chat-tick)" />
          </span>
        </button>
      </template>
    </div>
  </div>
</template>
