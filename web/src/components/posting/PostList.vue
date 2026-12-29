<script setup lang="ts">
import { computed, ref } from 'vue';
import { PencilLine, Search } from 'lucide-vue-next';
import { foldText } from '@/utils/listChips';
import { lookOf, postLine, type PostView } from '@/utils/postView';

/** Các đợt đang đăng hoặc đã đăng */
const props = withDefaults(
  defineProps<{
    runs: PostView[];
    now: number;
    empty: string;
    unit?: string;
    freshLabel?: string;
  }>(),
  { unit: 'nơi', freshLabel: 'Soạn bài' }
);
const emit = defineEmits<{ open: [id: string]; fresh: [] }>();
const search = ref('');
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return props.runs.filter((r) => !q || foldText(r.name).includes(q));
});
const pct = (r: PostView, n: number): string => `${(n / Math.max(1, r.count.total)) * 100}%`;
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-3 lg:p-4">
    <label
      v-if="runs.length > 6"
      class="mb-3 flex h-[42px] max-w-md items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
    >
      <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
      <input
        v-model="search"
        type="search"
        placeholder="Tìm bài"
        aria-label="Tìm bài"
        class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-sm"
      />
    </label>
    <ul class="space-y-2.5">
      <li v-for="r in shown" :key="r.id">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-3.5 rounded-2xl bg-[#17212b] px-4 py-3 text-left hover:bg-[#1c2834]"
          @click="emit('open', r.id)"
        >
          <span
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white"
            :class="lookOf(r).tone"
            ><component :is="lookOf(r).icon" class="h-5 w-5"
          /></span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[15px] font-bold text-white">{{ r.name }}</span>
            <span
              class="block truncate text-[13px]"
              :class="r.warn ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
              >{{ r.warn || postLine(r, now) }}</span
            >
            <span
              v-if="r.state !== 'done' && !r.planned"
              class="mt-2 flex h-1.5 overflow-hidden rounded-full bg-white/12"
            >
              <span class="bg-[#4dcd7e]" :style="{ width: pct(r, r.count.sent) }" />
              <span class="bg-[#ff8a7a]" :style="{ width: pct(r, r.count.failed) }" />
            </span>
          </span>
          <span
            v-if="!r.planned || r.count.total > 1"
            class="shrink-0 text-right text-[13px] text-[#93a3b4]"
          >
            <b class="block text-[15px] text-white tabular-nums"
              >{{ r.planned ? '' : `${r.count.sent}/` }}{{ r.count.total }} {{ unit }}</b
            >
            <span v-if="r.count.failed && !r.planned" class="text-[#ffb4a8]"
              >{{ r.count.failed }} lỗi</span
            >
          </span>
        </button>
      </li>
    </ul>
    <div v-if="!shown.length" class="py-16 text-center text-[#93a3b4]">
      <p>{{ search ? 'Không có bài nào khớp.' : empty }}</p>
      <button v-if="!search" type="button" class="pbtn is-main mt-4" @click="emit('fresh')">
        <PencilLine class="h-4 w-4" /> {{ freshLabel }}
      </button>
    </div>
  </div>
</template>
