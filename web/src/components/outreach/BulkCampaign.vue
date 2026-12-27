<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Copy,
  Download,
  MessageCircle,
  MessageSquareText,
  Pause,
  Play,
  Search,
  Square,
  Trash2,
  UsersRound,
} from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import PageHead from '@/components/page/PageHead.vue';
import { doneOf, RUN_LOOK, type BulkPerson, type BulkRun } from '@/utils/bulkView';
import type { MoreItem } from '@/utils/moreMenu';
import type { RecipientState } from '@/utils/outreachApi';
import { formatDateTimeVN } from '@/utils/time';

/** Một đợt đang gửi hoặc đã gửi: tiến độ, từng nick, từng người nhận. */
const props = defineProps<{
  run: BulkRun;
  /** Đang chờ gì, vì sao dừng */
  line: string;
  nicks: Array<{ id: string; name: string; text: string; warn: boolean }>;
  people: BulkPerson[];
  busy: boolean;
}>();
const emit = defineEmits<{
  back: [];
  act: [action: 'pause' | 'resume' | 'stop' | 'delete'];
  chat: [person: BulkPerson];
  again: [person: BulkPerson];
  csv: [];
  copy: [];
}>();
defineSlots<{
  avatar(p: { person: BulkPerson }): unknown;
  message(): unknown;
  retry?(): unknown;
}>();

const MAX_SHOWN = 200;
const PERSON: Record<RecipientState, { label: string; cls: string }> = {
  waiting: { label: 'Đang chờ', cls: 'bg-white/8 text-slate-300' },
  sending: { label: 'Đang gửi', cls: 'bg-(--chat-main) text-white' },
  sent: { label: 'Đã gửi', cls: 'bg-[#1f7a45]/45 text-[#a6f0c0]' },
  skipped: { label: 'Bỏ qua', cls: 'bg-[#8a5d10]/45 text-[#ffd98a]' },
  failed: { label: 'Lỗi', cls: 'bg-[#a03434]/45 text-[#ffc4ba]' },
};
type Filter = RecipientState | 'all';
const filter = ref<Filter>('all');
const search = ref('');
const showText = ref(false);
watch(
  () => props.run.id,
  () => {
    filter.value = 'all';
    search.value = '';
    showText.value = false;
  }
);
const chips = computed(() => {
  const c = props.run.count;
  return (
    [
      ['all', 'Tất cả', props.run.total],
      ['sent', 'Đã gửi', c.sent],
      ['waiting', 'Đang chờ', c.waiting + c.sending],
      ['failed', 'Lỗi', c.failed],
      ['skipped', 'Bỏ qua', c.skipped],
    ] as Array<[Filter, string, number]>
  ).filter(([id, , n]) => id === 'all' || n > 0);
});
const matched = computed(() => {
  const q = search.value.trim().toLowerCase();
  return props.people.filter(
    (p) =>
      (filter.value === 'all' ||
        p.state === filter.value ||
        (filter.value === 'waiting' && p.state === 'sending')) &&
      (!q || `${p.name} ${p.sub} ${p.note}`.toLowerCase().includes(q))
  );
});
const live = computed(() => props.run.state === 'running' || props.run.state === 'paused');
const done = computed(() => doneOf(props.run));
const pct = (n: number): string => `${(n / Math.max(1, props.run.total)) * 100}%`;
const menu = computed<MoreItem[]>(() => [
  { label: 'Tải danh sách (CSV)', icon: Download, run: () => emit('csv') },
  ...(props.run.count.failed
    ? [{ label: 'Chép danh sách người lỗi', icon: Copy, run: () => emit('copy') }]
    : []),
  ...(live.value
    ? [{ label: 'Dừng hẳn đợt này', icon: Square, run: () => emit('act', 'stop') }]
    : []),
  ...(props.run.state !== 'running'
    ? [{ label: 'Xoá đợt này', icon: Trash2, run: () => emit('act', 'delete') }]
    : []),
]);
const LEAD = { good: 'bg-[#1f7a45]', wait: 'bg-[#8a5d10]', mute: 'bg-[#42525f]' };
</script>

