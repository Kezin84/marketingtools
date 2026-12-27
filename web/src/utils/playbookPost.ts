import type { PlaybookStepConfig, PostAccountOverride } from '@/types';
import {
  addDaysToYmd,
  cloneScriptPost,
  createDefaultComposerDraft,
  createEmptyScriptPost,
  getDraftBatchRepeatStepMinutes,
  getDraftRecurringEffectiveTimeSlots,
  getDraftRecurringIntervalMinutes,
  getValidDraftPosts,
  todayLocalDateInput,
  type ComposerDraftConfig,
} from '@/utils/composerDraft';

/**
 * Việc "Đăng bài" trong chuỗi lưu bài và giờ đăng dưới dạng phẳng: `postHtml`, `postBatchTimes`...
 * Bài riêng của từng nick dùng cùng các tên đó, bỏ chữ `post`. Ở đây đổi qua lại với bản nháp
 * của trang Đăng bài để dùng chung khung soạn và bảng giờ.
 */
const KEYS = [
  'html',
  'attachments',
  'linkPreview',
  'silent',
  'invertMedia',
  'scriptPosts',
  'scriptRotationMode',
  'dispatchMode',
  'nativeSubMode',
  'nativeDateTime',
  'nativeRepeatSec',
  'batchTimeMode',
  'batchTimes',
  'batchIntervalStartTime',
  'batchIntervalEndTime',
  'batchRepeatStepMinutes',
  'batchIntervalContinuous',
  'batchStartDate',
  'batchEndDate',
  'batchDaysCount',
  'batchJitterMin',
  'excludedSlotKeys',
  'campaignName',
  'recurringType',
  'timeOfDay',
  'timeSlots',
  'daysOfWeek',
  'intervalMinutes',
  'startDate',
  'endDate',
  'onceMultiDateTime',
  'delayMinSec',
  'delayMaxSec',
] as const satisfies ReadonlyArray<keyof PostAccountOverride>;
const CONTENT = ['html', 'attachments', 'scriptPosts', 'linkPreview', 'silent', 'invertMedia'];
const sharedKey = (k: string): string => `post${k[0]!.toUpperCase()}${k.slice(1)}`;

export function sharedPost(c: PlaybookStepConfig): PostAccountOverride {
  const from = c as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of KEYS) if (from[sharedKey(k)] !== undefined) out[k] = from[sharedKey(k)];
  return out as PostAccountOverride;
}
/** Bài riêng của một nick. Chưa có giờ riêng thì theo giờ của bài chung. */
export function nickPost(c: PlaybookStepConfig, id: string): PostAccountOverride {
  const base = Object.fromEntries(
    Object.entries(sharedPost(c)).filter(([k]) => !CONTENT.includes(k))
  );
  return { ...base, ...c.postPerAccountContent?.[id] };
}
export function saveSharedPost(c: PlaybookStepConfig, d: ComposerDraftConfig): void {
  const to = c as Record<string, unknown>;
  for (const [k, v] of Object.entries(writePost(d))) to[sharedKey(k)] = v;
}

const every = (min: number): { value: number; unit: 'minutes' | 'hours' } =>
  min >= 60 && min % 60 === 0
    ? { value: min / 60, unit: 'hours' }
    : { value: Math.max(5, min), unit: 'minutes' };

