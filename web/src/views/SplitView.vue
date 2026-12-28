<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { List } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import SplitBar from '@/components/split/SplitBar.vue';
import SplitList from '@/components/split/SplitList.vue';
import SplitSlot from '@/components/split/SplitSlot.vue';
import { useInboxStore } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { paneKey, sizeFor, SPLIT_SIZES, useSplitStore } from '@/stores/split';
import { useTelegramPresenceStore } from '@/stores/telegramPresence';
import { provideSplitChats } from '@/utils/splitChats';

/**
 * Chat với nhiều khách cùng lúc: máy tính chia tới 16 ô, điện thoại có hàng ảnh tròn để nhảy qua lại.
 * Chỉ màn đang xem mới tải tin.
 */
const split = useSplitStore();
const layout = useLayoutStore();
const inbox = useInboxStore();
const presence = useTelegramPresenceStore();
const { byKey } = provideSplitChats();

const THIN_WIDTH = 68;
/** Hẹp hoặc thấp hơn mức này thì không đọc được, cho cuộn thay vì ép nhỏ thêm */
const MIN_COL = 250;
const MIN_ROW = 200;
const GAP = 3;
const MIN_SHARE = 0.4;
const SLIM_FROM = 6;
const STAGGER_MS = 80;

onMounted(() => {
  split.viewing = true;
  presence.setViewing(true);
});
onBeforeUnmount(() => {
  split.viewing = false;
  presence.setViewing(false);
});

const single = computed(() => !layout.isDesktop || split.zoomed || split.board.size === 1);
const grid = computed(() => (single.value ? { cols: 1, rows: 1 } : SPLIT_SIZES[split.board.size]));
/** Phóng to một ô thì các ô kia chỉ ẩn đi, trở lại là còn nguyên */
const slots = computed(() => (layout.isDesktop ? split.shown.map((_, i) => i) : [split.index]));
const shares = computed(() => (single.value ? [1] : split.widths));
const gridStyle = computed(() => ({
  gridTemplateColumns: shares.value
    .map((w) => `minmax(${layout.isDesktop ? MIN_COL : 0}px, ${w}fr)`)
    .join(' '),
  gridTemplateRows: `repeat(${grid.value.rows}, minmax(0, 1fr))`,
  minWidth: layout.isDesktop ? `${grid.value.cols * (MIN_COL + GAP) - GAP}px` : undefined,
  minHeight: layout.isDesktop ? `${grid.value.rows * (MIN_ROW + GAP) - GAP}px` : undefined,
}));

// ---- Vách chia giữa các cột ----

const gridEl = ref<HTMLElement | null>(null);
/** Mép phải của từng cột, tính theo điểm ảnh trong khung cuộn */
const edges = ref<number[]>([]);
const dragging = ref(-1);
function measure(): void {
  const el = gridEl.value;
  if (!el || single.value) return void (edges.value = []);
  const panes = [...el.querySelectorAll<HTMLElement>(':scope > .split-pane')];
  edges.value = panes.slice(0, grid.value.cols - 1).map((p) => p.offsetLeft + p.offsetWidth);
}
const observer = new ResizeObserver(measure);
watch(gridEl, (el, old) => {
  if (old) observer.unobserve(old);
  if (el) observer.observe(el);
});
watch([shares, () => split.board.id, single], measure, { flush: 'post' });
onBeforeUnmount(() => observer.disconnect());

let stopDrag = (): void => undefined;
function startDrag(e: PointerEvent, at: number): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const before = [...split.widths];
  const both = before[at] + before[at + 1];
  const left = edges.value[at - 1] || 0;
  const span = (edges.value[at + 1] ?? gridEl.value!.scrollWidth) - left;
  const from = e.clientX;
  const start = edges.value[at] - left;
  dragging.value = at;
  layout.isResizing = true;
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
  const move = (ev: PointerEvent): void => {
    const share = (both * (start + ev.clientX - from)) / span;
    const next = [...before];
    next[at] = Math.min(both - MIN_SHARE, Math.max(MIN_SHARE, share));
    next[at + 1] = both - next[at];
    split.setWidths(next);
  };
  stopDrag = () => {
    dragging.value = -1;
    layout.isResizing = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stopDrag);
    window.removeEventListener('pointercancel', stopDrag);
    stopDrag = () => undefined;
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stopDrag);
  window.addEventListener('pointercancel', stopDrag);
}
onBeforeUnmount(() => stopDrag());

// ---- Điện thoại ----

