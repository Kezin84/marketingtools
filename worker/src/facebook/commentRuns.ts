import crypto from 'node:crypto';
import path from 'node:path';
import { readEncrypted, wait, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { expandSpin, longestSpin } from '../utils/spintax';
import { uploadCommentFile } from './commentMedia';
import { getPersonalRecord, listPersonalRecords } from './facebookPersonalStore';
import { resolveUpload, type UploadedFile } from './facebookService';
import { getFacebookState } from './facebookStore';
import {
  APP_REACTIONS,
  cleanPostUrl,
  commentTiming,
  createComment,
  exclusive,
  isNickBusy,
  noteReacted,
  noteSent,
  pickStory,
  reactFeedback,
  reactedTodayCount,
  reactedTodayTimes,
  sentTodayCount,
  sentTodayTimes,
  tooManyReacted,
  tooManySent,
  type ReactionKind,
} from './personalComments';
import { openAsPage } from './personalGroups';
import { openPage, openSession, UnsureError } from './personalWeb';

/**
 * Bình luận dạo và thả cảm xúc theo danh sách link bài viết, bằng nick cá nhân hoặc Trang.
 * Đồng thời xuất các hàm gửi, sổ nghỉ, lịch sử dùng chung với luồng Chọn nhóm (groupRoams.ts).
 */

export type InteractMode = 'comment' | 'react' | 'both';

export interface ReadLinkItem {
  inputUrl: string;
  url: string;
  ok: boolean;
  error: string;
  storyId: string;
  feedbackId: string;
  groupId: string;
  placeName: string;
  authorName: string;
  snippet: string;
  createdAt: number;
}

export interface ReadLinksJob {
  id: string;
  nickId: string;
  state: 'running' | 'done' | 'failed';
  total: number;
  done: number;
  merged: number;
  items: ReadLinkItem[];
  error: string;
  createdAt: number;
}

export interface CommentPost {
  id: string;
  url: string;
  feedbackId: string;
  groupId: string;
  placeName: string;
  authorName: string;
  snippet: string;
  createdAt: number;
}

export interface CommentLine {
  text: string;
  file: UploadedFile | null;
  /** Rỗng hoặc bỏ qua = mọi tài khoản đều dùng; có phần tử = chỉ các tài khoản đó dùng */
  actors?: string[];
}

/** key = "nick:ID" hoặc "page:ID". via = nick dùng để bình luận thay Trang. */
export interface CommentActor {
  key: string;
  via: string;
  name: string;
}

type JobState = 'waiting' | 'sending' | 'sent' | 'failed';

export interface CommentJob {
  id: string;
  actor: string;
  post: number;
  line: number;
  /** Chữ đã expandSpin chốt ngay lúc tạo đợt */
  text: string;
  state: JobState;
  error: string;
  /** Mất liên lạc giữa chừng, không rõ đã gửi hay chưa */
  unsure: boolean;
  url: string;
  at: number;
  /** Cảm xúc đã thả thành công ở lượt này */
  reacted?: ReactionKind | '';
  /** Ghi chú thêm, ví dụ cảm xúc lỗi hoặc hết hạn mức nhưng bình luận vẫn gửi được */
  note?: string;
}

export interface CommentRun {
  id: string;
  name: string;
  posts: CommentPost[];
  lines: CommentLine[];
  actors: CommentActor[];
  jobs: CommentJob[];
  /** Đợt cũ không có trường này được hiểu là 'comment' */
  interact?: InteractMode;
  reactions?: ReactionKind[];
  reactPerDay?: number;
  minMin: number;
  maxMin: number;
  perDay: number;
  /** Giờ hẹn, 0 = bắt đầu luôn */
  startAt: number;
  begun: boolean;
  state: 'running' | 'paused' | 'done';
  reason: string;
  createdAt: number;
  finishedAt: number;
  stopped: Record<string, string>;
  strikes: Record<string, number>;
  /** Hết phần trong ngày: nghỉ tới lúc này */
  resting: Record<string, number>;
}

export type CommentRunAction = 'pause' | 'resume' | 'retry' | 'stop' | 'delete';

export interface NewCommentRun {
  /** Mã do web đặt, bấm lại lúc mạng chập chờn cũng không tạo hai đợt */
  id: string;
  posts: CommentPost[];
  lines: CommentLine[];
  actors: CommentActor[];
  jobs: Array<{ actor: string; post: number; line?: number }>;
  interact?: InteractMode;
  reactions?: ReactionKind[];
  reactPerDay?: number;
  minMin: number;
  maxMin: number;
  perDay: number;
  startAt: number;
}

const MAX_LINKS = 50;
const MAX_POSTS = 200;
const MAX_LINES = 50;
const MAX_LINE_ACTORS = 30;
const MAX_ACTORS = 30;
const MAX_JOBS = 1_000;
const MAX_TEXT = 2_000;
const MAX_PHOTO_MB = 10;
const MAX_OPEN = 20;
const MAX_KEPT = 50;
const MAX_READ_JOBS = 20;
const READ_JOB_TTL_MS = 30 * 60_000;
const DEFAULT_MIN_GAP = 5;
const DEFAULT_MAX_GAP = 15;
const MIN_GAP = 2;
const MAX_GAP = 720;
const DEFAULT_PER_DAY = 15;
const MAX_PER_DAY = 30;
export const DEFAULT_REACT_PER_DAY = 20;
export const MAX_REACT_PER_DAY = 20;
const MAX_STRIKES = 3;
const DAY_MS = 24 * 60 * 60_000;
const MAX_AHEAD_MS = 60 * DAY_MS;
const AUTHOR_KEEP_MS = 30 * DAY_MS;
/** Bài đã bình luận quá nửa năm thì thôi nhớ */
const HISTORY_KEEP_MS = 180 * DAY_MS;
const PRUNE_EVERY_MS = 60 * 60_000;
/** Điện thoại tắt lúc tới giờ, bật lại trễ hơn 1 giờ thì tạm dừng chờ người dùng */
const LATE_MS = 60 * 60_000;

export const commentRunTiming = {
  tickMs: 2_000,
  minuteMs: 60_000,
  restMs: 1_500,
  reactGapMs: 3_000,
};

interface Saved {
  runs: CommentRun[];
  /** Lúc sớm nhất nick hoặc Trang được tương tác tiếp, tính chung cho cả hai luồng */
  nextAt: Record<string, number>;
  /** Lịch sử bình luận (hoặc không rõ kết quả): "actor::postKey" -> giờ gửi */
  history: Record<string, number>;
  /** Lịch sử thả cảm xúc tách riêng: "actor::postKey" -> giờ thả */
  reactHistory?: Record<string, number>;
  /** Người đăng đã được bình luận gần đây: "id:..." hoặc "n:..." -> giờ gửi */
  authors?: Record<string, number>;
}

const filePath = path.join(env.dataDir, 'facebook-comment-runs.enc');
let saved: Saved | null = null;
let timer: NodeJS.Timeout | null = null;
const busy = new Set<string>();
const busyNicks = new Set<string>();
const readJobs = new Map<string, ReadLinksJob>();

function load(): Saved {
  if (!saved) {
    const raw = readEncrypted<Saved>(filePath);
    saved = raw
      ? {
          runs: (raw.runs || []).map((r) => ({
            ...r,
            stopped: r.stopped || {},
            strikes: r.strikes || {},
            resting: r.resting || {},
          })),
          nextAt: raw.nextAt || {},
          history: raw.history || {},
          reactHistory: raw.reactHistory || {},
          authors: raw.authors || {},
        }
      : { runs: [], nextAt: {}, history: {}, reactHistory: {}, authors: {} };
  }
  return saved;
}

/** Đổi mỗi khi lịch sử thay đổi, web gửi lại số này thì khỏi phải trả cả danh sách dài */
let historyRev = Date.now();
let prunedAt = 0;

function pruneHistory(s: Saved): void {
  const now = Date.now();
  if (now - prunedAt < PRUNE_EVERY_MS) return;
  prunedAt = now;
  for (const book of [s.history, s.reactHistory || {}]) {
    for (const [k, at] of Object.entries(book)) {
      if (now - at < HISTORY_KEEP_MS) continue;
      delete book[k];
      historyRev++;
    }
  }
}

function save(): void {
  const s = load();
  pruneHistory(s);
  const done = s.runs.filter((r) => r.state === 'done').sort((a, b) => b.finishedAt - a.finishedAt);
  const old = new Set(done.slice(MAX_KEPT));
  if (old.size) s.runs = s.runs.filter((r) => !old.has(r));
  if (s.authors) {
    const cutoff = Date.now() - AUTHOR_KEEP_MS;
    for (const [k, at] of Object.entries(s.authors)) {
      if (at < cutoff) delete s.authors[k];
    }
  }
  writeEncrypted(filePath, s);
}

export const saveSharedState = (): void => save();

function find(id: string): CommentRun {
  const r = load().runs.find((x) => x.id === id);
  if (!r) throw new Error('Không tìm thấy đợt bình luận này');
  return r;
}

const actorOf = (r: CommentRun, key: string): CommentActor => r.actors.find((a) => a.key === key)!;
export const nickIdOf = (a: CommentActor): string =>
  a.key.startsWith('page:') ? a.via : a.key.slice(5);
const count = (r: CommentRun, state: JobState): number =>
  r.jobs.filter((j) => j.state === state).length;

export const modeOf = (r: Pick<CommentRun, 'interact'>): InteractMode =>
  r.interact === 'react' || r.interact === 'both' ? r.interact : 'comment';

export function cleanReactions(raw: unknown): ReactionKind[] {
  const arr = Array.isArray(raw) ? raw : [];
  const valid = [
    ...new Set(arr.filter((x): x is ReactionKind => APP_REACTIONS.includes(x as ReactionKind))),
  ];
  return valid.length ? valid : ['like', 'love'];
}

const reactionsOf = (r: Pick<CommentRun, 'reactions'>): ReactionKind[] =>
  cleanReactions(r.reactions);
const reactPerDayOf = (r: Pick<CommentRun, 'reactPerDay'>): number =>
  Math.min(
    MAX_REACT_PER_DAY,
    Math.max(1, Math.round(Number(r.reactPerDay) || DEFAULT_REACT_PER_DAY))
  );

/** Bỏ dấu và đưa về chữ thường để so từ khoá và tên người đăng */
export const foldText = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

/** Khoá nhận diện một bài viết để tránh trùng */
export function postKeys(p: Pick<CommentPost, 'id' | 'feedbackId' | 'url'>): string[] {
  const keys: string[] = [];
  if (p.id) keys.push(`s:${p.id}`);
  if (p.feedbackId) keys.push(`f:${p.feedbackId}`);
  if (!keys.length && p.url) keys.push(`u:${p.url}`);
  return keys;
}

export function hasCommented(
  actor: string,
  p: Pick<CommentPost, 'id' | 'feedbackId' | 'url'>
): boolean {
  const h = load().history;
  return postKeys(p).some((k) => Boolean(h[`${actor}::${k}`]));
}

export function markCommented(
  actor: string,
  p: Pick<CommentPost, 'id' | 'feedbackId' | 'url'>
): void {
  const h = load().history;
  const now = Date.now();
  historyRev++;
  for (const k of postKeys(p)) h[`${actor}::${k}`] = now;
}

export function hasReacted(
  actor: string,
  p: Pick<CommentPost, 'id' | 'feedbackId' | 'url'>
): boolean {
  const h = load().reactHistory || {};
  return postKeys(p).some((k) => Boolean(h[`${actor}::${k}`]));
}

export function markReacted(
  actor: string,
  p: Pick<CommentPost, 'id' | 'feedbackId' | 'url'>
): void {
  const s = load();
  const h = (s.reactHistory ??= {});
  const now = Date.now();
  historyRev++;
  for (const k of postKeys(p)) h[`${actor}::${k}`] = now;
}

/** Đã có bất kỳ tài khoản nào trong app bình luận bài này chưa */
export function hasAnyCommented(p: Pick<CommentPost, 'id' | 'feedbackId' | 'url'>): boolean {
  const keys = postKeys(p);
  if (!keys.length) return false;
  const suffixes = keys.map((k) => `::${k}`);
  return Object.keys(load().history).some((entry) => suffixes.some((sfx) => entry.endsWith(sfx)));
}

function authorKeys(authorId: string, authorName: string): string[] {
  const out: string[] = [];
  if (authorId.trim()) out.push(`id:${authorId.trim()}`);
  const folded = foldText(authorName).trim();
  if (folded) out.push(`n:${folded}`);
  return out;
}

export function markAuthor(authorId: string, authorName: string, now = Date.now()): void {
  const s = load();
  const map = (s.authors ??= {});
  for (const k of authorKeys(authorId, authorName)) map[k] = now;
}

export function authorRecent(
  authorId: string,
  authorName: string,
  days = 7,
  now = Date.now()
): boolean {
  const map = load().authors || {};
  const windowMs = days * DAY_MS;
  return authorKeys(authorId, authorName).some((k) => {
    const at = map[k];
    return Boolean(at && now - at < windowMs);
  });
}

export const getActorNextAt = (actorKey: string): number => load().nextAt[actorKey] || 0;
export function setActorNextAt(actorKey: string, at: number): void {
  const s = load();
  s.nextAt[actorKey] = Math.max(s.nextAt[actorKey] || 0, at);
}

/** Giờ nghỉ dùng chung cho cả nick gốc lẫn các Trang chạy qua nick đó (giữa cả hai luồng) */
export function getNickNextAt(actor: CommentActor): number {
  const s = load();
  const nickKey = `nick:${nickIdOf(actor)}`;
  return Math.max(s.nextAt[actor.key] || 0, s.nextAt[nickKey] || 0);
}

export function setNickNextAt(actor: CommentActor, at: number): void {
  const s = load();
  const nickKey = `nick:${nickIdOf(actor)}`;
  s.nextAt[actor.key] = Math.max(s.nextAt[actor.key] || 0, at);
  s.nextAt[nickKey] = Math.max(s.nextAt[nickKey] || 0, at);
}

/** Giữ chỗ theo nick thật giữa hai luồng để Dán link và Chọn nhóm không chạy cùng lúc trên một nick */
export const isRoamNickBusy = (nickId: string): boolean =>
  busyNicks.has(nickId) || isNickBusy(nickId);

export function claimRoamNick(nickId: string): boolean {
  if (isRoamNickBusy(nickId)) return false;
  busyNicks.add(nickId);
  return true;
}

export function releaseRoamNick(nickId: string): void {
  busyNicks.delete(nickId);
}

/** 0 = nick còn gửi được bình luận trong 24 giờ qua, khác 0 = phải chờ tới lúc đó */
export function dayFreeAt(nickId: string, perDay: number): number {
  const cap = Math.min(MAX_PER_DAY, Math.max(1, Math.round(Number(perDay) || DEFAULT_PER_DAY)));
  const times = sentTodayTimes(nickId);
  if (tooManySent(nickId)) return (times[0] || Date.now()) + DAY_MS;
  if (times.length < cap) return 0;
  return times[times.length - cap] + DAY_MS;
}

/** 0 = nick còn thả được cảm xúc trong 24 giờ qua, khác 0 = phải chờ tới lúc đó */
export function reactFreeAt(nickId: string, reactPerDay: number): number {
  const cap = Math.min(
    MAX_REACT_PER_DAY,
    Math.max(1, Math.round(Number(reactPerDay) || DEFAULT_REACT_PER_DAY))
  );
  const times = reactedTodayTimes(nickId);
  if (tooManyReacted(nickId)) return (times[0] || Date.now()) + DAY_MS;
  if (times.length < cap) return 0;
  return times[times.length - cap] + DAY_MS;
}

/** 0 = nick đủ hạn mức để chạy việc đã chọn, khác 0 = phải chờ tới lúc đó */
export function interactFreeAt(
  nickId: string,
  interact: InteractMode,
  perDay: number,
  reactPerDay: number
): number {
  if (interact === 'react') return reactFreeAt(nickId, reactPerDay);
  // Cả hai: hết cảm xúc vẫn bình luận được, chỉ nghỉ khi hết hạn mức bình luận
  return dayFreeAt(nickId, perDay);
}

/** Lỗi của cả nick chứ không riêng bài nào: chạy tiếp chỉ làm nặng thêm */
export const NICK_TROUBLE =
  /tạm chặn|xác minh|đăng xuất|đăng nhập|cookie|mã phiên|không chuyển sang Trang|hồ sơ của Trang|đã đổi trang web|không còn trong/i;

// ---- Hàm gửi chung cho cả Dán link và Chọn nhóm ----

export class DailyLimitError extends Error {
  constructor(public readonly freeAt: number) {
    super('Đã đủ giới hạn tương tác trong 24 giờ qua');
  }
}

export class AlreadyDoneError extends Error {}

export interface InteractRequest {
  actor: CommentActor;
  post: Pick<CommentPost, 'id' | 'url' | 'feedbackId' | 'groupId' | 'authorName'> & {
    authorId?: string;
  };
  interact: InteractMode;
  text: string;
  file: UploadedFile | null;
  reactions: ReactionKind[];
  perDay: number;
  reactPerDay: number;
}

export interface InteractOutcome {
  url: string;
  commented: boolean;
  reacted: ReactionKind | '';
  note: string;
}

/**
 * Mở lại bài bằng đúng tài khoản, rồi thả cảm xúc và/hoặc bình luận trong exclusive(nick).
 * Dùng chung cho cả commentRuns.ts và groupRoams.ts để giữ đúng thứ tự, sổ đếm và lịch sử.
 */
export async function executeInteract(req: InteractRequest): Promise<InteractOutcome> {
  const nickId = nickIdOf(req.actor);
  const wantComment = req.interact === 'comment' || req.interact === 'both';
  const wantReact = req.interact === 'react' || req.interact === 'both';

  return exclusive(nickId, async () => {
    const freeAt = interactFreeAt(nickId, req.interact, req.perDay, req.reactPerDay);
    if (freeAt) throw new DailyLimitError(freeAt);

    const alreadyCommented = hasCommented(req.actor.key, req.post);
    const alreadyReacted = hasReacted(req.actor.key, req.post);
    if (req.interact === 'comment' && alreadyCommented) {
      throw new AlreadyDoneError('Tài khoản này đã bình luận bài này trước đó');
    }
    if (req.interact === 'react' && alreadyReacted) {
      throw new AlreadyDoneError('Tài khoản này đã thả cảm xúc bài này trước đó');
    }
    if (req.interact === 'both' && alreadyCommented) {
      throw new AlreadyDoneError('Tài khoản này đã bình luận bài này trước đó');
    }

    const nick = await openSession(nickId);
    await wait(commentRunTiming.restMs);
    // Mở lại bài bằng đúng tài khoản sẽ tương tác: bài đã xoá hoặc không xem được thì dừng ở đây
    const { rec, html } = req.actor.key.startsWith('page:')
      ? await openAsPage(nick, req.actor.key.slice(5), req.post.url)
      : { rec: nick, html: (await openPage(nickId, req.post.url)).html };
    const story = pickStory(html, rec.uid, req.post.id, req.post.url);
    const postRef = {
      id: story.id || req.post.id,
      feedbackId: story.feedbackId || req.post.feedbackId,
      url: req.post.url,
    };

    // So lại lịch sử theo mã bài thật vừa mở ra để chặn link đổi dạng trỏ cùng một bài
    const doneComment = alreadyCommented || hasCommented(req.actor.key, postRef);
    const doneReact = alreadyReacted || hasReacted(req.actor.key, postRef);
    if (wantComment && doneComment) {
      throw new AlreadyDoneError('Tài khoản này đã bình luận bài này trước đó');
    }
    if (req.interact === 'react' && doneReact) {
      throw new AlreadyDoneError('Tài khoản này đã thả cảm xúc bài này trước đó');
    }

    let reacted: ReactionKind | '' = '';
    let note = '';

    if (wantReact && !doneReact) {
      const rFree = reactFreeAt(nickId, req.reactPerDay);
      if (rFree) {
        if (req.interact === 'react') throw new DailyLimitError(rFree);
        note = 'Đã hết giới hạn cảm xúc hôm nay nên chỉ bình luận';
      } else {
        const pool = cleanReactions(req.reactions);
        const chosen = pool[Math.floor(Math.random() * pool.length)]!;
        await wait(commentRunTiming.restMs);
        // Ghi sổ cảm xúc TRƯỚC khi gửi
        noteReacted(nickId);
        try {
          await reactFeedback(rec, { feedbackId: story.feedbackId, reaction: chosen });
          reacted = chosen;
          markReacted(req.actor.key, req.post);
          markReacted(req.actor.key, postRef);
          save();
        } catch (err) {
          const msg = (err as Error).message;
          const unsure = err instanceof UnsureError;
          if (unsure) {
            markReacted(req.actor.key, req.post);
            markReacted(req.actor.key, postRef);
            save();
          }
          // Lỗi nick thì dừng ngay kể cả khi đang ở chế độ Cả hai
          if (req.interact === 'react' || (!unsure && NICK_TROUBLE.test(msg))) throw err;
          note = `Chưa thả được cảm xúc: ${msg}`;
        }
      }
    } else if (wantReact && doneReact && req.interact === 'both') {
      note = 'Bài này đã thả cảm xúc trước đó nên chỉ bình luận';
    }

    if (!wantComment) {
      return { url: req.post.url, commented: false, reacted, note };
    }

    if (reacted) await wait(commentRunTiming.reactGapMs);

    const mediaId = req.file ? await uploadCommentFile(rec, story.feedbackId, req.file) : '';
    await wait(commentRunTiming.restMs);
    // Ghi sổ bình luận TRƯỚC khi gửi để lần gửi không rõ kết quả vẫn được tính
    noteSent(nickId);
    try {
      const url = await createComment(rec, {
        feedbackId: story.feedbackId,
        groupId: story.groupId || req.post.groupId,
        text: req.text,
        mediaId,
      });
      markCommented(req.actor.key, req.post);
      markCommented(req.actor.key, postRef);
      markAuthor(
        story.owner || req.post.authorId || '',
        story.ownerName || req.post.authorName || ''
      );
      save();
      return { url, commented: true, reacted, note };
    } catch (err) {
      if (err instanceof UnsureError) {
        markCommented(req.actor.key, req.post);
        markCommented(req.actor.key, postRef);
        save();
      }
      throw err;
    }
  });
}

// ---- Đọc danh sách link (chạy nền, trả tiến độ dần) ----

function safeCleanUrl(raw: string): string {
  try {
    return cleanPostUrl(raw);
  } catch {
    return '';
  }
}

const failedReadItem = (inputUrl: string, url: string, error: string): ReadLinkItem => ({
  inputUrl,
  url,
  ok: false,
  error,
  storyId: '',
  feedbackId: '',
  groupId: '',
  placeName: '',
  authorName: '',
  snippet: '',
  createdAt: 0,
});

function pruneReadJobs(): void {
  const cutoff = Date.now() - READ_JOB_TTL_MS;
  for (const [id, job] of readJobs) {
    if (job.state !== 'running' && job.createdAt < cutoff) readJobs.delete(id);
  }
  while (readJobs.size > MAX_READ_JOBS) {
    const oldest = [...readJobs.values()]
      .filter((j) => j.state !== 'running')
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!oldest) break;
    readJobs.delete(oldest.id);
  }
}

