import type {
  PostingScriptAccountData,
  PostingScriptDoc,
  PostScriptItem,
} from '@/types';
import { toLocalDateTimeInput } from '@/utils/time';

export interface ComposerDraftConfig {
  // Multi-post script (starts with 1 post by default)
  posts: PostScriptItem[];
  activePostIndex: number;
  scriptRotationMode: 'round_robin' | 'random';

  // Dispatch mode & schedule
  dispatchMode: 'now' | 'native_schedule' | 'recurring_campaign';
  nativeSubMode: 'single' | 'batch';
  nativeDateTime: string;
  nativeRepeatSec: number;

  // Native batch settings
  batchTimeMode: 'manual' | 'interval';
  batchTimes: string[];
  batchIntervalStartTime: string;
  batchIntervalEndTime: string;
  batchRepeatValue: number;
  batchRepeatUnit: 'minutes' | 'hours';
  batchIntervalContinuous: boolean;
  batchStartDate: string;
  batchEndDate: string;
  batchDaysCount: number;
  batchJitterMin: number;
  excludedSlotKeys: string[];

  // Recurring campaign settings
  campaignName: string;
  recurringType: 'daily' | 'weekly' | 'interval' | 'once_multi';
  recurringSlotMode: 'single' | 'interval_slots' | 'multi';
  timeOfDay: string;
  recurringMultiTimes: string[];
  recurringSlotStartTime: string;
  recurringSlotEndTime: string;
  recurringSlotRepeatValue: number;
  recurringSlotRepeatUnit: 'minutes' | 'hours';
  daysOfWeek: number[];
  recurringIntervalValue: number;
  recurringIntervalUnit: 'minutes' | 'hours';
  recurringIntervalStartTime: string;
  recurringStartDate: string;
  recurringEndDate: string;
  onceMultiDateTime: string;
  delayMinSec: number;
  delayMaxSec: number;

  // Immediate send pacing
  nowDelayMinSec: number;
  nowDelayMaxSec: number;
}

export interface NativeBatchSlot {
  key: string;
  dateMs: number;
  label: string;
  postIndex: number;
  postTag: string;
}

