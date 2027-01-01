<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  Bookmark,
  Bot,
  Copy,
  Download,
  FilePlus2,
  ListOrdered,
  Loader2,
  PencilLine,
  Play,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Undo2,
  Upload,
  Workflow,
  X,
} from 'lucide-vue-next';
import HitsPanel from '@/components/browser/HitsPanel.vue';
import RunPanel from '@/components/browser/RunPanel.vue';
import ScriptDiagram from '@/components/browser/ScriptDiagram.vue';
import ScriptInfoDialog from '@/components/browser/ScriptInfoDialog.vue';
import ScriptSteps from '@/components/browser/ScriptSteps.vue';
import StepPanel from '@/components/browser/StepPanel.vue';
import StepPickDialog from '@/components/browser/StepPickDialog.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import { downloadText } from '@/utils/csv';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import type { PcSchedule } from '@/utils/pcBrowserApi';
import {
  copyStep,
  createStep,
  findStep,
  flatSteps,
  kindOf,
  MAX_LOOP_DEPTH,
  scriptLook,
  stepGap,
  stepTitle,
} from '@/utils/pcSteps';
import {
  pcWorkflowApi,
  type PcWorkflowDefinition,
  type PcWorkflowStep,
  type PcWorkflowStepType,
} from '@/utils/pcWorkflowApi';

/** Mục Kịch bản: chọn kịch bản, sửa từng bước hoặc xem sơ đồ, rồi chọn hồ sơ để chạy. */
const browser = usePcBrowserStore();
const scripts = usePcScriptsStore();
const layout = useLayoutStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

// ---- Danh sách ----
const search = ref('');
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return scripts.workflows.filter((w) => !q || foldText(`${w.name} ${w.description}`).includes(q));
});
function useNote(w: PcWorkflowDefinition): string {
  const runs = scripts.runsOf(w.id).filter((r) => r.status !== 'waiting').length;
  if (runs) return `Đang chạy trên ${runs} hồ sơ`;
  const users = scripts.usersOf(w.id).length;
  if (users) return `${users} hồ sơ đang dùng`;
  return scripts.lastRunOf(w.id) ? 'Chưa gắn hồ sơ nào' : 'Chưa chạy lần nào';
}

// ---- Kịch bản đang mở ----
const draft = computed(() => scripts.draft);
/** Điện thoại: đang xem một kịch bản hay đang ở danh sách */
const phoneOpen = ref(false);
const view = ref('steps');
const views = [
  { id: 'steps', label: 'Các bước', icon: ListOrdered },
  { id: 'map', label: 'Sơ đồ', icon: Workflow },
];
const selected = ref('');
const spot = computed(() => (draft.value ? findStep(draft.value.steps, selected.value) : null));
const running = computed(
  () => new Set(scripts.runsOf(draft.value?.id || '-').map((r) => r.currentStepId || ''))
);
const runs = computed(() => (draft.value?.id ? scripts.runsOf(draft.value.id) : []));

const targets = ref<string[]>([]);
const schedule = ref<PcSchedule>({ kind: 'manual' });
/** Mở kịch bản khác thì chọn sẵn các hồ sơ đang dùng nó */
watch(
  () => draft.value?.id,
  (id, old) => {
    if (old === '' && id) return;
    selected.value = '';
    targets.value = id ? scripts.usersOf(id).map((p) => p.id) : [];
    schedule.value = { kind: 'manual' };
  },
  { immediate: true }
);

async function mayLeave(): Promise<boolean> {
  if (!scripts.dirty) return true;
  return confirmModal.ask({
    title: 'Bỏ các sửa đổi?',
    message: `Kịch bản "${draft.value?.name}" đang sửa dở, chưa lưu.`,
    confirmText: 'Bỏ sửa đổi',
    variant: 'warning',
  });
}
async function openOne(id: string): Promise<void> {
  if (id !== draft.value?.id) {
    if (!(await mayLeave())) return;
    scripts.openScript(id);
  }
  phoneOpen.value = true;
}
async function create(): Promise<void> {
  if (!(await mayLeave())) return;
  scripts.openDraft(
    {
      id: '',
      name: 'Kịch bản mới',
      description: '',
      variables: {},
      steps: [createStep('open_url')],
    },
    true
  );
  phoneOpen.value = true;
  view.value = 'steps';
  selected.value = scripts.draft!.steps[0]!.id;
}
// Máy tính thì luôn có một kịch bản đang mở
watch(
  () => [layout.isDesktop, scripts.workflows.length, Boolean(draft.value)] as const,
  ([desktop, count, open]) => {
    if (desktop && count && !open) scripts.openScript(scripts.workflows[0]!.id);
  },
  { immediate: true }
);
watch(
  () => [phoneOpen.value, Boolean(draft.value)],
  () => (layout.paneOpen = phoneOpen.value && Boolean(draft.value)),
  { immediate: true }
);
onBeforeUnmount(() => (layout.paneOpen = false));

