<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ArrowLeft, Clock, Loader2, Lock, Plus, Search, Star, X } from 'lucide-vue-next';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import LazyBlock from '@/components/telegram/LazyBlock.vue';
import PackList from '@/components/telegram/PackList.vue';
import PackModal from '@/components/telegram/PackModal.vue';
import TgSticker from '@/components/telegram/TgSticker.vue';
import { useTelegramStickersStore } from '@/stores/telegramStickers';
import { useToastStore } from '@/stores/toast';
import { EMOJI_GROUPS } from '@/utils/emojiData';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import {
  stickerApi,
  stickerPlatform,
  stickerPlatformInfo,
  type PackKind,
  type StickerItem,
  type StickerPack,
} from '@/utils/telegramStickers';

/**
 * Bảng Biểu cảm, Nhãn dán, GIF của khung chat, nội dung lấy từ chính nick đang chat.
 * Nick không phải Telegram thì account có dạng "zalo:mã". Màu lấy từ data-chat.
 */
const props = defineProps<{
  account: string;
  nick: string;
  /** Tin nhắn đã lưu thì nick thường cũng gửi được icon động */
  savedChat?: boolean;
}>();
const emit = defineEmits<{
  emoji: [text: string];
  customEmoji: [item: StickerItem];
  sticker: [item: StickerItem];
  gif: [item: StickerItem];
  close: [];
}>();

type Tab = 'emoji' | 'sticker' | 'gif';
const TABS: Array<{ id: Tab; name: string }> = [
  { id: 'emoji', name: 'Biểu cảm' },
  { id: 'sticker', name: 'Nhãn dán' },
  { id: 'gif', name: 'GIF' },
];
const TAB_KEY = 'telehub_sticker_tab';
const isTelegram = stickerPlatform(props.account) === 'telegram';
const platform = stickerPlatformInfo(props.account);
const tabs = platform.media ? TABS : TABS.slice(0, 1);

const store = useTelegramStickersStore();
const toast = useToastStore();

const savedTab = localStorage.getItem(TAB_KEY) as Tab | null;
const tab = ref<Tab>(tabs.some((t) => t.id === savedTab) ? (savedTab as Tab) : 'emoji');
const words = ref('');
/** Đang ở màn thêm bộ mới */
const adding = ref(false);
const body = ref<HTMLElement | null>(null);
const width = ref(360);
const active = ref('');
const viewing = ref<{ set: string; id?: string } | null>(null);

const lib = computed(() => store.libraries[props.account]);
const loading = computed(() => !lib.value && !store.errors[props.account]);
const kind = computed<PackKind>(() => (tab.value === 'emoji' ? 'emoji' : 'sticker'));
const isLink = computed(() =>
  isTelegram
    ? /(t\.me|telegram\.me)\/add|^tg:/i.test(words.value)
    : tab.value === 'sticker' && /\/stickerpack\//i.test(words.value)
);
const searching = computed(() => tab.value === 'sticker' && Boolean(words.value.trim()));
const showPacks = computed(
  () => tab.value !== 'gif' && (adding.value || isLink.value || searching.value)
);
/** Bấm dấu cộng để tìm bộ mới. Bộ icon động thì chỉ Telegram có. */
const canAddHere = computed(() => platform.canAdd && (isTelegram || tab.value === 'sticker'));

/* ---------- Bố cục: mỗi mục biết trước chiều cao nên bấm biểu tượng bên dưới là nhảy đúng chỗ ---------- */

interface Section {
  id: string;
  title: string;
  count: number;
  emojis?: string[];
  items?: StickerItem[];
  pack?: StickerPack;
  icon?: string;
  recent?: boolean;
}

const HEAD = 28;
const cols = computed(() =>
  Math.max(4, Math.floor((width.value - 16) / (tab.value === 'emoji' ? 42 : 76)))
);
const cell = computed(() => (width.value - 16) / cols.value);
const heightOf = (count: number): number => HEAD + Math.ceil(count / cols.value) * cell.value + 6;

/** Có nền tảng chưa cho biết bộ có mấy hình, mở ra mới rõ */
const GUESSED_COUNT = 16;
const packSections = (packs: StickerPack[]): Section[] =>
  packs.map((pack) => {
    const items = store.packs[store.packKey(props.account, pack.set)];
    return {
      id: `p${pack.set}`,
      title: pack.title,
      count: items?.length || pack.count || GUESSED_COUNT,
      pack,
      items,
    };
  });

