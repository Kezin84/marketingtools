import path from 'node:path';
import { readEncrypted, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import type { FacebookComment } from './facebookComments';
import { getPersonalRecord } from './facebookPersonalStore';
import type { FacebookPage } from './facebookStore';
import {
  DEFAULT_RETRY_MISSING_MS,
  indexCommentAuthors,
  mergeCommentAuthors,
  missingCommentInfo,
  pickPostsToEnrich,
  postKeyOf,
  resolveAuthorName,
  type CommentAuthorIndex,
  type CommentAuthorSource,
  type PostAuthorAttempt,
} from './commentAuthorMatch';
import { readCookiePostAuthors, savedCookieAuthors } from './pageCookieComments';
import { isNickBusy } from './personalComments';
import { findLiveCookieNicksForPage } from './personalPages';

/**
 * Bù tên người bình luận cho đường Graph API bằng nick quản lý (cookie), chạy nền và lưu mã hoá.
 * Không chặn lúc mở trang; lỗi ở đây không được làm hỏng việc đọc bình luận.
 */
interface StoredAuthorEntry {
  pageId: string;
  postKey: string;
  commentId: string;
  name: string;
  at: number;
}

interface SavedAuthors {
  entries: StoredAuthorEntry[];
}

export interface CommentAuthorTarget {
  postId: string;
  permalink: string;
  comments: readonly FacebookComment[];
}

const MAX_AUTHORS = 5_000;
const MAX_ATTEMPTS = 2_000;
const MAX_POSTS_PER_RUN = 5;

export const commentAuthorTiming = {
  /** Nghỉ giữa hai lượt đọc của cùng một Trang */
  runGapMs: 60_000,
  /** Nick đang bận thì chờ rồi thử lại */
  busyWaitMs: 30_000,
  /** Bài chưa mở được (mạng lỗi) thì chờ chừng này */
  failedWaitMs: 30 * 60_000,
  /** Nick không vào được Trang thì để yên chừng này */
  notManagerMs: 6 * 60 * 60_000,
};

const filePath = path.join(env.dataDir, 'facebook-comment-authors.enc');
let loaded = false;
/** `${pageId}:${postKey}` -> commentId -> entry */
const byPost = new Map<string, Map<string, StoredAuthorEntry>>();
const indexCache = new Map<string, CommentAuthorIndex>();
/** pageId -> (postKey -> lần thử gần nhất khi bài vẫn còn thiếu tên) */
const attemptsByPage = new Map<string, Map<string, { at: number; triedIds: Set<string> }>>();
/** Nick bị đăng xuất hoặc đòi xác minh -> cookie lúc gặp lỗi; chỉ thử lại khi cookie đổi */
const stoppedNicks = new Map<string, string>();
/** `${nickId}:${pageId}` -> lúc được thử lại */
const notManagers = new Map<string, number>();

interface Queue {
  page: FacebookPage;
  targets: Map<string, CommentAuthorTarget>;
  onUpdated: (pageId: string) => void;
  timer: NodeJS.Timeout | null;
  running: boolean;
  lastRunAt: number;
}
const queues = new Map<string, Queue>();

const scopeOf = (pageId: string, postKey: string): string => `${pageId}:${postKey}`;

function putEntryInMemory(entry: StoredAuthorEntry): void {
  const scope = scopeOf(entry.pageId, entry.postKey);
  let bucket = byPost.get(scope);
  if (!bucket) {
    bucket = new Map();
    byPost.set(scope, bucket);
  }
  bucket.set(entry.commentId, entry);
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = readEncrypted<SavedAuthors>(filePath);
    if (!Array.isArray(raw?.entries)) return;
    for (const item of raw.entries) {
      if (
        !item ||
        typeof item.pageId !== 'string' ||
        typeof item.postKey !== 'string' ||
        typeof item.commentId !== 'string' ||
        typeof item.name !== 'string' ||
        !item.pageId ||
        !item.postKey ||
        !item.commentId ||
        !item.name.trim()
      ) {
        continue;
      }
      putEntryInMemory({
        pageId: item.pageId,
        postKey: item.postKey,
        commentId: item.commentId,
        name: item.name.trim(),
        at: typeof item.at === 'number' && Number.isFinite(item.at) ? item.at : 0,
      });
    }
  } catch (err) {
    console.warn('[Facebook] Chưa đọc được bộ nhớ đệm tên bình luận:', (err as Error).message);
  }
}

