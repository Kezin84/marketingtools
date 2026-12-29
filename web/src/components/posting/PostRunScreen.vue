<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  FileText,
  Pause,
  Play,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Users,
} from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import {
  lookOf,
  postLine,
  waitingName,
  type PostRow,
  type PostRunLabels,
  type PostView,
} from '@/utils/postView';
import { shortClock } from '@/utils/restTime';

/** Một đợt đăng: tới đâu rồi, nơi nào đã đăng, nơi nào lỗi vì sao. */
const props = defineProps<{
  run: PostView;
  rows: PostRow[];
  /** Đang tải danh sách từng nơi */
  loading: boolean;
  now: number;
  busy: boolean;
  nickName: (id: string) => string;
  labels?: PostRunLabels;
}>();
const emit = defineEmits<{
  back: [];
  act: [action: 'pause' | 'resume' | 'stop' | 'delete'];
  /** row rỗng = đăng lại mọi nơi lỗi */
  retry: [row?: PostRow];
  open: [row: PostRow];
  copy: [];
}>();
defineSlots<{
  /** Việc cần làm ngay, nằm trên danh sách */
  top?(): unknown;
  face(p: { row: PostRow }): unknown;
  nick(p: { id: string }): unknown;
  preview(): unknown;
}>();

type Filter = 'all' | 'sent' | 'failed' | 'waiting';
const PAGE = 100;
const filter = ref<Filter>('all');
const search = ref('');
const limit = ref(PAGE);
const panel = ref<'' | 'post' | 'nicks'>('');
watch(
  () => props.run.id,
  () => {
    filter.value = 'all';
    search.value = '';
    panel.value = '';
  }
);
watch([filter, search], () => (limit.value = PAGE));
const plan = computed(() => props.run.kind === 'plan');
const lb = computed(() => ({
  sent: props.labels?.sent ?? (plan.value ? 'Đã hẹn' : 'Đã đăng'),
  sending: props.labels?.sending ?? 'Đang đăng',
  resume: props.labels?.resume ?? 'Đăng tiếp',
  retry: props.labels?.retry ?? (plan.value ? 'Hẹn lại' : 'Đăng lại'),
  retryAll: props.labels?.retryAll ?? ((n: number) => `Đăng lại ${n} nơi lỗi`),
  stop: props.labels?.stop ?? 'Dừng hẳn, bỏ nơi chưa đăng',
  copy: props.labels?.copy ?? 'Soạn bài mới giống vậy',
  aside: props.labels?.aside ?? (plan.value ? 'Bài đã hẹn' : 'Bài đã đăng'),
  panelPost: props.labels?.panelPost ?? 'Bài đã soạn',
  viewPost: props.labels?.viewPost ?? 'Xem bài đã soạn',
  unit: props.labels?.unit ?? 'nơi',
  search: props.labels?.search ?? 'Tìm nhóm hoặc nick',
  empty: props.labels?.empty ?? 'Không có nơi nào.',
}));
const retryableCount = computed(() =>
  props.rows.length
    ? props.rows.filter((r) => r.state === 'failed' && !r.noRetry).length
    : props.run.count.failed
);
const tiles = computed(() => {
  const c = props.run.count;
  return [
    { id: 'sent', label: lb.value.sent, n: c.sent, cls: 'text-[#4dcd7e]' },
    { id: 'failed', label: 'Lỗi', n: c.failed, cls: c.failed ? 'text-[#ff8a7a]' : 'text-white' },
    { id: 'waiting', label: waitingName(props.run), n: c.waiting, cls: 'text-white' },
  ] as const;
});
/** Nơi lỗi đứng đầu để thấy ngay, rồi nơi đang đăng, đã đăng, chưa tới lượt */
const ORDER = { failed: 0, sending: 1, sent: 2, waiting: 3 };
/** Phải tự bấm đăng thì nơi còn chờ mình đứng đầu */
const HAND_ORDER = { waiting: 0, sending: 0, failed: 1, sent: 2 };
const matched = computed(() => {
  const order = props.run.kind === 'remind' ? HAND_ORDER : ORDER;
  const q = foldText(search.value.trim());
  return props.rows
    .filter(
      (r) =>
        (filter.value === 'all' ||
          r.state === filter.value ||
          (filter.value === 'waiting' && r.state === 'sending')) &&
        (!q || foldText(`${r.name} ${props.nickName(r.account)} ${r.error}`).includes(q))
    )
    .sort((a, b) => order[a.state] - order[b.state]);
});
function sayRow(r: PostRow): string {
  const nick = [r.note, props.nickName(r.account)].filter(Boolean).join(', ');
  if (r.state === 'failed') return `${r.error}, ${nick}`;
  if (r.state === 'sending') return `${lb.value.sending}, ${nick}`;
  if (r.state === 'waiting') return `${r.error || 'Chưa tới lượt'}, ${nick}`;
  return r.plan
    ? `Sẽ đăng lúc ${shortClock(r.plan)}, ${nick}`
    : `${lb.value.sent} ${shortClock(r.at)}, ${nick}`;
}
const nicks = computed(() =>
  props.run.accounts.map((id) => {
    const mine = props.rows.filter((r) => r.account === id);
    const n = (s: PostRow['state']): number => mine.filter((r) => r.state === s).length;
    const left = n('waiting') + n('sending');
    return {
      id,
      text: [
        `${lb.value.sent} ${n('sent')}`,
        n('failed') && `lỗi ${n('failed')}`,
        left && `còn ${left}`,
      ]
        .filter(Boolean)
        .join(', '),
    };
  })
);
const pct = (n: number): string => `${(n / Math.max(1, props.run.count.total)) * 100}%`;