const recentEmoji = computed(() => store.recentEmoji[props.account] || []);
const sections = computed<Section[]>(() => {
  if (tab.value === 'emoji') {
    return [
      ...(recentEmoji.value.length
        ? [{ id: 'recent', title: 'Dùng gần đây', count: recentEmoji.value.length, recent: true }]
        : []),
      ...packSections(lib.value?.emojiPacks || []),
      ...EMOJI_GROUPS.map((g) => ({
        id: `g${g.name}`,
        title: g.name,
        count: g.emojis.length,
        emojis: g.emojis,
        icon: g.icon,
      })),
    ];
  }
  if (!lib.value) return [];
  const { recent, faved, packs } = lib.value;
  return [
    ...(faved.length
      ? [{ id: 'faved', title: 'Yêu thích', count: faved.length, items: faved }]
      : []),
    ...(recent.length
      ? [{ id: 'recent', title: 'Dùng gần đây', count: recent.length, items: recent }]
      : []),
    ...packSections(packs),
  ];
});

function onNear(section: Section): void {
  if (section.pack && !section.items) {
    store.loadPack(props.account, section.pack.set, section.pack.count).catch(() => undefined);
  }
}

function jump(section: Section): void {
  if (adding.value || words.value) {
    adding.value = false;
    words.value = '';
  }
  active.value = section.id;
  void nextTick(() => {
    const at = sections.value.findIndex((s) => s.id === section.id);
    const top = sections.value.slice(0, at).reduce((sum, s) => sum + heightOf(s.count), 0);
    body.value?.scrollTo({ top });
  });
}

const strip = ref<HTMLElement | null>(null);
function onScroll(): void {
  if (showPacks.value || !body.value || tab.value === 'gif') return;
  let top = 0;
  for (const s of sections.value) {
    top += heightOf(s.count);
    if (top > body.value.scrollTop + 10) {
      active.value = s.id;
      return;
    }
  }
}
watch(active, (id) => {
  const el = strip.value?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
  if (!el || !strip.value) return;
  strip.value.scrollTo({ left: el.offsetLeft - strip.value.clientWidth / 2, behavior: 'smooth' });
});

let resize: ResizeObserver | null = null;
onMounted(() => {
  void store.open(props.account);
  resize = new ResizeObserver(([e]) => {
    if (e.contentRect.width) width.value = e.contentRect.width;
  });
  if (body.value) resize.observe(body.value);
  if (tab.value === 'gif') void openGifs();
});
onBeforeUnmount(() => {
  resize?.disconnect();
  findTurn++;
  window.clearTimeout(findTyping);
  window.clearTimeout(gifTyping);
  gifTurn++;
});

function setTab(next: Tab): void {
  if (tab.value === next) return;
  tab.value = next;
  localStorage.setItem(TAB_KEY, next);
  words.value = '';
  adding.value = false;
  active.value = '';
  body.value?.scrollTo({ top: 0 });
  if (next === 'gif') void openGifs();
}
watch(showPacks, () => body.value?.scrollTo({ top: 0 }));

/* ---------- Icon ---------- */

const keywords = ref<Record<string, string[]> | null>(null);
const keywordError = ref('');
const askedKeywords = ref(false);
/** Gõ không dấu vẫn tìm được */
const plain = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');

watch(words, (w) => {
  if (tab.value !== 'emoji' || !w.trim() || askedKeywords.value) return;
  askedKeywords.value = true;
  store.loadKeywords(props.account).then(
    (map) => {
      keywords.value = Object.fromEntries(
        Object.entries(map).map(([k, v]) => [plain(k), v] as const)
      );
    },
    (err: unknown) => {
      askedKeywords.value = false;
      keywordError.value =
        err instanceof WorkerOutdatedError
          ? 'Cần cài gói mới trên điện thoại mới tìm được icon bằng chữ'
          : (err as Error).message;
    }
  );
});
const foundEmoji = computed<string[]>(() => {
  const q = plain(words.value.trim());
  if (!q || !keywords.value) return [];
  const known = new Set(EMOJI_GROUPS.flatMap((g) => g.emojis.map((e) => e.replace(/\ufe0f/g, ''))));
  const exact: string[] = [];
  const near: string[] = [];
  for (const [word, emojis] of Object.entries(keywords.value)) {
    if (word === q) exact.push(...emojis);
    else if (word.startsWith(q) || word.includes(` ${q}`)) near.push(...emojis);
  }
  return [...new Set([...exact, ...near])]
    .filter((e) => known.has(e.replace(/\ufe0f/g, '')))
    .slice(0, 160);
});

