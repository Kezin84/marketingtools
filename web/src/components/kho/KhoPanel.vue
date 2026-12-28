<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import {
  ChevronDown,
  Copy,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageSquareText,
  Mic,
  MoreHorizontal,
  PenLine,
  Play,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-vue-next';
import KhoNickAvatar from '@/components/kho/KhoNickAvatar.vue';
import KhoNickPicker from '@/components/kho/KhoNickPicker.vue';
import KhoThumb from '@/components/kho/KhoThumb.vue';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useKhoStore } from '@/stores/kho';
import { useLayoutStore } from '@/stores/layout';
import { durationText } from '@/utils/chatLook';
import {
  canTake,
  filesText,
  isTile,
  isVoice,
  khoText,
  SHARED,
  SHARED_NAME,
  useKhoNicks,
  type KhoItem,
  type KhoNick,
} from '@/utils/kho';
import type { KhoComposer } from '@/utils/khoComposer';
import { foldText } from '@/utils/listChips';
import { clampToScreen } from '@/utils/menuPosition';

/** Kho nội dung cạnh khung chat: bấm một mục là đưa vào ô nhắn, không gửi ngay. */
const props = defineProps<{ composer: KhoComposer }>();
const emit = defineEmits<{ close: [] }>();

const MAX_ROWS = 6;
const MAX_TILES = 8;

const kho = useKhoStore();
const auth = useAuthStore();
const layout = useLayoutStore();
const nicks = useKhoNicks();
const nick = computed(() => props.composer.nick.value);
const accept = computed(() => props.composer.host.accept);

const picking = ref(false);
const search = ref('');
/** Phần nào đang mở hết */
const full = ref<string[]>([]);
/** Ghi âm đang mở để nghe */
const listening = ref('');
const menu = ref<{ item: KhoItem; x: number; y: number } | null>(null);
const menuPanel = ref<HTMLElement | null>(null);
watch(nick, () => {
  picking.value = false;
  listening.value = '';
  menu.value = null;
});

interface Section {
  key: string;
  nick?: KhoNick;
  title: string;
  other: boolean;
  count: number;
  rows: KhoItem[];
  tiles: KhoItem[];
  cut: boolean;
}
const nickOf = (key: string): KhoNick | undefined => nicks.value.find((n) => n.key === key);
const nameOf = (key: string): string => nickOf(key)?.name || 'Nick đã gỡ';
const extras = computed(() => kho.extrasOf(nick.value));
const needle = computed(() => foldText(search.value.trim()));

function section(key: string): Section {
  const other = key !== nick.value && key !== SHARED;
  const words = needle.value.split(/\s+/);
  const items = kho.itemsOf(key).filter((item) => {
    const text = foldText(
      `/${item.shortcut} ${item.title} ${khoText(item)} ${(item.attachments || []).map((a) => a.originalName).join(' ')}`
    );
    return words.every((w) => text.includes(w));
  });
  const rows = items.filter((i) => !isTile(i));
  const tiles = items.filter(isTile);
  const all = Boolean(needle.value) || full.value.includes(key);
  return {
    key,
    nick: nickOf(key),
    title: key === SHARED ? SHARED_NAME : other ? nameOf(key) : `${nameOf(key)}, nick đang chat`,
    other,
    count: items.length,
    rows: all ? rows : rows.slice(0, MAX_ROWS),
    tiles: all ? tiles : tiles.slice(0, MAX_TILES),
    cut: !all && (rows.length > MAX_ROWS || tiles.length > MAX_TILES),
  };
}
const sections = computed(() => {
  const list = [nick.value, ...extras.value, SHARED].map(section);
  return needle.value ? list.filter((s) => s.count) : list;
});

const urlOf = (item: KhoItem): string =>
  buildUploadedMediaUrl(item.attachments?.[0]?.filename || '', auth.idToken || '');
const isPicture = (item: KhoItem): boolean =>
  Boolean(item.attachments?.length && item.attachments[0].kind !== 'document');
