<script setup lang="ts">
import { ref } from 'vue';
import { Plus, X } from 'lucide-vue-next';

/** Danh sách từ: gõ xong bấm Enter, Thêm, hoặc bấm ra ngoài là vào danh sách. */
const props = defineProps<{ title: string; note?: string; placeholder: string; minus?: boolean }>();
const words = defineModel<string[]>({ required: true });
const typed = ref('');

function add(): void {
  const next = [...words.value];
  for (const w of typed.value.split(/[\n,;]+/).map((s) => s.trim())) {
    if (w && !next.some((k) => k.toLowerCase() === w.toLowerCase())) next.push(w);
  }
  typed.value = '';
  if (next.length !== words.value.length) words.value = next;
}
</script>

<template>
  <section>
    <h4 class="flex items-baseline justify-between gap-2 text-sm font-semibold text-white">
      {{ title }}
      <span class="text-xs font-normal text-slate-400">{{ words.length }} từ</span>
    </h4>
    <p v-if="props.note" class="mt-0.5 text-[13px] text-slate-400">{{ props.note }}</p>
    <div class="mt-2 flex gap-2">
      <input
        v-model="typed"
        type="text"
        class="field"
        :placeholder="placeholder"
        :aria-label="title"
        @keydown.enter.prevent="add"
        @blur="add"
      />
      <button type="button" class="pbtn" @mousedown.prevent @click="add">
        <Plus class="h-4 w-4" /> Thêm
      </button>
    </div>
    <ul v-if="words.length" class="mt-2.5 flex flex-wrap gap-1.5">
      <li
        v-for="w in words"
        :key="w"
        class="chip !cursor-default !pr-1.5"
        :class="minus ? '!bg-[#dc2f2f]/20 !text-[#ffb4a8]' : ''"
      >
        <span class="max-w-52 truncate">{{ w }}</span>
        <button
          type="button"
          class="cursor-pointer rounded-full p-1 hover:bg-white/10"
          :aria-label="`Bỏ từ ${w}`"
          @click="words = words.filter((k) => k !== w)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </li>
    </ul>
  </section>
</template>
