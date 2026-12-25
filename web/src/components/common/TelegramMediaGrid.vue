<script setup lang="ts">
import { computed, ref } from 'vue';
import { EyeOff, FileText, Film, Play } from 'lucide-vue-next';
import { durationText } from '@/utils/chatLook';

export interface MediaGridItem {
  id: string;
  src: string;
  kind: 'photo' | 'video' | 'document';
  alt?: string;
  spoiler?: boolean;
  /** Ảnh bìa và độ dài của video */
  poster?: string;
  duration?: number;
  /** Tỉ lệ rộng chia cao của ảnh, biết trước thì khung không giật khi ảnh tải xong */
  ratio?: number;
}

const props = withDefaults(
  defineProps<{
    items: MediaGridItem[];
    /** Compact sizing for Quick Reply cards or narrow previews */
    compact?: boolean;
    /** Whether clicking a single video plays inline (<video controls>) vs emits select */
    inlineSingleVideo?: boolean;
  }>(),
  {
    compact: false,
    inlineSingleVideo: true,
  }
);

const emit = defineEmits<{
  (e: 'select', index: number, item: MediaGridItem, ev: MouseEvent): void;
}>();

const revealedIds = ref<Record<string, boolean>>({});

const visibleItems = computed(() => props.items.slice(0, 10));
const overflowCount = computed(() => Math.max(0, props.items.length - 10));
const count = computed(() => visibleItems.value.length);

interface GridRow {
  colsClass: string;
  heightClass: string;
  entries: Array<{ item: MediaGridItem; index: number }>;
}

/**
 * Multi-row Telegram Mosaic layouts for 5, 7, 8, 10 items.
 * (Counts 1, 2, 3, 4, 6, 9 use dedicated single-grid CSS rules below.)
 */
const multiRows = computed<GridRow[]>(() => {
  const list = visibleItems.value.map((item, index) => ({ item, index }));
  const n = list.length;
  const c = props.compact;

  if (n === 5) {
    return [
      { colsClass: 'grid-cols-2', heightClass: c ? 'h-[104px]' : 'h-[150px]', entries: list.slice(0, 2) },
      { colsClass: 'grid-cols-3', heightClass: c ? 'h-[76px]' : 'h-[106px]', entries: list.slice(2, 5) },
    ];
  }
  if (n === 7) {
    return [
      { colsClass: 'grid-cols-2', heightClass: c ? 'h-[90px]' : 'h-[126px]', entries: list.slice(0, 2) },
      { colsClass: 'grid-cols-2', heightClass: c ? 'h-[82px]' : 'h-[116px]', entries: list.slice(2, 4) },
      { colsClass: 'grid-cols-3', heightClass: c ? 'h-[68px]' : 'h-[96px]', entries: list.slice(4, 7) },
    ];
  }
  if (n === 8) {
    return [
      { colsClass: 'grid-cols-2', heightClass: c ? 'h-[90px]' : 'h-[128px]', entries: list.slice(0, 2) },
      { colsClass: 'grid-cols-3', heightClass: c ? 'h-[70px]' : 'h-[100px]', entries: list.slice(2, 5) },
      { colsClass: 'grid-cols-3', heightClass: c ? 'h-[70px]' : 'h-[100px]', entries: list.slice(5, 8) },
    ];
  }
  if (n === 10) {
    return [
      { colsClass: 'grid-cols-2', heightClass: c ? 'h-[88px]' : 'h-[128px]', entries: list.slice(0, 2) },
      { colsClass: 'grid-cols-4', heightClass: c ? 'h-[62px]' : 'h-[86px]', entries: list.slice(2, 6) },
      { colsClass: 'grid-cols-4', heightClass: c ? 'h-[62px]' : 'h-[86px]', entries: list.slice(6, 10) },
    ];
  }
  return [];
});

function isHiddenSpoiler(item: MediaGridItem): boolean {
  return Boolean(item.spoiler && !revealedIds.value[item.id]);
}

function handleTileClick(ev: MouseEvent, index: number, item: MediaGridItem) {
  if (isHiddenSpoiler(item)) {
    ev.stopPropagation();
    revealedIds.value = { ...revealedIds.value, [item.id]: true };
    return;
  }
  emit('select', index, item, ev);
}
</script>