const root = ref<HTMLElement | null>(null);
const width = ref(0);
let watcher: ResizeObserver | null = null;
onMounted(() => {
  if (!root.value) return;
  width.value = root.value.clientWidth;
  watcher = new ResizeObserver(([e]) => (width.value = e.contentRect.width));
  watcher.observe(root.value);
});
onBeforeUnmount(() => watcher?.disconnect());
const wide = computed(() => width.value >= 800);

const menu = computed<MoreItem[]>(() => [
  ...(wide.value
    ? []
    : [
        { label: lb.value.viewPost, icon: FileText, run: () => (panel.value = 'post') },
        ...(nicks.value.length
          ? [{ label: 'Từng nick', icon: Users, run: () => (panel.value = 'nicks') }]
          : []),
      ]),
  ...(retryableCount.value && props.run.state !== 'running'
    ? [
        {
          label: lb.value.retryAll(retryableCount.value),
          icon: RotateCcw,
          run: () => emit('retry'),
        },
      ]
    : []),
  { label: lb.value.copy, icon: Copy, run: () => emit('copy') },
  ...(props.run.state !== 'done' && !props.run.locked
    ? [{ label: lb.value.stop, icon: Square, run: () => emit('act', 'stop') }]
    : []),
  ...(props.run.state !== 'running'
    ? [{ label: 'Xoá khỏi danh sách', icon: Trash2, run: () => emit('act', 'delete') }]
    : []),
]);
</script>

