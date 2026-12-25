import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  facebookApi,
  WorkerOutdatedError,
  WorkerUnreachableError,
  type FacebookPersonalAccount,
  type FacebookPersonalAuthMethod,
  type FacebookPersonalProxyInput,
  type FacebookPersonalProxyTestResult,
} from '@/utils/facebookApi';

const CHECK_ALL_GAP_MS = 3_000;
const REFRESH_MS = 60_000;

export const useFacebookPersonalStore = defineStore('facebookPersonal', () => {
  const accounts = ref<FacebookPersonalAccount[]>([]);
  const loadState = ref<'idle' | 'loading' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const avatarVersion = ref(1);
  /** Khác null = đang kiểm tra tất cả nick */
  const checkAllProgress = ref<{ done: number; total: number } | null>(null);
  let timer: number | null = null;

  const liveCount = computed(() => accounts.value.filter((a) => a.status === 'live').length);
  const checkpointCount = computed(
    () => accounts.value.filter((a) => a.status === 'checkpoint').length
  );
  const expiredCount = computed(
    () => accounts.value.filter((a) => a.status === 'expired' || a.status === 'error').length
  );
  const directIpCount = computed(() => accounts.value.filter((a) => !a.proxyEnabled).length);

  async function load(silent = false): Promise<void> {
    if (!silent && loadState.value !== 'ready') loadState.value = 'loading';
    try {
      accounts.value = await facebookApi.personalList();
      loadState.value = 'ready';
      loadError.value = '';
    } catch (err) {
      if (silent && loadState.value === 'ready') return;
      if (err instanceof WorkerOutdatedError) {
        loadState.value = 'outdated';
        loadError.value = err.message;
      } else {
        loadState.value = 'error';
        loadError.value = (err as Error).message;
      }
    }
  }

  async function testProxy(
    proxy: string | FacebookPersonalProxyInput,
    accountId?: string
  ): Promise<FacebookPersonalProxyTestResult> {
    return facebookApi.personalTestProxy(proxy, accountId);
  }

  async function login(input: {
    mode: FacebookPersonalAuthMethod;
    cookie?: string;
    token?: string;
    note?: string;
    userAgent?: string;
    proxy?: string | FacebookPersonalProxyInput | null;
    accountId?: string;
  }): Promise<{ account: FacebookPersonalAccount; updated: boolean }> {
    const res = await facebookApi.personalLogin(input);
    accounts.value = res.accounts;
    loadState.value = 'ready';
    loadError.value = '';
    avatarVersion.value++;
    return { account: res.account, updated: res.updated };
  }

  /** Nick vừa vào bằng mã QR đã được worker lưu, chỉ cần tải lại danh sách */
  async function refreshAfterLogin(): Promise<void> {
    await load(true);
    avatarVersion.value++;
  }

  async function check(id: string): Promise<FacebookPersonalAccount> {
    const res = await facebookApi.personalCheck(id);
    accounts.value = res.accounts;
    avatarVersion.value++;
    return res.account;
  }

  /** true = quản lý, false = không quản lý, undefined = chưa kiểm tra */
  const managesPage = (nickId: string, pageId: string): boolean | undefined =>
    accounts.value.find((a) => a.id === nickId)?.pageRoles?.[pageId]?.manages;

  /** Trang đang được kiểm tra xem nick nào quản lý */
  const roleCheck = ref<{ pageId: string; done: number; total: number } | null>(null);
  /** Thử lần lượt từng nick, trả về các nick chưa rõ kết quả kèm lý do */
  async function checkPageRoles(pageId: string): Promise<Array<{ id: string; error: string }>> {
    if (roleCheck.value) return [];
    const ids = accounts.value.filter((a) => a.hasCookie).map((a) => a.id);
    const failed: Array<{ id: string; error: string }> = [];
    roleCheck.value = { pageId, done: 0, total: ids.length };
    try {
      for (const [i, id] of ids.entries()) {
        if (i > 0) await new Promise((resolve) => window.setTimeout(resolve, CHECK_ALL_GAP_MS));
        if (loadState.value === 'idle') break; // stop() đã chạy
        try {
          accounts.value = await facebookApi.checkPageRole(id, pageId);
        } catch (err) {
          if (err instanceof WorkerUnreachableError || err instanceof WorkerOutdatedError) throw err;
          failed.push({ id, error: (err as Error).message });
        }
        roleCheck.value = { pageId, done: i + 1, total: ids.length };
      }
    } finally {
      roleCheck.value = null;
    }
    return failed;
  }

  /** Mỗi nick một yêu cầu riêng: gộp chung thì nhiều nick sẽ quá thời gian chờ của Cloudflare */
  async function checkAll(): Promise<{ checked: number; skipped: number }> {
    if (checkAllProgress.value) return { checked: 0, skipped: 0 };
    const loggedOut = () => loadState.value === 'idle'; // stop() đã chạy
    const ids = accounts.value.map((a) => a.id);
    let checked = 0;
    let skipped = 0;
    checkAllProgress.value = { done: 0, total: ids.length };
    try {
      for (const [i, id] of ids.entries()) {
        if (i > 0) await new Promise((resolve) => window.setTimeout(resolve, CHECK_ALL_GAP_MS));
        if (loggedOut()) break;
        try {
          const res = await facebookApi.personalCheck(id);
          if (loggedOut()) break;
          accounts.value = res.accounts;
          checked++;
        } catch (err) {
          if (err instanceof WorkerUnreachableError || err instanceof WorkerOutdatedError) throw err;
          skipped++; // vừa kiểm tra xong hoặc vừa bị xoá
        }
        checkAllProgress.value = { done: i + 1, total: ids.length };
      }
    } finally {
      checkAllProgress.value = null;
      avatarVersion.value++;
    }
    return { checked, skipped };
  }

  async function updateMeta(
    id: string,
    patch: {
      note?: string;
      userAgent?: string;
      proxy?: string | FacebookPersonalProxyInput | null;
      clearCookie?: boolean;
      clearToken?: boolean;
    }
  ): Promise<FacebookPersonalAccount> {
    const res = await facebookApi.personalUpdate(id, patch);
    accounts.value = res.accounts;
    return res.account;
  }

  async function remove(id: string): Promise<void> {
    const res = await facebookApi.personalDelete(id);
    accounts.value = res.accounts;
  }

  /** Để số nick đang chạy trên menu luôn đúng */
  function start(): void {
    if (timer) return;
    void load(true);
    timer = window.setInterval(() => {
      if (!document.hidden && !checkAllProgress.value) void load(true);
    }, REFRESH_MS);
  }

  function stop(): void {
    if (timer) window.clearInterval(timer);
    timer = null;
    accounts.value = [];
    loadState.value = 'idle';
    loadError.value = '';
  }

  return {
    accounts,
    loadState,
    loadError,
    avatarVersion,
    checkAllProgress,
    managesPage,
    roleCheck,
    checkPageRoles,
    liveCount,
    checkpointCount,
    expiredCount,
    directIpCount,
    load,
    testProxy,
    login,
    refreshAfterLogin,
    check,
    checkAll,
    updateMeta,
    remove,
    start,
    stop,
  };
});
