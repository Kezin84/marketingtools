import fs from 'node:fs';
import path from 'node:path';
import { launchOptions } from 'camoufox-js';
import { generateFingerprint } from 'camoufox-js/dist/fingerprints.js';
import { CamoufoxFetcher, camoufoxPath, installedVerStr } from 'camoufox-js/dist/pkgman.js';
import { getPossiblePairs } from 'camoufox-js/dist/webgl/sample.js';
import { firefox, type BrowserContext } from 'playwright-core';
import { ensureBrowserProxyBridge, stopBrowserProxyBridge } from './browserProxyBridge.js';
import { getProfileDir, resolveProfileProxy } from './store.js';
import type {
  BrowserProfileRecord,
  DeviceFingerprintDetails,
  DeviceOs,
  FingerprintPresetsResponse,
  ProxyConfig,
  UpdateFingerprintInput,
  WebGlPreset,
  WebRtcMode,
} from './types.js';

interface LockedDeviceProfile {
  version: number;
  osKey?: DeviceOs;
  window: [number, number];
  fontSeed: number;
  canvasAaOffset: number;
  locale?: string;
  timezone?: string;
  webrtcMode?: WebRtcMode;
  webglConfig?: [string, string];
  fingerprint: ReturnType<typeof generateFingerprint>;
  createdAt: number;
}

const COMMON_WINDOWS: Array<[number, number]> = [
  [1280, 720],
  [1366, 768],
  [1440, 860],
  [1536, 820],
  [1600, 900],
];

const SCREEN_PRESETS: Array<[number, number]> = [
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1536, 864],
  [1600, 900],
  [1920, 1080],
  [2560, 1440],
];

const CPU_OPTIONS = [2, 4, 6, 8, 12, 16];
const DPR_OPTIONS = [1, 1.25, 1.5, 2];

const LOCALE_PRESETS: Array<{ locale: string; timezone: string; label: string }> = [
  { locale: 'vi-VN', timezone: 'Asia/Ho_Chi_Minh', label: 'Việt Nam (vi-VN · UTC+7)' },
  { locale: 'en-US', timezone: 'America/New_York', label: 'Mỹ — Bờ Đông (en-US)' },
  { locale: 'en-US', timezone: 'America/Los_Angeles', label: 'Mỹ — Bờ Tây (en-US)' },
  { locale: 'en-GB', timezone: 'Europe/London', label: 'Anh (en-GB)' },
  { locale: 'en-SG', timezone: 'Asia/Singapore', label: 'Singapore (en-SG)' },
  { locale: 'th-TH', timezone: 'Asia/Bangkok', label: 'Thái Lan (th-TH)' },
  { locale: 'ja-JP', timezone: 'Asia/Tokyo', label: 'Nhật Bản (ja-JP)' },
  { locale: 'ko-KR', timezone: 'Asia/Seoul', label: 'Hàn Quốc (ko-KR)' },
];

const OS_TO_WEBGL_KEY: Record<DeviceOs, 'win' | 'mac' | 'lin'> = {
  windows: 'win',
  macos: 'mac',
  linux: 'lin',
};

let installingPromise: Promise<void> | null = null;
let webglCache: Record<DeviceOs, WebGlPreset[]> | null = null;

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeOsKey(raw: unknown): DeviceOs {
  if (raw === 'macos' || raw === 'linux' || raw === 'windows') return raw;
  return 'windows';
}

function normalizeWebRtcMode(raw: unknown): WebRtcMode {
  if (raw === 'block' || raw === 'allow' || raw === 'auto') return raw;
  return 'auto';
}

function buildAcceptLanguage(locale: string): string {
  const primary = locale.trim() || 'vi-VN';
  const lang = primary.split('-')[0] || 'vi';
  if (lang.toLowerCase() === 'en') return `${primary}, en`;
  return `${primary}, ${lang}, en-US, en`;
}

async function loadWebglByOs(): Promise<Record<DeviceOs, WebGlPreset[]>> {
  if (webglCache) return webglCache;
  try {
    const raw = (await getPossiblePairs()) as Record<string, WebGlPreset[]>;
    webglCache = {
      windows: Array.isArray(raw?.win) ? raw.win : [],
      macos: Array.isArray(raw?.mac) ? raw.mac : [],
      linux: Array.isArray(raw?.lin) ? raw.lin : [],
    };
  } catch {
    webglCache = { windows: [], macos: [], linux: [] };
  }
  return webglCache;
}

