<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Loader2, Search, X } from 'lucide-vue-next';
import { facebookApi, type Sticker, type StickerPack } from '@/utils/facebookApi';

/** Bảng nhãn dán Facebook, lấy bằng một nick có cookie. */
const props = defineProps<{ nickId: string }>();
const emit = defineEmits<{ pick: [sticker: Sticker]; close: [] }>();

const packs = ref<StickerPack[]>([]);
const stickers = ref<Sticker[]>([]);
const packId = ref('');
const words = ref('');
const loading = ref(false);
const error = ref('');
let turn = 0;

async function show(input: { packId?: string; query?: string }): Promise<void> {
  const mine = ++turn;
  loading.value = true;
  error.value = '';
  stickers.value = [];
  try {
    const res = await facebookApi.stickers({ nickId: props.nickId, ...input });
    if (mine !== turn) return;
    if (res.packs) {
      packs.value = res.packs;
      if (res.packs[0]) return await openPack(res.packs[0].id);
      error.value = 'Nick này chưa có bộ nhãn dán nào. Gõ từ khóa để tìm.';
    } else {
      stickers.value = res.stickers || [];
      if (!stickers.value.length) error.value = 'Không thấy nhãn dán nào';
    }
  } catch (err) {
    if (mine === turn) error.value = (err as Error).message;
  } finally {
    if (mine === turn) loading.value = false;
  }
}
async function openPack(id: string): Promise<void> {
  packId.value = id;
  words.value = '';
  await show({ packId: id });
}
function search(): void {
  const query = words.value.trim();
  if (!query) return;
  packId.value = '';
  void show({ query });
}
onMounted(() => void show({}));
</script>

<template>
  <div
    class="rounded-xl border border-slate-700 bg-slate-900 p-2.5"
    @keydown.esc.stop="emit('close')"
  >
    <div class="flex items-center gap-2">
      <form
        class="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-2.5 focus-within:border-blue-500"
        @submit.prevent="search"
      >
        <Search class="h-4 w-4 shrink-0 text-slate-400" />
        <input
          v-model="words"
          type="search"
          placeholder="Tìm nhãn dán, ví dụ: cảm ơn"
          aria-label="Tìm nhãn dán"
          class="min-w-0 flex-1 bg-transparent text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm"
        />
        <button
          type="submit"
          :disabled="!words.trim()"
          class="cursor-pointer text-xs font-semibold text-sky-400 disabled:cursor-default disabled:opacity-40"
        >
          Tìm
        </button>
      </form>
      <button
        type="button"
        class="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
        aria-label="Đóng bảng nhãn dán"
        @click="emit('close')"
      >
        <X class="h-4 w-4" />
      </button>
    </div>
    <div v-if="packs.length" class="mt-2 flex gap-1 overflow-x-auto pb-1">
      <button
        v-for="p in packs"
        :key="p.id"
        type="button"
        class="h-10 w-10 shrink-0 cursor-pointer rounded-lg p-1"
        :class="packId === p.id ? 'bg-sky-500/25' : 'hover:bg-slate-800'"
        :title="p.name"
        :aria-label="`Bộ nhãn dán ${p.name}`"
        :aria-pressed="packId === p.id"
        @click="openPack(p.id)"
      >
        <img
          :src="p.icon"
          alt=""
          loading="lazy"
          referrerpolicy="no-referrer"
          class="h-full w-full object-contain"
        />
      </button>
    </div>
    <div class="mt-1.5 h-52 overflow-y-auto">
      <p
        v-if="loading"
        class="flex h-full items-center justify-center gap-2 text-xs text-slate-400"
      >
        <Loader2 class="h-4 w-4 animate-spin" />Đang lấy nhãn dán
      </p>
      <p
        v-else-if="error"
        class="flex h-full items-center justify-center px-4 text-center text-xs text-slate-400"
      >
        {{ error }}
      </p>
      <div v-else class="grid grid-cols-4 gap-1 sm:grid-cols-6">
        <button
          v-for="s in stickers"
          :key="s.id"
          type="button"
          class="aspect-square cursor-pointer rounded-lg p-1.5 hover:bg-slate-800"
          :aria-label="`Chọn nhãn dán ${s.label || s.id}`"
          @click="emit('pick', s)"
        >
          <img
            :src="s.url"
            alt=""
            loading="lazy"
            referrerpolicy="no-referrer"
            class="h-full w-full object-contain"
          />
        </button>
      </div>
    </div>
  </div>
</template>
