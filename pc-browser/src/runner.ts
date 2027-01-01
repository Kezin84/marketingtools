import os from 'node:os';
import type { BrowserContext, Page } from 'playwright-core';
import {
  isPaused,
  isWorkflowTargetBusy,
  notifySlotFreed,
  queuedTargetIds,
  startedScriptOf,
  startedWorkflowCount,
  stopWorkflowTarget,
} from './automationRegistry.js';
import { getCamoufoxStatus, launchProfileBrowser } from './browserLauncher.js';
import { formatFacebookCookieHeader, parseFacebookCookies } from './cookies.js';
import { listScriptsOf } from './profileScripts.js';
import {
  NO_START_URL,
  normalizeStartUrl,
  getProfile,
  getSettings,
  listGroups,
  listLogs,
  listProfiles,
  listProxies,
  pushLog,
  resolveProfileProxy,
  toProfileView,
  toProxyPoolView,
  updateProfile,
} from './store.js';
import { inspectFacebookSession } from './surfEngine.js';
import type { LiveSessionInfo, PcBrowserStateResponse, ProxyConfig } from './types.js';

interface ActiveSession {
  profileId: string;
  mode: 'manual' | 'import';
  context: BrowserContext | null;
  stopRequested: boolean;
  live: LiveSessionInfo;
  pollTimer?: ReturnType<typeof setInterval>;
}

const activeSessions = new Map<string, ActiveSession>();
function activeManualCount(): number {
  let n = 0;
  for (const s of activeSessions.values()) {
    if (s.mode === 'manual') n += 1;
  }
  return n;
}

/** Đang mở tay hoặc đang đọc, nạp cookie. Kịch bản phải chờ những việc này xong. */
export function isHandBusy(profileId: string): boolean {
  return activeSessions.has(profileId);
}

export function isProfileBusy(profileId: string): boolean {
  return isHandBusy(profileId) || isWorkflowTargetBusy(profileId);
}

/**
 * Mở cửa sổ trình duyệt thật (luôn hiện màn hình) để anh tự đăng nhập Facebook hoặc xử lý checkpoint.
 */
