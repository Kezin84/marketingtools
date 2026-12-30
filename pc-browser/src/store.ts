import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ActivityLogEntry,
  BrowserProfileRecord,
  BrowserProfileView,
  LiveSessionInfo,
  ProxyConfig,
  SurfSettings,
} from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const PROFILES_DIR = path.join(ROOT_DIR, 'profiles');

const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const PROFILES_PATH = path.join(DATA_DIR, 'profiles.json');
const LOGS_PATH = path.join(DATA_DIR, 'logs.json');
const MAX_LOGS = 250;

interface StoredConfig {
  port: number;
  token: string;
  settings: SurfSettings;
}

interface StoredProfiles {
  profiles: BrowserProfileRecord[];
}

export const DEFAULT_SETTINGS: SurfSettings = {
  concurrency: 2,
  headless: false,
  minMinutes: 3,
  maxMinutes: 6,
  scrollPauseMinSec: 4,
  scrollPauseMaxSec: 16,
  expandSeeMore: true,
  viewPhotos: true,
  likeEnabled: false,
  maxLikesPerSession: 2,
  autoScheduleEnabled: false,
  scheduleStartHour: 8,
  scheduleEndHour: 22,
  repeatEveryHours: 4,
};

let configCache: StoredConfig | null = null;
let profilesCache: BrowserProfileRecord[] | null = null;
let logsCache: ActivityLogEntry[] | null = null;

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(PROFILES_DIR, { recursive: true });
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDirs();
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

/** Ngày hiện tại theo múi giờ Việt Nam (UTC+7), dạng YYYY-MM-DD */
export function vnDateKey(ts = Date.now()): string {
  const vn = new Date(ts + 7 * 3600_000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function vnHour(ts = Date.now()): number {
  return new Date(ts + 7 * 3600_000).getUTCHours();
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeSettings(input: Partial<SurfSettings>, base = DEFAULT_SETTINGS): SurfSettings {
  const minMinutes = clampInt(input.minMinutes ?? base.minMinutes, base.minMinutes, 1, 60);
  const maxMinutes = Math.max(
    minMinutes,
    clampInt(input.maxMinutes ?? base.maxMinutes, base.maxMinutes, 1, 90)
  );
  const scrollPauseMinSec = clampInt(
    input.scrollPauseMinSec ?? base.scrollPauseMinSec,
    base.scrollPauseMinSec,
    2,
    60
  );
  const scrollPauseMaxSec = Math.max(
    scrollPauseMinSec,
    clampInt(input.scrollPauseMaxSec ?? base.scrollPauseMaxSec, base.scrollPauseMaxSec, 2, 120)
  );
  const scheduleStartHour = clampInt(
    input.scheduleStartHour ?? base.scheduleStartHour,
    base.scheduleStartHour,
    0,
    23
  );
  const scheduleEndHour = clampInt(
    input.scheduleEndHour ?? base.scheduleEndHour,
    base.scheduleEndHour,
    1,
    24
  );

  return {
    concurrency: clampInt(input.concurrency ?? base.concurrency, base.concurrency, 1, 20),
    headless: Boolean(input.headless ?? base.headless),
    minMinutes,
    maxMinutes,
    scrollPauseMinSec,
    scrollPauseMaxSec,
    expandSeeMore: Boolean(input.expandSeeMore ?? base.expandSeeMore),
    viewPhotos: Boolean(input.viewPhotos ?? base.viewPhotos),
    likeEnabled: Boolean(input.likeEnabled ?? base.likeEnabled),
    maxLikesPerSession: clampInt(
      input.maxLikesPerSession ?? base.maxLikesPerSession,
      base.maxLikesPerSession,
      0,
      15
    ),
    autoScheduleEnabled: Boolean(input.autoScheduleEnabled ?? base.autoScheduleEnabled),
    scheduleStartHour,
    scheduleEndHour,
    repeatEveryHours: clampInt(
      input.repeatEveryHours ?? base.repeatEveryHours,
      base.repeatEveryHours,
      1,
      48
    ),
  };
}

export function getConfig(): StoredConfig {
  if (configCache) return configCache;
  ensureDirs();
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<StoredConfig>;
      configCache = {
        port: clampInt(raw.port, 3849, 1024, 65535),
        token: typeof raw.token === 'string' && raw.token.length >= 16
          ? raw.token
          : crypto.randomBytes(16).toString('hex'),
        settings: sanitizeSettings(raw.settings || {}),
      };
      return configCache;
    } catch {
      // Nếu file hỏng thì tạo lại bản sạch
    }
  }
  configCache = {
    port: clampInt(process.env.PC_BROWSER_PORT, 3849, 1024, 65535),
    token: crypto.randomBytes(16).toString('hex'),
    settings: { ...DEFAULT_SETTINGS },
  };
  writeJsonAtomic(CONFIG_PATH, configCache);
  return configCache;
}

export function getSettings(): SurfSettings {
  return { ...getConfig().settings };
}

export function updateSettings(patch: Partial<SurfSettings>): SurfSettings {
  const cfg = getConfig();
  cfg.settings = sanitizeSettings(patch, cfg.settings);
  writeJsonAtomic(CONFIG_PATH, cfg);
  return { ...cfg.settings };
}

export function rotateToken(): string {
  const cfg = getConfig();
  cfg.token = crypto.randomBytes(16).toString('hex');
  writeJsonAtomic(CONFIG_PATH, cfg);
  return cfg.token;
}

export function formatProxySummary(proxy?: ProxyConfig): string {
  if (!proxy?.enabled || !proxy.host || !proxy.port) return '';
  const base = `${proxy.type.toUpperCase()}://${proxy.host}:${proxy.port}`;
  return proxy.username ? `${base} (có auth)` : base;
}

function loadProfiles(): BrowserProfileRecord[] {
  if (profilesCache) return profilesCache;
  ensureDirs();
  if (fs.existsSync(PROFILES_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(PROFILES_PATH, 'utf8')) as Partial<StoredProfiles>;
      const list = Array.isArray(raw.profiles) ? raw.profiles : [];
      // Khi vừa khởi động lại trạm PC, các trạng thái đang chạy dở trở về sẵn sàng
      for (const p of list) {
        if (p.status === 'surfing' || p.status === 'queued' || p.status === 'manual') {
          p.status = p.fbUid ? 'ready' : 'new';
        }
      }
      profilesCache = list;
      return profilesCache;
    } catch {
      profilesCache = [];
      return profilesCache;
    }
  }
  profilesCache = [];
  return profilesCache;
}

