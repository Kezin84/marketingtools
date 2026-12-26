<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Check, Loader2, Plus } from 'lucide-vue-next';
import TgSticker from '@/components/telegram/TgSticker.vue';
import { useTelegramStickersStore } from '@/stores/telegramStickers';
import {
  stickerApi,
  stickerPlatformInfo,
  type PackKind,
  type StickerPack,
} from '@/utils/telegramStickers';

/** Các bộ tìm thấy trên nền tảng của nick, chưa gõ gì thì hiện bộ đang nổi bật. */
const props = defineProps<{ account: string; kind: PackKind; query: string }>();
const emit = defineEmits<{ view: [pack: StickerPack] }>();

const store = useTelegramStickersStore();
const platform = computed(() => stickerPlatformInfo(props.account));
const found = ref<StickerPack[]>([]);
const loading = ref(true);
const error = ref('');
const adding = ref('');
let turn = 0;
let typing = 0;

async function search(): Promise<void> {
  const mine = ++turn;
  loading.value = true;
  error.value = '';
  try {
    const packs = await stickerApi.search(props.account, props.kind, props.query.trim());
    if (mine === turn) found.value = packs;
  } catch (err) {
    if (mine !== turn) return;
    found.value = [];
    error.value = (err as Error).message;
  } finally {
    if (mine === turn) loading.value = false;
  }
}
watch(
  () => [props.account, props.kind, props.query],
  (_now, before) => {
    window.clearTimeout(typing);
    typing = window.setTimeout(search, before ? 450 : 0);
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  turn++;
  window.clearTimeout(typing);
});

async function add(pack: StickerPack): Promise<void> {
  adding.value = pack.name;
  await store.addPack(props.account, pack, false);
  adding.value = '';
}
</script>

<template>
  <div class="px-1 pb-2">
    <p class="px-1.5 pt-1 pb-1.5 text-xs font-medium text-[#8a9bac]">
      {{ query.trim() ? 'Bộ tìm thấy' : 'Bộ đang nổi bật' }}
    </p>
    <p
      v-if="loading && !found.length"
      class="flex items-center justify-center gap-2 py-10 text-xs text-slate-400"
    >
      <Loader2 class="h-4 w-4 animate-spin" />Đang tìm trên {{ platform.name }}
    </p>
    <p v-else-if="error" class="px-4 py-10 text-center text-xs text-rose-300">{{ error }}</p>
    <p v-else-if="!found.length" class="px-4 py-10 text-center text-xs text-slate-400">
      Không thấy bộ nào. Thử tên khác, hoặc dán đường dẫn của bộ.
    </p>
    <div
      v-for="pack in found"
      :key="pack.set"
      class="rounded-xl px-1.5 py-2 hover:bg-white/5"
      :class="loading ? 'opacity-60' : ''"
    >
      <div class="flex items-center gap-2">
        <TgSticker
          v-if="!pack.covers.length"
          :account="account"
          :pack-icon="pack.set"
          still
          class="h-11 w-11 shrink-0"
        />
        <button
          type="button"
          class="min-w-0 flex-1 cursor-pointer text-left"
          @click="emit('view', pack)"
        >
          <span class="block truncate text-sm font-medium text-slate-100">{{ pack.title }}</span>
          <span v-if="pack.count" class="block text-xs text-[#8a9bac]">
            {{ pack.count }} {{ kind === 'emoji' ? 'icon' : 'nhãn dán' }}
          </span>
        </button>
        <span
          v-if="store.hasPack(account, pack)"
          class="flex shrink-0 items-center gap-1 px-2 text-xs text-[#8a9bac]"
        >
          <Check class="h-3.5 w-3.5" />Đã có
        </span>
        <button
          v-else
          type="button"
          :disabled="Boolean(adding)"
          class="flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-(--chat-accent) px-3 text-xs font-semibold text-white hover:brightness-110 disabled:cursor-default disabled:opacity-60"
          @click="add(pack)"
        >
          <Loader2 v-if="adding === pack.name" class="h-3.5 w-3.5 animate-spin" />
          <Plus v-else class="h-3.5 w-3.5" />Thêm
        </button>
      </div>
      <button
        v-if="pack.covers.length"
        type="button"
        class="mt-1.5 grid w-full cursor-pointer grid-cols-5 gap-1.5"
        :aria-label="`Xem bộ ${pack.title}`"
        @click="emit('view', pack)"
      >
        <TgSticker
          v-for="item in pack.covers"
          :key="item.id"
          :account="account"
          :item="item"
          :thumb="item.thumb"
          :alt="item.alt"
          class="aspect-square"
        />
      </button>
    </div>
  </div>
</template>
