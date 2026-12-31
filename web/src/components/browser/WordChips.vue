<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { Plus, X } from 'lucide-vue-next';
import { splitWords } from '@/utils/pcSteps';

/** Danh sách từ, mỗi từ một nhãn, thêm bớt từng cái. */
defineProps<{ tone: 'good' | 'bad' | 'mute'; label: string }>();
const text = defineModel<string>({ required: true });
const words = computed(() => splitWords(text.value));
const adding = ref(false);
const draft = ref('');
const box = ref<HTMLInputElement | null>(null);
const TONE = {
  good: 'bg-[#1d4a35] text-[#7ee0a0]',
  bad: 'bg-[#4d2828] text-[#ffb4a8]',
  mute: 'bg-white/8 text-slate-200',
};
async function open(): Promise<void> {
  adding.value = true;
  await nextTick();
  box.value?.focus();
}
/** Dán cả một danh sách cũng được, tách theo dấu phẩy hoặc xuống dòng */
function add(more: boolean): void {
  const fresh = splitWords(draft.value).filter((w) => !words.value.includes(w));
  if (fresh.length) text.value = [...words.value, ...fresh].join(', ');
  draft.value = '';
  adding.value = more;
}
const drop = (w: string): void => {
  text.value = words.value.filter((x) => x !== w).join(', ');
};
</script>

<template>
  <div class="flex flex-wrap items-center gap-1.5" role="group" :aria-label="label">
    <span
      v-for="w in words"
      :key="w"
      class="inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1.5 pl-2.5 text-[12.5px] font-semibold"
      :class="TONE[tone]"
    >
      <span class="truncate">{{ w }}</span>
      <button
        type="button"
        class="cursor-pointer rounded-full p-0.5 hover:bg-white/15"
        :aria-label="`Bỏ ${w}`"
        @click="drop(w)"
      >
        <X class="h-3 w-3" />
      </button>
    </span>
    <input
      v-if="adding"
      ref="box"
      v-model="draft"
      type="text"
      class="field !w-36 !rounded-full !py-1 !text-[13px]"
      placeholder="Gõ rồi Enter"
      :aria-label="`Thêm vào ${label}`"
      @keydown.enter.prevent="add(true)"
      @keydown.esc.stop.prevent="add(false)"
      @blur="add(false)"
    />
    <button v-else type="button" class="chip !h-6.5 !px-2.5 !text-[12.5px]" @click="open">
      <Plus class="h-3 w-3" />
      Thêm
    </button>
  </div>
</template>
