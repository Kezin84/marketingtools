import type { BrowserContext, Page } from 'playwright-core';
import type { LiveSessionInfo, SurfSettings } from './types.js';

export interface SessionInspection {
  state: 'ready' | 'login_required' | 'checkpoint';
  uid: string;
  fbName: string;
  reason: string;
}

export interface SurfControl {
  isStopped: () => boolean;
  isPaused: () => boolean;
  onUpdate: (patch: Partial<LiveSessionInfo>) => void;
  onLog: (level: 'info' | 'ok' | 'warn' | 'error', message: string) => void;
}

const FB_HOME = 'https://www.facebook.com/';

function randInt(min: number, max: number): number {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

function randFloat(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/** Ngủ theo từng đoạn ngắn 250ms để bấm Tạm dừng / Dừng hẳn phản hồi gần như ngay lập tức. */
async function smartSleep(ms: number, control: SurfControl): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (control.isStopped()) return false;
    while (control.isPaused()) {
      if (control.isStopped()) return false;
      control.onUpdate({ currentAction: 'Đang tạm dừng...' });
      await new Promise((r) => setTimeout(r, 300));
    }
    const step = Math.min(250, Math.max(20, end - Date.now()));
    await new Promise((r) => setTimeout(r, step));
  }
  return !control.isStopped();
}

export async function inspectFacebookSession(
  context: BrowserContext,
  page: Page
): Promise<SessionInspection> {
  const url = page.url().toLowerCase();
  // Cửa sổ đã đóng thì báo lỗi, không được hiểu nhầm là chưa đăng nhập
  const cookies = await context.cookies('https://www.facebook.com');
  const uid = cookies.find((c) => c.name === 'c_user')?.value || '';
  const hasXs = cookies.some((c) => c.name === 'xs' && c.value.length > 0);

  if (
    url.includes('/checkpoint') ||
    url.includes('/two_step_verification') ||
    url.includes('/authentication') ||
    url.includes('/recover')
  ) {
    return {
      state: 'checkpoint',
      uid,
      fbName: '',
      reason: 'Facebook đang yêu cầu xác minh (checkpoint). Hãy bấm "Mở tay" để xử lý.',
    };
  }

  if (url.includes('/login') || !uid || !hasXs) {
    return {
      state: 'login_required',
      uid,
      fbName: '',
      reason: 'Nick chưa đăng nhập hoặc phiên đã hết hạn. Hãy bấm "Mở tay" hoặc "Nạp cookie".',
    };
  }

  const pageSignals = await page
    .evaluate(() => {
      const hasLoginForm = Boolean(
        document.querySelector(
          'form[action*="login"], input[name="email"][type="text"] ~ * input[name="pass"], input[name="pass"]'
        )
      );
      let name = '';
      const navProfile = document.querySelector<HTMLAnchorElement>(
        'a[href*="/me/"], a[aria-label*="Trang cá nhân"], a[aria-label*="Profile"]'
      );
      if (navProfile) {
        const txt = (navProfile.textContent || '').trim();
        if (txt && txt.length <= 60 && !/trang cá nhân|profile/i.test(txt)) {
          name = txt;
        }
      }
      if (!name) {
        const leftLink = document.querySelector<HTMLAnchorElement>(
          '[role="navigation"] a[href^="https://www.facebook.com/"]:not([href*="/groups"]):not([href*="/friends"]):not([href*="/watch"]):not([href*="/marketplace"]) span'
        );
        const txt = (leftLink?.textContent || '').trim();
        if (txt && txt.length >= 2 && txt.length <= 60) {
          name = txt;
        }
      }
      return { hasLoginForm, name };
    })
    .catch(() => ({ hasLoginForm: false, name: '' }));

  if (pageSignals.hasLoginForm) {
    return {
      state: 'login_required',
      uid: '',
      fbName: '',
      reason: 'Trang đang hiện khung đăng nhập. Hãy bấm "Mở tay" để đăng nhập.',
    };
  }

  return {
    state: 'ready',
    uid,
    fbName: pageSignals.name,
    reason: '',
  };
}

/** Đóng nhẹ các hộp thoại hỏi bật thông báo / cookie banner nếu xuất hiện */
async function dismissMinorPopups(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      const labels = ['Lúc khác', 'Not now', 'Đóng', 'Close'];
      for (const btn of Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"] [role="button"], [role="dialog"] button'
        )
      )) {
        const text = (btn.innerText || btn.getAttribute('aria-label') || '').trim();
        if (labels.some((l) => l.toLowerCase() === text.toLowerCase())) {
          btn.click();
          return;
        }
      }
    })
    .catch(() => undefined);
}

