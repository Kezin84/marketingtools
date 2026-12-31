<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { GripVertical, MonitorOff, Plus } from 'lucide-vue-next';
import {
  chanceText,
  fillVars,
  flatSteps,
  kindOf,
  loopHeight,
  MAX_LOOP_DEPTH,
  splitWords,
  stepDetail,
  stepGap,
  stepTitle,
  type StepSpot,
} from '@/utils/pcSteps';
import type { PcWorkflowStep } from '@/utils/pcWorkflowApi';

/** Kịch bản dạng danh sách từng bước, kéo tay nắm để đổi chỗ, bấm để sửa. */
const props = defineProps<{
  steps: PcWorkflowStep[];
  vars: Record<string, string>;
  selected: string;
  /** Các bước đang được làm ngay lúc này */
  running: Set<string>;
}>();
const emit = defineEmits<{ select: [id: string]; add: [list: PcWorkflowStep[]] }>();
const spots = computed(() => flatSteps(props.steps));

type Row =
  { kind: 'step'; spot: StepSpot } | { kind: 'add'; list: PcWorkflowStep[]; depth: number };
/** Cuối mỗi vòng lặp có thêm một nút để thêm bước vào vòng đó */
const rows = computed<Row[]>(() => {
  const walk = (list: PcWorkflowStep[], depth: number): Row[] =>
    list.flatMap((step, index): Row[] => [
      { kind: 'step', spot: { step, list, index, depth } },
      ...(step.steps
        ? [
            ...walk(step.steps, depth + 1),
            { kind: 'add' as const, list: step.steps, depth: depth + 1 },
          ]
        : []),
    ]);
  return walk(props.steps, 0);
});
const words = (s: PcWorkflowStep, key: string): string[] =>
  splitWords(fillVars(s.params[key], props.vars));

// ---- Kéo đổi chỗ ----
interface Drop {
  list: PcWorkflowStep[];
  index: number;
  lineId: string;
  after: boolean;
}
const root = ref<HTMLElement | null>(null);
const dragId = ref('');
const drop = ref<Drop | null>(null);

const spotOf = (id: string): StepSpot | undefined => spots.value.find((x) => x.step.id === id);
function fits(from: StepSpot, target: StepSpot, depth: number): boolean {
  const inside = flatSteps([from.step]).some((x) => x.step.id === target.step.id);
  return !inside && depth + loopHeight(from.step) <= MAX_LOOP_DEPTH;
}
function onMove(e: PointerEvent): void {
  const from = spotOf(dragId.value);
  if (!from || !root.value) return;
  let best: Drop | null = null;
  for (const el of root.value.querySelectorAll<HTMLElement>('[data-step]')) {
    const box = el.getBoundingClientRect();
    const target = spotOf(el.dataset.step!);
    if (!target) continue;
    const after = e.clientY > box.top + box.height / 2;
    if (!best || after) {
      // Thả ngay dưới một vòng lặp nghĩa là cho vào trong vòng đó
      const into = after && target.step.steps && target.step.id !== from.step.id;
      const depth = into ? target.depth + 1 : target.depth;
      if (fits(from, target, depth)) {
        best = {
          list: into ? target.step.steps! : target.list,
          index: into ? 0 : target.index + (after ? 1 : 0),
          lineId: target.step.id,
          after,
        };
      }
    }
  }
  drop.value = best;
  const scroller = root.value.parentElement!;
  const view = scroller.getBoundingClientRect();
  if (e.clientY < view.top + 50) scroller.scrollTop -= 12;
  else if (e.clientY > view.bottom - 50) scroller.scrollTop += 12;
}
function endDrag(): void {
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onDrop);
  window.removeEventListener('pointercancel', endDrag);
  dragId.value = '';
  drop.value = null;
}
function onDrop(): void {
  const from = spotOf(dragId.value);
  const to = drop.value;
  if (from && to) move(from, to.list, to.index);
  endDrag();
}
function move(from: StepSpot, list: PcWorkflowStep[], index: number): void {
  const [item] = from.list.splice(from.index, 1);
  list.splice(list === from.list && index > from.index ? index - 1 : index, 0, item!);
}
function startDrag(e: PointerEvent, id: string): void {
  if (e.button) return;
  e.preventDefault();
  dragId.value = id;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onDrop);
  window.addEventListener('pointercancel', endDrag);
}
/** Dùng phím mũi tên trên tay nắm cũng đổi chỗ được */
async function nudge(spot: StepSpot, by: -1 | 1): Promise<void> {
  const to = spot.index + by;
  if (to < 0 || to >= spot.list.length) return;
  move(spot, spot.list, by > 0 ? to + 1 : to);
  await nextTick();
  root.value?.querySelector<HTMLElement>(`[data-grip="${spot.step.id}"]`)?.focus();
}
onBeforeUnmount(endDrag);
</script>