export async function getFingerprintPresets(): Promise<FingerprintPresetsResponse> {
  const webglByOs = await loadWebglByOs();
  return {
    webglByOs,
    screens: SCREEN_PRESETS,
    cpuOptions: CPU_OPTIONS,
    dprOptions: DPR_OPTIONS,
    locales: LOCALE_PRESETS,
  };
}

export function getCamoufoxStatus(): { installed: boolean; version: string; installing: boolean } {
  try {
    const dir = camoufoxPath(false).toString();
    const exeName = process.platform === 'win32' ? 'camoufox.exe' : 'camoufox-bin';
    const exePath =
      process.platform === 'darwin'
        ? path.resolve(dir, 'Camoufox.app', 'Contents', 'MacOS', 'camoufox')
        : path.join(dir, exeName);
    if (!fs.existsSync(exePath)) {
      return { installed: false, version: '', installing: Boolean(installingPromise) };
    }
    let version = '';
    try {
      version = installedVerStr();
    } catch {
      version = 'installed';
    }
    return { installed: true, version, installing: Boolean(installingPromise) };
  } catch {
    return { installed: false, version: '', installing: Boolean(installingPromise) };
  }
}

export async function ensureCamoufoxInstalled(): Promise<void> {
  if (getCamoufoxStatus().installed) return;
  if (!installingPromise) {
    installingPromise = (async () => {
      const fetcher = new CamoufoxFetcher();
      await fetcher.init();
      await fetcher.install();
    })().finally(() => {
      installingPromise = null;
    });
  }
  await installingPromise;
}

