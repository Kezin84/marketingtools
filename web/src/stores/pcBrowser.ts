import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { useSharedPcStore } from '@/stores/sharedPc';
import {
  loadPcBrowserConn,
  pcBrowserApi,
  PcBrowserAuthError,
  PcBrowserOfflineError,
  savePcBrowserConn,
  type PcBrowserConnectionConfig,
  type PcBrowserProfile,
  type PcBrowserState,
  type PcProxyInput,
  type PcProxyType,
  type PcSchedule,
  type PcSurfSettings,
} from '@/utils/pcBrowserApi';

/** Đang ngồi ngay ở máy tính */
const isHere = (url: string): boolean => /^https?:\/\/(127\.0\.0\.1|localhost)\b/i.test(url);

/** Bản của chương trình trên PC có gắn kịch bản vào hồ sơ */
const SCRIPTS_VERSION = 3;
/** Bản điều khiển được hồ sơ từ thiết bị khác */
const REMOTE_VERSION = 4;
/** Bản điều khiển được cả máy tính */
const DESKTOP_VERSION = 5;
const SHOT_VERSION = 6;
/** Bản hỏi mã PIN khi vào điều khiển */
const PIN_VERSION = 7;
/** Bản cho xem hình, chụp, gửi tệp ngay trên trang và có hai cách tắt máy */
const PEEK_VERSION = 8;
/** Bản xem được mọi màn hình cùng lúc */
const ALL_VERSION = 9;

export type PcConnectionStatus = 'idle' | 'online' | 'needs_token' | 'offline';

