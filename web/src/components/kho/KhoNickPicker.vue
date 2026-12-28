<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, Search } from 'lucide-vue-next';
import KhoNickAvatar from '@/components/kho/KhoNickAvatar.vue';
import { useKhoStore } from '@/stores/kho';
import { useKhoNicks } from '@/utils/kho';
import { foldText } from '@/utils/listChips';

/** Chọn xem thêm kho của những nick nào. Mỗi nick nhớ lựa chọn riêng. */
const props = defineProps<{ nick: string }>();
const emit = defineEmits<{ done: [] }>();

const kho = useKhoStore();
const nicks = useKhoNicks();
const search = ref('');
/** Nick đang chat đứng đầu, rồi tới nick có sẵn nội dung */
const rank = (key: string): number => (key === props.nick ? 0 : kho.itemsOf(key).length ? 1 : 2);
const shown = computed(() => {
  const needle = foldText(search.value.trim());
  return nicks.value
    .filter((n) => foldText(n.name).includes(needle))
    .sort((a, b) => rank(a.key) - rank(b.key));
});
const picked = computed(() => kho.extrasOf(props.nick));
const about = (key: string): string => {
  const count = kho.itemsOf(key).length;
  const text = count ? `${count} mục` : 'Chưa có mục nào';
  return key === props.nick ? `Nick đang chat, ${text.toLowerCase()}` : text;
};
function toggle(key: string): void {
  if (key === props.nick) return;
  const list = picked.value;
  kho.setExtras(props.nick, list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
}
function onlyThis(): void {
  kho.setExtras(props.nick, []);
  emit('done');
}
</script>

<template>
  <div
    class="kho-picker absolute inset-x-0 top-full z-20 mt-2 flex max-h-[min(460px,60vh)] flex-col rounded-2xl bg-[#1f2c3a] p-2 shadow-2xl ring-1 ring-black/40"
    role="dialog"
    aria-label="Chọn kho muốn xem"
    @keydown.esc.stop="emit('done')"
  >
    <label
      class="flex h-10 shrink-0 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
    >
      <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
      <input
        v-model="search"
        type="search"
        placeholder="Tìm nick"
        aria-label="Tìm nick"
        class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
      />
    </label>
    <div class="mt-1.5 min-h-0 flex-1 overflow-y-auto">
      <button
        v-for="n in shown"
        :key="n.key"
        type="button"
        role="checkbox"
        :aria-checked="n.key === nick || picked.includes(n.key)"
        :disabled="n.key === nick"
        class="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left enabled:cursor-pointer enabled:hover:bg-white/6"
        @click="toggle(n.key)"
      >
        <KhoNickAvatar :nick="n" big />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[13.5px] font-semibold text-white">{{ n.name }}</span>
          <span class="block truncate text-xs text-[#93a3b4]">{{ about(n.key) }}</span>
        </span>
        <span
          class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
          :class="
            n.key === nick || picked.includes(n.key)
              ? 'bg-(--chat-main) text-white'
              : 'ring-2 ring-[#5c6d7e] ring-inset'
          "
        >
          <Check v-if="n.key === nick || picked.includes(n.key)" class="h-3.5 w-3.5" />
        </span>
      </button>
      <p v-if="!shown.length" class="px-3 py-6 text-center text-[13px] text-[#93a3b4]">
        Không có nick nào khớp.
      </p>
    </div>
    <div class="grid shrink-0 grid-cols-2 gap-2 pt-2">
      <button type="button" class="pbtn" @click="onlyThis">Chỉ nick này</button>
      <button type="button" class="pbtn is-main" @click="emit('done')">Xong</button>
    </div>
  </div>
</template>