function saveDeviceProfile(profileDir: string, device: LockedDeviceProfile): void {
  fs.mkdirSync(profileDir, { recursive: true });
  const devicePath = path.join(profileDir, 'device.json');
  const tmp = `${devicePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(device, null, 2), 'utf8');
  fs.renameSync(tmp, devicePath);
}

function createBaseFingerprintForOs(
  osKey: DeviceOs,
  win: [number, number]
): ReturnType<typeof generateFingerprint> {
  try {
    return generateFingerprint(win, {
      operatingSystems: [osKey],
      // Màn hình phải chứa vừa cửa sổ, máy thật không có cửa sổ rộng hơn màn hình
      screen: {
        minWidth: Math.max(1280, win[0]),
        maxWidth: Math.max(1920, win[0]),
        minHeight: Math.max(720, win[1]),
        maxHeight: Math.max(1080, win[1]),
      },
    });
  } catch {
    return generateFingerprint(win, { operatingSystems: [osKey] });
  }
}

/** Hồ sơ tạo trước đây có khi cửa sổ to hơn màn hình: thu cửa sổ lại, giữ nguyên mọi thông số khác. */
function fitWindow(device: LockedDeviceProfile): boolean {
  const s = device.fingerprint.screen;
  const [w, h] = device.window;
  if (!s?.width || !s.height || (w <= s.width && h <= s.height)) return false;
  const nw = Math.min(w, s.width);
  const nh = Math.min(h, s.availHeight || s.height);
  device.window = [nw, nh];
  s.innerWidth = Math.max(400, nw - Math.max(0, s.outerWidth - s.innerWidth));
  s.innerHeight = Math.max(300, nh - Math.max(0, s.outerHeight - s.innerHeight));
  s.outerWidth = nw;
  s.outerHeight = nh;
  return true;
}

async function pickRandomWebgl(osKey: DeviceOs): Promise<[string, string] | undefined> {
  const byOs = await loadWebglByOs();
  const list = byOs[osKey] || [];
  if (list.length === 0) return undefined;
  const picked = list[Math.floor(Math.random() * list.length)]!;
  return picked.vendor && picked.renderer ? [picked.vendor, picked.renderer] : undefined;
}

/**
 * Mỗi hồ sơ được tạo và khóa cứng 1 bộ dấu vân tay máy ảo riêng trong `profiles/<id>/device.json`.
 */
async function loadOrCreateDeviceProfile(
  profileDir: string,
  defaultOs: DeviceOs = 'windows'
): Promise<LockedDeviceProfile> {
  fs.mkdirSync(profileDir, { recursive: true });
  const devicePath = path.join(profileDir, 'device.json');
  if (fs.existsSync(devicePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(devicePath, 'utf8')) as LockedDeviceProfile;
      if (parsed && parsed.fingerprint && Array.isArray(parsed.window) && parsed.window.length === 2) {
        if (fitWindow(parsed)) saveDeviceProfile(profileDir, parsed);
        return parsed;
      }
    } catch {
      // Tạo lại bản mới nếu file hỏng
    }
  }

  const win = COMMON_WINDOWS[Math.floor(Math.random() * COMMON_WINDOWS.length)]!;
  const fingerprint = createBaseFingerprintForOs(defaultOs, win);
  const webglConfig = await pickRandomWebgl(defaultOs);

  const device: LockedDeviceProfile = {
    version: 2,
    osKey: defaultOs,
    window: win,
    fontSeed: Math.floor(Math.random() * 1_073_741_824),
    canvasAaOffset: Math.floor(Math.random() * 101) - 50,
    locale: 'vi-VN',
    timezone: 'Asia/Ho_Chi_Minh',
    webrtcMode: 'auto',
    ...(webglConfig ? { webglConfig } : {}),
    fingerprint,
    createdAt: Date.now(),
  };
  saveDeviceProfile(profileDir, device);
  return device;
}

export async function ensureDeviceProfile(profileId: string): Promise<LockedDeviceProfile> {
  return loadOrCreateDeviceProfile(getProfileDir(profileId));
}

export async function regenerateDeviceProfile(
  profileId: string,
  osKey?: DeviceOs
): Promise<LockedDeviceProfile> {
  const profileDir = getProfileDir(profileId);
  const devicePath = path.join(profileDir, 'device.json');
  let keepOs: DeviceOs = osKey ? normalizeOsKey(osKey) : 'windows';
  if (!osKey && fs.existsSync(devicePath)) {
    try {
      const old = JSON.parse(fs.readFileSync(devicePath, 'utf8')) as LockedDeviceProfile;
      if (old.osKey) keepOs = normalizeOsKey(old.osKey);
    } catch {
      // Bỏ qua
    }
  }
  if (fs.existsSync(devicePath)) {
    fs.rmSync(devicePath, { force: true });
  }
  return loadOrCreateDeviceProfile(profileDir, keepOs);
}

/**
 * Tự chỉnh thông số máy ảo với cơ chế rào chống mâu thuẫn:
 * - Đổi OS tự sinh lại User-Agent/Platform khớp 100% OS mới và kiểm tra lại Card đồ họa WebGL.
 * - Card đồ họa WebGL chỉ nhận mẫu hợp lệ của đúng hệ điều hành đó.
 * - Cỡ cửa sổ tự giới hạn không vượt quá màn hình ảo.
 */
export async function updateDeviceProfile(
  profile: BrowserProfileRecord,
  input: UpdateFingerprintInput
): Promise<DeviceFingerprintDetails> {
  const profileDir = getProfileDir(profile.id);
  const device = await loadOrCreateDeviceProfile(profileDir);

  const prevOs = normalizeOsKey(device.osKey);
  const nextOs = input.osKey !== undefined ? normalizeOsKey(input.osKey) : prevOs;

  const curScr = device.fingerprint.screen;
  const screenWidth = clampInt(input.screenWidth ?? curScr.width ?? 1440, 1440, 800, 3840);
  const screenHeight = clampInt(input.screenHeight ?? curScr.height ?? 900, 900, 600, 2160);
  const windowWidth = clampInt(
    input.windowWidth ?? device.window[0] ?? 1280,
    Math.min(1280, screenWidth),
    640,
    screenWidth
  );
  const windowHeight = clampInt(
    input.windowHeight ?? device.window[1] ?? 720,
    Math.min(720, screenHeight),
    480,
    screenHeight
  );

  // Nếu đổi hệ điều hành → sinh lại nền fingerprint (User-Agent, oscpu, platform) cho khớp 100% OS mới
  if (nextOs !== prevOs) {
    device.fingerprint = createBaseFingerprintForOs(nextOs, [windowWidth, windowHeight]);
    device.osKey = nextOs;
  } else {
    device.osKey = nextOs;
  }

  // Cập nhật cỡ màn hình & cửa sổ đồng bộ
  const rawDpr = Number(input.devicePixelRatio ?? device.fingerprint.screen.devicePixelRatio ?? 1);
  const dpr =
    Number.isFinite(rawDpr) && rawDpr >= 1 && rawDpr <= 3
      ? Math.round(rawDpr * 100) / 100
      : 1;

  device.window = [windowWidth, windowHeight];
  const s = device.fingerprint.screen;
  s.width = screenWidth;
  s.height = screenHeight;
  s.availWidth = screenWidth;
  s.availHeight = Math.max(400, screenHeight - 40);
  s.clientWidth = screenWidth;
  s.clientHeight = Math.max(400, screenHeight - 35);
  s.outerWidth = windowWidth;
  s.outerHeight = windowHeight;
  s.innerWidth = Math.max(400, windowWidth - 13);
  s.innerHeight = windowHeight;
  s.devicePixelRatio = dpr;

  // Số nhân CPU
  if (input.cpuCores !== undefined) {
    device.fingerprint.navigator.hardwareConcurrency = clampInt(input.cpuCores, 8, 2, 32);
  }

  // Kiểm tra Card đồ họa WebGL khớp đúng hệ điều hành (chống lộ máy giả)
  const webglByOs = await loadWebglByOs();
  const validGpus = webglByOs[nextOs] || [];
  if (input.webglVendor !== undefined || input.webglRenderer !== undefined) {
    const v = String(input.webglVendor || '').trim();
    const r = String(input.webglRenderer || '').trim();
    if (validGpus.length > 0) {
      const matched = validGpus.find((g) => g.vendor === v && g.renderer === r);
      if (!matched) {
        throw new Error(
          `Card đồ họa đã chọn không khớp với hệ điều hành ${nextOs}. Hãy chọn trong danh sách có sẵn.`
        );
      }
      device.webglConfig = [matched.vendor, matched.renderer];
    }
  } else if (nextOs !== prevOs) {
    // Đổi OS mà không chọn GPU mới thì tự chọn GPU khớp OS mới
    const stillValid =
      device.webglConfig &&
      validGpus.some(
        (g) => g.vendor === device.webglConfig![0] && g.renderer === device.webglConfig![1]
      );
    if (!stillValid) {
      device.webglConfig = await pickRandomWebgl(nextOs);
    }
  }

  // Canvas offset (-50..50) & Font seed
  if (input.canvasOffset !== undefined) {
    device.canvasAaOffset = clampInt(input.canvasOffset, device.canvasAaOffset, -50, 50);
  }
  if (input.fontSeed !== undefined) {
    device.fontSeed = clampInt(input.fontSeed, device.fontSeed, 0, 1_073_741_823);
  }

  // Ngôn ngữ & múi giờ
  if (input.locale !== undefined) {
    const loc = String(input.locale).trim();
    if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(loc)) {
      throw new Error('Mã ngôn ngữ không hợp lệ (VD: vi-VN, en-US, en-GB).');
    }
    device.locale = loc;
  }
  if (input.timezone !== undefined) {
    const tz = String(input.timezone).trim();
    try {
      Intl.DateTimeFormat('en-US', { timeZone: tz });
    } catch {
      throw new Error('Múi giờ không hợp lệ (VD: Asia/Ho_Chi_Minh, America/New_York).');
    }
    device.timezone = tz;
  }

  // Chế độ WebRTC
  if (input.webrtcMode !== undefined) {
    device.webrtcMode = normalizeWebRtcMode(input.webrtcMode);
  }

  device.version = 2;
  saveDeviceProfile(profileDir, device);
  return getProfileFingerprintDetails(profile);
}

export async function getProfileFingerprintDetails(
  profile: BrowserProfileRecord
): Promise<DeviceFingerprintDetails> {
  const profileDir = getProfileDir(profile.id);
  const device = await loadOrCreateDeviceProfile(profileDir);
  const cam = getCamoufoxStatus();
  const { config: effectiveProxy } = resolveProfileProxy(profile);
  const nav = device.fingerprint.navigator;
  const scr = device.fingerprint.screen;
  const osKey = normalizeOsKey(device.osKey);
  const webrtcMode = normalizeWebRtcMode(device.webrtcMode);
  const webrtcBlocked =
    webrtcMode === 'block' ? true : webrtcMode === 'allow' ? false : Boolean(effectiveProxy?.enabled);

  return {
    initialized: true,
    engine: cam.version ? `Camoufox ${cam.version} (Firefox)` : 'Camoufox (Firefox)',
    osKey,
    os: nav.oscpu || (osKey === 'macos' ? 'Mac OS X' : osKey === 'linux' ? 'Linux x86_64' : 'Windows NT 10.0; Win64; x64'),
    platform: nav.platform || (osKey === 'macos' ? 'MacIntel' : osKey === 'linux' ? 'Linux x86_64' : 'Win32'),
    userAgent: nav.userAgent || '',
    screenWidth: scr.width || device.window[0],
    screenHeight: scr.height || device.window[1],
    windowWidth: device.window[0],
    windowHeight: device.window[1],
    devicePixelRatio: scr.devicePixelRatio || 1,
    colorDepth: scr.colorDepth || 24,
    cpuCores: nav.hardwareConcurrency || 4,
    webglVendor: device.webglConfig?.[0] || 'Tự động theo máy ảo',
    webglRenderer: device.webglConfig?.[1] || 'Tự động theo máy ảo',
    canvasOffset: device.canvasAaOffset,
    fontSeed: device.fontSeed,
    locale: device.locale || 'vi-VN',
    timezone: device.timezone || 'Asia/Ho_Chi_Minh',
    webrtcMode,
    webrtcBlocked,
    webdriverHidden: true,
    profileDir,
    createdAt: device.createdAt || 0,
  };
}

function buildPlaywrightProxy(
  proxy?: ProxyConfig
): { server: string; username?: string; password?: string } | undefined {
  if (!proxy?.enabled || !proxy.host || !proxy.port) return undefined;
  return {
    server: `${proxy.type}://${proxy.host}:${proxy.port}`,
    ...(proxy.username ? { username: proxy.username } : {}),
    ...(proxy.password ? { password: proxy.password } : {}),
  };
}