/** Lấy vùng an toàn nằm đúng giữa cột Bảng tin (`[role="main"]`) để lăn chuột không rơi sang cột bên */
async function getMainFeedPoint(page: Page): Promise<{ x: number; y: number; scrollY: number }> {
  return page
    .evaluate(() => {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const main = document.querySelector<HTMLElement>('[role="main"]');
      let left = vw * 0.34;
      let right = vw * 0.66;
      if (main) {
        const r = main.getBoundingClientRect();
        if (r.width >= 320) {
          left = Math.max(80, r.left + r.width * 0.18);
          right = Math.min(vw - 80, r.right - r.width * 0.18);
        }
      }
      if (right <= left + 40) {
        left = vw * 0.38;
        right = vw * 0.62;
      }
      return {
        x: Math.round(left + Math.random() * (right - left)),
        y: Math.round(vh * (0.28 + Math.random() * 0.44)),
        scrollY: Math.round(window.scrollY || 0),
      };
    })
    .catch(() => ({ x: 640, y: 380, scrollY: 0 }));
}

/** Đưa con trỏ chuột nhẹ vào vùng giữa cột Bảng tin */
async function moveIntoFeed(page: Page): Promise<number> {
  const pt = await getMainFeedPoint(page);
  await page.mouse.move(pt.x, pt.y, { steps: randInt(5, 11) }).catch(() => undefined);
  return pt.scrollY;
}

/** Cuộn 1 nhịp mượt bằng con lăn chuột thật (kèm kiểm tra trang có thật sự cuộn xuống không) */
async function wheelFlick(page: Page, deltaY: number, control: SurfControl): Promise<boolean> {
  const beforeY = await page.evaluate(() => window.scrollY || 0).catch(() => 0);
  const steps = randInt(4, 7);
  const perStep = deltaY / steps;

  for (let i = 0; i < steps; i++) {
    if (control.isStopped()) return false;
    const jittered = Math.round(perStep * randFloat(0.75, 1.25));
    await page.mouse.wheel(0, jittered).catch(() => undefined);
    if (!(await smartSleep(randInt(25, 70), control))) return false;
  }

  // Nếu con trỏ lỡ nằm trên khung cuộn riêng (Story/video/cột bên) khiến bảng tin không nhích,
  // dùng smooth scroll nhẹ trên window để không bị đứng yên một chỗ.
  const afterY = await page.evaluate(() => window.scrollY || 0).catch(() => beforeY);
  if (deltaY > 0 && Math.abs(afterY - beforeY) < 25) {
    await page
      .evaluate((dy) => {
        window.scrollBy({ top: dy, behavior: 'smooth' });
      }, deltaY)
      .catch(() => undefined);
    if (!(await smartSleep(randInt(280, 520), control))) return false;
  }
  return true;
}

/**
 * Cuộn liên tục thành 1 đợt tự nhiên (2–4 nhịp lăn chuột nối nhau qua ~1–2 bài viết),
 * giống tay người lướt bảng tin thật thay vì cứ nhích nửa bài rồi đứng im.
 */
async function continuousFeedScroll(
  page: Page,
  control: SurfControl
): Promise<{ ok: boolean; flicks: number }> {
  await moveIntoFeed(page);
  const flicks = randInt(2, 4);
  let done = 0;

  for (let i = 0; i < flicks; i++) {
    if (control.isStopped()) return { ok: false, flicks: done };
    const dy = randInt(280, 560);
    if (!(await wheelFlick(page, dy, control))) return { ok: false, flicks: done };
    done += 1;
    // Nghỉ rất ngắn giữa các nhịp lăn trong cùng 1 đợt lướt (giống mắt liếc qua bài)
    if (i < flicks - 1) {
      if (!(await smartSleep(randInt(380, 1_150), control))) return { ok: false, flicks: done };
    }
  }
  return { ok: true, flicks: done };
}

