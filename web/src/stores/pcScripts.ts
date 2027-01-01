import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import {
  pcWorkflowApi,
  PcWorkflowOutdatedError,
  type PcRunRecord,
  type PcWorkflowDefinition,
  type PcWorkflowState,
  type PcWorkflowStep,
} from '@/utils/pcWorkflowApi';
import { isToday } from '@/utils/pcProfile';
import { isBox, isFork } from '@/utils/pcStepKinds';

/** Bản nháp đang sửa, giữ lại khi sang trang khác. `id` trống là kịch bản mới chưa lưu. */
export interface ScriptDraft {
  id: string;
  name: string;
  description: string;
  variables: Record<string, string>;
  steps: PcWorkflowStep[];
}
/** Bước Nếu luôn có đủ hai ngả, bước lặp luôn có danh sách bên trong */
function fillBoxes(list: PcWorkflowStep[]): void {
  for (const s of list) {
    if (isBox(s.type)) fillBoxes((s.steps ||= []));
    if (isFork(s.type)) fillBoxes((s.other ||= []));
  }
}
function draftOf(w: PcWorkflowDefinition): ScriptDraft {
  const draft = JSON.parse(
    JSON.stringify({
      id: w.id,
      name: w.name,
      description: w.description,
      variables: w.variables,
      steps: w.steps,
    })
  ) as ScriptDraft;
  fillBoxes(draft.steps);
  return draft;
}

