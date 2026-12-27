<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import {
  Check,
  Copy,
  Hand,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ScrollText,
  Settings2,
  Square,
  Trash2,
  Workflow,
  X,
  Zap,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import LaunchPanel from '@/components/playbooks/LaunchPanel.vue';
import StepChain from '@/components/playbooks/StepChain.vue';
import StepScreen from '@/components/playbooks/StepScreen.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { usePlaybooksStore } from '@/stores/playbooks';
import { useToastStore } from '@/stores/toast';
import type {
  PlaybookRunDoc,
  PlaybookStepDef,
  PlaybookStepType,
  PlaybookTemplateDoc,
} from '@/types';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import {
  createStep,
  groupRuns,
  newStepId,
  runIsLive,
  STEP_KINDS,
  type RunGroup,
} from '@/utils/playbooks';
import { sayMoment } from '@/utils/postCalendar';
import { shortDay } from '@/utils/time';

const accounts = useAccountsStore();
const store = usePlaybooksStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const now = ref(Date.now());
const clock = window.setInterval(() => (now.value = Date.now()), 1000);
onMounted(() => store.start());
onBeforeUnmount(() => clearInterval(clock));

const copyOf = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const tab = ref('templates');
const search = ref('');
const pane = ref(false);
const panel = ref<'' | 'info' | 'launch' | 'log'>('');
const busy = ref(false);
const screen = ref<InstanceType<typeof StepScreen> | null>(null);

// ---- Chuỗi đã xếp: sửa trên bản nháp, bấm Lưu mới ghi
type Draft = Omit<PlaybookTemplateDoc, 'createdAt' | 'updatedAt' | 'isBuiltIn'>;
const draft = ref<Draft | null>(null);
const kept = ref('');
const editId = ref('');
const dirty = computed(() => {
  const d = draft.value;
  if (!d || (!d.id && !d.steps.length && !d.name.trim())) return false;
  return JSON.stringify(d) !== kept.value;
});
const step = computed(() => draft.value?.steps.find((s) => s.id === editId.value) || null);

function toDraft(t: PlaybookTemplateDoc): Draft {
  return copyOf({
    id: t.id,
    name: t.name,
    description: t.description || '',
    category: t.category,
    defaultAccountStaggerMinSec: t.defaultAccountStaggerMinSec || 60,
    defaultAccountStaggerMaxSec: t.defaultAccountStaggerMaxSec || 180,
    activeHourStart: t.activeHourStart ?? 8,
    activeHourEnd: t.activeHourEnd ?? 22,
    steps: t.steps || [],
  });
}
function take(d: Draft | null): void {
  draft.value = d;
  kept.value = d?.id ? JSON.stringify(d) : '';
  editId.value = '';
}
async function mayLeave(): Promise<boolean> {
  if (!dirty.value) return true;
  return confirm.ask({
    title: 'Bỏ phần vừa sửa?',
    message: `"${draft.value?.name || 'Chuỗi mới'}" có chỗ sửa chưa lưu.`,
    confirmText: 'Bỏ phần vừa sửa',
    variant: 'warning',
  });
}
onBeforeRouteLeave(async () => {
  if (liveStep.value && !step.value) return true;
  return mayLeave();
});
async function openTemplate(t: PlaybookTemplateDoc): Promise<void> {
  if (draft.value?.id !== t.id) {
    if (!(await mayLeave())) return;
    take(toDraft(t));
  }
  pane.value = true;
}
async function openNew(from?: Draft): Promise<void> {
  if (!(await mayLeave())) return;
  tab.value = 'templates';
  take({
    ...(from
      ? { ...copyOf(from), name: `${from.name} (bản sao)`, category: 'custom' as const }
      : {
          name: '',
          description: '',
          category: 'custom' as const,
          defaultAccountStaggerMinSec: 60,
          defaultAccountStaggerMaxSec: 180,
          activeHourStart: 8,
          activeHourEnd: 22,
          steps: [],
        }),
    id: '',
  });
  pane.value = true;
}
// Mở sẵn chuỗi đầu tiên, và lấy bản mới khi nơi khác vừa sửa
watch(
  () => store.templates,
  (list) => {
    if (!draft.value) {
      if (list[0]) take(toDraft(list[0]));
      return;
    }
    if (dirty.value || editId.value || !draft.value.id) return;
    const fresh = list.find((t) => t.id === draft.value!.id);
    if (!fresh) take(list[0] ? toDraft(list[0]) : null);
    else if (JSON.stringify(toDraft(fresh)) !== kept.value) take(toDraft(fresh));
  },
  { immediate: true }
);

function addStep(type: PlaybookStepType): void {
  const s = createStep(type);
  draft.value!.steps.push(s);
  editId.value = s.id;
}
function moveStep(i: number, by: -1 | 1): void {
  const list = draft.value!.steps;
  const [s] = list.splice(i, 1);
  list.splice(i + by, 0, s!);
}
function copyStep(i: number): void {
  const s = copyOf(draft.value!.steps[i]!);
  draft.value!.steps.splice(i + 1, 0, { ...s, id: newStepId(), title: `${s.title} (bản sao)` });
}
async function save(): Promise<boolean> {
  const d = draft.value;
  if (!d) return false;
  if (screen.value && !(await screen.value.flush())) return false;
  if (!d.name.trim()) {
    toast.error('Hãy đặt tên cho chuỗi việc.');
    editId.value = '';
    panel.value = 'info';
    return false;
  }
  if (!d.steps.length) {
    toast.error('Chuỗi cần có ít nhất một việc.');
    return false;
  }
  busy.value = true;
  try {
    const min = Math.max(15, Number(d.defaultAccountStaggerMinSec) || 60);
    const saved = await store.saveTemplate({
      ...copyOf(d),
      id: d.id || undefined,
      name: d.name.trim(),
      description: d.description.trim(),
      defaultAccountStaggerMinSec: min,
      defaultAccountStaggerMaxSec: Math.max(min, Number(d.defaultAccountStaggerMaxSec) || 180),
    });
    const at = editId.value;
    take(toDraft(saved));
    if (draft.value!.steps.some((s) => s.id === at)) editId.value = at;
    toast.success('Đã lưu chuỗi việc.');
    return true;
  } catch (err) {
    toast.error((err as Error).message);
    return false;
  } finally {
    busy.value = false;
  }
}
async function dropChanges(): Promise<void> {
  if (!(await mayLeave())) return;
  const saved = store.templates.find((t) => t.id === draft.value?.id) || store.templates[0];
  take(saved ? toDraft(saved) : null);
}
async function removeTemplate(): Promise<void> {
  const d = draft.value;
  if (!d?.id) return;
  const ok = await confirm.ask({
    title: `Xoá chuỗi "${d.name}"?`,
    message: 'Các nick đang chạy chuỗi này vẫn chạy tiếp tới hết.',
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await store.deleteTemplate(d.id);
    take(store.templates[0] ? toDraft(store.templates[0]) : null);
    pane.value = false;
  } catch (err) {
    toast.error((err as Error).message);
  }
}
async function launch(): Promise<void> {
  if ((dirty.value || !draft.value?.id) && !(await save())) return;
  panel.value = 'launch';
}
const saved = computed(() => store.templates.find((t) => t.id === draft.value?.id) || null);
function started(runs: PlaybookRunDoc[]): void {
  panel.value = '';
  tab.value = 'runs';
  if (runs[0]) openRun(runs[0].batchId || runs[0].id);
}

// ---- Đợt đang chạy
const groups = computed(() => groupRuns(store.runs));
const runFilter = ref<'all' | 'live' | 'wait' | 'done'>('all');
const FILTERS = [
  ['all', 'Tất cả'],
  ['wait', 'Chờ bấm'],
  ['live', 'Đang chạy'],
  ['done', 'Đã xong'],
] as const;
const inFilter = (g: RunGroup, f: string): boolean =>
  f === 'all' ||
  (f === 'wait'
    ? g.runs.some((r) => r.status === 'awaiting_approval')
    : f === 'live'
      ? g.runs.some((r) => runIsLive(r.status))
      : !g.runs.some((r) => runIsLive(r.status)));
const groupId = ref('');
const runId = ref('');
const group = computed(() => groups.value.find((g) => g.id === groupId.value) || null);
const run = computed(
  () => group.value?.runs.find((r) => r.id === runId.value) || group.value?.runs[0] || null
);
const liveRuns = computed(() => group.value?.runs.filter((r) => runIsLive(r.status)) || []);
const going = computed(() => liveRuns.value.some((r) => r.status === 'running'));
const paused = computed(() => liveRuns.value.some((r) => r.status === 'paused'));

function openRun(id: string): void {
  groupId.value = id;
  const list = groups.value.find((g) => g.id === id)?.runs || [];
  runId.value = (list.find((r) => r.status === 'awaiting_approval') || list[0])?.id || '';
  liveStep.value = null;
  pane.value = true;
}
watch(tab, (t) => {
  if (t === 'runs' && !group.value && groups.value[0]) {
    const back = pane.value;
    openRun(groups.value[0].id);
    pane.value = back;
  }
});

function runSub(g: RunGroup): string {
  const n = (s: PlaybookRunDoc['status']): number => g.runs.filter((r) => r.status === s).length;
  if (n('awaiting_approval')) return 'Cần bấm cho chạy tiếp';
  if (n('failed')) return `${n('failed')} nick bị lỗi`;
  if (n('running'))
    return `${g.runs[0]!.stepsSnapshot.length} việc, ${n('running')} nick đang chạy`;
  if (n('paused')) return `Tạm dừng, ${n('paused')} nick`;
  if (n('completed')) return `${n('completed')} nick đã xong`;
  return 'Đã huỷ';
}
const TONE = {
  awaiting_approval: 'wait',
  running: 'main',
  failed: 'bad',
  paused: 'wait',
  completed: 'mute',
  cancelled: 'mute',
} as const;
const ICON = {
  awaiting_approval: Hand,
  running: Workflow,
  failed: X,
  paused: Pause,
  completed: Check,
  cancelled: Square,
};

type Act = Parameters<typeof store.controlRun>[1];
async function act(list: PlaybookRunDoc[], action: Act, index?: number, item?: number) {
  busy.value = true;
  try {
    for (const r of list) {
      await store.controlRun(r.id, action, { stepIndex: index, checkIndex: item });
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function stop(list: PlaybookRunDoc[]): Promise<void> {
  const ok = await confirm.ask({
    title: list.length > 1 ? `Huỷ ${list.length} nick?` : `Huỷ ${list[0]?.accountNick}?`,
    message: 'Các việc còn lại sẽ không làm nữa.',
    confirmText: 'Huỷ',
    variant: 'danger',
  });
  if (ok) await act(list, 'cancel');
}
async function removeRuns(list: PlaybookRunDoc[]): Promise<void> {
  await act(list, 'delete');
  pane.value = false;
}
async function flipMode(i: number): Promise<void> {
  const r = run.value;
  const s = r?.stepsSnapshot[i];
  if (!r || !s) return;
  try {
    await store.updateRunStep(
      r.id,
      i,
      { executionMode: s.executionMode === 'manual' ? 'auto' : 'manual' },
      false
    );
  } catch (err) {
    toast.error((err as Error).message);
  }
}
async function forAll(action: 'approve_all_waiting' | 'pause_all' | 'resume_all'): Promise<void> {
  try {
    const n = await store.bulkControlRuns(action, { staggerMinSec: 25, staggerMaxSec: 60 });
    toast.success(
      action === 'approve_all_waiting'
        ? `${n} nick chạy tiếp, cách nhau 25 tới 60 giây.`
        : action === 'pause_all'
          ? `Đã tạm dừng ${n} nick.`
          : `${n} nick chạy tiếp.`
    );
  } catch (err) {
    toast.error((err as Error).message);
  }
}
async function clearDone(): Promise<void> {
  try {
    await store.clearRuns(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
async function restore(): Promise<void> {
  try {
    await store.resetBuiltInPresets();
    toast.success('Đã lấy lại các chuỗi mẫu.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

// Sửa một việc riêng cho nick đang chạy
const liveStep = ref<PlaybookStepDef | null>(null);
const liveAt = ref(0);
function openLive(i: number): void {
  const s = run.value?.stepsSnapshot[i];
  if (!s) return;
  liveAt.value = i;
  liveStep.value = copyOf(s);
}
async function saveLive(runNow: boolean): Promise<void> {
  const r = run.value;
  if (!r || !liveStep.value || (screen.value && !(await screen.value.flush()))) return;
  busy.value = true;
  try {
    await store.updateRunStep(r.id, liveAt.value, liveStep.value, runNow);
    toast.success(runNow ? `Đã lưu, ${r.accountNick} làm luôn.` : `Đã lưu cho ${r.accountNick}.`);
    liveStep.value = null;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

// ---- Danh sách và nút ba chấm
const q = computed(() => foldText(search.value.trim()));
const templates = computed(() =>
  store.templates.filter((t) => foldText(`${t.name} ${t.description}`).includes(q.value))
);
const shownGroups = computed(() =>
  groups.value.filter(
    (g) =>
      inFilter(g, runFilter.value) &&
      foldText(`${g.name} ${g.runs.map((r) => r.accountNick).join(' ')}`).includes(q.value)
  )
);
const runningOf = (id: string): number =>
  store.runs.filter((r) => r.templateId === id && runIsLive(r.status)).length;
const KINDS = { custom: '', warmup: 'nuôi nick', daily: 'hằng ngày', campaign: 'chiến dịch' };
function tplSub(t: PlaybookTemplateDoc): string {
  const n = runningOf(t.id);
  return [`${t.steps.length} việc`, KINDS[t.category], n ? `${n} nick đang chạy` : '']
    .filter(Boolean)
    .join(', ');
}
const listMenu = computed<MoreItem[]>(() =>
  tab.value === 'templates'
    ? [{ label: 'Lấy lại các chuỗi mẫu', icon: RotateCcw, run: () => void restore() }]
    : [
        {
          label: 'Tạm dừng tất cả',
          icon: Pause,
          disabled: !store.runningCount,
          run: () => void forAll('pause_all'),
        },
        {
          label: 'Chạy tiếp tất cả',
          icon: Play,
          disabled: !store.runs.some((r) => r.status === 'paused'),
          run: () => void forAll('resume_all'),
        },
        { label: 'Dọn đợt đã xong', icon: Trash2, run: () => void clearDone() },
      ]
);
const tplMenu = computed<MoreItem[]>(() => [
  { label: 'Tên và giờ chạy', icon: Settings2, run: () => (panel.value = 'info') },
  { label: 'Làm bản sao', icon: Copy, run: () => void openNew(draft.value!) },
  {
    label: 'Xoá chuỗi',
    icon: Trash2,
    disabled: !draft.value?.id,
    run: () => void removeTemplate(),
  },
]);
const runMenu = computed<MoreItem[]>(() => {
  const r = run.value;
  const all = group.value?.runs || [];
  if (!r) return [];
  const many = all.length > 1;
  return [
    {
      label: many ? `Đã làm gì, ${r.accountNick}` : 'Đã làm gì',
      icon: ScrollText,
      run: () => (panel.value = 'log'),
    },
    ...(many && r.status === 'running'
      ? [{ label: `Tạm dừng ${r.accountNick}`, icon: Pause, run: () => void act([r], 'pause') }]
      : []),
    ...(many && r.status === 'paused'
      ? [{ label: `Chạy tiếp ${r.accountNick}`, icon: Play, run: () => void act([r], 'resume') }]
      : []),
    ...(many && runIsLive(r.status)
      ? [{ label: `Huỷ ${r.accountNick}`, icon: Square, run: () => void stop([r]) }]
      : []),
    liveRuns.value.length
      ? {
          label: many ? 'Huỷ cả đợt' : 'Huỷ',
          icon: Square,
          run: () => void stop(liveRuns.value),
        }
      : { label: 'Xoá đợt này', icon: Trash2, run: () => void removeRuns(all) },
  ];
});
const groupSub = computed(() => {
  const g = group.value;
  const r = run.value;
  if (!g || !r) return '';
  const hours =
    r.activeHourStart <= 0 && r.activeHourEnd >= 24
      ? ''
      : `, làm từ ${r.activeHourStart} giờ tới ${r.activeHourEnd} giờ`;
  return `${g.runs.length} nick, bắt đầu ${sayMoment(g.at)}${hours}`;
});
</script>

<template>
  <PageColumns :open="pane">
    <template #list>
      <ListPane
        v-model:search="search"
        title="Chuỗi việc tự động"
        :sub="`${store.templates.length} chuỗi việc`"
        placeholder="Tìm chuỗi việc hoặc nick"
      >
        <template #actions>
          <button
            type="button"
            class="icon-btn"
            title="Xếp chuỗi mới"
            aria-label="Xếp chuỗi mới"
            @click="openNew()"
          >
            <Plus class="h-5 w-5" />
          </button>
          <MoreMenu :items="listMenu" label="Việc khác với danh sách" />
        </template>
        <template #top>
          <div class="px-3 pb-2.5">
            <SegTabs
              v-model="tab"
              label="Xem gì"
              :tabs="[
                { id: 'templates', label: 'Đã xếp' },
                {
                  id: 'runs',
                  label: 'Đang chạy',
                  count: groups.filter((g) => inFilter(g, 'live')).length,
                },
              ]"
            />
          </div>
        </template>
        <template v-if="tab === 'runs' && groups.length" #filters>
          <div class="no-scrollbar flex gap-1.5 overflow-x-auto px-3 pb-2.5">
            <button
              v-for="[id, label] in FILTERS"
              :key="id"
              type="button"
              class="chip"
              :class="runFilter === id ? 'is-on' : ''"
              @click="runFilter = id"
            >
              {{ label }}
            </button>
          </div>
        </template>

        <template v-if="tab === 'templates'">
          <ListRow
            v-if="draft && !draft.id"
            :title="draft.name || 'Chuỗi mới'"
            sub="Chưa lưu"
            sub-tone="wait"
            :icon="Workflow"
            on
            @click="pane = true"
          />
          <ListRow
            v-for="t in templates"
            :key="t.id"
            :title="t.name"
            :sub="draft?.id === t.id && dirty ? 'Có chỗ sửa chưa lưu' : tplSub(t)"
            :sub-tone="draft?.id === t.id && dirty ? 'wait' : 'dim'"
            :icon="Workflow"
            :tone="runningOf(t.id) ? 'main' : 'mute'"
            :on="draft?.id === t.id"
            @click="openTemplate(t)"
          />
          <p v-if="!templates.length" class="px-5 py-8 text-center text-sm text-slate-400">
            {{
              search
                ? 'Không có chuỗi nào khớp.'
                : store.loading
                  ? 'Đang tải…'
                  : 'Chưa có chuỗi nào. Bấm dấu cộng để xếp chuỗi đầu tiên.'
            }}
          </p>
        </template>
        <template v-else>
          <ListRow
            v-for="g in shownGroups"
            :key="g.id"
            :title="g.name"
            :sub="runSub(g)"
            :sub-tone="
              g.status === 'awaiting_approval'
                ? 'wait'
                : g.runs.some((r) => r.status === 'failed')
                  ? 'bad'
                  : 'dim'
            "
            :right="shortDay(g.at)"
            :icon="ICON[g.status]"
            :tone="TONE[g.status]"
            :progress="g.runs.some((r) => runIsLive(r.status)) ? g.percent : null"
            :on="group?.id === g.id"
            @click="openRun(g.id)"
          />
          <p v-if="!shownGroups.length" class="px-5 py-8 text-center text-sm text-slate-400">
            {{
              groups.length
                ? 'Không có đợt nào ở mục này.'
                : 'Chưa chạy đợt nào. Chọn một chuỗi ở mục Đã xếp rồi bấm Chạy.'
            }}
          </p>
        </template>
        <template v-if="tab === 'runs' && store.awaitingApprovalCount" #foot>
          <button type="button" class="pbtn is-main w-full" @click="forAll('approve_all_waiting')">
            <Play class="h-4 w-4" /> Cho {{ store.awaitingApprovalCount }} nick đang chờ chạy tiếp
          </button>
        </template>
      </ListPane>
    </template>

    <!-- Sửa một việc của chuỗi -->
    <StepScreen
      v-if="tab === 'templates' && draft && step"
      ref="screen"
      :step="step"
      :steps="draft.steps"
      :sub="draft.name || 'Chuỗi mới'"
      @back="editId = ''"
      @go="(i) => (editId = draft!.steps[i]!.id)"
    >
      <button type="button" class="pbtn is-main" :disabled="busy || !dirty" @click="save">
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu
      </button>
    </StepScreen>

    <!-- Sửa một việc riêng cho nick đang chạy -->
    <StepScreen
      v-else-if="tab === 'runs' && run && liveStep"
      ref="screen"
      :key="`${run.id}_${liveAt}`"
      :step="liveStep"
      :steps="run.stepsSnapshot"
      :sub="`riêng cho ${run.accountNick}`"
      :own="run.accountId"
      @back="liveStep = null"
      @go="openLive"
    >
      <button type="button" class="pbtn" :disabled="busy" @click="saveLive(false)">Lưu</button>
      <button
        v-if="liveAt === run.currentStepIndex && runIsLive(run.status)"
        type="button"
        class="pbtn is-main"
        :disabled="busy"
        @click="saveLive(true)"
      >
        <Zap class="h-4 w-4" /> <span class="max-sm:hidden">Lưu và làm luôn</span>
      </button>
    </StepScreen>

    <!-- Một chuỗi -->
    <template v-else-if="tab === 'templates' && draft">
      <PageHead
        :title="draft.name || 'Chuỗi mới'"
        :sub="
          draft.description ||
          `Làm từ ${draft.activeHourStart} giờ tới ${draft.activeHourEnd} giờ, các nick cách nhau ${draft.defaultAccountStaggerMinSec} tới ${draft.defaultAccountStaggerMaxSec} giây`
        "
        back
        @back="pane = false"
      >
        <template #lead>
          <span class="rail-all"><Workflow class="h-1/2 w-1/2" /></span>
        </template>
        <MoreMenu :items="tplMenu" label="Việc khác với chuỗi này" />
      </PageHead>
      <div class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] px-3 py-5 lg:px-6">
        <p v-if="!draft.steps.length" class="mt-16 text-center text-sm text-slate-400">
          Chuỗi này chưa có việc nào. Bấm Thêm việc ở dưới.
        </p>
        <StepChain
          v-else
          :steps="draft.steps"
          @open="(i) => (editId = draft!.steps[i]!.id)"
          @move="moveStep"
          @copy="copyStep"
          @remove="(i) => draft!.steps.splice(i, 1)"
        />
      </div>
      <footer
        class="flex shrink-0 items-center gap-1.5 border-t border-black/30 bg-[#17212b] px-3 py-3 max-lg:flex-wrap lg:px-4"
      >
        <ChipPop label="Thêm việc" :icon="Plus">
          <template #default="{ close }">
            <button
              v-for="k in STEP_KINDS"
              :key="k.type"
              type="button"
              class="side-row flex w-full items-center gap-3 px-2 py-2 text-left"
              @click="
                addStep(k.type);
                close();
              "
            >
              <span
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-(--chat-main) text-white"
                ><component :is="k.icon" class="h-4.5 w-4.5"
              /></span>
              <span class="min-w-0">
                <span class="block font-semibold">{{ k.label }}</span>
                <span class="block text-[13px] text-slate-400">{{ k.desc }}</span>
              </span>
            </button>
          </template>
        </ChipPop>
        <button type="button" class="chip" @click="panel = 'info'">
          <Settings2 class="h-3.5 w-3.5" /> Tên và giờ chạy
        </button>
        <div class="flex gap-2 max-lg:w-full lg:ml-auto">
          <template v-if="dirty">
            <button type="button" class="pbtn" :disabled="busy" @click="dropChanges">Bỏ sửa</button>
            <button type="button" class="pbtn max-lg:flex-1" :disabled="busy" @click="save">
              <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu
            </button>
          </template>
          <button
            type="button"
            class="pbtn is-main max-lg:flex-1"
            :disabled="busy || !draft.steps.length"
            @click="launch"
          >
            <Play class="h-4 w-4" /> {{ dirty ? 'Lưu và chạy' : 'Chạy' }}
          </button>
        </div>
      </footer>
    </template>

    <!-- Một đợt đang chạy -->
    <template v-else-if="tab === 'runs' && group && run">
      <PageHead :title="group.name" :sub="groupSub" back @back="pane = false">
        <template #lead>
          <span class="rail-all"><Workflow class="h-1/2 w-1/2" /></span>
        </template>
        <button
          v-if="going"
          type="button"
          class="pbtn"
          :disabled="busy"
          @click="
            act(
              liveRuns.filter((r) => r.status === 'running'),
              'pause'
            )
          "
        >
          <Pause class="h-4 w-4" /> Tạm dừng
        </button>
        <button
          v-else-if="paused"
          type="button"
          class="pbtn"
          :disabled="busy"
          @click="
            act(
              liveRuns.filter((r) => r.status === 'paused'),
              'resume'
            )
          "
        >
          <Play class="h-4 w-4" /> Chạy tiếp
        </button>
        <MoreMenu :items="runMenu" label="Việc khác với đợt này" />
      </PageHead>
      <div
        v-if="group.runs.length > 1"
        class="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto border-b border-black/30 bg-[#17212b] px-3 py-2.5 lg:px-4"
      >
        <button
          v-for="r in group.runs"
          :key="r.id"
          type="button"
          class="chip !h-9 !pl-1"
          :class="r.id === run.id ? 'is-on' : ''"
          :aria-pressed="r.id === run.id"
          @click="runId = r.id"
        >
          <span style="--av: 28px">
            <TelegramAvatar
              :account-id="r.accountId"
              entity-id="me"
              :has-photo="accounts.getAccountById(r.accountId)?.hasPhoto"
              :name="r.accountNick"
              :fallback-color="accounts.getAccountById(r.accountId)?.color || r.accountColor"
              size="rail"
            />
          </span>
          {{ r.accountNick }}
          <span
            class="tabular-nums"
            :class="
              r.status === 'awaiting_approval'
                ? 'text-[#ffc857]'
                : r.status === 'failed'
                  ? 'text-[#ffb4a8]'
                  : 'opacity-75'
            "
            >{{ Math.min(r.currentStepIndex, r.stepsSnapshot.length) }}/{{
              r.stepsSnapshot.length
            }}</span
          >
        </button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] px-3 py-5 lg:px-6">
        <StepChain
          :steps="run.stepsSnapshot"
          :run="run"
          :now="now"
          :busy="busy"
          @open="openLive"
          @act="(action, i) => run && act([run], action, action === 'jump_to_step' ? i : undefined)"
          @tick="(i, item) => run && act([run], 'toggle_sop_check', i, item)"
          @mode="flipMode"
        />
      </div>
    </template>
    <p v-else class="m-auto max-w-xs px-6 text-center text-sm text-slate-400">
      {{
        tab === 'runs'
          ? 'Chọn một đợt ở bên trái để xem từng nick làm tới đâu.'
          : 'Chọn một chuỗi việc ở bên trái.'
      }}
    </p>

    <SidePanel
      v-if="panel === 'info' && draft"
      title="Tên và giờ chạy"
      :sub="draft.name || 'Chuỗi mới'"
      @close="panel = ''"
    >
      <div class="space-y-4">
        <label class="block">
          <span class="mb-1.5 block text-[13px] text-slate-400">Tên chuỗi việc</span>
          <input
            v-model="draft.name"
            type="text"
            class="field"
            placeholder="Ví dụ Đẩy hàng buổi sáng"
          />
        </label>
        <label class="block">
          <span class="mb-1.5 block text-[13px] text-slate-400">Ghi chú, không bắt buộc</span>
          <textarea v-model="draft.description" rows="3" class="field resize-none" />
        </label>
        <label class="block">
          <span class="mb-1.5 block text-[13px] text-slate-400">Loại</span>
          <select v-model="draft.category" class="field">
            <option value="custom">Tự xếp</option>
            <option value="warmup">Nuôi nick</option>
            <option value="daily">Hằng ngày</option>
            <option value="campaign">Chiến dịch</option>
          </select>
        </label>
        <div>
          <h4 class="mb-2 font-semibold text-white">Chỉ làm trong khung giờ</h4>
          <div class="grid grid-cols-2 gap-3">
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Từ (giờ)</span>
              <input
                v-model.number="draft.activeHourStart"
                type="number"
                min="0"
                max="23"
                class="field"
              />
            </label>
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Tới (giờ)</span>
              <input
                v-model.number="draft.activeHourEnd"
                type="number"
                min="1"
                max="24"
                class="field"
              />
            </label>
          </div>
        </div>
        <div>
          <h4 class="mb-2 font-semibold text-white">Các nick bắt đầu cách nhau</h4>
          <div class="grid grid-cols-2 gap-3">
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (giây)</span>
              <input
                v-model.number="draft.defaultAccountStaggerMinSec"
                type="number"
                min="15"
                class="field"
              />
            </label>
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (giây)</span>
              <input
                v-model.number="draft.defaultAccountStaggerMaxSec"
                type="number"
                min="15"
                class="field"
              />
            </label>
          </div>
          <p class="mt-2 text-[13px] text-slate-400">
            Ngoài ra hai nick bất kỳ luôn cách nhau ít nhất 18 giây để khỏi bị Telegram để ý.
          </p>
        </div>
      </div>
      <template #foot>
        <button type="button" class="pbtn is-main w-full" @click="panel = ''">Xong</button>
      </template>
    </SidePanel>
    <LaunchPanel
      v-else-if="panel === 'launch' && saved"
      :tpl="saved"
      @close="panel = ''"
      @started="started"
    />
    <SidePanel
      v-else-if="panel === 'log' && run"
      title="Đã làm gì"
      :sub="run.accountNick"
      @close="panel = ''"
    >
      <p v-if="!run.logs.length" class="text-slate-400">Chưa làm việc nào.</p>
      <ol v-else class="space-y-3.5">
        <li v-for="l in run.logs" :key="l.id">
          <p class="flex justify-between gap-3">
            <span class="font-semibold">{{ l.stepTitle }}</span>
            <span class="shrink-0 text-xs text-slate-400">{{ sayMoment(l.at) }}</span>
          </p>
          <p
            class="text-[13px]"
            :class="l.status === 'failed' ? 'text-[#ffb4a8]' : 'text-slate-400'"
          >
            {{ l.message }}
          </p>
        </li>
      </ol>
    </SidePanel>
  </PageColumns>
</template>
