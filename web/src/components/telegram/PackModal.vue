<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Check, Loader2, Plus, Send, Star, Trash2, Users, X } from 'lucide-vue-next';
import TgSticker from '@/components/telegram/TgSticker.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useTelegramStickersStore } from '@/stores/telegramStickers';
import {
  stickerPlatform,
  stickerPlatformInfo,
  type StickerItem,
  type StickerPack,
} from '@/utils/telegramStickers';

/** Xem cả bộ nhãn dán hoặc icon, thêm vào nick, thêm cho mọi nick, bỏ khỏi nick. */
const props = defineProps<{
  account: string;
  set: string;
  /** Hình đang chọn khi mở từ một nhãn dán */
  pickedId?: string;
}>();
const emit = defineEmits<{ close: []; pick: [item: StickerItem] }>();

const store = useTelegramStickersStore();
const nick = computed(() => useAccountsStore().getAccountById(props.account)?.nick || 'nick này');
/** Telegram thêm vào từng nick, nền tảng khác thì mọi nick dùng chung một kho */
const isTelegram = stickerPlatform(props.account) === 'telegram';
const platform = stickerPlatformInfo(props.account);

const pack = ref<StickerPack | null>(null);
const items = ref<StickerItem[]>([]);
const picked = ref<StickerItem | null>(null);
const error = ref('');
const busy = ref<'' | 'one' | 'all' | 'remove'>('');

const isEmoji = computed(() => pack.value?.kind === 'emoji');
const added = computed(() => Boolean(pack.value && store.hasPack(props.account, pack.value)));

async function load(): Promise<void> {
  error.value = '';
  // Mở từ tin nhắn thì có thể chưa biết nick đã có những bộ nào
  if (!store.libraries[props.account]) void store.open(props.account);
  try {
    await store.viewPack(props.account, props.set, (res) => {
      pack.value = res.pack;
      items.value = res.items;
      const id = picked.value?.id || props.pickedId;
      picked.value = res.items.find((i) => i.id === id) || null;
    });
  } catch (err) {
    error.value = (err as Error).message;
  }
}

async function run(what: 'one' | 'all' | 'remove'): Promise<void> {
  if (!pack.value || busy.value) return;
  busy.value = what;
  if (what === 'remove') await store.removePack(props.account, pack.value);
  else await store.addPack(props.account, pack.value, what === 'all');
  busy.value = '';
}

const onKey = (e: KeyboardEvent): void => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  emit('close');
};
onMounted(() => {
  void load();
  window.addEventListener('keydown', onKey, true);
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true));
</script>

