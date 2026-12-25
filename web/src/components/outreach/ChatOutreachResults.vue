<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Download, ExternalLink, Pause, Play, RotateCcw, Square, Trash2 } from 'lucide-vue-next';
import { useConfirmStore } from '@/stores/confirm';
import { MANY, useOutreachStore } from '@/stores/outreach';
import { useToastStore } from '@/stores/toast';
import {
  formatDuration,
  outreachApi,
  type OutreachAction,
  type OutreachCampaign,
  type OutreachGroup,
  type OutreachPlatform,
  type OutreachRecipient,
  type RecipientState,
} from '@/utils/outreachApi';
import { downloadCsv } from '@/utils/csv';
import { formatDateTimeVN } from '@/utils/time';

/** Tiến độ các chiến dịch của nick đang xem. */
const props = defineProps<{ group: OutreachGroup; platform: OutreachPlatform; account: string }>();
const picked = defineModel<string>({ required: true });

const MAX_SHOWN = 200;
const STATE: Record<OutreachCampaign['state'], { label: string; cls: string }> = {
  running: { label: 'Đang chạy', cls: 'bg-emerald-500/15 text-emerald-300' },
  paused: { label: 'Tạm dừng', cls: 'bg-amber-500/15 text-amber-300' },
  completed: { label: 'Đã xong', cls: 'bg-sky-500/15 text-sky-300' },
  stopped: { label: 'Đã dừng', cls: 'bg-slate-700 text-slate-200' },
};
const PERSON: Record<RecipientState, { label: string; cls: string }> = {
  waiting: { label: 'Đang chờ', cls: 'bg-slate-800 text-slate-300' },
  sending: { label: 'Đang gửi', cls: 'bg-sky-500/15 text-sky-300' },
  sent: { label: 'Đã gửi', cls: 'bg-emerald-500/15 text-emerald-300' },
  skipped: { label: 'Bỏ qua', cls: 'bg-slate-800 text-slate-300' },
  failed: { label: 'Lỗi', cls: 'bg-rose-500/15 text-rose-300' },
};
const FILTERS: Array<{ id: RecipientState | 'all'; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'sent', label: 'Đã gửi' },
  { id: 'waiting', label: 'Chờ' },
  { id: 'failed', label: 'Lỗi' },
  { id: 'skipped', label: 'Bỏ qua' },
];

const store = useOutreachStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const busy = ref(false);
const filter = ref<RecipientState | 'all'>('all');
const recipients = ref<OutreachRecipient[]>([]);
const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => window.clearInterval(clock));

const campaigns = computed(() =>
  (store.states[props.platform]?.campaigns || []).filter(
    (c) => props.account === MANY || c.nicks.some((n) => n.id === props.account)
  )
);
const current = computed(
  () => campaigns.value.find((c) => c.id === picked.value) || campaigns.value[0]
);
const done = computed(() => {
  const c = current.value;
  return c ? c.count.sent + c.count.failed + c.count.skipped : 0;
});

// Có người đổi trạng thái thì mới tải lại danh sách
let version = 0;
watch(
  () => current.value && `${current.value.id}|${JSON.stringify(current.value.count)}`,
  async (_, before) => {
    const id = current.value?.id;
    const at = ++version;
    if (!id || !before?.startsWith(id)) recipients.value = [];
    if (!id) return;
    const list = await outreachApi.recipients(id).catch(() => null);
    if (list && at === version) recipients.value = list;
  },
  { immediate: true }
);
const matched = computed(() =>
  recipients.value.filter(
    (r) =>
      filter.value === 'all' ||
      r.state === filter.value ||
      (filter.value === 'waiting' && r.state === 'sending')
  )
);
const countOf = (id: RecipientState | 'all'): number => {
  const c = current.value;
  if (!c) return 0;
  if (id === 'all') return c.total;
  return id === 'waiting' ? c.count.waiting + c.count.sending : c.count[id];
};

