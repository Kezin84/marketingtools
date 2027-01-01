import fs from 'node:fs';
import path from 'node:path';
import {
  DATA_DIR,
  getProfile,
  getSettings,
  listProfiles,
  updateSettings,
  vnDateKey,
  vnHour,
  writeJsonAtomic,
} from './store.js';
import { statusUnderScript } from './automationRegistry.js';
import type { ProfileScript, ProfileScriptView, ProfileStatus, ScriptSchedule } from './types.js';
import { adoptSurfScript, getWorkflow } from './workflowStore.js';
import type { WorkflowDefinition, WorkflowStep } from './workflowTypes.js';

const SCRIPTS_PATH = path.join(DATA_DIR, 'profile-scripts.json');
const HOUR = 3600_000;
/** Máy tắt quá lâu qua giờ hẹn thì bỏ lượt đó, không chạy bù */
const LATE_LIMIT_MS = 2 * HOUR;
const VN_OFFSET_MS = 7 * HOUR;

type Stored = Record<string, ProfileScript[]>;
let cache: Stored | null = null;

function save(): void {
  writeJsonAtomic(SCRIPTS_PATH, { version: 1, byProfile: cache || {} });
}

/**
 * Bản cũ có sẵn phần "tự lướt" cho mọi hồ sơ. Lần đầu chạy bản này, phần đó thành kịch bản
 * "Nuôi nick đọc bài, xem ảnh" và được gắn vào các hồ sơ, giữ nguyên lịch và cách lướt đã đặt.
 */
function adoptOldSurf(): Stored {
  const s = getSettings();
  const workflowId = adoptSurfScript(s);
  const schedule: ScriptSchedule = s.autoScheduleEnabled
    ? {
        kind: 'every',
        hours: s.repeatEveryHours,
        fromHour: s.scheduleStartHour,
        toHour: s.scheduleEndHour,
      }
    : { kind: 'manual' };
  const out: Stored = {};
  for (const p of listProfiles()) {
    out[p.id] = [
      { workflowId, enabled: p.enabled, schedule, lastRunAt: p.lastSurfedAt, addedAt: Date.now() },
    ];
  }
  if (s.autoScheduleEnabled) updateSettings({ autoScheduleEnabled: false });
  return out;
}

function load(): Stored {
  if (cache) return cache;
  if (fs.existsSync(SCRIPTS_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(SCRIPTS_PATH, 'utf8')) as { byProfile?: Stored };
      cache = raw.byProfile && typeof raw.byProfile === 'object' ? raw.byProfile : {};
    } catch {
      // Tệp hỏng thì giữ lại một bản để còn xem, rồi bắt đầu lại từ trống
      fs.renameSync(SCRIPTS_PATH, `${SCRIPTS_PATH}.hong`);
      cache = {};
    }
    return cache;
  }
  cache = adoptOldSurf();
  save();
  return cache;
}

function clampHour(raw: unknown, fallback: number): number {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) ? Math.max(0, Math.min(24, n)) : fallback;
}

export function cleanSchedule(raw: unknown): ScriptSchedule {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (s.kind === 'every') {
    const hours = Number(s.hours);
    return {
      kind: 'every',
      hours: Number.isFinite(hours) ? Math.max(0.5, Math.min(72, hours)) : 4,
      fromHour: clampHour(s.fromHour, 8),
      toHour: clampHour(s.toHour, 23),
    };
  }
  if (s.kind === 'times') {
    const times = (Array.isArray(s.times) ? s.times : [])
      .map((t) => String(t).trim())
      .filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
    if (!times.length) throw new Error('Hãy chọn ít nhất một giờ chạy');
    return { kind: 'times', times: [...new Set(times)].sort() };
  }
  return { kind: 'manual' };
}