export async function openManualProfile(profileId: string, hidden = false): Promise<void> {
  const profile = getProfile(profileId);
  if (!profile) throw new Error('Không tìm thấy hồ sơ nick');
  if (activeSessions.has(profileId)) {
    throw new Error('Hồ sơ này đang mở rồi');
  }
  if (isWorkflowTargetBusy(profileId)) {
    throw new Error('Hồ sơ này đang chạy kịch bản. Hãy dừng kịch bản trước khi mở tay.');
  }

  const session: ActiveSession = {
    profileId,
    mode: 'manual',
    context: null,
    stopRequested: false,
    live: {
      profileId,
      mode: 'manual',
      startedAt: Date.now(),
      targetSec: 0,
      elapsedSec: 0,
      scrollCount: 0,
      expandedCount: 0,
      photosViewed: 0,
      likesDone: 0,
      currentAction: hidden ? 'Đang mở' : 'Đang mở cửa sổ cho anh thao tác tay...',
      ...(hidden ? { hidden } : {}),
    },
  };
  const statusBefore =
    profile.status === 'queued' ? (profile.fbUid ? 'ready' : 'new') : profile.status;
  activeSessions.set(profileId, session);
  updateProfile(profileId, { status: 'manual', lastError: '' });

  try {
    const context = await launchProfileBrowser(profile, { headless: hidden });
    session.context = context;
    // Chưa kịp xem trang thì giữ nguyên trạng thái cũ của nick
    let lastSeenState: 'ready' | 'login_required' | 'checkpoint' | null = null;
    let lastUid = profile.fbUid;
    let lastFbName = profile.fbName;

    const checkSession = async (): Promise<void> => {
      if (!session.context) return;
      try {
        const activePage = session.context.pages()[0];
        if (!activePage || activePage.isClosed()) return;
        session.live.elapsedSec = Math.round((Date.now() - session.live.startedAt) / 1000);
        // Trang trắng hoặc trang báo lỗi mạng thì chưa kết luận được gì
        if (!/^https?:/i.test(activePage.url())) return;
        if (!activePage.url().toLowerCase().includes('facebook.com')) {
          lastSeenState = 'ready';
          return;
        }
        const info = await inspectFacebookSession(session.context, activePage);
        lastSeenState = info.state;
        if (info.uid) lastUid = info.uid;
        if (info.fbName) lastFbName = info.fbName;
        if (info.state === 'ready') {
          session.live.currentAction = hidden
            ? `Đã nhận đăng nhập (${info.fbName || info.uid})`
            : `Đã nhận đăng nhập (${info.fbName || info.uid}) — đóng cửa sổ để lưu`;
        } else if (info.state === 'checkpoint') {
          session.live.currentAction = hidden
            ? 'Đang ở trang xác minh Facebook'
            : 'Đang ở trang xác minh Facebook — hãy xử lý trên cửa sổ trình duyệt';
        }
      } catch {
        // Bỏ qua nếu trang đang điều hướng
      }
    };

    // Phải nghe sự kiện đóng TRƯỚC khi tải trang: người dùng có thể đóng cửa sổ khi trang còn đang tải
    context.on('close', () => {
      if (session.pollTimer) clearInterval(session.pollTimer);
      session.stopRequested = true;
      if (activeSessions.get(profileId) === session) activeSessions.delete(profileId);
      const current = getProfile(profileId);
      if (current) {
        updateProfile(profileId, {
          status: lastSeenState || statusBefore,
          fbUid: lastUid,
          fbName: lastFbName,
          lastError:
            lastSeenState === 'checkpoint'
              ? 'Vẫn đang ở trang xác minh checkpoint'
              : lastSeenState === 'login_required'
                ? 'Chưa đăng nhập Facebook'
                : '',
        });
        pushLog(
          lastSeenState === 'ready' ? 'ok' : 'info',
          lastSeenState === 'ready'
            ? `Đã lưu phiên làm việc (${lastFbName || lastUid || current.name})`
            : hidden
              ? 'Đã đóng hồ sơ mở ẩn'
              : 'Đã đóng cửa sổ thao tác tay',
          { id: current.id, name: current.name }
        );
      }
      notifySlotFreed();
    });

    // Bấm Đóng khi trình duyệt còn đang khởi động
    if (session.stopRequested) {
      await context.close().catch(() => undefined);
      return;
    }

    const page = context.pages()[0] || (await context.newPage());
    const startUrl = normalizeStartUrl(profile.startUrl);
    if (startUrl !== NO_START_URL) {
      await page
        .goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
        .catch(() => undefined);
    }
    if (session.stopRequested) return;

    session.live.currentAction = hidden
      ? 'Đang mở ẩn để điều khiển từ xa'
      : 'Cửa sổ đang mở — thao tác xong cứ đóng cửa sổ lại để lưu phiên';
    const how = hidden ? 'Đã mở ẩn để điều khiển từ xa' : 'Đã mở cửa sổ trình duyệt';
    pushLog('info', `${how} (${startUrl === NO_START_URL ? 'trang trống' : startUrl})${hidden ? '' : ' để anh thao tác tay'}`, {
      id: profile.id,
      name: profile.name,
    });
    session.pollTimer = setInterval(() => void checkSession(), 4_000);
    void checkSession();
  } catch (err) {
    if (session.stopRequested && session.context) return;
    if (session.pollTimer) clearInterval(session.pollTimer);
    activeSessions.delete(profileId);
    const msg = (err as Error)?.message || String(err);
    updateProfile(profileId, { status: 'error', lastError: msg });
    pushLog('error', `Không mở được ${hidden ? 'hồ sơ' : 'cửa sổ tay'}: ${msg}`, { id: profile.id, name: profile.name });
    throw err;
  }
}