interface QueuedLink {
  inputUrl: string;
  cleanUrl: string;
  preError: string;
}

async function runReadLinks(job: ReadLinksJob, queue: QueuedLink[]): Promise<void> {
  if (queue.every((q) => q.preError)) {
    for (const q of queue) {
      job.items.push(failedReadItem(q.inputUrl, '', q.preError));
      job.done++;
    }
    job.state = 'done';
    return;
  }
  try {
    await exclusive(job.nickId, async () => {
      const rec = getPersonalRecord(job.nickId);
      if (!rec?.cookie) throw new Error('Nick này chưa có cookie');
      const seenPosts = new Set<string>();
      let fetched = 0;
      for (const entry of queue) {
        if (entry.preError) {
          job.items.push(failedReadItem(entry.inputUrl, '', entry.preError));
          job.done++;
          continue;
        }
        if (fetched > 0) {
          const gap =
            commentTiming.minGap + Math.random() * (commentTiming.maxGap - commentTiming.minGap);
          await wait(gap);
        }
        fetched++;
        try {
          const { html, finalUrl } = await openPage(job.nickId, entry.cleanUrl);
          const story = pickStory(html, rec.uid, '', finalUrl);
          const link = story.url || safeCleanUrl(finalUrl) || entry.cleanUrl;
          const ids = [
            story.id ? `s:${story.id}` : '',
            story.feedbackId ? `f:${story.feedbackId}` : '',
          ].filter(Boolean);
          if (ids.some((k) => seenPosts.has(k))) {
            job.merged++;
            job.done++;
            continue;
          }
          for (const k of ids) seenPosts.add(k);
          const inGroup = Boolean(story.groupId) || link.includes('/groups/');
          const page = getFacebookState().pages.find(
            (p) => p.id === story.owner || p.profileId === story.owner
          );
          const owner = listPersonalRecords().find((r) => r.uid === story.owner);
          const placeName = inGroup
            ? story.groupName || 'Nhóm Facebook'
            : page?.name || story.ownerName || owner?.name || 'Bài trên Facebook';
          const authorName = story.ownerName || page?.name || owner?.name || '';
          job.items.push({
            inputUrl: entry.inputUrl,
            url: link,
            ok: true,
            error: '',
            storyId: story.id,
            feedbackId: story.feedbackId,
            groupId: story.groupId,
            placeName,
            authorName,
            snippet: story.text.replace(/\s+/g, ' ').trim().slice(0, 280),
            createdAt: story.createdAt,
          });
          job.done++;
        } catch (err) {
          const message = (err as Error).message;
          if (NICK_TROUBLE.test(message)) {
            job.error = message;
            job.state = 'failed';
            return;
          }
          job.items.push(failedReadItem(entry.inputUrl, entry.cleanUrl, message));
          job.done++;
        }
      }
      job.state = 'done';
    });
  } catch (err) {
    job.error = (err as Error).message;
    job.state = 'failed';
  }
}