/** Kịch bản trên máy tính: danh sách, lượt đang chạy, lượt đã chạy, bài bắt được. */
export const usePcScriptsStore = defineStore('pcScripts', () => {
  const browser = usePcBrowserStore();
  const state = ref<PcWorkflowState | null>(null);
  const error = ref('');
  const outdated = ref(false);

  const workflows = computed(() => state.value?.workflows || []);
  const hits = computed(() => state.value?.hits || []);
  const activeRuns = computed(() => state.value?.activeRuns || []);
  const history = computed(() => state.value?.history || []);
  const alert = computed(() => state.value?.alertConfig || null);
  const hitsToday = computed(() => hits.value.filter((h) => isToday(h.foundAt)).length);

  const byId = (id: string) => workflows.value.find((w) => w.id === id);
  const usersOf = (id: string) =>
    browser.profiles.filter((p) => p.scripts.some((s) => s.workflowId === id));
  const runsOf = (id: string) => activeRuns.value.filter((r) => r.workflowId === id);
  /** Lượt vừa chạy xong gần nhất của một kịch bản */
  const lastRunOf = (id: string): PcRunRecord | null =>
    history.value.reduce<PcRunRecord | null>(
      (best, r) => (r.workflowId === id && (!best || r.endedAt > best.endedAt) ? r : best),
      null
    );

  /** Trang khác nhờ mở đúng một bước để sửa */
  const focusStep = ref('');

  // ---- Bản nháp ----
  const draft = ref<ScriptDraft | null>(null);
  const saved = ref('');
  const dirty = computed(() => Boolean(draft.value) && JSON.stringify(draft.value) !== saved.value);
  function openDraft(next: ScriptDraft | null, unsaved = false): void {
    draft.value = next;
    saved.value = unsaved ? '' : JSON.stringify(next);
  }
  const openScript = (id: string): void => {
    const w = byId(id);
    openDraft(w ? draftOf(w) : null);
  };
  // Kịch bản đổi ở nơi khác thì lấy bản mới, trừ khi đang sửa dở
  watch(
    () => {
      const w = draft.value?.id ? byId(draft.value.id) : null;
      return w ? w.updatedAt : 0;
    },
    () => {
      if (draft.value?.id && !dirty.value) openScript(draft.value.id);
    }
  );
  async function saveDraft(): Promise<void> {
    const d = draft.value;
    if (!d) return;
    const { id, ...body } = d;
    const res = id
      ? await pcWorkflowApi.update(browser.conn, id, body)
      : await pcWorkflowApi.create(browser.conn, body);
    openDraft(draftOf(res.workflow));
    await refresh(false);
  }

  /** Đổi tên là lưu luôn, các sửa đổi khác đang dở vẫn để nguyên */
  async function rename(name: string): Promise<void> {
    const d = draft.value;
    if (!d || !name || name === d.name) return;
    const old = d.name;
    d.name = name;
    if (!d.id) return;
    try {
      await pcWorkflowApi.update(browser.conn, d.id, { name });
    } catch (err) {
      d.name = old;
      throw err;
    }
    if (draft.value?.id === d.id)
      saved.value = JSON.stringify({ ...(JSON.parse(saved.value) as ScriptDraft), name });
    await refresh(false);
  }

  let timer = 0;
  let inFlight = false;

  async function refresh(silent = true): Promise<void> {
    if (inFlight && silent) return;
    inFlight = true;
    try {
      state.value = await pcWorkflowApi.getState(browser.conn);
      outdated.value = false;
      error.value = '';
    } catch (err) {
      outdated.value = err instanceof PcWorkflowOutdatedError;
      error.value = (err as Error).message || 'Không tải được danh sách kịch bản';
    } finally {
      inFlight = false;
    }
  }

  let viewing = false;
  function setViewing(on: boolean): void {
    window.clearInterval(timer);
    viewing = false;
    if (!on) return;
    if (browser.status === 'online') void refresh();
    viewing = true;
    timer = window.setInterval(() => {
      if (!document.hidden && browser.status === 'online') void refresh();
    }, 3_000);
  }
  // Đang chạy từng bước thì phải thấy kết quả ngay
  const stepping = computed(() => activeRuns.value.some((r) => r.debug));
  let quick = 0;
  watch(stepping, (on) => {
    window.clearInterval(quick);
    if (on)
      quick = window.setInterval(() => viewing && !document.hidden && void refresh(), 600);
  });

  /** Làm một việc trên máy tính rồi tải lại cả hai phần */
  async function act<T>(job: () => Promise<T>): Promise<T> {
    const res = await job();
    await Promise.all([refresh(false), browser.refresh(true)]);
    return res;
  }

  const run = (
    id: string,
    profileIds: string[],
    opts: { debug?: boolean; startRow?: number } = {}
  ) => act(() => pcWorkflowApi.run(browser.conn, id, profileIds, opts));
  const stop = (runId?: string) => act(() => pcWorkflowApi.stopRuns(browser.conn, runId));

  /** Chạy hết các kịch bản đang bật của những hồ sơ này */
  async function runOwn(
    profileIds: string[]
  ): Promise<{ started: number; skipped: string[]; none: number }> {
    const groups = new Map<string, string[]>();
    let none = 0;
    for (const p of browser.profiles.filter((x) => profileIds.includes(x.id))) {
      const on = p.scripts.filter((s) => s.enabled);
      if (!on.length) none += 1;
      for (const s of on) groups.set(s.workflowId, [...(groups.get(s.workflowId) || []), p.id]);
    }
    let started = 0;
    const skipped = new Set<string>();
    for (const [id, ids] of groups) {
      const res = await pcWorkflowApi.run(browser.conn, id, ids);
      started += res.started;
      res.skipped.forEach((x) => skipped.add(x));
    }
    await Promise.all([refresh(false), browser.refresh(true)]);
    return { started, skipped: [...skipped], none };
  }

  return {
    state,
    error,
    outdated,
    workflows,
    hits,
    hitsToday,
    activeRuns,
    history,
    alert,
    byId,
    usersOf,
    runsOf,
    lastRunOf,
    refresh,
    setViewing,
    act,
    run,
    runOwn,
    stop,
    focusStep,
    draft,
    dirty,
    openDraft,
    openScript,
    saveDraft,
    rename,
  };
});