<template>
  <div v-if="count > 0" class="relative w-full overflow-hidden bg-black/25 select-none">
    <!-- 1 Item: Natural Edge-to-Edge Aspect Frame -->
    <template v-if="count === 1">
      <template v-if="visibleItems[0].kind === 'video' && inlineSingleVideo">
        <video
          :src="visibleItems[0].src"
          controls
          preload="none"
          playsinline
          class="block w-full bg-black"
          :class="compact ? 'max-h-48' : 'max-h-[340px]'"
          @click.stop
        />
      </template>
      <button
        v-else-if="visibleItems[0].kind === 'photo' || visibleItems[0].kind === 'video'"
        type="button"
        class="group relative block w-full cursor-zoom-in overflow-hidden text-left focus:outline-none"
        @click="handleTileClick($event, 0, visibleItems[0])"
      >
        <img
          v-if="visibleItems[0].kind === 'photo'"
          :src="visibleItems[0].src"
          :style="
            visibleItems[0].ratio
              ? { aspectRatio: Math.min(2.4, Math.max(0.7, visibleItems[0].ratio)) }
              : undefined
          "
          :alt="visibleItems[0].alt || 'Ảnh Telegram'"
          loading="lazy"
          class="block w-full object-cover transition duration-300 group-hover:brightness-[1.03]"
          :class="[
            compact ? 'max-h-52' : 'max-h-[340px]',
            isHiddenSpoiler(visibleItems[0]) ? 'scale-110 blur-xl' : '',
          ]"
        />
        <div
          v-else
          class="flex w-full items-center justify-center bg-slate-950/80 text-sky-300"
          :class="compact ? 'h-36' : 'h-48'"
        >
          <div class="flex flex-col items-center gap-1.5">
            <span class="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/20 backdrop-blur">
              <Play class="h-5 w-5 translate-x-[1px] fill-current" />
            </span>
            <span class="max-w-48 truncate px-3 text-[11px] text-slate-300">
              {{ visibleItems[0].alt || 'Video' }}
            </span>
          </div>
        </div>
        <span
          v-if="isHiddenSpoiler(visibleItems[0])"
          class="absolute inset-0 flex items-center justify-center bg-black/25"
        >
          <span class="inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur">
            <EyeOff class="h-3.5 w-3.5" />
            Spoiler · bấm để xem
          </span>
        </span>
      </button>
      <div
        v-else
        class="flex items-center gap-2 bg-slate-950/60 px-3 py-2.5 text-xs text-slate-300"
      >
        <FileText class="h-4 w-4 shrink-0 text-sky-400" />
        <span class="truncate">{{ visibleItems[0].alt || 'Tệp đính kèm' }}</span>
      </div>
    </template>

    <!-- 2 Items: Classic Side-by-Side 2 Equal Columns -->
    <div
      v-else-if="count === 2"
      class="grid grid-cols-2 gap-[2px]"
      :class="compact ? 'h-[136px]' : 'h-[205px]'"
    >
      <button
        v-for="(item, idx) in visibleItems"
        :key="item.id"
        type="button"
        class="group relative h-full w-full cursor-zoom-in overflow-hidden bg-slate-950/70 focus:outline-none"
        @click="handleTileClick($event, idx, item)"
      >
        <img
          v-if="item.kind === 'photo'"
          :src="item.src"
          :alt="item.alt || `Ảnh ${idx + 1}`"
          loading="lazy"
          class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02] group-hover:brightness-[1.04]"
          :class="isHiddenSpoiler(item) ? 'scale-110 blur-xl' : ''"
        />
        <div
          v-else-if="item.kind === 'video'"
          class="relative flex h-full w-full items-center justify-center bg-slate-950/90"
        >
          <img
            v-if="item.poster"
            :src="item.poster"
            alt=""
            loading="lazy"
            class="h-full w-full object-cover"
          />
          <video
            v-else
            :src="item.src"
            preload="none"
            muted
            playsinline
            class="h-full w-full object-cover opacity-75"
          />
          <span
            v-if="item.duration"
            class="absolute top-1.5 left-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] text-white"
          >
            {{ durationText(item.duration) }}
          </span>
          <span class="absolute flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/25 backdrop-blur">
            <Play class="h-4.5 w-4.5 translate-x-[1px] fill-current" />
          </span>
        </div>
        <div v-else class="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-slate-300">
          <FileText class="h-5 w-5 text-sky-400" />
          <span class="max-w-full truncate text-[10px]">{{ item.alt || 'Tệp' }}</span>
        </div>
        <span
          v-if="isHiddenSpoiler(item)"
          class="absolute inset-0 flex items-center justify-center bg-black/25"
        >
          <span class="rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur">
            Spoiler
          </span>
        </span>
      </button>
    </div>

    <!-- 3 Items: Iconic Telegram 1 Big Left Hero + 2 Stacked Right -->
    <div
      v-else-if="count === 3"
      class="grid grid-cols-3 grid-rows-2 gap-[2px]"
      :class="compact ? 'h-[168px]' : 'h-[252px]'"
    >
      <button
        v-for="(item, idx) in visibleItems"
        :key="item.id"
        type="button"
        class="group relative h-full w-full cursor-zoom-in overflow-hidden bg-slate-950/70 focus:outline-none"
        :class="idx === 0 ? 'col-span-2 row-span-2' : 'col-span-1 row-span-1'"
        @click="handleTileClick($event, idx, item)"
      >
        <img
          v-if="item.kind === 'photo'"
          :src="item.src"
          :alt="item.alt || `Ảnh ${idx + 1}`"
          loading="lazy"
          class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02] group-hover:brightness-[1.04]"
          :class="isHiddenSpoiler(item) ? 'scale-110 blur-xl' : ''"
        />
        <div
          v-else-if="item.kind === 'video'"
          class="relative flex h-full w-full items-center justify-center bg-slate-950/90"
        >
          <img
            v-if="item.poster"
            :src="item.poster"
            alt=""
            loading="lazy"
            class="h-full w-full object-cover"
          />
          <video
            v-else
            :src="item.src"
            preload="none"
            muted
            playsinline
            class="h-full w-full object-cover opacity-75"
          />
          <span
            v-if="item.duration"
            class="absolute top-1.5 left-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] text-white"
          >
            {{ durationText(item.duration) }}
          </span>
          <span class="absolute flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/25 backdrop-blur">
            <Play class="h-4 w-4 translate-x-[1px] fill-current" />
          </span>
        </div>
        <div v-else class="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-slate-300">
          <FileText class="h-5 w-5 text-sky-400" />
          <span class="max-w-full truncate text-[10px]">{{ item.alt || 'Tệp' }}</span>
        </div>
        <span
          v-if="isHiddenSpoiler(item)"
          class="absolute inset-0 flex items-center justify-center bg-black/25"
        >
          <span class="rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur">
            Spoiler
          </span>
        </span>
      </button>
    </div>

    <!-- 4, 6, 9 Items: Balanced Square/Rectangular Telegram Grids -->
    <div
      v-else-if="count === 4 || count === 6 || count === 9"
      class="grid gap-[2px]"
      :class="[
        count === 4
          ? compact
            ? 'h-[180px] grid-cols-2 grid-rows-2'
            : 'h-[270px] grid-cols-2 grid-rows-2'
          : count === 6
            ? compact
              ? 'h-[164px] grid-cols-3 grid-rows-2'
              : 'h-[240px] grid-cols-3 grid-rows-2'
            : compact
              ? 'h-[210px] grid-cols-3 grid-rows-3'
              : 'h-[312px] grid-cols-3 grid-rows-3',
      ]"
    >
      <button
        v-for="(item, idx) in visibleItems"
        :key="item.id"
        type="button"
        class="group relative h-full w-full cursor-zoom-in overflow-hidden bg-slate-950/70 focus:outline-none"
        @click="handleTileClick($event, idx, item)"
      >
        <img
          v-if="item.kind === 'photo'"
          :src="item.src"
          :alt="item.alt || `Ảnh ${idx + 1}`"
          loading="lazy"
          class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02] group-hover:brightness-[1.04]"
          :class="isHiddenSpoiler(item) ? 'scale-110 blur-xl' : ''"
        />
        <div
          v-else-if="item.kind === 'video'"
          class="relative flex h-full w-full items-center justify-center bg-slate-950/90"
        >
          <img
            v-if="item.poster"
            :src="item.poster"
            alt=""
            loading="lazy"
            class="h-full w-full object-cover"
          />
          <video
            v-else
            :src="item.src"
            preload="none"
            muted
            playsinline
            class="h-full w-full object-cover opacity-75"
          />
          <span
            v-if="item.duration"
            class="absolute top-1.5 left-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] text-white"
          >
            {{ durationText(item.duration) }}
          </span>
          <span class="absolute flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/25 backdrop-blur">
            <Play class="h-3.5 w-3.5 translate-x-[1px] fill-current" />
          </span>
        </div>
        <div v-else class="flex h-full w-full flex-col items-center justify-center gap-1 p-1.5 text-slate-300">
          <Film v-if="item.kind === 'document'" class="h-4 w-4 text-sky-400" />
          <FileText v-else class="h-4 w-4 text-sky-400" />
          <span class="max-w-full truncate text-[9px]">{{ item.alt || 'Tệp' }}</span>
        </div>
        <span
          v-if="isHiddenSpoiler(item)"
          class="absolute inset-0 flex items-center justify-center bg-black/25"
        >
          <span class="rounded-full bg-black/70 px-1.5 py-0.5 text-[9.5px] font-medium text-white backdrop-blur">
            Spoiler
          </span>
        </span>
      </button>
    </div>

    <!-- 5, 7, 8, 10 Items: Authentic Multi-Row Telegram Collage (2+3, 2+2+3, 2+3+3, 2+4+4) -->
    <div v-else class="flex flex-col gap-[2px]">
      <div
        v-for="(row, rIdx) in multiRows"
        :key="rIdx"
        class="grid gap-[2px]"
        :class="[row.colsClass, row.heightClass]"
      >
        <button
          v-for="entry in row.entries"
          :key="entry.item.id"
          type="button"
          class="group relative h-full w-full cursor-zoom-in overflow-hidden bg-slate-950/70 focus:outline-none"
          @click="handleTileClick($event, entry.index, entry.item)"
        >
          <img
            v-if="entry.item.kind === 'photo'"
            :src="entry.item.src"
            :alt="entry.item.alt || `Ảnh ${entry.index + 1}`"
            loading="lazy"
            class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02] group-hover:brightness-[1.04]"
            :class="isHiddenSpoiler(entry.item) ? 'scale-110 blur-xl' : ''"
          />
          <div
            v-else-if="entry.item.kind === 'video'"
            class="relative flex h-full w-full items-center justify-center bg-slate-950/90"
          >
            <img
              v-if="entry.item.poster"
              :src="entry.item.poster"
              alt=""
              loading="lazy"
              class="h-full w-full object-cover"
            />
            <video
              v-else
              :src="entry.item.src"
              preload="none"
              muted
              playsinline
              class="h-full w-full object-cover opacity-75"
            />
            <span
              v-if="entry.item.duration"
              class="absolute top-1.5 left-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] text-white"
            >
              {{ durationText(entry.item.duration) }}
            </span>
            <span class="absolute flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/25 backdrop-blur">
              <Play class="h-3.5 w-3.5 translate-x-[1px] fill-current" />
            </span>
          </div>
          <div v-else class="flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-slate-300">
            <FileText class="h-4 w-4 text-sky-400" />
            <span class="max-w-full truncate text-[9px]">{{ entry.item.alt || 'Tệp' }}</span>
          </div>

          <span
            v-if="isHiddenSpoiler(entry.item)"
            class="absolute inset-0 flex items-center justify-center bg-black/25"
          >
            <span class="rounded-full bg-black/70 px-1.5 py-0.5 text-[9px] font-medium text-white backdrop-blur">
              Spoiler
            </span>
          </span>

          <!-- Extra count indicator if > 10 items -->
          <span
            v-if="overflowCount > 0 && entry.index === count - 1"
            class="absolute inset-0 flex items-center justify-center bg-black/55 text-base font-bold text-white backdrop-blur-[1px]"
          >
            +{{ overflowCount }}
          </span>
        </button>
      </div>
    </div>

    <!-- Optional Floating Overlay Slot (e.g. frosted timestamp pill on media-only bubbles) -->
    <slot name="overlay" />
  </div>
</template>
