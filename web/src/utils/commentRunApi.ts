import { callWorker, qs, type UploadedFile } from '@/utils/facebookApi';
import { formatDuration } from '@/utils/outreachApi';
import { sayMoment } from '@/utils/postCalendar';
import type { PostRow, PostView } from '@/utils/postView';
import { shortClock } from '@/utils/restTime';

/** Đợt bình luận dạo và thả cảm xúc trên Facebook, xem worker facebook/commentRuns.ts */
export type InteractMode = 'comment' | 'react' | 'both';
export type ReactionKind = 'like' | 'love' | 'haha' | 'wow' | 'care';

export const APP_REACTIONS: Array<{ id: ReactionKind; label: string; icon: string }> = [
  { id: 'like', label: 'Thích', icon: '👍' },
  { id: 'love', label: 'Yêu thích', icon: '❤️' },
  { id: 'haha', label: 'Haha', icon: '😆' },
  { id: 'wow', label: 'Ngạc nhiên', icon: '😮' },
  { id: 'care', label: 'Thương thương', icon: '🤗' },
];

export const reactionLabel = (id: string): string =>
  APP_REACTIONS.find((r) => r.id === id)?.label || '';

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
}

export interface CommentActor {
  /** "nick:ID" hoặc "page:ID" */
  key: string;
  /** Nick dùng để bình luận thay Trang */
  via: string;
  name: string;
}

export interface CommentJob {
  id: string;
  actor: string;
  post: number;
  line: number;
  text: string;
  state: 'waiting' | 'sending' | 'sent' | 'failed';
  error: string;
  unsure: boolean;
  url: string;
  at: number;
  reacted?: ReactionKind | '';
  note?: string;
}

export interface CommentRun {
  id: string;
  name: string;
  actors: CommentActor[];
  interact?: InteractMode;
  reactions?: ReactionKind[];
  reactPerDay?: number;
  minMin: number;
  maxMin: number;
  perDay: number;
  startAt: number;
  begun: boolean;
  state: 'running' | 'paused' | 'done';
  reason: string;
  createdAt: number;
  finishedAt: number;
  stopped: Record<string, string>;
  nextAt: number;
  postCount: number;
  lineCount: number;
  count: { total: number; waiting: number; sent: number; failed: number };
}

export type CommentRunDetail = CommentRun & {
  posts: CommentPost[];
  lines: CommentLine[];
  jobs: CommentJob[];
};

export interface CommentRunList {
  runs: CommentRun[];
  /** Số bình luận đã gửi trong 24 giờ qua của từng nick cá nhân */
  today: Record<string, number>;
  /** Số cảm xúc đã thả trong 24 giờ qua của từng nick cá nhân */
  reactToday?: Record<string, number>;
  /** Khoá "actor::postKey" đã bình luận trước đó */
  history: string[];
  /** Khoá "actor::postKey" đã thả cảm xúc trước đó */
  reactHistory?: string[];
}

export interface NewCommentRun {
  id: string;
  posts: CommentPost[];
  lines: CommentLine[];
  actors: CommentActor[];
  jobs: Array<{ actor: string; post: number; line?: number }>;
  interact: InteractMode;
  reactions: ReactionKind[];
  reactPerDay: number;
  minMin: number;
  maxMin: number;
  perDay: number;
  startAt: number;
}

export type CommentRunAction = 'pause' | 'resume' | 'retry' | 'stop' | 'delete';

export const ROAM_LIMITS = {
  maxLinks: 50,
  maxLines: 50,
  maxJobs: 1_000,
  minGap: 2,
  maxGap: 720,
  defaultMinGap: 5,
  defaultMaxGap: 15,
  defaultPerDay: 15,
  maxPerDay: 30,
  defaultReactPerDay: 20,
  maxReactPerDay: 20,
};

const ROOT = 'facebook/comment-runs';
export const commentRunApi = {
  list: () => callWorker<CommentRunList>(ROOT),
  one: (id: string) => callWorker<CommentRunDetail>(`${ROOT}/one?${qs({ id })}`),
  startReadLinks: (nickId: string, urls: string[]) =>
    callWorker<ReadLinksJob>(`${ROOT}/read-links`, { nickId, urls }),
  getReadLinks: (id: string) => callWorker<ReadLinksJob>(`${ROOT}/read-links?${qs({ id })}`),
  create: (run: NewCommentRun) => callWorker<CommentRun>(`${ROOT}/create`, run, 60_000),
  control: (id: string, action: CommentRunAction, job = '') =>
    callWorker<CommentRunList>(`${ROOT}/control`, { id, action, job }),
};

// ---- Chia lượt và ước tính thời gian ----

export interface PlannedCommentJob {
  actor: string;
  post: number;
  line: number;
}

/** Chia đều bài cho các nick/Trang, mỗi bài có tối đa perPost tài khoản khác nhau, xoay vòng câu */
export function planCommentJobs(
  postCount: number,
  actors: string[],
  lineCount: number,
  perPost: number,
  reactOnly = false
): PlannedCommentJob[] {
  if (!postCount || !actors.length || (!reactOnly && !lineCount)) return [];
  const take = Math.max(1, Math.min(actors.length, Math.round(perPost) || 1));
  const jobs: PlannedCommentJob[] = [];
  let actorTurn = 0;
  let lineTurn = 0;
  for (let post = 0; post < postCount; post++) {
    for (let k = 0; k < take; k++) {
      jobs.push({
        actor: actors[(actorTurn + k) % actors.length]!,
        post,
        line: reactOnly ? -1 : lineTurn % lineCount,
      });
      lineTurn++;
    }
    actorTurn = (actorTurn + take) % actors.length;
  }
  return jobs;
}

