<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { Check, GripVertical, MonitorOff, Plus, X } from 'lucide-vue-next';
import {
  chanceText,
  createStep,
  fillVars,
  flatSteps,
  isFork,
  kindOf,
  loopHeight,
  MAX_LOOP_DEPTH,
  splitWords,
  stepDetail,
  stepGap,
  stepTitle,
  type StepSpot,
} from '@/utils/pcSteps';
import type { PcWorkflowStep, PcWorkflowStepType } from '@/utils/pcWorkflowApi';

/** Kịch bản dạng danh sách từng bước, kéo tay nắm để đổi chỗ, bấm để sửa. */
const props = defineProps<{
  steps: PcWorkflowStep[];
  vars: Record<string, string>;
  selected: string;
  /** Các bước đang được làm ngay lúc này */
  running: Set<string>;
  /** Chạy từng bước: kết quả của các bước đã làm và bước sắp làm */
  trial?: {
    nextId: string;
    error: string;
    notes: Record<string, { ok: boolean; note: string }>;
  } | null;
  /** Chỗ bước mới sẽ được chèn vào */
  slot?: { list: PcWorkflowStep[]; index: number } | null;
}>();
const emit = defineEmits<{
  select: [id: string];
  add: [list: PcWorkflowStep[], index?: number];
  /** Vừa kéo một việc từ cột Thêm bước thả vào đây */
  dropped: [step: PcWorkflowStep];
}>();
const spots = computed(() => flatSteps(props.steps));

type Row =
  | { kind: 'step'; key: string; spot: StepSpot }
  | { kind: 'word'; key: string; text: string; tone: 'yes' | 'no'; depth: number }
  | { kind: 'add'; key: string; text: string; list: PcWorkflowStep[]; depth: number };
const ADD_TEXT: Partial<Record<PcWorkflowStepType, string>> = {
  loop: 'Thêm vào vòng lặp',
  each_row: 'Thêm việc cho mỗi dòng',
};
/** Cuối mỗi nhóm có thêm một nút để thêm bước vào nhóm đó, bước Nếu thì có hai nhóm */
const rows = computed<Row[]>(() => {
  const walk = (list: PcWorkflowStep[], depth: number): Row[] =>
    list.flatMap((step, index): Row[] => {
      const out: Row[] = [{ kind: 'step', key: step.id, spot: { step, list, index, depth } }];
      const group = (id: string, inner: PcWorkflowStep[], text: string): void => {
        out.push(...walk(inner, depth + 1));
        out.push({ kind: 'add', key: `${step.id}:${id}`, text, list: inner, depth: depth + 1 });
      };
      const word = (text: string, tone: 'yes' | 'no'): void =>
        void out.push({ kind: 'word', key: `${step.id}:${tone}`, text, tone, depth: depth + 1 });
      if (isFork(step.type)) {
        word('Đúng thì', 'yes');
        group('steps', step.steps || [], 'Thêm vào Đúng thì');
        word('Không thì', 'no');
        group('other', step.other || [], 'Thêm vào Không thì');
      } else if (step.steps) group('steps', step.steps, ADD_TEXT[step.type] || 'Thêm vào trong');
      return out;
    });
  return walk(props.steps, 0);
});
const noteOf = (id: string) => props.trial?.notes[id];
const slotAt = (spot: StepSpot, after: boolean): boolean =>
  props.slot?.list === spot.list && props.slot.index === spot.index + (after ? 1 : 0);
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
/** Bước mới đang kéo từ cột Thêm bước, chưa nằm trong kịch bản */
const fresh = ref<PcWorkflowStep | null>(null);
const ghost = ref({ x: 0, y: 0 });
const drop = ref<Drop | null>(null);