export async function openManualBatch(
  profileIds: string[]
): Promise<{ opened: number; skipped: string[] }> {
  let opened = 0;
  const skipped: string[] = [];
  for (const id of profileIds) {
    const p = getProfile(id);
    if (!p) continue;
    if (activeSessions.has(id)) {
      skipped.push(`${p.name} (đang mở)`);
      continue;
    }
    try {
      await openManualProfile(id);
      opened += 1;
    } catch (err) {
      skipped.push(`${p.name} (${(err as Error).message})`);
    }
  }
  return { opened, skipped };
}

export async function closeAllManual(): Promise<number> {
  const ids: string[] = [];
  for (const [id, s] of activeSessions.entries()) {
    if (s.mode === 'manual') ids.push(id);
  }
  await Promise.allSettled(ids.map((id) => closeProfileBrowser(id)));
  return ids.length;
}

export async function closeProfileBrowser(profileId: string): Promise<void> {
  stopWorkflowTarget(profileId);
  const session = activeSessions.get(profileId);
  if (!session) return;
  session.stopRequested = true;
  if (session.pollTimer) clearInterval(session.pollTimer);
  if (session.context) {
    await session.context.close().catch(() => undefined);
  }
}

/**
 * Nạp chuỗi cookie Facebook vào hồ sơ Camoufox, mở nhanh Facebook kiểm tra phiên rồi đóng gọn để lưu.
 */
export async function importCookiesToProfile(
  profileId: string,
  rawCookie: string
): Promise<{ status: 'ready' | 'login_required' | 'checkpoint'; uid: string; fbName: string; message: string }> {
  const profile = getProfile(profileId);
  if (!profile) throw new Error('Không tìm thấy hồ sơ nick');
  if (isProfileBusy(profileId)) {
    throw new Error('Hồ sơ đang mở hoặc đang chạy. Hãy đóng lại trước khi nạp cookie.');
  }

  const parsed = parseFacebookCookies(rawCookie);
  const session: ActiveSession = {
    profileId,
    mode: 'import',
    context: null,
    stopRequested: false,
    live: {
      profileId,
      mode: 'import',
      startedAt: Date.now(),
      targetSec: 0,
      elapsedSec: 0,
      scrollCount: 0,
      expandedCount: 0,
      photosViewed: 0,
      likesDone: 0,
      currentAction: 'Đang nạp cookie và kiểm tra phiên Facebook...',
    },
  };
  activeSessions.set(profileId, session);

  let context: BrowserContext | null = null;
  try {
    // Nạp cookie ở chế độ ẩn để không bật cửa sổ bất ngờ
    context = await launchProfileBrowser(profile, { headless: true });
    session.context = context;
    await context.clearCookies();
    await context.addCookies(parsed.cookies);

    const page = context.pages()[0] || (await context.newPage());
    await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await new Promise((r) => setTimeout(r, 3_500));

    const check = await inspectFacebookSession(context, page);
    const uid = check.uid || parsed.uid;
    updateProfile(profileId, {
      status: check.state,
      fbUid: uid,
      ...(check.fbName ? { fbName: check.fbName } : {}),
      lastError: check.state === 'ready' ? '' : check.reason,
    });

    const msg =
      check.state === 'ready'
        ? `Nạp cookie thành công (${check.fbName || uid})`
        : check.reason;
    pushLog(check.state === 'ready' ? 'ok' : 'warn', msg, { id: profile.id, name: profile.name });

    return {
      status: check.state,
      uid,
      fbName: check.fbName,
      message: msg,
    };
  } catch (err) {
    const msg = (err as Error)?.message || String(err);
    updateProfile(profileId, { status: 'error', lastError: msg });
    pushLog('error', `Lỗi khi nạp cookie: ${msg}`, { id: profile.id, name: profile.name });
    throw err;
  } finally {
    if (context) {
      await context.close().catch(() => undefined);
    }
    activeSessions.delete(profileId);
    notifySlotFreed();
  }
}

/**
 * Trích xuất chuỗi cookie Facebook (kèm proxy nếu có) từ hồ sơ Camoufox để đồng bộ ngược về Nick FB.
 * Nếu hồ sơ đang mở (Mở tay hoặc Đang lướt), đọc thẳng từ phiên đang mở mà không làm gián đoạn.
 */
