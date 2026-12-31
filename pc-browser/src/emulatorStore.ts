import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  EmulatorAppPreset,
  EmulatorDeviceSpec,
  EmulatorInstanceMeta,
  EmulatorPhonePreset,
  EmulatorSettings,
  EmulatorTargetApp,
} from './emulatorTypes.js';
import {
  DATA_DIR,
  getProxy,
  normalizeProxyInput,
  proxyRecordToConfig,
  vnDateKey,
} from './store.js';
import type { ProxyConfig } from './types.js';

const EMULATORS_PATH = path.join(DATA_DIR, 'emulators.json');

export const EMULATOR_PHONE_PRESETS: EmulatorPhonePreset[] = [
  {
    id: 'samsung-s23u',
    label: 'Samsung Galaxy S23 Ultra',
    manufacturer: 'samsung',
    model: 'SM-S918B',
    tac: '35847253',
    width: 720,
    height: 1280,
    dpi: 320,
  },
  {
    id: 'samsung-a54',
    label: 'Samsung Galaxy A54 5G',
    manufacturer: 'samsung',
    model: 'SM-A546E',
    tac: '35472819',
    width: 720,
    height: 1280,
    dpi: 320,
  },
  {
    id: 'xiaomi-rn13',
    label: 'Xiaomi Redmi Note 13 Pro',
    manufacturer: 'Xiaomi',
    model: '2312DRA50G',
    tac: '86529406',
    width: 720,
    height: 1280,
    dpi: 320,
  },
  {
    id: 'oppo-reno11',
    label: 'OPPO Reno11 5G',
    manufacturer: 'OPPO',
    model: 'CPH2599',
    tac: '86910306',
    width: 720,
    height: 1280,
    dpi: 320,
  },
  {
    id: 'vivo-v30',
    label: 'vivo V30 5G',
    manufacturer: 'vivo',
    model: 'V2318',
    tac: '86382106',
    width: 720,
    height: 1280,
    dpi: 320,
  },
  {
    id: 'pixel-8',
    label: 'Google Pixel 8',
    manufacturer: 'Google',
    model: 'Pixel 8',
    tac: '35920471',
    width: 720,
    height: 1280,
    dpi: 320,
  },
  {
    id: 'realme-12',
    label: 'realme 12 Pro',
    manufacturer: 'realme',
    model: 'RMX3842',
    tac: '86492006',
    width: 720,
    height: 1280,
    dpi: 320,
  },
];

export const EMULATOR_APP_PRESETS: EmulatorAppPreset[] = [
  {
    id: 'facebook',
    label: 'Facebook',
    packages: ['com.facebook.katana'],
    defaultPauseMinSec: 4,
    defaultPauseMaxSec: 14,
  },
  {
    id: 'facebook_lite',
    label: 'Facebook Lite',
    packages: ['com.facebook.lite'],
    defaultPauseMinSec: 4,
    defaultPauseMaxSec: 13,
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    packages: ['com.ss.android.ugc.trill', 'com.zhiliaoapp.musically'],
    defaultPauseMinSec: 6,
    defaultPauseMaxSec: 20,
  },
  {
    id: 'instagram',
    label: 'Instagram',
    packages: ['com.instagram.android'],
    defaultPauseMinSec: 4,
    defaultPauseMaxSec: 12,
  },
  {
    id: 'threads',
    label: 'Threads',
    packages: ['com.instagram.barcelona'],
    defaultPauseMinSec: 4,
    defaultPauseMaxSec: 12,
  },
  {
    id: 'zalo',
    label: 'Zalo',
    packages: ['com.zing.zalo'],
    defaultPauseMinSec: 4,
    defaultPauseMaxSec: 12,
  },
  {
    id: 'shopee',
    label: 'Shopee',
    packages: ['com.shopee.vn'],
    defaultPauseMinSec: 4,
    defaultPauseMaxSec: 12,
  },
  {
    id: 'current',
    label: 'Lướt app đang mở',
    packages: [],
    defaultPauseMinSec: 4,
    defaultPauseMaxSec: 14,
  },
];

export const EMULATOR_RESOLUTIONS = [
  { label: '540 × 960 (Nhẹ, tiết kiệm RAM)', width: 540, height: 960, dpi: 240 },
  { label: '720 × 1280 (Chuẩn, khuyên dùng)', width: 720, height: 1280, dpi: 320 },
  { label: '1080 × 1920 (Nét cao)', width: 1080, height: 1920, dpi: 420 },
];

