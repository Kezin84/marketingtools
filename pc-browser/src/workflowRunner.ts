import crypto from 'node:crypto';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import {
  isPaused,
  isWatched,
  isWorkflowTargetBusy,
  markScriptStarted,
  notifySlotFreed,
  onSlotFreed,
  registerScript,
  releaseScript,
  startedScriptOf,
  startedWorkflowCount,
  watchedAt,
  type HoldState,
} from './automationRegistry.js';
import { getCamoufoxStatus, launchProfileBrowser } from './browserLauncher.js';
import { scanFacebookVisiblePosts, splitKeywordList } from './fbKeywordScanner.js';
import { fill, runFlowStep, VerifyError, type FlowEnv, type FlowHost } from './flowSteps.js';
import { addTrace, pruneRuns, runDirOf, saveTrace } from './flowTrace.js';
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
import { BOX_TYPES } from './workflowTypes.js';
import type {
  RunDebugView,
  RunResult,
  StepCount,
  TraceEntry,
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
  trace: TraceEntry[];
  env?: FlowEnv;
  /** Chạy tiếp từ dòng này của bảng */
  startRow: number;
  debug?: RunDebug;
  /** Người dùng xin tự làm, hoặc trang đòi mã nên máy chờ người dùng nhập */
  hold: '' | 'hand' | 'code';
  holdAt: number;
  /** Máy đã thật sự đứng yên, người dùng bấm vào trang được */
  holding: boolean;
}
/** Nhường tay mà không ai đụng tới nữa thì thôi chờ */
const HAND_IDLE_MS = 30 * 60_000;
const CODE_WAIT_MIN = 15;

type DebugMove = 'next' | 'redo' | 'skip';
/** Chạy từng bước: dừng trước mỗi bước, chờ người dùng bấm */
interface RunDebug {
  on: boolean;
  nextId: string;
  error: string;
  notes: RunDebugView['notes'];
  go: ((move: DebugMove) => void) | null;
}
const DEBUG_IDLE_MS = 30 * 60_000;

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
  return fill(text, vars);
}

async function sleepStoppable(ms: number, run: ActiveWorkflowRun): Promise<boolean> {
  let end = Date.now() + Math.max(0, ms);
  while (Date.now() < end) {
    if (run.stopRequested) return false;
    // Đang nghỉ lâu thì nhường ngay, nghỉ ngắn giữa các cú bấm thì làm xong đã
    if (ms > 3000 && run.hold) {
      const from = Date.now();
      if (!(await standBy(run))) return false;
      end += Date.now() - from;
    }
    await new Promise((r) => setTimeout(r, Math.min(250, Math.max(20, end - Date.now()))));
  }
  return waitWhilePaused(run);
}

/** Bấm Tạm dừng thì đứng yên tại chỗ tới khi bấm chạy tiếp hoặc dừng hẳn */
async function waitWhilePaused(run: ActiveWorkflowRun): Promise<boolean> {
  while (isPaused() && !run.stopRequested) await new Promise((r) => setTimeout(r, 300));
  return !run.stopRequested;
}

/** Đứng yên cho người dùng tự làm, tới khi họ bấm chạy tiếp. Trả về false là dừng hẳn. */
async function standBy(run: ActiveWorkflowRun): Promise<boolean> {
  while (run.hold && !run.stopRequested) {
    run.holding = true;
    if (run.hold === 'hand' && idleOf(run) > HAND_IDLE_MS) {
      pushLog('warn', `“${run.workflowName}” tạm dừng đã lâu không ai bấm tiếp nên dừng hẳn`, {
        id: run.targetId,
        name: run.targetName,
      });
      requestStop(run);
    } else await new Promise((r) => setTimeout(r, 150));
  }
  run.holding = false;
  return !run.stopRequested;
}
const idleOf = (run: ActiveWorkflowRun): number =>
  Date.now() - Math.max(run.holdAt, watchedAt(run.targetId));