export function todayLocalDateInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseLocalYmd(ymd: string): { yr: number; mo: number; dy: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [yr, mo, dy] = ymd.split('-').map(Number);
  if (!yr || !mo || !dy) return null;
  return { yr, mo, dy };
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
  const p = parseLocalYmd(ymd);
  if (!p) return todayLocalDateInput();
  const d = new Date(p.yr, p.mo - 1, p.dy + deltaDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function diffDaysInclusive(startYmd: string, endYmd: string): number {
  const s = parseLocalYmd(startYmd);
  const e = parseLocalYmd(endYmd);
  if (!s || !e) return 1;
  const sUtc = Date.UTC(s.yr, s.mo - 1, s.dy);
  const eUtc = Date.UTC(e.yr, e.mo - 1, e.dy);
  return Math.floor((eUtc - sUtc) / 86_400_000) + 1;
}

export function formatYmdVN(ymd?: string | null): string {
  if (!ymd) return '';
  const p = parseLocalYmd(ymd);
  if (!p) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(p.dy)}/${pad(p.mo)}/${p.yr}`;
}

export function generateDailyIntervalTimes(
  startHm: string,
  endHm: string,
  stepMinutes: number
): string[] {
  const parse = (v: string) => {
    if (!/^\d{2}:\d{2}$/.test(v)) return null;
    const [h, m] = v.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
      return null;
    }
    return h * 60 + m;
  };
  const s = parse(startHm);
  const e = parse(endHm);
  const step = Math.max(5, Math.floor(Number(stepMinutes) || 0));
  if (s === null || e === null || e < s) return [];
  const pad = (n: number) => String(n).padStart(2, '0');
  const out: string[] = [];
  for (let cur = s; cur <= e && out.length < 96; cur += step) {
    out.push(`${pad(Math.floor(cur / 60))}:${pad(cur % 60)}`);
  }
  return out;
}

let postUidCounter = 1;
export function createEmptyScriptPost(label?: string): PostScriptItem {
  postUidCounter += 1;
  return {
    id: `post_${Date.now()}_${postUidCounter}`,
    label: label || '',
    html: '',
    attachments: [],
    linkPreview: true,
    silent: false,
    invertMedia: false,
  };
}

export function cloneScriptPost(post: PostScriptItem, newId = false): PostScriptItem {
  postUidCounter += 1;
  return {
    id: newId ? `post_${Date.now()}_${postUidCounter}` : post.id,
    label: post.label || '',
    html: post.html || '',
    attachments: (post.attachments || []).map((a) => ({ ...a })),
    linkPreview: post.linkPreview !== false,
    silent: Boolean(post.silent),
    invertMedia: Boolean(post.invertMedia),
  };
}

export function createDefaultComposerDraft(
  overrides?: Partial<ComposerDraftConfig>
): ComposerDraftConfig {
  const today = todayLocalDateInput();
  return {
    posts: [createEmptyScriptPost()],
    activePostIndex: 0,
    scriptRotationMode: 'round_robin',

    dispatchMode: 'native_schedule',
    nativeSubMode: 'single',
    nativeDateTime: toLocalDateTimeInput(new Date(Date.now() + 30 * 60_000)),
    nativeRepeatSec: 0,

    batchTimeMode: 'manual',
    batchTimes: ['08:30', '12:00', '18:00', '20:00'],
    batchIntervalStartTime: '08:00',
    batchIntervalEndTime: '22:00',
    batchRepeatValue: 2,
    batchRepeatUnit: 'hours',
    batchIntervalContinuous: false,
    batchStartDate: today,
    batchEndDate: addDaysToYmd(today, 2),
    batchDaysCount: 3,
    batchJitterMin: 0,
    excludedSlotKeys: [],

    campaignName: '',
    recurringType: 'daily',
    recurringSlotMode: 'single',
    timeOfDay: '08:30',
    recurringMultiTimes: ['08:30', '12:00', '18:00', '20:00'],
    recurringSlotStartTime: '08:00',
    recurringSlotEndTime: '22:00',
    recurringSlotRepeatValue: 2,
    recurringSlotRepeatUnit: 'hours',
    daysOfWeek: [1, 2, 3, 4, 5],
    recurringIntervalValue: 2,
    recurringIntervalUnit: 'hours',
    recurringIntervalStartTime: '',
    recurringStartDate: today,
    recurringEndDate: '',
    onceMultiDateTime: toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000)),
    delayMinSec: 15,
    delayMaxSec: 45,

    nowDelayMinSec: 8,
    nowDelayMaxSec: 15,
    ...overrides,
  };
}

export function cloneComposerDraft(src: ComposerDraftConfig): ComposerDraftConfig {
  return {
    ...src,
    posts: src.posts.map((p) => cloneScriptPost(p, true)),
    batchTimes: [...src.batchTimes],
    excludedSlotKeys: [...src.excludedSlotKeys],
    recurringMultiTimes: [...src.recurringMultiTimes],
    daysOfWeek: [...src.daysOfWeek],
  };
}

export function copyScheduleSettings(
  src: ComposerDraftConfig,
  dst: ComposerDraftConfig
): void {
  dst.scriptRotationMode = src.scriptRotationMode;
  dst.dispatchMode = src.dispatchMode;
  dst.nativeSubMode = src.nativeSubMode;
  dst.nativeDateTime = src.nativeDateTime;
  dst.nativeRepeatSec = src.nativeRepeatSec;
  dst.batchTimeMode = src.batchTimeMode;
  dst.batchTimes = [...src.batchTimes];
  dst.batchIntervalStartTime = src.batchIntervalStartTime;
  dst.batchIntervalEndTime = src.batchIntervalEndTime;
  dst.batchRepeatValue = src.batchRepeatValue;
  dst.batchRepeatUnit = src.batchRepeatUnit;
  dst.batchIntervalContinuous = src.batchIntervalContinuous;
  dst.batchStartDate = src.batchStartDate;
  dst.batchEndDate = src.batchEndDate;
  dst.batchDaysCount = src.batchDaysCount;
  dst.batchJitterMin = src.batchJitterMin;
  dst.excludedSlotKeys = [...src.excludedSlotKeys];
  dst.campaignName = src.campaignName;
  dst.recurringType = src.recurringType;
  dst.recurringSlotMode = src.recurringSlotMode;
  dst.timeOfDay = src.timeOfDay;
  dst.recurringMultiTimes = [...src.recurringMultiTimes];
  dst.recurringSlotStartTime = src.recurringSlotStartTime;
  dst.recurringSlotEndTime = src.recurringSlotEndTime;
  dst.recurringSlotRepeatValue = src.recurringSlotRepeatValue;
  dst.recurringSlotRepeatUnit = src.recurringSlotRepeatUnit;
  dst.daysOfWeek = [...src.daysOfWeek];
  dst.recurringIntervalValue = src.recurringIntervalValue;
  dst.recurringIntervalUnit = src.recurringIntervalUnit;
  dst.recurringIntervalStartTime = src.recurringIntervalStartTime;
  dst.recurringStartDate = src.recurringStartDate;
  dst.recurringEndDate = src.recurringEndDate;
  dst.onceMultiDateTime = src.onceMultiDateTime;
  dst.delayMinSec = src.delayMinSec;
  dst.delayMaxSec = src.delayMaxSec;
  dst.nowDelayMinSec = src.nowDelayMinSec;
  dst.nowDelayMaxSec = src.nowDelayMaxSec;
}

export function postItemHasContent(post?: PostScriptItem | null): boolean {
  if (!post) return false;
  return Boolean((post.html || '').trim().length > 0 || (post.attachments?.length || 0) > 0);
}

export function getValidDraftPosts(draft: ComposerDraftConfig): PostScriptItem[] {
  return draft.posts.filter(postItemHasContent);
}

export function draftHasContent(draft?: ComposerDraftConfig | null): boolean {
  if (!draft) return false;
  return draft.posts.some(postItemHasContent);
}

export function pickScriptPostForIndex(
  posts: PostScriptItem[],
  index: number,
  rotationMode: 'round_robin' | 'random'
): { post: PostScriptItem; postIndex: number } {
  if (posts.length <= 1) {
    return { post: posts[0], postIndex: 0 };
  }
  if (rotationMode === 'random') {
    const rnd = Math.floor(Math.random() * posts.length);
    return { post: posts[rnd], postIndex: rnd };
  }
  const idx = index % posts.length;
  return { post: posts[idx], postIndex: idx };
}

export function getDraftBatchRepeatStepMinutes(draft: ComposerDraftConfig): number {
  const raw = Math.max(1, Math.floor(Number(draft.batchRepeatValue) || 1));
  return draft.batchRepeatUnit === 'hours' ? raw * 60 : Math.max(5, raw);
}

export function getDraftBatchIntervalDailyTimes(draft: ComposerDraftConfig): string[] {
  return generateDailyIntervalTimes(
    draft.batchIntervalStartTime,
    draft.batchIntervalEndTime,
    getDraftBatchRepeatStepMinutes(draft)
  );
}

export function getDraftRecurringSlotRepeatStepMinutes(draft: ComposerDraftConfig): number {
  const raw = Math.max(1, Math.floor(Number(draft.recurringSlotRepeatValue) || 1));
  return draft.recurringSlotRepeatUnit === 'hours' ? raw * 60 : Math.max(5, raw);
}

export function getDraftRecurringSlotGeneratedTimes(draft: ComposerDraftConfig): string[] {
  return generateDailyIntervalTimes(
    draft.recurringSlotStartTime,
    draft.recurringSlotEndTime,
    getDraftRecurringSlotRepeatStepMinutes(draft)
  );
}

export function getDraftRecurringEffectiveTimeSlots(draft: ComposerDraftConfig): string[] {
  if (draft.recurringSlotMode === 'single') {
    return /^\d{2}:\d{2}$/.test(draft.timeOfDay) ? [draft.timeOfDay] : [];
  }
  if (draft.recurringSlotMode === 'interval_slots') {
    return getDraftRecurringSlotGeneratedTimes(draft);
  }
  return [...new Set(draft.recurringMultiTimes)].sort();
}

export function getDraftRecurringIntervalMinutes(draft: ComposerDraftConfig): number {
  const raw = Math.max(1, Math.floor(Number(draft.recurringIntervalValue) || 1));
  return draft.recurringIntervalUnit === 'hours' ? raw * 60 : Math.max(5, raw);
}

export function generateNativeBatchSlotsForDraft(draft: ComposerDraftConfig): {
  slots: NativeBatchSlot[];
  truncated: boolean;
} {
  const startParts = parseLocalYmd(draft.batchStartDate);
  if (!startParts) return { slots: [], truncated: false };
  const days = Math.min(100, Math.max(1, Number(draft.batchDaysCount || 1)));
  const minFutureMs = Date.now() + 2 * 60_000;
  const excluded = new Set(draft.excludedSlotKeys);
  const pad = (n: number) => String(n).padStart(2, '0');
  const validPosts = getValidDraftPosts(draft);
  const postCount = Math.max(1, validPosts.length || draft.posts.length);
  const slots: NativeBatchSlot[] = [];

  const buildTag = (slotIdx: number) => {
    const pIdx = slotIdx % postCount;
    return {
      postIndex: pIdx,
      postTag:
        draft.scriptRotationMode === 'random' && postCount > 1 ? 'Ngẫu nhiên' : `B${pIdx + 1}`,
    };
  };

  if (draft.batchTimeMode === 'interval' && draft.batchIntervalContinuous) {
    const [sh, sm] = draft.batchIntervalStartTime.split(':').map(Number);
    if (!Number.isFinite(sh) || !Number.isFinite(sm)) {
      return { slots: [], truncated: false };
    }
    const stepMs = getDraftBatchRepeatStepMinutes(draft) * 60_000;
    const endParts =
      parseLocalYmd(draft.batchEndDate) ||
      parseLocalYmd(addDaysToYmd(draft.batchStartDate, days - 1))!;
    const startMs = new Date(startParts.yr, startParts.mo - 1, startParts.dy, sh, sm, 0, 0).getTime();
    const endLimitMs = new Date(
      endParts.yr,
      endParts.mo - 1,
      endParts.dy,
      23,
      59,
      59,
      999
    ).getTime();
    let curMs = startMs;
    if (curMs < minFutureMs) {
      const skipSteps = Math.ceil((minFutureMs - curMs) / stepMs);
      curMs += skipSteps * stepMs;
    }
    let truncated = false;
    while (curMs <= endLimitMs) {
      if (slots.length >= 250) {
        truncated = true;
        break;
      }
      const d = new Date(curMs);
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}:${pad(d.getMinutes())}`;
      if (!excluded.has(key)) {
        const tag = buildTag(slots.length);
        slots.push({
          key,
          dateMs: curMs,
          label: `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
          ...tag,
        });
      }
      curMs += stepMs;
    }
    return { slots, truncated };
  }

  const dailyTimes =
    draft.batchTimeMode === 'interval'
      ? getDraftBatchIntervalDailyTimes(draft)
      : [...new Set(draft.batchTimes)].sort();

  if (dailyTimes.length === 0) return { slots: [], truncated: false };

  let truncated = false;
  for (let offset = 0; offset < days; offset++) {
    for (const timeStr of dailyTimes) {
      const [hh, mm] = timeStr.split(':').map(Number);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
      const d = new Date(startParts.yr, startParts.mo - 1, startParts.dy + offset, hh, mm, 0, 0);
      const ms = d.getTime();
      if (ms < minFutureMs) continue;
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(hh)}:${pad(mm)}`;
      if (excluded.has(key)) continue;
      if (slots.length >= 250) {
        truncated = true;
        break;
      }
      const tag = buildTag(slots.length);
      slots.push({
        key,
        dateMs: ms,
        label: `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(hh)}:${pad(mm)}`,
        ...tag,
      });
    }
    if (truncated) break;
  }
  return { slots, truncated };
}

export function buildSchedulePreviewLabel(draft: ComposerDraftConfig): string | null {
  const validPosts = getValidDraftPosts(draft);
  const scriptSuffix = validPosts.length > 1 ? ` · ${validPosts.length} bài` : '';

  if (draft.dispatchMode === 'native_schedule') {
    if (draft.nativeSubMode === 'batch') {
      const { slots, truncated } = generateNativeBatchSlotsForDraft(draft);
      if (slots.length === 0) return 'Chưa có khung giờ hợp lệ trong tương lai';
      const first = slots[0].label;
      const last = slots[slots.length - 1].label;
      const jitterText = draft.batchJitterMin > 0 ? ` · ±${draft.batchJitterMin}p` : '';
      return slots.length === 1
        ? `${first} (Telegram Native${jitterText}${scriptSuffix})`
        : `${slots.length}${truncated ? '+' : ''} khung giờ (${first} → ${last}${jitterText}${scriptSuffix})`;
    }
    if (draft.nativeDateTime) {
      const repeatText =
        draft.nativeRepeatSec === 86400
          ? ' · lặp 24h'
          : draft.nativeRepeatSec === 604800
            ? ' · lặp 7 ngày'
            : '';
      return `${draft.nativeDateTime.replace('T', ' ')} (Telegram Native${repeatText}${scriptSuffix})`;
    }
  }
  if (draft.dispatchMode === 'recurring_campaign') {
    const endSuffix = draft.recurringEndDate ? ` · tới ${formatYmdVN(draft.recurringEndDate)}` : '';
    if (draft.recurringType === 'daily' || draft.recurringType === 'weekly') {
      const slots = getDraftRecurringEffectiveTimeSlots(draft);
      const slotDesc =
        slots.length === 0
          ? 'chưa có giờ'
          : slots.length === 1
            ? `lúc ${slots[0]}`
            : `${slots.length} giờ (${slots[0]}–${slots[slots.length - 1]})`;
      return `${draft.recurringType === 'daily' ? 'Hàng ngày' : 'Theo tuần'} ${slotDesc}${endSuffix}${scriptSuffix}`;
    }
    if (draft.recurringType === 'interval') {
      const mins = getDraftRecurringIntervalMinutes(draft);
      const stepLabel = mins >= 60 && mins % 60 === 0 ? `${mins / 60} giờ` : `${mins} phút`;
      const startSuffix = draft.recurringIntervalStartTime
        ? ` (từ ${draft.recurringIntervalStartTime})`
        : '';
      return `Mỗi ${stepLabel}${startSuffix}${endSuffix}${scriptSuffix}`;
    }
    return `${draft.onceMultiDateTime.replace('T', ' ')} (Đa nhóm${scriptSuffix})`;
  }
  if (validPosts.length > 1) {
    return `Đăng ngay · kịch bản ${validPosts.length} bài`;
  }
  return null;
}

/**
 * Serializes a ComposerDraftConfig into a persistent PostingScriptAccountData snapshot
 * (relative day spans instead of stale hardcoded dates so reloading tomorrow always starts fresh!).
 */
export function draftToPostingScriptData(draft: ComposerDraftConfig): PostingScriptAccountData {
  const validPosts = getValidDraftPosts(draft);
  const postsToSave =
    validPosts.length > 0 ? validPosts.map((p) => cloneScriptPost(p)) : [createEmptyScriptPost()];
  const recurringEndDaysSpan =
    draft.recurringEndDate && draft.recurringStartDate
      ? Math.max(1, diffDaysInclusive(draft.recurringStartDate, draft.recurringEndDate))
      : null;

  return {
    posts: postsToSave,
    scriptRotationMode: draft.scriptRotationMode,
    dispatchMode: draft.dispatchMode,
    nativeSubMode: draft.nativeSubMode,
    nativeDateTime: draft.nativeDateTime,
    nativeRepeatSec: draft.nativeRepeatSec,
    batchTimeMode: draft.batchTimeMode,
    batchTimes: [...draft.batchTimes],
    batchIntervalStartTime: draft.batchIntervalStartTime,
    batchIntervalEndTime: draft.batchIntervalEndTime,
    batchRepeatValue: draft.batchRepeatValue,
    batchRepeatUnit: draft.batchRepeatUnit,
    batchIntervalContinuous: draft.batchIntervalContinuous,
    batchDaysCount: draft.batchDaysCount,
    batchJitterMin: draft.batchJitterMin,
    campaignName: draft.campaignName,
    recurringType: draft.recurringType,
    recurringSlotMode: draft.recurringSlotMode,
    timeOfDay: draft.timeOfDay,
    recurringMultiTimes: [...draft.recurringMultiTimes],
    recurringSlotStartTime: draft.recurringSlotStartTime,
    recurringSlotEndTime: draft.recurringSlotEndTime,
    recurringSlotRepeatValue: draft.recurringSlotRepeatValue,
    recurringSlotRepeatUnit: draft.recurringSlotRepeatUnit,
    daysOfWeek: [...draft.daysOfWeek],
    recurringIntervalValue: draft.recurringIntervalValue,
    recurringIntervalUnit: draft.recurringIntervalUnit,
    recurringIntervalStartTime: draft.recurringIntervalStartTime,
    recurringEndDaysSpan,
    delayMinSec: draft.delayMinSec,
    delayMaxSec: draft.delayMaxSec,
    nowDelayMinSec: draft.nowDelayMinSec,
    nowDelayMaxSec: draft.nowDelayMaxSec,
  };
}

function refreshFutureDateTimeKeepingClock(rawDateTime?: string, fallbackMinutesAhead = 30): string {
  const now = new Date();
  if (rawDateTime && rawDateTime.includes('T')) {
    const parsedMs = new Date(rawDateTime).getTime();
    if (Number.isFinite(parsedMs) && parsedMs > now.getTime() + 60_000) {
      return rawDateTime;
    }
    const timePart = rawDateTime.split('T')[1] || '';
    const [hh, mm] = timePart.split(':').map(Number);
    if (Number.isFinite(hh) && Number.isFinite(mm)) {
      const candidate = new Date(now);
      candidate.setHours(hh, mm, 0, 0);
      if (candidate.getTime() <= now.getTime() + 60_000) {
        candidate.setDate(candidate.getDate() + 1);
      }
      return toLocalDateTimeInput(candidate);
    }
  }
  return toLocalDateTimeInput(new Date(now.getTime() + fallbackMinutesAhead * 60_000));
}

/**
 * Hydrates a PostingScriptAccountData snapshot back into a live ComposerDraftConfig
 * with fresh start/end dates starting from today.
 */
export function postingScriptDataToDraft(
  data: PostingScriptAccountData,
  existingPostsToKeep?: PostScriptItem[]
): ComposerDraftConfig {
  const today = todayLocalDateInput();
  const days = Math.min(100, Math.max(1, Number(data.batchDaysCount || 3)));
  const draft = createDefaultComposerDraft({
    posts:
      existingPostsToKeep && existingPostsToKeep.length > 0
        ? existingPostsToKeep.map((p) => cloneScriptPost(p, true))
        : Array.isArray(data.posts) && data.posts.length > 0
          ? data.posts.map((p) => cloneScriptPost(p, true))
          : [createEmptyScriptPost()],
    activePostIndex: 0,
    scriptRotationMode: data.scriptRotationMode || 'round_robin',
    dispatchMode: data.dispatchMode || 'native_schedule',
    nativeSubMode: data.nativeSubMode || 'single',
    nativeDateTime: refreshFutureDateTimeKeepingClock(data.nativeDateTime, 30),
    nativeRepeatSec: data.nativeRepeatSec ?? 0,
    batchTimeMode: data.batchTimeMode || 'manual',
    batchTimes:
      Array.isArray(data.batchTimes) && data.batchTimes.length > 0
        ? [...data.batchTimes]
        : ['08:30', '12:00', '18:00', '20:00'],
    batchIntervalStartTime: data.batchIntervalStartTime || '08:00',
    batchIntervalEndTime: data.batchIntervalEndTime || '22:00',
    batchRepeatValue: data.batchRepeatValue ?? 2,
    batchRepeatUnit: data.batchRepeatUnit || 'hours',
    batchIntervalContinuous: Boolean(data.batchIntervalContinuous),
    batchStartDate: today,
    batchDaysCount: days,
    batchEndDate: addDaysToYmd(today, days - 1),
    batchJitterMin: data.batchJitterMin ?? 0,
    excludedSlotKeys: [],
    campaignName: data.campaignName || '',
    recurringType: data.recurringType || 'daily',
    recurringSlotMode: data.recurringSlotMode || 'single',
    timeOfDay: data.timeOfDay || '08:30',
    recurringMultiTimes:
      Array.isArray(data.recurringMultiTimes) && data.recurringMultiTimes.length > 0
        ? [...data.recurringMultiTimes]
        : ['08:30', '12:00', '18:00', '20:00'],
    recurringSlotStartTime: data.recurringSlotStartTime || '08:00',
    recurringSlotEndTime: data.recurringSlotEndTime || '22:00',
    recurringSlotRepeatValue: data.recurringSlotRepeatValue ?? 2,
    recurringSlotRepeatUnit: data.recurringSlotRepeatUnit || 'hours',
    daysOfWeek:
      Array.isArray(data.daysOfWeek) && data.daysOfWeek.length > 0
        ? [...data.daysOfWeek]
        : [1, 2, 3, 4, 5],
    recurringIntervalValue: data.recurringIntervalValue ?? 2,
    recurringIntervalUnit: data.recurringIntervalUnit || 'hours',
    recurringIntervalStartTime: data.recurringIntervalStartTime || '',
    recurringStartDate: today,
    recurringEndDate:
      data.recurringEndDaysSpan && data.recurringEndDaysSpan >= 1
        ? addDaysToYmd(today, data.recurringEndDaysSpan - 1)
        : '',
    onceMultiDateTime: toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000)),
    delayMinSec: data.delayMinSec ?? 15,
    delayMaxSec: data.delayMaxSec ?? 45,
    nowDelayMinSec: data.nowDelayMinSec ?? 8,
    nowDelayMaxSec: data.nowDelayMaxSec ?? 15,
  });
  return draft;
}