/** Các nick chạy song song, hết giới hạn ngày thì chờ qua hôm sau */
export function planCommentTime(
  jobs: Array<{ actor: string }>,
  minMin: number,
  maxMin: number,
  perDay: number
): string {
  if (!jobs.length) return 'Chưa rõ';
  const times = [...new Set(jobs.map((j) => j.actor))].map((actor) => {
    const mine = jobs.filter((j) => j.actor === actor).length;
    return {
      days: Math.ceil(mine / Math.max(1, perDay)),
      minutes: ((mine - 1) * (minMin + maxMin)) / 2,
    };
  });
  const days = Math.max(0, ...times.map((t) => t.days));
  const minutes = Math.max(0, ...times.map((t) => t.minutes));
  if (days > 1) return `${Math.max(days, Math.ceil(minutes / 1440))} ngày`;
  return minutes ? formatDuration(minutes * 60) : 'vài phút';
}

export function postHistoryKeys(p: {
  id?: string;
  storyId?: string;
  feedbackId?: string;
  url?: string;
}): string[] {
  const keys: string[] = [];
  const sid = p.id || p.storyId || '';
  if (sid) keys.push(`s:${sid}`);
  if (p.feedbackId) keys.push(`f:${p.feedbackId}`);
  if (!keys.length && p.url) keys.push(`u:${p.url}`);
  return keys;
}

// ---- Đưa về dạng vẽ chung với PostRunScreen và PostList ----

export const isCommentPlanned = (r: CommentRun): boolean =>
  r.state !== 'done' && !r.begun && r.startAt > 0;

export function commentRunView(r: CommentRun, now = Date.now()): PostView {
  const planned = isCommentPlanned(r);
  const act = r.interact === 'react' ? 'Đang thả cảm xúc' : 'Đang bình luận';
  let note = '';
  if (!planned) {
    if (r.state === 'done') note = `Xong lúc ${shortClock(r.finishedAt || r.createdAt)}`;
    else if (r.state === 'paused') note = `Đang tạm dừng, còn ${r.count.waiting} lượt chưa gửi`;
    else {
      const wait = Math.ceil((r.nextAt - now) / 1000);
      if (wait > 90) note = `${act}, nghỉ tới ${shortClock(r.nextAt)}`;
      else {
        const lane = Math.ceil(r.count.waiting / Math.max(1, r.actors.length));
        const left = (lane * (r.minMin + r.maxMin) * 60) / 2;
        note = left >= 60 ? `${act}, còn khoảng ${formatDuration(left)}` : act;
      }
    }
  }
  return {
    id: r.id,
    name: r.name,
    state: r.state,
    kind: 'now',
    locked: false,
    ...(planned
      ? {
          planned:
            r.state === 'paused'
              ? 'Đang tạm dừng'
              : `${r.postCount} bài, bắt đầu lúc ${sayMoment(r.startAt)}`,
        }
      : { note }),
    warn: r.state === 'done' ? '' : r.reason || Object.values(r.stopped).join(' '),
    nextAt: r.nextAt,
    at: r.state === 'done' ? r.finishedAt : r.startAt || r.createdAt,
    accounts: r.actors.map((a) => a.key),
    count: r.count,
    minSec: r.minMin * 60,
    maxSec: r.maxMin * 60,
  };
}

export const commentJobUrl = (r: CommentRunDetail, j: CommentJob): string =>
  j.url || r.posts[j.post]?.url || 'https://www.facebook.com/';

export function commentRunRows(
  r: CommentRunDetail,
  history: Set<string>,
  reactHistory: Set<string> = new Set()
): PostRow[] {
  const reactOnly = r.interact === 'react';
  return r.jobs.map((j) => {
    const post = r.posts[j.post];
    const place = post?.placeName || 'Bài trên Facebook';
    const name =
      post?.authorName && post.authorName !== place ? `${place}, ${post.authorName}` : place;
    const keys = post ? postHistoryKeys(post) : [];
    const duplicate = reactOnly
      ? keys.some((k) => reactHistory.has(`${j.actor}::${k}`))
      : keys.some((k) => history.has(`${j.actor}::${k}`));
    const error =
      j.error && j.unsure
        ? `${j.error.replace(/\.$/, '')}. Không tự gửi lại để tránh trùng, bạn mở bài xem trước`
        : j.error;
    const noteParts: string[] = [];
    if (j.reacted) noteParts.push(`đã thả ${reactionLabel(j.reacted)}`);
    if (j.note) noteParts.push(j.note);
    if (j.state === 'sent' && j.text) noteParts.push(`"${j.text.slice(0, 64)}"`);
    else if (!noteParts.length && post?.snippet) noteParts.push(post.snippet.slice(0, 72));
    return {
      id: j.id,
      name,
      account: j.actor,
      chat: String(j.post),
      state: j.state,
      error,
      at: j.at,
      plan: 0,
      open: true,
      note: noteParts.join(', '),
      noRetry: j.unsure || duplicate,
    };
  });
}
