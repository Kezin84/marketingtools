export type PcProxyType = 'http' | 'https' | 'socks5';

export interface PcProxyInput {
  enabled: boolean;
  type: PcProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface PcProxyPoolItem {
  id: string;
  name: string;
  type: PcProxyType;
  host: string;
  port: number;
  username: string;
  hasAuth: boolean;
  summary: string;
  note: string;
  assignedCount: number;
  lastIp: string;
  lastCountry: string;
  lastLatencyMs: number;
  lastCheckedAt: number;
  lastError: string;
  createdAt: number;
  updatedAt: number;
}

export type PcProfileStatus =
  | 'new'
  | 'ready'
  | 'queued'
  | 'surfing'
  | 'manual'
  | 'login_required'
  | 'checkpoint'
  | 'error';

export interface PcLiveSessionInfo {
  profileId: string;
  /** 'surf' chỉ có ở bản cũ của chương trình trên PC */
  mode: 'script' | 'manual' | 'import' | 'surf';
  workflowId?: string;
  workflowName?: string;
  startedAt: number;
  targetSec: number;
  elapsedSec: number;
  scrollCount: number;
  expandedCount: number;
  photosViewed: number;
  likesDone: number;
  currentAction: string;
  /** Mở ẩn để điều khiển từ xa, trên máy tính không thấy cửa sổ */
  hidden?: boolean;
  /** Kịch bản đang nhường cho người dùng: chờ xong bước, đã đứng yên, chờ nhập mã */
  hold?: 'wait' | 'held' | 'code';
  stepNo?: number;
  stepCount?: number;
}

export type PcSchedule =
  | { kind: 'manual' }
  | { kind: 'every'; hours: number; fromHour: number; toHour: number }
  | { kind: 'times'; times: string[] };

/** Một kịch bản được gắn vào hồ sơ */
export interface PcProfileScript {
  workflowId: string;
  name: string;
  enabled: boolean;
  schedule: PcSchedule;
  lastRunAt: number;
  addedAt: number;
  /** Lượt tự chạy kế tiếp, 0 là chỉ chạy khi bấm */
  nextAt: number;
  /** Lịch đang ngưng vì nick cần đăng nhập hoặc bị xác minh */
  held: boolean;
}

export interface PcDeviceSpecs {
  os: string;
  screen: string;
  gpu: string;
  cpu: number;
}

export interface PcScreenShot {
  image: string;
  url: string;
  at: number;
}

export interface PcBrowserProfile {
  id: string;
  name: string;
  group: string;
  startUrl: string;
  note: string;
  enabled: boolean;
  proxyId: string;
  proxyName: string;
  proxyEnabled: boolean;
  proxySummary: string;
  proxyType: PcProxyType | '';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyHasAuth: boolean;
  deviceSummary: string;
  status: PcProfileStatus;
  fbName: string;
  fbUid: string;
  lastSurfedAt: number;
  lastError: string;
  totalSessions: number;
  todaySessions: number;
  createdAt: number;
  updatedAt: number;
  live: PcLiveSessionInfo | null;
  device: PcDeviceSpecs | null;
  scripts: PcProfileScript[];
}

export interface PcSurfSettings {
  concurrency: number;
  headless: boolean;
  remoteAutoClose?: boolean;
  minMinutes: number;
  maxMinutes: number;
  scrollPauseMinSec: number;
  scrollPauseMaxSec: number;
  expandSeeMore: boolean;
  viewPhotos: boolean;
  likeEnabled: boolean;
  maxLikesPerSession: number;
  autoScheduleEnabled: boolean;
  scheduleStartHour: number;
  scheduleEndHour: number;
  repeatEveryHours: number;
}

export interface PcActivityLog {
  id: string;
  at: number;
  level: 'info' | 'ok' | 'warn' | 'error';
  profileId?: string;
  profileName?: string;
  message: string;
}

export interface PcBrowserState {
  version: number;
  camoufoxInstalled: boolean;
  camoufoxVersion: string;
  camoufoxInstalling: boolean;
  system: {
    totalRamGb: number;
    freeRamGb: number;
    cpuCount: number;
    platform: string;
    recommendedConcurrency: number;
    hostname?: string;
    mac?: string;
    lanIp?: string;
  };
  runner: {
    activeCount: number;
    manualCount: number;
    queuedIds: string[];
    paused: boolean;
  };
  settings: PcSurfSettings;
  groups?: string[];
  proxies?: PcProxyPoolItem[];
  profiles: PcBrowserProfile[];
  logs: PcActivityLog[];
}

export interface PcProxyTestResult {
  ok: true;
  ip: string;
  country: string;
  latencyMs: number;
}

export type PcDeviceOs = 'windows' | 'macos' | 'linux';
export type PcWebRtcMode = 'auto' | 'block' | 'allow';

export interface PcWebGlPreset {
  vendor: string;
  renderer: string;
}

export interface PcFingerprintPresets {
  webglByOs: Record<PcDeviceOs, PcWebGlPreset[]>;
  screens: Array<[number, number]>;
  cpuOptions: number[];
  dprOptions: number[];
  locales: Array<{ locale: string; timezone: string; label: string }>;
}

export interface PcDeviceFingerprint {
  initialized: boolean;
  engine: string;
  osKey: PcDeviceOs;
  os: string;
  platform: string;
  userAgent: string;
  screenWidth: number;
  screenHeight: number;
  windowWidth: number;
  windowHeight: number;
  devicePixelRatio: number;
  colorDepth: number;
  cpuCores: number;
  webglVendor: string;
  webglRenderer: string;
  canvasOffset: number;
  fontSeed: number;
  locale: string;
  timezone: string;
  webrtcMode: PcWebRtcMode;
  webrtcBlocked: boolean;
  webdriverHidden: boolean;
  profileDir: string;
  createdAt: number;
}

export interface PcUpdateFingerprintInput {
  osKey?: PcDeviceOs;
  screenWidth?: number;
  screenHeight?: number;
  windowWidth?: number;
  windowHeight?: number;
  devicePixelRatio?: number;
  cpuCores?: number;
  webglVendor?: string;
  webglRenderer?: string;
  canvasOffset?: number;
  fontSeed?: number;
  locale?: string;
  timezone?: string;
  webrtcMode?: PcWebRtcMode;
}

export interface PcBrowserConnectionConfig {
  url: string;
  token: string;
}

/** Máy tính tự báo địa chỉ cho thiết bị khác, xem pc-browser/src/access.ts */
export interface PcRemoteAccess {
  name: string;
  url: string;
  account: string;
  state: 'ready' | 'missing' | 'off' | 'closed';
}

/** Máy tính đã chỉnh đủ để bật từ xa chưa, null = không đọc được */
export interface PcPowerCheck {
  wired: boolean | null;
  wake: boolean | null;
  fastStartup: boolean | null;
  /** Số giây thì máy tự ngủ lại sau khi bật từ xa, 0 = không ngủ lại */
  sleepsAgain: number | null;
  /** Thức dậy thì dừng ở màn hình khoá. Bản cũ trên máy tính chưa có mục này */
  locksOnWake?: boolean | null;
  autoStart: boolean | null;
  password: boolean | null;
}

const STORAGE_KEY = 'supersonai_pc_browser_conn';
export const DEFAULT_PC_BROWSER_URL = 'http://127.0.0.1:3849';

export class PcBrowserOfflineError extends Error {
  constructor(
    message = 'Chưa nối được với máy tính. Hãy kiểm tra máy tính đã bật chưa.'
  ) {
    super(message);
    this.name = 'PcBrowserOfflineError';
  }
}

export class PcBrowserAuthError extends Error {
  constructor(message = 'Mã kết nối chưa đúng hoặc chưa nhập.') {
    super(message);
    this.name = 'PcBrowserAuthError';
  }
}

export function normalizePcBrowserUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_PC_BROWSER_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function loadPcBrowserConn(): PcBrowserConnectionConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PcBrowserConnectionConfig>;
      return {
        url: normalizePcBrowserUrl(parsed.url || DEFAULT_PC_BROWSER_URL),
        token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
      };
    }
  } catch {
    // Bỏ qua nếu dữ liệu cũ lỗi
  }
  return { url: DEFAULT_PC_BROWSER_URL, token: '' };
}

