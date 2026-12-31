import crypto from 'node:crypto';
import type { BrowserContext, Page } from 'playwright-core';
import {
  isPaused,
  isWorkflowTargetBusy,
  markScriptStarted,
  notifySlotFreed,
  onSlotFreed,
  registerScript,
  releaseScript,
  startedScriptOf,
  startedWorkflowCount,
} from './automationRegistry.js';
import { getCamoufoxStatus, launchProfileBrowser } from './browserLauncher.js';
import { scanFacebookVisiblePosts, splitKeywordList } from './fbKeywordScanner.js';
import { dueScripts, isHeld, markScriptRun, realStatus } from './profileScripts.js';
import { isHandBusy } from './runner.js';
import { getProfile, getSettings, pushLog, updateProfile } from './store.js';
import { inspectFacebookSession, runNewsFeedSurf } from './surfEngine.js';
import type { LiveSessionInfo, SurfSettings } from './types.js';
import {
  addRunRecord,
  getWorkflow,
  listKeywordHits,
  listRunRecords,
  listWorkflows,
  getTelegramAlertConfigView,
  recordKeywordHit,
  sendTelegramHtmlMessage,
} from './workflowStore.js';
import type {
  RunResult,
  StepCount,
  WorkflowDefinition,
  WorkflowRunView,
  WorkflowStateResponse,
  WorkflowStep,
} from './workflowTypes.js';

interface ActiveWorkflowRun {
  runId: string;
  workflowId: string;
  workflowName: string;
  targetId: string;
  targetName: string;
  startedAt: number;
  stepsDone: number;
  hitsFound: number;
  currentStep: string;
  currentStepId: string;
  counts: Record<string, StepCount>;
  /** Số liệu riêng của bước lướt bảng tin */
  surf: Partial<LiveSessionInfo>;
  stopRequested: boolean;
  /** Còn đang chờ tới lượt, chưa mở cửa sổ */
  waiting: boolean;
  wf: WorkflowDefinition;
  /** Bước vừa rồi cho biết nick cần đăng nhập hoặc bị xác minh thì ngưng cả lượt */
  blocked?: { status: ProfileStatus; reason: string };
  /** Trạng thái nick trước khi chạy, để trả lại nếu bị dừng giữa chừng */
  statusBefore?: ProfileStatus;
  errorBefore?: string;
  context?: BrowserContext | null;
}

type ProfileStatus = NonNullable<Parameters<typeof updateProfile>[1]['status']>;

const activeRuns = new Map<string, ActiveWorkflowRun>();

/** Hồ sơ có thể đã bị xóa trong lúc chạy, ghi không được thì bỏ qua */
function patchProfile(id: string, patch: Parameters<typeof updateProfile>[1]): void {
  if (!getProfile(id)) return;
  try {
    updateProfile(id, patch);
  } catch (err) {
    console.warn('[PC-Workflow] Khong ghi duoc trang thai ho so:', (err as Error).message);
  }
}
function randInt(min: number, max: number): number {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

function randFloat(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function resolveVars(raw: unknown, vars: Record<string, string>): string {
  const text = String(raw ?? '');
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k: string) =>
    vars[k] !== undefined ? vars[k]! : ''
  );
}

async function sleepStoppable(ms: number, run: ActiveWorkflowRun): Promise<boolean> {
  const end = Date.now() + Math.max(0, ms);
  while (Date.now() < end) {
    if (run.stopRequested) return false;
    await new Promise((r) => setTimeout(r, Math.min(250, Math.max(20, end - Date.now()))));
  }
  return waitWhilePaused(run);
}

/** Bấm Tạm dừng thì đứng yên tại chỗ tới khi bấm chạy tiếp hoặc dừng hẳn */
async function waitWhilePaused(run: ActiveWorkflowRun): Promise<boolean> {
  while (isPaused() && !run.stopRequested) await new Promise((r) => setTimeout(r, 300));
  return !run.stopRequested;
}