const saving = ref(false);
async function save(): Promise<boolean> {
  if (!scripts.dirty) return true;
  if (!draft.value?.steps.length) {
    toast.error('Kịch bản cần ít nhất một bước');
    return false;
  }
  saving.value = true;
  try {
    await scripts.saveDraft();
    toast.success('Đã lưu kịch bản');
    return true;
  } catch (err) {
    toast.error((err as Error).message);
    return false;
  } finally {
    saving.value = false;
  }
}
function undo(): void {
  if (draft.value?.id) scripts.openScript(draft.value.id);
  else {
    scripts.openDraft(null);
    phoneOpen.value = false;
  }
  if (!spot.value) selected.value = '';
}
/** Ctrl S để lưu cho quen tay */
function onKey(e: KeyboardEvent): void {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void save();
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

// ---- Thêm, xoá, chép bước ----
const adding = ref<{ list: PcWorkflowStep[]; index: number; depth: number } | null>(null);
function addTo(list: PcWorkflowStep[], index = list.length): void {
  const inside = draft.value!.steps === list ? 0 : depthOf(list);
  adding.value = { list, index, depth: inside };
}
function depthOf(list: PcWorkflowStep[], from = draft.value!.steps, depth = 0): number {
  if (from === list) return depth;
  for (const s of from) {
    const d = s.steps ? depthOf(list, s.steps, depth + 1) : -1;
    if (d >= 0) return d;
  }
  return -1;
}
function insert(type: PcWorkflowStepType): void {
  const at = adding.value;
  adding.value = null;
  if (!at) return;
  const step = createStep(type);
  at.list.splice(at.index, 0, step);
  selected.value = step.id;
}
function duplicate(): void {
  const s = spot.value;
  if (!s) return;
  const copy = copyStep(s.step);
  s.list.splice(s.index + 1, 0, copy);
  selected.value = copy.id;
}
function removeStep(): void {
  const s = spot.value;
  if (!s) return;
  s.list.splice(s.index, 1);
  selected.value = '';
}
/** Bấm ô vòng lặp còn trống thì mở luôn bảng thêm bước */
function selectOnMap(id: string): void {
  selected.value = id;
  const step = findStep(draft.value!.steps, id)?.step;
  if (step?.type === 'loop' && !step.steps?.length) addTo((step.steps ||= []));
}

// ---- Đổi tên ngay trên đầu trang ----
const naming = ref(false);
const newName = ref('');
const nameBox = ref<HTMLInputElement | null>(null);
async function startNaming(): Promise<void> {
  newName.value = draft.value!.name;
  naming.value = true;
  await nextTick();
  nameBox.value?.focus();
  nameBox.value?.select();
}
async function endNaming(keep: boolean): Promise<void> {
  if (!naming.value) return;
  naming.value = false;
  const name = newName.value.trim();
  if (!keep || !name || name === draft.value?.name) return;
  try {
    await scripts.rename(name);
    if (draft.value?.id) toast.success('Đã đổi tên kịch bản');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

// ---- Việc với cả kịch bản ----
const infoOpen = ref(false);
const hitsOpen = ref(false);
const runOpen = ref(false);
const picker = ref<HTMLInputElement | null>(null);

async function saveInfo(info: {
  name: string;
  description: string;
  vars: Record<string, string>;
}): Promise<void> {
  const clean = Boolean(draft.value!.id) && !scripts.dirty;
  Object.assign(draft.value!, {
    name: info.name,
    description: info.description,
    variables: info.vars,
  });
  infoOpen.value = false;
  // Chỉ sửa ở đây thì lưu luôn, khỏi bấm Lưu lần nữa
  if (clean) await save();
}
async function safe(job: () => Promise<unknown>, done: string): Promise<void> {
  try {
    await job();
    toast.success(done);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
async function clone(): Promise<void> {
  if (!(await save())) return;
  await safe(async () => {
    const res = await scripts.act(() => pcWorkflowApi.clone(browser.conn, draft.value!.id));
    scripts.openScript(res.workflow.id);
  }, 'Đã chép thành kịch bản mới');
}
function exportFile(): void {
  const { id: _id, ...body } = draft.value!;
  const slug =
    foldText(body.name)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'kich-ban';
  downloadText(`kich-ban_${slug}.json`, JSON.stringify(body, null, 2));
}
async function importFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !(await mayLeave())) return;
  await safe(async () => {
    let data: Partial<PcWorkflowDefinition>;
    try {
      data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')) as typeof data;
    } catch {
      throw new Error('Tệp này không phải kịch bản');
    }
    if (!data.name || !Array.isArray(data.steps)) throw new Error('Tệp này không phải kịch bản');
    const res = await scripts.act(() =>
      pcWorkflowApi.create(browser.conn, {
        name: data.name!,
        description: data.description || '',
        variables: data.variables || {},
        steps: data.steps!,
      })
    );
    scripts.openScript(res.workflow.id);
    phoneOpen.value = true;
  }, 'Đã thêm kịch bản từ tệp');
}
async function restore(): Promise<void> {
  await safe(
    () => scripts.act(() => pcWorkflowApi.restorePresets(browser.conn)),
    'Đã lấy lại các kịch bản mẫu'
  );
}
async function removeScript(): Promise<void> {
  const d = draft.value!;
  if (!d.id) return undo();
  const users = scripts.usersOf(d.id).length;
  const ok = await confirmModal.ask({
    title: `Xoá kịch bản "${d.name}"?`,
    message: users
      ? `${users} hồ sơ đang dùng kịch bản này sẽ thôi chạy nó.`
      : 'Xoá rồi không lấy lại được.',
    confirmText: 'Xoá kịch bản',
    variant: 'danger',
  });
  if (!ok) return;
  await safe(async () => {
    await scripts.act(() => pcWorkflowApi.remove(browser.conn, d.id));
    scripts.openDraft(null);
    phoneOpen.value = false;
  }, 'Đã xoá kịch bản');
}
const listMenu = computed<MoreItem[]>(() => [
  { label: 'Tạo kịch bản mới', icon: FilePlus2, run: () => void create() },
  { label: 'Lấy từ tệp', icon: Upload, run: () => picker.value?.click() },
  { label: 'Lấy lại kịch bản mẫu', icon: RotateCcw, run: () => void restore() },
]);
const scriptMenu = computed<MoreItem[]>(() => [
  { label: 'Đổi tên, sửa dữ liệu', icon: PencilLine, run: () => (infoOpen.value = true) },
  { label: 'Chép thành kịch bản mới', icon: Copy, run: () => void clone() },
  { label: 'Tải về tệp', icon: Download, run: exportFile },
  { label: 'Xoá kịch bản', icon: Trash2, run: () => void removeScript() },
]);

/** Trước khi chạy: ghi sửa đổi, bước nào còn thiếu thì mở đúng bước đó */
async function ready(): Promise<boolean> {
  const d = draft.value!;
  const bad = flatSteps(d.steps).find((x) => stepGap(x.step, d.variables));
  if (bad) {
    toast.error(
      `Bước “${stepTitle(bad.step, d.variables)}”: ${lowerFirst(stepGap(bad.step, d.variables))}`
    );
    runOpen.value = false;
    selected.value = bad.step.id;
    return false;
  }
  return save();
}
const lowerFirst = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

/** Chạy một lượt trên một hồ sơ để xem kịch bản đúng ý chưa */
const trying = ref(false);
async function tryOut(): Promise<void> {
  const id = targets.value[0];
  if (!id) {
    if (!layout.isDesktop) runOpen.value = true;
    return toast.info('Hãy chọn một hồ sơ để chạy thử');
  }
  trying.value = true;
  try {
    if (!(await ready())) return;
    const res = await scripts.run(draft.value!.id, [id]);
    if (!res.started) throw new Error(res.skipped.join(', ') || 'Chưa chạy được');
    toast.success(`Đang chạy thử trên ${browser.profiles.find((p) => p.id === id)?.name}`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    trying.value = false;
  }
}
async function stop(runId: string): Promise<void> {
  try {
    await scripts.stop(runId);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
const whenText = computed(() =>
  schedule.value.kind === 'manual'
    ? 'một lần'
    : schedule.value.kind === 'every'
      ? 'lặp lại'
      : 'đúng giờ'
);
</script>

<template>
  <div class="relative flex min-h-0 flex-1">
    <input ref="picker" type="file" accept=".json" class="hidden" @change="importFile" />

    <!-- Danh sách kịch bản -->
    <aside
      class="flex w-full shrink-0 flex-col border-r border-black/30 bg-[#17212b] lg:w-[260px] xl:w-[300px]"
      :class="view === 'map' ? 'lg:hidden' : ''"
      aria-label="Các kịch bản"
    >
      <div class="flex items-center gap-1.5 p-3 pr-2">
        <label
          class="flex h-[38px] min-w-0 flex-1 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1 max-lg:h-[42px]"
        >
          <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
          <input
            v-model="search"
            type="search"
            placeholder="Tìm kịch bản"
            aria-label="Tìm kịch bản"
            class="w-full min-w-0 bg-transparent text-[13.5px] outline-none placeholder:text-[#7f8fa0] max-lg:text-base"
          />
        </label>
        <MoreMenu :items="listMenu" label="Thêm kịch bản" />
      </div>
      <div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        <ListRow
          v-if="draft && !draft.id"
          :title="draft.name"
          sub="Chưa lưu"
          sub-tone="wait"
          :icon="Bot"
          :on="layout.isDesktop"
          @click="phoneOpen = true"
        />
        <ListRow
          v-for="w in shown"
          :key="w.id"
          :title="w.name"
          :sub="useNote(w)"
          :icon="scriptLook(w).icon"
          :tone="scriptLook(w).tone"
          :on="layout.isDesktop && draft?.id === w.id"
          @click="openOne(w.id)"
        />
        <div v-if="!shown.length" class="px-3 py-8 text-center text-[13px] text-[#93a3b4]">
          <Loader2 v-if="!scripts.state && !scripts.error" class="mx-auto h-5 w-5 animate-spin" />
          <template v-else>
            {{
              scripts.error || (search ? 'Không có kịch bản nào khớp.' : 'Chưa có kịch bản nào.')
            }}
          </template>
        </div>
        <button type="button" class="pbtn mt-2 ml-1" @click="create">
          <FilePlus2 class="h-4 w-4" />
          Tạo kịch bản
        </button>
      </div>
      <div class="shrink-0 border-t border-black/25 p-2">
        <ListRow
          title="Bài đã bắt được"
          :sub="
            scripts.hitsToday
              ? `${scripts.hitsToday} bài mới hôm nay`
              : `${scripts.hits.length} bài`
          "
          :icon="Bookmark"
          tone="wait"
          :count="scripts.hitsToday"
          @click="hitsOpen = true"
        />
      </div>
    </aside>

    <!-- Kịch bản đang mở -->
    <div
      v-if="draft"
      class="min-w-0 flex-1 lg:flex"
      :class="
        phoneOpen
          ? 'max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:flex max-lg:bg-[#0e1621]'
          : 'hidden'
      "
    >
      <section class="flex min-w-0 flex-1 flex-col" :aria-label="draft.name">
        <header
          class="flex shrink-0 flex-wrap items-center gap-2 border-b border-black/30 bg-[#17212b] py-2.5 pr-2 pl-4 max-lg:pl-2"
        >
          <button
            type="button"
            class="icon-btn lg:hidden"
            aria-label="Về danh sách"
            @click="phoneOpen = false"
          >
            <ArrowLeft class="h-5 w-5" />
          </button>
          <div class="min-w-0 flex-1 lg:min-w-40">
            <ChipPop
              v-if="view === 'map' && layout.isDesktop"
              :label="draft.name"
              :icon="scriptLook(draft).icon"
            >
              <template #default="{ close }">
                <button
                  v-for="w in scripts.workflows"
                  :key="w.id"
                  type="button"
                  class="block w-full cursor-pointer truncate rounded-lg px-3 py-2 text-left hover:bg-white/8"
                  :class="w.id === draft.id ? 'font-semibold text-white' : ''"
                  @click="
                    close();
                    openOne(w.id);
                  "
                >
                  {{ w.name }}
                </button>
              </template>
            </ChipPop>
            <template v-else>
              <input
                v-if="naming"
                ref="nameBox"
                v-model="newName"
                type="text"
                maxlength="120"
                aria-label="Tên kịch bản"
                class="field !min-h-0 !py-1 font-bold"
                @keydown.enter.prevent="endNaming(true)"
                @keydown.esc.stop.prevent="endNaming(false)"
                @blur="endNaming(true)"
              />
              <h2 v-else class="text-[15.5px] leading-snug font-bold text-white">
                <button
                  type="button"
                  class="group flex max-w-full cursor-pointer items-center gap-2 text-left"
                  title="Bấm để đổi tên"
                  @click="startNaming"
                >
                  <span class="truncate">{{ draft.name }}</span>
                  <PencilLine class="h-3.5 w-3.5 shrink-0 text-[#93a3b4] group-hover:text-white" />
                </button>
              </h2>
              <p class="truncate text-[13px] text-[#93a3b4]">
                {{
                  scripts.dirty ? 'Đang sửa, chưa lưu' : draft.description || 'Bấm một bước để sửa'
                }}
              </p>
            </template>
          </div>
          <SegTabs
            v-model="view"
            :tabs="views"
            label="Cách xem kịch bản"
            fit
            class="shrink-0 max-lg:order-last max-lg:mr-0 max-lg:ml-1 max-lg:w-full"
          />
          <template v-if="scripts.dirty">
            <button
              type="button"
              class="icon-btn"
              title="Bỏ sửa đổi"
              aria-label="Bỏ sửa đổi"
              @click="undo"
            >
              <Undo2 class="h-4.5 w-4.5" />
            </button>
            <button type="button" class="pbtn is-main" :disabled="saving" @click="save">
              <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
              Lưu
            </button>
          </template>
          <button
            type="button"
            class="pbtn max-sm:hidden"
            title="Chạy một lượt trên hồ sơ đầu tiên đang chọn"
            :disabled="trying"
            @click="tryOut"
          >
            <Loader2 v-if="trying" class="h-4 w-4 animate-spin" />
            Chạy thử
          </button>
          <MoreMenu :items="scriptMenu" />
        </header>

        <!-- Đang chạy ở đâu -->
        <div v-if="runs.length" class="shrink-0 space-y-1 bg-[#132a22] px-4 py-2">
          <div v-for="r in runs" :key="r.runId" class="flex items-center gap-2.5 text-[13px]">
            <Loader2
              v-if="r.status !== 'waiting'"
              class="h-3.5 w-3.5 shrink-0 animate-spin text-[#5fd98a]"
            />
            <span class="min-w-0 flex-1 truncate">
              <strong class="text-white">{{ r.targetName }}</strong>
              {{ r.status === 'waiting' ? 'đang chờ tới lượt' : r.currentStep
              }}{{ r.hitsFound ? `, khớp ${r.hitsFound} bài` : '' }}
            </span>
            <button
              type="button"
              class="chip !h-7"
              :disabled="r.status === 'stopping'"
              @click="stop(r.runId)"
            >
              <Square class="h-3 w-3" />
              {{ r.status === 'waiting' ? 'Bỏ chờ' : 'Dừng' }}
            </button>
          </div>
        </div>

        <ScriptDiagram
          v-if="view === 'map'"
          :steps="draft.steps"
          :vars="draft.variables"
          :selected="selected"
          :running="running"
          :targets="targets.length"
          :last="draft.id ? scripts.lastRunOf(draft.id) : null"
          @select="selectOnMap"
        />
        <div v-else class="min-h-0 flex-1 overflow-y-auto px-3 py-4 lg:px-5">
          <ScriptSteps
            :steps="draft.steps"
            :vars="draft.variables"
            :selected="selected"
            :running="running"
            @select="(id) => (selected = selected === id && layout.isDesktop ? '' : id)"
            @add="(list) => addTo(list)"
          />
        </div>

        <!-- Điện thoại: thanh chạy ở chân trang -->
        <footer
          class="flex shrink-0 items-center gap-3 border-t border-black/30 bg-[#17212b] p-3 pb-[max(12px,env(safe-area-inset-bottom))] lg:hidden"
        >
          <button
            type="button"
            class="min-w-0 flex-1 cursor-pointer text-left"
            @click="runOpen = true"
          >
            <span class="block text-[13px] text-[#93a3b4]">Chạy trên</span>
            <span class="block truncate font-bold text-white">{{
              targets.length ? `${targets.length} hồ sơ, ${whenText}` : 'Chưa chọn hồ sơ'
            }}</span>
          </button>
          <button type="button" class="pbtn is-main !min-h-11 !px-6" @click="runOpen = true">
            <Play class="h-4 w-4" />
            Chạy
          </button>
        </footer>
      </section>

      <!-- Bên phải: bước đang chọn, hoặc chọn hồ sơ để chạy -->
      <aside
        class="hidden w-[270px] shrink-0 flex-col border-l border-black/30 bg-[#17212b] lg:flex xl:w-[290px]"
        :aria-label="spot ? 'Bước đang chọn' : 'Chạy kịch bản'"
      >
        <template v-if="spot">
          <header class="flex items-center gap-3 p-4 pr-2 pb-3">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-(--chat-main) text-white"
            >
              <component :is="kindOf(spot.step.type).icon" class="h-5 w-5" />
            </span>
            <div class="min-w-0 flex-1">
              <h3 class="truncate font-bold text-white">
                {{ stepTitle(spot.step, draft.variables) }}
              </h3>
              <p class="text-[13px] text-[#93a3b4]">Bước đang chọn</p>
            </div>
            <button type="button" class="icon-btn" aria-label="Đóng" @click="selected = ''">
              <X class="h-4.5 w-4.5" />
            </button>
          </header>
          <div class="min-h-0 flex-1 overflow-y-auto px-4 pb-5">
            <StepPanel
              :key="spot.step.id"
              :step="spot.step"
              :vars="draft.variables"
              @after="addTo(spot.list, spot.index + 1)"
              @copy="duplicate"
              @remove="removeStep"
            />
          </div>
        </template>
        <RunPanel
          v-else
          v-model:targets="targets"
          v-model:schedule="schedule"
          :workflow-id="draft.id"
          :before="ready"
        />
      </aside>
    </div>
    <div
      v-else
      class="hidden flex-1 flex-col items-center justify-center gap-3 text-[#93a3b4] lg:flex"
    >
      <Bot class="h-10 w-10 opacity-50" />
      Chọn một kịch bản ở bên trái, hoặc tạo cái mới.
    </div>

    <HitsPanel v-if="hitsOpen" @close="hitsOpen = false" />
  </div>

  <template v-if="draft">
    <PageDialog
      v-if="spot && !layout.isDesktop && phoneOpen && !adding"
      :title="stepTitle(spot.step, draft.variables)"
      :sub="kindOf(spot.step.type).name"
      @close="selected = ''"
    >
      <StepPanel
        :key="spot.step.id"
        :step="spot.step"
        :vars="draft.variables"
        @after="addTo(spot.list, spot.index + 1)"
        @copy="duplicate"
        @remove="removeStep"
      />
    </PageDialog>
    <PageDialog
      v-if="runOpen && !layout.isDesktop"
      title="Chạy kịch bản"
      :sub="draft.name"
      @close="runOpen = false"
    >
      <RunPanel
        v-model:targets="targets"
        v-model:schedule="schedule"
        class="-m-4"
        :workflow-id="draft.id"
        :before="ready"
        @done="runOpen = false"
      />
    </PageDialog>
    <StepPickDialog
      v-if="adding"
      :no-loop="adding.depth >= MAX_LOOP_DEPTH"
      @close="adding = null"
      @pick="insert"
    />
    <ScriptInfoDialog
      v-if="infoOpen"
      :name="draft.name"
      :description="draft.description"
      :vars="draft.variables"
      @close="infoOpen = false"
      @save="saveInfo"
    />
  </template>
</template>