const snapReadJob = (job: ReadLinksJob): ReadLinksJob => ({ ...job, items: [...job.items] });

export function startReadLinks(nickId: string, rawUrls: string[]): ReadLinksJob {
  const rec = getPersonalRecord(nickId);
  if (!rec?.cookie) throw new Error('Hãy chọn một nick có cookie để đọc link bài');
  if (isNickBusy(nickId)) throw new Error('Nick này đang đọc hoặc gửi bình luận, chờ một chút');
  const rawList = rawUrls.map((u) => u.trim()).filter(Boolean);
  if (!rawList.length) throw new Error('Hãy dán ít nhất một link bài viết');
  if (rawList.length > MAX_LINKS) throw new Error(`Mỗi lần đọc tối đa ${MAX_LINKS} link`);

  const seenUrl = new Set<string>();
  const seenRaw = new Set<string>();
  const queue: QueuedLink[] = [];
  let merged = 0;
  for (const raw of rawList) {
    try {
      const cleaned = cleanPostUrl(raw);
      if (seenUrl.has(cleaned)) {
        merged++;
        continue;
      }
      seenUrl.add(cleaned);
      queue.push({ inputUrl: raw, cleanUrl: cleaned, preError: '' });
    } catch (err) {
      if (seenRaw.has(raw)) {
        merged++;
        continue;
      }
      seenRaw.add(raw);
      queue.push({ inputUrl: raw, cleanUrl: '', preError: (err as Error).message });
    }
  }

  pruneReadJobs();
  const job: ReadLinksJob = {
    id: crypto.randomUUID(),
    nickId,
    state: 'running',
    total: queue.length,
    done: 0,
    merged,
    items: [],
    error: '',
    createdAt: Date.now(),
  };
  readJobs.set(job.id, job);
  void runReadLinks(job, queue);
  return snapReadJob(job);
}

