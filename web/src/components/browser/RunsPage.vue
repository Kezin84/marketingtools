<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  ArrowLeft,
  Camera,
  Check,
  Hand,
  ListChecks,
  Loader2,
  PencilLine,
  Play,
  ScrollText,
  Search,
  Square,
  X,
} from 'lucide-vue-next';
import FlowImage from '@/components/browser/flow/FlowImage.vue';
import LogTab from '@/components/browser/LogTab.vue';
import ListRow from '@/components/page/ListRow.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useLayoutStore } from '@/stores/layout';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import { foldText } from '@/utils/listChips';
import { pcFlowApi } from '@/utils/pcFlowApi';
import { findStep } from '@/utils/pcSteps';
import type { PcRunRecord, PcTraceEntry, PcWorkflowRun } from '@/utils/pcWorkflowApi';
import { formatShortTime } from '@/utils/time';

/** Mục Nhật ký: xem lại từng lượt chạy, hỏng ở đâu thì có ảnh chụp đúng lúc đó. */
const logOf = defineModel<string>('logOf', { required: true });
const view = defineModel<string>('view', { required: true });
const emit = defineEmits<{ edit: [workflowId: string, stepId: string] }>();
const scripts = usePcScriptsStore();
const browser = usePcBrowserStore();
const layout = useLayoutStore();
const toast = useToastStore();

const views = [
  { id: 'runs', label: 'Lượt chạy', icon: ListChecks },
  { id: 'log', label: 'Việc máy đã làm', icon: ScrollText },
];

type Item = { id: string; live?: PcWorkflowRun; done?: PcRunRecord };
const search = ref('');
const filter = ref('all');
const bad = (r: PcRunRecord): boolean => !['ok', 'stopped'].includes(r.result);
const filters = computed(() => [
  { id: 'all', label: 'Tất cả' },
  { id: 'bad', label: `Bị hỏng ${scripts.history.filter(bad).length || ''}`.trim() },
  { id: 'live', label: `Đang chạy ${scripts.activeRuns.length || ''}`.trim() },
]);
const items = computed<Item[]>(() => {
  const q = foldText(search.value.trim());
  const fits = (r: { workflowName: string; who: string }): boolean =>
    !q || foldText(`${r.workflowName} ${r.who}`).includes(q);
  const live: Item[] =
    filter.value === 'bad'
      ? []
      : scripts.activeRuns
          .filter((r) => fits({ workflowName: r.workflowName, who: r.targetName }))
          .map((r) => ({ id: r.runId, live: r }));
  const done: Item[] =
    filter.value === 'live'
      ? []
      : scripts.history
          .filter(
            (r) =>
              (filter.value !== 'bad' || bad(r)) &&
              fits({ workflowName: r.workflowName, who: r.profileName })
          )
          .map((r) => ({ id: r.runId, done: r }));
  return [...live, ...done];
});
const RESULT: Record<PcRunRecord['result'], string> = {
  ok: 'Chạy xong',
  stopped: 'Dừng giữa chừng',
  login: 'Nick cần đăng nhập lại',
  checkpoint: 'Nick bị xác minh',
  verify: 'Trang hỏi mã xác minh',
  error: 'Gặp lỗi',
};
const look = (r: PcRunRecord) =>
  r.result === 'ok'
    ? { icon: Check, tone: 'good' as const }
    : r.result === 'error'
      ? { icon: X, tone: 'bad' as const }
      : r.result === 'stopped'
        ? { icon: Square, tone: 'mute' as const }
        : { icon: Hand, tone: 'wait' as const };
const noteOf = (r: PcRunRecord): string =>
  r.error || `${RESULT[r.result]}${r.hitsFound ? `, khớp ${r.hitsFound} bài` : ''}`;
