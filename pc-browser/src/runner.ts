import os from 'node:os';
import type { BrowserContext } from 'playwright-core';
import {
  isWorkflowTargetBusy,
  notifySlotFreed,
  onSlotFreed,
  startedWorkflowCount,
  stopWorkflowTarget,
} from './automationRegistry.js';
import { getCamoufoxStatus, launchProfileBrowser } from './browserLauncher.js';
import { formatFacebookCookieHeader, parseFacebookCookies } from './cookies.js';
import {
  DEFAULT_START_URL,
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
  vnHour,
} from './store.js';
import { inspectFacebookSession, runNewsFeedSurf } from './surfEngine.js';
import type { LiveSessionInfo, PcBrowserStateResponse, ProxyConfig } from './types.js';

interface ActiveSession {
  profileId: string;
  mode: 'surf' | 'manual' | 'import';
  context: BrowserContext | null;
  stopRequested: boolean;
  live: LiveSessionInfo;
  pollTimer?: ReturnType<typeof setInterval>;
}

const activeSessions = new Map<string, ActiveSession>();
const queue: string[] = [];
/** Lệch ngẫu nhiên (±15%) cho từng nick trong lịch tự động để không chạy đều tăm tắp */
const scheduleJitter = new Map<string, number>();
/** Lịch tự động bỏ qua nick này tới mốc thời gian ghi ở đây (vừa bấm Dừng, hoặc vừa bị lỗi) */
const scheduleHold = new Map<string, number>();
const RETRY_AFTER_ERROR_MS = 30 * 60_000;

let paused = false;
let scheduleTimer: ReturnType<typeof setInterval> | null = null;

