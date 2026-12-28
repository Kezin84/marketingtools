import { computeClientNextRunAt } from '@/stores/schedules';
import type { CampaignTarget, PostScriptItem, ScheduledCampaignDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import {
  cloneScriptPost,
  generateNativeBatchSlotsForDraft,
  getDraftRecurringEffectiveTimeSlots,
  getDraftRecurringIntervalMinutes,
  type ComposerDraftConfig,
} from '@/utils/composerDraft';
import { getTelegramCharLimit, sentLength } from '@/utils/telegramFormat';

/** Một bản soạn cùng các nhóm nhận nó. Bài chung thì một phần, mỗi nick một bài thì mỗi nick một phần. */
export interface PostUnit {
  /** Rỗng = bài chung của mọi nick */
  account: string;
  nick: string;
  draft: ComposerDraftConfig;
  posts: PostScriptItem[];
  targets: CampaignTarget[];
}
/** Một lần đăng: bài nào, vào đâu, lúc nào (giây, 0 = đăng luôn) */
export interface PostJob {
  target: CampaignTarget;
  post: number;
  plan: number;
}

export function gapOf(d: ComposerDraftConfig): { min: number; max: number } {
  const loop = d.dispatchMode === 'recurring_campaign';
  const min = Math.max(0, Math.floor(Number(loop ? d.delayMinSec : d.nowDelayMinSec) || 0));
  const max = Math.max(min, Math.floor(Number(loop ? d.delayMaxSec : d.nowDelayMaxSec) || 0));
  return { min, max };
}

/** Còn thiếu gì thì chưa đăng được, rỗng = đủ */
export function unitProblem(u: PostUnit, premium: boolean): string {
  const d = u.draft;
  const who = u.account ? `${u.nick}: ` : '';
  if (!u.posts.length) return `${who}Bài chưa có nội dung.`;
  for (const [i, p] of u.posts.entries()) {
    const long = sentLength(p.html);
    const limit = getTelegramCharLimit(p.attachments.length > 0, premium);
    if (long > limit) {
      const name = u.posts.length > 1 ? `Bài ${i + 1}` : 'Bài';
      return `${who}${name} dài ${long} ký tự, Telegram chỉ cho ${limit}.`;
    }
  }
  if (d.dispatchMode === 'recurring_campaign') {
    const byDay = d.recurringType === 'daily' || d.recurringType === 'weekly';
    if (byDay && !getDraftRecurringEffectiveTimeSlots(d).length) return `${who}Chọn giờ đăng.`;
    if (d.recurringType === 'weekly' && !d.daysOfWeek.length)
      return `${who}Chọn ít nhất một thứ trong tuần.`;
    return '';
  }
  if (d.dispatchMode === 'native_schedule' && d.nativeSubMode === 'batch') {
    const { slots, truncated } = generateNativeBatchSlotsForDraft(d);
    if (!slots.length) return `${who}Các giờ hẹn đều đã qua, chọn giờ khác.`;
    if (slots.length > 100 || truncated)
      return `${who}Mỗi nhóm chỉ hẹn được 100 bài, bớt giờ hoặc bớt ngày.`;
  } else if (d.dispatchMode === 'native_schedule') {
    const at = new Date(d.nativeDateTime).getTime();
    if (!Number.isFinite(at)) return `${who}Chọn ngày giờ đăng.`;
    if (at <= Date.now() + 60_000) return `${who}Giờ hẹn đã qua, chọn giờ khác.`;
  }
  return '';
}

const turnOf = (n: number, count: number, random: boolean): number =>
  count < 2 ? 0 : random ? Math.floor(Math.random() * count) : n % count;

/** Chia bài cho từng nhóm. Bài hẹn thì các nhóm của cùng một nick cách nhau một khoảng nghỉ. */
export function jobsOf(u: PostUnit): PostJob[] {
  const d = u.draft;
  const random = d.scriptRotationMode === 'random';
  const { min, max } = gapOf(d);
  const soonest = Math.ceil(Date.now() / 1000) + 60;
  const spread = (base: number, jitterMin: number, postOf: (i: number) => number): PostJob[] => {
    const next = new Map<string, number>();
    return u.targets.map((target, i) => {
      const rest = next.get(target.accountId) || 0;
      next.set(target.accountId, rest + min + Math.random() * (max - min));
      const shift = jitterMin ? (Math.random() * 2 - 1) * jitterMin * 60 : 0;
      return {
        target,
        post: postOf(i),
        plan: Math.max(soonest, Math.round(base / 1000 + shift + rest)),
      };
    });
  };
  if (d.dispatchMode === 'now') {
    return u.targets.map((target, i) => ({
      target,
      post: turnOf(i, u.posts.length, random),
      plan: 0,
    }));
  }
  if (d.nativeSubMode === 'single') {
    return spread(new Date(d.nativeDateTime).getTime(), 0, (i) =>
      turnOf(i, u.posts.length, random)
    );
  }
  return generateNativeBatchSlotsForDraft(d).slots.flatMap((slot, n) => {
    const post = turnOf(n, u.posts.length, random);
    return spread(slot.dateMs, Math.max(0, Number(d.batchJitterMin) || 0), () => post);
  });
}

/** Đăng hết khoảng mấy giờ. Các nick chạy cùng lúc nên tính theo nick nhiều nhóm nhất */
export function finishOf(units: PostUnit[], now: number): number {
  let end = 0;
  for (const u of units) {
    const per = new Map<string, number>();
    for (const t of u.targets) per.set(t.accountId, (per.get(t.accountId) || 0) + 1);
    const { min, max } = gapOf(u.draft);
    const long = (Math.max(0, ...per.values()) - 1) * ((min + max) / 2) * 1000;
    const start =
      u.draft.dispatchMode === 'now' ? now : new Date(u.draft.nativeDateTime).getTime() || now;
    end = Math.max(end, start + Math.max(0, long));
  }
  return end;
}

type CampaignInput = Omit<ScheduledCampaignDoc, 'id' | 'createdAt' | 'updatedAt'>;
/** Lịch lặp do điện thoại tự chạy, null = không còn lượt nào trong khoảng ngày đã chọn */
export function campaignOf(u: PostUnit): CampaignInput | null {
  const d = u.draft;
  const byDay = d.recurringType === 'daily' || d.recurringType === 'weekly';
  const once = d.recurringType === 'once_multi';
  const slots = byDay ? getDraftRecurringEffectiveTimeSlots(d) : undefined;
  const timeOfDay = byDay
    ? slots?.[0] || d.timeOfDay
    : d.recurringType === 'interval'
      ? d.recurringIntervalStartTime || undefined
      : undefined;
  const intervalMinutes = getDraftRecurringIntervalMinutes(d);
  const startDate = once ? null : d.recurringStartDate || null;
  const endDate = once ? null : d.recurringEndDate || null;
  const nextRunAt = computeClientNextRunAt({
    mode: d.recurringType,
    onceDateTimeIso: d.onceMultiDateTime,
    timeOfDay,
    timeSlots: slots,
    daysOfWeek: d.daysOfWeek,
    intervalMinutes,
    startDate,
    endDate,
  });
  if (nextRunAt === null) return null;
  const [first] = u.posts;
  const { min, max } = gapOf(d);
  return {
    name: d.campaignName.trim(),
    mode: d.recurringType,
    enabled: true,
    html: first.html,
    attachments: first.attachments,
    linkPreview: first.linkPreview,
    silent: first.silent,
    invertMedia: first.invertMedia,
    ...(u.posts.length > 1
      ? {
          scriptPosts: u.posts.map((p) => cloneScriptPost(p)),
          scriptRotationMode: d.scriptRotationMode,
          scriptNextIndex: 0,
        }
      : {}),
    targets: u.targets,
    ...(timeOfDay ? { timeOfDay } : {}),
    ...(slots?.length ? { timeSlots: slots } : {}),
    daysOfWeek: d.daysOfWeek,
    intervalMinutes,
    startDate,
    endDate,
    timezone: 'Asia/Ho_Chi_Minh',
    delayMinSec: Math.max(2, min),
    delayMaxSec: Math.max(2, min, max),
    nextRunAt,
  };
}

export interface HereProgress {
  done: number;
  total: number;
  failed: number;
  next: string;
}
/** Điện thoại còn bản cũ thì web tự đăng lần lượt, phải để trang mở tới khi xong */
export async function postFromHere(
  u: PostUnit,
  jobs: PostJob[],
  step: (p: HereProgress) => void,
  stopped: () => boolean
): Promise<string[]> {
  const { min, max } = gapOf(u.draft);
  const errors: string[] = [];
  for (const [i, { target, post, plan }] of jobs.entries()) {
    if (stopped()) break;
    step({ done: i, total: jobs.length, failed: errors.length, next: target.chatTitle });
    const p = u.posts[post];
    try {
      await dispatchWorkerCommand(
        'send_post',
        {
          chatId: target.chatId,
          chatTitle: target.chatTitle,
          html: p.html,
          attachments: p.attachments,
          linkPreview: p.linkPreview,
          silent: p.silent,
          invertMedia: p.invertMedia,
          topMsgId: target.topMsgId ?? null,
          scheduleDate: plan || null,
          scheduleRepeatPeriod: plan ? u.draft.nativeRepeatSec || null : null,
        },
        target.accountId
      );
    } catch (err) {
      errors.push(`${target.chatTitle}: ${(err as Error).message}`);
    }
    if (i === jobs.length - 1) break;
    const until = Date.now() + (plan ? 0.85 : min + Math.random() * (max - min)) * 1000;
    while (Date.now() < until && !stopped()) await new Promise((r) => setTimeout(r, 250));
  }
  return errors;
}
