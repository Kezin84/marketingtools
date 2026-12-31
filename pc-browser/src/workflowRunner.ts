import crypto from 'node:crypto';
import type { BrowserContext, Page } from 'playwright-core';
import {
  markWorkflowTargetStarted,
  notifySlotFreed,
  onSlotFreed,
  registerWorkflowTarget,
  releaseWorkflowTarget,
  startedWorkflowCount,
  type AutomationKind,
} from './automationRegistry.js';
import { launchProfileBrowser } from './browserLauncher.js';
import {
  applyProxyToInstance,
  getEmulatorScreenSize,
  launchAppOnInstance,
  launchEmulatorInstance,
  listRawLdInstances,
  quitEmulatorInstance,
  sendEmulatorInput,
  waitUntilAndroidBooted,
} from './emulatorController.js';
import { activeEmulatorRunCount, isEmulatorBusy } from './emulatorRunner.js';
import { getEmulatorSettings } from './emulatorStore.js';
import { scanFacebookVisiblePosts, splitKeywordList } from './fbKeywordScanner.js';
import { activeSurfCount, isProfileBusy } from './runner.js';
import { getProfile, getSettings, pushLog, updateProfile } from './store.js';
import { inspectFacebookSession } from './surfEngine.js';
import {
  getWorkflow,
  listKeywordHits,
  listWorkflows,
  getTelegramAlertConfigView,
  recordKeywordHit,
  sendTelegramHtmlMessage,
} from './workflowStore.js';
import type {
  WorkflowDefinition,
  WorkflowRunView,
  WorkflowStateResponse,
  WorkflowStep,
} from './workflowTypes.js';

interface ActiveWorkflowRun {
  runId: string;
  workflowId: string;
  workflowName: string;
  target: 'browser' | 'android';
  targetId: string;
  targetName: string;
  startedAt: number;
  stepsDone: number;
  hitsFound: number;
  currentStep: string;
  stopRequested: boolean;
  /** Còn đang chờ tới lượt, chưa mở cửa sổ / máy ảo */
  waiting: boolean;
  wf: WorkflowDefinition;
  /** Trạng thái nick trước khi chạy, để trả lại nếu bị dừng giữa chừng */
  statusBefore?: ProfileStatus;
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
  return !run.stopRequested;
}

