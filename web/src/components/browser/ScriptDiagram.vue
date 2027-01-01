<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { BellRing, Bookmark, Maximize, Minus, MonitorOff, Play, Plus } from 'lucide-vue-next';
import { layoutScript, type DiagramNode } from '@/utils/pcDiagram';
import { chanceText, kindOf, stepDetail, stepTitle } from '@/utils/pcSteps';
import type { PcRunRecord, PcWorkflowStep } from '@/utils/pcWorkflowApi';

/** Kịch bản dạng sơ đồ, bấm một ô để sửa bước đó. */
const props = defineProps<{
  steps: PcWorkflowStep[];
  vars: Record<string, string>;
  selected: string;
  running: Set<string>;
  /** Số hồ sơ sẽ chạy, ghi ở ô Bắt đầu */
  targets: number;
  /** Lượt chạy gần nhất, để ghi số bài đã xem, đã bắt */
  last: PcRunRecord | null;
}>();
const emit = defineEmits<{ select: [id: string]; add: [list: PcWorkflowStep[]] }>();
/** Ô trống trong khung: bấm vào là thêm bước vào đúng ngả đó */
function press(n: DiagramNode): void {
  const s = n.step;
  if (!s) return;
  if (n.kind !== 'empty') emit('select', s.id);
  else emit('add', n.id.endsWith(':no') ? (s.other ||= []) : (s.steps ||= []));
}

const box = ref<HTMLElement | null>(null);
const width = ref(0);
const zoom = ref(1);
const cols = computed(() => (width.value >= 860 ? 3 : width.value >= 600 ? 2 : 1));
const map = computed(() => layoutScript(props.steps, cols.value));

function fit(): void {
  const el = box.value;
  if (!el) return;
  zoom.value = Math.max(
    0.35,
    Math.min(1, el.clientWidth / map.value.width, el.clientHeight / map.value.height)
  );
}
/** Vừa bề ngang là đủ, dài thì cuộn xuống xem */
function fitWidth(): void {
  if (box.value) zoom.value = Math.max(0.35, Math.min(1, box.value.clientWidth / map.value.width));
}
const step = (by: number): void => {
  zoom.value = Math.max(0.35, Math.min(1.6, Math.round((zoom.value + by) * 100) / 100));
};
let seen: ResizeObserver | null = null;
onMounted(() => {
  seen = new ResizeObserver(([e]) => {
    const w = Math.round(e!.contentRect.width);
    if (w === width.value) return;
    width.value = w;
    void nextTick(fitWidth);
  });
  seen.observe(box.value!);
});
onBeforeUnmount(() => seen?.disconnect());
watch(() => map.value.width, fitWidth);

const countOf = (s?: PcWorkflowStep) => (s && props.last?.counts[s.id]) || null;
function info(n: DiagramNode): { icon: object; title: string; sub: string } {
  const s = n.step;
  if (n.kind === 'start') {
    return {
      icon: Play,
      title: 'Bắt đầu',
      sub: props.targets ? `${props.targets} hồ sơ` : 'Chưa chọn hồ sơ',
    };
  }
  if (n.kind === 'end') return { icon: MonitorOff, title: 'Đóng trình duyệt', sub: '' };
  if (n.kind === 'empty') return { icon: Plus, title: 'Chưa có bước nào', sub: 'Bấm để thêm' };
  if (n.kind === 'yes') {
    const told = s?.params.notifyTelegram !== false;
    const c = countOf(s);
    return {
      icon: told ? BellRing : Bookmark,
      title: told ? 'Lưu bài, báo Telegram' : 'Lưu bài lại',
      sub: c?.hits !== undefined ? `Lần trước ${c.hits} bài` : '',
    };
  }
  const c = countOf(s);
  return {
    icon: kindOf(s!.type).icon,
    title: stepTitle(s!, props.vars),
    sub:
      s!.type === 'scan_keywords' && c?.seen !== undefined
        ? [`Lần trước xem ${c.seen} bài`, chanceText(s!)].filter(Boolean).join(', ')
        : stepDetail(s!, props.vars),
  };
}
const cells = computed(() => map.value.nodes.map((n) => ({ ...n, ...info(n) })));
const TONE = { line: '#7f8fa0', yes: '#5fd98a', back: '#8fd0ff' };
</script>