function nickStatus(c: OutreachCampaign, n: OutreachCampaign['nicks'][number]): string {
  if (n.stopped) return n.stopped;
  if (c.state !== 'running') return `Đã gửi ${n.round} người trong lượt này`;
  if (n.offline) return `Chờ kết nối lại: ${n.offline}`;
  if (n.dayFull) return 'Đã đủ số người trong 24 giờ, sẽ tự gửi tiếp';
  if (n.round >= c.perNick) return `Đã đủ ${c.perNick} người trong lượt này`;
  if (c.count.waiting === 0) return `Đã gửi ${n.round} người`;
  const left = Math.ceil((n.nextAt - now.value) / 1000);
  if (left <= 0) return 'Đang gửi';
  return `Gửi tiếp sau ${left < 90 ? `${left} giây` : formatDuration(left)}`;
}
const shownTo = (r: OutreachRecipient): string => {
  if (props.platform === 'page' || /^u\d+$/.test(r.to)) return '';
  return props.platform === 'zalo' ? r.to.replace(/^84(?=\d{9,10}$)/, '0') : r.to;
};
const linkOf = (r: OutreachRecipient): string => {
  if (!r.chat || !r.account || props.platform === 'page') return '';
  const base = props.platform === 'messenger' ? '/facebook' : `/${props.platform}/chat`;
  return `${base}?acc=${encodeURIComponent(r.account)}&chat=${encodeURIComponent(r.chat)}`;
};

