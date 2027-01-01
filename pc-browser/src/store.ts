import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ActivityLogEntry,
  BrowserProfileRecord,
  BrowserProfileView,
  DeviceSpecs,
  LiveSessionInfo,
  ProfileScriptView,
  ProxyConfig,
  ProxyPoolRecord,
  ProxyPoolView,
  ProxyType,
  SurfSettings,
} from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const PROFILES_DIR = path.join(ROOT_DIR, 'profiles');

const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const PROFILES_PATH = path.join(DATA_DIR, 'profiles.json');
const PROXIES_PATH = path.join(DATA_DIR, 'proxies.json');
const LOGS_PATH = path.join(DATA_DIR, 'logs.json');
const MAX_LOGS = 250;

export const DEFAULT_GROUP = 'Facebook';
export const DEFAULT_START_URL = 'https://www.facebook.com/';
/** Hồ sơ không mở sẵn trang nào, để kịch bản hoặc người dùng tự mở */
export const NO_START_URL = 'about:blank';

interface StoredConfig {
  port: number;
  token: string;
  settings: SurfSettings;
}

interface StoredProfiles {
  profiles: BrowserProfileRecord[];
}

interface StoredProxies {
  proxies: ProxyPoolRecord[];
}

export const DEFAULT_SETTINGS: SurfSettings = {
  concurrency: 2,
  headless: false,
  remoteAutoClose: true,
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
let proxiesCache: ProxyPoolRecord[] | null = null;
let logsCache: ActivityLogEntry[] | null = null;

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(PROFILES_DIR, { recursive: true });
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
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

export function normalizeStartUrl(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return DEFAULT_START_URL;
  // Bản cũ từng thêm https:// vào trước
  if (/^(https?:\/\/)?about:blank\/?$/i.test(s)) return NO_START_URL;
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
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
    remoteAutoClose: Boolean(input.remoteAutoClose ?? base.remoteAutoClose),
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
        token:
          typeof raw.token === 'string' && raw.token.length >= 16
            ? raw.token
            : crypto.randomBytes(16).toString('hex'),
        settings: sanitizeSettings(raw.settings || {}),
      };
      return configCache;
    } catch {
      // Tạo lại bản sạch nếu file hỏng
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

/** So mã kết nối mà không để lộ đúng được mấy ký tự */
export function tokenMatches(provided: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(getConfig().token, 'utf8');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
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

export function formatProxySummary(
  proxy?: Pick<ProxyConfig, 'type' | 'host' | 'port' | 'username'> & { enabled?: boolean }
): string {
  if (!proxy || proxy.enabled === false || !proxy.host || !proxy.port) return '';
  const base = `${proxy.type.toUpperCase()}://${proxy.host}:${proxy.port}`;
  return proxy.username ? `${base} (có auth)` : base;
}

// ==================== KHO PROXY DÙNG CHUNG ====================

function loadProxies(): ProxyPoolRecord[] {
  if (proxiesCache) return proxiesCache;
  ensureDirs();
  if (fs.existsSync(PROXIES_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(PROXIES_PATH, 'utf8')) as Partial<StoredProxies>;
      proxiesCache = Array.isArray(raw.proxies) ? raw.proxies : [];
      return proxiesCache;
    } catch {
      proxiesCache = [];
      return proxiesCache;
    }
  }
  proxiesCache = [];
  return proxiesCache;
}

function saveProxies(): void {
  writeJsonAtomic(PROXIES_PATH, { proxies: loadProxies() });
}

export function listProxies(): ProxyPoolRecord[] {
  return loadProxies();
}

export function getProxy(id: string): ProxyPoolRecord | undefined {
  return loadProxies().find((p) => p.id === id);
}

export function proxyRecordToConfig(rec: ProxyPoolRecord): ProxyConfig {
  return {
    enabled: true,
    type: rec.type,
    host: rec.host,
    port: rec.port,
    ...(rec.username ? { username: rec.username } : {}),
    ...(rec.password ? { password: rec.password } : {}),
  };
}

function decodePart(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Phân tích 1 dòng proxy dạng `host:port`, `host:port:user:pass`, hoặc `socks5://user:pass@host:port` */
export function parseProxyLine(
  rawLine: string,
  fallbackType: ProxyType = 'http'
): { type: ProxyType; host: string; port: number; username?: string; password?: string; name?: string } | null {
  let line = rawLine.trim();
  if (!line || line.startsWith('#')) return null;

  // Hỗ trợ thêm tên gợi nhớ ở đầu hoặc sau dấu `|` (VD: "Viettel HCM | 103.1.2.3:8080:u:p")
  let name = '';
  if (line.includes('|')) {
    const [left, ...restParts] = line.split('|');
    const right = restParts.join('|').trim();
    if (right) {
      name = left!.trim();
      line = right;
    }
  }

  let type: ProxyType = fallbackType;
  let rest = line;
  const sm = rest.match(/^(https?|socks5h?):\/\/(.+)$/i);
  if (sm) {
    const sc = sm[1]!.toLowerCase();
    type = sc.startsWith('socks5') ? 'socks5' : sc === 'https' ? 'https' : 'http';
    rest = sm[2]!.replace(/\/+$/, '');
  }

  let host = '';
  let portStr = '';
  let username = '';
  let password = '';

  if (rest.includes('@')) {
    const at = rest.lastIndexOf('@');
    const auth = rest.slice(0, at);
    const hp = rest.slice(at + 1);
    const c = auth.indexOf(':');
    if (c >= 0) {
      username = decodePart(auth.slice(0, c));
      password = decodePart(auth.slice(c + 1));
    } else {
      username = decodePart(auth);
    }
    const idx = hp.lastIndexOf(':');
    if (idx > 0) {
      host = hp.slice(0, idx).trim();
      portStr = hp.slice(idx + 1).trim();
    }
  } else {
    const parts = rest.split(':');
    if (parts.length === 2 && /^\d{1,5}$/.test(parts[1]!)) {
      host = parts[0]!.trim();
      portStr = parts[1]!.trim();
    } else if (parts.length >= 4 && /^\d{1,5}$/.test(parts[1]!)) {
      host = parts[0]!.trim();
      portStr = parts[1]!.trim();
      username = parts[2]!.trim();
      password = parts.slice(3).join(':');
    }
  }

  const port = Number(portStr);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return {
    type,
    host,
    port,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    ...(name ? { name } : {}),
  };
}

export function createProxy(input: {
  name?: string;
  type?: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
  note?: string;
}): ProxyPoolRecord {
  const type: ProxyType =
    input.type === 'https' || input.type === 'socks5' || input.type === 'http'
      ? input.type
      : 'http';
  const host = String(input.host || '').trim();
  const port = Math.round(Number(input.port));
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Địa chỉ hoặc cổng proxy không hợp lệ');
  }
  const now = Date.now();
  const rec: ProxyPoolRecord = {
    id: `px_${crypto.randomBytes(5).toString('hex')}`,
    name: String(input.name || '').trim() || `${host}:${port}`,
    type,
    host,
    port,
    ...(input.username?.trim() ? { username: input.username.trim() } : {}),
    ...(input.password ? { password: input.password } : {}),
    note: String(input.note || '').trim(),
    lastIp: '',
    lastCountry: '',
    lastLatencyMs: 0,
    lastCheckedAt: 0,
    lastError: '',
    createdAt: now,
    updatedAt: now,
  };
  const list = loadProxies();
  list.push(rec);
  saveProxies();
  return rec;
}

export function bulkCreateProxies(
  rawText: string,
  defaultType: ProxyType = 'http'
): { added: ProxyPoolRecord[]; invalidLines: number } {
  const lines = rawText.split(/\r?\n/);
  const added: ProxyPoolRecord[] = [];
  let invalidLines = 0;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const parsed = parseProxyLine(line, defaultType);
    if (!parsed) {
      invalidLines += 1;
      continue;
    }
    added.push(
      createProxy({
        name: parsed.name || `${parsed.host}:${parsed.port}`,
        type: parsed.type,
        host: parsed.host,
        port: parsed.port,
        username: parsed.username,
        password: parsed.password,
      })
    );
  }
  return { added, invalidLines };
}