export const EMULATOR_CPU_OPTIONS = [1, 2, 3, 4];
/** Chỉ gồm các mức RAM mà lệnh `ldconsole modify --memory` nhận */
export const EMULATOR_MEMORY_OPTIONS = [1024, 1536, 2048, 4096];
export const EMULATOR_DEFAULT_GROUPS = ['Facebook', 'TikTok', 'Zalo', 'Shopee', 'Instagram', 'Nuôi nick', 'Khác'];

export const DEFAULT_EMULATOR_SETTINGS: EmulatorSettings = {
  ldplayerDir: '',
  adbPath: '',
  concurrency: 2,
  minMinutes: 4,
  maxMinutes: 8,
  swipePauseMinSec: 4,
  swipePauseMaxSec: 14,
  autoBootOnRun: true,
  autoQuitAfterRun: false,
  tapInteractionEnabled: false,
  maxInteractionsPerSession: 2,
  autoScheduleEnabled: false,
  scheduleStartHour: 8,
  scheduleEndHour: 22,
  repeatEveryHours: 4,
};

interface StoredEmulators {
  settings: EmulatorSettings;
  metas: Record<string, EmulatorInstanceMeta>;
}

let cache: StoredEmulators | null = null;
let detectedPathsCache: { at: number; ldplayerDir: string; ldconsolePath: string; adbPath: string } | null = null;

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeTargetApp(raw: unknown): EmulatorTargetApp {
  const found = EMULATOR_APP_PRESETS.find((a) => a.id === raw);
  return found ? found.id : 'facebook';
}