export async function exportCookiesFromProfile(profileId: string): Promise<{
  cookie: string;
  uid: string;
  fbName: string;
  profileName: string;
  note: string;
  keys: string[];
  missingDeviceCookies: string[];
  proxy: ProxyConfig | null;
}> {
  const profile = getProfile(profileId);
  if (!profile) throw new Error('Không tìm thấy hồ sơ nick');

  const resolved = resolveProfileProxy(profile);
  const proxy = resolved.config ? { ...resolved.config } : null;

  // Trường hợp hồ sơ đang mở sẵn trên màn hình -> đọc thẳng cookie sống trong context
  const liveSession = activeSessions.get(profileId);
  if (liveSession?.context) {
    const rawCookies = await liveSession.context.cookies('https://www.facebook.com');
    const formatted = formatFacebookCookieHeader(rawCookies);
    if (formatted.uid && formatted.uid !== profile.fbUid) {
      updateProfile(profileId, { fbUid: formatted.uid });
    }
    pushLog('info', `Đã trích xuất cookie Facebook (${formatted.uid}) từ cửa sổ đang mở`, {
      id: profile.id,
      name: profile.name,
    });
    return {
      cookie: formatted.cookie,
      uid: formatted.uid,
      fbName: profile.fbName,
      profileName: profile.name,
      note: profile.note,
      keys: formatted.keys,
      missingDeviceCookies: formatted.missingDeviceCookies,
      proxy,
    };
  }

  if (isWorkflowTargetBusy(profileId)) {
    throw new Error('Hồ sơ đang chạy kịch bản. Hãy dừng kịch bản trước khi trích cookie.');
  }

  // Mở ẩn rất nhanh để đọc cookie lưu sẵn trong thư mục hồ sơ (không cần tải trang Facebook)
  const session: ActiveSession = {
    profileId,
    mode: 'import',
    context: null,
    stopRequested: false,
    live: {
      profileId,
      mode: 'import',
      startedAt: Date.now(),
      targetSec: 0,
      elapsedSec: 0,
      scrollCount: 0,
      expandedCount: 0,
      photosViewed: 0,
      likesDone: 0,
      currentAction: 'Đang đọc cookie Facebook từ hồ sơ...',
    },
  };
  activeSessions.set(profileId, session);

  let context: BrowserContext | null = null;
  try {
    context = await launchProfileBrowser(profile, { headless: true });
    session.context = context;
    const rawCookies = await context.cookies('https://www.facebook.com');
    const formatted = formatFacebookCookieHeader(rawCookies);
    if (formatted.uid && formatted.uid !== profile.fbUid) {
      updateProfile(profileId, { fbUid: formatted.uid });
    }
    pushLog('info', `Đã trích xuất cookie Facebook (${formatted.uid}) để đồng bộ sang Nick FB`, {
      id: profile.id,
      name: profile.name,
    });
    return {
      cookie: formatted.cookie,
      uid: formatted.uid,
      fbName: profile.fbName,
      profileName: profile.name,
      note: profile.note,
      keys: formatted.keys,
      missingDeviceCookies: formatted.missingDeviceCookies,
      proxy,
    };
  } finally {
    if (context) {
      await context.close().catch(() => undefined);
    }
    activeSessions.delete(profileId);
    notifySlotFreed();
  }
}

const shots = new Map<string, { at: number; job: Promise<ScreenShot> }>();
const SHOT_REUSE_MS = 2_500;

export interface ScreenShot {
  image: string;
  url: string;
  at: number;
}

/** Cửa sổ mở tay hoặc mở ẩn của hồ sơ, không tính lúc đang đọc, nạp cookie */
export function handSessionOf(
  profileId: string
): { context: BrowserContext | null; hidden: boolean; startedAt: number } | null {
  const s = activeSessions.get(profileId);
  return s?.mode === 'manual'
    ? { context: s.context, hidden: Boolean(s.live.hidden), startedAt: s.live.startedAt }
    : null;
}