<template>
  <Teleport to="body">
    <div
      :data-chat="stickerPlatform(account)"
      class="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        :aria-label="pack ? `Bộ ${pack.title}` : 'Bộ nhãn dán'"
        class="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-2xl bg-[#17212b] text-slate-100 shadow-2xl sm:max-w-md sm:rounded-2xl"
        style="padding-bottom: env(safe-area-inset-bottom)"
      >
        <div class="flex items-center gap-2 py-2 pr-2 pl-4">
          <div class="min-w-0 flex-1">
            <p class="truncate text-base font-semibold">{{ pack?.title || 'Đang mở bộ' }}</p>
            <p v-if="pack" class="text-xs text-[#8a9bac]">
              {{ pack.count }} {{ isEmoji ? 'icon' : 'nhãn dán' }}
            </p>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            class="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white"
            @click="emit('close')"
          >
            <X class="h-5 w-5" />
          </button>
        </div>

        <div v-if="picked" class="flex items-center gap-3 bg-[#1c2835] px-4 py-3">
          <TgSticker
            :key="picked.id"
            :account="account"
            :item="picked"
            :thumb="picked.thumb"
            :alt="picked.alt"
            class="h-24 w-24 shrink-0"
          />
          <div class="flex min-w-0 flex-1 flex-col items-start gap-1.5">
            <button
              type="button"
              class="flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-(--chat-accent) px-3.5 text-sm font-semibold hover:brightness-110"
              @click="emit('pick', picked)"
            >
              <Send class="h-4 w-4" />{{ isEmoji ? 'Chèn icon này' : 'Gửi nhãn dán này' }}
            </button>
            <button
              v-if="!isEmoji"
              type="button"
              class="flex h-10 cursor-pointer items-center gap-2 rounded-lg px-3.5 text-sm text-slate-200 hover:bg-white/10"
              @click="store.fave(account, picked, !store.isFaved(account, picked.id))"
            >
              <Star
                class="h-4 w-4"
                :class="store.isFaved(account, picked.id) ? 'fill-amber-300 text-amber-300' : ''"
              />
              {{ store.isFaved(account, picked.id) ? 'Bỏ yêu thích' : 'Yêu thích' }}
            </button>
          </div>
        </div>

        <div class="min-h-40 flex-1 overflow-y-auto px-3 py-2">
          <p v-if="error" class="px-4 py-12 text-center text-sm text-rose-300">{{ error }}</p>
          <p
            v-else-if="!pack"
            class="flex items-center justify-center gap-2 py-12 text-sm text-slate-400"
          >
            <Loader2 class="h-4 w-4 animate-spin" />Đang lấy từ {{ platform.name }}
          </p>
          <div
            v-else
            class="grid gap-1"
            :class="isEmoji ? 'grid-cols-7' : 'grid-cols-4 sm:grid-cols-5'"
          >
            <button
              v-for="item in items"
              :key="item.id"
              type="button"
              class="aspect-square cursor-pointer rounded-xl p-1.5 hover:bg-white/10"
              :class="picked?.id === item.id ? 'bg-(--chat-own)' : ''"
              :title="item.label"
              :aria-label="`Chọn ${item.label || item.alt || 'hình này'}`"
              :aria-pressed="picked?.id === item.id"
              @click="picked = item"
            >
              <TgSticker
                :account="account"
                :item="item"
                :thumb="item.thumb"
                :alt="item.alt"
                class="h-full w-full"
              />
            </button>
          </div>
        </div>

        <div
          v-if="pack && platform.canAdd"
          class="flex flex-wrap gap-2 border-t border-white/10 p-3"
        >
          <button
            v-if="!added"
            type="button"
            :disabled="Boolean(busy)"
            class="flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-(--chat-accent) px-3 text-sm font-semibold hover:brightness-110 disabled:cursor-default disabled:opacity-60"
            @click="run('one')"
          >
            <Loader2 v-if="busy === 'one'" class="h-4 w-4 shrink-0 animate-spin" />
            <Plus v-else class="h-4 w-4 shrink-0" />
            <span class="truncate">{{ isTelegram ? `Thêm vào ${nick}` : 'Thêm bộ này' }}</span>
          </button>
          <template v-else>
            <span class="flex h-11 items-center gap-1.5 px-1 text-sm text-[#8a9bac]">
              <Check class="h-4 w-4 shrink-0" />{{
                isTelegram ? `${nick} đã có` : 'Đã có trong bảng'
              }}
            </span>
            <button
              type="button"
              :disabled="Boolean(busy)"
              class="flex h-11 cursor-pointer items-center gap-2 rounded-xl px-3 text-sm text-rose-300 hover:bg-rose-500/15 disabled:cursor-default disabled:opacity-60"
              @click="run('remove')"
            >
              <Loader2 v-if="busy === 'remove'" class="h-4 w-4 animate-spin" />
              <Trash2 v-else class="h-4 w-4" />Bỏ bộ này
            </button>
          </template>
          <button
            v-if="isTelegram && store.nickCount > 1"
            type="button"
            :disabled="Boolean(busy)"
            class="flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-semibold whitespace-nowrap hover:bg-white/15 disabled:cursor-default disabled:opacity-60"
            @click="run('all')"
          >
            <Loader2 v-if="busy === 'all'" class="h-4 w-4 animate-spin" />
            <Users v-else class="h-4 w-4" />
            {{ busy === 'all' ? 'Đang thêm từng nick' : 'Thêm cho tất cả nick' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
