import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type {
  ActiveStoryItem,
  MediaAttachment,
  StoryAccountOverride,
  StoryBatchDoc,
  StoryCapabilityInfo,
  StoryContentMode,
  StoryPoolStrategy,
  StoryPrivacyMode,
  StoryScheduleDoc,
  StoryScriptItem,
  StoryViewerItem,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

export interface CreateStoryBatchPayload {
  name?: string;
  accountIds: string[];
  contentMode?: StoryContentMode;
  media?: MediaAttachment | null;
  mediaPool?: MediaAttachment[];
  poolStrategy?: StoryPoolStrategy;
  perAccountContent?: Record<string, StoryAccountOverride>;
  scriptItems?: StoryScriptItem[];
  scriptRotationMode?: 'round_robin' | 'random';
  captionHtml?: string;
  privacyMode?: StoryPrivacyMode;
  periodHours?: 6 | 12 | 24 | 48;
  pinned?: boolean;
  noforwards?: boolean;
  ctaUrl?: string | null;
  delayMinSec: number;
  delayMaxSec: number;
  shuffleAccounts?: boolean;
  autoStart?: boolean;
}

export const useStoriesStore = defineStore('stories', () => {
  const capabilities = ref<Record<string, StoryCapabilityInfo>>({});
  const batches = ref<StoryBatchDoc[]>([]);
  const schedules = ref<StoryScheduleDoc[]>([]);
  const activeStoriesByAccount = ref<Record<string, ActiveStoryItem[]>>({});
  const loading = ref(false);
  const checkingCapabilities = ref(false);

  let started = false;
  let refreshing = false;
  let pollTimer: number | null = null;

  const runningCount = computed(() => batches.value.filter((b) => b.status === 'running').length);

  function scheduleNextPoll() {
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!started || typeof window === 'undefined') return;
    const intervalMs = runningCount.value > 0 ? 2500 : 20_000;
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
        capabilities?: Record<string, StoryCapabilityInfo>;
        batches?: StoryBatchDoc[];
        schedules?: StoryScheduleDoc[];
        activeStoriesByAccount?: Record<string, ActiveStoryItem[]>;
      }>('get_stories_state', {}, undefined, 15_000);
      if (res.capabilities) capabilities.value = res.capabilities;
      if (Array.isArray(res.batches)) batches.value = res.batches;
      if (Array.isArray(res.schedules)) schedules.value = res.schedules;
      if (res.activeStoriesByAccount) activeStoriesByAccount.value = res.activeStoriesByAccount;
    } catch {
      // Worker temporarily offline
    } finally {
      refreshing = false;
      loading.value = false;
      scheduleNextPoll();
    }
  }

  async function checkCapabilities(accountIds?: string[]): Promise<void> {
    checkingCapabilities.value = true;
    try {
      const res = await dispatchWorkerCommand<{
        capabilities?: Record<string, StoryCapabilityInfo>;
      }>('check_stories_capability', { accountIds }, undefined, 45_000);
      if (res.capabilities) capabilities.value = res.capabilities;
    } finally {
      checkingCapabilities.value = false;
    }
  }

  async function createBatch(payload: CreateStoryBatchPayload): Promise<StoryBatchDoc> {
    const res = await dispatchWorkerCommand<{ batch: StoryBatchDoc }>(
      'create_story_batch',
      payload as unknown as Record<string, unknown>,
      undefined,
      20_000
    );
    await refreshState(false);
    return res.batch;
  }

  async function controlBatch(
    batchId: string,
    action: 'pause' | 'resume' | 'stop' | 'delete'
  ): Promise<void> {
    await dispatchWorkerCommand('control_story_batch', { batchId, action }, undefined, 15_000);
    await refreshState(false);
  }

  async function saveSchedule(
    payload: Partial<StoryScheduleDoc> & {
      name: string;
      accountIds: string[];
      media: MediaAttachment;
    }
  ): Promise<StoryScheduleDoc> {
    const res = await dispatchWorkerCommand<{ schedule: StoryScheduleDoc }>(
      'save_story_schedule',
      payload as unknown as Record<string, unknown>,
      undefined,
      15_000
    );
    await refreshState(false);
    return res.schedule;
  }

  async function deleteSchedule(scheduleId: string): Promise<void> {
    await dispatchWorkerCommand('delete_story_schedule', { scheduleId }, undefined, 15_000);
    await refreshState(false);
  }

  async function runScheduleNow(scheduleId: string): Promise<StoryBatchDoc> {
    const res = await dispatchWorkerCommand<{ batch: StoryBatchDoc }>(
      'run_story_schedule_now',
      { scheduleId },
      undefined,
      20_000
    );
    await refreshState(false);
    return res.batch;
  }

  async function fetchActiveStories(accountId: string): Promise<ActiveStoryItem[]> {
    const res = await dispatchWorkerCommand<{ stories: ActiveStoryItem[] }>(
      'fetch_account_stories',
      { accountId },
      accountId,
      25_000
    );
    const list = Array.isArray(res.stories) ? res.stories : [];
    activeStoriesByAccount.value = {
      ...activeStoriesByAccount.value,
      [accountId]: list,
    };
    return list;
  }

  async function deleteActiveStory(accountId: string, storyId: number): Promise<void> {
    await dispatchWorkerCommand(
      'delete_account_story',
      { accountId, storyIds: [storyId] },
      accountId,
      20_000
    );
    activeStoriesByAccount.value = {
      ...activeStoriesByAccount.value,
      [accountId]: (activeStoriesByAccount.value[accountId] || []).filter(
        (s) => s.storyId !== storyId
      ),
    };
  }

  async function togglePinStory(
    accountId: string,
    storyId: number,
    pinned: boolean
  ): Promise<void> {
    await dispatchWorkerCommand(
      'toggle_pin_story',
      { accountId, storyIds: [storyId], pinned },
      accountId,
      20_000
    );
    activeStoriesByAccount.value = {
      ...activeStoriesByAccount.value,
      [accountId]: (activeStoriesByAccount.value[accountId] || []).map((s) =>
        s.storyId === storyId ? { ...s, pinned } : s
      ),
    };
  }

  async function fetchViews(
    accountId: string,
    storyId: number
  ): Promise<{ viewers: StoryViewerItem[]; totalCount: number }> {
    const res = await dispatchWorkerCommand<{
      viewers: StoryViewerItem[];
      totalCount: number;
    }>('fetch_story_views', { accountId, storyId }, accountId, 25_000);
    return {
      viewers: Array.isArray(res.viewers) ? res.viewers : [],
      totalCount: Number(res.totalCount || 0),
    };
  }

  async function clearBatches(onlyFinished = true): Promise<number> {
    const res = await dispatchWorkerCommand<{ removed: number }>(
      'clear_story_batches',
      { onlyFinished },
      undefined,
      15_000
    );
    await refreshState(false);
    return Number(res.removed || 0);
  }

  return {
    capabilities,
    batches,
    schedules,
    activeStoriesByAccount,
    loading,
    checkingCapabilities,
    runningCount,
    start,
    stop,
    refreshState,
    checkCapabilities,
    createBatch,
    controlBatch,
    saveSchedule,
    deleteSchedule,
    runScheduleNow,
    fetchActiveStories,
    deleteActiveStory,
    togglePinStory,
    fetchViews,
    clearBatches,
  };
});
