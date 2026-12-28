import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import type { CrmCustomerDoc, CrmReminderDoc, CrmTagDef } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { CRM_STAGES, crmPlatformOf, isStage, stageOf, type CrmTarget } from '@/utils/crmTarget';
import { playRingtone } from '@/utils/sound';

export const DEFAULT_CRM_TAGS: CrmTagDef[] = [
  { id: 'new', label: 'Khách mới', color: '#38bdf8' },
  { id: 'asking', label: 'Đang hỏi', color: '#f59e0b' },
  { id: 'closed', label: 'Đã chốt', color: '#10b981' },
  { id: 'vip', label: 'Khách VIP', color: '#a855f7' },
  { id: 'shipping', label: 'Chờ giao', color: '#f97316' },
  { id: 'blacklist', label: 'Bom hàng', color: '#ef4444' },
  { id: 'delivered', label: 'Đã giao', color: '#94a3b8' },
];

const PANEL_KEY = 'telehub_crm_panel';

export const CRM_TAG_PALETTE = [
  '#38bdf8',
  '#10b981',
  '#f59e0b',
  '#a855f7',
  '#f97316',
  '#ef4444',
  '#ec4899',
  '#14b8a6',
  '#6366f1',
  '#eab308',
];

export const useCrmStore = defineStore('crm', () => {
  const tags = ref<CrmTagDef[]>(DEFAULT_CRM_TAGS.map((t) => ({ ...t })));
  const customers = ref<Record<string, CrmCustomerDoc>>({});
  const reminders = ref<CrmReminderDoc[]>([]);
  const loading = ref(false);
  /** Cột hồ sơ khách cạnh khung chat, mở rồi thì chuyển khách vẫn mở */
  const panelOpen = ref(localStorage.getItem(PANEL_KEY) === '1');
  watch(panelOpen, (on) => localStorage.setItem(PANEL_KEY, on ? '1' : '0'));
  /** Lần tải bắt đầu trước khi mình vừa sửa thì kết quả đã cũ, bỏ đi */
  let revision = 0;

  let started = false;
  let refreshing = false;
  let pollTimer: number | null = null;
  let initialLoaded = false;
  const alertedDueIds = new Set<string>();

  const tagMap = computed<Record<string, CrmTagDef>>(() => {
    const map: Record<string, CrmTagDef> = {};
    for (const t of tags.value) map[t.id] = t;
    return map;
  });

  const dueReminders = computed<CrmReminderDoc[]>(() =>
    reminders.value.filter((r) => r.status === 'due').sort((a, b) => a.dueAt - b.dueAt)
  );

  const activeReminders = computed<CrmReminderDoc[]>(() =>
    reminders.value
      .filter((r) => r.status === 'due' || r.status === 'pending')
      .sort((a, b) => a.dueAt - b.dueAt)
  );

  const dueCount = computed(() => dueReminders.value.length);

  function getCustomer(convId: string): CrmCustomerDoc | null {
    return customers.value[convId] || null;
  }

  function getCustomerTags(convId: string): CrmTagDef[] {
    const cust = customers.value[convId];
    if (!cust || !cust.tags?.length) return [];
    const map = tagMap.value;
    const stage = stageOf(cust.tags);
    return [
      ...(stage ? [stage] : []),
      ...cust.tags.filter((id) => !isStage(id)).map((id) => map[id]),
    ].filter((t): t is CrmTagDef => Boolean(t));
  }

  function getConvReminders(convId: string): CrmReminderDoc[] {
    return reminders.value
      .filter((r) => r.convId === convId && r.status !== 'done')
      .sort((a, b) => a.dueAt - b.dueAt);
  }

  function getConvDueCount(convId: string): number {
    let n = 0;
    for (const r of reminders.value) {
      if (r.convId === convId && r.status === 'due') n++;
    }
    return n;
  }

  /** Chỉ đếm khách Telegram, vì chỉ hộp thư Telegram lọc theo nhãn */
  function countCustomersByTag(tagId: string, accountId?: string): number {
    let n = 0;
    for (const c of Object.values(customers.value)) {
      if (crmPlatformOf(c.convId) !== 'telegram') continue;
      if (accountId && accountId !== 'all' && c.accountId !== accountId) continue;
      if (c.tags.includes(tagId)) n++;
    }
    return n;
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
      pollTimer = window.setInterval(() => {
        if (!document.hidden) void refreshState(false);
      }, 15_000);
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  function stop(): void {
    started = false;
    initialLoaded = false;
    alertedDueIds.clear();
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  async function refreshState(showSpinner = false): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    if (showSpinner) loading.value = true;
    const started = revision;
    try {
      const res = await dispatchWorkerCommand<{
        tags?: CrmTagDef[];
        customers?: Record<string, CrmCustomerDoc>;
        reminders?: CrmReminderDoc[];
      }>('get_crm_state', {}, undefined, 8_000);

      if (started !== revision) return;
      if (Array.isArray(res.tags) && res.tags.length > 0) {
        tags.value = res.tags;
      }
      if (res.customers && typeof res.customers === 'object') {
        customers.value = res.customers;
      }
      if (Array.isArray(res.reminders)) {
        let hasNewlyDue = false;
        for (const r of res.reminders) {
          if (r.status === 'due' && !alertedDueIds.has(r.id)) {
            alertedDueIds.add(r.id);
            if (initialLoaded) hasNewlyDue = true;
          }
        }
        reminders.value = res.reminders;
        if (hasNewlyDue) {
          void playRingtone('tri_tone');
        }
      }
      initialLoaded = true;
    } catch {
      // Worker may briefly be offline; retain local cache
    } finally {
      refreshing = false;
      if (showSpinner) loading.value = false;
    }
  }

  async function upsertCustomer(
    payload: Partial<CrmCustomerDoc> & { convId: string }
  ): Promise<CrmCustomerDoc | null> {
    const res = await dispatchWorkerCommand<{
      customer: CrmCustomerDoc | null;
      deleted?: boolean;
    }>('upsert_crm_customer', { customer: payload }, undefined, 10_000);
    revision++;

    const next = { ...customers.value };
    if (res.customer) {
      next[payload.convId] = res.customer;
    } else {
      delete next[payload.convId];
    }
    customers.value = next;
    return res.customer;
  }

  /** Chỉ gửi ô vừa sửa, các ô khác worker giữ nguyên */
  async function patchCustomer(
    who: CrmTarget,
    patch: Partial<
      Pick<
        CrmCustomerDoc,
        'tags' | 'name' | 'username' | 'uid' | 'birthday' | 'phone' | 'address' | 'note'
      >
    >
  ): Promise<void> {
    const now = await upsertCustomer({
      convId: who.convId,
      accountId: who.accountId,
      chatId: who.chatId,
      chatTitle: who.chatTitle,
      chatUsername: who.chatUsername ?? null,
      chatType: who.chatType,
      ...patch,
    });
    // Gói cũ trên điện thoại bỏ qua các ô này mà không báo gì
    if ((['name', 'username', 'birthday'] as const).some((k) => patch[k] && !now?.[k])) {
      throw new Error('Cần cài gói mới trên điện thoại để lưu tên, username và ngày sinh.');
    }
  }

  async function toggleLabel(who: CrmTarget, tagId: string): Promise<void> {
    const now = customers.value[who.convId]?.tags || [];
    await patchCustomer(who, {
      tags: now.includes(tagId) ? now.filter((id) => id !== tagId) : [...now, tagId],
    });
  }

  /** Mỗi khách một bước, rỗng = bỏ khỏi các bước */
  async function setStage(who: CrmTarget, stageId: string): Promise<void> {
    const def = CRM_STAGES.find((s) => s.id === stageId);
    // Worker cũ chưa có bước Đã giao
    if (def && !tagMap.value[stageId]) await saveTags([...tags.value, def]);
    const labels = (customers.value[who.convId]?.tags || []).filter((id) => !isStage(id));
    await patchCustomer(who, { tags: stageId ? [stageId, ...labels] : labels });
  }

  async function saveTags(nextTags: CrmTagDef[]): Promise<CrmTagDef[]> {
    const res = await dispatchWorkerCommand<{ tags: CrmTagDef[] }>(
      'save_crm_tags',
      { tags: nextTags },
      undefined,
      10_000
    );
    revision++;
    if (Array.isArray(res.tags)) {
      tags.value = res.tags;
    }
    return tags.value;
  }

  async function createReminder(who: CrmTarget, dueAt: number, note = ''): Promise<CrmReminderDoc> {
    const res = await dispatchWorkerCommand<{ reminder: CrmReminderDoc }>(
      'create_crm_reminder',
      {
        convId: who.convId,
        accountId: who.accountId,
        accountNick: who.accountNick,
        chatId: who.chatId,
        chatTitle: who.chatTitle,
        chatUsername: who.chatUsername ?? null,
        chatType: who.chatType,
        note: note.trim() || `Nhắn lại ${who.chatTitle}`,
        dueAt,
      },
      who.accountId,
      10_000
    );
    revision++;
    if (res.reminder) {
      reminders.value = [res.reminder, ...reminders.value];
      if (res.reminder.status === 'due') {
        alertedDueIds.add(res.reminder.id);
      }
    }
    return res.reminder;
  }

  async function updateReminder(
    id: string,
    patch: Partial<Pick<CrmReminderDoc, 'status' | 'dueAt' | 'note'>>
  ): Promise<void> {
    const res = await dispatchWorkerCommand<{ reminder: CrmReminderDoc | null }>(
      'update_crm_reminder',
      { id, patch },
      undefined,
      10_000
    );
    revision++;
    if (res.reminder) {
      reminders.value = reminders.value.map((r) => (r.id === id ? res.reminder! : r));
      if (res.reminder.status !== 'due') {
        alertedDueIds.delete(id);
      }
    }
  }

  async function markReminderDone(id: string): Promise<void> {
    await updateReminder(id, { status: 'done' });
  }

  async function snoozeReminder(id: string, minutes: number): Promise<void> {
    await updateReminder(id, {
      dueAt: Date.now() + minutes * 60_000,
      status: 'pending',
    });
  }

  async function deleteReminder(id: string): Promise<void> {
    const prev = reminders.value;
    revision++;
    reminders.value = reminders.value.filter((r) => r.id !== id);
    try {
      await dispatchWorkerCommand('delete_crm_reminder', { id }, undefined, 10_000);
    } catch (err) {
      reminders.value = prev;
      throw err;
    }
  }

  return {
    tags,
    tagMap,
    customers,
    reminders,
    dueReminders,
    activeReminders,
    dueCount,
    loading,
    getCustomer,
    getCustomerTags,
    getConvReminders,
    getConvDueCount,
    countCustomersByTag,
    start,
    stop,
    refreshState,
    upsertCustomer,
    panelOpen,
    patchCustomer,
    toggleLabel,
    setStage,
    saveTags,
    createReminder,
    updateReminder,
    markReminderDone,
    snoozeReminder,
    deleteReminder,
  };
});
