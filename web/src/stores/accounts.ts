import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '@/config/firebase';
import type {
  AccountDoc,
  DialogDoc,
  NativeScheduledItem,
  WorkerHeartbeatDoc,
} from '@/types';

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
  const dialogsByAccount = ref<Record<string, DialogDoc[]>>({});
  const nativeScheduledByAccount = ref<Record<string, NativeScheduledItem[]>>({});

  let unsubAccounts: Unsubscribe | null = null;
  let unsubHeartbeat: Unsubscribe | null = null;
  let unsubUiSettings: Unsubscribe | null = null;
  const dialogUnsubs = new Map<string, Unsubscribe>();
  const nativeUnsubs = new Map<string, Unsubscribe>();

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
    if (!hb.online || !hb.lastHeartbeatAt) return false;
    return Date.now() - hb.lastHeartbeatAt < 260_000;
  });

  const onlineAccounts = computed(() =>
    accounts.value.filter((a) => a.status === 'online')
  );

  function start(): void {
    if (!unsubAccounts) {
      unsubAccounts = onSnapshot(
        query(collection(db, 'accounts'), orderBy('nick', 'asc')),
        (snap) => {
          accounts.value = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AccountDoc, 'id'>),
          }));
        }
      );
    }

    if (!unsubHeartbeat) {
      unsubHeartbeat = onSnapshot(doc(db, 'system', 'worker'), (snap) => {
        if (snap.exists()) {
          workerHeartbeat.value = snap.data() as WorkerHeartbeatDoc;
        }
      });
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
    unsubAccounts?.();
    unsubAccounts = null;
    unsubHeartbeat?.();
    unsubHeartbeat = null;
    unsubUiSettings?.();
    unsubUiSettings = null;
    for (const u of dialogUnsubs.values()) u();
    dialogUnsubs.clear();
    for (const u of nativeUnsubs.values()) u();
    nativeUnsubs.clear();
  }

  function watchDialogs(accountId: string): void {
    if (!accountId || dialogUnsubs.has(accountId)) return;
    const unsub = onSnapshot(
      collection(db, 'accounts', accountId, 'dialogs'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<DialogDoc, 'id'>),
          }))
          .sort((a, b) => a.title.localeCompare(b.title));
        dialogsByAccount.value = {
          ...dialogsByAccount.value,
          [accountId]: list,
        };
      }
    );
    dialogUnsubs.set(accountId, unsub);
  }

  function watchAllDialogs(): void {
    for (const acc of accounts.value) {
      watchDialogs(acc.id);
    }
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
    await updateDoc(doc(db, 'accounts', accountId, 'dialogs', dialogId), {
      watchInbox,
      updatedAt: Date.now(),
    });
  }

  async function updateDialogTags(
    accountId: string,
    dialogId: string,
    tags: string[]
  ): Promise<void> {
    await updateDoc(doc(db, 'accounts', accountId, 'dialogs', dialogId), {
      tags,
      updatedAt: Date.now(),
    });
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

  return {
    accounts,
    orderedAccounts,
    accountOrder,
    onlineAccounts,
    workerHeartbeat,
    isWorkerOnline,
    dialogsByAccount,
    nativeScheduledByAccount,
    start,
    stop,
    watchDialogs,
    watchAllDialogs,
    watchNativeScheduled,
    toggleDialogWatchInbox,
    updateDialogTags,
    saveAccountOrder,
    getAccountById,
  };
});