function pickEmoji(emoji: string): void {
  store.noteEmoji(props.account, emoji);
  emit('emoji', emoji);
}
const locked = (item: StickerItem): boolean =>
  store.isLocked(props.account, item) && !(props.savedChat && tab.value === 'emoji');
function pickCustomEmoji(item: StickerItem): void {
  if (locked(item)) {
    toast.info(`Telegram chỉ cho nick có Premium gửi icon này, ${props.nick} chưa có.`);
    return;
  }
  store.noteEmoji(props.account, item);
  emit('customEmoji', item);
}

/* ---------- Nhãn dán ---------- */

/** Telegram chỉ tìm được cả bộ, các nền tảng khác tìm ra từng nhãn dán */
const found = ref<StickerItem[]>([]);
const finding = ref(false);
const findError = ref('');
let findTurn = 0;
let findTyping = 0;
watch(
  () => !isTelegram && searching.value && !adding.value && !isLink.value && words.value.trim(),
  (q) => {
    window.clearTimeout(findTyping);
    const mine = ++findTurn;
    found.value = [];
    findError.value = '';
    finding.value = Boolean(q);
    if (!q) return;
    findTyping = window.setTimeout(async () => {
      try {
        const items = await stickerApi.find(props.account, q);
        if (mine === findTurn) found.value = items;
      } catch (err) {
        if (mine === findTurn) findError.value = (err as Error).message;
      } finally {
        if (mine === findTurn) finding.value = false;
      }
    }, 450);
  }
);

function pickSticker(item: StickerItem): void {
  if (locked(item)) {
    toast.info(`Telegram chỉ cho nick có Premium gửi nhãn dán này, ${props.nick} chưa có.`);
    return;
  }
  store.noteSticker(props.account, item);
  emit('sticker', item);
}
const pickItem = (item: StickerItem): void =>
  tab.value === 'emoji' ? pickCustomEmoji(item) : pickSticker(item);
function pickFromPack(item: StickerItem): void {
  viewing.value = null;
  pickItem(item);
}

/* ---------- GIF ---------- */

const gifFound = ref<StickerItem[]>([]);
const gifNext = ref('');
const gifLoading = ref(false);
const gifError = ref('');
let gifTurn = 0;
let gifTyping = 0;
const savedGifs = computed(() => store.gifs[props.account] || []);
/** Chưa gõ gì thì hiện GIF đã lưu, rồi tới GIF đang nổi bật nếu nền tảng có */
const gifGroups = computed(() =>
  [
    ...(words.value.trim()
      ? []
      : [
          {
            title: isTelegram ? `GIF đã lưu của ${props.nick}` : 'GIF đã lưu',
            items: savedGifs.value,
          },
        ]),
    { title: words.value.trim() ? 'GIF tìm thấy' : 'GIF đang nổi bật', items: gifFound.value },
  ].filter((g) => g.items.length)
);
const isSavedGif = (item: StickerItem): boolean => savedGifs.value.some((g) => g.id === item.id);

