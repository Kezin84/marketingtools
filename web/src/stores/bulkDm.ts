import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { BulkDmCampaignDoc, BulkDmMessageVariant } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { useCrmStore } from '@/stores/crm';

export interface CreateBulkDmPayload {
  name?: string;
  mode: 'single' | 'multi';
  ownerAccountId: string;
  accountIds: string[];
  variants: BulkDmMessageVariant[];
  variantStrategy?: 'round_robin' | 'random';
  delayMinSec: number;
  delayMaxSec: number;
  maxPerAccount: number;
  simulateTyping: boolean;
  skipExistingInbox: boolean;
  skipPreviouslySent: boolean;
  skipBlacklist: boolean;
  autoCrmTagIds: string[];
  recipients: Array<{
    rawInput: string;
    username: string;
    customName?: string | null;
    /** Khách chọn từ hồ sơ hoặc cuộc trò chuyện: chỉ nick này nhắn */
    accountId?: string;
    chatId?: string;
  }>;
  autoStart?: boolean;
  startAt?: number;
  /** Giới hạn mỗi lượt tính cả khi gửi bằng một nick */
  capEach?: boolean;
  skipDays?: number;
}

export const useBulkDmStore = defineStore('bulkDm', () => {
  const campaigns = ref<BulkDmCampaignDoc[]>([]);
  const sentHistoryCount = ref(0);
  const loading = ref(false);
  /** Gói trên điện thoại: từ bản 2 mới có hẹn giờ, gửi thử, đếm khách trả lời */
  const version = ref(2);

  let started = false;
  let refreshing = false;
  let pollTimer: number | null = null;
  let lastTotalSentCount = -1;

  const runningCampaigns = computed(() =>
    campaigns.value.filter((c) => c.status === 'running')
  );

  const runningCount = computed(() => runningCampaigns.value.length);

  const runningCountByAccount = computed<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const c of campaigns.value) {
      if (c.status !== 'running') continue;
      for (const accId of c.accountIds || []) {
        map[accId] = (map[accId] || 0) + 1;
      }
    }
    return map;
  });

  const statsByAccount = computed<
    Record<string, { running: number; sent: number; failed: number; pending: number; campaigns: number }>
  >(() => {
    const map: Record<
      string,
      { running: number; sent: number; failed: number; pending: number; campaigns: number }
    > = {};
    for (const c of campaigns.value) {
      const ownerKeys =
        c.mode === 'single' ? [c.ownerAccountId] : Array.from(new Set(c.accountIds || []));
      for (const accId of ownerKeys) {
        if (!accId || accId === '__multi__') continue;
        if (!map[accId]) {
          map[accId] = { running: 0, sent: 0, failed: 0, pending: 0, campaigns: 0 };
        }
        map[accId].campaigns += 1;
        if (c.status === 'running') map[accId].running += 1;
        for (const r of c.recipients || []) {
          if (c.mode === 'multi' && r.sentAccountId && r.sentAccountId !== accId) continue;
          if (r.status === 'sent') map[accId].sent += 1;
          else if (r.status === 'failed') map[accId].failed += 1;
          else if (r.status === 'pending' || r.status === 'sending') map[accId].pending += 1;
        }
      }
    }
    return map;
  });

  function getCampaignsForScope(scopeId: string): BulkDmCampaignDoc[] {
    if (!scopeId || scopeId === '__multi__' || scopeId === 'all') {
      return campaigns.value;
    }
    return campaigns.value.filter(
      (c) => c.ownerAccountId === scopeId || (c.accountIds || []).includes(scopeId)
    );
  }

  function scheduleNextPoll() {
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!started || typeof window === 'undefined') return;
    const intervalMs = runningCount.value > 0 ? 2500 : 18_000;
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

  async function refreshState(showSpinner = false): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    if (showSpinner) loading.value = true;
    try {
      const res = await dispatchWorkerCommand<{
        campaigns?: BulkDmCampaignDoc[];
        sentHistoryCount?: number;
        version?: number;
      }>('get_bulk_dm_state', {}, undefined, 15_000);

      const list = Array.isArray(res.campaigns) ? res.campaigns : [];
      campaigns.value = list;
      version.value = res.version || 1;
      sentHistoryCount.value = Number(res.sentHistoryCount || 0);

      let totalSent = 0;
      for (const c of list) {
        for (const r of c.recipients || []) {
          if (r.status === 'sent') totalSent++;
        }
      }
      if (lastTotalSentCount >= 0 && totalSent > lastTotalSentCount) {
        // Refresh CRM store silently so newly auto-tagged DM recipients appear right away
        void useCrmStore().refreshState(false);
      }
      lastTotalSentCount = totalSent;
    } catch {
      // Worker temporarily offline — keep last known UI state silently
    } finally {
      refreshing = false;
      loading.value = false;
      scheduleNextPoll();
    }
  }

  function upsertLocalCampaign(camp: BulkDmCampaignDoc) {
    const idx = campaigns.value.findIndex((c) => c.id === camp.id);
    if (idx >= 0) {
      campaigns.value[idx] = camp;
    } else {
      campaigns.value.unshift(camp);
    }
    scheduleNextPoll();
  }

  async function createCampaign(payload: CreateBulkDmPayload): Promise<BulkDmCampaignDoc> {
    const res = await dispatchWorkerCommand<{ campaign: BulkDmCampaignDoc }>(
      'create_bulk_dm_campaign',
      { campaign: payload },
      payload.accountIds[0],
      25_000
    );
    if (res.campaign) {
      upsertLocalCampaign(res.campaign);
    }
    return res.campaign;
  }

  async function controlCampaign(params: {
    campaignId: string;
    action: 'start' | 'pause' | 'resume' | 'stop' | 'retry_failed' | 'delete';
    reassignAccountIds?: string[];
    recipientIds?: string[];
  }): Promise<BulkDmCampaignDoc | null> {
    const res = await dispatchWorkerCommand<{
      campaign?: BulkDmCampaignDoc | null;
      deleted?: boolean;
    }>('control_bulk_dm_campaign', params, undefined, 20_000);

    if (params.action === 'delete' || res.deleted) {
      campaigns.value = campaigns.value.filter((c) => c.id !== params.campaignId);
      scheduleNextPoll();
      return null;
    }
    if (res.campaign) {
      upsertLocalCampaign(res.campaign);
      return res.campaign;
    }
    await refreshState(false);
    return campaigns.value.find((c) => c.id === params.campaignId) || null;
  }

  /** Ai đã được nhắn hàng loạt và lúc nào, theo mã người và theo @tên viết thường */
  const readSent = async (): Promise<Record<string, number>> =>
    (await dispatchWorkerCommand<{ sent?: Record<string, number> }>('get_bulk_dm_sent', {}, undefined, 20_000))
      .sent || {};
  /** Gửi vào Tin đã lưu của nick đó */
  const sendTest = (input: {
    accountId: string;
    variant: BulkDmMessageVariant;
    name: string;
    username: string;
  }): Promise<unknown> => dispatchWorkerCommand('test_bulk_dm', input, input.accountId, 60_000);

  async function clearHistory(params: {
    accountId?: string;
    onlyFinished?: boolean;
    clearSentRecords?: boolean;
  }): Promise<{ removedCampaigns: number; clearedSentRecords: number }> {
    const res = await dispatchWorkerCommand<{
      removedCampaigns: number;
      clearedSentRecords: number;
    }>('clear_bulk_dm_history', params, undefined, 15_000);
    await refreshState(false);
    return res;
  }

  return {
    campaigns,
    sentHistoryCount,
    loading,
    version,
    readSent,
    sendTest,
    runningCampaigns,
    runningCount,
    runningCountByAccount,
    statsByAccount,
    getCampaignsForScope,
    start,
    stop,
    refreshState,
    createCampaign,
    controlCampaign,
    clearHistory,
  };
});