function save(): void {
  try {
    const all: StoredAuthorEntry[] = [];
    for (const bucket of byPost.values()) {
      for (const entry of bucket.values()) all.push(entry);
    }
    if (all.length > MAX_AUTHORS) {
      all.sort((a, b) => b.at - a.at);
      all.length = MAX_AUTHORS;
      byPost.clear();
      indexCache.clear();
      for (const entry of all) putEntryInMemory(entry);
    }
    writeEncrypted(filePath, { entries: all });
  } catch (err) {
    console.warn('[Facebook] Chưa lưu được bộ nhớ đệm tên bình luận:', (err as Error).message);
  }
}

function getPostIndex(pageId: string, postKey: string): CommentAuthorIndex {
  load();
  const scope = scopeOf(pageId, postKey);
  const cached = indexCache.get(scope);
  if (cached) return cached;
  const bucket = byPost.get(scope);
  const index = indexCommentAuthors(
    bucket ? [...bucket.values()].map((e) => ({ id: e.commentId, authorName: e.name })) : []
  );
  indexCache.set(scope, index);
  return index;
}

function putPostAuthors(
  pageId: string,
  postId: string,
  items: ReadonlyArray<CommentAuthorSource>,
  now = Date.now()
): boolean {
  const postKey = postKeyOf(postId);
  if (!pageId || !postKey || items.length === 0) return false;
  load();
  const scope = scopeOf(pageId, postKey);
  let bucket = byPost.get(scope);
  let changed = false;

  for (const item of items) {
    const commentId = item.id.trim();
    const name = item.authorName.trim();
    if (!commentId || !name || commentId.startsWith('local_')) continue;
    const prev = bucket?.get(commentId);
    if (prev && prev.name === name) continue;
    if (!bucket) {
      bucket = new Map();
      byPost.set(scope, bucket);
    }
    bucket.set(commentId, { pageId, postKey, commentId, name, at: now });
    changed = true;
  }

  if (changed) {
    indexCache.delete(scope);
    save();
  }
  return changed;
}

function recordAttempt(
  pageId: string,
  postKey: string,
  ids: readonly string[],
  failed: boolean
): void {
  let pageMap = attemptsByPage.get(pageId);
  if (!pageMap) {
    pageMap = new Map();
    attemptsByPage.set(pageId, pageMap);
  }
  if (pageMap.size > MAX_ATTEMPTS) pageMap.clear();
  const prev = pageMap.get(postKey);
  const triedIds = new Set<string>(prev ? prev.triedIds : []);
  for (const id of ids) triedIds.add(id);
  // Chưa mở được bài thì thử lại sớm hơn là đã mở mà không thấy tên
  const at =
    Date.now() - (failed ? DEFAULT_RETRY_MISSING_MS - commentAuthorTiming.failedWaitMs : 0);
  pageMap.set(postKey, { at, triedIds });
}

/** Điền tên đã biết vào bình luận của một bài. Không gọi mạng, không ném lỗi ra ngoài. */
export function applyKnownCommentAuthors(
  pageId: string,
  postId: string,
  comments: FacebookComment[]
): FacebookComment[] {
  try {
    const postKey = postKeyOf(postId);
    const merged = mergeCommentAuthors(comments, getPostIndex(pageId, postKey));
    if (merged.missingIds.length === 0) return merged.comments;
    const saved = savedCookieAuthors(pageId, postId);
    if (saved.length === 0 || !putPostAuthors(pageId, postId, saved)) return merged.comments;
    return mergeCommentAuthors(comments, getPostIndex(pageId, postKey)).comments;
  } catch (err) {
    console.warn('[Facebook] Chưa điền được tên người bình luận:', (err as Error).message);
    return comments;
  }
}

/** Nick dùng được ngay, 'busy' = có nick nhưng đang làm việc khác, null = Trang không có nick nào */
function pickNick(pageId: string): string | 'busy' | null {
  let busy = false;
  for (const r of findLiveCookieNicksForPage(pageId)) {
    if (stoppedNicks.get(r.id) === r.cookie) continue;
    if ((notManagers.get(`${r.id}:${pageId}`) || 0) > Date.now()) continue;
    if (!isNickBusy(r.id)) return r.id;
    busy = true;
  }
  return busy ? 'busy' : null;
}