<template>
  <PageHead
    :title="run.name"
    :sub="`${RUN_LOOK[run.state].label} · tạo ${formatDateTimeVN(run.createdAt)}`"
    back
    @back="emit('back')"
  >
    <template #lead>
      <span
        class="flex h-10 w-10 items-center justify-center rounded-full text-white"
        :class="LEAD[RUN_LOOK[run.state].tone]"
        ><component :is="RUN_LOOK[run.state].icon" class="h-5 w-5"
      /></span>
    </template>
    <button
      v-if="run.state === 'running'"
      type="button"
      class="pbtn"
      :disabled="busy"
      @click="emit('act', 'pause')"
    >
      <Pause class="h-4 w-4" /> <span class="max-sm:hidden">Tạm dừng</span>
    </button>
    <button
      v-else-if="run.state === 'paused'"
      type="button"
      class="pbtn is-main"
      :disabled="busy"
      @click="emit('act', 'resume')"
    >
      <Play class="h-4 w-4" /> <span class="max-sm:hidden">Gửi tiếp</span>
    </button>
    <MoreMenu :items="menu" label="Tuỳ chọn đợt gửi" />
  </PageHead>

  <div class="shrink-0 space-y-2.5 border-b border-black/30 bg-[#17212b] px-4 py-3">
    <div class="flex items-baseline justify-between gap-3 text-[13px]">
      <span class="min-w-0 break-words text-slate-300" aria-live="polite">{{ line }}</span>
      <b class="shrink-0 text-white tabular-nums">{{ done }}/{{ run.total }} người</b>
    </div>
    <div
      class="flex h-1.5 overflow-hidden rounded-full bg-white/12"
      role="progressbar"
      aria-label="Tiến độ gửi"
      :aria-valuenow="done"
      aria-valuemin="0"
      :aria-valuemax="run.total"
    >
      <span class="h-full bg-[#4dcd7e] transition-[width]" :style="{ width: pct(run.count.sent) }" />
      <span class="h-full bg-[#ff8a7a] transition-[width]" :style="{ width: pct(run.count.failed) }" />
      <span class="h-full bg-[#ffc857] transition-[width]" :style="{ width: pct(run.count.skipped) }" />
    </div>
    <ul v-if="nicks.length" class="flex flex-wrap gap-x-5 gap-y-1 text-xs">
      <li v-for="n in nicks" :key="n.id" class="flex min-w-0 gap-1.5">
        <b class="max-w-36 shrink-0 truncate text-slate-200">{{ n.name }}</b>
        <span class="min-w-0 break-words" :class="n.warn ? 'text-[#ffc857]' : 'text-slate-400'">{{
          n.text
        }}</span>
      </li>
    </ul>
    <div class="flex flex-wrap items-center gap-1.5">
      <button
        v-for="[id, label, n] in chips"
        :key="id"
        type="button"
        class="chip"
        :class="!showText && filter === id ? 'is-on' : ''"
        :aria-pressed="!showText && filter === id"
        @click="
          filter = id;
          showText = false;
        "
      >
        {{ label }} <span class="tabular-nums opacity-85">{{ n }}</span>
      </button>
      <button
        type="button"
        class="chip"
        :class="showText ? 'is-on' : ''"
        :aria-pressed="showText"
        @click="showText = !showText"
      >
        <MessageSquareText class="h-3.5 w-3.5" /> Tin đã soạn
      </button>
      <slot name="retry" />
    </div>
  </div>

  <ChatStage v-if="showText" note="Nội dung của đợt này"><slot name="message" /></ChatStage>
  <div v-else class="min-h-0 flex-1 overflow-y-auto px-3 py-3 lg:px-4">
    <label
      v-if="run.total > 8"
      class="mb-2.5 flex h-[38px] items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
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
    <ul class="space-y-1.5">
      <li
        v-for="p in matched.slice(0, MAX_SHOWN)"
        :key="p.id"
        class="flex items-center gap-3 rounded-xl bg-[#17212b] px-3 py-2"
        style="--av: 38px"
      >
        <slot name="avatar" :person="p" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-semibold text-white">{{ p.name }}</p>
          <p v-if="p.sub" class="truncate text-xs text-slate-400">{{ p.sub }}</p>
          <p
            v-if="p.note"
            class="mt-0.5 text-xs break-words"
            :class="p.state === 'failed' ? 'text-[#ffb4a8]' : 'text-slate-400'"
          >
            {{ p.note }}
          </p>
        </div>
        <button
          v-if="p.again && run.state !== 'running'"
          type="button"
          class="chip"
          :disabled="busy"
          @click="emit('again', p)"
        >
          Gửi lại
        </button>
        <span class="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold" :class="PERSON[p.state].cls">{{
          PERSON[p.state].label
        }}</span>
        <button
          v-if="p.chat"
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
    <p v-if="!matched.length" class="py-12 text-center text-sm text-slate-400">
      <UsersRound class="mx-auto mb-2 h-7 w-7 text-slate-600" /> Không có ai trong mục này.
    </p>
    <p v-if="matched.length > MAX_SHOWN" class="py-3 text-center text-xs text-slate-400">
      Còn {{ matched.length - MAX_SHOWN }} người nữa, tải CSV để xem hết.
    </p>
  </div>
</template>
