import fs from 'node:fs';
import path from 'node:path';
import { launchOptions } from 'camoufox-js';
import { generateFingerprint } from 'camoufox-js/dist/fingerprints.js';
import { CamoufoxFetcher, camoufoxPath, installedVerStr } from 'camoufox-js/dist/pkgman.js';
import { getPossiblePairs } from 'camoufox-js/dist/webgl/sample.js';
import { firefox, type BrowserContext } from 'playwright-core';
import { getProfileDir, resolveProfileProxy } from './store.js';
import type { BrowserProfileRecord, DeviceFingerprintDetails, ProxyConfig } from './types.js';

interface LockedDeviceProfile {
  version: number;
  window: [number, number];
  fontSeed: number;
  canvasAaOffset: number;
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

let installingPromise: Promise<void> | null = null;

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

/**
 * Mỗi hồ sơ nick được tạo và khóa cứng 1 bộ dấu vân tay máy Windows riêng trong `profiles/<id>/device.json`
 * để mọi lần mở lại đều giống đúng một chiếc máy tính cố định.
 */
async function loadOrCreateDeviceProfile(profileDir: string): Promise<LockedDeviceProfile> {
  fs.mkdirSync(profileDir, { recursive: true });
  const devicePath = path.join(profileDir, 'device.json');
  if (fs.existsSync(devicePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(devicePath, 'utf8')) as LockedDeviceProfile;
      if (parsed && parsed.fingerprint && Array.isArray(parsed.window) && parsed.window.length === 2) {
        return parsed;
      }
    } catch {
      // Nếu file lỗi thì tạo lại
    }
  }

  const win = COMMON_WINDOWS[Math.floor(Math.random() * COMMON_WINDOWS.length)]!;
  const fingerprint = generateFingerprint(win, {
    operatingSystems: ['windows'],
    screen: { minWidth: 1280, maxWidth: 1920, minHeight: 720, maxHeight: 1080 },
  });

  let webglConfig: [string, string] | undefined;
  try {
    const pairs = (await getPossiblePairs()) as Record<
      string,
      Array<{ vendor: string; renderer: string }>
    >;
    const winPairs = pairs?.win || [];
    if (winPairs.length > 0) {
      const picked = winPairs[Math.floor(Math.random() * winPairs.length)]!;
      if (picked.vendor && picked.renderer) {
        webglConfig = [picked.vendor, picked.renderer];
      }
    }
  } catch {
    // Nếu không đọc được bảng WebGL thì để Camoufox tự chọn
  }

  const device: LockedDeviceProfile = {
    version: 1,
    window: win,
    fontSeed: Math.floor(Math.random() * 1_073_741_824),
    canvasAaOffset: Math.floor(Math.random() * 101) - 50,
    ...(webglConfig ? { webglConfig } : {}),
    fingerprint,
    createdAt: Date.now(),
  };
  fs.writeFileSync(devicePath, JSON.stringify(device, null, 2), 'utf8');
  return device;
}

export async function ensureDeviceProfile(profileId: string): Promise<LockedDeviceProfile> {
  return loadOrCreateDeviceProfile(getProfileDir(profileId));
}

export async function regenerateDeviceProfile(profileId: string): Promise<LockedDeviceProfile> {
  const profileDir = getProfileDir(profileId);
  const devicePath = path.join(profileDir, 'device.json');
  if (fs.existsSync(devicePath)) {
    fs.rmSync(devicePath, { force: true });
  }
  return loadOrCreateDeviceProfile(profileDir);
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

  return {
    initialized: true,
    engine: cam.version ? `Camoufox ${cam.version} (Firefox)` : 'Camoufox (Firefox)',
    os: nav.oscpu || 'Windows NT 10.0; Win64; x64',
    platform: nav.platform || 'Win32',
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
    locale: 'vi-VN',
    timezone: 'Asia/Ho_Chi_Minh (UTC+7)',
    webrtcBlocked: Boolean(effectiveProxy?.enabled),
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
  const { config: effectiveProxy } = resolveProfileProxy(profile);
  const pwProxy = buildPlaywrightProxy(effectiveProxy);

  const rawOptions = await launchOptions({
    os: 'windows',
    headless: opts.headless,
    humanize: 1.2,
    locale: 'vi-VN',
    window: device.window,
    fingerprint: device.fingerprint,
    ...(device.webglConfig ? { webgl_config: device.webglConfig } : {}),
    block_webrtc: Boolean(pwProxy),
    enable_cache: true,
    i_know_what_im_doing: true,
    config: {
      timezone: 'Asia/Ho_Chi_Minh',
      'fonts:spacing_seed': device.fontSeed,
      'canvas:aaOffset': device.canvasAaOffset,
      'canvas:aaCapOffset': true,
    },
    firefox_user_prefs: {
      // Đảm bảo phiên đăng nhập, cookie và dữ liệu trang KHÔNG bị xoá khi đóng trình duyệt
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
      'intl.accept_languages': 'vi-VN, vi, en-US, en',
    },
  });

  // Gắn proxy trực tiếp ở đây để hỗ trợ chuẩn cả HTTP, HTTPS và SOCKS5
  // (tránh lỗi `new URL('socks5://...').origin === "null"` trong camoufox-js)
  const context = await firefox.launchPersistentContext(profileDir, {
    ...rawOptions,
    ...(pwProxy ? { proxy: pwProxy } : { proxy: undefined }),
    viewport: null,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
  });

  return context;
}