/** Tìm nút "Xem thêm" / "See more" bên trong bài viết trên bảng tin để bấm mở rộng */
async function tryExpandSeeMore(page: Page): Promise<boolean> {
  const point = await page
    .evaluate(() => {
      const vh = window.innerHeight;
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>('[role="main"] [role="article"] [role="button"]')
      );
      for (const el of candidates) {
        const text = (el.innerText || '').trim();
        if (text !== 'Xem thêm' && text !== 'See more') continue;
        const r = el.getBoundingClientRect();
        if (r.width > 10 && r.height > 10 && r.top > 120 && r.bottom < vh - 100) {
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
      }
      return null;
    })
    .catch(() => null);

  if (!point) return false;
  await page.mouse.move(point.x, point.y, { steps: randInt(7, 14) }).catch(() => undefined);
  await page.mouse.click(point.x, point.y, { delay: randInt(40, 110) }).catch(() => undefined);
  return true;
}

/** Đóng khung xem ảnh Facebook theo đúng kiểu SPA — TUYỆT ĐỐI KHÔNG F5 tải lại trang chủ */
async function closePhotoViewerSpa(page: Page, control: SurfControl): Promise<void> {
  // Cách 1: Bấm nút Đóng (X) trên chính hộp xem ảnh Facebook
  const closePt = await page
    .evaluate(() => {
      const selectors = [
        '[role="dialog"] [role="button"][aria-label="Đóng"]',
        '[role="dialog"] [role="button"][aria-label="Close"]',
        '[role="button"][aria-label="Đóng"]',
        '[role="button"][aria-label="Close"]',
      ];
      for (const sel of selectors) {
        const btns = Array.from(document.querySelectorAll<HTMLElement>(sel));
        for (const btn of btns) {
          const r = btn.getBoundingClientRect();
          if (r.width >= 20 && r.height >= 20 && r.top >= 0 && r.top < 120) {
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }
        }
      }
      return null;
    })
    .catch(() => null);

  if (closePt) {
    await page.mouse.move(closePt.x, closePt.y, { steps: randInt(6, 12) }).catch(() => undefined);
    await page.mouse.click(closePt.x, closePt.y, { delay: randInt(40, 100) }).catch(() => undefined);
    await smartSleep(randInt(600, 1_100), control);
  }

  // Cách 2: Nếu vẫn còn ở /photo thì bấm phím Escape
  if (page.url().includes('/photo')) {
    await page.keyboard.press('Escape').catch(() => undefined);
    await smartSleep(randInt(600, 1_000), control);
  }

  // Cách 3: Nếu vẫn chưa đóng thì gọi history.back() của SPA (không chờ domcontentloaded, không F5)
  if (page.url().includes('/photo')) {
    await page.evaluate(() => window.history.back()).catch(() => undefined);
    await smartSleep(randInt(900, 1_500), control);
  }
}

/** Mở 1 ảnh bài viết trong bảng tin xem vài giây rồi đóng gọn giữ nguyên vị trí cuộn */
async function tryViewFeedPhoto(page: Page, control: SurfControl): Promise<boolean> {
  const point = await page
    .evaluate(() => {
      const vh = window.innerHeight;
      const links = Array.from(
        document.querySelectorAll<HTMLAnchorElement>(
          '[role="main"] [role="article"] a[href*="/photo"]'
        )
      );
      for (const a of links) {
        const r = a.getBoundingClientRect();
        if (r.width >= 220 && r.height >= 180 && r.top > 100 && r.bottom < vh - 100) {
          return {
            x: r.left + r.width * (0.35 + Math.random() * 0.3),
            y: r.top + r.height * (0.35 + Math.random() * 0.3),
          };
        }
      }
      return null;
    })
    .catch(() => null);

  if (!point) return false;
  await page.mouse.move(point.x, point.y, { steps: randInt(8, 15) }).catch(() => undefined);
  await page.mouse.click(point.x, point.y, { delay: randInt(40, 110) }).catch(() => undefined);

  const ok = await smartSleep(randInt(3_000, 6_500), control);
  if (!ok) return true;

  await closePhotoViewerSpa(page, control);
  return true;
}

/**
 * Thả Like nhẹ vào 1 bài viết CHƯA thích nằm trong khung nhìn.
 * Chỉ gọi khi người dùng chủ động bật `likeEnabled` và chưa vượt `maxLikesPerSession`.
 */