<template>
  <div class="relative min-h-0 flex-1">
    <div
      ref="box"
      class="absolute inset-0 overflow-auto"
      style="
        background-image: radial-gradient(rgb(255 255 255 / 0.055) 1px, transparent 1px);
        background-size: 22px 22px;
      "
    >
      <div
        class="relative mx-auto"
        :style="{ width: `${map.width * zoom}px`, height: `${map.height * zoom + 60}px` }"
      >
        <div
          class="absolute top-0 left-0 origin-top-left"
          :style="{
            width: `${map.width}px`,
            height: `${map.height}px`,
            transform: `scale(${zoom})`,
          }"
        >
          <button
            v-for="l in map.loops"
            :key="l.id"
            type="button"
            class="absolute cursor-pointer rounded-[20px] border border-dashed text-left"
            :class="[
              l.fork ? 'bg-[#ffc857]/5' : 'bg-[#8fd0ff]/5',
              selected === l.id
                ? 'border-(--chat-tick)'
                : l.fork
                  ? 'border-[#8a6a22]'
                  : 'border-[#45607a]',
            ]"
            :style="{ left: `${l.x}px`, top: `${l.y}px`, width: `${l.w}px`, height: `${l.h}px` }"
            @click="emit('select', l.id)"
          >
            <span class="absolute top-3 right-4 truncate text-[13px] font-semibold"
              :class="l.fork ? 'left-9 text-[#ffc857]' : 'left-5 text-[#8fd0ff]'"
              >{{
              stepTitle(l.step, vars)
            }}</span>
          </button>

          <svg
            class="pointer-events-none absolute inset-0"
            :width="map.width"
            :height="map.height"
            aria-hidden="true"
          >
            <defs>
              <marker
                v-for="(color, tone) in TONE"
                :id="`pc-arrow-${tone}`"
                :key="tone"
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="7"
                markerHeight="7"
                orient="auto"
              >
                <path d="M0 0L8 4L0 8Z" :fill="color" />
              </marker>
            </defs>
            <path
              v-for="e in map.edges"
              :key="e.id"
              :d="e.d"
              fill="none"
              stroke-width="1.7"
              stroke-linejoin="round"
              :stroke="TONE[e.tone]"
              :marker-end="e.bare ? undefined : `url(#pc-arrow-${e.tone})`"
            />
            <text
              v-for="t in map.labels"
              :key="t.id"
              :x="t.x"
              :y="t.y"
              font-size="13"
              font-weight="600"
              :fill="t.tone === 'line' ? '#a9b8c7' : t.tone === 'no' ? '#ffc857' : TONE[t.tone]"
            >
              {{ t.text }}
            </text>
          </svg>

          <template v-for="n in cells" :key="n.id">
            <button
              v-if="n.kind === 'ask'"
              type="button"
              class="absolute cursor-pointer"
              :style="{ left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${n.h}px` }"
              @click="emit('select', n.step!.id)"
            >
              <svg
                class="absolute inset-0 h-full w-full"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <path d="M50 1L99 50L50 99L1 50Z" fill="#8a5d10" />
              </svg>
              <span class="relative text-[13.5px] font-semibold text-white">Có từ khóa không?</span>
            </button>
            <component
              :is="n.step ? 'button' : 'div'"
              v-else
              :type="n.step ? 'button' : undefined"
              class="absolute flex items-center gap-3 rounded-2xl px-3.5 text-left"
              :class="[
                n.step ? 'cursor-pointer' : '',
                n.kind === 'step' && selected === n.step?.id
                  ? 'bg-(--chat-own) ring-2 ring-[#8fd0ff]'
                  : 'bg-[#24384c]',
                n.step && n.kind !== 'empty' && !n.step.enabled ? 'opacity-50' : '',
                n.kind === 'step' && running.has(n.step!.id)
                  ? 'animate-pulse ring-2 ring-[#5fd98a]'
                  : '',
              ]"
              :style="{ left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${n.h}px` }"
              @click="press(n)"
            >
              <component
                :is="n.icon"
                class="h-5 w-5 shrink-0"
                :class="
                  n.kind === 'start' || n.kind === 'yes' ? 'text-[#5fd98a]' : 'text-[#8fd0ff]'
                "
              />
              <span class="min-w-0">
                <span class="block truncate text-sm font-semibold text-white" :title="n.title">{{
                  n.title
                }}</span>
                <span
                  v-if="n.sub"
                  class="block truncate text-[13px] text-[#b7c4d1]"
                  :title="n.sub"
                  >{{ n.sub }}</span
                >
              </span>
            </component>
          </template>
        </div>
      </div>
    </div>
    <div class="absolute right-4 bottom-4 flex rounded-2xl bg-[#17212b] p-1 shadow-xl">
      <button type="button" class="icon-btn" aria-label="Thu nhỏ" @click="step(-0.15)">
        <Minus class="h-4.5 w-4.5" />
      </button>
      <button type="button" class="icon-btn" aria-label="Phóng to" @click="step(0.15)">
        <Plus class="h-4.5 w-4.5" />
      </button>
      <button
        type="button"
        class="icon-btn"
        title="Xem trọn sơ đồ"
        aria-label="Xem trọn sơ đồ"
        @click="fit"
      >
        <Maximize class="h-4.5 w-4.5" />
      </button>
    </div>
  </div>
</template>