function openHour(hour: number, from: number, to: number): boolean {
  if (from === to || (from === 0 && to === 24)) return true;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Lệch nhẹ theo từng hồ sơ và từng lượt để nhiều nick không chạy đều tăm tắp */
function spread(profileId: string, lastRunAt: number): number {
  let h = lastRunAt % 9973;
  for (const c of profileId) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return 0.85 + (h / 9973) * 0.3;
}

/** Mốc giờ hẹn gần nhất đã qua và mốc kế tiếp, theo giờ Việt Nam */
function timeMarks(times: string[], now: number): { past: number; next: number } {
  const dayStart = Date.parse(`${vnDateKey(now)}T00:00:00Z`) - VN_OFFSET_MS;
  const marks: number[] = [];
  for (const day of [-1, 0, 1]) {
    for (const t of times) {
      const [h, m] = t.split(':').map(Number);
      marks.push(dayStart + day * 24 * HOUR + h! * HOUR + m! * 60_000);
    }
  }
  marks.sort((a, b) => a - b);
  return {
    past: marks.filter((x) => x <= now).pop() || 0,
    next: marks.find((x) => x > now) || 0,
  };
}

/** Lượt tự chạy kế tiếp. Trả về mốc đã qua nghĩa là đang tới lượt. 0 là không tự chạy. */
function nextRunAt(profileId: string, s: ProfileScript, now: number): number {
  const sch = s.schedule;
  if (!s.enabled || sch.kind === 'manual') return 0;
  if (sch.kind === 'times') {
    const { past, next } = timeMarks(sch.times, now);
    const due = past > Math.max(s.lastRunAt, s.addedAt) && now - past < LATE_LIMIT_MS;
    return due ? past : next;
  }
  let at = s.lastRunAt
    ? s.lastRunAt + sch.hours * HOUR * spread(profileId, s.lastRunAt)
    : s.addedAt;
  // Ngoài khung giờ thì dời tới đầu giờ mở kế tiếp
  let probe = Math.max(at, now);
  for (let i = 0; i < 25 && !openHour(vnHour(probe), sch.fromHour, sch.toHour); i++) {
    probe = Math.floor(probe / HOUR) * HOUR + HOUR;
    at = probe;
  }
  return Math.round(at);
}

/** Kịch bản có đụng tới Facebook không. Nick Facebook bị khoá thì chỉ ngưng những cái này. */
export function touchesFacebook(wf: WorkflowDefinition): boolean {
  const vars = Object.values(wf.variables).join(' ');
  const walk = (steps: WorkflowStep[]): boolean =>
    steps.some(
      (s) =>
        s.enabled &&
        (s.type === 'surf_feed' ||
          s.type === 'scan_keywords' ||
          (s.type === 'open_url' &&
            /facebook\.com/i.test(`${String(s.params.urls ?? '')} ${vars}`)) ||
          (s.type === 'tab' && /facebook\.com/i.test(String(s.params.url ?? ''))) ||
          walk([...(s.steps || []), ...(s.other || [])]))
    );
  return walk(wf.steps);
}

/** Tình trạng thật của nick, kể cả lúc hồ sơ đang bận chạy kịch bản */
export function realStatus(profileId: string): ProfileStatus | undefined {
  return statusUnderScript(profileId) ?? getProfile(profileId)?.status;
}

export function isHeld(profileId: string, wf: WorkflowDefinition): boolean {
  const status = realStatus(profileId);
  return (status === 'checkpoint' || status === 'login_required') && touchesFacebook(wf);
}

export function listScriptsOf(profileId: string): ProfileScriptView[] {
  const now = Date.now();
  const out: ProfileScriptView[] = [];
  for (const s of load()[profileId] || []) {
    const wf = getWorkflow(s.workflowId);
    if (!wf) continue;
    const held = isHeld(profileId, wf);
    out.push({ ...s, name: wf.name, nextAt: held ? 0 : nextRunAt(profileId, s, now), held });
  }
  return out;
}

export function assignScript(
  profileIds: string[],
  workflowId: string,
  patch: { enabled?: boolean; schedule?: unknown }
): number {
  if (!getWorkflow(workflowId)) throw new Error('Không tìm thấy kịch bản');
  const schedule = patch.schedule === undefined ? undefined : cleanSchedule(patch.schedule);
  const all = load();
  let n = 0;
  for (const id of new Set(profileIds)) {
    if (!getProfile(id)) continue;
    const list = (all[id] ||= []);
    const old = list.find((s) => s.workflowId === workflowId);
    if (old) {
      if (patch.enabled !== undefined) old.enabled = patch.enabled;
      if (schedule) {
        old.schedule = schedule;
        // Đặt lại lịch thì tính từ bây giờ, giờ hẹn đã qua hôm nay không chạy bù
        old.addedAt = Date.now();
      }
    } else {
      list.push({
        workflowId,
        enabled: patch.enabled ?? true,
        schedule: schedule || { kind: 'manual' },
        lastRunAt: 0,
        addedAt: Date.now(),
      });
    }
    n += 1;
  }
  save();
  return n;
}

export function removeScript(profileIds: string[], workflowId: string): void {
  const all = load();
  for (const id of profileIds) {
    if (all[id]) all[id] = all[id].filter((s) => s.workflowId !== workflowId);
  }
  save();
}

/** Xoá hồ sơ hoặc xoá kịch bản thì gỡ luôn phần gắn với nó */
export function forgetProfile(profileId: string): void {
  delete load()[profileId];
  save();
}
export function forgetWorkflow(workflowId: string): void {
  removeScript(Object.keys(load()), workflowId);
}

export function markScriptRun(profileId: string, workflowId: string, at: number): void {
  const s = load()[profileId]?.find((x) => x.workflowId === workflowId);
  if (!s) return;
  s.lastRunAt = at;
  save();
}

/** Các kịch bản đã tới lượt, cái chờ lâu nhất đứng trước */
export function dueScripts(now = Date.now()): Array<{ profileId: string; workflowId: string }> {
  const due: Array<{ profileId: string; workflowId: string; at: number }> = [];
  for (const [profileId, list] of Object.entries(load())) {
    if (!getProfile(profileId)) continue;
    for (const s of list) {
      const wf = getWorkflow(s.workflowId);
      if (!wf || isHeld(profileId, wf)) continue;
      const at = nextRunAt(profileId, s, now);
      if (at && at <= now) due.push({ profileId, workflowId: s.workflowId, at });
    }
  }
  return due.sort((a, b) => a.at - b.at);
}