async function tryGentleLike(page: Page): Promise<boolean> {
  const point = await page
    .evaluate(() => {
      const vh = window.innerHeight;
      const buttons = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="main"] [role="article"] [role="button"][aria-label="Thích"], [role="main"] [role="article"] [role="button"][aria-label="Like"]'
        )
      );
      for (const btn of buttons) {
        if (btn.getAttribute('aria-pressed') === 'true') continue;
        if (btn.closest('[aria-label*="Bình luận"], [aria-label*="Comment"]')) continue;
        const r = btn.getBoundingClientRect();
        if (r.width >= 30 && r.height >= 20 && r.top > 130 && r.bottom < vh - 90) {
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
      }
      return null;
    })
    .catch(() => null);

  if (!point) return false;
  await page.mouse.move(point.x, point.y, { steps: randInt(8, 16) }).catch(() => undefined);
  await page.mouse.click(point.x, point.y, { delay: randInt(50, 130) }).catch(() => undefined);
  return true;
}

export interface SurfRunOutcome {
  status: 'ready' | 'login_required' | 'checkpoint' | 'error';
  uid: string;
  fbName: string;
  error: string;
  scrollCount: number;
  expandedCount: number;
  photosViewed: number;
  likesDone: number;
  elapsedSec: number;
  stoppedByUser: boolean;
}

/**
 * Kịch bản CHỈ LƯỚT BẢNG TIN Facebook tự nhiên như người thật.
 * Tuyệt đối không đăng bài, không bình luận, không nhắn tin, không kết bạn.
 */