function look(item: KhoItem) {
  const first = item.attachments?.[0];
  if (first?.voice) return { icon: Mic, tint: 'bg-[#7a4fb0]' };
  if (first?.kind === 'photo') return { icon: ImageIcon, tint: 'bg-[#6b4a2f]' };
  if (first?.kind === 'video') return { icon: Film, tint: 'bg-[#8a3d55]' };
  if (first) return { icon: FileText, tint: 'bg-[#2f6b62]' };
  return { icon: MessageSquareText, tint: 'bg-[#33567c]' };
}
function about(item: KhoItem): string {
  const files = filesText(item.attachments);
  const voice = item.attachments?.[0]?.voice;
  if (voice) return `${files} ${durationText(voice.ms / 1000)}`;
  const text = khoText(item);
  return files && text ? `${files}, kèm lời nhắn` : files || text;
}
/** Nền tảng này không gửi được gì trong mục đó */
const blocked = (item: KhoItem): boolean =>
  isVoice(item)
    ? accept.value === null
    : !khoText(item) && !item.attachments?.some((a) => canTake(a, accept.value));

/** Điện thoại: bảng che hết khung chat nên chọn xong là cất đi */
const doneOnPhone = (): void => {
  if (!layout.isDesktop) emit('close');
};
function pick(item: KhoItem): void {
  if (isVoice(item)) {
    listening.value = listening.value === item.id ? '' : item.id;
    return;
  }
  props.composer.use(item);
  doneOnPhone();
}
async function sendRecording(item: KhoItem): Promise<void> {
  await props.composer.sendRecording(item);
  doneOnPhone();
}
const chosen = computed(() => props.composer.host.staged().length);

async function openMenu(e: MouseEvent, item: KhoItem): Promise<void> {
  menu.value = { item, x: e.clientX, y: e.clientY };
  await nextTick();
  if (menuPanel.value) {
    menu.value = { item, ...clampToScreen(menuPanel.value, e.clientX, e.clientY) };
  }
}
const actions = computed(() => {
  const item = menu.value?.item;
  if (!item) return [];
  return [
    { label: 'Sửa', icon: PenLine, run: () => kho.edit(item) },
    ...(item.accountId === nick.value
      ? []
      : [
          {
            label: 'Chép sang nick này',
            icon: Copy,
            run: () => void kho.copyTo(item, nick.value, nameOf(nick.value)),
          },
        ]),
    ...(item.accountId === SHARED
      ? []
      : [{ label: 'Đưa vào phần chung', icon: Layers, run: () => void kho.share(item) }]),
    { label: 'Xoá', icon: Trash2, bad: true, run: () => void kho.remove(item) },
  ];
});
function act(run: () => void): void {
  menu.value = null;
  run();
}
const dropExtra = (key: string): void =>
  kho.setExtras(
    nick.value,
    extras.value.filter((k) => k !== key)
  );
const openAll = (key: string): void => {
  full.value = [...full.value, key];
};
</script>

