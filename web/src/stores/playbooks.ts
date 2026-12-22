import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type {
  PlaybookRunDoc,
  PlaybookStepConfig,
  PlaybookStepDef,
  PlaybookTemplateDoc,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

export interface LaunchPlaybookPayload {
  templateId: string;
  accountIds: string[];
  accountStaggerMinSec: number;
  accountStaggerMaxSec: number;
  activeHourStart: number;
  activeHourEnd: number;
  shuffleAccounts?: boolean;
  startImmediately?: boolean;
}

export interface LaunchComposerPlaybookEntryPayload {
  accountId: string;
  templateId: string;
  stepConfig: PlaybookStepConfig;
  stepTitle?: string;
  executionMode?: 'auto' | 'manual';
}

export interface LaunchComposerPlaybookPayload {
  entries: LaunchComposerPlaybookEntryPayload[];
  accountStaggerMinSec?: number;
  accountStaggerMaxSec?: number;
  activeHourStart?: number;
  activeHourEnd?: number;
  shuffleAccounts?: boolean;
  startImmediately?: boolean;
}

export const usePlaybooksStore = defineStore('playbooks', () => {
  const templates = ref<PlaybookTemplateDoc[]>([]);
  const runs = ref<PlaybookRunDoc[]>([]);
  const loading = ref(false);

  let started = false;
  let refreshing = false;
  let pollTimer: number | null = null;

  const runningCount = computed(() => runs.value.filter((r) => r.status === 'running').length);
  const awaitingApprovalCount = computed(
    () => runs.value.filter((r) => r.status === 'awaiting_approval').length
  );
  const attentionCount = computed(() => awaitingApprovalCount.value || runningCount.value);

  function scheduleNextPoll() {
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!started || typeof window === 'undefined') return;
    const intervalMs = runningCount.value > 0 ? 3000 : 18_000;
    pollTimer = window.setTimeout(() => {
      if (!document.hidden) {
        void refreshState(false);
      } else {
        scheduleNextPoll();
      }
    }, intervalMs);
  }

  function handleVisibilityChange() {
    if (!document.hidden && started) {
      void refreshState(false);
    }
  }

  function start(): void {
    if (started) return;
    started = true;
    void refreshState(true);
    if (typeof window !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  function stop(): void {
    started = false;
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (typeof window !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  async function refreshState(showLoader = false): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    if (showLoader) loading.value = true;
    try {
      const res = await dispatchWorkerCommand<{
        templates?: PlaybookTemplateDoc[];
        runs?: PlaybookRunDoc[];
      }>('get_playbooks_state', {}, undefined, 15_000);
      if (Array.isArray(res.templates)) templates.value = res.templates;
      if (Array.isArray(res.runs)) runs.value = res.runs;
    } catch {
      // Worker temporarily offline
    } finally {
      refreshing = false;
      loading.value = false;
      scheduleNextPoll();
    }
  }

  async function saveTemplate(
    payload: Partial<PlaybookTemplateDoc> & { name: string; steps: PlaybookStepDef[] }
  ): Promise<PlaybookTemplateDoc> {
    const res = await dispatchWorkerCommand<{ template: PlaybookTemplateDoc }>(
      'save_playbook_template',
      payload as unknown as Record<string, unknown>,
      undefined,
      15_000
    );
    await refreshState(false);
    return res.template;
  }

  async function deleteTemplate(templateId: string): Promise<void> {
    await dispatchWorkerCommand('delete_playbook_template', { templateId }, undefined, 15_000);
    await refreshState(false);
  }

  async function resetBuiltInPresets(): Promise<void> {
    await dispatchWorkerCommand('reset_builtin_playbooks', {}, undefined, 15_000);
    await refreshState(false);
  }

  async function launchRuns(payload: LaunchPlaybookPayload): Promise<PlaybookRunDoc[]> {
    const res = await dispatchWorkerCommand<{ runs: PlaybookRunDoc[] }>(
      'launch_playbook_runs',
      payload as unknown as Record<string, unknown>,
      undefined,
      20_000
    );
    await refreshState(false);
    return res.runs || [];
  }

  async function launchComposerPlaybook(
    payload: LaunchComposerPlaybookPayload
  ): Promise<PlaybookRunDoc[]> {
    const res = await dispatchWorkerCommand<{ runs: PlaybookRunDoc[] }>(
      'launch_composer_playbook',
      payload as unknown as Record<string, unknown>,
      undefined,
      20_000
    );
    await refreshState(false);
    return res.runs || [];
  }

  async function controlRun(
    runId: string,
    action:
      | 'approve_step'
      | 'run_step_now'
      | 'skip_step'
      | 'retry_step'
      | 'jump_to_step'
      | 'toggle_sop_check'
      | 'pause'
      | 'resume'
      | 'cancel'
      | 'delete',
    opts?: { stepIndex?: number; checkIndex?: number }
  ): Promise<void> {
    await dispatchWorkerCommand(
      'control_playbook_run',
      {
        runId,
        action,
        ...(opts?.stepIndex !== undefined ? { stepIndex: opts.stepIndex } : {}),
        ...(opts?.checkIndex !== undefined ? { checkIndex: opts.checkIndex } : {}),
      },
      undefined,
      60_000
    );
    await refreshState(false);
  }

  async function updateRunStep(
    runId: string,
    stepIndex: number,
    stepPatch: Partial<PlaybookStepDef>,
    runImmediately = false
  ): Promise<void> {
    await dispatchWorkerCommand(
      'update_playbook_run_step',
      { runId, stepIndex, stepPatch, runImmediately },
      undefined,
      60_000
    );
    await refreshState(false);
  }

  async function bulkControlRuns(
    action: 'approve_all_waiting' | 'pause_all' | 'resume_all',
    opts?: { staggerMinSec?: number; staggerMaxSec?: number }
  ): Promise<number> {
    const res = await dispatchWorkerCommand<{ affected: number }>(
      'bulk_control_playbook_runs',
      {
        action,
        ...(opts?.staggerMinSec !== undefined ? { staggerMinSec: opts.staggerMinSec } : {}),
        ...(opts?.staggerMaxSec !== undefined ? { staggerMaxSec: opts.staggerMaxSec } : {}),
      },
      undefined,
      20_000
    );
    await refreshState(false);
    return Number(res.affected || 0);
  }

  async function clearRuns(onlyFinished = true): Promise<number> {
    const res = await dispatchWorkerCommand<{ removed: number }>(
      'clear_playbook_runs',
      { onlyFinished },
      undefined,
      15_000
    );
    await refreshState(false);
    return Number(res.removed || 0);
  }

  return {
    templates,
    runs,
    loading,
    runningCount,
    awaitingApprovalCount,
    attentionCount,
    start,
    stop,
    refreshState,
    saveTemplate,
    deleteTemplate,
    resetBuiltInPresets,
    launchRuns,
    launchComposerPlaybook,
    controlRun,
    updateRunStep,
    bulkControlRuns,
    clearRuns,
  };
});
