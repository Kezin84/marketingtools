import {
  normalizePcBrowserUrl,
  PcBrowserAuthError,
  PcBrowserOfflineError,
  type PcBrowserConnectionConfig,
  type PcProxyInput,
  type PcProxyType,
} from '@/utils/pcBrowserApi';

export type PcEmulatorTargetApp =
  | 'facebook'
  | 'facebook_lite'
  | 'tiktok'
  | 'instagram'
  | 'threads'
  | 'zalo'
  | 'shopee'
  | 'current';

export interface PcEmulatorDeviceSpec {
  manufacturer: string;
  model: string;
  imei: string;
  phoneNumber: string;
  resolutionWidth: number;
  resolutionHeight: number;
  dpi: number;
  cpu: number;
  memoryMb: number;
}

export interface PcEmulatorPhonePreset {
  id: string;
  label: string;
  manufacturer: string;
  model: string;
  tac: string;
  width: number;
  height: number;
  dpi: number;
}

export interface PcEmulatorAppPreset {
  id: PcEmulatorTargetApp;
  label: string;
  packages: string[];
  defaultPauseMinSec: number;
  defaultPauseMaxSec: number;
}

export interface PcEmulatorSettings {
  ldplayerDir: string;
  adbPath: string;
  concurrency: number;
  minMinutes: number;
  maxMinutes: number;
  swipePauseMinSec: number;
  swipePauseMaxSec: number;
  autoBootOnRun: boolean;
  autoQuitAfterRun: boolean;
  tapInteractionEnabled: boolean;
  maxInteractionsPerSession: number;
  autoScheduleEnabled: boolean;
  scheduleStartHour: number;
  scheduleEndHour: number;
  repeatEveryHours: number;
}

export interface PcEmulatorLiveSession {
  index: number;
  mode: 'surf' | 'booting';
  app: PcEmulatorTargetApp;
  startedAt: number;
  targetSec: number;
  elapsedSec: number;
  swipeCount: number;
  interactionsDone: number;
  currentAction: string;
}

export type PcEmulatorStatus =
  | 'stopped'
  | 'booting'
  | 'running'
  | 'queued'
  | 'surfing'
  | 'error';

export interface PcEmulatorInstance {
  index: number;
  name: string;
  group: string;
  note: string;
  enabled: boolean;
  targetApp: PcEmulatorTargetApp;
  status: PcEmulatorStatus;
  running: boolean;
  inAndroid: boolean;
  pid: number;
  width: number;
  height: number;
  dpi: number;
  adbSerial: string;
  proxyId: string;
  proxyName: string;
  proxyEnabled: boolean;
  proxySummary: string;
  proxyType: PcProxyType | '';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyHasAuth: boolean;
  proxyBridgeActive: boolean;
  device: PcEmulatorDeviceSpec;
  lastSurfedAt: number;
  lastError: string;
  totalSessions: number;
  todaySessions: number;
  live: PcEmulatorLiveSession | null;
}

export interface PcExternalAdbDevice {
  serial: string;
  state: string;
  model: string;
  product: string;
}

export interface PcEmulatorState {
  installed: boolean;
  ldplayerDir: string;
  ldconsolePath: string;
  adbPath: string;
  adbAvailable: boolean;
  recommendedConcurrency: number;
  settings: PcEmulatorSettings;
  presets: {
    phones: PcEmulatorPhonePreset[];
    apps: PcEmulatorAppPreset[];
    resolutions: Array<{ label: string; width: number; height: number; dpi: number }>;
    cpuOptions: number[];
    memoryOptions: number[];
    groups: string[];
  };
  runner: {
    activeCount: number;
    queuedIndices: number[];
    paused: boolean;
  };
  instances: PcEmulatorInstance[];
  externalDevices: PcExternalAdbDevice[];
}

export class PcEmulatorOutdatedError extends Error {
  constructor() {
    super(
      'Trạm PC trên máy tính đang chạy bản cũ chưa có mục Giả lập Android. Hãy khởi động lại Trạm PC (bat-trinh-duyet-ao.bat) để cập nhật.'
    );
    this.name = 'PcEmulatorOutdatedError';
  }
}

