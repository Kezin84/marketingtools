<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  BarChart3,
  Copy,
  Download,
  MessageCircle,
  MessageSquareText,
  Pause,
  Play,
  Search,
  Send,
  Square,
  Trash2,
} from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import {
  doneOf,
  isLive,
  RUN_LOOK,
  RUN_TONE,
  runLine,
  type BulkPerson,
  type BulkRun,
  type BulkRunNick,
} from '@/utils/bulkView';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import { shortClock } from '@/utils/restTime';
import { formatRelativeTime } from '@/utils/time';

/** Một đợt đang gửi hoặc đã gửi: tiến độ, khách nào nhắn lại, mẫu nào hiệu quả. */
const props = defineProps<{
  run: BulkRun;
  /** Đang chờ gì, vì sao dừng */
  line: string;
  nicks: BulkRunNick[];
  people: BulkPerson[];
  /** Số mẫu của đợt này */
  variants: number;
  busy: boolean;
  /** Điện thoại có đếm khách trả lời không */
  replies: boolean;
  /** Còn đợt khác trong mục này để quay lại */
  back: boolean;
  /** Trang nhiều người trực: không biết ai trả lời */
  page?: boolean;
}>();
const emit = defineEmits<{
  back: [];
  act: [action: 'pause' | 'resume' | 'now' | 'stop' | 'delete'];
  chat: [person: BulkPerson];
  again: [person: BulkPerson];
  csv: [];
  copy: [];
}>();
defineSlots<{
  avatar(p: { person: BulkPerson }): unknown;
  nick(p: { id: string; label: string }): unknown;
  message(): unknown;
  retry?(): unknown;
}>();

type Filter = 'reply' | 'sent' | 'failed' | 'waiting' | 'skipped';
const PAGE = 100;
const search = ref('');
const limit = ref(PAGE);
const picked = ref<Filter | ''>('');
const panel = ref<'info' | 'text' | ''>('');
const tiles = computed(() => {
  const c = props.run.count;
  const list: Array<{ id: Filter; label: string; n: number; cls: string }> = [
    { id: 'reply', label: 'Khách trả lời', n: props.run.replied, cls: 'text-white' },
    { id: 'sent', label: 'Đã gửi', n: c.sent, cls: 'text-[#4dcd7e]' },
    { id: 'failed', label: 'Gửi lỗi', n: c.failed, cls: c.failed ? 'text-[#ff8a7a]' : '' },
    { id: 'waiting', label: 'Chưa gửi', n: c.waiting + c.sending, cls: '' },
    { id: 'skipped', label: 'Bỏ qua', n: c.skipped, cls: 'text-[#ffc857]' },
  ];
  return list.filter((t) => (t.id !== 'reply' || props.replies) && (t.id !== 'skipped' || t.n > 0));
});
/** Chưa bấm gì thì mở mục đáng xem nhất */
const filter = computed<Filter>(() => {
  if (picked.value) return picked.value;
  if (props.replies && props.run.replied) return 'reply';
  return props.run.count.sent ? 'sent' : 'waiting';
});
watch(
  () => props.run.id,
  () => {
    picked.value = '';
    search.value = '';
    panel.value = '';
  }
);
watch([filter, search], () => (limit.value = PAGE));
const matched = computed(() => {
  const q = foldText(search.value.trim());
  const list = props.people.filter(
    (p) =>
      (filter.value === 'reply'
        ? p.replyAt > 0
        : p.state === filter.value || (filter.value === 'waiting' && p.state === 'sending')) &&
      (!q || foldText(`${p.name} ${p.sub} ${p.note} ${p.reply}`).includes(q))
  );
  if (filter.value === 'waiting') return list;
  // Khách đang chờ mình trả lời đứng trước, rồi tới tin mới nhất
  return filter.value === 'reply'
    ? list.sort(
        (a, b) => Number(a.answered === 'me') - Number(b.answered === 'me') || b.replyAt - a.replyAt
      )
    : list.sort((a, b) => b.at - a.at);
});
const EMPTY: Record<Filter, string> = {
  reply: 'Chưa có khách nào nhắn lại.',
  sent: 'Chưa gửi được cho ai.',
  failed: 'Không có tin nào bị lỗi.',
  waiting: 'Không còn ai chờ gửi.',
  skipped: 'Không bỏ qua ai.',
};
const answerText = (p: BulkPerson): string =>
  p.answered === 'auto' ? 'Máy đã trả lời' : props.page ? 'Đã trả lời' : 'Bạn đã trả lời';
const timeOf = (p: BulkPerson): string =>
  filter.value === 'reply' ? formatRelativeTime(p.replyAt) : p.at ? shortClock(p.at) : '';

const variants = computed(() =>
  Array.from({ length: props.variants }, (_, i) => {
    const got = props.people.filter((p) => p.state === 'sent' && p.variant === i);
    return { sent: got.length, replied: got.filter((p) => p.replyAt).length };
  })
);
const best = computed(() =>
  Math.max(0.01, ...variants.value.map((v) => v.replied / Math.max(1, v.sent)))
);