export async function runNewsFeedSurf(
  context: BrowserContext,
  settings: SurfSettings,
  control: SurfControl
): Promise<SurfRunOutcome> {
  const startedAt = Date.now();
  const targetSec = randInt(settings.minMinutes * 60, settings.maxMinutes * 60);
  const deadline = startedAt + targetSec * 1000;

  let scrollCount = 0;
  let expandedCount = 0;
  let photosViewed = 0;
  let likesDone = 0;
  let uid = '';
  let fbName = '';

  const report = (currentAction: string): void => {
    control.onUpdate({
      targetSec,
      elapsedSec: Math.max(0, Math.round((Date.now() - startedAt) / 1000)),
      scrollCount,
      expandedCount,
      photosViewed,
      likesDone,
      currentAction,
    });
  };

  try {
    const page = context.pages()[0] || (await context.newPage());
    report('Đang mở trang chủ Facebook...');
    await page.goto(FB_HOME, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    if (!(await smartSleep(randInt(3_000, 5_000), control))) {
      return {
        status: 'ready',
        uid,
        fbName,
        error: '',
        scrollCount,
        expandedCount,
        photosViewed,
        likesDone,
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
        stoppedByUser: true,
      };
    }

    const check = await inspectFacebookSession(context, page);
    uid = check.uid;
    fbName = check.fbName;
    if (check.state !== 'ready') {
      control.onLog(check.state === 'checkpoint' ? 'error' : 'warn', check.reason);
      return {
        status: check.state,
        uid,
        fbName,
        error: check.reason,
        scrollCount,
        expandedCount,
        photosViewed,
        likesDone,
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
        stoppedByUser: false,
      };
    }

    await dismissMinorPopups(page);
    await moveIntoFeed(page);

    control.onLog(
      'info',
      `Bắt đầu lướt bảng tin dự kiến ${Math.round(targetSec / 60)} phút${settings.likeEnabled ? ` (tối đa ${settings.maxLikesPerSession} Like)` : ' (chỉ đọc, không Like)'}`
    );

    let lastLikeAt = 0;
    let lastPhotoAt = Date.now(); // Tránh mở ảnh ngay ở bài đầu tiên
    let loopIndex = 0;

    while (Date.now() < deadline) {
      if (control.isStopped()) break;
      loopIndex += 1;

      // Định kỳ kiểm tra xem có bị đá sang checkpoint/login không
      if (loopIndex % 10 === 0) {
        const recheck = await inspectFacebookSession(context, page);
        if (recheck.state !== 'ready') {
          control.onLog('error', recheck.reason);
          return {
            status: recheck.state,
            uid: recheck.uid || uid,
            fbName: recheck.fbName || fbName,
            error: recheck.reason,
            scrollCount,
            expandedCount,
            photosViewed,
            likesDone,
            elapsedSec: Math.round((Date.now() - startedAt) / 1000),
            stoppedByUser: false,
          };
        }
      }

      // Chỉ quay lại Facebook nếu lỡ bị chuyển hẳn ra ngoài tên miền facebook.com
      const curUrl = page.url();
      if (!curUrl.includes('facebook.com')) {
        await page.goto(FB_HOME, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);
      } else if (curUrl.includes('/photo')) {
        await closePhotoViewerSpa(page, control);
      }

      // Thỉnh thoảng (8%) sau khi đã cuộn sâu mới nhích ngược nhẹ lên xem lại bài vừa qua
      const curScrollY = await page.evaluate(() => window.scrollY || 0).catch(() => 0);
      const scrollBack = scrollCount >= 8 && curScrollY > 1800 && Math.random() < 0.08;

      if (scrollBack) {
        report('Cuộn ngược nhẹ xem lại bài vừa qua...');
        await moveIntoFeed(page);
        if (!(await wheelFlick(page, -randInt(180, 360), control))) break;
      } else {
        report('Đang lướt bảng tin...');
        const res = await continuousFeedScroll(page, control);
        scrollCount += res.flicks;
        if (!res.ok) break;
      }

      // Nhịp nghỉ tự nhiên: ~45% lướt qua nhanh (2–5s), ~55% dừng đọc kỹ theo cấu hình
      const quickSkim = Math.random() < 0.45;
      const minMs = settings.scrollPauseMinSec * 1000;
      const maxMs = settings.scrollPauseMaxSec * 1000;
      const rawPause = quickSkim
        ? randInt(Math.min(2_200, minMs), Math.min(5_200, maxMs))
        : randInt(minMs, maxMs);
      const dwellMs = Math.min(rawPause, Math.max(1_500, deadline - Date.now()));
      report(`Đang đọc bài (${Math.round(dwellMs / 1000)}s)...`);
      if (!(await smartSleep(dwellMs, control))) break;

      if (Date.now() >= deadline) break;

      // 1. Thỉnh thoảng bấm "Xem thêm" mở rộng bài viết dài
      if (settings.expandSeeMore && Math.random() < 0.24) {
        const expanded = await tryExpandSeeMore(page);
        if (expanded) {
          expandedCount += 1;
          report('Đang đọc bài vừa bấm "Xem thêm"...');
          if (!(await smartSleep(randInt(3_500, 8_000), control))) break;
        }
      }

      if (Date.now() >= deadline) break;

      // 2. Thỉnh thoảng bấm xem ảnh rồi đóng kiểu SPA (giữ nguyên vị trí cuộn, không F5)
      if (
        settings.viewPhotos &&
        scrollCount >= 4 &&
        Date.now() - lastPhotoAt > 55_000 &&
        Math.random() < 0.14
      ) {
        report('Đang xem ảnh trên bảng tin...');
        const viewed = await tryViewFeedPhoto(page, control);
        if (viewed) {
          photosViewed += 1;
          lastPhotoAt = Date.now();
          report('Đã đóng ảnh, tiếp tục lướt...');
        }
      }

      if (Date.now() >= deadline) break;

      // 3. Thả Like nhẹ (CHỈ khi bật công tắc và còn hạn mức, cách nhau tối thiểu 35s)
      if (
        settings.likeEnabled &&
        likesDone < settings.maxLikesPerSession &&
        scrollCount >= 4 &&
        Date.now() - lastLikeAt > 35_000 &&
        Math.random() < 0.16
      ) {
        const liked = await tryGentleLike(page);
        if (liked) {
          likesDone += 1;
          lastLikeAt = Date.now();
          control.onLog('info', `Đã thả Like nhẹ (${likesDone}/${settings.maxLikesPerSession})`);
          report('Vừa thả Like, nghỉ nhẹ...');
          if (!(await smartSleep(randInt(2_000, 4_500), control))) break;
        }
      }
    }

    const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const stoppedByUser = control.isStopped();
    return {
      status: 'ready',
      uid,
      fbName,
      error: '',
      scrollCount,
      expandedCount,
      photosViewed,
      likesDone,
      elapsedSec,
      stoppedByUser,
    };
  } catch (err) {
    const msg = (err as Error)?.message || String(err);
    // Chờ một nhịp để biết lỗi này có phải do người dùng vừa đóng cửa sổ hay không
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (control.isStopped()) {
      return {
        status: 'ready',
        uid,
        fbName,
        error: '',
        scrollCount,
        expandedCount,
        photosViewed,
        likesDone,
        elapsedSec: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
        stoppedByUser: true,
      };
    }
    return {
      status: 'error',
      uid,
      fbName,
      error: msg,
      scrollCount,
      expandedCount,
      photosViewed,
      likesDone,
      elapsedSec: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
      stoppedByUser: control.isStopped(),
    };
  }
}