<template>
  <div class="kho-panel text-[13px] text-slate-200">
    <div class="sticky top-0 z-10 bg-[#17212b] px-3 pt-3 pb-2">
      <header class="flex items-center gap-1 pl-1">
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-[15px] font-bold text-white">Kho nội dung</h2>
          <p class="truncate text-xs text-[#93a3b4]">Bấm một mục để đưa vào ô nhắn</p>
        </div>
        <button
          type="button"
          class="icon-btn"
          title="Thêm vào kho"
          aria-label="Thêm vào kho"
          @click="kho.add({ accountId: nick })"
        >
          <Plus class="h-5 w-5" />
        </button>
        <button type="button" class="icon-btn" aria-label="Đóng kho" @click="emit('close')">
          <X class="h-5 w-5" />
        </button>
      </header>

      <div class="relative mt-2">
        <button
          type="button"
          class="flex h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left transition hover:brightness-110"
          :class="extras.length ? 'bg-(--chat-own) text-white' : 'bg-white/6'"
          :aria-expanded="picking"
          title="Chọn xem thêm kho của nick khác"
          @click="picking = !picking"
        >
          <span class="flex -space-x-2">
            <KhoNickAvatar
              v-for="key in [nick, ...extras].slice(0, 3)"
              :key="key"
              :nick="nickOf(key)"
            />
          </span>
          <span class="min-w-0 flex-1 truncate text-[13.5px] font-semibold">
            {{ nameOf(nick) }}{{ extras.length ? ` và ${extras.length} nick nữa` : '' }}
          </span>
          <ChevronDown class="h-4 w-4 shrink-0 transition" :class="picking && 'rotate-180'" />
        </button>
        <KhoNickPicker v-if="picking" :nick="nick" @done="picking = false" />
      </div>

      <label
        class="mt-2 flex h-10 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          :placeholder="extras.length ? 'Tìm trong các kho đang xem' : 'Tìm trong kho'"
          aria-label="Tìm trong kho"
          class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
        />
      </label>
    </div>

    <div class="space-y-2.5 px-2 pb-3">
      <section
        v-for="s in sections"
        :key="s.key"
        class="kho-section rounded-2xl p-2"
        :class="
          s.other
            ? 'bg-amber-300/10 [--row-hover:rgb(252_211_77/0.09)]'
            : s.key === SHARED
              ? '[--row-hover:rgb(255_255_255/0.05)]'
              : 'bg-[#0e1621] [--row-hover:rgb(255_255_255/0.05)]'
        "
      >
        <header class="flex min-h-7 items-center gap-2.5 px-1 pb-1">
          <KhoNickAvatar :nick="s.nick" />
          <h3 class="min-w-0 flex-1 truncate text-[13.5px] font-bold text-white">{{ s.title }}</h3>
          <template v-if="s.other">
            <span
              class="shrink-0 rounded-full bg-amber-400/15 px-2 py-0.5 text-[11.5px] font-semibold text-amber-300"
              >Nick khác</span
            >
            <button
              type="button"
              class="-mr-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#a5b3c2] hover:bg-white/8 hover:text-white"
              :aria-label="`Thôi xem kho ${s.title}`"
              title="Thôi xem kho này"
              @click="dropExtra(s.key)"
            >
              <X class="h-4 w-4" />
            </button>
          </template>
          <span v-else-if="s.count" class="shrink-0 text-xs text-[#93a3b4]">{{ s.count }} mục</span>
        </header>

        <div
          v-for="item in s.rows"
          :key="item.id"
          class="kho-row group/row relative rounded-xl hover:bg-(--row-hover)"
          :class="blocked(item) && 'opacity-45'"
        >
          <button
            type="button"
            class="flex w-full cursor-pointer items-center gap-3 py-1.5 pr-9 pl-1.5 text-left disabled:cursor-default"
            :disabled="blocked(item)"
            :title="
              blocked(item) ? `${composer.host.platform} không gửi được loại này` : khoText(item)
            "
            @click="pick(item)"
            @contextmenu.prevent="openMenu($event, item)"
          >
            <KhoThumb
              v-if="isPicture(item)"
              :file="item.attachments![0]"
              class="h-11 w-11 shrink-0 rounded-xl"
              :class="look(item).tint"
            />
            <span
              v-else
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white"
              :class="look(item).tint"
            >
              <component :is="look(item).icon" class="h-5 w-5" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-baseline gap-2">
                <span class="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-white">{{
                  item.title || item.shortcut
                }}</span>
                <span
                  v-if="item.shortcut"
                  class="max-w-[45%] shrink-0 truncate text-xs font-semibold text-(--chat-tick)"
                  >/{{ item.shortcut }}</span
                >
              </span>
              <span class="block truncate text-xs text-[#93a3b4]">{{ about(item) }}</span>
            </span>
          </button>
          <button
            type="button"
            class="absolute top-3.5 right-1 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[#a5b3c2] hover:bg-white/10 hover:text-white"
            :aria-label="`Thêm việc với ${item.title || item.shortcut}`"
            @click="openMenu($event, item)"
          >
            <MoreHorizontal class="h-4 w-4" />
          </button>
          <div
            v-if="listening === item.id"
            class="flex flex-wrap items-center gap-2 px-2 pt-1 pb-2"
          >
            <VoiceBubble
              :src="urlOf(item)"
              :duration="(item.attachments?.[0]?.voice?.ms || 0) / 1000"
              :wave="item.attachments?.[0]?.voice?.wave"
            />
            <button
              type="button"
              class="pbtn is-main ml-auto"
              :disabled="Boolean(composer.sending.value)"
              @click="sendRecording(item)"
            >
              <Loader2 v-if="composer.sending.value === item.id" class="h-4 w-4 animate-spin" />
              <Send v-else class="h-4 w-4" /> Gửi ghi âm
            </button>
          </div>
        </div>

        <div v-if="s.tiles.length" class="grid grid-cols-4 gap-1.5 p-1">
          <div v-for="item in s.tiles" :key="item.id" class="kho-tile group/tile relative">
            <button
              type="button"
              class="block aspect-square w-full cursor-pointer overflow-hidden rounded-xl bg-white/6 transition disabled:cursor-default disabled:opacity-45"
              :class="
                composer.order(item) ? 'ring-3 ring-(--chat-tick)' : 'enabled:hover:brightness-110'
              "
              :disabled="blocked(item)"
              :aria-pressed="Boolean(composer.order(item))"
              :aria-label="item.title || filesText(item.attachments)"
              :title="item.title"
              @click="composer.toggle(item)"
              @contextmenu.prevent="openMenu($event, item)"
            >
              <KhoThumb :file="item.attachments![0]" :alt="item.title" class="h-full w-full" />
              <Play
                v-if="item.attachments![0].kind === 'video'"
                class="absolute inset-0 m-auto h-5 w-5 fill-white text-white drop-shadow-lg"
              />
            </button>
            <span
              v-if="composer.order(item)"
              class="pointer-events-none absolute top-1 left-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-(--chat-main) px-1 text-xs font-bold text-white ring-2 ring-white"
              >{{ composer.order(item) }}</span
            >
            <button
              type="button"
              class="absolute right-0.5 bottom-0.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white transition focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/tile:opacity-100"
              :aria-label="`Thêm việc với ${item.title || 'ảnh này'}`"
              @click="openMenu($event, item)"
            >
              <MoreHorizontal class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <button
          v-if="s.cut"
          type="button"
          class="cursor-pointer rounded-lg px-1.5 py-1 font-semibold text-(--chat-tick) hover:underline"
          @click="openAll(s.key)"
        >
          Xem hết {{ s.count }} mục
        </button>
        <p v-if="!s.count" class="px-1.5 pb-1 leading-relaxed text-[#93a3b4]">
          <template v-if="s.other">Nick này chưa có mục nào.</template>
          <template v-else-if="s.key === SHARED">Chưa có mục nào dùng chung.</template>
          <template v-else>
            Chưa có mục nào. Bấm dấu cộng để thêm, hoặc mở menu của một tin nhắn rồi chọn Lưu vào
            kho.
          </template>
        </p>
      </section>
      <p v-if="!sections.length" class="px-3 py-8 text-center text-[#93a3b4]">
        Không có mục nào khớp.
      </p>
    </div>

    <div v-if="!layout.isDesktop && chosen" class="sticky bottom-0 bg-[#17212b] p-3">
      <button type="button" class="pbtn is-main w-full" @click="emit('close')">
        Xong, {{ chosen }} tệp chờ gửi
      </button>
    </div>

    <Teleport to="body">
      <div
        v-if="menu"
        class="fixed inset-0 z-50"
        @click.self="menu = null"
        @contextmenu.self.prevent="menu = null"
      >
        <div
          ref="menuPanel"
          role="menu"
          class="kho-menu fixed w-56 rounded-2xl bg-[#1f2c3a] p-1.5 text-[13.5px] shadow-2xl ring-1 ring-black/40"
          :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
          @keydown.esc.stop="menu = null"
        >
          <button
            v-for="a in actions"
            :key="a.label"
            type="button"
            role="menuitem"
            class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left font-medium hover:bg-white/7"
            :class="'bad' in a ? 'text-rose-300' : 'text-slate-100'"
            @click="act(a.run)"
          >
            <component :is="a.icon" class="h-4 w-4 shrink-0 opacity-85" /> {{ a.label }}
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>