/** Trang đòi mã: báo Telegram rồi chờ người dùng vào nhập. Trả về true là làm tiếp được. */
async function waitForCode(run: ActiveWorkflowRun, reason: string): Promise<boolean> {
  run.hold = 'code';
  run.holdAt = Date.now();
  const doing = run.currentStep;
  run.currentStep = reason;
  pushLog('warn', `“${run.workflowName}” đang chờ bạn: ${reason}`, {
    id: run.targetId,
    name: run.targetName,
  });
  if (getTelegramAlertConfigView().enabled) {
    void sendTelegramHtmlMessage(
      escapeHtml(
        `Kịch bản “${run.workflowName}” trên hồ sơ ${run.targetName} đang chờ bạn. ${reason}. ` +
          `Mở SUPER SONAI, vào Trình duyệt ảo, chọn hồ sơ này rồi bấm Điều khiển. Máy chờ ${CODE_WAIT_MIN} phút.`
      )
    ).catch(() => undefined);
  }
  let waiting = true;
  const timer = setInterval(() => {
    if (idleOf(run) < CODE_WAIT_MIN * 60_000) return;
    waiting = false;
    run.hold = '';
  }, 1000);
  const ok = await standBy(run);
  clearInterval(timer);
  run.currentStep = doing;
  return ok && waiting;
}
const holdStateOf = (run: ActiveWorkflowRun): HoldState =>
  run.waiting
    ? ''
    : run.debug?.nextId
      ? 'held'
      : !run.hold
        ? ''
        : !run.holding
          ? 'wait'
          : run.hold === 'code'
            ? 'code'
            : 'held';