const open = computed(() =>
  split.board.panes.flatMap((p, i) => (p ? [{ p, i, row: byKey.value.get(paneKey(p)) }] : []))
);
/** Trên điện thoại mọi cuộc đang mở đều vào được, kể cả ô nằm ngoài số ô đang chọn ở máy tính */
function jump(i: number): void {
  if (i >= split.board.size) split.setSize(sizeFor(i));
  split.listOpen = false;
  split.pick(i);
}
const showList = computed(() => layout.isDesktop || split.listOpen || !split.shown[split.index]);
</script>

<template>
  <div class="flex h-full w-full overflow-hidden">
    <div
      v-if="showList"
      :style="
        layout.isDesktop
          ? { width: `${split.listThin ? THIN_WIDTH : split.listWidth}px` }
          : undefined
      "
      class="min-h-0 w-full shrink-0"
    >
      <SplitList />
    </div>
    <PaneResizer
      v-model="split.listWidth"
      :min="240"
      :max="480"
      :default-width="300"
      :collapsed="split.listThin"
      :collapsed-width="THIN_WIDTH"
      :collapse-threshold="150"
      :expand-threshold="170"
      tooltip="Kéo đổi rộng cột khách · Kéo sát trái để thu gọn · Nhấn đúp để mặc định"
      @collapse="split.listThin = true"
      @expand="split.listThin = false"
    />

    <div v-if="layout.isDesktop || !showList" class="flex min-h-0 min-w-0 flex-1 flex-col">
      <SplitBar v-if="layout.isDesktop" />
      <nav
        v-else
        aria-label="Các cuộc đang mở"
        class="flex shrink-0 items-center gap-1 bg-[#17212b] pl-2"
      >
        <button
          type="button"
          class="icon-btn"
          title="Danh sách khách"
          aria-label="Danh sách khách"
          @click="split.listOpen = true"
        >
          <List class="h-5 w-5" />
        </button>
        <div class="no-scrollbar flex gap-3 overflow-x-auto px-2 py-2.5" style="--av: 40px">
          <button
            v-for="{ p, i, row } in open"
            :key="paneKey(p)"
            type="button"
            :data-chat="p.platform"
            :aria-label="row?.name || p.name"
            :aria-pressed="split.index === i"
            class="relative shrink-0 rounded-full"
            :class="
              split.index === i
                ? 'ring-2 ring-(--chat-tick) ring-offset-2 ring-offset-[#17212b]'
                : 'opacity-75'
            "
            @click="jump(i)"
          >
            <TelegramAvatar
              v-if="p.platform === 'telegram'"
              :account-id="p.account"
              :entity-id="p.chat"
              :has-photo="row?.telegram?.hasPhoto !== false"
              :name="row?.name || p.name"
              :fallback-color="row?.telegram?.color"
              size="rail"
            />
            <FacebookAvatar v-else :src="row?.src" :faces="row?.faces" :name="row?.name || p.name" size="rail" />
            <PlatformIcon
              :name="p.platform === 'page' || p.platform === 'messenger' ? 'facebook' : p.platform"
              class="absolute -right-1 -bottom-0.5 h-[17px] w-[17px] rounded-md ring-2 ring-[#17212b]"
            />
            <span
              v-if="split.index !== i && row && (row.unread || row.someUnread)"
              class="count is-corner absolute -top-1.5 -right-2"
              >{{ row.unread > 99 ? '99+' : row.unread || '' }}</span
            >
          </button>
        </div>
      </nav>

      <div class="flex min-h-0 flex-1">
        <div class="min-h-0 min-w-0 flex-1 overflow-auto bg-[#05090e]">
          <div
            :key="split.board.id"
            ref="gridEl"
            class="relative grid h-full w-full gap-[3px]"
            :style="gridStyle"
          >
            <SplitSlot
              v-for="i in slots"
              v-show="!single || i === split.index"
              :key="i"
              :index="i"
              :slim="!single && split.board.size >= SLIM_FROM"
              :delay="i === split.index ? 0 : (i + 1) * STAGGER_MS"
              :class="single ? 'is-single' : ''"
            />
            <div
              v-for="(x, at) in edges"
              :key="`vach-${at}`"
              role="separator"
              aria-orientation="vertical"
              title="Kéo để đổi độ rộng, nhấn đúp để chia đều"
              class="group absolute inset-y-0 z-10 w-[13px] cursor-col-resize touch-none"
              :style="{ left: `${x - 5}px` }"
              @pointerdown="startDrag($event, at)"
              @dblclick="split.setWidths(null)"
            >
              <span
                class="absolute inset-y-0 left-[5px] w-[3px] transition-colors"
                :class="dragging === at ? 'bg-sky-400' : 'group-hover:bg-sky-400/75'"
              />
            </div>
          </div>
        </div>
        <!-- Hồ sơ của khách ở ô đang chọn -->
        <div id="split-side" class="flex h-full shrink-0" />
      </div>
    </div>
  </div>
</template>