/** Gộp tham số của bước lướt bảng tin với mặc định, để bộ lướt dùng được ngay */
function surfSettingsOf(p: Record<string, unknown>): SurfSettings {
  const num = (key: string, fallback: number, min: number, max: number): number => {
    const n = Number(p[key]);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const minMinutes = num('minMinutes', 3, 1, 120);
  const minPause = num('minPauseSec', 4, 1, 120);
  return {
    ...getSettings(),
    minMinutes,
    maxMinutes: Math.max(minMinutes, num('maxMinutes', 6, 1, 180)),
    scrollPauseMinSec: minPause,
    scrollPauseMaxSec: Math.max(minPause, num('maxPauseSec', 16, 1, 300)),
    expandSeeMore: p.expandSeeMore !== false,
    viewPhotos: p.viewPhotos !== false,
    likeEnabled: p.likeEnabled === true,
    maxLikesPerSession: num('maxLikes', 2, 0, 30),
  };
}

function defaultStepLabel(step: WorkflowStep): string {
  const names: Record<WorkflowStep['type'], string> = {
    open_url: 'Mở trang web',
    wait: 'Nghỉ',
    scroll: 'Cuộn xuống',
    click_text: 'Bấm nút',
    click_selector: 'Bấm vào một chỗ',
    type_text: 'Gõ chữ',
    view_photo: 'Mở ảnh xem',
    scan_keywords: 'Tìm bài có từ khóa',
    loop: 'Lặp lại',
    notify: 'Báo qua Telegram',
    surf_feed: 'Lướt bảng tin Facebook',
  };
  return step.label || names[step.type] || step.type;
}

// ---- Hành động trình duyệt Camoufox ----

async function browserScrollNatural(
  page: Page,
  minFlicks: number,
  maxFlicks: number,
  allowScrollBack: boolean,
  run: ActiveWorkflowRun
): Promise<boolean> {
  const pt = await page
    .evaluate(() => {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const main = document.querySelector<HTMLElement>('[role="main"]');
      let left = vw * 0.34;
      let right = vw * 0.66;
      if (main) {
        const r = main.getBoundingClientRect();
        if (r.width >= 320) {
          left = Math.max(80, r.left + r.width * 0.2);
          right = Math.min(vw - 80, r.right - r.width * 0.2);
        }
      }
      return {
        x: Math.round(left + Math.random() * Math.max(20, right - left)),
        y: Math.round(vh * (0.3 + Math.random() * 0.4)),
        scrollY: Math.round(window.scrollY || 0),
      };
    })
    .catch(() => ({ x: 640, y: 380, scrollY: 0 }));

  await page.mouse.move(pt.x, pt.y, { steps: randInt(5, 10) }).catch(() => undefined);

  if (allowScrollBack && pt.scrollY > 1600 && Math.random() < 0.09) {
    const dy = -randInt(200, 380);
    for (let s = 0; s < 4; s++) {
      if (run.stopRequested) return false;
      await page.mouse.wheel(0, Math.round(dy / 4)).catch(() => undefined);
      if (!(await sleepStoppable(randInt(30, 65), run))) return false;
    }
    return true;
  }

  const flicks = randInt(Math.max(1, minFlicks), Math.max(1, maxFlicks));
  for (let i = 0; i < flicks; i++) {
    if (run.stopRequested) return false;
    const beforeY = await page.evaluate(() => window.scrollY || 0).catch(() => 0);
    const dy = randInt(280, 540);
    const parts = randInt(4, 6);
    for (let s = 0; s < parts; s++) {
      if (run.stopRequested) return false;
      await page.mouse.wheel(0, Math.round((dy / parts) * randFloat(0.8, 1.2))).catch(() => undefined);
      if (!(await sleepStoppable(randInt(25, 65), run))) return false;
    }
    const afterY = await page.evaluate(() => window.scrollY || 0).catch(() => beforeY);
    if (Math.abs(afterY - beforeY) < 20) {
      await page
        .evaluate((delta) => window.scrollBy({ top: delta, behavior: 'smooth' }), dy)
        .catch(() => undefined);
      if (!(await sleepStoppable(350, run))) return false;
    }
    if (i < flicks - 1) {
      if (!(await sleepStoppable(randInt(350, 950), run))) return false;
    }
  }
  return true;
}

async function browserClickByText(page: Page, texts: string[], scope: string): Promise<boolean> {
  if (!texts.length) return false;
  const pt = await page
    .evaluate(
      ({ labels, scopeMode }) => {
        const vh = window.innerHeight || 720;
        const selector =
          scopeMode === 'article'
            ? '[role="main"] [role="article"] [role="button"], [role="main"] [role="article"] button, [role="main"] [role="article"] a'
            : '[role="button"], button, a';
        const wanted = labels.map((l) => l.toLowerCase());
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
          const t = (el.innerText || el.getAttribute('aria-label') || '').trim().toLowerCase();
          if (!t || !wanted.some((w) => t === w)) continue;
          const r = el.getBoundingClientRect();
          if (r.width >= 10 && r.height >= 10 && r.top > 90 && r.bottom < vh - 70) {
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }
        }
        return null;
      },
      { labels: texts, scopeMode: scope }
    )
    .catch(() => null);
  if (!pt) return false;
  await page.mouse.move(pt.x, pt.y, { steps: randInt(6, 12) }).catch(() => undefined);
  await page.mouse.click(pt.x, pt.y, { delay: randInt(40, 100) }).catch(() => undefined);
  return true;
}