const live = computed(() => isLive(props.run));
const done = computed(() => doneOf(props.run));
const pct = (n: number): string => `${(n / Math.max(1, props.run.total)) * 100}%`;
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
  { label: 'Tin đã soạn', icon: MessageSquareText, run: () => (panel.value = 'text') },
  ...(wide.value
    ? []
    : [{ label: 'Từng nick, từng mẫu', icon: BarChart3, run: () => (panel.value = 'info') }]),
  { label: 'Tải danh sách (CSV)', icon: Download, run: () => emit('csv') },
  ...(props.run.count.failed
    ? [{ label: 'Chép danh sách người lỗi', icon: Copy, run: () => emit('copy') }]
    : []),
  ...(live.value
    ? [
        {
          label: props.run.state === 'scheduled' ? 'Huỷ đợt này' : 'Dừng hẳn đợt này',
          icon: Square,
          run: () => emit('act', 'stop'),
        },
      ]
    : []),
  ...(props.run.state !== 'running'
    ? [{ label: 'Xoá đợt này', icon: Trash2, run: () => emit('act', 'delete') }]
    : []),
]);
</script>

<template>
  <div ref="root" class="relative flex min-h-0 flex-1">
    <div class="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto p-3 lg:p-4">
      <section :aria-label="run.name" class="rounded-2xl bg-[#17212b] px-4 py-3">
        <div class="flex items-center gap-3">
          <button
            v-if="back"
            type="button"
            class="icon-btn -ml-2"
            aria-label="Xem các đợt khác"
            title="Xem các đợt khác"
            @click="emit('back')"
          >
            <ArrowLeft class="h-5 w-5" />
          </button>
          <span
            v-if="wide || !back"
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white"
            :class="RUN_TONE[RUN_LOOK[run.state].tone]"
            ><component :is="RUN_LOOK[run.state].icon" class="h-5 w-5"
          /></span>
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-[15px] font-bold text-white">{{ run.name }}</h2>
            <p class="text-[13px] leading-snug text-[#93a3b4]" aria-live="polite">
              {{ runLine(run) }}
            </p>
          </div>
          <button
            v-if="run.state === 'running'"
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
            <Play class="h-4 w-4" /> Gửi tiếp
          </button>
          <button
            v-else-if="run.state === 'scheduled'"
            type="button"
            class="pbtn is-main"
            :disabled="busy"
            @click="emit('act', 'now')"
          >
            <Send class="h-4 w-4" /> Gửi luôn
          </button>
          <span class="-mr-2"><MoreMenu :items="menu" label="Tuỳ chọn đợt gửi" /></span>
        </div>
        <div
          class="mt-3 flex h-1.5 overflow-hidden rounded-full bg-white/12"
          role="progressbar"
          aria-label="Tiến độ gửi"
          :aria-valuenow="done"
          aria-valuemin="0"
          :aria-valuemax="run.total"
        >
          <span class="bg-[#4dcd7e] transition-[width]" :style="{ width: pct(run.count.sent) }" />
          <span class="bg-[#ff8a7a] transition-[width]" :style="{ width: pct(run.count.failed) }" />
          <span
            class="bg-[#ffc857] transition-[width]"
            :style="{ width: pct(run.count.skipped) }"
          />
        </div>
        <p v-if="line && live" class="mt-2 text-[13px] break-words text-[#93a3b4]">{{ line }}</p>
      </section>

      <div
        role="tablist"
        aria-label="Lọc người nhận"
        class="grid gap-2"
        :class="width >= 520 ? 'auto-cols-fr grid-flow-col' : 'grid-cols-2'"
      >
        <button
          v-for="t in tiles"
          :key="t.id"
          type="button"
          role="tab"
          :aria-selected="filter === t.id"
          class="min-w-0 cursor-pointer rounded-[14px] px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
          :class="[
            filter === t.id ? 'bg-(--chat-own)' : 'bg-[#17212b] hover:bg-[#1c2834]',
            tiles.length % 2 && t === tiles[tiles.length - 1] && width < 520 ? 'col-span-2' : '',
          ]"
          @click="picked = t.id"
        >
          <span
            class="block text-2xl leading-tight font-bold tabular-nums"
            :class="filter === t.id ? 'text-white' : t.cls || 'text-white'"
            >{{ t.n }}</span
          >
          <span
            class="block truncate text-[13px]"
            :class="filter === t.id ? 'text-[#dbe7f3]' : 'text-[#93a3b4]'"
            >{{ t.label }}</span
          >
        </button>
      </div>

      <div v-if="filter === 'failed' && run.count.failed && $slots.retry" class="flex">
        <slot name="retry" />
      </div>
      <label
        v-if="matched.length > 8 || search"
        class="flex h-[40px] items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm người nhận"
          aria-label="Tìm người nhận"
          class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
        />
      </label>
      <ul class="space-y-2" style="--av: 42px">
        <li
          v-for="p in matched.slice(0, limit)"
          :key="p.id"
          class="flex items-center gap-3 rounded-[14px] bg-[#17212b] px-3 py-2.5"
        >
          <slot name="avatar" :person="p" />
          <div class="min-w-0 flex-1">
            <p class="flex min-w-0 items-baseline gap-2">
              <b class="truncate text-[14.5px] text-white">{{ p.name }}</b>
              <span class="shrink-0 text-[12.5px] text-[#93a3b4]">{{ timeOf(p) }}</span>
            </p>
            <p
              v-if="filter === 'reply'"
              class="truncate text-sm"
              :class="p.answered === 'me' ? 'text-[#93a3b4]' : 'text-white'"
            >
              {{ p.reply || 'Khách gửi ảnh hoặc tệp' }}
            </p>
            <p
              v-if="filter === 'reply' && p.answered && width < 520"
              class="text-xs text-[#93a3b4]"
            >
              {{ answerText(p) }}
            </p>
            <template v-if="filter !== 'reply'">
              <p v-if="p.sub" class="truncate text-[13px] text-[#93a3b4]">{{ p.sub }}</p>
              <p
                v-if="p.note"
                class="text-[13px] break-words"
                :class="p.state === 'failed' ? 'text-[#ffb4a8]' : 'text-[#93a3b4]'"
              >
                {{ p.note }}
              </p>
            </template>
          </div>
          <template v-if="filter === 'reply'">
            <span v-if="p.answered && width >= 520" class="shrink-0 text-[13px] text-[#93a3b4]">{{
              answerText(p)
            }}</span>
            <button
              v-if="p.chat && p.answered !== 'me'"
              type="button"
              class="pbtn"
              :class="p.answered ? '' : 'is-main'"
              @click="emit('chat', p)"
            >
              Trả lời
            </button>
          </template>
          <button
            v-else-if="p.again && run.state !== 'running'"
            type="button"
            class="chip"
            :disabled="busy"
            @click="emit('again', p)"
          >
            Gửi lại
          </button>
          <button
            v-if="p.chat && (filter !== 'reply' || p.answered === 'me')"
            type="button"
            class="icon-btn -mx-1"
            title="Mở cuộc trò chuyện"
            :aria-label="`Mở cuộc trò chuyện với ${p.name}`"
            @click="emit('chat', p)"
          >
            <MessageCircle class="h-4.5 w-4.5" />
          </button>
        </li>
      </ul>
      <button
        v-if="matched.length > limit"
        type="button"
        class="pbtn w-full"
        @click="limit += PAGE * 2"
      >
        Xem thêm, còn {{ matched.length - limit }} người
      </button>
      <p v-if="!matched.length" class="py-12 text-center text-[#93a3b4]">
        {{ search ? 'Không tìm thấy ai.' : EMPTY[filter] }}
      </p>
    </div>

    <component
      :is="wide ? 'aside' : SidePanel"
      v-if="wide || panel === 'info'"
      :title="wide ? undefined : 'Từng nick, từng mẫu'"
      :aria-label="wide ? 'Từng mẫu và từng nick' : undefined"
      :class="
        wide
          ? 'w-[300px] shrink-0 overflow-y-auto border-l border-black/30 bg-[#17212b] p-4 xl:w-[320px]'
          : ''
      "
      @close="panel = ''"
    >
      <template v-if="replies && variants.length > 1">
        <h3 class="mb-2.5 font-bold text-white">Mẫu nào được trả lời nhiều</h3>
        <ul class="mb-6 space-y-3.5">
          <li v-for="(v, i) in variants" :key="i">
            <p class="mb-1.5 flex justify-between gap-2">
              <b class="text-white">Mẫu {{ i + 1 }}</b>
              <span class="text-[#93a3b4]">{{ v.replied }} trả lời trên {{ v.sent }} tin</span>
            </p>
            <span class="block h-1 overflow-hidden rounded-full bg-white/12">
              <span
                class="block h-full rounded-full bg-(--chat-tick)"
                :style="{ width: `${(v.replied / Math.max(1, v.sent) / best) * 100}%` }"
              />
            </span>
          </li>
        </ul>
      </template>
      <h3 class="mb-2 font-bold text-white">{{ page ? 'Trang gửi' : 'Từng nick' }}</h3>
      <ul class="space-y-3" style="--av: 38px">
        <li v-for="n in nicks" :key="n.id" class="flex items-center gap-3">
          <slot name="nick" :id="n.id" :label="n.name" />
          <div class="min-w-0 flex-1">
            <p class="truncate font-semibold text-white">{{ n.name }}</p>
            <p
              class="text-[13px] break-words"
              :class="n.warn ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
            >
              {{ n.text }}
            </p>
          </div>
        </li>
      </ul>
    </component>

    <SidePanel v-if="panel === 'text'" title="Tin đã soạn" :sub="run.name" @close="panel = ''">
      <div class="tg-chat-bg -m-4 flex min-h-[calc(100%+2rem)] flex-col gap-3 p-4">
        <slot name="message" />
      </div>
    </SidePanel>
  </div>
</template>