export async function launchProfileBrowser(
  profile: BrowserProfileRecord,
  opts: { headless: boolean }
): Promise<BrowserContext> {
  const status = getCamoufoxStatus();
  if (!status.installed) {
    throw new Error(
      'Chưa tải lõi trình duyệt Camoufox. Hãy bấm "Tải lõi Camoufox" trên web hoặc chạy `yarn setup`.'
    );
  }

  const profileDir = getProfileDir(profile.id);
  const device = await loadOrCreateDeviceProfile(profileDir);
  const osKey = normalizeOsKey(device.osKey);
  const locale = device.locale || 'vi-VN';
  const timezone = device.timezone || 'Asia/Ho_Chi_Minh';
  const webrtcMode = normalizeWebRtcMode(device.webrtcMode);

  const { config: effectiveProxy } = resolveProfileProxy(profile);
  // Firefox không nhận SOCKS5 có mật khẩu: đi qua cầu nối trên chính máy này
  const needsBridge = Boolean(
    effectiveProxy?.enabled && effectiveProxy.type === 'socks5' && effectiveProxy.username
  );
  const pwProxy =
    needsBridge && effectiveProxy
      ? { server: `http://127.0.0.1:${await ensureBrowserProxyBridge(profile.id, effectiveProxy)}` }
      : buildPlaywrightProxy(effectiveProxy);
  const blockWebrtc =
    webrtcMode === 'block' ? true : webrtcMode === 'allow' ? false : Boolean(pwProxy);

  // Bảo đảm webgl_config khớp OS (phòng file cũ từng sửa tay)
  const webglByOs = await loadWebglByOs();
  const validGpus = webglByOs[osKey] || [];
  const safeWebgl =
    device.webglConfig &&
    (validGpus.length === 0 ||
      validGpus.some(
        (g) => g.vendor === device.webglConfig![0] && g.renderer === device.webglConfig![1]
      ))
      ? device.webglConfig
      : undefined;

  const rawOptions = await launchOptions({
    os: osKey,
    headless: opts.headless,
    humanize: 1.2,
    locale,
    window: device.window,
    fingerprint: device.fingerprint,
    ...(safeWebgl ? { webgl_config: safeWebgl } : {}),
    block_webrtc: blockWebrtc,
    enable_cache: true,
    i_know_what_im_doing: true,
    config: {
      timezone,
      'fonts:spacing_seed': device.fontSeed,
      'canvas:aaOffset': device.canvasAaOffset,
      'canvas:aaCapOffset': true,
    },
    firefox_user_prefs: {
      'privacy.sanitize.sanitizeOnShutdown': false,
      'privacy.clearOnShutdown.cookies': false,
      'privacy.clearOnShutdown.offlineApps': false,
      'privacy.clearOnShutdown.sessions': false,
      'privacy.clearOnShutdown.siteSettings': false,
      'privacy.clearOnShutdown.cache': false,
      'privacy.clearOnShutdown_v2.cookiesAndStorage': false,
      'privacy.clearOnShutdown_v2.cache': false,
      'browser.startup.page': 0,
      'dom.webnotifications.enabled': false,
      'dom.push.enabled': false,
      'intl.accept_languages': buildAcceptLanguage(locale),
    },
  });

  // Tránh lỗi `new URL('socks5://...').origin === "null"` trong camoufox-js
  try {
    const context = await firefox.launchPersistentContext(profileDir, {
      ...rawOptions,
      ...(pwProxy ? { proxy: pwProxy } : { proxy: undefined }),
      viewport: null,
      locale,
      timezoneId: timezone,
    });
    if (needsBridge) context.on('close', () => void stopBrowserProxyBridge(profile.id));
    return context;
  } catch (err) {
    if (needsBridge) await stopBrowserProxyBridge(profile.id);
    throw err;
  }
}

export { OS_TO_WEBGL_KEY };