/** Xếp hàng lấy ngầm tên còn thiếu, không làm chậm việc trả bình luận. Có tên mới thì gọi onUpdated. */
export function scheduleCommentAuthorFill(
  page: FacebookPage,
  targets: readonly CommentAuthorTarget[],
  onUpdated: (pageId: string) => void
): void {
  const lacking = targets.filter((t) => missingCommentInfo(t.comments).ids.length > 0);
  if (lacking.length === 0) return;
  let q = queues.get(page.id);
  if (!q) {
    q = { page, targets: new Map(), onUpdated, timer: null, running: false, lastRunAt: 0 };
    queues.set(page.id, q);
  }
  q.page = page;
  q.onUpdated = onUpdated;
  for (const t of lacking) q.targets.set(t.postId, t);
  arm(q);
}

function arm(q: Queue, atLeastMs = 0): void {
  if (q.timer || q.running || q.targets.size === 0) return;
  const gap = q.lastRunAt + commentAuthorTiming.runGapMs - Date.now();
  q.timer = setTimeout(
    () => {
      q.timer = null;
      q.running = true;
      let waitMs = 0;
      void run(q)
        .then((ms) => (waitMs = ms))
        .catch((err) =>
          console.warn(
            `[Facebook] Chưa lấy được tên người bình luận của Trang ${q.page.id}:`,
            (err as Error).message
          )
        )
        .finally(() => {
          q.running = false;
          arm(q, waitMs);
        });
    },
    Math.max(0, gap, atLeastMs)
  );
  q.timer.unref();
}

/** Đọc một lượt vài bài, trả về phải chờ thêm bao lâu trước lượt sau. */
async function run(q: Queue): Promise<number> {
  const pageId = q.page.id;
  const nickId = pickNick(pageId);
  if (nickId === 'busy') return commentAuthorTiming.busyWaitMs;
  const waiting = [...q.targets.values()];
  q.targets.clear();
  if (!nickId) return 0;

  const candidates = waiting.map((t) => {
    const { ids, newestAt } = missingCommentInfo(
      applyKnownCommentAuthors(pageId, t.postId, [...t.comments])
    );
    return { ...t, missingIds: ids, newestMissingAt: newestAt };
  });
  const due = pickPostsToEnrich(
    candidates,
    attemptsByPage.get(pageId) || new Map<string, PostAuthorAttempt>(),
    Date.now(),
    Infinity
  );
  const chosen = due.slice(0, MAX_POSTS_PER_RUN);
  const putBack = (list: typeof due): void => {
    for (const t of list) if (!q.targets.has(t.postId)) q.targets.set(t.postId, t);
  };
  putBack(due.slice(MAX_POSTS_PER_RUN));
  if (chosen.length === 0) return 0;

  const { results, stopped } = await readCookiePostAuthors(
    q.page,
    nickId,
    chosen.map((c) => ({ postId: c.postId, url: c.permalink }))
  );
  q.lastRunAt = Date.now();
  let found = false;
  for (const { postId, comments } of results) {
    const postKey = postKeyOf(postId);
    const missing = chosen.find((c) => c.postId === postId)!.missingIds;
    if (comments) putPostAuthors(pageId, postId, comments);
    const index = getPostIndex(pageId, postKey);
    const left = missing.filter((id) => !resolveAuthorName(id, index));
    if (left.length < missing.length) found = true;
    if (left.length > 0) recordAttempt(pageId, postKey, left, !comments);
    else attemptsByPage.get(pageId)?.delete(postKey);
  }
  if (stopped) {
    // Còn bài chưa đọc tới: để lại cho lượt sau, hoặc cho nick khác của Trang
    putBack(chosen.filter((c) => !results.some((r) => r.postId === c.postId)));
    if (stopped === 'signedOut') {
      stoppedNicks.set(nickId, getPersonalRecord(nickId)?.cookie || '');
    } else if (stopped === 'notManager') {
      notManagers.set(`${nickId}:${pageId}`, Date.now() + commentAuthorTiming.notManagerMs);
    }
    if (stopped !== 'busy') {
      console.warn(
        `[Facebook] Nick ${nickId} không đọc được Trang ${pageId} để lấy tên: ${stopped}`
      );
    }
  }
  if (found) q.onUpdated(pageId);
  return stopped === 'busy' ? commentAuthorTiming.busyWaitMs : 0;
}