async function openGifs(): Promise<void> {
  await gifJob(() => store.loadGifs(props.account));
  if (!isTelegram && !words.value.trim() && !gifFound.value.length) await searchGifs(false);
}
async function gifJob(job: () => Promise<unknown>): Promise<void> {
  gifLoading.value = true;
  gifError.value = '';
  const mine = ++gifTurn;
  try {
    await job();
  } catch (err) {
    if (mine === gifTurn && !(err instanceof WorkerOutdatedError)) {
      gifError.value = (err as Error).message;
    }
    if (err instanceof WorkerOutdatedError) store.setOutdated(props.account, true);
  } finally {
    if (mine === gifTurn) gifLoading.value = false;
  }
}
async function searchGifs(more: boolean): Promise<void> {
  const q = words.value.trim();
  await gifJob(async () => {
    const mine = gifTurn;
    const res = await stickerApi.searchGifs(props.account, q, more ? gifNext.value : '');
    if (mine !== gifTurn) return;
    const known = new Set(more ? gifFound.value.map((g) => g.id) : []);
    gifFound.value = [
      ...(more ? gifFound.value : []),
      ...res.items.filter((g) => !known.has(g.id) && known.add(g.id)),
    ];
    gifNext.value = res.next;
  });
}
watch(words, (w) => {
  if (tab.value !== 'gif') return;
  window.clearTimeout(gifTyping);
  gifTurn++;
  gifFound.value = [];
  gifNext.value = '';
  gifError.value = '';
  gifLoading.value = Boolean(w.trim());
  if (w.trim() || !isTelegram) gifTyping = window.setTimeout(() => void searchGifs(false), 500);
});

/** Xếp GIF thành hai hoặc ba cột, cột nào ngắn hơn thì nhận hình tiếp theo */
function gifColumns(list: StickerItem[]): StickerItem[][] {
  const n = width.value > 430 ? 3 : 2;
  const columns = Array.from({ length: n }, () => ({ height: 0, items: [] as StickerItem[] }));
  for (const item of list) {
    const short = columns.reduce((a, b) => (b.height < a.height ? b : a));
    short.items.push(item);
    short.height += item.w && item.h ? Math.min(1.6, item.h / item.w) : 0.75;
  }
  return columns.map((c) => c.items);
}
const gifRatio = (g: StickerItem): string =>
  g.w && g.h ? `${g.w} / ${Math.min(g.h, g.w * 1.6)}` : '4 / 3';

const placeholder = computed(() => {
  if (tab.value === 'gif') return 'Tìm GIF, ví dụ: cảm ơn';
  if (!adding.value && tab.value === 'emoji') return 'Tìm icon, ví dụ: cười, tim, lửa';
  if (isTelegram) {
    return `Tìm bộ ${tab.value === 'emoji' ? 'icon' : 'nhãn dán'} hoặc dán đường dẫn t.me`;
  }
  return adding.value ? 'Tìm bộ nhãn dán' : 'Tìm nhãn dán, ví dụ: cảm ơn';
});
</script>