async function reqJson<T>(
  conn: PcBrowserConnectionConfig,
  path: string,
  opts: { method?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const base = normalizePcBrowserUrl(conn.url);
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (conn.token) headers['X-PC-Token'] = conn.token.trim();

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new PcBrowserOfflineError('Trạm PC phản hồi quá lâu khi xử lý lệnh giả lập Android.');
    }
    throw new PcBrowserOfflineError();
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // ignore
  }
  if (res.status === 401) {
    throw new PcBrowserAuthError(typeof data.error === 'string' ? data.error : 'Sai mã kết nối Trạm PC.');
  }
  if (res.status === 404) {
    throw new PcEmulatorOutdatedError();
  }
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Lỗi Trạm PC (mã ${res.status})`);
  }
  return data as T;
}

export const pcEmulatorApi = {
  getState: (conn: PcBrowserConnectionConfig) =>
    reqJson<PcEmulatorState>(conn, '/api/emulator/state', { timeoutMs: 12_000 }),

  detect: (conn: PcBrowserConnectionConfig) =>
    reqJson<{ ok: boolean; state: PcEmulatorState }>(conn, '/api/emulator/detect', {
      method: 'POST',
      timeoutMs: 15_000,
    }),

  updateSettings: (conn: PcBrowserConnectionConfig, patch: Partial<PcEmulatorSettings>) =>
    reqJson<{ ok: boolean; settings: PcEmulatorSettings; state: PcEmulatorState }>(
      conn,
      '/api/emulator/settings',
      { method: 'PATCH', body: patch }
    ),

  createInstance: (
    conn: PcBrowserConnectionConfig,
    input: {
      name: string;
      group?: string;
      note?: string;
      enabled?: boolean;
      targetApp?: PcEmulatorTargetApp;
      proxyId?: string;
      proxy?: PcProxyInput | null;
      presetId?: string;
      device?: Partial<PcEmulatorDeviceSpec>;
    }
  ) =>
    reqJson<{ ok: boolean; index: number; name: string }>(conn, '/api/emulator/instances', {
      method: 'POST',
      body: input,
      timeoutMs: 90_000,
    }),

  cloneInstance: (
    conn: PcBrowserConnectionConfig,
    sourceIndex: number,
    input: {
      name: string;
      group?: string;
      note?: string;
      targetApp?: PcEmulatorTargetApp;
      randomizeDevice?: boolean;
      presetId?: string;
      /** null = chọn không dùng proxy, bỏ trống = theo máy gốc */
      proxyId?: string | null;
      proxy?: PcProxyInput | null;
    }
  ) =>
    reqJson<{ ok: boolean; index: number; name: string }>(
      conn,
      `/api/emulator/instances/${sourceIndex}/clone`,
      { method: 'POST', body: input, timeoutMs: 150_000 }
    ),

  updateInstance: (
    conn: PcBrowserConnectionConfig,
    index: number,
    patch: {
      name?: string;
      group?: string;
      note?: string;
      enabled?: boolean;
      targetApp?: PcEmulatorTargetApp;
      proxyId?: string | null;
      proxy?: PcProxyInput | null;
      device?: Partial<PcEmulatorDeviceSpec>;
      randomizeIds?: boolean;
    }
  ) =>
    reqJson<{ ok: boolean }>(conn, `/api/emulator/instances/${index}`, {
      method: 'PATCH',
      body: patch,
      timeoutMs: 45_000,
    }),

  randomizeDevice: (conn: PcBrowserConnectionConfig, index: number, presetId?: string) =>
    reqJson<{ ok: boolean; device: PcEmulatorDeviceSpec }>(
      conn,
      `/api/emulator/instances/${index}/randomize-device`,
      { method: 'POST', body: presetId ? { presetId } : {} }
    ),

  removeInstance: (conn: PcBrowserConnectionConfig, index: number) =>
    reqJson<{ ok: boolean }>(conn, `/api/emulator/instances/${index}`, {
      method: 'DELETE',
      timeoutMs: 45_000,
    }),

  launch: (conn: PcBrowserConnectionConfig, index: number) =>
    reqJson<{ ok: boolean }>(conn, `/api/emulator/instances/${index}/launch`, { method: 'POST' }),

  quit: (conn: PcBrowserConnectionConfig, index: number) =>
    reqJson<{ ok: boolean }>(conn, `/api/emulator/instances/${index}/quit`, { method: 'POST' }),

  reboot: (conn: PcBrowserConnectionConfig, index: number) =>
    reqJson<{ ok: boolean }>(conn, `/api/emulator/instances/${index}/reboot`, { method: 'POST' }),

  stopSurf: (conn: PcBrowserConnectionConfig, index: number) =>
    reqJson<{ ok: boolean }>(conn, `/api/emulator/instances/${index}/stop-surf`, { method: 'POST' }),

  applyProxy: (conn: PcBrowserConnectionConfig, index: number) =>
    reqJson<{ ok: boolean; enabled: boolean; summary: string }>(
      conn,
      `/api/emulator/instances/${index}/apply-proxy`,
      { method: 'POST' }
    ),

  installApkPath: (conn: PcBrowserConnectionConfig, index: number, apkPath: string) =>
    reqJson<{ ok: boolean }>(conn, `/api/emulator/instances/${index}/install-apk`, {
      method: 'POST',
      body: { apkPath },
      timeoutMs: 150_000,
    }),

  async uploadApk(conn: PcBrowserConnectionConfig, index: number, file: File): Promise<void> {
    const base = normalizePcBrowserUrl(conn.url);
    const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
    if (conn.token) headers['X-PC-Token'] = conn.token.trim();
    const res = await fetch(`${base}/api/emulator/instances/${index}/upload-apk`, {
      method: 'POST',
      headers,
      body: file,
      signal: AbortSignal.timeout(180_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(typeof data.error === 'string' ? data.error : `Cài APK thất bại (mã ${res.status})`);
    }
  },

  launchApp: (conn: PcBrowserConnectionConfig, index: number, app: PcEmulatorTargetApp | string) =>
    reqJson<{ ok: boolean; launched: boolean; packageName: string }>(
      conn,
      `/api/emulator/instances/${index}/launch-app`,
      { method: 'POST', body: { app } }
    ),

  async fetchScreenshot(conn: PcBrowserConnectionConfig, index: number): Promise<Blob> {
    const base = normalizePcBrowserUrl(conn.url);
    const headers: Record<string, string> = {};
    if (conn.token) headers['X-PC-Token'] = conn.token.trim();
    const res = await fetch(`${base}/api/emulator/instances/${index}/screenshot`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      throw new Error(typeof data.error === 'string' ? data.error : 'Không chụp được màn hình máy ảo');
    }
    return res.blob();
  },

  sendInput: (
    conn: PcBrowserConnectionConfig,
    index: number,
    action:
      | { kind: 'tap'; x: number; y: number }
      | { kind: 'swipe'; x1: number; y1: number; x2: number; y2: number; durationMs?: number }
      | { kind: 'key'; key: string }
      | { kind: 'text'; text: string }
  ) =>
    reqJson<{ ok: boolean }>(conn, `/api/emulator/instances/${index}/input`, {
      method: 'POST',
      body: action,
      timeoutMs: 12_000,
    }),

  sortWindows: (conn: PcBrowserConnectionConfig) =>
    reqJson<{ ok: boolean }>(conn, '/api/emulator/sort-windows', { method: 'POST' }),

  quitAll: (conn: PcBrowserConnectionConfig) =>
    reqJson<{ ok: boolean }>(conn, '/api/emulator/quit-all', { method: 'POST' }),

  startRun: (conn: PcBrowserConnectionConfig, indices?: number[]) =>
    reqJson<{ ok: boolean; queued: number; skipped: string[] }>(conn, '/api/emulator/run/start', {
      method: 'POST',
      body: indices ? { indices } : {},
    }),

  pauseRun: (conn: PcBrowserConnectionConfig) =>
    reqJson<{ ok: boolean }>(conn, '/api/emulator/run/pause', { method: 'POST' }),

  resumeRun: (conn: PcBrowserConnectionConfig) =>
    reqJson<{ ok: boolean }>(conn, '/api/emulator/run/resume', { method: 'POST' }),

  stopRun: (conn: PcBrowserConnectionConfig) =>
    reqJson<{ ok: boolean }>(conn, '/api/emulator/run/stop', { method: 'POST' }),
};