const spotOf = (id: string): StepSpot | undefined => spots.value.find((x) => x.step.id === id);
function fits(from: StepSpot, target: StepSpot, depth: number): boolean {
  const inside = flatSteps([from.step]).some((x) => x.step.id === target.step.id);
  return !inside && depth + loopHeight(from.step) <= MAX_LOOP_DEPTH;
}
function onMove(e: PointerEvent): void {
  const from =
    spotOf(dragId.value) || (fresh.value && { step: fresh.value, list: [], index: 0, depth: 0 });
  if (!from || !root.value) return;
  let best: Drop | null = null;
  if (fresh.value) {
    ghost.value = { x: e.clientX, y: e.clientY };
    const area = root.value.parentElement!.getBoundingClientRect();
    if (e.clientX > area.right || e.clientX < area.left || e.clientY < area.top) {
      drop.value = null;
      return;
    }
    if (!props.steps.length) best = { list: props.steps, index: 0, lineId: '', after: false };
  }
  for (const el of root.value.querySelectorAll<HTMLElement>('[data-step], [data-group]')) {
    const box = el.getBoundingClientRect();
    if (el.dataset.group) {
      // Nút thêm ở cuối nhóm: thả vào đó là nằm cuối nhóm
      const row = rows.value.find((r) => r.key === el.dataset.group);
      const owner = spotOf(el.dataset.group.split(':')[0]!);
      if (row?.kind !== 'add' || !owner || e.clientY < box.top || !fits(from, owner, row.depth))
        continue;
      best = { list: row.list, index: row.list.length, lineId: row.key, after: false };
      continue;
    }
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
  window.removeEventListener('keydown', onEsc, true);
  dragId.value = '';
  fresh.value = null;
  drop.value = null;
}
function onEsc(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  endDrag();
}
function onDrop(): void {
  const from = spotOf(dragId.value);
  const to = drop.value;
  const added = fresh.value;
  if (from && to) move(from, to.list, to.index);
  endDrag();
  if (added && to) {
    to.list.splice(to.index, 0, added);
    emit('dropped', added);
  }
}
/** Kéo một việc từ cột Thêm bước: nhích chuột đi một chút mới tính là kéo */
function startNew(type: PcWorkflowStepType, e: PointerEvent): void {
  if (e.button) return;
  const x = e.clientX;
  const y = e.clientY;
  const wake = (m: PointerEvent): void => {
    if (Math.hypot(m.clientX - x, m.clientY - y) < 6) return;
    off();
    // Thả chuột xong trình duyệt còn bắn thêm một cú bấm, bỏ nó đi
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.addEventListener(
      'pointerup',
      () => setTimeout(() => window.removeEventListener('click', swallow, true)),
      { once: true }
    );
    fresh.value = createStep(type);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onDrop);
    window.addEventListener('pointercancel', endDrag);
    window.addEventListener('keydown', onEsc, true);
    onMove(m);
  };
  const off = (): void => {
    window.removeEventListener('pointermove', wake);
    window.removeEventListener('pointerup', off);
  };
  window.addEventListener('pointermove', wake);
  window.addEventListener('pointerup', off);
}
const swallow = (e: Event): void => {
  e.stopPropagation();
  e.preventDefault();
};
defineExpose({ startNew });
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
    <template v-for="r in rows" :key="r.key">
      <div
        v-if="r.kind === 'step'"
        :data-step="r.spot.step.id"
        class="step-row relative flex items-start gap-3"
        :class="dragId === r.spot.step.id ? 'opacity-45' : ''"
        :style="{ paddingLeft: `calc(${r.spot.depth} * var(--indent))` }"
      >
        <span
          v-if="
            drop?.lineId === r.spot.step.id ||
            (!drop &&
              (slotAt(r.spot, false) ||
                (slotAt(r.spot, true) && r.spot.index === r.spot.list.length - 1)))
          "
          class="absolute right-0 left-11 h-0.5 rounded-full bg-(--chat-tick)"
          :class="(drop ? drop.after : slotAt(r.spot, true)) ? '-bottom-[5px]' : '-top-[5px]'"
        />
        <!-- Nút nhỏ giữa hai bước để chèn vào đó -->
        <button
          v-if="!trial && !fresh && !dragId"
          type="button"
          class="gap-add"
          :style="{ left: `calc(${r.spot.depth} * var(--indent) + 50%)` }"
          :aria-label="`Chèn bước vào trước ${stepTitle(r.spot.step, vars)}`"
          title="Chèn bước vào đây"
          @click="emit('add', r.spot.list, r.spot.index)"
        >
          <Plus class="h-3.5 w-3.5" />
        </button>
        <span
          class="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
          :class="
            noteOf(r.spot.step.id) && trial?.nextId !== r.spot.step.id
              ? noteOf(r.spot.step.id)!.ok
                ? 'bg-[#1f7a45] text-white'
                : 'bg-[#a3352a] text-white'
              : running.has(r.spot.step.id) && !trial
                ? 'animate-pulse bg-[#1f7a45] text-white'
                : r.spot.depth
                  ? 'bg-[#24384c] text-(--chat-tick)'
                  : 'bg-(--chat-main) text-white'
          "
        >
          <component
            :is="
              noteOf(r.spot.step.id) && trial?.nextId !== r.spot.step.id
                ? noteOf(r.spot.step.id)!.ok
                  ? Check
                  : X
                : kindOf(r.spot.step.type).icon
            "
            class="h-4 w-4"
          />
        </span>
        <div
          class="flex min-w-0 flex-1 items-center rounded-2xl transition-colors"
          :class="[
            (trial ? trial.nextId : selected) === r.spot.step.id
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
            <span
              v-if="trial && noteOf(r.spot.step.id)?.note"
              class="mt-0.5 block text-[13px] font-semibold break-words"
              :class="noteOf(r.spot.step.id)!.ok ? 'text-[#7ee0a0]' : 'text-[#ffb4a8]'"
              >{{ noteOf(r.spot.step.id)!.note }}</span
            >
          </button>
          <span
            v-if="trial?.nextId === r.spot.step.id"
            class="mr-3 shrink-0 rounded-full px-2.5 py-1 text-[12.5px] font-semibold text-white"
            :class="trial.error ? 'bg-[#a3352a]' : 'bg-white/15'"
            >{{ trial.error ? 'Bị hỏng' : 'Tiếp theo' }}</span
          >
          <button
            v-if="!trial"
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
      <p
        v-else-if="r.kind === 'word'"
        class="flex items-center gap-2 pt-1 text-[13px] font-semibold"
        :class="r.tone === 'yes' ? 'text-[#7ee0a0]' : 'text-[#ffc857]'"
        :style="{ paddingLeft: `calc(${r.depth} * var(--indent))` }"
      >
        {{ r.text }}
      </p>
      <div
        v-else-if="!trial"
        :data-group="r.key"
        :style="{ paddingLeft: `calc(${r.depth} * var(--indent) + 44px)` }"
      >
        <button
          type="button"
          class="chip"
          :class="
            drop?.lineId === r.key ||
            (!drop && slot?.list === r.list && slot.index === r.list.length)
              ? 'is-on'
              : ''
          "
          @click="emit('add', r.list)"
        >
          <Plus class="h-3.5 w-3.5" />
          {{ r.text }}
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
    <button v-if="!trial" type="button" class="pbtn ml-11" @click="emit('add', steps)">
      <Plus class="h-4 w-4" />
      Thêm bước
    </button>
    <Teleport to="body">
      <div
        v-if="fresh"
        class="pointer-events-none fixed z-[70] flex items-center gap-2.5 rounded-2xl border border-dashed border-(--chat-tick) bg-[#1c3247] px-3.5 py-2.5 text-sm font-semibold text-white shadow-2xl"
        :style="{ left: `${ghost.x + 12}px`, top: `${ghost.y + 10}px` }"
      >
        <component :is="kindOf(fresh.type).icon" class="h-4.5 w-4.5 text-(--chat-tick)" />
        {{ kindOf(fresh.type).name }}
      </div>
    </Teleport>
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
.gap-add {
  position: absolute;
  top: -15px;
  z-index: 2;
  display: flex;
  width: 22px;
  height: 22px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--chat-main);
  color: #fff;
  opacity: 0;
  cursor: pointer;
  transition: opacity 0.12s;
}
.step-row:hover > .gap-add,
.gap-add:focus-visible {
  opacity: 1;
}
@media (hover: none) {
  .gap-add {
    display: none;
  }
}
</style>