function setHold(run: ActiveWorkflowRun, on: boolean): void {
  if (!on) {
    run.hold = '';
    // Đang chạy từng bước thì Chạy tiếp là làm bước kế
    run.debug?.go?.('next');
  } else if (!run.hold) {
    run.hold = 'hand';
    run.holdAt = Date.now();
  }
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
    click: 'Bấm',
    wait_for: 'Chờ tới khi hiện ra',
    select_option: 'Chọn trong danh sách',
    check_box: 'Tích ô',
    tab: 'Thẻ trang',
    go_back: 'Quay lại',
    close_overlay: 'Đóng bảng che',
    press_key: 'Nhấn phím',
    hotkey: 'Tổ hợp phím',
    hold_click: 'Giữ phím rồi bấm',
    copy: 'Sao chép',
    paste: 'Dán',
    screenshot: 'Chụp màn hình',
    read_value: 'Đọc chữ hoặc số',
    read_list: 'Đọc cả danh sách',
    each_row: 'Lấy từng dòng',
    write_row: 'Ghi vào bảng',
    calc: 'Tính và tách chữ',
    random_pick: 'Chọn ngẫu nhiên',
    export_table: 'Xuất Excel',
    if: 'Nếu, thì',
    changed: 'So với lần trước',
    stop: 'Dừng kịch bản',
    upload_file: 'Tải tệp lên',
    download_file: 'Tải tệp về',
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

interface RunContext {
  env: FlowEnv;
  wf: WorkflowDefinition;
  sessionSeen: Set<string>;
  readPosts: Set<string>;
  urlCursor: { idx: number };
}
/** Lỗi đã ghi vào nhật ký ở bước con thì bước chứa nó không ghi ảnh lần nữa */
const notedErrors = new WeakSet<object>();
/** Lỗi do một bước không làm được, khác với lỗi không mở được trình duyệt */
const stepErrors = new WeakSet<object>();
const errorText = (err: unknown): string => {
  const raw = (err as Error)?.message || String(err);
  if (/NS_ERROR_|net::ERR|Navigation timeout|page\.goto: Timeout/i.test(raw)) {
    return 'Không mở được trang, kiểm tra lại địa chỉ hoặc mạng, proxy';
  }
  if (/intercepts pointer events/.test(raw)) {
    return 'Chỗ này đang bị thứ khác che, thêm bước Đóng bảng che ở phía trước';
  }
  if (/Timeout \d+ms exceeded/.test(raw)) return 'Chờ quá lâu, chỗ này có thể đang bị che hoặc chưa bấm được';
  return raw.split('\n')[0]!.slice(0, 300);
};
const hostName = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** Đứng chờ người dùng bấm chạy tiếp. Trả về null là dừng hẳn. */
async function waitForHand(run: ActiveWorkflowRun, stepId: string): Promise<DebugMove | null> {
  const d = run.debug!;
  d.nextId = stepId;
  const from = Date.now();
  let move: DebugMove | null = null;
  d.go = (m) => (move = m);
  while (!move && !run.stopRequested) {
    if (!d.on) move = d.error ? 'skip' : 'next';
    else if (Date.now() - from > DEBUG_IDLE_MS) requestStop(run);
    else await new Promise((r) => setTimeout(r, 120));
  }
  d.go = null;
  d.nextId = '';
  d.error = '';
  return run.stopRequested ? null : move;
}

async function scrollToEnd(page: Page, run: ActiveWorkflowRun, maxSec: number): Promise<string | false> {
  const end = Date.now() + Math.min(600, maxSec) * 1000;
  let still = 0;
  let last = -1;
  while (Date.now() < end && still < 3) {
    await page.mouse.wheel(0, randInt(600, 1000)).catch(() => undefined);
    if (!(await sleepStoppable(randInt(500, 1000), run))) return false;
    const at = await page
      .evaluate(() => Math.round(window.scrollY) + document.documentElement.scrollHeight)
      .catch(() => last);
    still = at === last ? still + 1 : 0;
    last = at;
  }
  return still >= 3 ? 'Đã tới cuối trang' : `Cuộn hết ${maxSec} giây`;
}

async function failShot(run: ActiveWorkflowRun, env: FlowEnv): Promise<string> {
  const name = `hong-${run.trace.length + 1}.jpg`;
  const ok = await env.page
    .screenshot({ path: path.join(runDirOf(run.runId), name), type: 'jpeg', quality: 60, scale: 'css', timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  return ok ? name : '';
}

async function executeBrowserSteps(
  steps: WorkflowStep[],
  ctx: RunContext,
  run: ActiveWorkflowRun
): Promise<boolean> {
  const { env } = ctx;
  let last = -1;
  /** Vừa bấm làm lại thì làm luôn, không dừng chờ lần nữa */
  let straight = false;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if (!(await waitWhilePaused(run)) || !(await standBy(run))) return false;
    if (!step.enabled) continue;
    const chance = step.chance ?? 100;
    if (!straight && chance < 100 && Math.random() * 100 > chance) continue;
    run.currentStep = defaultStepLabel(step);
    run.currentStepId = step.id;
    if (run.debug?.on && !straight) {
      const move = await waitForHand(run, step.id);
      if (!move) return false;
      if (move === 'skip') continue;
      if (move === 'redo') {
        // Bước đầu của nhóm thì chưa có gì để làm lại, đứng chờ tiếp
        if (last < 0) {
          i -= 1;
          continue;
        }
        i = last - 1;
        straight = true;
        continue;
      }
    }
    straight = false;
    if (run.debug && last < 0) forgetNotes(run.debug.notes, steps);
    last = i;
    (run.counts[step.id] ||= { n: 0 }).n += 1;
    // Thẻ đang dùng bị đóng thì chuyển sang thẻ còn lại
    if (env.page.isClosed()) {
      const open = env.page.context().pages().filter((x) => !x.isClosed());
      if (open.length) env.page = open[open.length - 1]!;
    }

    const entry: TraceEntry = {
      stepId: step.id,
      title: step.label || defaultStepLabel(step),
      row: env.rowText,
      at: Date.now(),
      ms: 0,
      ok: true,
      note: '',
    };
    const note = (ok: boolean, text: string): void => {
      entry.ok = ok;
      entry.note = text;
      entry.ms = Date.now() - entry.at;
      if (run.debug) run.debug.notes[step.id] = { ok, note: text };
    };
    const box = BOX_TYPES.has(step.type);
    if (box) addTrace(run.trace, entry);
    const host: FlowHost = {
      stopped: () => run.stopRequested,
      sleep: (ms) => sleepStoppable(ms, run),
      rest: () => standBy(run),
      runSteps: (list) => executeBrowserSteps(list, ctx, run),
      tell: (text) => note(true, text),
      rowFailed: async (err) => {
        pushLog('warn', `${env.rowText} bị hỏng, làm dòng sau: ${errorText(err)}`, {
          id: run.targetId,
          name: run.targetName,
        });
      },
    };
    try {
      const res = await runOneStep(step, ctx, run, host);
      if (typeof res === 'string') note(true, res);
      else if (!box) note(true, run.blocked?.reason || (run.stopRequested ? 'Bị dừng' : ''));
      if (!box) addTrace(run.trace, entry);
      if (res === false) return false;
      run.stepsDone += 1;
    } catch (err) {
      if (run.stopRequested) throw err;
      const text = errorText(err);
      note(false, text);
      const deep = typeof err === 'object' && err !== null && notedErrors.has(err);
      if (!deep) entry.img = await failShot(run, env);
      if (!box) addTrace(run.trace, entry);
      const clean = err instanceof VerifyError ? err : new Error(text);
      notedErrors.add(clean);
      if (step.type !== 'open_url' && step.type !== 'surf_feed') stepErrors.add(clean);
      if (err instanceof VerifyError && !deep && !run.debug && (await waitForCode(run, text))) {
        i -= 1;
        straight = true;
        continue;
      }
      if (run.stopRequested) throw clean;
      if (run.debug?.on && !deep && !(err instanceof VerifyError)) {
        run.debug.error = text;
        const move = await waitForHand(run, step.id);
        if (!move) return false;
        if (move === 'redo') {
          i -= 1;
          straight = true;
        }
        continue;
      }
      if (step.params?.onFail === 'skip' && !(err instanceof VerifyError)) continue;
      throw clean;
    }
  }
  return !run.stopRequested;
}

/** Sang vòng mới, dòng mới thì bỏ kết quả của vòng trước trên các bước bên trong */
function forgetNotes(notes: RunDebugView['notes'], list: WorkflowStep[]): void {
  for (const s of list) {
    delete notes[s.id];
    forgetNotes(notes, [...(s.steps || []), ...(s.other || [])]);
  }
}

/** Làm một bước. Trả về câu kể lại, hoặc false là phải ngưng lại. */
async function runOneStep(
  step: WorkflowStep,
  ctx: RunContext,
  run: ActiveWorkflowRun,
  host: FlowHost
): Promise<string | false> {
  const { env, wf, sessionSeen, readPosts, urlCursor } = ctx;
  const { page, vars } = env;
  const p = step.params || {};
  const count = run.counts[step.id]!;
  const runNew = async (): Promise<string | false> => {
    const res = await runFlowStep(step, env, host);
    vars.url = env.page.isClosed() ? '' : env.page.url();
    if (res.ok) return res.note;
    host.tell(res.note);
    return false;
  };

  switch (step.type) {
    case 'open_url': {
      const rawUrls = resolveVars(p.urls, vars);
      const list = rawUrls
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!list.length) return 'Chưa có địa chỉ nào';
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
      return `Mở xong ${hostName(page.url())}`;
    }

    case 'wait': {
      const minSec = Math.max(1, Number(p.minSec ?? 3));
      const maxSec = Math.max(minSec, Number(p.maxSec ?? minSec + 2));
      const ms = randInt(minSec * 1000, maxSec * 1000);
      run.currentStep = `${defaultStepLabel(step)}, ${Math.round(ms / 1000)} giây`;
      if (!(await sleepStoppable(ms, run))) return false;
      return `Nghỉ ${Math.round(ms / 1000)} giây`;
    }

    case 'scroll': {
      const minFlicks = Number(p.minFlicks ?? 2);
      const maxFlicks = Number(p.maxFlicks ?? 4);
      const allowBack = p.allowScrollBack !== false;
      if (p.until === 'end') return scrollToEnd(page, run, Number(p.maxSec) || 60);
      if (!(await browserScrollNatural(page, minFlicks, maxFlicks, allowBack, run))) return false;
      return '';
    }

    case 'click_text': {
      const labels = splitKeywordList(resolveVars(p.texts, vars));
      const scope = String(p.scope || 'article');
      const clicked = await browserClickByText(page, labels, scope);
      if (clicked) {
        if (!(await sleepStoppable(randInt(800, 1_800), run))) return false;
      }
      return clicked ? 'Đã bấm' : 'Không thấy nút này, bỏ qua';
    }

    case 'click_selector': {
      const sel = resolveVars(p.selector, vars).trim();
      if (sel) {
        await page.locator(sel).first().click({ timeout: 5_000 }).catch(() => undefined);
        if (!(await sleepStoppable(randInt(600, 1_200), run))) return false;
      }
      return '';
    }

    case 'type_text': {
      // Bản cũ ghi thẳng mã của ô, bản mới chỉ tay trên trang
      if (!p.selector) return runNew();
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
      return '';
    }

    case 'view_photo': {
      const minSec = Math.max(2, Number(p.minSec ?? 3));
      const maxSec = Math.max(minSec, Number(p.maxSec ?? 6));
      await browserViewPhoto(page, minSec, maxSec, run);
      return '';
    }

    case 'scan_keywords': {
      const includeKeywords = splitKeywordList(resolveVars(p.includeKeywords, vars));
      const excludeKeywords = splitKeywordList(resolveVars(p.excludeKeywords, vars));
      if (!includeKeywords.length) return 'Chưa ghi từ khóa';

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
      return `Xem ${readPosts.size - seenBefore} bài, khớp ${scanned.length} bài`;
    }

    case 'surf_feed': {
      const outcome = await runNewsFeedSurf(page.context(), surfSettingsOf(p), {
        isStopped: () => run.stopRequested,
        isPaused: () => {
          if (run.hold) run.holding = true;
          return isPaused() || Boolean(run.hold);
        },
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
      return '';
    }

    case 'loop': {
      const inner = step.steps || [];
      if (!inner.length) return 'Chưa có bước nào bên trong';
      const byCount = String(p.mode || 'duration') === 'count';
      const times = randInt(
        Math.max(1, Number(p.minTimes ?? 3)),
        Math.max(1, Number(p.maxTimes ?? p.minTimes ?? 5))
      );
      const minsMin = Math.max(1, Number(p.minMinutes ?? 3));
      const minsMax = Math.max(minsMin, Number(p.maxMinutes ?? minsMin));
      const deadline = Date.now() + randInt(minsMin * 60, minsMax * 60) * 1000;
      let i = 0;
      while ((byCount ? i < times : Date.now() < deadline) && !run.stopRequested) {
        i += 1;
        host.tell(byCount ? `Lần ${i} trên ${times}` : `Lần ${i}`);
        if (await executeBrowserSteps(inner, ctx, run)) continue;
        if (env.signal === 'next') env.signal = '';
        else if (env.signal === 'break') {
          env.signal = '';
          break;
        } else return false;
      }
      return `Đã làm ${i} lần`;
    }

    default:
      return runNew();
  }
}

// ---- Khởi chạy kịch bản trên 1 hoặc nhiều đối tượng ----

interface RunOptions {
  /** Dừng trước mỗi bước để xem */
  debug?: boolean;
  startRow?: number;
}

function queueRun(
  saved: WorkflowDefinition,
  targetId: string,
  targetName: string,
  opts: RunOptions = {}
): string {
  // Chạy theo bản lúc bấm chạy, sửa kịch bản giữa chừng không làm lượt này rối
  const wf = JSON.parse(JSON.stringify(saved)) as WorkflowDefinition;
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
    hold: '',
    holdAt: 0,
    holding: false,
    waiting: true,
    wf,
    context: null,
    trace: [],
    startRow: Math.max(0, Math.round(opts.startRow || 0)),
    ...(opts.debug ? { debug: { on: true, nextId: '', error: '', notes: {}, go: null } } : {}),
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
    page: () => run.env?.page || null,
    statusBefore: () => run.statusBefore,
    hold: (on) => setHold(run, on),
    holdState: () => holdStateOf(run),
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
      ...(holdStateOf(run) ? { hold: holdStateOf(run) as Exclude<HoldState, ''> } : {}),
      ...stepPlace(run),
    }),
  });
  return run.runId;
}