/** Trang đang mở của hồ sơ: ưu tiên cửa sổ mở tay, không có thì cửa sổ của kịch bản */
function livePageOf(profileId: string): Page | null {
  const context = activeSessions.get(profileId)?.context || startedScriptOf(profileId)?.context();
  const pages = (context?.pages() || []).filter((p) => !p.isClosed());
  return pages[pages.length - 1] || null;
}

/** Chụp trang đang mở. Nhiều nơi cùng xem thì dùng chung một tấm, không chụp dồn. */
export async function captureProfileScreen(profileId: string): Promise<ScreenShot | null> {
  const page = livePageOf(profileId);
  if (!page) {
    shots.delete(profileId);
    return null;
  }
  const last = shots.get(profileId);
  if (last && Date.now() - last.at < SHOT_REUSE_MS) return last.job;
  const job = page
    .screenshot({ type: 'jpeg', quality: 45, scale: 'css', timeout: 8_000 })
    .then((buf) => ({
      image: `data:image/jpeg;base64,${buf.toString('base64')}`,
      url: page.url(),
      at: Date.now(),
    }));
  shots.set(profileId, { at: Date.now(), job });
  job.catch(() => shots.delete(profileId));
  return job;
}

export async function shutdownAll(): Promise<void> {
  const closes: Promise<void>[] = [];
  for (const s of activeSessions.values()) {
    s.stopRequested = true;
    if (s.pollTimer) clearInterval(s.pollTimer);
    if (s.context) {
      closes.push(s.context.close().catch(() => undefined));
    }
  }
  await Promise.allSettled(closes);
  activeSessions.clear();
}

function detectPrimaryLan(): { mac: string; lanIp: string } {
  const nets = os.networkInterfaces();
  const candidates: Array<{ name: string; mac: string; ip: string; score: number }> = [];
  for (const [name, entries] of Object.entries(nets)) {
    if (!entries) continue;
    const lower = name.toLowerCase();
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (!info.mac || info.mac === '00:00:00:00:00:00') continue;
      const parts = info.address.split('.').map(Number);
      // Bỏ qua card ảo Tailscale (100.64.0.0/10) và card ảo Hyper-V/WSL/VMware/Docker
      if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) continue;
      if (/tailscale|vethernet|vmware|virtualbox|wsl|docker|loopback/i.test(lower)) continue;
      const isEthernet = /ethernet|lan|eth/i.test(lower);
      candidates.push({
        name,
        mac: info.mac.toUpperCase(),
        ip: info.address,
        score: isEthernet ? 10 : 1,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ? { mac: candidates[0].mac, lanIp: candidates[0].ip } : { mac: '', lanIp: '' };
}

export function getFullState(): PcBrowserStateResponse {
  const totalRamGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  const freeRamGb = Math.round((os.freemem() / 1024 ** 3) * 10) / 10;
  const recommendedConcurrency =
    totalRamGb >= 30 ? 5 : totalRamGb >= 15 ? 3 : totalRamGb >= 11 ? 2 : 1;
  const lan = detectPrimaryLan();

  const camoufox = getCamoufoxStatus();
  const profiles = listProfiles().map((p) => {
    const live = activeSessions.get(p.id)?.live || startedScriptOf(p.id)?.live() || null;
    return toProfileView(
      p,
      live && {
        ...live,
        elapsedSec: Math.max(0, Math.round((Date.now() - live.startedAt) / 1000)),
      },
      listScriptsOf(p.id)
    );
  });

  return {
    version: 7,
    camoufoxInstalled: camoufox.installed,
    camoufoxVersion: camoufox.version,
    camoufoxInstalling: camoufox.installing,
    system: {
      totalRamGb,
      freeRamGb,
      cpuCount: os.cpus().length,
      platform: os.platform(),
      recommendedConcurrency,
      hostname: os.hostname(),
      mac: lan.mac,
      lanIp: lan.lanIp,
    },
    runner: {
      activeCount: startedWorkflowCount(),
      manualCount: activeManualCount(),
      queuedIds: queuedTargetIds(),
      paused: isPaused(),
    },
    settings: getSettings(),
    groups: listGroups(),
    proxies: listProxies().map(toProxyPoolView),
    profiles,
    logs: listLogs(),
  };
}
