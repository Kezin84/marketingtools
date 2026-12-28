import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, getWorkerBaseUrl } from '@/config/firebase';
import type {
  AccountDoc,
  DialogDoc,
  NativeScheduledItem,
  WorkerHeartbeatDoc,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { bookDialogs, bookMode, openTelegramBook, type BookMode } from '@/utils/telegramBook';

const ACCOUNT_ORDER_KEY = 'telehub_account_order';

function readCachedOrder(): string[] {
  try {
    const raw = localStorage.getItem(ACCOUNT_ORDER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export const useAccountsStore = defineStore('accounts', () => {
  const accounts = ref<AccountDoc[]>([]);
  const accountOrder = ref<string[]>(readCachedOrder());
  const workerHeartbeat = ref<WorkerHeartbeatDoc>({ online: false });
  const workerHealthOnline = ref(false);
  /** Đã hỏi worker ít nhất một lần, trước đó chưa biết đang chạy hay không */
  const workerChecked = ref(false);
  const firestoreQuotaExceeded = ref(false);
  const nowTick = ref(Date.now());
  const dialogsByAccount = ref<Record<string, DialogDoc[]>>({});
  const nativeScheduledByAccount = ref<Record<string, NativeScheduledItem[]>>({});

  let unsubAccounts: Unsubscribe | null = null;
  let unsubHeartbeat: Unsubscribe | null = null;
  let unsubUiSettings: Unsubscribe | null = null;
  let healthPollTimer: number | null = null;
  /** Các nick đang có trang cần danh sách nhóm */
  const dialogsWanted = new Set<string>();
  const dialogUnsubs = new Map<string, Unsubscribe>();
  let closeBook: (() => void) | null = null;
  const nativeUnsubs = new Map<string, Unsubscribe>();

  function handleFirestoreError(err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const msg = err instanceof Error ? err.message : String(err || '');
    if (
      code === 'resource-exhausted' ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.includes('Quota exceeded')
    ) {
      firestoreQuotaExceeded.value = true;
    }
  }

  async function probeWorkerHealth() {
    nowTick.value = Date.now();
    try {
      const controller = new AbortController();
      const t = window.setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${getWorkerBaseUrl()}/api/health`, {
        signal: controller.signal,
      });
      window.clearTimeout(t);
      if (!res.ok) {
        workerHealthOnline.value = false;
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        workerOnline?: boolean;
        firestoreQuotaExceeded?: boolean;
      };
      workerHealthOnline.value = Boolean(data.ok && data.workerOnline !== false);
      if (data.firestoreQuotaExceeded || bookMode.value === 'direct') {
        firestoreQuotaExceeded.value = Boolean(data.firestoreQuotaExceeded);
      }
    } catch {
      workerHealthOnline.value = false;
    } finally {
      workerChecked.value = true;
    }
  }

  const orderedAccounts = computed(() => {
    if (accountOrder.value.length === 0) return accounts.value;
    const rank = new Map<string, number>();
    accountOrder.value.forEach((id, idx) => rank.set(id, idx));
    return [...accounts.value].sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b.id) ? rank.get(b.id)! : Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.nick.localeCompare(b.nick);
    });
  });

  const isWorkerOnline = computed(() => {
    const hb = workerHeartbeat.value;
    const heartbeatFresh = Boolean(
      hb.online && hb.lastHeartbeatAt && nowTick.value - hb.lastHeartbeatAt < 260_000
    );
    return heartbeatFresh || workerHealthOnline.value;
  });

  const onlineAccounts = computed(() =>
    accounts.value.filter((a) => a.status === 'online')
  );

  /** Bản dự phòng trên Firebase, chỉ đọc khi không gọi được điện thoại */
  function startReserve(): void {
    if (!unsubAccounts) {
      unsubAccounts = onSnapshot(
        query(collection(db, 'accounts'), orderBy('nick', 'asc')),
        (snap) => {
          if (!snap.metadata.fromCache) {
            firestoreQuotaExceeded.value = false;
          }
          accounts.value = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AccountDoc, 'id'>),
          }));
        },
        handleFirestoreError
      );
    }

    if (!unsubHeartbeat) {
      unsubHeartbeat = onSnapshot(
        doc(db, 'system', 'worker'),
        (snap) => {
          if (snap.exists()) {
            workerHeartbeat.value = snap.data() as WorkerHeartbeatDoc;
            nowTick.value = Date.now();
          }
        },
        handleFirestoreError
      );
    }
    for (const id of dialogsWanted) listenDialogs(id);
  }

  function stopReserve(): void {
    unsubAccounts?.();
    unsubAccounts = null;
    unsubHeartbeat?.();
    unsubHeartbeat = null;
    for (const u of dialogUnsubs.values()) u();
    dialogUnsubs.clear();
  }

  function onBookMode(mode: BookMode): void {
    if (mode === 'reserve') startReserve();
    else stopReserve();
  }

  function start(): void {
    closeBook ??= openTelegramBook({
      onMode: onBookMode,
      onAccounts: (list) => {
        accounts.value = [...list].sort((a, b) => a.nick.localeCompare(b.nick));
      },
      onDialogs: (ids) => {
        for (const id of ids.length ? ids : dialogsWanted) {
          if (dialogsWanted.has(id)) void loadDialogs(id);
        }
      },
    });

    if (!healthPollTimer) {
      void probeWorkerHealth();
      healthPollTimer = window.setInterval(() => {
        void probeWorkerHealth();
      }, 30_000);
    }

    if (!unsubUiSettings) {
      unsubUiSettings = onSnapshot(doc(db, 'settings', 'ui'), (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (Array.isArray(data.accountOrder)) {
            accountOrder.value = data.accountOrder.map(String);
            localStorage.setItem(ACCOUNT_ORDER_KEY, JSON.stringify(accountOrder.value));
          }
        }
      });
    }
  }

  function stop(): void {
    closeBook?.();
    closeBook = null;
    stopReserve();
    unsubUiSettings?.();
    unsubUiSettings = null;
    if (healthPollTimer) {
      window.clearInterval(healthPollTimer);
      healthPollTimer = null;
    }
    dialogsWanted.clear();
    for (const u of nativeUnsubs.values()) u();
    nativeUnsubs.clear();
  }

  function showDialogs(accountId: string, list: DialogDoc[]): void {
    dialogsByAccount.value = {
      ...dialogsByAccount.value,
      [accountId]: [...list].sort((a, b) => (a.title || '').localeCompare(b.title || '')),
    };
  }

  async function loadDialogs(accountId: string): Promise<void> {
    try {
      showDialogs(accountId, await bookDialogs(accountId));
    } catch (err) {
      console.warn('[Nick] Chưa tải được danh sách nhóm:', (err as Error).message);
      // Mở lại trang thì hỏi lại
      dialogsWanted.delete(accountId);
    }
  }

  function listenDialogs(accountId: string): void {
    if (dialogUnsubs.has(accountId)) return;
    const unsub = onSnapshot(collection(db, 'accounts', accountId, 'dialogs'), (snap) =>
      showDialogs(
        accountId,
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DialogDoc, 'id'>) }))
      )
    );
    dialogUnsubs.set(accountId, unsub);
  }

  function watchDialogs(accountId: string): void {
    if (!accountId || dialogsWanted.has(accountId)) return;
    dialogsWanted.add(accountId);
    if (bookMode.value === 'direct') void loadDialogs(accountId);
    else if (bookMode.value === 'reserve') listenDialogs(accountId);
  }

  function watchNativeScheduled(accountId: string): void {
    if (!accountId || nativeUnsubs.has(accountId)) return;
    const unsub = onSnapshot(
      collection(db, 'accounts', accountId, 'native_scheduled'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<NativeScheduledItem, 'id'>),
          }))
          .sort((a, b) => a.scheduleDate - b.scheduleDate);
        nativeScheduledByAccount.value = {
          ...nativeScheduledByAccount.value,
          [accountId]: list,
        };
      }
    );
    nativeUnsubs.set(accountId, unsub);
  }

  async function toggleDialogWatchInbox(
    accountId: string,
    dialogId: string,
    watchInbox: boolean
  ): Promise<void> {
    await dispatchWorkerCommand('set_watch_inbox', { chatId: dialogId, watchInbox }, accountId);
  }

  async function saveAccountOrder(orderedIds: string[]): Promise<void> {
    accountOrder.value = [...orderedIds];
    localStorage.setItem(ACCOUNT_ORDER_KEY, JSON.stringify(accountOrder.value));
    await setDoc(
      doc(db, 'settings', 'ui'),
      { accountOrder: accountOrder.value, updatedAt: Date.now() },
      { merge: true }
    );
  }

  function getAccountById(accountId: string): AccountDoc | undefined {
    return accounts.value.find((a) => a.id === accountId);
  }

  function patchAccountLocal(accountId: string, patch: Partial<AccountDoc>): void {
    accounts.value = accounts.value.map((a) =>
      a.id === accountId ? { ...a, ...patch } : a
    );
  }

  return {
    accounts,
    orderedAccounts,
    accountOrder,
    onlineAccounts,
    workerHeartbeat,
    workerHealthOnline,
    firestoreQuotaExceeded,
    workerChecked,
    isWorkerOnline,
    handleFirestoreError,
    dialogsByAccount,
    nativeScheduledByAccount,
    start,
    stop,
    watchDialogs,
    watchNativeScheduled,
    toggleDialogWatchInbox,
    saveAccountOrder,
    getAccountById,
    patchAccountLocal,
  };
});