const took = (ms: number): string => {
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1).replace('.', ',')} giây`;
  if (s < 60) return `${Math.round(s)} giây`;
  const m = Math.floor(s / 60);
  return `${m} phút${Math.round(s % 60) ? ` ${Math.round(s % 60)} giây` : ''}`;
};

// ---- Lượt đang xem ----
const openId = ref('');
const open = computed(() => items.value.find((x) => x.id === openId.value) || null);
watch(
  () => [layout.isDesktop, view.value, items.value[0]?.id] as const,
  () => {
    if (layout.isDesktop && !open.value) openId.value = items.value[0]?.id || '';
  },
  { immediate: true }
);
watch(
  () => Boolean(open.value) && view.value === 'runs',
  (on) => (layout.paneOpen = on),
  { immediate: true }
);
const trace = ref<PcTraceEntry[]>([]);
const loading = ref(false);
async function load(quiet = false): Promise<void> {
  const id = openId.value;
  if (!quiet) {
    trace.value = [];
    loading.value = Boolean(id);
  }
  if (!id) return;
  const got = await pcFlowApi.trace(browser.conn, id).then(
    (r) => r.trace,
    () => null
  );
  if (id !== openId.value) return;
  if (got) trace.value = got;
  loading.value = false;
}
watch(openId, () => void load(), { immediate: true });
watch(
  () => [open.value?.live?.stepsDone, Boolean(open.value?.done)],
  () => void load(true)
);
onBeforeUnmount(() => (layout.paneOpen = false));

/** Các dòng đã xong gộp lại một dòng, dòng hỏng và dòng cuối thì để nguyên từng bước */
type Block =
  | { kind: 'one'; key: string; e: PcTraceEntry }
  | { kind: 'rows'; key: string; from: string; to: string; list: PcTraceEntry[]; ms: number };
const opened = ref(new Set<string>());
watch(openId, () => (opened.value = new Set()));
const blocks = computed<Block[]>(() => {
  const groups: Array<{ row: string; list: PcTraceEntry[] }> = [];
  // Bước bên trong hỏng thì cái khung bao ngoài cũng hỏng theo, chỉ kể một lần
  const list = trace.value.filter(
    (e, i) => e.ok || !trace.value.slice(i + 1).some((x) => !x.ok && x.note === e.note)
  );
  for (const e of list) {
    const last = groups[groups.length - 1];
    if (last && last.row === e.row) last.list.push(e);
    else groups.push({ row: e.row, list: [e] });
  }
  const out: Block[] = [];
  groups.forEach((g, i) => {
    const key = `g${i}`;
    const fold = g.row && i < groups.length - 1 && g.list.every((e) => e.ok) && groups.length > 3;
    if (!fold)
      return void out.push(
        ...g.list.map((e, n) => ({ kind: 'one' as const, key: `${key}${n}`, e }))
      );
    const prev = out[out.length - 1];
    const ms = g.list.reduce((a, e) => a + e.ms, 0);
    if (prev?.kind === 'rows') {
      prev.to = g.row;
      prev.list.push(...g.list);
      prev.ms += ms;
    } else out.push({ kind: 'rows', key, from: g.row, to: g.row, list: [...g.list], ms });
  });
  return out;
});
const titleOf = (e: PcTraceEntry, row = true): string => {
  if (!row || !e.row) return e.title;
  return `${e.row}, ${e.title.charAt(0).toLowerCase()}${e.title.slice(1)}`;
};
const broken = computed(() => [...trace.value].reverse().find((e) => !e.ok) || null);
const canEdit = computed(() => {
  const w = scripts.byId(open.value?.done?.workflowId || '');
  return Boolean(w && broken.value && findStep(w.steps, broken.value.stepId));
});
const head = computed(() => {
  const d = open.value?.done;
  if (!d) return { title: 'Đang chạy', sub: '' };
  const where = d.rowNo && d.result !== 'ok' ? `, dừng ở dòng ${d.rowNo}` : '';
  return {
    title: `${formatShortTime(d.startedAt)}, ${RESULT[d.result].toLowerCase()}${where}`,
    sub: `${d.workflowName}, hồ sơ ${d.profileName}, chạy ${took(d.endedAt - d.startedAt)}`,
  };
});

const busy = ref(false);
async function resume(): Promise<void> {
  const d = open.value?.done;
  if (!d?.rowNo || busy.value) return;
  busy.value = true;
  try {
    const res = await scripts.run(d.workflowId, [d.profileId], { startRow: d.rowNo });
    if (!res.started) throw new Error(res.skipped.join(', ') || 'Chưa chạy được');
    toast.success(`Đang chạy tiếp từ dòng ${d.rowNo}`);
    if (res.runId) openId.value = res.runId;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function stop(id: string): Promise<void> {
  try {
    await scripts.stop(id);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col">
    <div class="shrink-0 border-b border-black/30 bg-[#17212b] px-2 py-2">
      <div class="lg:w-[350px]">
        <SegTabs v-model="view" :tabs="views" label="Loại nhật ký" fit />
      </div>
    </div>
    <LogTab v-if="view === 'log'" v-model="logOf" />
    <div v-else class="flex min-h-0 flex-1">
      <aside
        class="flex w-full shrink-0 flex-col border-r border-black/30 bg-[#17212b] lg:w-[310px]"
        aria-label="Các lượt chạy"
      >
        <div class="space-y-2.5 p-3 pb-2">
          <label
            class="flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
          >
            <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
            <input
              v-model="search"
              type="search"
              placeholder="Tìm theo kịch bản, hồ sơ"
              aria-label="Tìm lượt chạy"
              class="w-full min-w-0 bg-transparent text-[13.5px] outline-none placeholder:text-[#93a3b4] max-lg:text-base"
            />
          </label>
          <div class="flex gap-1.5">
            <button
              v-for="f in filters"
              :key="f.id"
              type="button"
              class="chip"
              :class="filter === f.id ? 'is-on' : ''"
              @click="filter = f.id"
            >
              {{ f.label }}
            </button>
          </div>
        </div>
        <div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          <template v-for="x in items" :key="x.id">
            <ListRow
              v-if="x.live"
              :title="x.live.workflowName"
              :sub="x.live.status === 'waiting' ? 'Đang chờ tới lượt' : x.live.currentStep"
              sub-tone="good"
              :icon="Play"
              tone="main"
              :on="layout.isDesktop && openId === x.id"
              @click="openId = x.id"
            />
            <ListRow
              v-else
              :title="x.done!.workflowName"
              :right="formatShortTime(x.done!.startedAt)"
              :sub="noteOf(x.done!)"
              v-bind="look(x.done!)"
              :on="layout.isDesktop && openId === x.id"
              @click="openId = x.id"
            />
          </template>
          <p v-if="!items.length" class="px-3 py-8 text-center text-[#a9b8c7]">
            Chưa có lượt chạy nào.
          </p>
        </div>
      </aside>

      <section
        v-if="open"
        class="flex min-w-0 flex-1 flex-col max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:bg-[#0e1621]"
        aria-label="Chi tiết lượt chạy"
      >
        <header
          class="flex shrink-0 flex-wrap items-center gap-2 border-b border-black/30 bg-[#17212b] px-2 py-2.5 lg:px-4"
        >
          <button
            type="button"
            class="icon-btn lg:hidden"
            aria-label="Về danh sách"
            @click="openId = ''"
          >
            <ArrowLeft class="h-5 w-5" />
          </button>
          <div class="min-w-0 flex-1">
            <h2 class="text-[15.5px] leading-snug font-bold text-white">{{ head.title }}</h2>
            <p class="text-[13px] text-[#a9b8c7]">
              {{ head.sub || `${open.live!.workflowName}, hồ sơ ${open.live!.targetName}` }}
            </p>
          </div>
          <div class="flex flex-wrap gap-2 max-lg:w-full max-lg:px-1">
            <button
              v-if="open.live"
              type="button"
              class="pbtn"
              :disabled="open.live.status === 'stopping'"
              @click="stop(open.id)"
            >
              <Square class="h-4 w-4" />
              Dừng
            </button>
            <button
              v-if="canEdit"
              type="button"
              class="pbtn"
              @click="emit('edit', open.done!.workflowId, broken!.stepId)"
            >
              <PencilLine class="h-4 w-4" />
              Sửa bước này
            </button>
            <button
              v-if="open.done?.rowNo && open.done.result !== 'ok'"
              type="button"
              class="pbtn is-main"
              :disabled="busy"
              @click="resume"
            >
              <Play class="h-4 w-4" />
              Chạy tiếp từ dòng {{ open.done.rowNo }}
            </button>
          </div>
        </header>
        <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-4 lg:px-5">
          <Loader2 v-if="loading" class="mx-auto mt-6 h-6 w-6 animate-spin text-[#a9b8c7]" />
          <p v-else-if="!blocks.length" class="text-[#a9b8c7]">
            {{
              open.live
                ? 'Chưa làm bước nào.'
                : open.done!.error ||
                  'Lượt này không còn ghi chép từng bước. Máy chỉ giữ 80 lượt gần nhất.'
            }}
          </p>
          <template v-for="b in blocks" :key="b.key">
            <div v-if="b.kind === 'rows'" class="flex gap-3">
              <span class="dot bg-[#1f7a45]"><Check class="h-4 w-4" /></span>
              <div class="min-w-0 flex-1 rounded-2xl bg-[#17212b]">
                <button
                  type="button"
                  class="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left"
                  :aria-expanded="opened.has(b.key)"
                  @click="opened.has(b.key) ? opened.delete(b.key) : opened.add(b.key)"
                >
                  <span class="min-w-0 flex-1">
                    <span class="block font-semibold text-white">{{
                      b.from === b.to ? b.from : `${b.from} tới ${b.to.toLowerCase()}`
                    }}</span>
                    <span class="block text-[13px] text-[#a9b8c7]"
                      >Xong cả, bấm để {{ opened.has(b.key) ? 'thu lại' : 'xem từng bước' }}</span
                    >
                  </span>
                  <span class="shrink-0 text-[13px] text-[#a9b8c7]">{{ took(b.ms) }}</span>
                </button>
                <ul v-if="opened.has(b.key)" class="space-y-1.5 px-3.5 pb-3 text-[13px]">
                  <li v-for="(e, i) in b.list" :key="i" class="flex gap-3">
                    <span class="min-w-0 flex-1 break-words">
                      {{ titleOf(e) }}
                      <span class="text-[#a9b8c7]">{{ e.note }}</span>
                    </span>
                    <span class="shrink-0 text-[#a9b8c7]">{{ took(e.ms) }}</span>
                  </li>
                </ul>
              </div>
            </div>
            <div v-else class="flex gap-3">
              <span class="dot" :class="b.e.ok ? 'bg-[#1f7a45]' : 'bg-[#a3352a]'">
                <component :is="b.e.ok ? Check : X" class="h-4 w-4" />
              </span>
              <div class="min-w-0 flex-1 rounded-2xl bg-[#17212b] px-3.5 py-2.5">
                <div class="flex items-start gap-3">
                  <span class="min-w-0 flex-1">
                    <span class="block font-semibold break-words text-white">{{
                      titleOf(b.e)
                    }}</span>
                    <span
                      v-if="b.e.note"
                      class="block text-[13px] break-words"
                      :class="b.e.ok ? 'text-[#a9b8c7]' : 'text-[#ffb4a8]'"
                      >{{ b.e.note }}</span
                    >
                  </span>
                  <span class="shrink-0 text-[13px] text-[#a9b8c7]">{{ took(b.e.ms) }}</span>
                </div>
                <div v-if="b.e.img" class="mt-3">
                  <p v-if="!b.e.ok" class="mb-2 flex items-center gap-2 font-semibold text-white">
                    <Camera class="h-4 w-4 text-(--chat-tick)" />
                    Ảnh chụp đúng lúc hỏng
                  </p>
                  <FlowImage
                    :path="`runs/${open.id}/img/${b.e.img}`"
                    :label="b.e.ok ? b.e.title : 'Ảnh lúc hỏng'"
                    :class="b.e.ok ? 'max-h-28' : 'max-h-[420px]'"
                  />
                </div>
              </div>
            </div>
          </template>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.dot {
  display: flex;
  flex: none;
  width: 30px;
  height: 30px;
  margin-top: 6px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: #fff;
}
</style>