function saveProfiles(): void {
  writeJsonAtomic(PROFILES_PATH, { profiles: loadProfiles() });
}

export function listProfiles(): BrowserProfileRecord[] {
  const today = vnDateKey();
  const list = loadProfiles();
  let changed = false;
  for (const p of list) {
    if (p.todayKey !== today) {
      p.todayKey = today;
      p.todaySessions = 0;
      changed = true;
    }
  }
  if (changed) saveProfiles();
  return list;
}

export function getProfile(id: string): BrowserProfileRecord | undefined {
  return listProfiles().find((p) => p.id === id);
}

export function getProfileDir(id: string): string {
  // Bảo vệ chống path traversal
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('Mã hồ sơ không hợp lệ');
  return path.join(PROFILES_DIR, safeId);
}

export function normalizeProxyInput(
  input: Partial<ProxyConfig> | null | undefined,
  existing?: ProxyConfig
): ProxyConfig | undefined {
  if (!input || !input.enabled) return undefined;
  const type =
    input.type === 'https' || input.type === 'socks5' || input.type === 'http'
      ? input.type
      : 'http';
  const host = String(input.host || '').trim();
  const port = Math.round(Number(input.port));
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Địa chỉ hoặc cổng proxy không hợp lệ');
  }
  let username = String(input.username || '').trim();
  let password = typeof input.password === 'string' ? input.password : '';

  // Giữ lại tài khoản/mật khẩu proxy cũ nếu người dùng không gõ lại và không đổi host/port/type
  const sameEndpoint =
    existing?.enabled &&
    existing.type === type &&
    existing.host === host &&
    existing.port === port;
  if (sameEndpoint && !username && !password && existing?.username) {
    username = existing.username;
    password = existing.password || '';
  } else if (sameEndpoint && username === existing?.username && !password && existing?.password) {
    password = existing.password;
  }

  return {
    enabled: true,
    type,
    host,
    port,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
  };
}

export function createProfile(input: {
  name: string;
  note?: string;
  enabled?: boolean;
  proxy?: Partial<ProxyConfig> | null;
}): BrowserProfileRecord {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Cần nhập tên cho hồ sơ nick');
  const now = Date.now();
  const rec: BrowserProfileRecord = {
    id: `fb_${crypto.randomBytes(6).toString('hex')}`,
    name,
    note: String(input.note || '').trim(),
    enabled: input.enabled ?? true,
    proxy: normalizeProxyInput(input.proxy),
    status: 'new',
    fbName: '',
    fbUid: '',
    lastSurfedAt: 0,
    lastError: '',
    totalSessions: 0,
    todaySessions: 0,
    todayKey: vnDateKey(now),
    createdAt: now,
    updatedAt: now,
  };
  const list = loadProfiles();
  list.push(rec);
  saveProfiles();
  return rec;
}

