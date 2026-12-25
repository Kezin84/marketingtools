<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ChevronDown,
  Copy,
  Forward,
  Paperclip,
  Pause,
  PenLine,
  Play,
  Repeat,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-vue-next';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import { expandSpin } from '@/utils/spintax';
import { extractPlainText } from '@/utils/telegramFormat';
import { formatDateTimeVN } from '@/utils/time';
import { zaloPostApi, type ZaloPost, type ZaloPostDetail, type ZaloPostTarget } from '@/utils/zaloApi';

/** Các bài đã hẹn, đang gửi và đã gửi xong. */
const emit = defineEmits<{
  /** copy = soạn bài mới giống vậy */
  edit: [post: ZaloPostDetail, copy: boolean];
}>();

const STATE: Record<ZaloPost['state'], { label: string; cls: string }> = {
  waiting: { label: 'Chờ tới giờ', cls: 'bg-sky-500/15 text-sky-300' },
  running: { label: 'Đang gửi', cls: 'bg-emerald-500/15 text-emerald-300' },
  paused: { label: 'Tạm dừng', cls: 'bg-amber-500/15 text-amber-200' },
  done: { label: 'Đã xong', cls: 'bg-slate-700/70 text-slate-200' },
};
const TARGET: Record<ZaloPostTarget['state'], { label: string; cls: string }> = {
  waiting: { label: 'Chờ gửi', cls: 'text-slate-400' },
  sending: { label: 'Đang gửi', cls: 'text-sky-300' },
  sent: { label: 'Đã gửi', cls: 'text-emerald-300' },
  failed: { label: 'Lỗi', cls: 'text-rose-300' },
};
const FILTERS = [
  { id: 'open', label: 'Đang chạy, đã hẹn' },
  { id: 'done', label: 'Đã xong' },
] as const;
const DAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

const store = useZaloPostsStore();
const chat = useZaloChatStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const filter = ref<(typeof FILTERS)[number]['id']>('open');
const isDone = (p: ZaloPost): boolean => p.state === 'done';
const shown = computed(() => store.posts.filter((p) => isDone(p) === (filter.value === 'done')));
const countOf = (id: string): number => store.posts.filter((p) => isDone(p) === (id === 'done')).length;

const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => window.clearInterval(clock));

const snippet = (p: ZaloPost): string =>
  extractPlainText(expandSpin(p.html, { html: true, pick: () => 0 })).trim() || `${p.files.length} ảnh, tệp`;
const where = (p: ZaloPost): string => {
  const more = p.count.total - p.names.length;
  return p.names.join(', ') + (more > 0 ? ` và ${more} nhóm khác` : '');
};
/** Bài lặp lại đang chờ thì số đã gửi là của lượt trước */
function countText(p: ZaloPost): string {
  const ratio = `${p.count.sent}/${p.count.total} nhóm`;
  if (p.inRound || p.state === 'done') return ratio;
  return p.rounds ? `Lượt trước ${ratio}` : `${p.count.total} nhóm`;
}
function repeatText(p: ZaloPost): string {
  const r = p.repeat;
  if (r.kind === 'none') return '';
  if (r.kind === 'hours') return `Mỗi ${r.hours} giờ`;
  // Thứ hai đứng đầu, Chủ nhật đứng cuối
  return r.days.length === 7
    ? 'Mỗi ngày'
    : [...r.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAYS[d]).join(', ');
}
function status(p: ZaloPost): string {
  if (p.state === 'waiting') return `Gửi lúc ${formatDateTimeVN(p.startAt)}`;
  if (p.state === 'done') return `Xong lúc ${formatDateTimeVN(p.finishedAt)}`;
  if (p.state === 'paused') return p.reason || (p.inRound ? 'Đang tạm dừng giữa chừng' : 'Tới giờ cũng không gửi');
  const offline = Object.entries(p.offline)[0];
  if (offline) return `${chat.nickName(offline[0])}: ${offline[1]}`;
  const left = Math.ceil((p.nextAt - now.value) / 1000);
  return left > 0 ? `Nhóm kế tiếp sau ${left < 90 ? `${left} giây` : `${Math.round(left / 60)} phút`}` : 'Đang gửi';
}
const alarming = (p: ZaloPost): boolean =>
  Boolean(p.reason) || (p.state === 'running' && Object.keys(p.offline).length > 0);

