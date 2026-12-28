import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { doc, onSnapshot, setDoc, type Unsubscribe } from 'firebase/firestore';
import { db } from '@/config/firebase';
import type {
  IgnoredSender,
  KeywordHitDoc,
  KeywordMonitorAccountRule,
  KeywordMonitorSettingsDoc,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

export const DEFAULT_MONITOR_BOT_TOKEN = '';
export const DEFAULT_MONITOR_BOT_USERNAME = 'customerKWbot';

export function createDefaultAccountMonitorRule(): KeywordMonitorAccountRule {
  return {
    enabled: false,
    scopeMode: 'selected_groups',
    selectedChatIds: [],
    keywords: [],
    excludeKeywords: [],
    useGlobalKeywords: true,
    skipArchived: true,
    skipBots: true,
    skipOwnMessages: true,
  };
}

export function createDefaultMonitorSettings(): KeywordMonitorSettingsDoc {
  return {
    enabled: true,
    globalKeywords: [],
    globalExcludeKeywords: [],
    ignoredSenders: [],
    dedupeAcrossAccounts: true,
    botAlertEnabled: true,
    botToken: DEFAULT_MONITOR_BOT_TOKEN,
    botChatId: '',
    maxHitsStored: 500,
    byAccount: {},
    updatedAt: 0,
  };
}

function cleanKeywords(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of arr) {
    const kw = String(raw || '').trim();
    if (!kw) continue;
    const key = kw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kw);
  }
  return out;
}

/** Giữ 1000 người mới thêm gần nhất, mỗi người một dòng */
function cleanSenders(arr: unknown): IgnoredSender[] {
  if (!Array.isArray(arr)) return [];
  const byId = new Map<string, IgnoredSender>();
  for (const raw of arr as Array<Partial<IgnoredSender> | null>) {
    const id = String(raw?.id || '').trim();
    if (id) byId.set(id, { id, name: String(raw?.name || '').trim() || id });
  }
  return [...byId.values()].slice(-1000);
}

export function normalizeAccountMonitorRule(
  raw?: Partial<KeywordMonitorAccountRule> | null
): KeywordMonitorAccountRule {
  const base = createDefaultAccountMonitorRule();
  if (!raw) return base;
  return {
    enabled: raw.enabled === true,
    scopeMode: raw.scopeMode === 'all_groups' ? 'all_groups' : 'selected_groups',
    selectedChatIds: Array.isArray(raw.selectedChatIds)
      ? Array.from(new Set(raw.selectedChatIds.map((x) => String(x).trim()).filter(Boolean)))
      : [],
    keywords: cleanKeywords(raw.keywords),
    excludeKeywords: cleanKeywords(raw.excludeKeywords),
    useGlobalKeywords: raw.useGlobalKeywords !== false,
    skipArchived: raw.skipArchived !== false,
    skipBots: raw.skipBots !== false,
    skipOwnMessages: raw.skipOwnMessages !== false,
  };
}

export function normalizeMonitorSettings(
  raw?: Partial<KeywordMonitorSettingsDoc> | null
): KeywordMonitorSettingsDoc {
  const base = createDefaultMonitorSettings();
  if (!raw) return base;
  const byAccount: Record<string, KeywordMonitorAccountRule> = {};
  if (raw.byAccount && typeof raw.byAccount === 'object') {
    for (const [accId, rule] of Object.entries(raw.byAccount)) {
      byAccount[accId] = normalizeAccountMonitorRule(rule);
    }
  }
  return {
    enabled: raw.enabled !== false,
    globalKeywords: cleanKeywords(raw.globalKeywords),
    globalExcludeKeywords: cleanKeywords(raw.globalExcludeKeywords),
    ignoredSenders: cleanSenders(raw.ignoredSenders),
    dedupeAcrossAccounts: raw.dedupeAcrossAccounts !== false,
    botAlertEnabled: raw.botAlertEnabled !== false,
    botToken:
      typeof raw.botToken === 'string' && raw.botToken.trim()
        ? raw.botToken.trim()
        : DEFAULT_MONITOR_BOT_TOKEN,
    botChatId: typeof raw.botChatId === 'string' ? raw.botChatId.trim() : '',
    maxHitsStored: Math.max(50, Math.min(2000, Number(raw.maxHitsStored || 500))),
    byAccount,
    updatedAt: Number(raw.updatedAt || 0),
  };
}

export interface DetectedBotChatItem {
  id: string;
  title: string;
  username: string | null;
  type: string;
}

export interface DetectedBotInfo {
  id: number;
  name: string;
  username: string | null;
}

