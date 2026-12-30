import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  loadPcBrowserConn,
  pcBrowserApi,
  PcBrowserAuthError,
  PcBrowserOfflineError,
  savePcBrowserConn,
  type PcBrowserConnectionConfig,
  type PcBrowserState,
  type PcProxyInput,
  type PcSurfSettings,
} from '@/utils/pcBrowserApi';

export type PcConnectionStatus = 'idle' | 'online' | 'needs_token' | 'offline';

export const usePcBrowserStore = defineStore('pcBrowser', () => {
  const conn = ref<PcBrowserConnectionConfig>(loadPcBrowserConn());
  const status = ref<PcConnectionStatus>('idle');
  const state = ref<PcBrowserState | null>(null);
  const error = ref('');
  const loading = ref(false);
  const viewing = ref(false);

  let timer = 0;
  let inFlight = false;

  const profiles = computed(() => state.value?.profiles || []);
  const settings = computed(() => state.value?.settings || null);
  const logs = computed(() => state.value?.logs || []);
  const activeCount = computed(() => state.value?.runner.activeCount || 0);
  const manualCount = computed(() => state.value?.runner.manualCount || 0);
  const queuedCount = computed(() => state.value?.runner.queuedIds.length || 0);
  const paused = computed(() => Boolean(state.value?.runner.paused));
  const isBusy = computed(() => activeCount.value > 0 || queuedCount.value > 0);
  const readyCount = computed(() => profiles.value.filter((p) => p.status === 'ready').length);
  const checkpointCount = computed(
    () => profiles.value.filter((p) => p.status === 'checkpoint').length
  );

  async function refresh(silent = false): Promise<boolean> {
    if (inFlight && silent) return status.value === 'online';
    inFlight = true;
    if (!silent) loading.value = true;
    try {
      const data = await pcBrowserApi.getState(conn.value);
      state.value = data;
      status.value = 'online';
      error.value = '';
      return true;
    } catch (err) {
      if (err instanceof PcBrowserAuthError) {
        status.value = 'needs_token';
        state.value = null;
        error.value = err.message;
        return false;
      }
      if (err instanceof PcBrowserOfflineError) {
        // Thử ping nhanh nếu chưa có token để phân biệt tắt máy vs chưa nhập mã
        status.value = 'offline';
        state.value = null;
        error.value = err.message;
        return false;
      }
      error.value = (err as Error)?.message || 'Không đọc được trạng thái Trạm PC';
      return false;
    } finally {
      inFlight = false;
      if (!silent) loading.value = false;
    }
  }

  async function updateConnection(next: PcBrowserConnectionConfig): Promise<boolean> {
    conn.value = savePcBrowserConn(next);
    return refresh(false);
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
    note?: string;
    enabled?: boolean;
    proxy?: PcProxyInput | null;
  }): Promise<void> {
    await pcBrowserApi.createProfile(conn.value, input);
    await refresh(true);
  }

  async function updateProfile(
    id: string,
    patch: Partial<{ name: string; note: string; enabled: boolean; proxy: PcProxyInput | null }>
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

  async function closeProfile(id: string): Promise<void> {
    await pcBrowserApi.closeProfile(conn.value, id);
    await refresh(true);
  }

  async function importCookies(id: string, cookie: string) {
    const res = await pcBrowserApi.importCookies(conn.value, id, cookie);
    await refresh(true);
    return res;
  }

  async function saveSettings(patch: Partial<PcSurfSettings>): Promise<void> {
    await pcBrowserApi.updateSettings(conn.value, patch);
    await refresh(true);
  }

  async function startRun(profileIds?: string[]) {
    const res = await pcBrowserApi.startRun(conn.value, profileIds);
    await refresh(true);
    return res;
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
    settings,
    logs,
    activeCount,
    manualCount,
    queuedCount,
    paused,
    isBusy,
    readyCount,
    checkpointCount,
    refresh,
    updateConnection,
    setViewing,
    createProfile,
    updateProfile,
    deleteProfile,
    openManual,
    closeProfile,
    importCookies,
    saveSettings,
    startRun,
    pauseRun,
    resumeRun,
    stopRun,
    clearLogs,
    setupCamoufox,
  };
});