<template>
  <div ref="root" class="relative flex min-h-0 flex-1">
    <div class="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto p-3 lg:p-4">
      <section :aria-label="run.name" class="rounded-2xl bg-[#17212b] px-4 py-3">
        <div class="flex items-center gap-3">
          <button
            type="button"
            class="icon-btn -ml-2"
            aria-label="Xem các bài khác"
            title="Xem các bài khác"
            @click="emit('back')"
          >
            <ArrowLeft class="h-5 w-5" />
          </button>
          <span
            v-if="width >= 520"
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white"
            :class="lookOf(run).tone"
            ><component :is="lookOf(run).icon" class="h-5 w-5"
          /></span>
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-[15px] font-bold text-white">{{ run.name }}</h2>
            <p class="text-[13px] leading-snug text-[#93a3b4]" aria-live="polite">
              {{ postLine(run, now) }}
            </p>
          </div>
          <button
            v-if="run.state === 'running' && !run.locked"
            type="button"
            class="pbtn"
            :disabled="busy"
            aria-label="Tạm dừng"
            @click="emit('act', 'pause')"
          >
            <Pause class="h-4 w-4" /> <template v-if="width >= 440">Tạm dừng</template>
          </button>
          <button
            v-else-if="run.state === 'paused'"
            type="button"
            class="pbtn is-main"
            :disabled="busy"
            @click="emit('act', 'resume')"
          >
            <Play class="h-4 w-4" /> {{ lb.resume }}
          </button>
          <button
            v-else-if="retryableCount && width >= 520"
            type="button"
            class="pbtn"
            :disabled="busy"
            @click="emit('retry')"
          >
            <RotateCcw class="h-4 w-4" /> {{ lb.retryAll(retryableCount) }}
          </button>
          <span class="-mr-2"><MoreMenu :items="menu" label="Tuỳ chọn" /></span>
        </div>
        <div
          class="mt-3 flex h-1.5 overflow-hidden rounded-full bg-white/12"
          role="progressbar"
          aria-label="Tiến độ đăng"
          :aria-valuenow="run.count.sent + run.count.failed"
          aria-valuemin="0"
          :aria-valuemax="run.count.total"
        >
          <span class="bg-[#4dcd7e] transition-[width]" :style="{ width: pct(run.count.sent) }" />
          <span class="bg-[#ff8a7a] transition-[width]" :style="{ width: pct(run.count.failed) }" />
        </div>
        <p v-if="run.warn" class="mt-2 text-[13px] break-words text-[#ffc857]">{{ run.warn }}</p>
      </section>

      <slot name="top" />

      <div role="group" aria-label="Lọc" class="grid grid-cols-3 gap-2 lg:gap-3">
        <button
          v-for="t in tiles"
          :key="t.id"
          type="button"
          :aria-pressed="filter === t.id"
          class="min-w-0 cursor-pointer rounded-[14px] px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
          :class="filter === t.id ? 'bg-(--chat-own)' : 'bg-[#17212b] hover:bg-[#1c2834]'"
          @click="filter = filter === t.id ? 'all' : t.id"
        >
          <span
            class="block text-2xl leading-tight font-bold tabular-nums"
            :class="filter === t.id ? 'text-white' : t.cls"
            >{{ t.n }}</span
          >
          <span
            class="block truncate text-[13px]"
            :class="filter === t.id ? 'text-[#dbe7f3]' : 'text-[#93a3b4]'"
            >{{ t.label }}</span
          >
        </button>
      </div>

      <label
        v-if="rows.length > 12"
        class="flex h-[40px] items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          :placeholder="lb.search"
          :aria-label="lb.search"
          class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
        />
      </label>
      <ul class="space-y-2" style="--av: 40px">
        <li
          v-for="r in matched.slice(0, limit)"
          :key="r.id"
          class="flex min-h-[60px] items-center gap-3 rounded-[14px] bg-[#17212b] px-3 py-2"
        >
          <slot name="face" :row="r" />
          <div class="min-w-0 flex-1">
            <b class="block truncate text-[14.5px] text-white">{{ r.name }}</b>
            <p
              class="text-[13px] leading-snug"
              :class="
                r.state === 'failed' ? 'break-words text-[#ffb4a8]' : 'truncate text-[#93a3b4]'
              "
            >
              {{ sayRow(r) }}
            </p>
          </div>
          <div
            v-if="r.state === 'failed' && (r.go || !r.noRetry)"
            class="flex shrink-0 gap-1.5"
            :class="width >= 520 ? '' : 'flex-col'"
          >
            <button v-if="r.go" type="button" class="pbtn" @click="emit('open', r)">
              {{ r.go }}
            </button>
            <button
              v-if="!r.noRetry"
              type="button"
              class="pbtn"
              :disabled="busy || run.locked"
              @click="emit('retry', r)"
            >
              {{ lb.retry }}
            </button>
          </div>
          <button
            v-else-if="r.state === 'failed' && r.open"
            type="button"
            class="pbtn"
            :aria-label="`Xem bài trong ${r.name}`"
            @click="emit('open', r)"
          >
            <ExternalLink class="h-4 w-4" /> <template v-if="width >= 440">Xem bài</template>
          </button>
          <button v-else-if="r.go" type="button" class="pbtn is-main" @click="emit('open', r)">
            {{ r.go }}
          </button>
          <button
            v-else-if="r.state === 'sent' && r.open"
            type="button"
            class="pbtn"
            :aria-label="`Xem bài trong ${r.name}`"
            @click="emit('open', r)"
          >
            <ExternalLink class="h-4 w-4" /> <template v-if="width >= 440">Xem bài</template>
          </button>
        </li>
      </ul>
      <button
        v-if="matched.length > limit"
        type="button"
        class="pbtn w-full"
        @click="limit += PAGE * 2"
      >
        Xem thêm, còn {{ matched.length - limit }} {{ lb.unit }}
      </button>
      <p v-if="!matched.length" class="py-12 text-center text-[#93a3b4]">
        {{ loading ? 'Đang tải danh sách' : lb.empty }}
      </p>
    </div>

    <aside
      v-if="wide"
      :aria-label="lb.aside"
      class="flex w-[290px] shrink-0 flex-col border-l border-black/30 bg-[#17212b] xl:w-[320px]"
    >
      <h3 class="flex h-[47px] shrink-0 items-center px-4 font-bold text-white">
        {{ lb.aside }}
      </h3>
      <slot name="preview" />
      <div v-if="nicks.length" class="max-h-[40%] shrink-0 overflow-y-auto p-4">
        <h3 class="mb-2.5 font-bold text-white">Từng nick</h3>
        <ul class="space-y-3" style="--av: 36px">
          <li v-for="n in nicks" :key="n.id" class="flex items-center gap-3">
            <slot name="nick" :id="n.id" />
            <div class="min-w-0 flex-1">
              <p class="truncate font-semibold text-white">{{ nickName(n.id) }}</p>
              <p class="text-[13px] text-[#93a3b4]">{{ n.text }}</p>
            </div>
          </li>
        </ul>
      </div>
    </aside>
    <SidePanel
      v-else-if="panel"
      :title="panel === 'post' ? lb.panelPost : 'Từng nick'"
      :sub="run.name"
      @close="panel = ''"
    >
      <div v-if="panel === 'post'" class="-m-4 flex h-[calc(100%+2rem)]">
        <slot name="preview" />
      </div>
      <ul v-else class="space-y-3" style="--av: 38px">
        <li v-for="n in nicks" :key="n.id" class="flex items-center gap-3">
          <slot name="nick" :id="n.id" />
          <div class="min-w-0 flex-1">
            <p class="truncate font-semibold text-white">{{ nickName(n.id) }}</p>
            <p class="text-[13px] text-[#93a3b4]">{{ n.text }}</p>
          </div>
        </li>
      </ul>
    </SidePanel>
  </div>
</template>