export function getReadLinksJob(id: string): ReadLinksJob {
  const job = readJobs.get(id);
  if (!job) throw new Error('Không tìm thấy phiên đọc link này');
  return snapReadJob(job);
}

// ---- Xem danh sách và chi tiết ----

function toView(r: CommentRun) {
  const { posts, lines, jobs, strikes: _strikes, resting, ...rest } = r;
  const next = r.actors
    .filter(
      (a) => !r.stopped[a.key] && jobs.some((j) => j.actor === a.key && j.state === 'waiting')
    )
    .map((a) => Math.max(getNickNextAt(a), resting[a.key] || 0));
  const nextAt = next.length ? Math.min(...next) : 0;
  return {
    ...rest,
    interact: modeOf(r),
    reactions: reactionsOf(r),
    reactPerDay: reactPerDayOf(r),
    nextAt: r.state === 'running' && nextAt > Date.now() ? nextAt : 0,
    postCount: posts.length,
    lineCount: lines.length,
    count: {
      total: jobs.length,
      waiting: count(r, 'waiting') + count(r, 'sending'),
      sent: count(r, 'sent'),
      failed: count(r, 'failed'),
    },
  };
}

/** Làm sạch danh sách mã tài khoản gắn vào một câu: chuỗi hợp lệ, tối đa 30, bỏ trùng */
export function cleanLineActors(raw?: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const key = String(item ?? '')
      .trim()
      .slice(0, 100);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= MAX_LINE_ACTORS) break;
  }
  return out;
}

