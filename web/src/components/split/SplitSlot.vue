<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { UserRoundSearch } from 'lucide-vue-next';
import SplitPane from '@/components/split/SplitPane.vue';
import { paneKey, useSplitStore } from '@/stores/split';
import { useSplitChats } from '@/utils/splitChats';
import { NARROW_PANE, SHORT_PANE, TINY_PANE } from '@/utils/splitPane';

/** Một ô: chọn ô, thả khách vào, đo cỡ để biết nên cất nút nào. */
const props = defineProps<{
  index: number;
  /** Nhiều ô: ô không chọn chỉ còn tên, tin và ô gõ */
  slim: boolean;
  /** Mở lệch nhau một chút để điện thoại không phải trả lời cả chục ô cùng lúc */
  delay: number;
}>();

/** Bấm chọn ô và bấm nút là cùng một cú bấm */
const SAME_CLICK_MS = 400;

const split = useSplitStore();
const { queue, openNext } = useSplitChats();
const box = ref<HTMLElement | null>(null);
const size = ref({ w: 0, h: 0 });
const more = ref(false);
const over = ref(false);
const live = ref(props.delay === 0);
const timer = window.setTimeout(() => (live.value = true), props.delay);

const chat = computed(() => split.shown[props.index]);
const selected = computed(() => split.index === props.index);
const narrow = computed(() => size.value.w > 0 && size.value.w < NARROW_PANE);
const quiet = computed(() => props.slim && !selected.value);
const showAuto = computed(
  () => !quiet.value && (more.value || (!narrow.value && size.value.h >= SHORT_PANE))
);
watch([() => chat.value && paneKey(chat.value), quiet, narrow], () => (more.value = false));

let pickedAt = 0;
function pick(): void {
  place();
  if (selected.value) return;
  pickedAt = Date.now();
  split.pick(props.index);
}
const justPicked = (): boolean => Date.now() - pickedAt < SAME_CLICK_MS;

/** Bảng nhãn dán, bảng ba chấm to hơn ô nên phải nổi ra ngoài, vị trí tính theo ô */
function place(): void {
  const el = box.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  const vars = {
    top: r.top,
    right: innerWidth - r.right,
    bottom: innerHeight - r.bottom,
    h: r.height,
  };
  for (const [name, px] of Object.entries(vars)) el.style.setProperty(`--pane-${name}`, `${px}px`);
}
const observer = new ResizeObserver(([entry]) => {
  size.value = { w: entry.contentRect.width, h: entry.contentRect.height };
  place();
});
onMounted(() => observer.observe(box.value!));
onBeforeUnmount(() => {
  observer.disconnect();
  window.clearTimeout(timer);
});

function onDragOver(e: DragEvent): void {
  if (!split.dragged) return;
  e.preventDefault();
  e.stopPropagation();
  over.value = true;
}
function onDragLeave(e: DragEvent): void {
  if (!box.value?.contains(e.relatedTarget as Node | null)) over.value = false;
}
function onDrop(e: DragEvent): void {
  over.value = false;
  if (!split.dragged) return;
  e.preventDefault();
  e.stopPropagation();
  split.open(split.dragged, props.index);
  split.dragged = null;
}
</script>

<template>
  <section
    ref="box"
    :aria-label="chat ? `Ô ${index + 1}: ${chat.name}` : `Ô ${index + 1}, đang trống`"
    :data-chat="chat?.platform"
    class="split-pane relative flex min-h-0 min-w-0 overflow-hidden bg-[#0e1621]"
    :class="{
      'is-on': selected,
      'is-slim': slim,
      'is-narrow': narrow,
      'is-tiny': size.w < TINY_PANE,
      'is-more': more,
      'is-over': over,
    }"
    @pointerdown.capture="pick"
    @focusin="pick"
    @dragover.capture="onDragOver"
    @dragleave="onDragLeave"
    @drop.capture="onDrop"
  >
    <SplitPane
      v-if="chat && live"
      :key="paneKey(chat)"
      v-model:more="more"
      :chat="chat"
      :index="index"
      :selected="selected"
      :show-auto="showAuto"
      :just-picked="justPicked"
    />
    <div
      v-else-if="!chat"
      class="flex flex-1 flex-col items-center justify-center gap-1 p-4 text-center"
    >
      <p class="text-sm font-semibold text-slate-200">Ô {{ index + 1 }} đang trống</p>
      <p class="text-[13px] text-[#93a3b4]">Bấm chọn ô rồi bấm một khách, hoặc kéo khách vào đây</p>
      <button
        v-if="queue.length"
        type="button"
        class="mt-2 inline-flex h-9 cursor-pointer items-center gap-2 rounded-full bg-white/8 px-4 text-[13px] font-semibold text-slate-100 transition hover:bg-white/14"
        @click="openNext(index)"
      >
        <UserRoundSearch class="h-4 w-4 text-amber-300" /> Mở khách chờ lâu nhất
      </button>
    </div>
  </section>
</template>