export function updateProxy(
  id: string,
  patch: Partial<{
    name: string;
    type: ProxyType;
    host: string;
    port: number;
    username: string;
    password: string;
    note: string;
    lastIp: string;
    lastCountry: string;
    lastLatencyMs: number;
    lastCheckedAt: number;
    lastError: string;
  }>
): ProxyPoolRecord {
  const list = loadProxies();
  const rec = list.find((p) => p.id === id);
  if (!rec) throw new Error('Không tìm thấy proxy trong kho');

  if (patch.name !== undefined) rec.name = String(patch.name).trim() || `${rec.host}:${rec.port}`;
  if (patch.type === 'http' || patch.type === 'https' || patch.type === 'socks5') {
    rec.type = patch.type;
  }
  if (patch.host !== undefined) {
    const h = String(patch.host).trim();
    if (!h) throw new Error('Địa chỉ proxy không được để trống');
    rec.host = h;
  }
  if (patch.port !== undefined) {
    const port = Math.round(Number(patch.port));
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Cổng proxy không hợp lệ');
    }
    rec.port = port;
  }
  if (patch.username !== undefined) {
    const u = String(patch.username).trim();
    if (u) rec.username = u;
    else delete rec.username;
  }
  if (patch.password !== undefined && patch.password !== '') {
    rec.password = patch.password;
  }
  if (patch.note !== undefined) rec.note = String(patch.note).trim();
  if (patch.lastIp !== undefined) rec.lastIp = patch.lastIp;
  if (patch.lastCountry !== undefined) rec.lastCountry = patch.lastCountry;
  if (patch.lastLatencyMs !== undefined) rec.lastLatencyMs = patch.lastLatencyMs;
  if (patch.lastCheckedAt !== undefined) rec.lastCheckedAt = patch.lastCheckedAt;
  if (patch.lastError !== undefined) rec.lastError = patch.lastError;

  rec.updatedAt = Date.now();
  saveProxies();
  return rec;
}