async function browserViewPhoto(page: Page, minSec: number, maxSec: number, run: ActiveWorkflowRun): Promise<void> {
  const pt = await page
    .evaluate(() => {
      const vh = window.innerHeight || 720;
      for (const a of Array.from(
        document.querySelectorAll<HTMLAnchorElement>('[role="main"] [role="article"] a[href*="/photo"]')
      )) {
        const r = a.getBoundingClientRect();
        if (r.width >= 200 && r.height >= 160 && r.top > 90 && r.bottom < vh - 90) {
          return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
        }
      }
      return null;
    })
    .catch(() => null);
  if (!pt) return;
  await page.mouse.move(pt.x, pt.y, { steps: randInt(7, 13) }).catch(() => undefined);
  await page.mouse.click(pt.x, pt.y, { delay: randInt(40, 100) }).catch(() => undefined);
  if (!(await sleepStoppable(randInt(minSec * 1000, maxSec * 1000), run))) return;
  await page.keyboard.press('Escape').catch(() => undefined);
  await sleepStoppable(700, run);
  if (page.url().includes('/photo')) {
    await page.evaluate(() => window.history.back()).catch(() => undefined);
    await sleepStoppable(800, run);
  }
}

// ---- Thực thi đệ quy danh sách bước ----

async function executeBrowserSteps(
  steps: WorkflowStep[],
  page: Page,
  wf: WorkflowDefinition,
  vars: Record<string, string>,
  run: ActiveWorkflowRun,
  sessionSeen: Set<string>,
  readPosts: Set<string>,
  urlCursor: { idx: number }
): Promise<boolean> {
  for (const step of steps) {
    if (!(await waitWhilePaused(run))) return false;
    if (!step.enabled) continue;
    const chance = step.chance ?? 100;
    if (chance < 100 && Math.random() * 100 > chance) continue;

    run.currentStep = defaultStepLabel(step);
    run.currentStepId = step.id;
    const count = (run.counts[step.id] ||= { n: 0 });
    count.n += 1;
    const p = step.params || {};

    switch (step.type) {
      case 'open_url': {
        const rawUrls = resolveVars(p.urls, vars);
        const list = rawUrls
          .split(/[\r\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (!list.length) break;
        const pickMode = String(p.pickMode || 'first');
        let chosen = list[0]!;
        if (pickMode === 'random') {
          chosen = list[Math.floor(Math.random() * list.length)]!;
        } else if (pickMode === 'sequence') {
          chosen = list[urlCursor.idx % list.length]!;
          urlCursor.idx += 1;
        }
        const url = /^https?:\/\//i.test(chosen) ? chosen : `https://${chosen}`;
        vars.url = url;
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        run.stepsDone += 1;
        break;
      }

      case 'wait': {
        const minSec = Math.max(1, Number(p.minSec ?? 3));
        const maxSec = Math.max(minSec, Number(p.maxSec ?? minSec + 2));
        const ms = randInt(minSec * 1000, maxSec * 1000);
        run.currentStep = `${defaultStepLabel(step)}, ${Math.round(ms / 1000)} giây`;
        if (!(await sleepStoppable(ms, run))) return false;
        run.stepsDone += 1;
        break;
      }

      case 'scroll': {
        const minFlicks = Number(p.minFlicks ?? 2);
        const maxFlicks = Number(p.maxFlicks ?? 4);
        const allowBack = p.allowScrollBack !== false;
        if (!(await browserScrollNatural(page, minFlicks, maxFlicks, allowBack, run))) return false;
        run.stepsDone += 1;
        break;
      }

      case 'click_text': {
        const labels = splitKeywordList(resolveVars(p.texts, vars));
        const scope = String(p.scope || 'article');
        const clicked = await browserClickByText(page, labels, scope);
        if (clicked) {
          if (!(await sleepStoppable(randInt(800, 1_800), run))) return false;
        }
        run.stepsDone += 1;
        break;
      }

      case 'click_selector': {
        const sel = resolveVars(p.selector, vars).trim();
        if (sel) {
          await page.locator(sel).first().click({ timeout: 5_000 }).catch(() => undefined);
          if (!(await sleepStoppable(randInt(600, 1_200), run))) return false;
        }
        run.stepsDone += 1;
        break;
      }

      case 'type_text': {
        const sel = resolveVars(p.selector, vars).trim();
        const txt = resolveVars(p.text, vars);
        if (sel && txt) {
          const loc = page.locator(sel).first();
          await loc.click({ timeout: 5_000 }).catch(() => undefined);
          await loc.pressSequentially(txt, { delay: randInt(55, 135) }).catch(() => undefined);
          if (p.pressEnter === true) {
            await page.keyboard.press('Enter').catch(() => undefined);
          }
        }
        run.stepsDone += 1;
        break;
      }

      case 'view_photo': {
        const minSec = Math.max(2, Number(p.minSec ?? 3));
        const maxSec = Math.max(minSec, Number(p.maxSec ?? 6));
        await browserViewPhoto(page, minSec, maxSec, run);
        run.stepsDone += 1;
        break;
      }

      case 'scan_keywords': {
        const includeKeywords = splitKeywordList(resolveVars(p.includeKeywords, vars));
        const excludeKeywords = splitKeywordList(resolveVars(p.excludeKeywords, vars));
        if (!includeKeywords.length) break;

        const seenBefore = readPosts.size;
        const scanned = await scanFacebookVisiblePosts(
          page,
          {
            includeKeywords,
            excludeKeywords,
            ignoreSponsored: p.ignoreSponsored !== false,
            autoExpandSeeMore: p.autoExpandSeeMore !== false,
            minTextLength: Math.max(5, Number(p.minTextLength ?? 12)),
          },
          sessionSeen,
          readPosts
        );
        count.seen = (count.seen || 0) + readPosts.size - seenBefore;

        for (const post of scanned) {
          const saved = await recordKeywordHit(
            {
              dedupeKey: post.dedupeKey,
              workflowId: wf.id,
              workflowName: wf.name,
              profileId: run.targetId,
              profileName: run.targetName,
              sourceUrl: page.url(),
              postUrl: post.postUrl,
              author: post.author,
              groupName: post.groupName,
              text: post.text,
              matchedKeywords: post.matchedKeywords,
            },
            p.notifyTelegram !== false,
            post.otherKeys
          );
          if (saved) {
            run.hitsFound += 1;
            count.hits = (count.hits || 0) + 1;
            vars.hits = String(run.hitsFound);
            pushLog(
              'ok',
              `Bắt được bài có từ “${post.matchedKeywords.join(', ')}” của ${post.author}${saved.telegramSent ? ', đã báo Telegram' : ''}`,
              { id: run.targetId, name: run.targetName }
            );
          }
        }
        run.stepsDone += 1;
        break;
      }

      case 'surf_feed': {
        const outcome = await runNewsFeedSurf(page.context(), surfSettingsOf(p), {
          isStopped: () => run.stopRequested,
          isPaused,
          onUpdate: (patch) => {
            Object.assign(run.surf, patch);
            if (patch.currentAction) run.currentStep = patch.currentAction;
          },
          onLog: (level, msg) => pushLog(level, msg, { id: run.targetId, name: run.targetName }),
        });
        if (outcome.uid || outcome.fbName) {
          patchProfile(run.targetId, {
            ...(outcome.uid ? { fbUid: outcome.uid } : {}),
            ...(outcome.fbName ? { fbName: outcome.fbName } : {}),
          });
        }
        if (outcome.status === 'error') throw new Error(outcome.error);
        if (outcome.status !== 'ready') {
          run.blocked = { status: outcome.status, reason: outcome.error };
          return false;
        }
        run.stepsDone += 1;
        break;
      }

      case 'notify': {
        const msg = resolveVars(p.message, { ...vars, url: page.url(), hits: String(run.hitsFound) }).trim();
        if (msg) await sendTelegramHtmlMessage(msg).catch(() => undefined);
        run.stepsDone += 1;
        break;
      }

      case 'loop': {
        const inner = step.steps || [];
        if (!inner.length) break;
        const mode = String(p.mode || 'duration');
        if (mode === 'count') {
          const times = randInt(
            Math.max(1, Number(p.minTimes ?? 3)),
            Math.max(1, Number(p.maxTimes ?? p.minTimes ?? 5))
          );
          for (let i = 0; i < times && !run.stopRequested; i++) {
            const ok = await executeBrowserSteps(inner, page, wf, vars, run, sessionSeen, readPosts, urlCursor);
            if (!ok) return false;
          }
        } else {
          const minsMin = Math.max(1, Number(p.minMinutes ?? 3));
          const minsMax = Math.max(minsMin, Number(p.maxMinutes ?? minsMin));
          const deadline = Date.now() + randInt(minsMin * 60, minsMax * 60) * 1000;
          while (Date.now() < deadline && !run.stopRequested) {
            const ok = await executeBrowserSteps(inner, page, wf, vars, run, sessionSeen, readPosts, urlCursor);
            if (!ok) return false;
          }
        }
        break;
      }

      default:
        break;
    }
  }
  return !run.stopRequested;
}

// ---- Khởi chạy kịch bản trên 1 hoặc nhiều đối tượng ----

function queueRun(wf: WorkflowDefinition, targetId: string, targetName: string): void {
  const run: ActiveWorkflowRun = {
    runId: `run_${crypto.randomBytes(4).toString('hex')}`,
    workflowId: wf.id,
    workflowName: wf.name,
    targetId,
    targetName,
    startedAt: Date.now(),
    stepsDone: 0,
    hitsFound: 0,
    currentStep: 'Đang chờ tới lượt',
    currentStepId: '',
    counts: {},
    surf: {},
    stopRequested: false,
    waiting: true,
    wf,
    context: null,
  };
  // Hồ sơ đang rảnh thì ghi là đang chờ. Đang chạy kịch bản khác thì để nguyên trạng thái của nó.
  if (!isWorkflowTargetBusy(targetId)) markWaiting(run);
  activeRuns.set(run.runId, run);
  registerScript({
    runId: run.runId,
    targetId,
    started: false,
    stop: () => requestStop(run),
    context: () => run.context || null,
    statusBefore: () => run.statusBefore,
    live: () => ({
      profileId: targetId,
      mode: 'script',
      workflowId: run.workflowId,
      workflowName: run.workflowName,
      startedAt: run.startedAt,
      elapsedSec: 0,
      targetSec: 0,
      scrollCount: 0,
      expandedCount: 0,
      photosViewed: 0,
      likesDone: 0,
      ...run.surf,
      currentAction: run.currentStep,
    }),
  });
}

function markWaiting(run: ActiveWorkflowRun): void {
  const profile = getProfile(run.targetId);
  run.statusBefore = profile?.status;
  run.errorBefore = profile?.lastError;
  patchProfile(run.targetId, { status: 'queued', lastError: '' });
}

function dropRun(run: ActiveWorkflowRun): void {
  activeRuns.delete(run.runId);
  releaseScript(run.runId);
  // Hồ sơ còn kịch bản khác đang chờ thì chuyển sang chờ lượt cho cái đó
  if (startedScriptOf(run.targetId)) return;
  const next = [...activeRuns.values()].find((r) => r.targetId === run.targetId && r.waiting);
  if (next && next.statusBefore === undefined) markWaiting(next);
}

/** Dừng một lượt: đang chờ thì gỡ luôn, đang chạy thì ra hiệu để nó tự đóng gọn */
function requestStop(run: ActiveWorkflowRun): void {
  run.stopRequested = true;
  run.currentStep = 'Đang dừng';
  if (!run.waiting) return;
  if (run.statusBefore) {
    patchProfile(run.targetId, { status: run.statusBefore, lastError: run.errorBefore || '' });
  }
  dropRun(run);
}

/** Mở tiếp các lượt đang chờ, không vượt quá số chạy cùng lúc đã đặt trong cài đặt */
function pumpWorkflowRuns(): void {
  if (isPaused()) return;
  const limit = Math.max(1, getSettings().concurrency);
  for (const run of [...activeRuns.values()]) {
    if (!run.waiting) continue;
    if (startedWorkflowCount() >= limit) return;
    // Một hồ sơ mỗi lúc chỉ chạy một kịch bản
    if (startedScriptOf(run.targetId) || isHandBusy(run.targetId)) continue;
    if (isHeld(run.targetId, run.wf)) {
      requestStop(run);
      continue;
    }
    if (run.statusBefore === undefined) markWaiting(run);
    run.waiting = false;
    run.startedAt = Date.now();
    markScriptStarted(run.runId);
    markScriptRun(run.targetId, run.workflowId, run.startedAt);
    void runOnBrowserProfile(run)
      .catch((err) => {
        console.error('[PC-Workflow] Loi kich ban:', (err as Error)?.message || err);
      })
      .finally(() => {
        dropRun(run);
        notifySlotFreed();
      });
  }
}

onSlotFreed(pumpWorkflowRuns);

let scheduleTimer: ReturnType<typeof setInterval> | null = null;

/** Đưa các kịch bản tới giờ vào hàng chờ */
function tickSchedule(): void {
  if (isPaused() || !getCamoufoxStatus().installed) return;
  for (const { profileId, workflowId } of dueScripts()) {
    const waiting = [...activeRuns.values()].some(
      (r) => r.targetId === profileId && r.workflowId === workflowId
    );
    const wf = getWorkflow(workflowId);
    const profile = getProfile(profileId);
    // Đang mở tay thì khoan, đóng cửa sổ xong lượt sau sẽ xếp vào
    if (waiting || !wf || !profile || isHandBusy(profileId)) continue;
    if (!wf.steps.some((s) => s.enabled)) continue;
    queueRun(wf, profileId, profile.name);
  }
  pumpWorkflowRuns();
}

export function startScheduler(): void {
  scheduleTimer ??= setInterval(() => {
    try {
      tickSchedule();
    } catch (err) {
      console.warn('[PC-Workflow] Loi bo lap lich:', (err as Error).message);
    }
  }, 20_000);
}

function stopScheduler(): void {
  if (scheduleTimer) clearInterval(scheduleTimer);
  scheduleTimer = null;
}

const RESULT_BY_STATUS: Partial<Record<ProfileStatus, RunResult>> = {
  login_required: 'login',
  checkpoint: 'checkpoint',
  error: 'error',
};

function saveRunRecord(run: ActiveWorkflowRun, status: ProfileStatus, error: string): void {
  addRunRecord({
    runId: run.runId,
    workflowId: run.workflowId,
    workflowName: run.workflowName,
    profileId: run.targetId,
    profileName: run.targetName,
    startedAt: run.startedAt,
    endedAt: Date.now(),
    result: run.stopRequested ? 'stopped' : RESULT_BY_STATUS[status] || 'ok',
    error,
    stepsDone: run.stepsDone,
    hitsFound: run.hitsFound,
    counts: run.counts,
  });
}

async function runOnBrowserProfile(run: ActiveWorkflowRun): Promise<void> {
  const { wf } = run;
  const profile = getProfile(run.targetId);
  if (!profile) return;
  run.currentStep = 'Đang mở trình duyệt';
  patchProfile(profile.id, { status: 'surfing', lastError: '' });
  const statusIfStopped = run.statusBefore || 'ready';

  let windowClosed = false;
  try {
    const settings = getSettings();
    const context = await launchProfileBrowser(profile, { headless: settings.headless });
    run.context = context;
    context.on('close', () => {
      run.stopRequested = true;
      windowClosed = true;
    });
    if (run.stopRequested) {
      patchProfile(profile.id, { status: statusIfStopped });
      return;
    }

    const page = context.pages()[0] || (await context.newPage());
    const vars: Record<string, string> = {
      ...wf.variables,
      profile: profile.name,
      hits: '0',
      url: '',
    };
    const sessionSeen = new Set<string>();
    const readPosts = new Set<string>();
    const urlCursor = { idx: 0 };

    pushLog('info', `Bắt đầu “${wf.name}”`, { id: profile.id, name: profile.name });
    await executeBrowserSteps(wf.steps, page, wf, vars, run, sessionSeen, readPosts, urlCursor);

    // Trang ngoài Facebook không cho biết gì về nick, nên nick đang cần xử lý thì vẫn giữ nguyên
    const stillBlocked = statusIfStopped === 'login_required' || statusIfStopped === 'checkpoint';
    let finalStatus: ProfileStatus =
      run.blocked?.status || (run.stopRequested || stillBlocked ? statusIfStopped : 'ready');
    let finalErr = run.blocked?.reason || '';
    // Cửa sổ đã bị đóng tay thì không còn gì để kiểm tra, giữ nguyên trạng thái cũ
    if (!run.blocked && !windowClosed && page.url().includes('facebook.com')) {
      const check = await inspectFacebookSession(context, page);
      finalStatus = check.state;
      finalErr = check.reason;
      if (check.uid || check.fbName) {
        patchProfile(profile.id, {
          ...(check.uid ? { fbUid: check.uid } : {}),
          ...(check.fbName ? { fbName: check.fbName } : {}),
        });
      }
    }

    patchProfile(profile.id, {
      status: finalStatus,
      lastError: finalErr || (stillBlocked && finalStatus !== 'ready' ? run.errorBefore || '' : ''),
      ...(finalStatus === 'ready' ? { lastSurfedAt: Date.now(), incrementSession: true } : {}),
    });

    saveRunRecord(run, finalErr ? finalStatus : 'ready', finalErr);
    const mins = Math.max(1, Math.round((Date.now() - run.startedAt) / 60_000));
    const found = run.hitsFound ? `, bắt được ${run.hitsFound} bài` : '';
    // Bước lướt bảng tin đã tự ghi lý do ngưng rồi, không ghi lần nữa
    if (!run.blocked) {
      pushLog(
        run.stopRequested ? 'info' : finalErr ? 'warn' : 'ok',
        run.stopRequested
          ? `Đã dừng “${wf.name}” sau ${mins} phút${found}`
          : finalErr
            ? `“${wf.name}” ngưng giữa chừng: ${finalErr}`
            : `Chạy xong “${wf.name}”, ${mins} phút${found}`,
        { id: profile.id, name: profile.name }
      );
    }
  } catch (err) {
    const msg = (err as Error)?.message || String(err);
    // Chờ một nhịp để biết lỗi này có phải do người dùng vừa đóng cửa sổ hay không
    await new Promise((r) => setTimeout(r, 400));
    saveRunRecord(run, 'error', run.stopRequested ? '' : msg);
    if (run.stopRequested) {
      patchProfile(profile.id, { status: statusIfStopped });
      pushLog('info', `Đã dừng “${wf.name}”`, { id: profile.id, name: profile.name });
    } else {
      patchProfile(profile.id, { status: 'error', lastError: msg });
      pushLog('error', `“${wf.name}” bị lỗi: ${msg}`, { id: profile.id, name: profile.name });
    }
  } finally {
    if (run.context) {
      await run.context.close().catch(() => undefined);
    }
  }
}

export async function startWorkflowOnTargets(
  workflowId: string,
  targetIds: Array<string | number>
): Promise<{ started: number; skipped: string[] }> {
  const wf = getWorkflow(workflowId);
  if (!wf) throw new Error('Không tìm thấy kịch bản');
  if (!wf.steps.some((s) => s.enabled)) {
    throw new Error('Kịch bản chưa có bước nào đang bật');
  }
  if (!targetIds.length) {
    throw new Error('Hãy chọn ít nhất 1 hồ sơ để chạy kịch bản');
  }

  let started = 0;
  const skipped: string[] = [];

  for (const rawId of targetIds) {
    const id = String(rawId);
    const prof = getProfile(id);
    if (!prof) continue;
    if (isHandBusy(id)) {
      skipped.push(`${prof.name} (đang mở, đóng lại rồi chạy)`);
      continue;
    }
    if ([...activeRuns.values()].some((r) => r.targetId === id && r.workflowId === wf.id)) {
      skipped.push(`${prof.name} (kịch bản này đang chạy rồi)`);
      continue;
    }
    if (isHeld(id, wf)) {
      skipped.push(
        `${prof.name} (${realStatus(id) === 'checkpoint' ? 'Facebook đang bắt xác minh' : 'cần đăng nhập lại'})`
      );
      continue;
    }
    started += 1;
    queueRun(wf, id, prof.name);
  }
  pumpWorkflowRuns();

  return { started, skipped };
}

export function stopWorkflowRuns(runId?: string): number {
  let count = 0;
  for (const r of [...activeRuns.values()]) {
    if (!runId || r.runId === runId) {
      requestStop(r);
      count += 1;
    }
  }
  return count;
}

export async function shutdownAllWorkflowRuns(): Promise<void> {
  stopScheduler();
  const closes: Promise<void>[] = [];
  for (const r of [...activeRuns.values()]) {
    requestStop(r);
    if (r.context) closes.push(r.context.close().catch(() => undefined));
  }
  await Promise.allSettled(closes);
}

export function getWorkflowFullState(): WorkflowStateResponse {
  const now = Date.now();
  const runs: WorkflowRunView[] = [...activeRuns.values()].map((r) => ({
    runId: r.runId,
    workflowId: r.workflowId,
    workflowName: r.workflowName,
    targetId: r.targetId,
    targetName: r.targetName,
    startedAt: r.startedAt,
    elapsedSec: Math.max(0, Math.round((now - r.startedAt) / 1000)),
    stepsDone: r.stepsDone,
    hitsFound: r.hitsFound,
    currentStep: r.currentStep,
    currentStepId: r.currentStepId,
    status: r.stopRequested ? 'stopping' : r.waiting ? 'waiting' : 'running',
  }));

  return {
    workflows: listWorkflows(),
    alertConfig: getTelegramAlertConfigView(),
    hits: listKeywordHits(),
    activeRuns: runs,
    history: listRunRecords().slice(0, 150),
  };
}