/** Quy tắc chọn câu: tài khoản có câu riêng thì chỉ dùng câu riêng, không có thì dùng câu chung */
export function lineIndicesForActor(
  lines: ReadonlyArray<{ actors?: readonly string[] }>,
  actorKey: string
): number[] {
  const own: number[] = [];
  const shared: number[] = [];
  lines.forEach((l, i) => {
    const who = l.actors;
    if (!who?.length) shared.push(i);
    else if (who.includes(actorKey)) own.push(i);
  });
  return own.length ? own : shared;
}

export function listCommentRuns(knownRev = '') {
  const s = load();
  const today: Record<string, number> = {};
  const reactToday: Record<string, number> = {};
  for (const rec of listPersonalRecords()) {
    today[rec.id] = sentTodayCount(rec.id);
    reactToday[rec.id] = reactedTodayCount(rec.id);
  }
  return {
    runs: [...s.runs].sort((a, b) => b.createdAt - a.createdAt).map(toView),
    today,
    reactToday,
    historyRev: String(historyRev),
    ...(knownRev === String(historyRev)
      ? {}
      : {
          history: Object.keys(s.history),
          reactHistory: Object.keys(s.reactHistory || {}),
        }),
    lineActors: true,
  };
}

export function readCommentRun(id: string) {
  const r = find(id);
  return { ...toView(r), posts: r.posts, lines: r.lines, jobs: r.jobs };
}