// ---- Xem từng nhóm ----
const openId = ref('');
const detail = ref<ZaloPostDetail | null>(null);
async function loadDetail(): Promise<void> {
  const id = openId.value;
  if (!id) return;
  try {
    const d = await zaloPostApi.one(id);
    if (openId.value === id) detail.value = d;
  } catch (err) {
    if (openId.value === id && !detail.value) toast.error((err as Error).message);
  }
}
function toggle(id: string): void {
  detail.value = null;
  openId.value = openId.value === id ? '' : id;
  void loadDetail();
}
watch(
  () => {
    const p = store.posts.find((x) => x.id === openId.value);
    return p && `${p.count.sent}|${p.count.failed}|${p.rounds}|${p.state}`;
  },
  () => void loadDetail()
);

const busy = ref('');
async function run(p: ZaloPost, action: Parameters<typeof store.control>[1]): Promise<void> {
  if (busy.value) return;
  if (action === 'delete') {
    const ok = await confirm.ask({
      title: p.state === 'done' ? 'Xóa bài này khỏi danh sách?' : 'Hủy bài này?',
      message:
        p.state === 'done'
          ? 'Tin đã gửi trong nhóm vẫn còn.'
          : 'Các nhóm chưa gửi sẽ không nhận được nữa. Tin đã gửi vẫn còn.',
      confirmText: p.state === 'done' ? 'Xóa' : 'Hủy bài',
      variant: 'danger',
    });
    if (!ok) return;
  }
  busy.value = p.id;
  try {
    await store.control(p.id, action);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}
async function edit(p: ZaloPost, copy: boolean): Promise<void> {
  if (busy.value) return;
  busy.value = p.id;
  try {
    emit('edit', await zaloPostApi.one(p.id), copy);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}

const btn =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-60';
</script>

<template>
  <section class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
    <div class="flex gap-1 text-xs font-semibold" role="group" aria-label="Lọc bài">
      <button
        v-for="f in FILTERS"
        :key="f.id"
        type="button"
        :aria-pressed="filter === f.id"
        class="cursor-pointer rounded-lg px-2.5 py-1.5"
        :class="filter === f.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
        @click="filter = f.id"
      >
        {{ f.label }} {{ countOf(f.id) }}
      </button>
    </div>
    <p v-if="!shown.length" class="py-10 text-center text-xs text-slate-400">
      {{ filter === 'open' ? 'Chưa có bài nào đang chờ gửi.' : 'Chưa có bài nào gửi xong.' }}
    </p>
    <ul class="mt-2 divide-y divide-slate-800">
      <li v-for="p in shown" :key="p.id" class="space-y-2 py-3.5">
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="rounded-full px-2 py-0.5 font-semibold" :class="STATE[p.state].cls">{{ STATE[p.state].label }}</span>
          <span v-if="p.kind === 'share'" class="inline-flex items-center gap-1 text-slate-400"
            ><Forward class="h-3.5 w-3.5" /> Chia sẻ</span
          >
          <span v-if="repeatText(p)" class="inline-flex items-center gap-1 text-slate-300"
            ><Repeat class="h-3.5 w-3.5" /> {{ repeatText(p) }}</span
          >
          <span v-if="p.files.length" class="inline-flex items-center gap-1 text-slate-400"
            ><Paperclip class="h-3.5 w-3.5" /> {{ p.files.length }}</span
          >
          <span class="ml-auto text-slate-400">{{ countText(p) }}</span>
        </div>
        <p class="line-clamp-2 text-sm break-words whitespace-pre-line text-slate-100">{{ snippet(p) }}</p>
        <p class="text-xs break-words text-slate-400">{{ where(p) }}</p>
        <div v-if="p.inRound" class="flex h-1.5 overflow-hidden rounded-full bg-slate-800">
          <div class="bg-emerald-500 transition-[width] duration-500" :style="{ width: `${(p.count.sent / p.count.total) * 100}%` }" />
          <div class="bg-rose-500 transition-[width] duration-500" :style="{ width: `${(p.count.failed / p.count.total) * 100}%` }" />
        </div>
        <p class="text-xs break-words" :class="alarming(p) ? 'text-amber-200' : 'text-slate-300'">{{ status(p) }}</p>
        <div class="flex flex-wrap gap-2">
          <button v-if="p.state === 'running' || p.state === 'waiting'" type="button" :disabled="busy === p.id" :class="btn" @click="run(p, 'pause')">
            <Pause class="h-3.5 w-3.5" /> Tạm dừng
          </button>
          <button v-if="p.state === 'paused'" type="button" :disabled="busy === p.id" :class="btn" @click="run(p, 'resume')">
            <Play class="h-3.5 w-3.5" /> Chạy tiếp
          </button>
          <button v-if="!p.inRound && p.state !== 'done'" type="button" :disabled="busy === p.id" :class="btn" @click="run(p, 'now')">
            <Send class="h-3.5 w-3.5" /> Gửi luôn
          </button>
          <button v-if="p.count.failed && p.state !== 'running'" type="button" :disabled="busy === p.id" :class="btn" @click="run(p, 'retry')">
            <RotateCcw class="h-3.5 w-3.5" /> Gửi lại {{ p.count.failed }} nhóm lỗi
          </button>
          <button v-if="!p.inRound && p.state !== 'done'" type="button" :disabled="busy === p.id" :class="btn" @click="edit(p, false)">
            <PenLine class="h-3.5 w-3.5" /> Sửa
          </button>
          <button v-if="p.state === 'done'" type="button" :disabled="busy === p.id" :class="btn" @click="edit(p, true)">
            <Copy class="h-3.5 w-3.5" /> Đăng lại
          </button>
          <button type="button" :disabled="busy === p.id" :class="btn" @click="run(p, 'delete')">
            <Trash2 class="h-3.5 w-3.5" /> {{ p.state === 'done' ? 'Xóa' : 'Hủy bài' }}
          </button>
          <button type="button" :aria-expanded="openId === p.id" :class="btn" @click="toggle(p.id)">
            Từng nhóm
            <ChevronDown class="h-3.5 w-3.5 transition-transform" :class="openId === p.id ? 'rotate-180' : ''" />
          </button>
        </div>
        <ul v-if="openId === p.id && detail" class="max-h-80 overflow-y-auto rounded-xl bg-slate-950/60 px-3 py-1 text-xs">
          <li v-for="t in detail.targets" :key="`${t.account}|${t.chat}`" class="py-1.5">
            <div class="flex items-center gap-2">
              <RouterLink
                :to="`/zalo/chat?acc=${encodeURIComponent(t.account)}&chat=${encodeURIComponent(t.chat)}`"
                class="min-w-0 flex-1 truncate text-slate-200 hover:text-sky-300"
                >{{ t.name }}</RouterLink
              >
              <span v-if="p.accounts.length > 1" class="max-w-24 truncate text-slate-400">{{ chat.nickName(t.account) }}</span>
              <span class="font-semibold" :class="TARGET[t.state].cls">{{ TARGET[t.state].label }}</span>
            </div>
            <p v-if="t.error" class="mt-0.5 break-words text-rose-200">{{ t.error }}</p>
          </li>
        </ul>
      </li>
    </ul>
  </section>
</template>
