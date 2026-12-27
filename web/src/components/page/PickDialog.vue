<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Search, X } from 'lucide-vue-next';
import { foldText } from '@/utils/listChips';

/** Bảng chọn một dòng: bài mẫu, mẫu trả lời nhanh... */
const props = defineProps<{
  title: string;
  rows: Array<{ id: string; title: string; sub?: string }>;
}>();
const emit = defineEmits<{ close: []; pick: [id: string] }>();
const search = ref('');
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return props.rows.filter((r) => !q || foldText(`${r.title} ${r.sub || ''}`).includes(q));
});
const onKey = (e: KeyboardEvent): void => {
  if (e.key === 'Escape') emit('close');
};
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/55 lg:items-center lg:p-6"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        class="flex max-h-[80dvh] w-full max-w-lg flex-col rounded-t-2xl bg-[#17212b] text-slate-200 shadow-2xl lg:rounded-2xl"
      >
        <header class="flex h-[61px] shrink-0 items-center pr-2 pl-4">
          <h3 class="min-w-0 flex-1 truncate text-[15.5px] font-bold text-white">{{ title }}</h3>
          <button type="button" class="icon-btn" aria-label="Đóng" @click="emit('close')">
            <X class="h-5 w-5" />
          </button>
        </header>
        <label
          class="mx-3 mb-2.5 flex h-[42px] shrink-0 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
        >
          <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
          <input
            v-model="search"
            type="search"
            placeholder="Tìm"
            aria-label="Tìm"
            class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-sm"
          />
        </label>
        <ul class="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <li v-for="r in shown" :key="r.id">
            <button
              type="button"
              class="block w-full cursor-pointer rounded-xl px-3 py-2.5 text-left hover:bg-white/6"
              @click="emit('pick', r.id)"
            >
              <span class="block truncate text-sm font-semibold text-white">{{ r.title }}</span>
              <span v-if="r.sub" class="line-clamp-2 text-xs text-slate-400">{{ r.sub }}</span>
            </button>
          </li>
          <li v-if="!shown.length" class="py-8 text-center text-xs text-slate-400">
            Không có mục nào khớp.
          </li>
        </ul>
      </div>
    </div>
  </Teleport>
</template>