/** Đang ở bước lớn thứ mấy */
function stepPlace(run: ActiveWorkflowRun): { stepNo: number; stepCount: number } | object {
  const list = run.wf.steps.filter((s) => s.enabled);
  const has = (s: WorkflowStep): boolean =>
    s.id === run.currentStepId || [...(s.steps || []), ...(s.other || [])].some(has);
  const at = list.findIndex(has);
  return at < 0 ? {} : { stepNo: at + 1, stepCount: list.length };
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

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function saveRunRecord(
  run: ActiveWorkflowRun,
  status: ProfileStatus,
  error: string,
  verify = false
): void {
  addRunRecord({
    runId: run.runId,
    workflowId: run.workflowId,
    workflowName: run.workflowName,
    profileId: run.targetId,
    profileName: run.targetName,
    startedAt: run.startedAt,
    endedAt: Date.now(),
    result: run.stopRequested
      ? 'stopped'
      : verify
        ? 'verify'
        : RESULT_BY_STATUS[status] || 'ok',
    error,
    stepsDone: run.stepsDone,
    hitsFound: run.hitsFound,
    counts: run.counts,
    traced: true,
    ...(run.env?.row?.no ? { rowNo: run.env.row.no } : {}),
  });
  try {
    saveTrace(run.runId, run.trace);
    pruneRuns(new Set(activeRuns.keys()));
  } catch (err) {
    console.warn('[PC-Workflow] Khong ghi duoc nhat ky:', (err as Error).message);
  }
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
    const env: FlowEnv = {
      page,
      workflowId: wf.id,
      profileId: profile.id,
      vars,
      files: {},
      lists: {},
      clip: null,
      row: null,
      rowText: '',
      rowKey: '',
      startRow: run.startRow,
      signal: '',
      dialog: 'no',
      trial: Boolean(run.debug),
      runDir: runDirOf(run.runId),
      shots: 0,
    };
    run.env = env;
    context.on('dialog', (d) => {
      // Người dùng đang tự làm thì để họ trả lời
      if (run.holding && isWatched(profile.id)) return;
      const yes = env.dialog === 'ok' || d.type() === 'beforeunload';
      void (yes ? d.accept() : d.dismiss()).catch(() => undefined);
    });

    pushLog('info', `Bắt đầu “${wf.name}”`, { id: profile.id, name: profile.name });
    await executeBrowserSteps(
      wf.steps,
      { env, wf, sessionSeen: new Set(), readPosts: new Set(), urlCursor: { idx: 0 } },
      run
    );

    // Trang ngoài Facebook không cho biết gì về nick, nên nick đang cần xử lý thì vẫn giữ nguyên
    const stillBlocked = statusIfStopped === 'login_required' || statusIfStopped === 'checkpoint';
    let finalStatus: ProfileStatus =
      run.blocked?.status || (run.stopRequested || stillBlocked ? statusIfStopped : 'ready');
    let finalErr = run.blocked?.reason || '';
    // Cửa sổ đã bị đóng tay thì không còn gì để kiểm tra, giữ nguyên trạng thái cũ
    const lastPage = env.page;
    if (
      !run.blocked &&
      !windowClosed &&
      !lastPage.isClosed() &&
      hostName(lastPage.url()).endsWith('facebook.com')
    ) {
      const check = await inspectFacebookSession(context, lastPage);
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
    const verify = err instanceof VerifyError;
    // Chờ một nhịp để biết lỗi này có phải do người dùng vừa đóng cửa sổ hay không
    await new Promise((r) => setTimeout(r, 400));
    saveRunRecord(run, 'error', run.stopRequested ? '' : msg, verify);
    if (run.stopRequested) {
      patchProfile(profile.id, { status: statusIfStopped });
      pushLog('info', `Đã dừng “${wf.name}”`, { id: profile.id, name: profile.name });
    } else {
      // Một bước không làm được thì hồ sơ vẫn bình thường, chỉ lượt chạy này hỏng
      const onlyStep = verify || stepErrors.has(err as object);
      patchProfile(
        profile.id,
        onlyStep
          ? { status: statusIfStopped, lastError: run.errorBefore || '' }
          : { status: 'error', lastError: msg }
      );
      if (verify && getTelegramAlertConfigView().enabled) {
        void sendTelegramHtmlMessage(
          escapeHtml(`Kịch bản “${wf.name}” trên hồ sơ ${profile.name} đã dừng. ${msg}.`)
        );
      }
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
  targetIds: Array<string | number>,
  opts: RunOptions = {}
): Promise<{ started: number; skipped: string[]; runId: string }> {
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
  let runId = '';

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
    runId = queueRun(wf, id, prof.name, opts);
  }
  pumpWorkflowRuns();

  return { started, skipped, runId };
}

/** Nút của phần chạy từng bước. Gửi kèm bước vừa sửa thì lượt đang chạy dùng bản mới luôn. */
export function controlRun(runId: string, action: string, edited?: WorkflowStep): void {
  const run = activeRuns.get(runId);
  if (!run?.debug) throw new Error('Lượt chạy thử này đã kết thúc');
  if (edited) {
    const walk = (list: WorkflowStep[]): WorkflowStep | undefined => {
      for (const s of list) {
        const hit = s.id === edited.id ? s : walk([...(s.steps || []), ...(s.other || [])]);
        if (hit) return hit;
      }
      return undefined;
    };
    const mine = walk(run.wf.steps);
    if (mine) Object.assign(mine, { params: edited.params, enabled: edited.enabled !== false });
  }
  if (action === 'all') run.debug.on = false;
  else if (action === 'next' || action === 'redo' || action === 'skip') run.debug.go?.(action);
}

/** Trang mà lượt chạy từng bước đang đứng chờ, để chỉ lại chỗ khác ngay trên đó */
export function pausedPageOf(runId: string): Page | null {
  const run = activeRuns.get(runId);
  return run?.debug?.nextId && run.env && !run.env.page.isClosed() ? run.env.page : null;
}
export const liveTrace = (runId: string): TraceEntry[] | null =>
  activeRuns.get(runId)?.trace || null;

const HIDDEN_VALUES = new Set(['profile', 'url', 'hits']);
function debugView(run: ActiveWorkflowRun): RunDebugView | undefined {
  const d = run.debug;
  if (!d) return undefined;
  const values: RunDebugView['values'] = Object.entries(run.env?.vars || {})
    .filter(([k]) => !HIDDEN_VALUES.has(k))
    .map(([name, v]) => ({ name, text: v.startsWith('anh:') ? 'Ảnh' : v.slice(0, 200) }));
  for (const [name, file] of Object.entries(run.env?.files || {})) {
    const own = path.dirname(file) === runDirOf(run.runId);
    values.push({ name, text: own ? 'Ảnh' : path.basename(file), ...(own ? { img: path.basename(file) } : {}) });
  }
  return { nextId: d.nextId, error: d.error, values, notes: d.notes };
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
    row: r.env?.rowText || '',
    debug: debugView(r),
  }));

  return {
    workflows: listWorkflows(),
    alertConfig: getTelegramAlertConfigView(),
    hits: listKeywordHits(),
    activeRuns: runs,
    history: listRunRecords().slice(0, 150),
  };
}