// ---- Tạo đợt bình luận ----

const between = (v: number, min: number, max: number, fallback: number): number =>
  Math.min(max, Math.max(min, Math.round(Number.isFinite(v) ? v : fallback)));

export async function checkLine(line: CommentLine, i: number): Promise<void> {
  const label = `Câu ${i + 1}`;
  if (!line.text.trim() && !line.file) throw new Error(`${label} chưa có nội dung`);
  if (longestSpin(line.text).length > MAX_TEXT)
    throw new Error(`${label} quá dài, tối đa ${MAX_TEXT} ký tự`);
  if (line.file) {
    if (!line.file.mimeType.startsWith('image/'))
      throw new Error(`${label}: bình luận dạo chỉ kèm được 1 ảnh`);
    await resolveUpload(line.file, MAX_PHOTO_MB);
  }
}

export function checkActor(a: CommentActor): void {
  const [kind, id] = [a.key.slice(0, 5), a.key.slice(5)];
  if (kind === 'page:') {
    if (!getFacebookState().pages.some((p) => p.id === id && p.enabled))
      throw new Error(`Trang ${a.name} chưa được bật trong SUPER SONAI`);
  } else if (kind !== 'nick:' || !getPersonalRecord(id)) {
    throw new Error('Có nick không còn trong SUPER SONAI');
  }
  const rec = getPersonalRecord(kind === 'page:' ? a.via : id);
  if (!rec?.cookie) {
    throw new Error(
      kind === 'page:'
        ? `Trang ${a.name} cần một nick quản lý đã có cookie mới tương tác được`
        : `${a.name} chưa có cookie nên không tương tác được`
    );
  }
}

export async function createCommentRun(input: NewCommentRun) {
  if (!/^[\w-]{8,64}$/.test(input.id)) throw new Error('Mã đợt bình luận không hợp lệ');
  const same = (): CommentRun | undefined => load().runs.find((r) => r.id === input.id);
  if (same()) return toView(same()!);

  const interact: InteractMode =
    input.interact === 'react' || input.interact === 'both' ? input.interact : 'comment';
  const reactions = cleanReactions(input.reactions);
  const reactPerDay = between(
    input.reactPerDay ?? DEFAULT_REACT_PER_DAY,
    1,
    MAX_REACT_PER_DAY,
    DEFAULT_REACT_PER_DAY
  );

  const { posts, actors } = input;
  const lines: CommentLine[] =
    interact === 'react'
      ? []
      : input.lines.map((l) => {
          const who = cleanLineActors(l.actors);
          return who.length
            ? { text: l.text, file: l.file, actors: who }
            : { text: l.text, file: l.file };
        });
  if (!posts.length) throw new Error('Chưa có bài viết nào để tương tác');
  if (posts.length > MAX_POSTS) throw new Error(`Mỗi đợt tối đa ${MAX_POSTS} bài viết`);
  if (posts.some((p) => !p.feedbackId || !p.url.startsWith('https://')))
    throw new Error('Có bài viết thiếu thông tin đọc được từ Facebook');
  if (interact !== 'react' && !lines.length) throw new Error('Hãy viết ít nhất một câu bình luận');
  if (lines.length > MAX_LINES) throw new Error(`Mỗi đợt tối đa ${MAX_LINES} câu bình luận`);
  if (!actors.length) throw new Error('Hãy chọn ít nhất một nick hoặc Trang');
  if (actors.length > MAX_ACTORS) throw new Error(`Mỗi đợt chọn tối đa ${MAX_ACTORS} tài khoản`);
  if (!input.jobs.length) throw new Error('Chưa có lượt tương tác nào');
  if (input.jobs.length > MAX_JOBS)
    throw new Error(`Mỗi đợt tối đa ${MAX_JOBS} lượt, bớt bài hoặc bớt tài khoản`);

  for (const a of actors) checkActor(a);
  const pools = new Map<string, number[]>();
  if (interact !== 'react') {
    for (const a of actors) {
      const pool = lineIndicesForActor(lines, a.key);
      if (!pool.length) throw new Error(`${a.name} chưa có câu bình luận nào`);
      pools.set(a.key, pool);
    }
  }
  for (const [i, l] of lines.entries()) await checkLine(l, i);
  // Trong lúc chờ kiểm tra tệp có thể đã có lệnh trùng mã chạy trước
  if (same()) return toView(same()!);

  const now = Date.now();
  if (input.startAt && input.startAt < now - 60_000) throw new Error('Giờ hẹn đã qua');
  if (input.startAt > now + MAX_AHEAD_MS) throw new Error('Chỉ hẹn trước được tối đa 60 ngày');
  const s = load();
  if (s.runs.filter((r) => r.state !== 'done').length >= MAX_OPEN)
    throw new Error(`Đang có ${MAX_OPEN} đợt chưa xong. Xoá bớt rồi thử lại.`);

  const seenInRun = new Set<string>();
  const actorCursor = new Map<string, number>();
  const jobs = input.jobs.map((j, i): CommentJob => {
    const post = posts[j.post];
    if (!actors.some((a) => a.key === j.actor) || !post)
      throw new Error('Lượt tương tác không hợp lệ');
    const keys = postKeys(post).map((k) => `${j.actor}::${k}`);
    if (keys.some((k) => seenInRun.has(k)))
      throw new Error('Mỗi nick hoặc Trang chỉ tương tác mỗi bài một lần');
    for (const k of keys) seenInRun.add(k);

    let lineIdx = -1;
    if (interact !== 'react') {
      const pool = pools.get(j.actor) || [];
      if (typeof j.line === 'number') {
        if (!Number.isInteger(j.line) || !pool.includes(j.line)) {
          throw new Error('Câu bình luận không khớp với tài khoản của lượt này');
        }
        lineIdx = j.line;
      } else {
        // Mỗi tài khoản bắt đầu lệch một câu để các nick không cùng gửi một câu
        const turn =
          actorCursor.get(j.actor) ??
          Math.max(
            0,
            actors.findIndex((a) => a.key === j.actor)
          );
        actorCursor.set(j.actor, turn + 1);
        lineIdx = pool[turn % pool.length]!;
      }
    }
    const text = lineIdx >= 0 ? expandSpin(lines[lineIdx].text).trim() : '';
    const duplicate =
      interact === 'react' ? hasReacted(j.actor, post) : hasCommented(j.actor, post);
    if (duplicate) {
      return {
        id: String(i),
        actor: j.actor,
        post: j.post,
        line: lineIdx,
        text,
        state: 'failed',
        error:
          interact === 'react'
            ? 'Tài khoản này đã thả cảm xúc bài này trước đó'
            : 'Tài khoản này đã bình luận bài này trước đó',
        unsure: false,
        url: '',
        at: now,
        reacted: '',
        note: '',
      };
    }
    return {
      id: String(i),
      actor: j.actor,
      post: j.post,
      line: lineIdx,
      text,
      state: 'waiting',
      error: '',
      unsure: false,
      url: '',
      at: 0,
      reacted: '',
      note: '',
    };
  });

  const minMin = between(input.minMin, MIN_GAP, MAX_GAP, DEFAULT_MIN_GAP);
  const maxMin = Math.max(minMin, between(input.maxMin, MIN_GAP, MAX_GAP, DEFAULT_MAX_GAP));
  const perDay = between(input.perDay, 1, MAX_PER_DAY, DEFAULT_PER_DAY);
  const verb = interact === 'react' ? 'Thả cảm xúc' : 'Bình luận dạo';
  const name =
    posts.length === 1
      ? `${verb} bài ở ${posts[0].placeName}`.slice(0, 80)
      : `${verb} ${posts.length} bài`;

  const run: CommentRun = {
    id: input.id,
    name,
    posts,
    lines,
    actors,
    jobs,
    interact,
    reactions,
    reactPerDay,
    minMin,
    maxMin,
    perDay,
    startAt: input.startAt > now ? input.startAt : 0,
    begun: false,
    state: 'running',
    reason: '',
    createdAt: now,
    finishedAt: 0,
    stopped: {},
    strikes: {},
    resting: {},
  };
  settle(run);
  s.runs = [...s.runs, run];
  save();
  tick();
  return toView(run);
}