export function deleteProxy(id: string): void {
  const list = loadProxies();
  const idx = list.findIndex((p) => p.id === id);
  if (idx < 0) throw new Error('Không tìm thấy proxy trong kho');
  list.splice(idx, 1);
  saveProxies();

  // Gỡ liên kết proxyId ở các hồ sơ đang dùng proxy này
  let profilesChanged = false;
  for (const prof of loadProfiles()) {
    if (prof.proxyId === id) {
      delete prof.proxyId;
      profilesChanged = true;
    }
  }
  if (profilesChanged) saveProfiles();
}

export function toProxyPoolView(rec: ProxyPoolRecord): ProxyPoolView {
  const assignedCount = loadProfiles().filter((p) => p.proxyId === rec.id).length;
  return {
    id: rec.id,
    name: rec.name,
    type: rec.type,
    host: rec.host,
    port: rec.port,
    username: rec.username || '',
    hasAuth: Boolean(rec.username || rec.password),
    summary: formatProxySummary(rec),
    note: rec.note,
    assignedCount,
    lastIp: rec.lastIp,
    lastCountry: rec.lastCountry,
    lastLatencyMs: rec.lastLatencyMs,
    lastCheckedAt: rec.lastCheckedAt,
    lastError: rec.lastError,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

// ==================== HỒ SƠ MÁY ẢO ====================

function loadProfiles(): BrowserProfileRecord[] {
  if (profilesCache) return profilesCache;
  ensureDirs();
  if (fs.existsSync(PROFILES_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(PROFILES_PATH, 'utf8')) as Partial<StoredProfiles>;
      const list = Array.isArray(raw.profiles) ? raw.profiles : [];
      let migrated = false;
      for (const p of list) {
        if (!p.group) {
          p.group = DEFAULT_GROUP;
          migrated = true;
        }
        if (!p.startUrl) {
          p.startUrl = DEFAULT_START_URL;
          migrated = true;
        }
        if (p.status === 'surfing' || p.status === 'queued' || p.status === 'manual') {
          p.status = p.fbUid ? 'ready' : 'new';
        }
      }
      profilesCache = list;
      if (migrated) saveProfiles();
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

export function listGroups(): string[] {
  const set = new Set<string>([DEFAULT_GROUP]);
  for (const p of listProfiles()) {
    if (p.group?.trim()) set.add(p.group.trim());
  }
  return [...set];
}

export function getProfile(id: string): BrowserProfileRecord | undefined {
  return listProfiles().find((p) => p.id === id);
}

export function getProfileDir(id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('Mã hồ sơ không hợp lệ');
  return path.join(PROFILES_DIR, safeId);
}

export function resolveProfileProxy(
  profile: BrowserProfileRecord
): { config?: ProxyConfig; poolName: string } {
  if (profile.proxyId) {
    const pooled = getProxy(profile.proxyId);
    if (pooled) {
      return { config: proxyRecordToConfig(pooled), poolName: pooled.name };
    }
  }
  if (profile.proxy?.enabled) {
    return { config: profile.proxy, poolName: '' };
  }
  return { config: undefined, poolName: '' };
}

/** Tên card gọn cho người đọc: "NVIDIA GeForce RTX 3060" thay vì cả chuỗi ANGLE */
function shortGpu(raw: string): string {
  const full = raw.replace(/,?\s*or similar\s*$/i, '');
  const inner = full.match(/ANGLE \((.+)\)$/)?.[1] || full;
  const parts = inner.split(',').map((x) => x.trim());
  const name = parts.length > 1 ? parts[1]! : parts[0]!;
  return name
    .replace(/\(R\)|\(TM\)/gi, '')
    .replace(/ANGLE Metal Renderer:\s*/i, '')
    .replace(/\s*(Direct3D|vs_|OpenGL).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function readProfileDevice(profileId: string): DeviceSpecs | null {
  try {
    const devicePath = path.join(getProfileDir(profileId), 'device.json');
    if (!fs.existsSync(devicePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(devicePath, 'utf8')) as {
      osKey?: string;
      window?: [number, number];
      fingerprint?: {
        screen?: { width?: number; height?: number };
        navigator?: { hardwareConcurrency?: number };
      };
      webglConfig?: [string, string];
    };
    const w = parsed.fingerprint?.screen?.width || parsed.window?.[0] || 0;
    const h = parsed.fingerprint?.screen?.height || parsed.window?.[1] || 0;
    return {
      os: parsed.osKey === 'macos' ? 'macOS' : parsed.osKey === 'linux' ? 'Linux' : 'Windows',
      screen: w && h ? `${w} × ${h}` : '',
      gpu: shortGpu(parsed.webglConfig?.[1] || parsed.webglConfig?.[0] || ''),
      cpu: parsed.fingerprint?.navigator?.hardwareConcurrency || 0,
    };
  } catch {
    return null;
  }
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
  group?: string;
  startUrl?: string;
  note?: string;
  enabled?: boolean;
  proxyId?: string;
  proxy?: Partial<ProxyConfig> | null;
}): BrowserProfileRecord {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Cần nhập tên cho hồ sơ');
  const proxyId = String(input.proxyId || '').trim();
  if (proxyId && !getProxy(proxyId)) {
    throw new Error('Proxy đã chọn không còn tồn tại trong kho');
  }
  const now = Date.now();
  const rec: BrowserProfileRecord = {
    id: `fb_${crypto.randomBytes(6).toString('hex')}`,
    name,
    group: String(input.group || '').trim() || DEFAULT_GROUP,
    startUrl: normalizeStartUrl(input.startUrl),
    note: String(input.note || '').trim(),
    enabled: input.enabled ?? true,
    ...(proxyId ? { proxyId } : {}),
    proxy: proxyId ? undefined : normalizeProxyInput(input.proxy),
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
    group: string;
    startUrl: string;
    note: string;
    enabled: boolean;
    proxyId: string | null;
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
  if (!rec) throw new Error('Không tìm thấy hồ sơ');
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
  if (patch.group !== undefined) {
    rec.group = String(patch.group).trim() || DEFAULT_GROUP;
  }
  if (patch.startUrl !== undefined) {
    rec.startUrl = normalizeStartUrl(patch.startUrl);
  }
  if (patch.note !== undefined) rec.note = String(patch.note).trim();
  if (patch.enabled !== undefined) rec.enabled = Boolean(patch.enabled);

  if (patch.proxyId !== undefined) {
    const nextId = String(patch.proxyId || '').trim();
    if (nextId) {
      if (!getProxy(nextId)) throw new Error('Proxy đã chọn không tồn tại trong kho');
      rec.proxyId = nextId;
      rec.proxy = undefined;
    } else {
      delete rec.proxyId;
    }
  }
  if (patch.proxy !== undefined && !rec.proxyId) {
    rec.proxy = normalizeProxyInput(patch.proxy, rec.proxy);
  }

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
  if (idx < 0) throw new Error('Không tìm thấy hồ sơ');
  list.splice(idx, 1);
  saveProfiles();
  const dir = getProfileDir(id);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function toProfileView(
  rec: BrowserProfileRecord,
  live: LiveSessionInfo | null,
  scripts: ProfileScriptView[] = []
): BrowserProfileView {
  const device = readProfileDevice(rec.id);
  const { config: resolvedProxy, poolName } = resolveProfileProxy(rec);
  return {
    id: rec.id,
    name: rec.name,
    group: rec.group || DEFAULT_GROUP,
    startUrl: rec.startUrl || DEFAULT_START_URL,
    note: rec.note,
    enabled: rec.enabled,
    proxyId: rec.proxyId && poolName ? rec.proxyId : '',
    proxyName: poolName,
    proxyEnabled: Boolean(resolvedProxy?.enabled),
    proxySummary: formatProxySummary(resolvedProxy),
    proxyType: resolvedProxy?.enabled ? resolvedProxy.type : '',
    proxyHost: resolvedProxy?.enabled ? resolvedProxy.host : '',
    proxyPort: resolvedProxy?.enabled ? resolvedProxy.port : 0,
    proxyUsername: resolvedProxy?.enabled ? resolvedProxy.username || '' : '',
    proxyHasAuth: Boolean(
      resolvedProxy?.enabled && (resolvedProxy.username || resolvedProxy.password)
    ),
    deviceSummary: device
      ? [device.os, device.screen, device.cpu && `${device.cpu} CPU`].filter(Boolean).join(', ')
      : '',
    device,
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
    scripts,
  };
}

// ==================== NHẬT KÝ ====================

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
    // Bỏ qua lỗi ghi đĩa tạm thời
  }
  return entry;
}

export function clearLogs(): void {
  logsCache = [];
  writeJsonAtomic(LOGS_PATH, []);
}