<template>
  <div
    class="flex h-[min(430px,52vh)] flex-col overflow-hidden rounded-2xl bg-[#1c2835] text-slate-100 shadow-2xl ring-1 ring-black/30"
    role="dialog"
    aria-label="Biểu cảm, nhãn dán và GIF"
    @keydown.esc.stop="emit('close')"
  >
    <div class="flex items-center gap-1 p-2 pb-1.5" role="tablist">
      <button
        v-for="t in tabs"
        :key="t.id"
        type="button"
        role="tab"
        :aria-selected="tab === t.id"
        class="h-10 flex-1 cursor-pointer rounded-xl text-sm font-semibold transition-colors"
        :class="tab === t.id ? 'bg-(--chat-own) text-white' : 'text-[#8a9bac] hover:text-slate-200'"
        @click="setTab(t.id)"
      >
        {{ t.name }}
      </button>
      <button
        type="button"
        aria-label="Đóng bảng"
        class="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-400 hover:bg-white/10 hover:text-white"
        @click="emit('close')"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <div class="flex items-center gap-1 px-2 pb-1.5">
      <button
        v-if="adding"
        type="button"
        aria-label="Quay lại"
        class="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-300 hover:bg-white/10"
        @click="
          adding = false;
          words = '';
        "
      >
        <ArrowLeft class="h-4 w-4" />
      </button>
      <label
        class="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl bg-[#0e1621] px-3 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#8a9bac]" />
        <input
          v-model="words"
          type="text"
          :placeholder="placeholder"
          :aria-label="placeholder"
          class="min-w-0 flex-1 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#6d7f8f] lg:text-sm"
        />
        <button
          v-if="words"
          type="button"
          aria-label="Xóa chữ đang tìm"
          class="cursor-pointer text-[#8a9bac] hover:text-white"
          @click="words = ''"
        >
          <X class="h-4 w-4" />
        </button>
      </label>
    </div>

    <div
      ref="body"
      class="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2"
      @scroll.passive="onScroll"
    >
      <!-- Gói trên điện thoại còn cũ: icon thường vẫn dùng được -->
      <p
        v-if="store.isOutdated(account) && (tab !== 'emoji' || showPacks)"
        class="px-6 py-12 text-center text-sm leading-relaxed text-slate-300"
      >
        Phần này cần cài gói mới trên điện thoại. Cài xong mở lại bảng là có.
      </p>

      <template v-else-if="showPacks">
        <!-- Từng nhãn dán tìm thấy, bấm là gửi -->
        <template v-if="!isTelegram && !adding && !isLink">
          <p class="px-1 pt-1 pb-1.5 text-xs font-medium text-[#8a9bac]">Nhãn dán tìm thấy</p>
          <p v-if="findError" class="px-4 py-6 text-center text-xs text-rose-300">
            {{ findError }}
          </p>
          <p
            v-else-if="finding"
            class="flex items-center justify-center gap-2 py-6 text-xs text-slate-400"
          >
            <Loader2 class="h-4 w-4 animate-spin" />Đang tìm
          </p>
          <p
            v-else-if="!found.length"
            class="px-4 py-6 text-center text-xs leading-relaxed text-slate-400"
          >
            Không thấy nhãn dán nào, thử từ khác.
          </p>
          <div class="grid" :style="{ gridTemplateColumns: `repeat(${cols}, 1fr)` }">
            <button
              v-for="item in found"
              :key="item.id"
              type="button"
              class="cursor-pointer rounded-xl p-1 hover:bg-white/10"
              :style="{ height: `${cell}px` }"
              :title="item.label"
              :aria-label="`Gửi nhãn dán ${item.label || ''}`"
              @click="pickSticker(item)"
              @contextmenu.prevent="item.set && (viewing = { set: item.set, id: item.id })"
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
        </template>
        <PackList
          v-if="platform.canAdd"
          :account="account"
          :kind="kind"
          :query="words"
          @view="viewing = { set: $event.name }"
        />
      </template>

      <!-- GIF -->
      <template v-else-if="tab === 'gif'">
        <p
          v-if="!gifError && gifLoading && !gifGroups.length"
          class="flex items-center justify-center gap-2 py-10 text-xs text-slate-400"
        >
          <Loader2 class="h-4 w-4 animate-spin" />Đang lấy GIF
        </p>
        <p
          v-else-if="!gifError && !gifGroups.length"
          class="px-4 py-10 text-center text-xs leading-relaxed text-slate-400"
        >
          {{
            words.trim()
              ? 'Không thấy GIF nào, thử từ khác.'
              : 'Nick này chưa lưu GIF nào. Gõ từ khóa ở trên để tìm.'
          }}
        </p>
        <template v-for="group in gifGroups" :key="group.title">
          <p class="px-1 pt-1 pb-1.5 text-xs font-medium text-[#8a9bac]">{{ group.title }}</p>
          <div class="mb-1.5 flex gap-1.5">
            <div
              v-for="(column, i) in gifColumns(group.items)"
              :key="i"
              class="flex min-w-0 flex-1 flex-col gap-1.5"
            >
              <div
                v-for="g in column"
                :key="g.id"
                class="group relative overflow-hidden rounded-xl bg-[#0e1621]"
                :style="{ aspectRatio: gifRatio(g) }"
              >
                <button
                  type="button"
                  class="absolute inset-0 cursor-pointer"
                  aria-label="Gửi GIF này"
                  @click="emit('gif', g)"
                >
                  <TgSticker
                    :account="account"
                    :item="g"
                    :thumb="g.thumb"
                    gif
                    class="tg-gif h-full w-full"
                  />
                </button>
                <button
                  type="button"
                  class="absolute top-1 right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white opacity-100 transition-opacity hover:bg-black/75 focus-visible:opacity-100 lg:opacity-0 lg:group-hover:opacity-100"
                  :title="isSavedGif(g) ? 'Bỏ khỏi GIF đã lưu' : 'Lưu GIF'"
                  :aria-label="isSavedGif(g) ? 'Bỏ khỏi GIF đã lưu' : 'Lưu GIF'"
                  @click="store.saveGif(account, { id: g.id }, !isSavedGif(g))"
                >
                  <Star
                    class="h-3.5 w-3.5"
                    :class="isSavedGif(g) ? 'fill-amber-300 text-amber-300' : ''"
                  />
                </button>
              </div>
            </div>
          </div>
        </template>
        <p v-if="gifError" class="px-4 py-8 text-center text-xs text-rose-300">{{ gifError }}</p>
        <button
          v-if="gifNext && gifFound.length"
          type="button"
          :disabled="gifLoading"
          class="my-2 flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-white/5 text-xs font-semibold text-slate-200 hover:bg-white/10 disabled:cursor-default"
          @click="searchGifs(true)"
        >
          <Loader2 v-if="gifLoading" class="h-3.5 w-3.5 animate-spin" />Xem thêm GIF
        </button>
        <div class="h-2" />
      </template>

      <!-- Tìm icon bằng chữ -->
      <template v-else-if="tab === 'emoji' && words.trim()">
        <p class="px-1 pt-1 pb-1.5 text-xs font-medium text-[#8a9bac]">Icon tìm thấy</p>
        <p v-if="!keywords" class="py-10 text-center text-xs text-slate-400">
          {{ keywordError || 'Đang tìm' }}
        </p>
        <p v-else-if="!foundEmoji.length" class="py-10 text-center text-xs text-slate-400">
          Không thấy icon nào, thử từ khác.
        </p>
        <div class="grid" :style="{ gridTemplateColumns: `repeat(${cols}, 1fr)` }">
          <button
            v-for="e in foundEmoji"
            :key="e"
            type="button"
            class="flex cursor-pointer items-center justify-center rounded-lg hover:bg-white/10"
            :style="{ height: `${cell}px` }"
            :aria-label="`Chèn ${e}`"
            @mousedown.prevent
            @click="pickEmoji(e)"
          >
            <AppleEmoji :emoji="e" :size="28" />
          </button>
        </div>
      </template>

      <!-- Kho của nick -->
      <template v-else>
        <p
          v-if="tab === 'sticker' && loading"
          class="flex items-center justify-center gap-2 py-14 text-xs text-slate-400"
        >
          <Loader2 class="h-4 w-4 animate-spin" />Đang lấy nhãn dán của {{ nick }}
        </p>
        <div v-else-if="tab === 'sticker' && !lib" class="px-4 py-12 text-center text-xs">
          <p class="text-rose-300">{{ store.errors[account] }}</p>
          <button
            type="button"
            class="mt-3 h-10 cursor-pointer rounded-xl bg-white/10 px-4 font-semibold hover:bg-white/15"
            @click="store.open(account)"
          >
            Thử lại
          </button>
        </div>
        <div
          v-else-if="tab === 'sticker' && !sections.length"
          class="px-4 py-12 text-center text-sm text-slate-300"
        >
          <p>{{ lib?.notice || `${nick} chưa có bộ nhãn dán nào.` }}</p>
          <button
            v-if="platform.canAdd"
            type="button"
            class="mt-3 h-10 cursor-pointer rounded-xl bg-(--chat-accent) px-4 text-sm font-semibold hover:brightness-110"
            @click="adding = true"
          >
            Tìm bộ để thêm
          </button>
        </div>

        <p
          v-else-if="tab === 'sticker' && lib?.notice"
          class="mb-1 rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200"
        >
          {{ lib.notice }}
        </p>

        <LazyBlock
          v-for="s in sections"
          :key="`${tab}${s.id}`"
          :height="heightOf(s.count)"
          @near="onNear(s)"
        >
          <button
            v-if="s.pack"
            type="button"
            class="flex h-7 w-full cursor-pointer items-center px-1 text-left text-xs font-medium text-[#8a9bac] hover:text-slate-200"
            :title="`Xem bộ ${s.title}`"
            @click="viewing = { set: s.pack.name }"
          >
            <span class="truncate">{{ s.title }}</span>
          </button>
          <p v-else class="flex h-7 items-center px-1 text-xs font-medium text-[#8a9bac]">
            {{ s.title }}
          </p>
          <div class="grid" :style="{ gridTemplateColumns: `repeat(${cols}, 1fr)` }">
            <template v-if="s.recent">
              <button
                v-for="e in recentEmoji"
                :key="typeof e === 'string' ? e : e.id"
                type="button"
                class="flex cursor-pointer items-center justify-center rounded-lg hover:bg-white/10"
                :style="{ height: `${cell}px` }"
                :aria-label="`Chèn ${typeof e === 'string' ? e : e.alt}`"
                @mousedown.prevent
                @click="typeof e === 'string' ? pickEmoji(e) : pickCustomEmoji(e)"
              >
                <AppleEmoji v-if="typeof e === 'string'" :emoji="e" :size="28" />
                <TgSticker
                  v-else
                  :account="account"
                  :item="e"
                  :thumb="e.thumb"
                  :alt="e.alt"
                  class="h-7 w-7"
                />
              </button>
            </template>
            <template v-else-if="s.emojis">
              <button
                v-for="e in s.emojis"
                :key="e"
                type="button"
                class="flex cursor-pointer items-center justify-center rounded-lg hover:bg-white/10"
                :style="{ height: `${cell}px` }"
                :aria-label="`Chèn ${e}`"
                @mousedown.prevent
                @click="pickEmoji(e)"
              >
                <AppleEmoji :emoji="e" :size="28" />
              </button>
            </template>
            <template v-else>
              <button
                v-for="item in s.items || []"
                :key="item.id"
                type="button"
                class="relative cursor-pointer rounded-xl hover:bg-white/10"
                :class="tab === 'emoji' ? 'p-1.5' : 'p-1'"
                :style="{ height: `${cell}px` }"
                :title="item.label"
                :aria-label="
                  tab === 'emoji' ? `Chèn ${item.alt}` : `Gửi nhãn dán ${item.label || item.alt}`
                "
                @mousedown.prevent
                @click="pickItem(item)"
                @contextmenu.prevent="item.set && (viewing = { set: item.set, id: item.id })"
              >
                <TgSticker
                  :account="account"
                  :item="item"
                  :thumb="item.thumb"
                  :alt="item.alt"
                  class="h-full w-full"
                />
                <span
                  v-if="tab === 'sticker' && locked(item)"
                  class="absolute right-0.5 bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/60"
                  title="Cần Telegram Premium"
                >
                  <Lock class="h-2.5 w-2.5" />
                </span>
              </button>
            </template>
          </div>
        </LazyBlock>
      </template>
    </div>

    <!-- Hàng biểu tượng các bộ -->
    <div v-if="tab !== 'gif'" class="flex items-center gap-1 border-t border-white/10 px-1.5 py-1">
      <button
        v-if="canAddHere"
        type="button"
        class="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg"
        :class="
          adding
            ? 'bg-(--chat-own) text-white'
            : 'text-[#8a9bac] hover:bg-white/10 hover:text-white'
        "
        :title="tab === 'emoji' ? 'Thêm bộ icon' : 'Thêm bộ nhãn dán'"
        :aria-label="tab === 'emoji' ? 'Thêm bộ icon' : 'Thêm bộ nhãn dán'"
        @click="
          adding = !adding;
          words = '';
        "
      >
        <Plus class="h-5 w-5" />
      </button>
      <div ref="strip" class="no-scrollbar relative flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
        <button
          v-for="s in sections"
          :key="s.id"
          type="button"
          :data-id="s.id"
          class="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg p-1.5"
          :class="
            active === s.id && !adding
              ? 'bg-(--chat-own) text-white'
              : 'text-[#8a9bac] hover:bg-white/10'
          "
          :title="s.title"
          :aria-label="s.title"
          @click="jump(s)"
        >
          <Star v-if="s.id === 'faved'" class="h-5 w-5" />
          <Clock v-else-if="s.id === 'recent'" class="h-5 w-5" />
          <AppleEmoji v-else-if="s.icon" :emoji="s.icon" :size="22" />
          <TgSticker
            v-else-if="s.pack"
            :account="account"
            :pack-icon="s.pack.set"
            still
            class="h-full w-full"
          />
        </button>
      </div>
    </div>

    <PackModal
      v-if="viewing"
      :account="account"
      :set="viewing.set"
      :picked-id="viewing.id"
      @close="viewing = null"
      @pick="pickFromPack"
    />
  </div>
</template>