// ---- Điều khiển ----

const restMs = (r: CommentRun): number => {
  const min = Math.max(MIN_GAP, Number(r.minMin) || MIN_GAP);
  const max = Math.max(min, Number(r.maxMin) || min);
  return Math.round((min + Math.random() * (max - min)) * commentRunTiming.minuteMs);
};

function isJobDuplicate(r: CommentRun, j: CommentJob): boolean {
  const post = r.posts[j.post];
  if (!post) return false;
  return modeOf(r) === 'react' ? hasReacted(j.actor, post) : hasCommented(j.actor, post);
}

export function controlCommentRun(id: string, action: CommentRunAction, job = '') {
  const r = find(id);
  const target = r.jobs.find((j) => j.id === job);
  const wake = { state: 'running', reason: '', stopped: {}, strikes: {}, resting: {} } as const;
  if (action === 'delete') {
    if (count(r, 'sending')) throw new Error('Đang gửi dở một lượt, chờ xong rồi xoá');
    load().runs = load().runs.filter((x) => x !== r);
  } else if (action === 'pause') {
    if (r.state === 'running') Object.assign(r, { state: 'paused', reason: '' });
  } else if (action === 'resume') {
    if (r.state === 'paused') Object.assign(r, { ...wake, begun: r.startAt <= Date.now() });
  } else if (action === 'stop') {
    r.jobs = r.jobs.filter((j) => j.state !== 'waiting');
    if (r.jobs.length) Object.assign(r, { state: 'done', finishedAt: Date.now(), reason: '' });
    else load().runs = load().runs.filter((x) => x !== r);
  } else if (action === 'retry') {
    if (job) {
      if (!target) throw new Error('Không tìm thấy lượt này');
      if (target.state !== 'failed') return listCommentRuns();
      if (target.unsure) {
        throw new Error('Lượt này chưa rõ đã gửi hay chưa nên không tự gửi lại để tránh trùng');
      }
      if (isJobDuplicate(r, target)) {
        throw new Error(
          modeOf(r) === 'react'
            ? 'Tài khoản này đã thả cảm xúc bài này trước đó'
            : 'Tài khoản này đã bình luận bài này trước đó'
        );
      }
      Object.assign(target, { state: 'waiting', error: '', unsure: false, note: '' });
      Object.assign(r, { ...wake, begun: true, finishedAt: 0 });
    } else {
      const again = r.jobs.filter(
        (j) => j.state === 'failed' && !j.unsure && !isJobDuplicate(r, j)
      );
      if (!again.length) return listCommentRuns();
      for (const j of again)
        Object.assign(j, { state: 'waiting', error: '', unsure: false, note: '' });
      Object.assign(r, { ...wake, begun: true, finishedAt: 0 });
    }
  }
  save();
  tick();
  return listCommentRuns();
}

// ---- Tự gửi ----

function notify(r: CommentRun, title: string, body: string, actor = r.actors[0]): void {
  void dispatchPushNotification({
    title,
    body,
    fcmTag: `fbroam_${r.id}`,
    conversationId: '',
    accountId: actor ? nickIdOf(actor) : '',
    accountNick: actor?.name || '',
    url: `/facebook/roam?run=${encodeURIComponent(r.id)}`,
  }).catch((err) => console.warn('[Bình luận dạo] Lỗi gửi thông báo:', (err as Error).message));
}

function pauseWith(r: CommentRun, reason: string, actor?: string, sendPush = true): void {
  Object.assign(r, { state: 'paused', reason });
  if (sendPush) {
    notify(
      r,
      'Đã tạm dừng bình luận dạo',
      `${r.name}: ${reason}`,
      actor ? actorOf(r, actor) : undefined
    );
  }
}

