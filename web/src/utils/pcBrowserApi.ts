export type PcProxyType = 'http' | 'https' | 'socks5';

export interface PcProxyInput {
  enabled: boolean;
  type: PcProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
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
  mode: 'surf' | 'manual' | 'import';
  startedAt: number;
  targetSec: number;
  elapsedSec: number;
  scrollCount: number;
  expandedCount: number;
  photosViewed: number;
  likesDone: number;
  currentAction: string;
}

export interface PcBrowserProfile {
  id: string;
  name: string;
  note: string;
  enabled: boolean;
  proxyEnabled: boolean;
  proxySummary: string;
  proxyType: PcProxyType | '';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyHasAuth: boolean;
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
}

export interface PcSurfSettings {
  concurrency: number;
  headless: boolean;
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
  };
  runner: {
    activeCount: number;
    manualCount: number;
    queuedIds: string[];
    paused: boolean;
  };
  settings: PcSurfSettings;
  profiles: PcBrowserProfile[];
  logs: PcActivityLog[];
}

export interface PcProxyTestResult {
  ok: true;
  ip: string;
  country: string;
  latencyMs: number;
}

export interface PcBrowserConnectionConfig {
  url: string;
  token: string;
}

const STORAGE_KEY = 'supersonai_pc_browser_conn';
export const DEFAULT_PC_BROWSER_URL = 'http://127.0.0.1:3849';

export class PcBrowserOfflineError extends Error {
  constructor(message = 'Không kết nối được Trạm PC. Hãy kiểm tra máy tính đã bật file bat-trinh-duyet-ao.bat chưa.') {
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
      throw new PcBrowserOfflineError('Trạm PC phản hồi quá lâu. Kiểm tra xem máy tính có đang mở Trạm trình duyệt ảo không.');
    }
    throw new PcBrowserOfflineError();
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // Có thể không có body JSON
  }

  if (res.status === 401) {
    throw new PcBrowserAuthError(
      typeof data.error === 'string' ? data.error : 'Sai mã kết nối Trạm PC.'
    );
  }
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' ? data.error : `Lỗi từ Trạm PC (mã ${res.status})`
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

  getState: (conn: PcBrowserConnectionConfig) =>
    request<PcBrowserState>(conn, '/api/state', { timeoutMs: 6_000 }),

  setupCamoufox: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean; started: boolean }>(conn, '/api/setup/camoufox', { method: 'POST' }),

  updateSettings: (conn: PcBrowserConnectionConfig, patch: Partial<PcSurfSettings>) =>
    request<{ ok: boolean; settings: PcSurfSettings }>(conn, '/api/settings', {
      method: 'PATCH',
      body: patch,
    }),

  createProfile: (
    conn: PcBrowserConnectionConfig,
    input: { name: string; note?: string; enabled?: boolean; proxy?: PcProxyInput | null }
  ) =>
    request<{ ok: boolean; profile: PcBrowserProfile }>(conn, '/api/profiles', {
      method: 'POST',
      body: input,
    }),

  updateProfile: (
    conn: PcBrowserConnectionConfig,
    id: string,
    patch: Partial<{ name: string; note: string; enabled: boolean; proxy: PcProxyInput | null }>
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

  testProxy: (conn: PcBrowserConnectionConfig, proxy: PcProxyInput, profileId?: string) =>
    request<PcProxyTestResult>(conn, '/api/proxy/test', {
      method: 'POST',
      body: { proxy, profileId },
      timeoutMs: 18_000,
    }),

  startRun: (conn: PcBrowserConnectionConfig, profileIds?: string[]) =>
    request<{ ok: boolean; queued: number; skipped: string[] }>(conn, '/api/run/start', {
      method: 'POST',
      body: profileIds ? { profileIds } : {},
    }),

  pauseRun: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean }>(conn, '/api/run/pause', { method: 'POST' }),

  resumeRun: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean }>(conn, '/api/run/resume', { method: 'POST' }),

  stopRun: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean }>(conn, '/api/run/stop', { method: 'POST' }),

  clearLogs: (conn: PcBrowserConnectionConfig) =>
    request<{ ok: boolean }>(conn, '/api/logs/clear', { method: 'POST' }),
};