export function updateProfile(
  id: string,
  patch: Partial<{
    name: string;
    note: string;
    enabled: boolean;
    proxy: Partial<ProxyConfig> | null;
    status: BrowserProfileRecord['status'];
    fbName: string;
    fbUid: string;
    lastSurfedAt: number;
    lastError: string;
    incrementSession: boolean;
  }>
): BrowserProfileRecord {
  const list = loadProfiles();
  const rec = list.find((p) => p.id === id);
  if (!rec) throw new Error('Không tìm thấy hồ sơ nick');
  const now = Date.now();
  const today = vnDateKey(now);
  if (rec.todayKey !== today) {
    rec.todayKey = today;
    rec.todaySessions = 0;
  }
  if (patch.name !== undefined) {
    const n = String(patch.name).trim();
    if (!n) throw new Error('Tên hồ sơ không được để trống');
    rec.name = n;
  }
  if (patch.note !== undefined) rec.note = String(patch.note).trim();
  if (patch.enabled !== undefined) rec.enabled = Boolean(patch.enabled);
  if (patch.proxy !== undefined) rec.proxy = normalizeProxyInput(patch.proxy, rec.proxy);
  if (patch.status !== undefined) rec.status = patch.status;
  if (patch.fbName !== undefined) rec.fbName = patch.fbName;
  if (patch.fbUid !== undefined) rec.fbUid = patch.fbUid;
  if (patch.lastSurfedAt !== undefined) rec.lastSurfedAt = patch.lastSurfedAt;
  if (patch.lastError !== undefined) rec.lastError = patch.lastError;
  if (patch.incrementSession) {
    rec.totalSessions += 1;
    rec.todaySessions += 1;
  }
  rec.updatedAt = now;
  saveProfiles();
  return rec;
}

export function deleteProfile(id: string): void {
  const list = loadProfiles();
  const idx = list.findIndex((p) => p.id === id);
  if (idx < 0) throw new Error('Không tìm thấy hồ sơ nick');
  list.splice(idx, 1);
  saveProfiles();
  const dir = getProfileDir(id);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function toProfileView(
  rec: BrowserProfileRecord,
  live: LiveSessionInfo | null
): BrowserProfileView {
  return {
    id: rec.id,
    name: rec.name,
    note: rec.note,
    enabled: rec.enabled,
    proxyEnabled: Boolean(rec.proxy?.enabled),
    proxySummary: formatProxySummary(rec.proxy),
    proxyType: rec.proxy?.enabled ? rec.proxy.type : '',
    proxyHost: rec.proxy?.enabled ? rec.proxy.host : '',
    proxyPort: rec.proxy?.enabled ? rec.proxy.port : 0,
    proxyUsername: rec.proxy?.enabled ? rec.proxy.username || '' : '',
    proxyHasAuth: Boolean(rec.proxy?.enabled && (rec.proxy.username || rec.proxy.password)),
    status: rec.status,
    fbName: rec.fbName,
    fbUid: rec.fbUid,
    lastSurfedAt: rec.lastSurfedAt,
    lastError: rec.lastError,
    totalSessions: rec.totalSessions,
    todaySessions: rec.todaySessions,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    live,
  };
}

function loadLogs(): ActivityLogEntry[] {
  if (logsCache) return logsCache;
  ensureDirs();
  if (fs.existsSync(LOGS_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(LOGS_PATH, 'utf8')) as ActivityLogEntry[];
      logsCache = Array.isArray(parsed) ? parsed.slice(0, MAX_LOGS) : [];
      return logsCache;
    } catch {
      logsCache = [];
      return logsCache;
    }
  }
  logsCache = [];
  return logsCache;
}

export function listLogs(): ActivityLogEntry[] {
  return [...loadLogs()];
}

export function pushLog(
  level: ActivityLogEntry['level'],
  message: string,
  profile?: { id: string; name: string }
): ActivityLogEntry {
  const entry: ActivityLogEntry = {
    id: crypto.randomBytes(5).toString('hex'),
    at: Date.now(),
    level,
    ...(profile ? { profileId: profile.id, profileName: profile.name } : {}),
    message,
  };
  const logs = loadLogs();
  logs.unshift(entry);
  if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;
  try {
    writeJsonAtomic(LOGS_PATH, logs);
  } catch {
    // Không làm gián đoạn luồng chạy nếu ghi log chậm
  }
  return entry;
}

export function clearLogs(): void {
  logsCache = [];
  writeJsonAtomic(LOGS_PATH, []);
}