/** Hết lượt thì đóng đợt, còn lượt mà nick nào cũng đã dừng thì tạm dừng chờ người dùng */
function settle(r: CommentRun): void {
  if (r.state === 'done' || count(r, 'sending')) return;
  const left = r.jobs.filter((j) => j.state === 'waiting');
  if (!left.length) Object.assign(r, { state: 'done', reason: '', finishedAt: Date.now() });
  else if (r.state === 'running' && left.every((j) => r.stopped[j.actor])) {
    Object.assign(r, {
      state: 'paused',
      reason: `Còn ${left.length} lượt chưa gửi. ${r.stopped[left[0].actor]}`,
    });
  }
}

async function sendOne(r: CommentRun, j: CommentJob): Promise<void> {
  const post = r.posts[j.post];
  const interact = modeOf(r);
  if (isJobDuplicate(r, j)) {
    Object.assign(j, {
      state: 'failed',
      error:
        interact === 'react'
          ? 'Tài khoản này đã thả cảm xúc bài này trước đó'
          : 'Tài khoản này đã bình luận bài này trước đó',
      unsure: false,
      at: Date.now(),
    });
    settle(r);
    save();
    return;
  }

  Object.assign(j, { state: 'sending', at: Date.now(), error: '', note: '' });
  save();
  try {
    const res = await executeInteract({
      actor: actorOf(r, j.actor),
      post,
      interact,
      text: j.text,
      file: j.line >= 0 ? r.lines[j.line]?.file || null : null,
      reactions: reactionsOf(r),
      perDay: r.perDay,
      reactPerDay: reactPerDayOf(r),
    });
    Object.assign(j, {
      state: 'sent',
      url: res.url,
      reacted: res.reacted,
      note: res.note,
      at: Date.now(),
    });
    r.strikes[j.actor] = 0;
  } catch (err) {
    if (err instanceof DailyLimitError) {
      Object.assign(j, { state: 'waiting', at: 0 });
      r.resting[j.actor] = err.freeAt + commentRunTiming.minuteMs;
      save();
      return;
    }
    if (err instanceof AlreadyDoneError) {
      Object.assign(j, { state: 'failed', error: err.message, unsure: false, at: Date.now() });
      settle(r);
      save();
      return;
    }
    const error = (err as Error).message;
    const unsure = err instanceof UnsureError;
    if (!unsure && NICK_TROUBLE.test(error)) {
      Object.assign(j, { state: 'waiting', at: 0 });
      const who = actorOf(r, j.actor);
      r.stopped[j.actor] = `${who.name}: ${error}`;
      notify(r, `${who.name} đã dừng bình luận dạo`, error, who);
    } else {
      Object.assign(j, { state: 'failed', error, unsure, at: Date.now() });
      const n = (r.strikes[j.actor] = (r.strikes[j.actor] || 0) + 1);
      if (n >= MAX_STRIKES) {
        const who = actorOf(r, j.actor);
        r.stopped[j.actor] = `${who.name} lỗi ${MAX_STRIKES} lượt liên tiếp. Lỗi cuối: ${error}`;
        notify(r, `${who.name} đã dừng bình luận dạo`, r.stopped[j.actor], who);
      }
    }
  }
  setNickNextAt(actorOf(r, j.actor), Date.now() + restMs(r));
  settle(r);
  save();
}

function begin(r: CommentRun, now: number): void {
  r.begun = true;
  if (r.startAt && now - r.startAt > LATE_MS) {
    pauseWith(
      r,
      'Lúc tới giờ hẹn điện thoại đang tắt nên chưa chạy. Bấm Chạy tiếp nếu vẫn muốn chạy.'
    );
  }
}

function tick(): void {
  if (!timer) return;
  const now = Date.now();
  const s = load();
  let dirty = false;
  for (const r of s.runs) {
    if (r.state !== 'running' || r.begun || r.startAt > now) continue;
    begin(r, now);
    dirty = true;
  }
  const running = s.runs.filter((r) => r.state === 'running' && r.begun);
  for (const actor of new Set(running.flatMap((r) => r.actors.map((a) => a.key)))) {
    if (busy.has(actor)) continue;
    for (const r of running) {
      if (r.stopped[actor] || (r.resting[actor] || 0) > now) continue;
      const j = r.jobs.find((x) => x.actor === actor && x.state === 'waiting');
      if (!j) continue;
      const a = actorOf(r, actor);
      if (getNickNextAt(a) > now) break;
      const nickId = nickIdOf(a);
      if (isRoamNickBusy(nickId)) break;
      const freeAt = interactFreeAt(nickId, modeOf(r), r.perDay, reactPerDayOf(r));
      if (freeAt) {
        r.resting[actor] = freeAt + commentRunTiming.minuteMs;
        dirty = true;
        continue;
      }
      if (!claimRoamNick(nickId)) break;
      busy.add(actor);
      void sendOne(r, j)
        .catch((err) => console.warn('[Bình luận dạo] Lỗi:', (err as Error).message))
        .finally(() => {
          busy.delete(actor);
          releaseRoamNick(nickId);
        });
      break;
    }
  }
  if (dirty) save();
}

export function startCommentRuns(): void {
  if (!env.allowedAdminEmail || timer) return;
  timer = setInterval(tick, commentRunTiming.tickMs);
  let cut = false;
  for (const r of load().runs) {
    let runCut = false;
    const interact = modeOf(r);
    // Tắt giữa lúc đang gửi thì không rõ đã lên chưa, ghi lịch sử để không gửi trùng
    for (const j of r.jobs) {
      if (j.state !== 'sending') continue;
      Object.assign(j, {
        state: 'failed',
        error: 'Điện thoại tắt lúc đang gửi',
        unsure: true,
        at: Date.now(),
      });
      const post = r.posts[j.post];
      if (post) {
        if (interact !== 'react') markCommented(j.actor, post);
        if (interact !== 'comment') markReacted(j.actor, post);
      }
      runCut = true;
      cut = true;
    }
    if (runCut) settle(r);
  }
  if (cut) save();
}

export function stopCommentRuns(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
