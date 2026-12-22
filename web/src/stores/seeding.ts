import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type {
  SeedingActionMode,
  SeedingCampaignDoc,
  SeedingCommentStrategy,
  SeedingReactionStrategy,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

export interface CreateSeedingPayload {
  name?: string;
  linkUrl: string;
  inviteLink?: string;
  accountIds: string[];
  actionMode: SeedingActionMode;
  reactionEmojis?: string[];
  reactionStrategy?: SeedingReactionStrategy;
  comments?: string[];
  commentStrategy?: SeedingCommentStrategy;
  autoJoin?: boolean;
  simulateTyping?: boolean;
  delayMinSec: number;
  delayMaxSec: number;
  shuffleAccounts?: boolean;
  autoStart?: boolean;
}

export const useSeedingStore = defineStore('seeding', () => {
  const campaigns = ref<SeedingCampaignDoc[]>([]);
  const loading = ref(false);

  let started = false;
  let refreshing = false;
  let pollTimer: number | null = null;

  const runningCount = computed(() =>
    campaigns.value.filter((c) => c.status === 'running').length
  );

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
      const res = await dispatchWorkerCommand<{ campaigns?: SeedingCampaignDoc[] }>(
        'get_seeding_state',
        {},
        undefined,
        15_000
      );
      if (Array.isArray(res.campaigns)) campaigns.value = res.campaigns;
    } catch {
      // Worker temporarily offline
    } finally {
      refreshing = false;
      loading.value = false;
      scheduleNextPoll();
    }
  }

  async function createCampaign(payload: CreateSeedingPayload): Promise<SeedingCampaignDoc> {
    const res = await dispatchWorkerCommand<{ campaign: SeedingCampaignDoc }>(
      'create_seeding_campaign',
      payload as unknown as Record<string, unknown>,
      undefined,
      20_000
    );
    await refreshState(false);
    return res.campaign;
  }

  async function controlCampaign(
    campaignId: string,
    action: 'pause' | 'resume' | 'stop' | 'delete'
  ): Promise<void> {
    await dispatchWorkerCommand(
      'control_seeding_campaign',
      { campaignId, action },
      undefined,
      15_000
    );
    await refreshState(false);
  }

  async function clearHistory(onlyFinished = true): Promise<number> {
    const res = await dispatchWorkerCommand<{ removed: number }>(
      'clear_seeding_history',
      { onlyFinished },
      undefined,
      15_000
    );
    await refreshState(false);
    return Number(res.removed || 0);
  }

  return {
    campaigns,
    loading,
    runningCount,
    start,
    stop,
    refreshState,
    createCampaign,
    controlCampaign,
    clearHistory,
  };
});