function defaultStepLabel(step: WorkflowStep): string {
  const names: Record<WorkflowStep['type'], string> = {
    open_url: 'Mở đường dẫn URL',
    wait: 'Chờ ngẫu nhiên',
    scroll: 'Cuộn trang tự nhiên',
    click_text: 'Bấm nút theo chữ',
    click_selector: 'Bấm phần tử CSS',
    type_text: 'Gõ chữ vào ô nhập',
    view_photo: 'Xem ảnh trên bảng tin',
    scan_keywords: 'Quét bài khớp từ khóa',
    loop: 'Vòng lặp',
    notify: 'Gửi thông báo Telegram',
    android_launch_app: 'Mở ứng dụng Android',
    android_swipe: 'Vuốt màn hình Android',
    android_tap: 'Chạm màn hình Android',
    android_key: 'Bấm phím Android',
    android_text: 'Gõ chữ trên Android',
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
  urlCursor: { idx: number }
): Promise<boolean> {
  for (const step of steps) {
    if (run.stopRequested) return false;
    if (!step.enabled) continue;
    const chance = step.chance ?? 100;
    if (chance < 100 && Math.random() * 100 > chance) continue;

    run.currentStep = defaultStepLabel(step);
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
        run.currentStep = `${defaultStepLabel(step)} (${Math.round(ms / 1000)}s)...`;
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

        const scanned = await scanFacebookVisiblePosts(
          page,
          {
            includeKeywords,
            excludeKeywords,
            ignoreSponsored: p.ignoreSponsored !== false,
            autoExpandSeeMore: p.autoExpandSeeMore !== false,
            minTextLength: Math.max(5, Number(p.minTextLength ?? 12)),
          },
          sessionSeen
        );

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
            vars.hits = String(run.hitsFound);
            pushLog(
              'ok',
              `🎯 Bắt được bài khớp [${post.matchedKeywords.join(', ')}] của ${post.author}${saved.telegramSent ? ' (đã báo Telegram)' : ''}`,
              { id: run.targetId, name: run.targetName }
            );
          }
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
            const ok = await executeBrowserSteps(inner, page, wf, vars, run, sessionSeen, urlCursor);
            if (!ok) return false;
          }
        } else {
          const minsMin = Math.max(1, Number(p.minMinutes ?? 3));
          const minsMax = Math.max(minsMin, Number(p.maxMinutes ?? minsMin));
          const deadline = Date.now() + randInt(minsMin * 60, minsMax * 60) * 1000;
          while (Date.now() < deadline && !run.stopRequested) {
            const ok = await executeBrowserSteps(inner, page, wf, vars, run, sessionSeen, urlCursor);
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

async function executeAndroidSteps(
  steps: WorkflowStep[],
  index: number,
  size: { width: number; height: number },
  vars: Record<string, string>,
  run: ActiveWorkflowRun
): Promise<boolean> {
  for (const step of steps) {
    if (run.stopRequested) return false;
    if (!step.enabled) continue;
    const chance = step.chance ?? 100;
    if (chance < 100 && Math.random() * 100 > chance) continue;

    run.currentStep = defaultStepLabel(step);
    const p = step.params || {};

    switch (step.type) {
      case 'android_launch_app': {
        const app = resolveVars(p.app, vars).trim();
        if (app && app !== 'current') {
          await launchAppOnInstance(index, app);
        }
        run.stepsDone += 1;
        break;
      }

      case 'android_swipe': {
        const dir = String(p.direction || 'up');
        const cx = Math.round(size.width * (0.38 + Math.random() * 0.24));
        const cx2 = Math.round(Math.max(size.width * 0.2, Math.min(size.width * 0.8, cx + randInt(-40, 40))));
        const cy = Math.round(size.height * (0.4 + Math.random() * 0.2));
        if (dir === 'down') {
          await sendEmulatorInput(index, {
            kind: 'swipe',
            x1: cx,
            y1: Math.round(size.height * 0.28),
            x2: cx2,
            y2: Math.round(size.height * 0.72),
            durationMs: randInt(260, 480),
          });
        } else if (dir === 'left') {
          await sendEmulatorInput(index, {
            kind: 'swipe',
            x1: Math.round(size.width * 0.82),
            y1: cy,
            x2: Math.round(size.width * 0.18),
            y2: cy,
            durationMs: randInt(240, 420),
          });
        } else if (dir === 'right') {
          await sendEmulatorInput(index, {
            kind: 'swipe',
            x1: Math.round(size.width * 0.18),
            y1: cy,
            x2: Math.round(size.width * 0.82),
            y2: cy,
            durationMs: randInt(240, 420),
          });
        } else {
          await sendEmulatorInput(index, {
            kind: 'swipe',
            x1: cx,
            y1: Math.round(size.height * (0.72 + Math.random() * 0.08)),
            x2: cx2,
            y2: Math.round(size.height * (0.2 + Math.random() * 0.12)),
            durationMs: randInt(220, 460),
          });
        }
        run.stepsDone += 1;
        break;
      }

      case 'android_tap': {
        const xp = Math.max(0, Math.min(100, Number(p.xPercent ?? 50)));
        const yp = Math.max(0, Math.min(100, Number(p.yPercent ?? 50)));
        const x = Math.round((xp / 100) * size.width) + randInt(-6, 6);
        const y = Math.round((yp / 100) * size.height) + randInt(-6, 6);
        await sendEmulatorInput(index, { kind: 'tap', x, y });
        run.stepsDone += 1;
        break;
      }

      case 'android_key': {
        const key = resolveVars(p.key, vars).trim() || 'back';
        await sendEmulatorInput(index, { kind: 'key', key });
        run.stepsDone += 1;
        break;
      }

      case 'android_text': {
        const txt = resolveVars(p.text, vars);
        if (txt) await sendEmulatorInput(index, { kind: 'text', text: txt });
        run.stepsDone += 1;
        break;
      }

      case 'wait': {
        const minSec = Math.max(1, Number(p.minSec ?? 4));
        const maxSec = Math.max(minSec, Number(p.maxSec ?? minSec + 4));
        const ms = randInt(minSec * 1000, maxSec * 1000);
        run.currentStep = `${defaultStepLabel(step)} (${Math.round(ms / 1000)}s)...`;
        if (!(await sleepStoppable(ms, run))) return false;
        run.stepsDone += 1;
        break;
      }

      case 'notify': {
        const msg = resolveVars(p.message, vars).trim();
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
            const ok = await executeAndroidSteps(inner, index, size, vars, run);
            if (!ok) return false;
          }
        } else {
          const minsMin = Math.max(1, Number(p.minMinutes ?? 3));
          const minsMax = Math.max(minsMin, Number(p.maxMinutes ?? minsMin));
          const deadline = Date.now() + randInt(minsMin * 60, minsMax * 60) * 1000;
          while (Date.now() < deadline && !run.stopRequested) {
            const ok = await executeAndroidSteps(inner, index, size, vars, run);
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
    target: wf.target,
    targetId,
    targetName,
    startedAt: Date.now(),
    stepsDone: 0,
    hitsFound: 0,
    currentStep: 'Đang chờ tới lượt',
    stopRequested: false,
    waiting: true,
    wf,
    context: null,
  };
  if (wf.target === 'browser') {
    run.statusBefore = getProfile(targetId)?.status;
    patchProfile(targetId, { status: 'queued', lastError: '' });
  }
  activeRuns.set(run.runId, run);
  registerWorkflowTarget(wf.target, targetId, () => requestStop(run));
}

/** Dừng một lượt: đang chờ thì gỡ luôn, đang chạy thì ra hiệu để nó tự đóng gọn */
function requestStop(run: ActiveWorkflowRun): void {
  run.stopRequested = true;
  run.currentStep = 'Đang dừng...';
  if (!run.waiting) return;
  activeRuns.delete(run.runId);
  releaseWorkflowTarget(run.target, run.targetId);
  if (run.target === 'browser' && run.statusBefore) {
    patchProfile(run.targetId, { status: run.statusBefore });
  }
}

/** Mở tiếp các lượt đang chờ, không vượt quá số chạy cùng lúc đã đặt trong cài đặt */
function pumpWorkflowRuns(kind: AutomationKind): void {
  const limit = Math.max(
    1,
    kind === 'browser' ? getSettings().concurrency : getEmulatorSettings().concurrency
  );
  for (const run of [...activeRuns.values()]) {
    if (!run.waiting || run.target !== kind) continue;
    const others = kind === 'browser' ? activeSurfCount() : activeEmulatorRunCount();
    if (others + startedWorkflowCount(kind) >= limit) return;
    run.waiting = false;
    run.startedAt = Date.now();
    markWorkflowTargetStarted(kind, run.targetId);
    const job = kind === 'browser' ? runOnBrowserProfile(run) : runOnAndroidVm(run);
    void job
      .catch((err) => {
        console.error('[PC-Workflow] Loi kich ban:', (err as Error)?.message || err);
      })
      .finally(() => {
        activeRuns.delete(run.runId);
        releaseWorkflowTarget(run.target, run.targetId);
        notifySlotFreed(kind);
      });
  }
}

onSlotFreed(pumpWorkflowRuns);

async function runOnBrowserProfile(run: ActiveWorkflowRun): Promise<void> {
  const { wf } = run;
  const profile = getProfile(run.targetId);
  if (!profile) return;
  run.currentStep = 'Đang mở trình duyệt Camoufox...';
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
    const urlCursor = { idx: 0 };

    pushLog('info', `Bắt đầu kịch bản "${wf.name}"`, { id: profile.id, name: profile.name });
    await executeBrowserSteps(wf.steps, page, wf, vars, run, sessionSeen, urlCursor);

    // Kiểm tra lại tình trạng phiên Facebook nếu đang ở facebook.com
    let finalStatus: ProfileStatus = run.stopRequested ? statusIfStopped : 'ready';
    let finalErr = '';
    // Cửa sổ đã bị đóng tay thì không còn gì để kiểm tra, giữ nguyên trạng thái cũ
    if (!windowClosed && page.url().includes('facebook.com')) {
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
      lastError: finalErr,
      ...(finalStatus === 'ready' ? { lastSurfedAt: Date.now(), incrementSession: true } : {}),
    });

    const mins = Math.max(1, Math.round((Date.now() - run.startedAt) / 60_000));
    pushLog(
      finalStatus === 'ready' ? 'ok' : 'warn',
      run.stopRequested
        ? `Đã dừng kịch bản "${wf.name}" (${mins}p, bắt ${run.hitsFound} bài)`
        : `Hoàn tất kịch bản "${wf.name}" (${mins}p, ${run.stepsDone} bước, bắt ${run.hitsFound} bài)`,
      { id: profile.id, name: profile.name }
    );
  } catch (err) {
    const msg = (err as Error)?.message || String(err);
    // Chờ một nhịp để biết lỗi này có phải do người dùng vừa đóng cửa sổ hay không
    await new Promise((r) => setTimeout(r, 400));
    if (run.stopRequested) {
      patchProfile(profile.id, { status: statusIfStopped });
      pushLog('info', `Đã dừng kịch bản "${wf.name}"`, { id: profile.id, name: profile.name });
    } else {
      patchProfile(profile.id, { status: 'error', lastError: msg });
      pushLog('error', `Lỗi kịch bản "${wf.name}": ${msg}`, { id: profile.id, name: profile.name });
    }
  } finally {
    if (run.context) {
      await run.context.close().catch(() => undefined);
    }
  }
}

async function runOnAndroidVm(run: ActiveWorkflowRun): Promise<void> {
  const { wf, targetName: name } = run;
  const index = Number(run.targetId);
  run.currentStep = 'Đang kiểm tra máy ảo Android...';

  try {
    const emuSettings = getEmulatorSettings();
    const list = await listRawLdInstances();
    const inst = list.find((i) => i.index === index);
    if (!inst) throw new Error(`Không tìm thấy máy ảo #${index}`);

    if (!inst.inAndroid) {
      if (!emuSettings.autoBootOnRun && !inst.running) {
        throw new Error('Máy ảo đang tắt. Hãy bật máy trước hoặc bật Tự mở máy trong cài đặt Giả lập.');
      }
      run.currentStep = 'Đang bật máy ảo Android...';
      await launchEmulatorInstance(index);
      const booted = await waitUntilAndroidBooted(index, 120_000, () => run.stopRequested);
      if (!booted) throw new Error('Máy ảo khởi động quá lâu hoặc đã bị dừng.');
      await sleepStoppable(2_500, run);
    }

    await applyProxyToInstance(index).catch((err) => {
      throw new Error(
        `Chưa gắn được proxy nên không chạy, tránh lộ mạng nhà: ${(err as Error).message}`
      );
    });
    const size = await getEmulatorScreenSize(index);
    const vars: Record<string, string> = { ...wf.variables, profile: name };

    pushLog('info', `Bắt đầu kịch bản Android "${wf.name}" trên ${name} (#${index})`);
    await executeAndroidSteps(wf.steps, index, size, vars, run);

    const mins = Math.max(1, Math.round((Date.now() - run.startedAt) / 60_000));
    pushLog(
      'ok',
      `${run.stopRequested ? 'Đã dừng' : 'Hoàn tất'} kịch bản "${wf.name}" trên ${name} (#${index}, ${mins}p, ${run.stepsDone} bước)`
    );

    if (emuSettings.autoQuitAfterRun && !run.stopRequested) {
      await quitEmulatorInstance(index).catch(() => undefined);
    }
  } catch (err) {
    const msg = (err as Error)?.message || String(err);
    if (run.stopRequested) pushLog('info', `Đã dừng kịch bản "${wf.name}" trên ${name}`);
    else pushLog('error', `Lỗi kịch bản Android "${wf.name}" trên ${name}: ${msg}`);
  }
}

export function isTargetRunningWorkflow(target: 'browser' | 'android', targetId: string): boolean {
  for (const r of activeRuns.values()) {
    if (r.target === target && r.targetId === targetId) return true;
  }
  return false;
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
    throw new Error('Hãy chọn ít nhất 1 hồ sơ / máy ảo để chạy kịch bản');
  }

  let started = 0;
  const skipped: string[] = [];

  if (wf.target === 'browser') {
    for (const rawId of targetIds) {
      const id = String(rawId);
      const prof = getProfile(id);
      if (!prof) continue;
      if (isProfileBusy(id) || isTargetRunningWorkflow('browser', id)) {
        skipped.push(`${prof.name} (đang bận)`);
        continue;
      }
      if (prof.status === 'checkpoint') {
        skipped.push(`${prof.name} (đang bị checkpoint)`);
        continue;
      }
      started += 1;
      queueRun(wf, id, prof.name);
    }
  } else {
    const list = await listRawLdInstances();
    for (const rawId of targetIds) {
      const idx = Number(rawId);
      const inst = list.find((i) => i.index === idx);
      if (!inst) continue;
      if (isEmulatorBusy(idx) || isTargetRunningWorkflow('android', String(idx))) {
        skipped.push(`${inst.name} (đang bận)`);
        continue;
      }
      started += 1;
      queueRun(wf, String(idx), inst.name);
    }
  }
  pumpWorkflowRuns(wf.target);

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
    target: r.target,
    targetId: r.targetId,
    targetName: r.targetName,
    startedAt: r.startedAt,
    elapsedSec: Math.max(0, Math.round((now - r.startedAt) / 1000)),
    stepsDone: r.stepsDone,
    hitsFound: r.hitsFound,
    currentStep: r.currentStep,
    status: r.stopRequested ? 'stopping' : 'running',
  }));

  return {
    workflows: listWorkflows(),
    alertConfig: getTelegramAlertConfigView(),
    hits: listKeywordHits(),
    activeRuns: runs,
  };
}