export const usePcBrowserStore = defineStore('pcBrowser', () => {
  const shared = useSharedPcStore();
  const conn = ref<PcBrowserConnectionConfig>(loadPcBrowserConn());
  const status = ref<PcConnectionStatus>('idle');
  const state = ref<PcBrowserState | null>(null);
  const error = ref('');
  const loading = ref(false);
  const viewing = ref(false);

  let timer = 0;
  let inFlight = false;

  const profiles = computed(() => state.value?.profiles || []);
  const proxies = computed(() => state.value?.proxies || []);
  const groups = computed(() => {
    const raw = state.value?.groups;
    if (raw && raw.length > 0) return raw;
    const set = new Set<string>(['Facebook']);
    for (const p of profiles.value) {
      if (p.group) set.add(p.group);
    }
    return [...set];
  });
  const settings = computed(() => state.value?.settings || null);
  const logs = computed(() => state.value?.logs || []);
  /** Đang ở thiết bị khác, nối vào máy tính qua Tailscale */
  const fromAfar = computed(() => !isHere(conn.value.url));
  const activeCount = computed(() => state.value?.runner.activeCount || 0);
  const manualCount = computed(() => state.value?.runner.manualCount || 0);
  const queuedCount = computed(() => state.value?.runner.queuedIds.length || 0);
  const paused = computed(() => Boolean(state.value?.runner.paused));
  const isBusy = computed(() => activeCount.value > 0 || queuedCount.value > 0);
  /** Chương trình trên PC còn bản cũ, cần khởi động lại */
  const outdated = computed(() => Boolean(state.value && state.value.version < SCRIPTS_VERSION));
  const canRemote = computed(() => (state.value?.version || 0) >= REMOTE_VERSION);
  const canDesktop = computed(() => (state.value?.version || 0) >= DESKTOP_VERSION);
  const canShot = computed(() => (state.value?.version || 0) >= SHOT_VERSION);
  const canPin = computed(() => (state.value?.version || 0) >= PIN_VERSION);
  const canPeek = computed(() => (state.value?.version || 0) >= PEEK_VERSION);
  const canAll = computed(() => (state.value?.version || 0) >= ALL_VERSION);
  /** Hồ sơ đang mở để điều khiển, trống là không */
  const remoteId = ref('');
  const readyCount = computed(() => profiles.value.filter((p) => p.status === 'ready').length);
  const checkpointCount = computed(
    () => profiles.value.filter((p) => p.status === 'checkpoint').length
  );

  /** Máy mới đăng nhập thì lấy địa chỉ và mã đã cất trên điện thoại, khỏi phải nhập */
  async function read(own: boolean): Promise<PcBrowserState> {
    if (!own && !conn.value.token) {
      const pc = await shared.load();
      if (pc && !conn.value.token) conn.value = savePcBrowserConn(pc);
    }
    const now = conn.value;
    try {
      return await pcBrowserApi.getState(now);
    } catch (err) {
      const stale =
        err instanceof PcBrowserAuthError ||
        (err instanceof PcBrowserOfflineError && !isHere(now.url));
      if (own || !stale) throw err;
      const pc = await shared.load();
      if (!pc || (pc.url === now.url && pc.token === now.token)) throw err;
      const data = await pcBrowserApi.getState(pc).catch(() => null);
      if (!data || conn.value !== now) throw err;
      conn.value = savePcBrowserConn(pc);
      return data;
    }
  }

  /** own = vừa tự nhập, sai thì báo sai chứ không lặng lẽ nối sang máy đã cất */
  async function refresh(silent = false, own = false): Promise<boolean> {
    if (inFlight && silent) return status.value === 'online';
    inFlight = true;
    if (!silent) loading.value = true;
    try {
      const data = await read(own);
      // Bản cũ trên PC chưa có hai phần này
      for (const p of data.profiles) {
        p.scripts ||= [];
        p.device ||= null;
      }
      state.value = data;
      status.value = 'online';
      error.value = '';
      void shared.learn(conn.value);
      return true;
    } catch (err) {
      if (err instanceof PcBrowserAuthError) {
        status.value = 'needs_token';
        state.value = null;
        error.value = err.message;
        return false;
      }
      if (err instanceof PcBrowserOfflineError) {
        status.value = 'offline';
        state.value = null;
        error.value = err.message;
        return false;
      }
      error.value = (err as Error)?.message || 'Không đọc được thông tin từ máy tính';
      return false;
    } finally {
      inFlight = false;
      if (!silent) loading.value = false;
    }
  }

  async function updateConnection(next: PcBrowserConnectionConfig): Promise<boolean> {
    conn.value = savePcBrowserConn(next);
    return refresh(false, true);
  }

  function startPolling(): void {
    window.clearInterval(timer);
    timer = window.setInterval(() => {
      if (!viewing.value || document.hidden) return;
      void refresh(true);
    }, 2_500);
  }

  function setViewing(on: boolean): void {
    viewing.value = on;
    if (on) {
      void refresh(status.value === 'online');
      startPolling();
    } else {
      window.clearInterval(timer);
      timer = 0;
    }
  }

  async function createProfile(input: {
    name: string;
    group?: string;
    startUrl?: string;
    note?: string;
    enabled?: boolean;
    proxyId?: string;
    proxy?: PcProxyInput | null;
  }): Promise<PcBrowserProfile> {
    const res = await pcBrowserApi.createProfile(conn.value, input);
    await refresh(true);
    return res.profile;
  }

  async function updateProfile(
    id: string,
    patch: Partial<{
      name: string;
      group: string;
      startUrl: string;
      note: string;
      enabled: boolean;
      proxyId: string | null;
      proxy: PcProxyInput | null;
    }>
  ): Promise<void> {
    await pcBrowserApi.updateProfile(conn.value, id, patch);
    await refresh(true);
  }

  async function deleteProfile(id: string): Promise<void> {
    await pcBrowserApi.deleteProfile(conn.value, id);
    await refresh(true);
  }

  async function openManual(id: string): Promise<void> {
    await pcBrowserApi.openManual(conn.value, id);
    await refresh(true);
  }

  async function openManualBatch(ids: string[]) {
    const res = await pcBrowserApi.openManualBatch(conn.value, ids);
    await refresh(true);
    return res;
  }

  async function closeAllManual(): Promise<number> {
    const res = await pcBrowserApi.closeAllManual(conn.value);
    await refresh(true);
    return res.closed;
  }

  async function closeProfile(id: string): Promise<void> {
    await pcBrowserApi.closeProfile(conn.value, id);
    await refresh(true);
  }

  async function importCookies(id: string, cookie: string) {
    const res = await pcBrowserApi.importCookies(conn.value, id, cookie);
    await refresh(true);
    return res;
  }

  async function exportCookies(id: string) {
    const res = await pcBrowserApi.exportCookies(conn.value, id);
    await refresh(true);
    return res;
  }

  // ---- Kho Proxy ----
  async function createProxy(input: {
    name?: string;
    type: PcProxyType;
    host: string;
    port: number;
    username?: string;
    password?: string;
    note?: string;
  }): Promise<void> {
    await pcBrowserApi.createProxy(conn.value, input);
    await refresh(true);
  }

  async function bulkCreateProxies(text: string, type: PcProxyType = 'http') {
    const res = await pcBrowserApi.bulkCreateProxies(conn.value, text, type);
    await refresh(true);
    return res;
  }

  async function updateProxy(
    id: string,
    patch: Partial<{
      name: string;
      type: PcProxyType;
      host: string;
      port: number;
      username: string;
      password: string;
      note: string;
    }>
  ): Promise<void> {
    await pcBrowserApi.updateProxy(conn.value, id, patch);
    await refresh(true);
  }

  async function deleteProxy(id: string): Promise<void> {
    await pcBrowserApi.deleteProxy(conn.value, id);
    await refresh(true);
  }

  async function testPoolProxy(id: string) {
    const res = await pcBrowserApi.testPoolProxy(conn.value, id);
    await refresh(true);
    return res;
  }

  // ---- Kịch bản & cài đặt ----
  async function saveSettings(patch: Partial<PcSurfSettings>): Promise<void> {
    await pcBrowserApi.updateSettings(conn.value, patch);
    await refresh(true);
  }

  async function assignScript(
    profileIds: string[],
    workflowId: string,
    patch: { enabled?: boolean; schedule?: PcSchedule } = {}
  ): Promise<void> {
    await pcBrowserApi.assignScript(conn.value, profileIds, workflowId, patch);
    await refresh(true);
  }

  async function removeScript(profileIds: string[], workflowId: string): Promise<void> {
    await pcBrowserApi.removeScript(conn.value, profileIds, workflowId);
    await refresh(true);
  }

  async function pauseRun(): Promise<void> {
    await pcBrowserApi.pauseRun(conn.value);
    await refresh(true);
  }

  async function resumeRun(): Promise<void> {
    await pcBrowserApi.resumeRun(conn.value);
    await refresh(true);
  }

  async function stopRun(): Promise<void> {
    await pcBrowserApi.stopRun(conn.value);
    await refresh(true);
  }

  async function clearLogs(): Promise<void> {
    await pcBrowserApi.clearLogs(conn.value);
    await refresh(true);
  }

  async function setupCamoufox(): Promise<void> {
    await pcBrowserApi.setupCamoufox(conn.value);
    await refresh(true);
  }

  return {
    conn,
    status,
    state,
    error,
    loading,
    profiles,
    proxies,
    groups,
    settings,
    logs,
    activeCount,
    manualCount,
    queuedCount,
    paused,
    isBusy,
    outdated,
    canRemote,
    canDesktop,
    canShot,
    canPin,
    canPeek,
    canAll,
    remoteId,
    readyCount,
    checkpointCount,
    refresh,
    updateConnection,
    fromAfar,
    setViewing,
    createProfile,
    updateProfile,
    deleteProfile,
    openManual,
    openManualBatch,
    closeAllManual,
    closeProfile,
    importCookies,
    exportCookies,
    createProxy,
    bulkCreateProxies,
    updateProxy,
    deleteProxy,
    testPoolProxy,
    saveSettings,
    assignScript,
    removeScript,
    pauseRun,
    resumeRun,
    stopRun,
    clearLogs,
    setupCamoufox,
  };
});