/**
 * Compact Vietnamese summary of a saved PostingScriptDoc for quick-pick chips.
 */
export function describePostingScriptSchedule(script: PostingScriptDoc): string {
  const d = script.sharedData;
  if (!d) return '';
  if (d.dispatchMode === 'native_schedule') {
    if (d.nativeSubMode === 'batch') {
      const days = d.batchDaysCount || 3;
      if (d.batchTimeMode === 'interval') {
        const unitLabel = d.batchRepeatUnit === 'minutes' ? 'p' : 'h';
        return `Native · ${d.batchIntervalStartTime || '08:00'} mỗi ${d.batchRepeatValue || 2}${unitLabel} · ${days} ngày`;
      }
      const cnt = d.batchTimes?.length || 0;
      return `Native · ${cnt} giờ/ngày · ${days} ngày`;
    }
    const clock = d.nativeDateTime?.split('T')[1]?.slice(0, 5) || '';
    return clock ? `Native · ${clock}` : 'Telegram Native';
  }
  if (d.dispatchMode === 'recurring_campaign') {
    const endTxt = d.recurringEndDaysSpan ? ` (${d.recurringEndDaysSpan} ngày)` : '';
    if (d.recurringType === 'interval') {
      const unitLabel = d.recurringIntervalUnit === 'minutes' ? 'p' : 'h';
      return `Lặp mỗi ${d.recurringIntervalValue || 2}${unitLabel}${endTxt}`;
    }
    if (d.recurringType === 'once_multi') return 'Hẹn 1 lần đa nhóm';
    const prefix = d.recurringType === 'weekly' ? 'Tuần' : 'Hàng ngày';
    if (d.recurringSlotMode === 'interval_slots') {
      const unitLabel = d.recurringSlotRepeatUnit === 'minutes' ? 'p' : 'h';
      return `${prefix} · ${d.recurringSlotStartTime || '08:00'} mỗi ${d.recurringSlotRepeatValue || 2}${unitLabel}${endTxt}`;
    }
    if (d.recurringSlotMode === 'multi') {
      return `${prefix} · ${d.recurringMultiTimes?.length || 0} giờ/ngày${endTxt}`;
    }
    return `${prefix} lúc ${d.timeOfDay || '08:30'}${endTxt}`;
  }
  return `Đăng ngay · nghỉ ${d.nowDelayMinSec ?? 8}–${d.nowDelayMaxSec ?? 15}s`;
}