export const useMonitorStore = defineStore('monitor', () => {
  const settings = ref<KeywordMonitorSettingsDoc>(createDefaultMonitorSettings());
  const hits = ref<KeywordHitDoc[]>([]);
  const loading = ref(false);
  const lastFetchedAt = ref<number>(0);

  let unsubSettings: Unsubscribe | null = null;
  let pollTimer: number | null = null;
  let hasFirestoreSettings = false;
  let started = false;
  let refreshing = false;

  /** Điện thoại chạy gói cũ chưa biết danh sách bỏ qua: giữ danh sách đang có, đừng để mất */
  function fromPhone(raw: Partial<KeywordMonitorSettingsDoc>): KeywordMonitorSettingsDoc {
    return normalizeMonitorSettings({
      ...raw,
      ignoredSenders: raw.ignoredSenders || settings.value.ignoredSenders,
    });
  }
  const unreadCount = computed(() => hits.value.filter((h) => !h.read).length);

  const unreadByAccount = computed<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const h of hits.value) {
      if (!h.read) {
        map[h.accountId] = (map[h.accountId] || 0) + 1;
      }
    }
    return map;
  });

  function handleVisibilityChange() {
    if (!document.hidden && started) {
      void refreshState(false);
    }
  }

  function start(): void {
    if (started) return;
    started = true;

    if (!unsubSettings) {
      unsubSettings = onSnapshot(
        doc(db, 'settings', 'keyword_monitor'),
        (snap) => {
          if (snap.exists()) {
            hasFirestoreSettings = true;
            settings.value = normalizeMonitorSettings(
              snap.data() as Partial<KeywordMonitorSettingsDoc>
            );
          }
        },
        () => {
          // Ignore Firestore permission/quota issues; Worker state remains authoritative
        }
      );
    }

    void refreshState(true);

    if (typeof window !== 'undefined') {
      pollTimer = window.setInterval(() => {
        if (!document.hidden) {
          void refreshState(false);
        }
      }, 8_000);
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  function stop(): void {
    started = false;
    hasFirestoreSettings = false;
    unsubSettings?.();
    unsubSettings = null;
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
    try {
      const res = await dispatchWorkerCommand<{
        settings?: Partial<KeywordMonitorSettingsDoc>;
        hits?: KeywordHitDoc[];
        unreadCount?: number;
      }>('get_keyword_monitor_state', {}, undefined, 8_000);

      if (res.settings) {
        const normalized = fromPhone(res.settings);
        if (
          !hasFirestoreSettings ||
          (normalized.updatedAt || 0) >= (settings.value.updatedAt || 0)
        ) {
          settings.value = normalized;
        }
      }
      if (Array.isArray(res.hits)) {
        const ignored = new Set(settings.value.ignoredSenders.map((s) => s.id));
        hits.value = res.hits.filter((h) => !h.senderId || !ignored.has(h.senderId));
      }
      lastFetchedAt.value = Date.now();
    } catch {
      // Worker may briefly be offline; keep last cached hits
    } finally {
      refreshing = false;
      if (showSpinner) loading.value = false;
    }
  }

  async function saveSettings(next: KeywordMonitorSettingsDoc): Promise<KeywordMonitorSettingsDoc> {
    const payload = normalizeMonitorSettings({
      ...next,
      updatedAt: Date.now(),
    });
    settings.value = payload;

    const results = await Promise.allSettled([
      dispatchWorkerCommand<{ settings?: KeywordMonitorSettingsDoc }>(
        'update_keyword_monitor_settings',
        { settings: payload },
        undefined,
        10_000
      ),
      setDoc(doc(db, 'settings', 'keyword_monitor'), payload, { merge: true }),
    ]);

    const workerRes = results[0];
    const firestoreRes = results[1];
    if (workerRes.status === 'rejected' && firestoreRes.status === 'rejected') {
      throw new Error(
        (workerRes.reason as Error)?.message || 'Không thể lưu cấu hình lọc từ khoá.'
      );
    }
    if (workerRes.status === 'fulfilled' && workerRes.value?.settings) {
      settings.value = fromPhone(workerRes.value.settings);
    }
    return settings.value;
  }

  async function deleteHits(params: {
    ids?: string[];
    accountId?: string;
    clearAll?: boolean;
  }): Promise<{ deleted: number; remaining: number }> {
    const prev = hits.value;
    if (params.clearAll) {
      hits.value = [];
    } else if (params.accountId && (!params.ids || params.ids.length === 0)) {
      hits.value = hits.value.filter((h) => h.accountId !== params.accountId);
    } else if (params.ids && params.ids.length > 0) {
      const idSet = new Set(params.ids);
      hits.value = hits.value.filter((h) => !idSet.has(h.id));
    }

    try {
      return await dispatchWorkerCommand<{ deleted: number; remaining: number }>(
        'delete_keyword_hits',
        params,
        undefined,
        10_000
      );
    } catch (err) {
      hits.value = prev;
      throw err;
    }
  }

  async function markRead(params: { ids?: string[]; all?: boolean }): Promise<void> {
    if (params.all) {
      hits.value = hits.value.map((h) => (h.read ? h : { ...h, read: true }));
    } else if (params.ids && params.ids.length > 0) {
      const idSet = new Set(params.ids);
      hits.value = hits.value.map((h) => (idSet.has(h.id) && !h.read ? { ...h, read: true } : h));
    }

    try {
      await dispatchWorkerCommand('mark_keyword_hits_read', params, undefined, 8_000);
    } catch {
      // Ignore transient network errors
    }
  }

  async function detectBotChats(botToken: string): Promise<{
    bot: DetectedBotInfo | null;
    chats: DetectedBotChatItem[];
  }> {
    return await dispatchWorkerCommand<{
      bot: DetectedBotInfo | null;
      chats: DetectedBotChatItem[];
    }>('detect_monitor_bot_chats', { botToken }, undefined, 15_000);
  }

  async function testBotAlert(botToken: string, botChatId: string): Promise<void> {
    await dispatchWorkerCommand(
      'test_monitor_bot_alert',
      { botToken, botChatId },
      undefined,
      15_000
    );
  }

  return {
    settings,
    hits,
    unreadCount,
    unreadByAccount,
    loading,
    lastFetchedAt,
    start,
    stop,
    refreshState,
    saveSettings,
    deleteHits,
    markRead,
    detectBotChats,
    testBotAlert,
  };
});
