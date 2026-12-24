import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { WorkerOutdatedError, WorkerUnreachableError } from '@/utils/facebookApi';
import { zaloApi, type ZaloAccount } from '@/utils/zaloApi';

const CHECK_ALL_GAP_MS = 3_000;

export const useZaloStore = defineStore('zalo', () => {
  const accounts = ref<ZaloAccount[]>([]);
  const loadState = ref<'idle' | 'loading' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  /** Khác null = đang kiểm tra lần lượt mọi nick */
  const checkAllProgress = ref<{ done: number; total: number } | null>(null);
  const liveCount = computed(() => accounts.value.filter((a) => a.status === 'live').length);
  /** Tăng khi đăng xuất, để việc đang chờ không ghi dữ liệu trở lại */
  let session = 0;

  async function load(): Promise<void> {
    const at = session;
    if (loadState.value !== 'ready') loadState.value = 'loading';
    try {
      const list = await zaloApi.list();
      if (at !== session) return;
      accounts.value = list;
      loadState.value = 'ready';
      loadError.value = '';
    } catch (err) {
      if (at !== session) return;
      loadState.value = err instanceof WorkerOutdatedError ? 'outdated' : 'error';
      loadError.value = (err as Error).message;
    }
  }

  function put(acc: ZaloAccount): void {
    const at = accounts.value.findIndex((a) => a.id === acc.id);
    if (at >= 0) accounts.value[at] = acc;
    else accounts.value.push(acc);
  }

  /** updated = nick này đã có sẵn, chỉ thay cookie */
  async function login(
    raw: string,
    note = '',
    id = ''
  ): Promise<{ name: string; updated: boolean }> {
    const at = session;
    const acc = await zaloApi.login(raw, note, id);
    const updated = accounts.value.some((a) => a.id === acc.id);
    if (at === session) put(acc);
    return { name: acc.name, updated };
  }

  async function check(id: string): Promise<ZaloAccount> {
    const at = session;
    const acc = await zaloApi.check(id);
    if (at === session) put(acc);
    return acc;
  }

  async function checkAll(): Promise<void> {
    if (checkAllProgress.value) return;
    const at = session;
    const ids = accounts.value.map((a) => a.id);
    checkAllProgress.value = { done: 0, total: ids.length };
    try {
      for (const [i, id] of ids.entries()) {
        if (i > 0) await new Promise((resolve) => window.setTimeout(resolve, CHECK_ALL_GAP_MS));
        if (at !== session) return;
        try {
          await check(id);
        } catch (err) {
          if (err instanceof WorkerUnreachableError || err instanceof WorkerOutdatedError)
            throw err;
          // Vừa kiểm tra xong hoặc vừa bị xóa: bỏ qua, sang nick sau
        }
        checkAllProgress.value = { done: i + 1, total: ids.length };
      }
    } finally {
      checkAllProgress.value = null;
    }
  }

  async function saveNote(id: string, note: string): Promise<void> {
    const at = session;
    const acc = await zaloApi.note(id, note);
    if (at === session) put(acc);
  }

  async function remove(id: string): Promise<void> {
    await zaloApi.remove(id);
    accounts.value = accounts.value.filter((a) => a.id !== id);
  }

  function stop(): void {
    session++;
    accounts.value = [];
    loadState.value = 'idle';
    loadError.value = '';
  }

  return {
    accounts,
    loadState,
    loadError,
    checkAllProgress,
    liveCount,
    load,
    put,
    login,
    check,
    checkAll,
    saveNote,
    remove,
    stop,
  };
});
