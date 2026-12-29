import path from 'node:path';
import { readEncrypted, wait, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { expandSpin } from '../utils/spintax';
import type { FacebookPost, NewPost, PostJob, PostPatch } from './facebookPosts';
import type { UploadedFile } from './facebookService';
import { getFacebookState, type FacebookPage } from './facebookStore';
import {
  createComment,
  exclusive,
  noteSent,
  pickStory,
  readFacebookHtml,
  tooManySent,
} from './personalComments';
import { openAsPage } from './personalGroups';
import { requireCookieNickForPage } from './personalPages';
import { createStory } from './personalStory';
import { openSession, UnsureError, uploadPhoto } from './personalWeb';
import type { PostExtras } from './postExtras';

/**
 * Đăng bài lên tường Trang và đọc danh sách bài đã đăng của Trang bằng cookie (qua openAsPage).
 * Tự dùng khi Trang chưa nối API hoặc API chưa có quyền đăng bài.
 */
export interface CookiePagePost {
  id: string;
  pageId: string;
  message: string;
  files: UploadedFile[];
  /** 0 = đăng ngay */
  scheduledAt: number;
  firstComment: string;
  extras: PostExtras;
  createdAt: number;
  doneAt: number;
  state: 'scheduled' | 'running' | 'done' | 'failed';
  postId: string;
  url: string;
  error: string;
  unsure: boolean;
}

interface WallCache {
  readAt: number;
  items: FacebookPost[];
}

interface Saved {
  posts: CookiePagePost[];
  walls: Record<string, WallCache>;
}

const MAX_KEPT = 200;
const AUTO_PER_DAY = 10;
const AUTO_GAP_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const LATE_MS = 60 * 60_000;

export const cookiePostTiming = {
  tickMs: 15_000,
  restMs: 1_500,
  wallCacheMs: 2 * 60_000,
};

const filePath = path.join(env.dataDir, 'facebook-page-cookie-posts.enc');
let saved: Saved | null = null;
let timer: NodeJS.Timeout | null = null;
let queue: Promise<void> = Promise.resolve();

function load(): Saved {
  if (!saved) {
    const raw = readEncrypted<Saved>(filePath);
    saved = {
      posts: Array.isArray(raw?.posts) ? raw.posts : [],
      walls: raw?.walls && typeof raw.walls === 'object' ? raw.walls : {},
    };
  }
  return saved;
}

function save(): void {
  const s = load();
  const active = s.posts.filter((p) => p.state === 'scheduled' || p.state === 'running');
  const finished = s.posts
    .filter((p) => p.state !== 'scheduled' && p.state !== 'running')
    .sort((a, b) => (b.doneAt || b.createdAt) - (a.doneAt || a.createdAt))
    .slice(0, MAX_KEPT);
  s.posts = [...active, ...finished];
  writeEncrypted(filePath, s);
}

function patchPost(id: string, change: Partial<CookiePagePost>): void {
  const s = load();
  s.posts = s.posts.map((p) => (p.id === id ? { ...p, ...change } : p));
  save();
}

const pageOf = (pageId: string): FacebookPage | undefined =>
  getFacebookState().pages.find((p) => p.id === pageId);

function toFacebookPost(p: CookiePagePost, pageName: string): FacebookPost {
  return {
    id: p.state === 'done' && p.postId ? p.postId : p.id,
    pageId: p.pageId,
    pageName,
    message: p.message,
    createdAt: p.doneAt || p.createdAt,
    scheduledAt: p.state === 'scheduled' || p.state === 'running' ? p.scheduledAt : 0,
    permalink: p.url,
    picture: '',
    comments: 0,
    reactions: 0,
    shares: 0,
  };
}

/** Kiểm tra nhịp đăng bằng cookie để tránh làm khoá nick quản lý */
function assertCookiePace(pageId: string, at: number, selfId = ''): void {
  const others = load().posts.filter(
    (p) =>
      p.id !== selfId &&
      p.pageId === pageId &&
      (p.state !== 'failed' || p.unsure)
  );
  const when = (p: CookiePagePost) => p.doneAt || p.scheduledAt || p.createdAt;
  if (others.some((p) => Math.abs(when(p) - at) < AUTO_GAP_MS)) {
    throw new Error('Hai bài đăng bằng cookie của cùng một Trang cần cách nhau ít nhất 5 phút');
  }
  if (others.filter((p) => Math.abs(when(p) - at) < DAY_MS).length >= AUTO_PER_DAY) {
    throw new Error(
      `Mỗi Trang dùng cookie chỉ tự đăng tối đa ${AUTO_PER_DAY} bài trong 24 giờ để giữ an toàn cho nick`
    );
  }
}

function recordPublished(page: FacebookPage, post: CookiePagePost): void {
  const s = load();
  const idx = s.posts.findIndex((p) => p.id === post.id);
  if (idx >= 0) s.posts[idx] = post;
  else s.posts.push(post);
  const wall = s.walls[page.id];
  if (wall) {
    const mapped = toFacebookPost(post, page.name);
    wall.items = [mapped, ...wall.items.filter((x) => x.id !== mapped.id)];
  }
  save();
}

/** Đăng ngay một bài lên tường Trang bằng cookie (chữ + tối đa 10 ảnh + vị trí + bình luận đầu). */
export async function publishPagePostByCookie(
  page: FacebookPage,
  input: NewPost,
  job: PostJob,
  jobId: string,
  opts: { skipPace?: boolean } = {}
): Promise<{ postId: string; url: string }> {
  const nick = requireCookieNickForPage(page.id);
  if (!opts.skipPace) assertCookiePace(page.id, Date.now(), jobId);

  const photos = input.files.filter((f) => f.mimeType.startsWith('image/'));
  const result = await exclusive(nick.id, async () => {
    job.step = 'Đang chuyển sang Trang';
    const session = await openSession(nick.id);
    await wait(cookiePostTiming.restMs);
    const { rec: pageRec } = await openAsPage(
      session,
      page.id,
      `https://www.facebook.com/${page.id}`
    );

    const photoIds: string[] = [];
    for (const [i, photo] of photos.entries()) {
      job.step = `Đang tải ảnh ${i + 1}/${photos.length}`;
      await wait(cookiePostTiming.restMs);
      photoIds.push(await uploadPhoto(pageRec, photo));
    }

    job.step = 'Đang đăng';
    await wait(cookiePostTiming.restMs);
    let created: { url: string; id: string };
    try {
      created = await createStory(pageRec, {
        token: jobId,
        text: input.message,
        photoIds,
        privacy: 'EVERYONE',
        placeId: input.extras.place?.id,
      });
    } catch (err) {
      if (err instanceof UnsureError) job.unsure = true;
      throw err;
    }

    const postId = created.id ? `${page.id}_${created.id}` : jobId;
    const url = created.url || (created.id ? `https://www.facebook.com/${postId}` : '');
    job.postId = postId;

    if (input.firstComment.trim() && url) {
      job.step = 'Đang thêm bình luận đầu';
      try {
        if (tooManySent(nick.id)) {
          throw new Error('Nick quản lý đã bình luận quá nhiều trong 24 giờ qua');
        }
        await wait(cookiePostTiming.restMs);
        const opened = await openAsPage(session, page.id, url);
        const story = pickStory(opened.html, opened.rec.uid, created.id, url);
        noteSent(nick.id);
        await createComment(opened.rec, {
          feedbackId: story.feedbackId,
          groupId: '',
          text: input.firstComment.trim(),
          mediaId: '',
        });
      } catch (err) {
        const text = `Bài đã đăng nhưng chưa thêm được bình luận đầu: ${(err as Error).message}`;
        job.warning = [job.warning, text].filter(Boolean).join(' ');
      }
    }

    return { postId, url };
  });

  const now = Date.now();
  recordPublished(page, {
    id: jobId,
    pageId: page.id,
    message: input.message,
    files: photos,
    scheduledAt: 0,
    firstComment: input.firstComment,
    extras: input.extras,
    createdAt: now,
    doneAt: now,
    state: 'done',
    postId: result.postId,
    url: result.url,
    error: '',
    unsure: false,
  });
  job.step = '';
  job.state = 'done';
  return result;
}

/** Hẹn giờ đăng lên tường Trang bằng cookie (lưu trên điện thoại, tới giờ tự đăng). */
export function scheduleCookiePagePost(
  page: FacebookPage,
  jobId: string,
  input: NewPost
): CookiePagePost {
  requireCookieNickForPage(page.id);
  const existing = load().posts.find((p) => p.id === jobId);
  if (existing) return existing;
  assertCookiePace(page.id, input.scheduleAt, jobId);

  const post: CookiePagePost = {
    id: jobId,
    pageId: page.id,
    message: input.message,
    files: input.files.filter((f) => f.mimeType.startsWith('image/')),
    scheduledAt: input.scheduleAt,
    firstComment: input.firstComment,
    extras: input.extras,
    createdAt: Date.now(),
    doneAt: 0,
    state: 'scheduled',
    postId: '',
    url: '',
    error: '',
    unsure: false,
  };
  load().posts.push(post);
  save();
  if (post.scheduledAt <= Date.now()) tick();
  return post;
}

/** Các bài Trang đã tự đăng gần đây qua cookie (để bình luận cookie cũng đọc được ngay). */
export function recentDoneCookiePosts(pageId: string): CookiePagePost[] {
  return load()
    .posts.filter((p) => p.pageId === pageId && p.state === 'done' && Boolean(p.url))
    .sort((a, b) => (b.doneAt || b.createdAt) - (a.doneAt || a.createdAt))
    .slice(0, 10);
}

/** Đọc bài đã hẹn hoặc đã đăng của Trang bằng cookie. */
export async function listCookiePagePosts(
  page: FacebookPage,
  kind: 'published' | 'scheduled'
): Promise<{ items: FacebookPost[]; after: string }> {
  const s = load();
  if (kind === 'scheduled') {
    const items = s.posts
      .filter((p) => p.pageId === page.id && (p.state === 'scheduled' || p.state === 'running'))
      .sort((a, b) => a.scheduledAt - b.scheduledAt)
      .map((p) => toFacebookPost(p, page.name));
    return { items, after: '' };
  }

  const localDone = s.posts
    .filter((p) => p.pageId === page.id && p.state === 'done')
    .sort((a, b) => (b.doneAt || b.createdAt) - (a.doneAt || a.createdAt))
    .map((p) => toFacebookPost(p, page.name));

  const mergeWithLocal = (wallItems: FacebookPost[]): FacebookPost[] => {
    const seen = new Set<string>();
    const out: FacebookPost[] = [];
    for (const item of [...localDone, ...wallItems]) {
      const key = item.id || item.permalink;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  };

  const cached = s.walls[page.id];
  if (cached && Date.now() - cached.readAt < cookiePostTiming.wallCacheMs) {
    return { items: mergeWithLocal(cached.items), after: '' };
  }

  const nick = requireCookieNickForPage(page.id);
  try {
    const items = await exclusive(nick.id, async () => {
      const session = await openSession(nick.id);
      await wait(cookiePostTiming.restMs);
      const { rec, html } = await openAsPage(
        session,
        page.id,
        `https://www.facebook.com/${page.id}`
      );
      const { stories } = readFacebookHtml(html, rec.uid);
      const ownIds = new Set([page.id, rec.uid, ...(page.profileId ? [page.profileId] : [])]);
      return stories
        .filter((st) => !st.groupId && (!st.owner || ownIds.has(st.owner)))
        .map(
          (st): FacebookPost => ({
            id: `${page.id}_${st.id}`,
            pageId: page.id,
            pageName: page.name,
            message: st.text,
            createdAt: st.createdAt || Date.now(),
            scheduledAt: 0,
            permalink: st.url || `https://www.facebook.com/${page.id}/posts/${st.id}`,
            picture: '',
            comments: 0,
            reactions: 0,
            shares: 0,
          })
        );
    });
    s.walls[page.id] = { readAt: Date.now(), items };
    save();
    return { items: mergeWithLocal(items), after: '' };
  } catch (err) {
    if (cached?.items.length || localDone.length) {
      return { items: mergeWithLocal(cached?.items || []), after: '' };
    }
    throw err;
  }
}

/** Đọc một bài cụ thể của Trang bằng cookie (dùng cho Up bài khi Trang không có API). */
export async function readCookiePagePost(
  page: FacebookPage,
  postId: string
): Promise<FacebookPost> {
  const s = load();
  const fromDone = s.posts.find(
    (p) => p.pageId === page.id && p.state === 'done' && (p.postId === postId || p.id === postId)
  );
  if (fromDone) return toFacebookPost(fromDone, page.name);
  const fromWall = s.walls[page.id]?.items.find((p) => p.id === postId);
  if (fromWall) return fromWall;

  const nick = requireCookieNickForPage(page.id);
  const storyPart = postId.includes('_') ? postId.split('_').pop() || postId : postId;
  const url = `https://www.facebook.com/${page.id}/posts/${storyPart}`;
  return exclusive(nick.id, async () => {
    const session = await openSession(nick.id);
    await wait(cookiePostTiming.restMs);
    const { rec, html } = await openAsPage(session, page.id, url);
    const story = pickStory(html, rec.uid, storyPart, url);
    return {
      id: `${page.id}_${story.id}`,
      pageId: page.id,
      pageName: page.name,
      message: story.text,
      createdAt: story.createdAt || Date.now(),
      scheduledAt: 0,
      permalink: story.url || url,
      picture: '',
      comments: 0,
      reactions: 0,
      shares: 0,
    };
  });
}

/** Sửa hoặc đăng ngay một bài đang hẹn giờ bằng cookie. Trả về false nếu không phải bài hẹn cookie. */
export async function updateCookiePagePost(
  pageId: string,
  postId: string,
  patch: PostPatch
): Promise<boolean> {
  const post = load().posts.find((p) => p.pageId === pageId && p.id === postId);
  if (!post) return false;
  if (post.state !== 'scheduled') {
    throw new Error('Bài này đã tới giờ hoặc đã đăng, không sửa được nữa');
  }
  const message =
    patch.message === undefined ? post.message : expandSpin(patch.message).trim();
  if (!message && post.files.length === 0) throw new Error('Bài chưa có nội dung');
  if (patch.publishNow) {
    const page = pageOf(pageId);
    if (!page || !page.enabled) throw new Error('Trang này chưa được bật trong SUPER SONAI');
    patchPost(post.id, { state: 'running', message });
    const job: PostJob = {
      state: 'running',
      step: '',
      postId: '',
      error: '',
      unsure: false,
      warning: '',
    };
    try {
      await publishPagePostByCookie(
        page,
        {
          pageId,
          message,
          files: post.files,
          scheduleAt: 0,
          firstComment: post.firstComment,
          extras: post.extras,
        },
        job,
        post.id,
        { skipPace: true }
      );
    } catch (err) {
      patchPost(post.id, {
        state: 'failed',
        doneAt: Date.now(),
        error: (err as Error).message,
        unsure: job.unsure,
      });
      throw err;
    }
    return true;
  }
  const scheduledAt = patch.scheduleAt || post.scheduledAt;
  if (scheduledAt !== post.scheduledAt) {
    if (scheduledAt < Date.now()) throw new Error('Giờ hẹn đã qua');
    assertCookiePace(pageId, scheduledAt, post.id);
  }
  patchPost(post.id, { message, scheduledAt });
  return true;
}

/** Xoá một bài hẹn giờ bằng cookie. Trả về false nếu không phải bài hẹn cookie. */
export function deleteCookiePagePost(pageId: string, postId: string): boolean {
  const s = load();
  const post = s.posts.find((p) => p.pageId === pageId && p.id === postId);
  if (!post) return false;
  if (post.state === 'running') throw new Error('Bài đang đăng, chờ xong rồi mới xoá được');
  s.posts = s.posts.filter((p) => p.id !== postId);
  save();
  return true;
}

function notify(pageName: string, post: CookiePagePost, title: string, body: string): void {
  void dispatchPushNotification({
    title,
    body,
    fcmTag: `fbpagecookie_${post.id}`,
    conversationId: '',
    accountId: post.pageId,
    accountNick: pageName,
    url: '/facebook/posts',
  }).catch((err) => console.warn('[Đăng bài Trang cookie] Lỗi thông báo:', (err as Error).message));
}

async function runScheduled(post: CookiePagePost): Promise<void> {
  const page = pageOf(post.pageId);
  const name = page?.name || 'Trang Facebook';
  if (!page || !page.enabled) {
    patchPost(post.id, {
      state: 'failed',
      doneAt: Date.now(),
      error: 'Trang này đã bị tắt trước lúc tới giờ hẹn',
      unsure: false,
    });
    return;
  }
  const job: PostJob = {
    state: 'running',
    step: '',
    postId: '',
    error: '',
    unsure: false,
    warning: '',
  };
  try {
    await publishPagePostByCookie(
      page,
      {
        pageId: page.id,
        message: post.message,
        files: post.files,
        scheduleAt: 0,
        firstComment: post.firstComment,
        extras: post.extras,
      },
      job,
      post.id,
      { skipPace: true }
    );
  } catch (err) {
    const msg = (err as Error).message;
    patchPost(post.id, {
      state: 'failed',
      doneAt: Date.now(),
      error: msg,
      unsure: job.unsure,
    });
    notify(name, post, `Chưa đăng được bài lên ${name}`, msg);
  }
}

function tick(): void {
  const now = Date.now();
  for (const post of load().posts.filter((p) => p.state === 'scheduled' && p.scheduledAt <= now)) {
    if (now - post.scheduledAt > LATE_MS) {
      const msg = 'Lúc tới giờ hẹn điện thoại đang tắt nên bài chưa đăng. Hãy hẹn lại.';
      patchPost(post.id, { state: 'failed', doneAt: now, error: msg, unsure: false });
      notify(pageOf(post.pageId)?.name || 'Trang Facebook', post, 'Bỏ qua bài hẹn giờ bị trễ', msg);
    } else {
      patchPost(post.id, { state: 'running' });
      queue = queue.then(() => runScheduled(post));
    }
  }
}

export function startCookiePagePosts(): void {
  if (!env.allowedAdminEmail || timer) return;
  for (const post of load().posts.filter((p) => p.state === 'running')) {
    patchPost(post.id, {
      state: 'failed',
      doneAt: Date.now(),
      error: 'Điện thoại khởi động lại lúc đang đăng',
      unsure: true,
    });
  }
  timer = setInterval(tick, cookiePostTiming.tickMs);
}

export function stopCookiePagePosts(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