/** Sinh mã IMEI 15 chữ số đúng chuẩn kiểm tra Luhn từ tiền tố TAC */
export function generateValidImei(tac = '35847253'): string {
  const prefix = tac.replace(/\D/g, '').slice(0, 8).padEnd(8, '5');
  let body = prefix;
  while (body.length < 14) {
    body += String(Math.floor(Math.random() * 10));
  }
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let d = Number(body[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

export function generateVnPhoneNumber(): string {
  const prefixes = ['090', '091', '093', '096', '097', '098', '035', '036', '038', '070', '086'];
  const p = prefixes[Math.floor(Math.random() * prefixes.length)]!;
  let rest = '';
  for (let i = 0; i < 7; i++) rest += String(Math.floor(Math.random() * 10));
  return `${p}${rest}`;
}

export function generateRandomDeviceSpec(
  presetId?: string,
  overrides?: Partial<EmulatorDeviceSpec>
): EmulatorDeviceSpec {
  const preset =
    (presetId ? EMULATOR_PHONE_PRESETS.find((p) => p.id === presetId) : undefined) ||
    EMULATOR_PHONE_PRESETS[Math.floor(Math.random() * EMULATOR_PHONE_PRESETS.length)]!;
  return {
    manufacturer: overrides?.manufacturer?.trim() || preset.manufacturer,
    model: overrides?.model?.trim() || preset.model,
    imei: overrides?.imei?.trim() || generateValidImei(preset.tac),
    phoneNumber: overrides?.phoneNumber?.trim() || generateVnPhoneNumber(),
    resolutionWidth: clampInt(overrides?.resolutionWidth, preset.width, 360, 1440),
    resolutionHeight: clampInt(overrides?.resolutionHeight, preset.height, 640, 2560),
    dpi: clampInt(overrides?.dpi, preset.dpi, 160, 480),
    cpu: clampInt(overrides?.cpu, 2, 1, 4),
    memoryMb: clampInt(overrides?.memoryMb, 2048, 1024, 8192),
  };
}

export function sanitizeEmulatorSettings(
  input: Partial<EmulatorSettings>,
  base = DEFAULT_EMULATOR_SETTINGS
): EmulatorSettings {
  const minMinutes = clampInt(input.minMinutes ?? base.minMinutes, base.minMinutes, 1, 60);
  const maxMinutes = Math.max(
    minMinutes,
    clampInt(input.maxMinutes ?? base.maxMinutes, base.maxMinutes, 1, 90)
  );
  const swipePauseMinSec = clampInt(
    input.swipePauseMinSec ?? base.swipePauseMinSec,
    base.swipePauseMinSec,
    2,
    60
  );
  const swipePauseMaxSec = Math.max(
    swipePauseMinSec,
    clampInt(input.swipePauseMaxSec ?? base.swipePauseMaxSec, base.swipePauseMaxSec, 2, 120)
  );
  return {
    ldplayerDir:
      typeof input.ldplayerDir === 'string' ? input.ldplayerDir.trim() : base.ldplayerDir,
    adbPath: typeof input.adbPath === 'string' ? input.adbPath.trim() : base.adbPath,
    concurrency: clampInt(input.concurrency ?? base.concurrency, base.concurrency, 1, 12),
    minMinutes,
    maxMinutes,
    swipePauseMinSec,
    swipePauseMaxSec,
    autoBootOnRun: Boolean(input.autoBootOnRun ?? base.autoBootOnRun),
    autoQuitAfterRun: Boolean(input.autoQuitAfterRun ?? base.autoQuitAfterRun),
    tapInteractionEnabled: Boolean(input.tapInteractionEnabled ?? base.tapInteractionEnabled),
    maxInteractionsPerSession: clampInt(
      input.maxInteractionsPerSession ?? base.maxInteractionsPerSession,
      base.maxInteractionsPerSession,
      0,
      20
    ),
    autoScheduleEnabled: Boolean(input.autoScheduleEnabled ?? base.autoScheduleEnabled),
    scheduleStartHour: clampInt(
      input.scheduleStartHour ?? base.scheduleStartHour,
      base.scheduleStartHour,
      0,
      23
    ),
    scheduleEndHour: clampInt(
      input.scheduleEndHour ?? base.scheduleEndHour,
      base.scheduleEndHour,
      1,
      24
    ),
    repeatEveryHours: clampInt(
      input.repeatEveryHours ?? base.repeatEveryHours,
      base.repeatEveryHours,
      1,
      48
    ),
  };
}

function loadStore(): StoredEmulators {
  if (cache) return cache;
  try {
    if (fs.existsSync(EMULATORS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(EMULATORS_PATH, 'utf8')) as Partial<StoredEmulators>;
      cache = {
        settings: sanitizeEmulatorSettings(parsed.settings || {}),
        metas: parsed.metas && typeof parsed.metas === 'object' ? parsed.metas : {},
      };
      return cache;
    }
  } catch {
    // Khởi tạo mới nếu tệp cũ hỏng
  }
  cache = { settings: { ...DEFAULT_EMULATOR_SETTINGS }, metas: {} };
  return cache;
}

function saveStore(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${EMULATORS_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(loadStore(), null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, EMULATORS_PATH);
}

export function getEmulatorSettings(): EmulatorSettings {
  return { ...loadStore().settings };
}

export function updateEmulatorSettings(patch: Partial<EmulatorSettings>): EmulatorSettings {
  const st = loadStore();
  st.settings = sanitizeEmulatorSettings(patch, st.settings);
  detectedPathsCache = null;
  saveStore();
  return { ...st.settings };
}

export function getEmulatorMeta(index: number): EmulatorInstanceMeta {
  const st = loadStore();
  const key = String(index);
  const today = vnDateKey();
  const existing = st.metas[key];
  if (existing) {
    if (existing.todayKey !== today) {
      existing.todayKey = today;
      existing.todaySessions = 0;
      saveStore();
    }
    return existing;
  }
  return {
    index,
    group: 'Facebook',
    note: '',
    enabled: true,
    targetApp: 'facebook',
    lastSurfedAt: 0,
    lastError: '',
    totalSessions: 0,
    todaySessions: 0,
    todayKey: today,
    updatedAt: 0,
  };
}

export function listAllEmulatorMetas(): EmulatorInstanceMeta[] {
  return Object.values(loadStore().metas);
}

export function upsertEmulatorMeta(
  index: number,
  patch: Partial<{
    group: string;
    note: string;
    enabled: boolean;
    targetApp: EmulatorTargetApp;
    proxyId: string | null;
    proxy: Partial<ProxyConfig> | null;
    device: EmulatorDeviceSpec;
    lastSurfedAt: number;
    lastError: string;
    incrementSession: boolean;
  }>
): EmulatorInstanceMeta {
  const st = loadStore();
  const key = String(index);
  const cur = { ...getEmulatorMeta(index) };

  if (patch.group !== undefined) cur.group = patch.group.trim() || 'Facebook';
  if (patch.note !== undefined) cur.note = patch.note.trim();
  if (patch.enabled !== undefined) cur.enabled = Boolean(patch.enabled);
  if (patch.targetApp !== undefined) cur.targetApp = normalizeTargetApp(patch.targetApp);
  if (patch.device !== undefined) cur.device = patch.device;
  if (patch.lastSurfedAt !== undefined) cur.lastSurfedAt = patch.lastSurfedAt;
  if (patch.lastError !== undefined) cur.lastError = patch.lastError;
  if (patch.incrementSession) {
    const today = vnDateKey();
    if (cur.todayKey !== today) {
      cur.todayKey = today;
      cur.todaySessions = 0;
    }
    cur.todaySessions += 1;
    cur.totalSessions += 1;
  }

  if (patch.proxyId !== undefined) {
    if (!patch.proxyId) {
      delete cur.proxyId;
    } else {
      if (!getProxy(patch.proxyId)) throw new Error('Proxy đã chọn không còn trong Kho Proxy');
      cur.proxyId = patch.proxyId;
      delete cur.proxy;
    }
  }
  if (patch.proxy !== undefined) {
    if (patch.proxy === null) {
      delete cur.proxy;
    } else {
      const normalized = normalizeProxyInput(patch.proxy, cur.proxy);
      if (normalized) {
        cur.proxy = normalized;
        delete cur.proxyId;
      } else {
        delete cur.proxy;
      }
    }
  }

  cur.updatedAt = Date.now();
  st.metas[key] = cur;
  saveStore();
  return cur;
}

export function deleteEmulatorMeta(index: number): void {
  const st = loadStore();
  delete st.metas[String(index)];
  saveStore();
}

export function resolveEmulatorProxy(
  meta: EmulatorInstanceMeta
): { config?: ProxyConfig; poolName: string } {
  if (meta.proxyId) {
    const pooled = getProxy(meta.proxyId);
    if (pooled) {
      return { config: proxyRecordToConfig(pooled), poolName: pooled.name };
    }
  }
  if (meta.proxy?.enabled) {
    return { config: meta.proxy, poolName: '' };
  }
  return { config: undefined, poolName: '' };
}

export function countEmulatorsUsingProxy(proxyId: string): number {
  return listAllEmulatorMetas().filter((m) => m.proxyId === proxyId).length;
}

export function clearProxyFromEmulators(proxyId: string): void {
  const st = loadStore();
  let changed = false;
  for (const m of Object.values(st.metas)) {
    if (m.proxyId === proxyId) {
      delete m.proxyId;
      changed = true;
    }
  }
  if (changed) saveStore();
}

/**
 * Đọc kiểu máy, IMEI và cấu hình thật mà LDPlayer đang lưu cho máy ảo.
 * Chỉ trả những mục có trong tệp, không tự bịa phần thiếu.
 */
export function readLdDeviceSpec(index: number): Partial<EmulatorDeviceSpec> {
  const { ldplayerDir } = detectEmulatorBinaries();
  if (!ldplayerDir) return {};
  try {
    const file = path.join(ldplayerDir, 'vms', 'config', `leidian${index}.config`);
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    const out: Partial<EmulatorDeviceSpec> = {};
    const str = (k: string): string => (typeof raw[k] === 'string' ? (raw[k] as string).trim() : '');
    const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);
    if (str('propertySettings.phoneManufacturer')) {
      out.manufacturer = str('propertySettings.phoneManufacturer');
    }
    if (str('propertySettings.phoneModel')) out.model = str('propertySettings.phoneModel');
    if (str('propertySettings.phoneIMEI')) out.imei = str('propertySettings.phoneIMEI');
    if (str('propertySettings.phoneNumber')) out.phoneNumber = str('propertySettings.phoneNumber');
    const cpu = num(raw['advancedSettings.cpuCount']);
    if (cpu > 0) out.cpu = cpu;
    const memory = num(raw['advancedSettings.memorySize']);
    if (memory > 0) out.memoryMb = memory;
    const res = raw['advancedSettings.resolution'] as { width?: unknown; height?: unknown } | undefined;
    if (res && num(res.width) > 0 && num(res.height) > 0) {
      out.resolutionWidth = num(res.width);
      out.resolutionHeight = num(res.height);
    }
    const dpi = num(raw['advancedSettings.resolutionDpi']);
    if (dpi > 0) out.dpi = dpi;
    return out;
  } catch {
    return {};
  }
}

/** Thông số đang dùng của máy ảo: ưu tiên số thật trong LDPlayer, rồi tới bản app đã ghi nhớ */
export function currentDeviceSpec(
  index: number,
  screen?: { width: number; height: number; dpi: number }
): EmulatorDeviceSpec {
  const saved = getEmulatorMeta(index).device;
  const real = readLdDeviceSpec(index);
  return {
    manufacturer: real.manufacturer || saved?.manufacturer || '',
    model: real.model || saved?.model || '',
    imei: real.imei || saved?.imei || '',
    phoneNumber: real.phoneNumber || saved?.phoneNumber || '',
    resolutionWidth:
      real.resolutionWidth || saved?.resolutionWidth || screen?.width || 720,
    resolutionHeight:
      real.resolutionHeight || saved?.resolutionHeight || screen?.height || 1280,
    dpi: real.dpi || saved?.dpi || screen?.dpi || 320,
    cpu: real.cpu || saved?.cpu || 2,
    memoryMb: real.memoryMb || saved?.memoryMb || 2048,
  };
}

function queryRegInstallDir(regKey: string): string {
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync('reg', ['query', regKey, '/v', 'InstallDir'], {
      encoding: 'utf8',
      timeout: 2_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = /InstallDir\s+REG_\w+\s+(.+)/i.exec(out);
    return m ? m[1]!.trim() : '';
  } catch {
    return '';
  }
}

function findWhereBinary(name: string): string {
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(cmd, [name], {
      encoding: 'utf8',
      timeout: 2_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const first = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    return first && fs.existsSync(first) ? first : '';
  } catch {
    return '';
  }
}

function resolveLdConsoleIn(dir: string): string {
  if (!dir) return '';
  const cleaned = dir.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return '';
  // Cho phép người dùng nhập thẳng đường dẫn tới ldconsole.exe hoặc thư mục cài LDPlayer
  if (cleaned.toLowerCase().endsWith('ldconsole.exe') && fs.existsSync(cleaned)) {
    return cleaned;
  }
  const candidate = path.join(cleaned, 'ldconsole.exe');
  if (fs.existsSync(candidate)) return candidate;
  const dnCandidate = path.join(cleaned, 'dnconsole.exe');
  if (fs.existsSync(dnCandidate)) return dnCandidate;
  return '';
}

export function detectEmulatorBinaries(force = false): {
  ldplayerDir: string;
  ldconsolePath: string;
  adbPath: string;
} {
  if (!force && detectedPathsCache && Date.now() - detectedPathsCache.at < 15_000) {
    return {
      ldplayerDir: detectedPathsCache.ldplayerDir,
      ldconsolePath: detectedPathsCache.ldconsolePath,
      adbPath: detectedPathsCache.adbPath,
    };
  }

  const settings = getEmulatorSettings();
  let ldconsolePath = resolveLdConsoleIn(settings.ldplayerDir);

  if (!ldconsolePath && process.platform === 'win32') {
    const regKeys = [
      'HKCU\\Software\\leidian\\ldplayer9',
      'HKCU\\Software\\leidian\\ldplayer',
      'HKCU\\Software\\ChangZhi2\\dnplayer',
      'HKLM\\SOFTWARE\\WOW6432Node\\leidian\\ldplayer9',
    ];
    for (const key of regKeys) {
      const dir = queryRegInstallDir(key);
      const found = resolveLdConsoleIn(dir);
      if (found) {
        ldconsolePath = found;
        break;
      }
    }
  }

  if (!ldconsolePath) {
    const commonDirs = [
      'C:\\LDPlayer\\LDPlayer9',
      'C:\\LDPlayer\\LDPlayer4.0',
      'C:\\LDPlayer\\LDPlayer4',
      'C:\\Program Files\\LDPlayer\\LDPlayer9',
      'C:\\ChangZhi\\LDPlayer9',
      'D:\\LDPlayer\\LDPlayer9',
      'D:\\LDPlayer\\LDPlayer4.0',
      'E:\\LDPlayer\\LDPlayer9',
    ];
    for (const dir of commonDirs) {
      try {
        const found = resolveLdConsoleIn(dir);
        if (found) {
          ldconsolePath = found;
          break;
        }
      } catch {
        // Bỏ qua ổ đĩa không tồn tại
      }
    }
  }

  const ldplayerDir = ldconsolePath ? path.dirname(ldconsolePath) : settings.ldplayerDir;

  // Ưu tiên adb.exe do người dùng cấu hình -> adb.exe đi kèm LDPlayer -> adb trên PATH hệ thống
  let adbPath = '';
  if (settings.adbPath && fs.existsSync(settings.adbPath)) {
    adbPath = settings.adbPath;
  } else if (ldplayerDir && fs.existsSync(path.join(ldplayerDir, 'adb.exe'))) {
    adbPath = path.join(ldplayerDir, 'adb.exe');
  } else {
    adbPath = findWhereBinary('adb');
  }

  detectedPathsCache = { at: Date.now(), ldplayerDir, ldconsolePath, adbPath };
  return { ldplayerDir, ldconsolePath, adbPath };
}