async function control(action: OutreachAction): Promise<void> {
  const c = current.value;
  if (!c || busy.value) return;
  if (action === 'stop' || action === 'delete') {
    const ok = await confirm.ask({
      title: action === 'stop' ? 'Dừng hẳn chiến dịch này?' : 'Xóa chiến dịch này?',
      message:
        action === 'stop'
          ? `${c.count.waiting} người chưa gửi sẽ bị bỏ qua.`
          : 'Chỉ xóa bảng theo dõi. Tin đã gửi và danh sách người đã chào vẫn giữ.',
      confirmText: action === 'stop' ? 'Dừng hẳn' : 'Xóa',
      variant: 'danger',
    });
    if (!ok) return;
  }
  busy.value = true;
  try {
    await store.control(props.group, c.id, action);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

function exportCsv(): void {
  downloadCsv(
    'chao-khach.csv',
    ['Tên', 'Người nhận', 'Trạng thái', 'Nick gửi', 'Ghi chú', 'Lúc'],
    recipients.value.map((r) => [
      r.name,
      shownTo(r) || r.to,
      PERSON[r.state].label,
      r.nick,
      r.note,
      r.at ? formatDateTimeVN(r.at) : '',
    ])
  );
}

const btn =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-60';
</script>

<template>
  <section class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
    <h2 class="text-sm font-bold text-white">Tiến độ</h2>
    <p v-if="!current" class="py-8 text-center text-xs text-slate-400">
      Chưa có chiến dịch nào của nick này.
    </p>
    <template v-else>
      <select
        v-if="campaigns.length > 1"
        :value="current.id"
        aria-label="Chọn chiến dịch"
        class="mt-3 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
        @change="picked = ($event.target as HTMLSelectElement).value"
      >
        <option v-for="c in campaigns" :key="c.id" :value="c.id">
          {{ c.name }} ({{ STATE[c.state].label.toLowerCase() }}, {{ c.count.sent }}/{{ c.total }})
        </option>
      </select>
      <p v-else class="mt-3 text-sm font-semibold break-words text-slate-100">{{ current.name }}</p>

      <div class="mt-3 flex items-center justify-between gap-2 text-xs">
        <span class="rounded-full px-2 py-0.5 font-semibold" :class="STATE[current.state].cls">{{
          STATE[current.state].label
        }}</span>
        <span class="text-slate-400">Đã xử lý {{ done }}/{{ current.total }}</span>
      </div>
      <div
        class="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800"
        role="progressbar"
        aria-label="Tiến độ"
        :aria-valuenow="done"
        aria-valuemin="0"
        :aria-valuemax="current.total"
      >
        <div
          class="h-full rounded-full bg-emerald-500 transition-[width] duration-500"
          :style="{ width: `${(done / current.total) * 100}%` }"
        />
      </div>
      <p v-if="current.reason" class="mt-2 text-xs break-words text-amber-200">{{ current.reason }}</p>

      <ul class="mt-3 space-y-1 text-xs">
        <li v-for="n in current.nicks" :key="n.id" class="flex gap-2">
          <b class="max-w-32 shrink-0 truncate text-slate-200">{{ n.name }}</b>
          <span
            class="min-w-0 break-words"
            :class="n.stopped || n.offline ? 'text-amber-200' : 'text-slate-400'"
            >{{ nickStatus(current, n) }}</span
          >
        </li>
      </ul>

      <div class="mt-3 flex flex-wrap gap-2">
        <button v-if="current.state === 'running'" type="button" :disabled="busy" :class="btn" @click="control('pause')">
          <Pause class="h-3.5 w-3.5" /> Tạm dừng
        </button>
        <button v-if="current.state === 'paused'" type="button" :disabled="busy" :class="btn" @click="control('resume')">
          <Play class="h-3.5 w-3.5" /> Chạy tiếp
        </button>
        <button v-if="current.retry" type="button" :disabled="busy" :class="btn" @click="control('retry')">
          <RotateCcw class="h-3.5 w-3.5" /> Gửi lại {{ current.retry }} người lỗi
        </button>
        <button
          v-if="current.state === 'running' || current.state === 'paused'"
          type="button"
          :disabled="busy"
          :class="btn"
          @click="control('stop')"
        >
          <Square class="h-3.5 w-3.5" /> Dừng hẳn
        </button>
        <button v-else type="button" :disabled="busy" :class="btn" @click="control('delete')">
          <Trash2 class="h-3.5 w-3.5" /> Xóa
        </button>
        <button type="button" :disabled="!recipients.length" :class="btn" @click="exportCsv">
          <Download class="h-3.5 w-3.5" /> Tải CSV
        </button>
      </div>

      <div class="mt-4 flex gap-1 overflow-x-auto text-xs font-semibold">
        <button
          v-for="f in FILTERS"
          :key="f.id"
          type="button"
          :aria-pressed="filter === f.id"
          class="shrink-0 cursor-pointer rounded-lg px-2.5 py-1.5"
          :class="filter === f.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
          @click="filter = f.id"
        >
          {{ f.label }} {{ countOf(f.id) }}
        </button>
      </div>
      <ul class="mt-1 divide-y divide-slate-800/80">
        <li v-for="r in matched.slice(0, MAX_SHOWN)" :key="r.id" class="py-2">
          <div class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm text-slate-100">{{ r.name || shownTo(r) || 'Khách' }}</p>
              <p class="truncate text-xs text-slate-400">
                {{
                  [
                    r.name && shownTo(r),
                    r.state !== 'waiting' && current.nicks.length > 1 && r.nick,
                    r.at && formatDateTimeVN(r.at),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                }}
              </p>
            </div>
            <span
              class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              :class="PERSON[r.state].cls"
              >{{ PERSON[r.state].label }}</span
            >
            <RouterLink
              v-if="linkOf(r)"
              :to="linkOf(r)"
              class="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Mở cuộc trò chuyện"
              :aria-label="`Mở cuộc trò chuyện với ${r.name || shownTo(r)}`"
              ><ExternalLink class="h-3.5 w-3.5"
            /></RouterLink>
          </div>
          <p
            v-if="r.note"
            class="mt-1 text-xs break-words"
            :class="r.state === 'failed' ? 'text-rose-200' : 'text-slate-400'"
          >
            {{ r.note }}
          </p>
        </li>
      </ul>
      <p v-if="matched.length > MAX_SHOWN" class="py-2 text-center text-xs text-slate-400">
        Còn {{ matched.length - MAX_SHOWN }} người nữa, tải CSV để xem hết.
      </p>
    </template>
  </section>
</template>