export function readPost(o: PostAccountOverride): ComposerDraftConfig {
  const today = todayLocalDateInput();
  const batch = every(o.batchRepeatStepMinutes || 120);
  const loop = every(o.intervalMinutes || 120);
  const days = Math.min(100, Math.max(1, Number(o.batchDaysCount) || 3));
  const from = o.batchStartDate || today;
  const times = o.timeSlots || [];
  const min = o.delayMinSec ?? 25;
  const max = Math.max(min, o.delayMaxSec ?? 55);
  const first = createDefaultComposerDraft();
  return {
    ...first,
    posts: o.scriptPosts?.length
      ? o.scriptPosts.map((p) => cloneScriptPost(p))
      : [
          {
            ...createEmptyScriptPost(),
            html: o.html || '',
            attachments: [...(o.attachments || [])],
            linkPreview: o.linkPreview !== false,
            silent: Boolean(o.silent),
            invertMedia: Boolean(o.invertMedia),
          },
        ],
    scriptRotationMode: o.scriptRotationMode || 'round_robin',
    dispatchMode: o.dispatchMode || 'now',
    nativeSubMode: o.nativeSubMode || 'single',
    nativeDateTime: o.nativeDateTime || first.nativeDateTime,
    nativeRepeatSec: Number(o.nativeRepeatSec) || 0,
    batchTimeMode: o.batchTimeMode || 'manual',
    batchTimes: o.batchTimes?.length ? [...o.batchTimes] : first.batchTimes,
    batchIntervalStartTime: o.batchIntervalStartTime || first.batchIntervalStartTime,
    batchIntervalEndTime: o.batchIntervalEndTime || first.batchIntervalEndTime,
    batchRepeatValue: batch.value,
    batchRepeatUnit: batch.unit,
    batchIntervalContinuous: Boolean(o.batchIntervalContinuous),
    batchStartDate: from,
    batchDaysCount: days,
    batchEndDate: addDaysToYmd(from, days - 1),
    batchJitterMin: Number(o.batchJitterMin) || 0,
    excludedSlotKeys: [...(o.excludedSlotKeys || [])],
    campaignName: o.campaignName || '',
    recurringType: o.recurringType || 'daily',
    recurringSlotMode: times.length > 1 ? 'multi' : 'single',
    timeOfDay: times[0] || o.timeOfDay || first.timeOfDay,
    recurringMultiTimes: times.length > 1 ? [...times] : first.recurringMultiTimes,
    daysOfWeek: o.daysOfWeek?.length ? [...o.daysOfWeek] : first.daysOfWeek,
    recurringIntervalValue: loop.value,
    recurringIntervalUnit: loop.unit,
    recurringStartDate: o.startDate || today,
    recurringEndDate: o.endDate || '',
    onceMultiDateTime: o.onceMultiDateTime || first.onceMultiDateTime,
    delayMinSec: min,
    delayMaxSec: max,
    nowDelayMinSec: min,
    nowDelayMaxSec: max,
  };
}

export function writePost(d: ComposerDraftConfig): PostAccountOverride {
  const posts = getValidDraftPosts(d);
  const one = posts[0] || d.posts[0]!;
  const times = getDraftRecurringEffectiveTimeSlots(d);
  const loop = d.dispatchMode === 'recurring_campaign';
  const min = Math.max(0, Number(loop ? d.delayMinSec : d.nowDelayMinSec) || 0);
  return {
    html: one.html,
    attachments: [...one.attachments],
    linkPreview: one.linkPreview,
    silent: one.silent,
    invertMedia: one.invertMedia,
    scriptPosts: d.posts.length > 1 ? d.posts.map((p) => cloneScriptPost(p)) : [],
    scriptRotationMode: d.scriptRotationMode,
    dispatchMode: d.dispatchMode,
    nativeSubMode: d.nativeSubMode,
    nativeDateTime: d.nativeDateTime,
    nativeRepeatSec: d.nativeRepeatSec,
    batchTimeMode: d.batchTimeMode,
    batchTimes: [...d.batchTimes],
    batchIntervalStartTime: d.batchIntervalStartTime,
    batchIntervalEndTime: d.batchIntervalEndTime,
    batchRepeatStepMinutes: getDraftBatchRepeatStepMinutes(d),
    batchIntervalContinuous: d.batchIntervalContinuous,
    batchStartDate: d.batchStartDate,
    batchEndDate: d.batchEndDate,
    batchDaysCount: d.batchDaysCount,
    batchJitterMin: d.batchJitterMin,
    excludedSlotKeys: [...d.excludedSlotKeys],
    campaignName: d.campaignName,
    recurringType: d.recurringType,
    timeOfDay: times[0] || d.timeOfDay,
    timeSlots: times.length > 1 ? times : [],
    daysOfWeek: [...d.daysOfWeek],
    intervalMinutes: getDraftRecurringIntervalMinutes(d),
    startDate: d.recurringStartDate || null,
    endDate: d.recurringEndDate || null,
    onceMultiDateTime: d.onceMultiDateTime,
    delayMinSec: min,
    delayMaxSec: Math.max(min, Number(loop ? d.delayMaxSec : d.nowDelayMaxSec) || 0),
  };
}