export function savePcBrowserConn(cfg: PcBrowserConnectionConfig): PcBrowserConnectionConfig {
  const clean: PcBrowserConnectionConfig = {
    url: normalizePcBrowserUrl(cfg.url),
    token: cfg.token.trim(),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Bỏ qua lỗi quota
  }
  return clean;
}

async function request<T>(
  conn: PcBrowserConnectionConfig,
  path: string,
  opts: { method?: string; body?: unknown; timeoutMs?: number; skipAuth?: boolean } = {}
): Promise<T> {
  const base = normalizePcBrowserUrl(conn.url);
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (!opts.skipAuth && conn.token) headers['X-PC-Token'] = conn.token.trim();

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
    });
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new PcBrowserOfflineError(
        'Máy tính trả lời quá lâu. Hãy kiểm tra máy tính có đang mở phần trình duyệt ảo không.'
      );
    }
    throw new PcBrowserOfflineError();
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // Không có JSON body
  }

  if (res.status === 401) {
    throw new PcBrowserAuthError(
      typeof data.error === 'string' ? data.error : 'Sai mã kết nối máy tính.'
    );
  }
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' ? data.error : `Máy tính báo lỗi (mã ${res.status})`
    );
  }
  return data as T;
}

export const pcBrowserApi = {
  ping: (url: string) =>
    request<{ ok: boolean; app: string; version: number; camoufoxInstalled: boolean }>(
      { url, token: '' },
      '/api/ping',
      { timeoutMs: 3_500, skipAuth: true }
    ),

  access: (conn: PcBrowserConnectionConfig) =>
    request<PcRemoteAccess>(conn, '/api/access', { timeoutMs: 20_000 }),

  getState: (conn: PcBrowserConnectionConfig) =>
    request<PcBrowserState>(conn, '/api/state', { timeoutMs: 6_000 }),

  setupCamoufox: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean; started: boolean }>(conn, '/api/setup/camoufox', { method: 'POST' }),

  updateSettings: (conn: PcBrowserConnectionConfig, patch: Partial<PcSurfSettings>) =>
    request<{ ok: boolean; settings: PcSurfSettings }>(conn, '/api/settings', {
      method: 'PATCH',
      body: patch,
    }),

  // ---- Hồ sơ ----
  createProfile: (
    conn: PcBrowserConnectionConfig,
    input: {
      name: string;
      group?: string;
      startUrl?: string;
      note?: string;
      enabled?: boolean;
      proxyId?: string;
      proxy?: PcProxyInput | null;
    }
  ) =>
    request<{ ok: boolean; profile: PcBrowserProfile }>(conn, '/api/profiles', {
      method: 'POST',
      body: input,
    }),

  updateProfile: (
    conn: PcBrowserConnectionConfig,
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
  ) =>
    request<{ ok: boolean; profile: PcBrowserProfile }>(
      conn,
      `/api/profiles/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: patch }
    ),

  deleteProfile: (conn: PcBrowserConnectionConfig, id: string) =>
    request<{ ok: boolean }>(conn, `/api/profiles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  openManual: (conn: PcBrowserConnectionConfig, id: string) =>
    request<{ ok: boolean }>(conn, `/api/profiles/${encodeURIComponent(id)}/open-manual`, {
      method: 'POST',
      timeoutMs: 60_000,
    }),

  openManualBatch: (conn: PcBrowserConnectionConfig, profileIds: string[]) =>
    request<{ ok: boolean; opened: number; skipped: string[] }>(conn, '/api/run/open-manual-batch', {
      method: 'POST',
      body: { profileIds },
      timeoutMs: 90_000,
    }),

  closeAllManual: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean; closed: number }>(conn, '/api/run/close-all-manual', {
      method: 'POST',
    }),

  closeProfile: (conn: PcBrowserConnectionConfig, id: string) =>
    request<{ ok: boolean }>(conn, `/api/profiles/${encodeURIComponent(id)}/close`, {
      method: 'POST',
    }),

  importCookies: (conn: PcBrowserConnectionConfig, id: string, cookie: string) =>
    request<{
      ok: boolean;
      status: 'ready' | 'login_required' | 'checkpoint';
      uid: string;
      fbName: string;
      message: string;
    }>(conn, `/api/profiles/${encodeURIComponent(id)}/import-cookies`, {
      method: 'POST',
      body: { cookie },
      timeoutMs: 90_000,
    }),

  exportCookies: (conn: PcBrowserConnectionConfig, id: string) =>
    request<{
      ok: boolean;
      cookie: string;
      uid: string;
      fbName: string;
      profileName: string;
      note: string;
      keys: string[];
      missingDeviceCookies: string[];
      proxy: PcProxyInput | null;
    }>(conn, `/api/profiles/${encodeURIComponent(id)}/export-cookies`, {
      method: 'POST',
      timeoutMs: 60_000,
    }),

  getFingerprintPresets: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean; presets: PcFingerprintPresets }>(conn, '/api/fingerprint/presets'),

  getFingerprint: (conn: PcBrowserConnectionConfig, id: string) =>
    request<{ ok: boolean; fingerprint: PcDeviceFingerprint }>(
      conn,
      `/api/profiles/${encodeURIComponent(id)}/fingerprint`
    ),

  updateFingerprint: (
    conn: PcBrowserConnectionConfig,
    id: string,
    patch: PcUpdateFingerprintInput
  ) =>
    request<{ ok: boolean; fingerprint: PcDeviceFingerprint }>(
      conn,
      `/api/profiles/${encodeURIComponent(id)}/fingerprint`,
      { method: 'PATCH', body: patch }
    ),

  regenerateFingerprint: (conn: PcBrowserConnectionConfig, id: string, osKey?: PcDeviceOs) =>
    request<{ ok: boolean; fingerprint: PcDeviceFingerprint }>(
      conn,
      `/api/profiles/${encodeURIComponent(id)}/fingerprint/regenerate`,
      { method: 'POST', body: osKey ? { osKey } : {} }
    ),

  // ---- Kho Proxy ----
  createProxy: (
    conn: PcBrowserConnectionConfig,
    input: {
      name?: string;
      type: PcProxyType;
      host: string;
      port: number;
      username?: string;
      password?: string;
      note?: string;
    }
  ) =>
    request<{ ok: boolean; proxy: PcProxyPoolItem }>(conn, '/api/proxies', {
      method: 'POST',
      body: input,
    }),

  bulkCreateProxies: (conn: PcBrowserConnectionConfig, text: string, type: PcProxyType = 'http') =>
    request<{ ok: boolean; addedCount: number; invalidLines: number }>(conn, '/api/proxies/bulk', {
      method: 'POST',
      body: { text, type },
    }),

  updateProxy: (
    conn: PcBrowserConnectionConfig,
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
  ) =>
    request<{ ok: boolean; proxy: PcProxyPoolItem }>(
      conn,
      `/api/proxies/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: patch }
    ),

  deleteProxy: (conn: PcBrowserConnectionConfig, id: string) =>
    request<{ ok: boolean }>(conn, `/api/proxies/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  testPoolProxy: (conn: PcBrowserConnectionConfig, id: string) =>
    request<PcProxyTestResult & { proxy: PcProxyPoolItem }>(
      conn,
      `/api/proxies/${encodeURIComponent(id)}/test`,
      { method: 'POST', timeoutMs: 18_000 }
    ),

  testProxy: (conn: PcBrowserConnectionConfig, proxy: PcProxyInput, profileId?: string) =>
    request<PcProxyTestResult>(conn, '/api/proxy/test', {
      method: 'POST',
      body: { proxy, profileId },
      timeoutMs: 18_000,
    }),

  // ---- Kịch bản gắn vào hồ sơ ----
  assignScript: (
    conn: PcBrowserConnectionConfig,
    profileIds: string[],
    workflowId: string,
    patch: { enabled?: boolean; schedule?: PcSchedule } = {}
  ) =>
    request<{ ok: boolean; count: number }>(conn, '/api/scripts/assign', {
      method: 'POST',
      body: { profileIds, workflowId, ...patch },
    }),

  removeScript: (conn: PcBrowserConnectionConfig, profileIds: string[], workflowId: string) =>
    request<{ ok: boolean }>(conn, '/api/scripts/remove', {
      method: 'POST',
      body: { profileIds, workflowId },
    }),

  /** Ảnh chụp cửa sổ đang mở, không có cửa sổ thì trả null */
  screen: (conn: PcBrowserConnectionConfig, id: string) =>
    request<{ ok: boolean; shot: PcScreenShot | null }>(
      conn,
      `/api/profiles/${encodeURIComponent(id)}/screen`,
      { timeoutMs: 12_000 }
    ),

  /** Cho máy tính biết điện thoại ở đâu để tới lấy việc của phần Tìm người, kết bạn */
  linkPhone: (conn: PcBrowserConnectionConfig, url: string, key: string) =>
    request<{ linked: boolean; url: string; at: number; error: string }>(conn, '/api/phone-link', {
      method: 'POST',
      body: { url, key },
      timeoutMs: 30_000,
    }),

  // ---- Đang chạy ----
  pauseRun: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean }>(conn, '/api/run/pause', { method: 'POST' }),

  resumeRun: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean }>(conn, '/api/run/resume', { method: 'POST' }),

  stopRun: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean }>(conn, '/api/run/stop', { method: 'POST' }),

  clearLogs: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean }>(conn, '/api/logs/clear', { method: 'POST' }),

  powerCheck: (conn: PcBrowserConnectionConfig) =>
    request<PcPowerCheck>(conn, '/api/power/check', { timeoutMs: 25_000 }),

  /** gentle: ứng dụng còn tệp chưa lưu thì Windows dừng lại, không ép tắt */
  shutdownPc: (conn: PcBrowserConnectionConfig, gentle = false) =>
    request<{ ok: boolean; action: string; delaySec: number }>(conn, '/api/power/shutdown', {
      method: 'POST',
      body: { gentle },
    }),

  sleepPc: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean; action: string }>(conn, '/api/power/sleep', {
      method: 'POST',
    }),
};
