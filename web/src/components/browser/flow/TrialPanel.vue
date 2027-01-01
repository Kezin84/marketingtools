<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Crosshair, Loader2, RotateCcw, SkipForward } from 'lucide-vue-next';
import FlowImage from '@/components/browser/flow/FlowImage.vue';
import StepPanel from '@/components/browser/StepPanel.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcFlowStore } from '@/stores/pcFlow';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import { pcFlowApi } from '@/utils/pcFlowApi';
import { findStep, flatSteps, spotName, stepTitle } from '@/utils/pcSteps';
import type { PcTarget, PcWorkflowRun } from '@/utils/pcWorkflowApi';

/** Chạy từng bước: máy đang thấy trang nào, đang nhớ những gì, bước hỏng thì sửa rồi làm lại. */
const props = defineProps<{ run: PcWorkflowRun }>();
const browser = usePcBrowserStore();
const scripts = usePcScriptsStore();
const flow = usePcFlowStore();
const toast = useToastStore();

const debug = computed(() => props.run.debug!);
const draft = computed(() => scripts.draft!);
const waiting = computed(() => Boolean(debug.value.nextId));
const current = computed(() => findStep(draft.value.steps, debug.value.nextId)?.step || null);

// ---- Ảnh trang lúc này, lấy mỗi khi máy dừng lại chờ ----
const image = ref('');
let asked = 0;
async function look(): Promise<void> {
  const mine = ++asked;
  const view = await pcFlowApi.pickStart(browser.conn, { runId: props.run.runId }).then(
    (r) => r.view,
    () => null
  );
  if (!view) return;
  void pcFlowApi.pickEnd(browser.conn, view.id).catch(() => undefined);
  if (mine === asked) image.value = view.image;
}
watch(
  () => [debug.value.nextId, debug.value.error, props.run.stepsDone],
  () => waiting.value && void look(),
  { immediate: true }
);
onBeforeUnmount(() => (asked += 1));

/** Bước vừa làm xong có chỉ chỗ trên trang, để chỉ lại khi nó lấy nhầm */
const last = ref('');
watch(
  () => debug.value.nextId,
  (_, old) => old && (last.value = old)
);
const lastStep = computed(() => {
  const s = flatSteps(draft.value.steps).find((x) => x.step.id === last.value)?.step;
  return s && debug.value.notes[s.id]?.ok && spotName(s.params) ? s : null;
});
/** Sang dòng mới rồi thì không quay lại làm bước của dòng trước được, chỗ mới dùng cho dòng này */
const canRedo = computed(() => {
  const old = findStep(draft.value.steps, last.value);
  const next = findStep(draft.value.steps, debug.value.nextId);
  return Boolean(old && next && old.list === next.list && old.index < next.index);
});

const busy = ref(false);
async function control(action: 'redo' | 'skip', id = ''): Promise<void> {
  const step = id ? findStep(draft.value.steps, id)?.step : undefined;
  busy.value = true;
  try {
    await pcFlowApi.control(
      browser.conn,
      props.run.runId,
      action,
      step ? JSON.parse(JSON.stringify(step)) : undefined
    );
    await scripts.refresh(false);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function repoint(): Promise<void> {
  const s = lastStep.value;
  if (!s) return;
  const target = await flow.askSpot({
    title: `Chỉ lại cho bước ${stepTitle(s, draft.value.variables)}`,
    stepId: s.id,
    exact: !['click', 'type_text', 'check_box', 'select_option', 'hold_click'].includes(s.type),
  });
  if (!target) return;
  s.params.target = target as PcTarget;
  await control('redo', s.id);
}
</script>

<template>
  <div class="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
    <section>
      <h3 class="mb-2.5 flex items-center gap-2 font-bold text-white">
        Máy đang thấy
        <Loader2 v-if="!waiting" class="h-4 w-4 animate-spin text-[#5fd98a]" />
      </h3>
      <FlowImage v-if="image" :src="image" label="Trang máy đang mở" />
      <div
        v-else
        class="flex h-32 items-center justify-center rounded-xl bg-[#0e1621] text-[#a9b8c7]"
      >
        Trình duyệt đang mở
      </div>
    </section>

    <section v-if="debug.error && current" class="rounded-2xl bg-[#3b2023] p-3.5">
      <h3 class="font-bold text-white">{{ stepTitle(current, draft.variables) }}</h3>
      <p class="mt-1 mb-3.5 break-words text-[#ffb4a8]">{{ debug.error }}</p>
      <StepPanel
        :key="current.id"
        :step="current"
        :steps="draft.steps"
        :vars="draft.variables"
        plain
      />
      <div class="mt-4 flex gap-2">
        <button
          type="button"
          class="pbtn is-main flex-1"
          :disabled="busy"
          @click="control('redo', current.id)"
        >
          <RotateCcw class="h-4 w-4" />
          Làm lại
        </button>
        <button type="button" class="pbtn" :disabled="busy" @click="control('skip')">
          <SkipForward class="h-4 w-4" />
          Bỏ qua
        </button>
      </div>
    </section>

    <section v-if="debug.values.length">
      <h3 class="mb-1.5 font-bold text-white">Đang nhớ</h3>
      <dl class="divide-y divide-white/8">
        <div v-for="v in debug.values" :key="v.name" class="flex gap-3 py-2.5">
          <dt class="w-[38%] shrink-0 break-words text-[#a9b8c7]">{{ v.name }}</dt>
          <dd class="min-w-0 flex-1">
            <FlowImage
              v-if="v.img"
              :path="`runs/${run.runId}/img/${v.img}`"
              :label="v.name"
              class="max-h-24"
            />
            <span v-else class="line-clamp-3 font-semibold break-words text-white">{{
              v.text || 'Trống'
            }}</span>
          </dd>
        </div>
      </dl>
    </section>

    <section
      v-if="lastStep && waiting && !debug.error"
      class="flex items-center gap-3 rounded-2xl bg-[#0e1621] p-3.5"
    >
      <span class="min-w-0 flex-1">
        <span class="block font-bold text-white">Bước vừa rồi lấy nhầm chỗ?</span>
        <span class="block text-[13px] text-[#a9b8c7]">{{
          canRedo ? 'Chỉ chỗ khác rồi làm lại bước đó' : 'Chỉ chỗ khác để dòng này lấy cho đúng'
        }}</span>
      </span>
      <button type="button" class="pbtn" :disabled="busy" @click="repoint">
        <Crosshair class="h-4 w-4" />
        Chỉ lại
      </button>
    </section>
  </div>
</template>