function isWithinHours(hour: number, start: number, end: number): boolean {
  if (start === end) return true;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function getJitterFactor(profileId: string): number {
  let factor = scheduleJitter.get(profileId);
  if (factor === undefined) {
    factor = 0.85 + Math.random() * 0.3;
    scheduleJitter.set(profileId, factor);
  }
  return factor;
}

/** Bấm Dừng thì lịch tự động chờ hết một chu kỳ rồi mới chạy lại nick đó */
function holdSchedule(profileId: string): void {
  const cycleMs = getSettings().repeatEveryHours * 3600_000 * getJitterFactor(profileId);
  scheduleHold.set(profileId, Date.now() + cycleMs);
}

export function activeSurfCount(): number {
  let n = 0;
  for (const s of activeSessions.values()) {
    if (s.mode === 'surf') n += 1;
  }
  return n;
}

function activeManualCount(): number {
  let n = 0;
  for (const s of activeSessions.values()) {
    if (s.mode === 'manual') n += 1;
  }
  return n;
}

export function isProfileBusy(profileId: string): boolean {
  return (
    activeSessions.has(profileId) ||
    queue.includes(profileId) ||
    isWorkflowTargetBusy('browser', profileId)
  );
}

/** Gọi khi có chỗ trống hoặc khi người dùng tăng số cửa sổ chạy đồng thời */
export function pumpQueue(): void {
  if (paused) return;
  const settings = getSettings();
  const limit = Math.max(1, settings.concurrency);

  while (activeSurfCount() + startedWorkflowCount('browser') < limit && queue.length > 0) {
    const nextId = queue.shift()!;
    if (activeSessions.has(nextId)) continue;
    const profile = getProfile(nextId);
    if (!profile) continue;
    void startSurfSession(nextId);
  }
}

onSlotFreed((kind) => {
  if (kind === 'browser') pumpQueue();
});

async function startSurfSession(profileId: string): Promise<void> {
  const profile = getProfile(profileId);
  if (!profile) return;
  const settings = getSettings();
  const startedAt = Date.now();

  const session: ActiveSession = {
    profileId,
    mode: 'surf',
    context: null,
    stopRequested: false,
    live: {
      profileId,
      mode: 'surf',
      startedAt,
      targetSec: settings.minMinutes * 60,
      elapsedSec: 0,
      scrollCount: 0,
      expandedCount: 0,
      photosViewed: 0,
      likesDone: 0,
      currentAction: settings.headless ? 'Đang mở trình duyệt ẩn...' : 'Đang mở cửa sổ Camoufox...',
    },
  };

  activeSessions.set(profileId, session);
  updateProfile(profileId, { status: 'surfing', lastError: '' });

  try {
    const context = await launchProfileBrowser(profile, { headless: settings.headless });
    session.context = context;

    // Nếu người dùng tự tay đóng cửa sổ trình duyệt trong lúc đang lướt thì coi như dừng gọn
    context.on('close', () => {
      session.stopRequested = true;
    });

    const outcome = await runNewsFeedSurf(context, settings, {
      isStopped: () => session.stopRequested,
      isPaused: () => paused,
      onUpdate: (patch) => {
        Object.assign(session.live, patch);
      },
      onLog: (level, msg) => {
        pushLog(level, msg, { id: profile.id, name: profile.name });
      },
    });

    // Cập nhật thông tin đọc được và trạng thái sau khi lướt
    const patch: Parameters<typeof updateProfile>[1] = {
      status: outcome.status,
      lastError: outcome.error,
      ...(outcome.uid ? { fbUid: outcome.uid } : {}),
      ...(outcome.fbName ? { fbName: outcome.fbName } : {}),
    };

    if (outcome.status === 'ready') {
      patch.lastSurfedAt = Date.now();
      if (!outcome.stoppedByUser || outcome.scrollCount >= 2) {
        patch.incrementSession = true;
      }
      scheduleJitter.delete(profileId);
      const mins = Math.max(1, Math.round(outcome.elapsedSec / 60));
      const parts = [
        `${mins} phút`,
        `cuộn ${outcome.scrollCount} nhịp`,
        ...(outcome.expandedCount ? [`mở ${outcome.expandedCount} bài dài`] : []),
        ...(outcome.photosViewed ? [`xem ${outcome.photosViewed} ảnh`] : []),
        ...(outcome.likesDone ? [`thả ${outcome.likesDone} Like`] : []),
      ];
      pushLog(
        'ok',
        outcome.stoppedByUser
          ? `Đã dừng sớm (${parts.join(', ')})`
          : `Lướt xong bảng tin (${parts.join(', ')})`,
        { id: profile.id, name: profile.name }
      );
    } else if (outcome.status === 'error') {
      scheduleHold.set(profileId, Date.now() + RETRY_AFTER_ERROR_MS);
      pushLog('error', `Lỗi khi lướt: ${outcome.error}`, { id: profile.id, name: profile.name });
    }

    updateProfile(profileId, patch);
  } catch (err) {
    const msg = (err as Error)?.message || String(err);
    scheduleHold.set(profileId, Date.now() + RETRY_AFTER_ERROR_MS);
    updateProfile(profileId, { status: 'error', lastError: msg });
    pushLog('error', `Không mở được trình duyệt: ${msg}`, { id: profile.id, name: profile.name });
  } finally {
    if (session.context) {
      await session.context.close().catch(() => undefined);
    }
    activeSessions.delete(profileId);
    pumpQueue();
    notifySlotFreed('browser');
  }
}

export function enqueueSurf(profileIds?: string[]): { queued: number; skipped: string[] } {
  const candidates =
    profileIds && profileIds.length > 0
      ? profileIds
          .map((id) => getProfile(id))
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
      : listProfiles().filter((p) => p.enabled);

  let queuedCount = 0;
  const skipped: string[] = [];

  for (const p of candidates) {
    if (isProfileBusy(p.id)) {
      skipped.push(`${p.name} (đang chạy/đang mở)`);
      continue;
    }
    if (p.status === 'checkpoint') {
      skipped.push(`${p.name} (đang bị xác minh CP)`);
      continue;
    }
    queue.push(p.id);
    scheduleHold.delete(p.id);
    updateProfile(p.id, { status: 'queued', lastError: '' });
    queuedCount += 1;
  }

  if (queuedCount > 0) {
    paused = false;
    pushLog('info', `Đã xếp ${queuedCount} nick vào hàng đợi lướt bảng tin`);
    pumpQueue();
  }
  return { queued: queuedCount, skipped };
}

export function pauseRunner(): void {
  paused = true;
  pushLog('info', 'Đã tạm dừng lướt bảng tin');
}

export function resumeRunner(): void {
  paused = false;
  pushLog('info', 'Đã tiếp tục lướt bảng tin');
  pumpQueue();
}

export async function stopRunner(): Promise<void> {
  paused = false;
  // Gỡ toàn bộ nick đang chờ trong hàng đợi
  while (queue.length > 0) {
    const id = queue.shift()!;
    holdSchedule(id);
    const p = getProfile(id);
    if (p && p.status === 'queued') {
      updateProfile(id, { status: p.fbUid ? 'ready' : 'new' });
    }
  }
  // Ra tín hiệu dừng cho các phiên đang lướt (không đụng cửa sổ anh đang Mở tay)
  for (const s of activeSessions.values()) {
    if (s.mode === 'surf') {
      holdSchedule(s.profileId);
      s.stopRequested = true;
      s.live.currentAction = 'Đang đóng cửa sổ...';
    }
  }
  pushLog('warn', 'Đã gửi lệnh dừng tất cả lượt lướt tự động');
}

/**
 * Mở cửa sổ trình duyệt thật (luôn hiện màn hình) để anh tự đăng nhập Facebook hoặc xử lý checkpoint.
 */
export async function openManualProfile(profileId: string): Promise<void> {
  const profile = getProfile(profileId);
  if (!profile) throw new Error('Không tìm thấy hồ sơ nick');
  if (activeSessions.has(profileId)) {
    throw new Error('Hồ sơ này đang mở hoặc đang lướt rồi');
  }
  if (isWorkflowTargetBusy('browser', profileId)) {
    throw new Error('Hồ sơ này đang chạy kịch bản. Hãy dừng kịch bản trước khi mở tay.');
  }
  const qIdx = queue.indexOf(profileId);
  if (qIdx >= 0) queue.splice(qIdx, 1);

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
      currentAction: 'Đang mở cửa sổ cho anh thao tác tay...',
    },
  };
  const statusBefore =
    profile.status === 'queued' ? (profile.fbUid ? 'ready' : 'new') : profile.status;
  activeSessions.set(profileId, session);
  updateProfile(profileId, { status: 'manual', lastError: '' });

  try {
    const context = await launchProfileBrowser(profile, { headless: false });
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
          session.live.currentAction = `Đã nhận đăng nhập (${info.fbName || info.uid}) — đóng cửa sổ để lưu`;
        } else if (info.state === 'checkpoint') {
          session.live.currentAction = 'Đang ở trang xác minh Facebook — hãy xử lý trên cửa sổ trình duyệt';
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
            : 'Đã đóng cửa sổ thao tác tay',
          { id: current.id, name: current.name }
        );
      }
      pumpQueue();
    });

    // Bấm Đóng khi trình duyệt còn đang khởi động
    if (session.stopRequested) {
      await context.close().catch(() => undefined);
      return;
    }

    const page = context.pages()[0] || (await context.newPage());
    const startUrl = profile.startUrl || DEFAULT_START_URL;
    await page
      .goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
      .catch(() => undefined);
    if (session.stopRequested) return;

    session.live.currentAction = 'Cửa sổ đang mở — thao tác xong cứ đóng cửa sổ lại để lưu phiên';
    pushLog('info', `Đã mở cửa sổ trình duyệt (${startUrl}) để anh thao tác tay`, {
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
    pushLog('error', `Không mở được cửa sổ tay: ${msg}`, { id: profile.id, name: profile.name });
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
  stopWorkflowTarget('browser', profileId);
  const qIdx = queue.indexOf(profileId);
  if (qIdx >= 0) {
    queue.splice(qIdx, 1);
    holdSchedule(profileId);
    const p = getProfile(profileId);
    if (p && p.status === 'queued') {
      updateProfile(profileId, { status: p.fbUid ? 'ready' : 'new' });
    }
  }
  const session = activeSessions.get(profileId);
  if (!session) return;
  if (session.mode === 'surf') holdSchedule(profileId);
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
    throw new Error('Hồ sơ đang mở hoặc đang lướt. Hãy đóng lại trước khi nạp cookie.');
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
    pumpQueue();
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

  if (isWorkflowTargetBusy('browser', profileId)) {
    throw new Error('Hồ sơ đang chạy kịch bản. Hãy dừng kịch bản trước khi trích cookie.');
  }
  if (queue.includes(profileId)) {
    throw new Error('Hồ sơ đang nằm trong hàng đợi lướt. Hãy gỡ khỏi hàng đợi trước khi trích cookie.');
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
    pumpQueue();
  }
}

function tickAutoSchedule(): void {
  const settings = getSettings();
  if (!settings.autoScheduleEnabled || paused) return;
  if (!getCamoufoxStatus().installed) return;

  const hour = vnHour();
  if (!isWithinHours(hour, settings.scheduleStartHour, settings.scheduleEndHour)) return;

  const now = Date.now();
  const baseIntervalMs = settings.repeatEveryHours * 3600_000;

  for (const p of listProfiles()) {
    if (!p.enabled) continue;
    // Nick từng bị lỗi (rớt mạng...) vẫn được thử lại, nhưng phải nghỉ một lúc
    if (p.status !== 'ready' && p.status !== 'error') continue;
    if (now < (scheduleHold.get(p.id) || 0)) continue;
    if (isProfileBusy(p.id)) continue;

    const neededMs = Math.round(baseIntervalMs * getJitterFactor(p.id));
    if (p.lastSurfedAt === 0 || now - p.lastSurfedAt >= neededMs) {
      queue.push(p.id);
      updateProfile(p.id, { status: 'queued', lastError: '' });
      pushLog('info', 'Tự động xếp lịch lướt bảng tin theo khung giờ', { id: p.id, name: p.name });
    }
  }
  pumpQueue();
}

export function startScheduler(): void {
  if (scheduleTimer) return;
  scheduleTimer = setInterval(() => {
    try {
      tickAutoSchedule();
    } catch (err) {
      console.warn('[PC-Browser] Lỗi bộ lập lịch:', (err as Error).message);
    }
  }, 30_000);
}

export async function shutdownAll(): Promise<void> {
  if (scheduleTimer) {
    clearInterval(scheduleTimer);
    scheduleTimer = null;
  }
  queue.length = 0;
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
    const s = activeSessions.get(p.id);
    const live = s
      ? {
          ...s.live,
          elapsedSec: Math.max(0, Math.round((Date.now() - s.live.startedAt) / 1000)),
        }
      : null;
    return toProfileView(p, live);
  });

  return {
    version: 1,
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
      activeCount: activeSurfCount(),
      manualCount: activeManualCount(),
      queuedIds: [...queue],
      paused,
    },
    settings: getSettings(),
    groups: listGroups(),
    proxies: listProxies().map(toProxyPoolView),
    profiles,
    logs: listLogs(),
  };
}