<template>
  <div ref="root" class="space-y-2">
    <template
      v-for="r in rows"
      :key="r.kind === 'step' ? r.spot.step.id : `add${r.depth}${r.list.length}`"
    >
      <div
        v-if="r.kind === 'step'"
        :data-step="r.spot.step.id"
        class="relative flex items-start gap-3"
        :class="dragId === r.spot.step.id ? 'opacity-45' : ''"
        :style="{ paddingLeft: `calc(${r.spot.depth} * var(--indent))` }"
      >
        <span
          v-if="drop?.lineId === r.spot.step.id"
          class="absolute right-0 left-11 h-0.5 rounded-full bg-(--chat-tick)"
          :class="drop.after ? '-bottom-[5px]' : '-top-[5px]'"
        />
        <span
          class="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
          :class="
            running.has(r.spot.step.id)
              ? 'animate-pulse bg-[#1f7a45] text-white'
              : r.spot.depth
                ? 'bg-[#24384c] text-(--chat-tick)'
                : 'bg-(--chat-main) text-white'
          "
        >
          <component :is="kindOf(r.spot.step.type).icon" class="h-4 w-4" />
        </span>
        <div
          class="flex min-w-0 flex-1 items-center rounded-2xl transition-colors"
          :class="[
            selected === r.spot.step.id
              ? 'bg-(--chat-own) ring-1 ring-(--chat-tick)'
              : 'bg-[#17212b] hover:bg-[#1c2834]',
            r.spot.step.enabled ? '' : 'opacity-55',
          ]"
        >
          <button
            type="button"
            class="min-w-0 flex-1 cursor-pointer py-2.5 pl-3.5 text-left"
            @click="emit('select', r.spot.step.id)"
          >
            <span class="block font-semibold text-white">{{ stepTitle(r.spot.step, vars) }}</span>
            <template
              v-if="
                r.spot.step.type === 'scan_keywords' && words(r.spot.step, 'includeKeywords').length
              "
            >
              <span class="mt-1.5 flex flex-wrap gap-1.5">
                <span
                  v-for="w in words(r.spot.step, 'includeKeywords')"
                  :key="w"
                  class="rounded-full bg-[#1d4a35] px-2 py-0.5 text-[12.5px] font-semibold text-[#7ee0a0]"
                  >{{ w }}</span
                >
              </span>
              <span
                v-if="words(r.spot.step, 'excludeKeywords').length"
                class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-[#b7c4d1]"
              >
                Bỏ qua bài có
                <span
                  v-for="w in words(r.spot.step, 'excludeKeywords')"
                  :key="w"
                  class="rounded-full bg-[#4d2828] px-2 py-0.5 text-[12.5px] font-semibold text-[#ffb4a8]"
                  >{{ w }}</span
                >
              </span>
              <span class="mt-1.5 block text-[13px] text-[#93a3b4]">
                Có bài khớp thì lưu lại{{
                  r.spot.step.params.notifyTelegram === false ? '' : ' và báo qua Telegram'
                }}{{ chanceText(r.spot.step) ? `, ${chanceText(r.spot.step)}` : ''
                }}{{ r.spot.step.enabled ? '' : ', đang tắt' }}
              </span>
            </template>
            <span
              v-else
              class="block truncate text-[13px]"
              :class="stepGap(r.spot.step, vars) ? 'text-[#ffc857]' : 'text-[#a9b8c7]'"
              >{{ stepDetail(r.spot.step, vars) }}</span
            >
          </button>
          <button
            type="button"
            :data-grip="r.spot.step.id"
            class="flex h-10 w-10 shrink-0 cursor-grab touch-none items-center justify-center rounded-xl text-[#93a3b4] hover:text-white focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
            title="Kéo để đổi chỗ"
            :aria-label="`Đổi chỗ bước ${stepTitle(r.spot.step, vars)}, dùng phím mũi tên`"
            @pointerdown="startDrag($event, r.spot.step.id)"
            @keydown.up.prevent="nudge(r.spot, -1)"
            @keydown.down.prevent="nudge(r.spot, 1)"
          >
            <GripVertical class="h-4.5 w-4.5" />
          </button>
        </div>
      </div>
      <div v-else :style="{ paddingLeft: `calc(${r.depth} * var(--indent) + 44px)` }">
        <button type="button" class="chip" @click="emit('add', r.list)">
          <Plus class="h-3.5 w-3.5" />
          Thêm vào vòng lặp
        </button>
      </div>
    </template>

    <div class="flex items-center gap-3">
      <span
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#24384c] text-(--chat-tick)"
      >
        <MonitorOff class="h-4 w-4" />
      </span>
      <span class="flex-1 rounded-2xl bg-[#17212b] px-3.5 py-2.5 font-semibold text-white"
        >Đóng trình duyệt</span
      >
    </div>
    <button type="button" class="pbtn ml-11" @click="emit('add', steps)">
      <Plus class="h-4 w-4" />
      Thêm bước
    </button>
  </div>
</template>

<style scoped>
div {
  --indent: 40px;
}
@media (max-width: 1023px) {
  div {
    --indent: 22px;
  }
}
</style>
