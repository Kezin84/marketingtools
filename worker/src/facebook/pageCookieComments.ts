import crypto from 'node:crypto';
import path from 'node:path';
import { readEncrypted, wait, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import type { CommentedPost, FacebookComment } from './facebookComments';
import {
  isCookieAuthStopError,
  isCookieNotManagerError,
  normalizeFacebookPostUrl,
  postKeyOf,
  type CommentAuthorSource,
} from './commentAuthorMatch';
import type { FacebookPost } from './facebookPosts';
import type { UploadedFile } from './facebookService';
import type { FacebookPage } from './facebookStore';
import { recentDoneCookiePosts } from './pageCookiePosts';
import {
  createComment,
  exclusive,
  isNickBusy,
  noteReacted,
  noteSent,
  pickStory,
  reactFeedback,
  readFacebookHtml,
  sentTodayTimes,
  tooManyReacted,
  tooManySent,
  type PersonalComment,
} from './personalComments';
import { openAsPage } from './personalGroups';
import { requireCookieNickForPage } from './personalPages';
import { openSession, uploadPhoto } from './personalWeb';

/**
 * Đọc, trả lời và thích bình luận trên bài viết của Trang bằng cookie (qua openAsPage).
 * Tự dùng khi Trang chưa nối API hoặc API chưa có quyền bình luận.
 */
interface StoredComment {
  id: string;
  parentId: string;
  feedbackId: string;
  authorId: string;
  authorName: string;
  fromPage: boolean;
  text: string;
  hasMedia: boolean;
  likedByPage?: boolean;
  createdAt: number;
}

interface StoredPost {
  /** Dạng pageId_storyId */
  id: string;
  storyId: string;
  url: string;
  feedbackId: string;
  message: string;
  createdAt: number;
  readAt: number;
  comments: StoredComment[];
}

interface StoredWall {
  readAt: number;
  posts: StoredPost[];
}

interface Saved {
  walls: Record<string, StoredWall>;
}

const MAX_READ = 5;
const MAX_KEPT = 20;
const REPLY_GAP_MS = 15_000;

export const pageCommentTiming = {
  minGap: 1_200,
  maxGap: 2_800,
  refreshGapMs: 2 * 60_000,
  postReloadGapMs: 30_000,
};

const filePath = path.join(env.dataDir, 'facebook-page-cookie-comments.enc');
let saved: Saved | null = null;

function load(): Saved {
  if (!saved) {
    const raw = readEncrypted<Saved>(filePath);
    saved = { walls: raw?.walls && typeof raw.walls === 'object' ? raw.walls : {} };
  }
  return saved;
}

function save(): void {
  writeEncrypted(filePath, load());
}

const wallOf = (pageId: string): StoredWall => load().walls[pageId] || { readAt: 0, posts: [] };

function saveWall(pageId: string, wall: StoredWall): StoredWall {
  const posts = [...wall.posts].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_KEPT);
  const next = { ...wall, posts };
  load().walls[pageId] = next;
  save();
  return next;
}

const rest = (): Promise<void> =>
  wait(
    pageCommentTiming.minGap +
      Math.random() * Math.max(0, pageCommentTiming.maxGap - pageCommentTiming.minGap)
  );

function putPost(list: StoredPost[], item: StoredPost): StoredPost[] {
  const idx = list.findIndex((p) => p.id === item.id || p.storyId === item.storyId);
  if (idx < 0) return [item, ...list];
  const next = [...list];
  next[idx] = item;
  return next;
}

/** Đổi mã bình luận base64 "comment:123_456" thành "123_456" để khớp assertGraphId và isCommentKey */
function normalizeCommentId(rawId: string): string {
  if (!rawId) return '';
  if (/^\d+_\d+$/.test(rawId)) return rawId;
  const decoded = Buffer.from(rawId, 'base64').toString('utf8');
  const m = decoded.match(/^comment:(\d+_\d+)$/);
  return m ? m[1] : rawId.replace(/[^A-Za-z0-9_.:=-]/g, '_');
}

function toStoredComment(c: PersonalComment, ownIds: Set<string>): StoredComment {
  return {
    id: normalizeCommentId(c.id),
    parentId: normalizeCommentId(c.parentId),
    feedbackId: c.feedbackId,
    authorId: c.authorId,
    authorName: c.authorName,
    fromPage: c.mine || ownIds.has(c.authorId),
    text: c.text,
    hasMedia: c.hasMedia,
    createdAt: c.createdAt,
  };
}

/** Gom bình luận phẳng của readFacebookHtml thành cây bình luận gốc + trả lời khớp kiểu FacebookComment */
function toTree(list: StoredComment[], postUrl: string): FacebookComment[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  const rootOf = (c: StoredComment): StoredComment => {
    let at = c;
    for (let i = 0; i < 5 && at.parentId; i++) {
      const up = byId.get(at.parentId);
      if (!up) break;
      at = up;
    }
    return at;
  };
  const mapItem = (c: StoredComment, replies: FacebookComment[]): FacebookComment => ({
    id: c.id,
    text: c.text || (c.hasMedia ? '[Ảnh hoặc nhãn dán]' : ''),
    fromPage: c.fromPage,
    authorName: c.authorName,
    createdAt: c.createdAt,
    image: '',
    link: postUrl,
    likes: c.likedByPage ? 1 : 0,
    likedByPage: Boolean(c.likedByPage),
    hidden: false,
    // Nhắn riêng từ bình luận cần Graph API
    canPrivateReply: false,
    replies,
  });

  const roots = new Map<string, { root: StoredComment; replies: StoredComment[] }>();
  for (const c of list) {
    const r = rootOf(c);
    const bucket = roots.get(r.id) || { root: r, replies: [] };
    if (c !== r) bucket.replies.push(c);
    roots.set(r.id, bucket);
  }
  return [...roots.values()]
    .map(({ root, replies }) =>
      mapItem(
        root,
        replies
          .sort((a, b) => a.createdAt - b.createdAt)
          .map((r) => mapItem(r, []))
      )
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

function toCommentedPosts(page: FacebookPage, wall: StoredWall): CommentedPost[] {
  return wall.posts
    .filter((p) => p.comments.length > 0)
    .map((p) => {
      const post: FacebookPost = {
        id: p.id,
        pageId: page.id,
        pageName: page.name,
        message: p.message,
        createdAt: p.createdAt,
        scheduledAt: 0,
        permalink: p.url,
        picture: '',
        comments: p.comments.length,
        reactions: 0,
        shares: 0,
      };
      return { post, comments: toTree(p.comments, p.url) };
    });
}

async function readSinglePost(
  session: ReturnType<typeof requireCookieNickForPage>,
  page: FacebookPage,
  url: string,
  known?: StoredPost
): Promise<StoredPost> {
  const { rec, html } = await openAsPage(session, page.id, url);
  const { comments } = readFacebookHtml(html, rec.uid);
  const story = pickStory(html, rec.uid, known?.storyId || '', url);
  const ownIds = new Set([page.id, rec.uid, ...(page.profileId ? [page.profileId] : [])]);
  const storyId = story.id || known?.storyId || '';
  return {
    id: `${page.id}_${storyId}`,
    storyId,
    url: story.url || url,
    feedbackId: story.feedbackId || known?.feedbackId || '',
    message: story.text || known?.message || '',
    createdAt: story.createdAt || known?.createdAt || Date.now(),
    readAt: Date.now(),
    comments: comments.map((c) => toStoredComment(c, ownIds)),
  };
}

/** Đọc bình luận trên các bài gần đây của Trang bằng cookie (có bộ nhớ đệm 2 phút). */
export async function recentCookieComments(page: FacebookPage): Promise<CommentedPost[]> {
  const current = wallOf(page.id);
  if (current.readAt && Date.now() - current.readAt < pageCommentTiming.refreshGapMs) {
    return toCommentedPosts(page, current);
  }
  const nick = requireCookieNickForPage(page.id);
  return exclusive(nick.id, async () => {
    const session = await openSession(nick.id);
    await rest();
    const { rec, html } = await openAsPage(
      session,
      page.id,
      `https://www.facebook.com/${page.id}`
    );
    const { stories } = readFacebookHtml(html, rec.uid);
    const ownIds = new Set([page.id, rec.uid, ...(page.profileId ? [page.profileId] : [])]);

    let posts = [...current.posts];
    for (const s of stories) {
      if (s.groupId || (s.owner && !ownIds.has(s.owner))) continue;
      const old = posts.find((p) => p.storyId === s.id);
      posts = putPost(posts, {
        id: `${page.id}_${s.id}`,
        storyId: s.id,
        url: s.url || `https://www.facebook.com/${page.id}/posts/${s.id}`,
        feedbackId: s.feedbackId || old?.feedbackId || '',
        message: s.text || old?.message || '',
        createdAt: s.createdAt || old?.createdAt || Date.now(),
        readAt: old?.readAt || 0,
        comments: old?.comments || [],
      });
    }

    // Ghép thêm bài Trang vừa tự đăng qua cookie mà tường chưa kịp hiện
    const ownUrls = recentDoneCookiePosts(page.id)
      .map((p) => p.url)
      .filter((u) => !posts.some((p) => p.url === u))
      .slice(0, 2);

    const targets: Array<{ url: string; known?: StoredPost }> = [
      ...ownUrls.map((url) => ({ url })),
      ...[...posts]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((known) => ({ url: known.url, known })),
    ].slice(0, MAX_READ);

    for (const t of targets) {
      await rest();
      try {
        posts = putPost(posts, await readSinglePost(session, page, t.url, t.known));
      } catch (err) {
        const msg = (err as Error).message;
        if (/đăng xuất|xác minh/.test(msg)) throw err;
      }
    }

    const updated = saveWall(page.id, { readAt: Date.now(), posts });
    return toCommentedPosts(page, updated);
  });
}

/** Đọc bình luận của một bài cụ thể của Trang bằng cookie. */
export async function postCookieComments(
  page: FacebookPage,
  postId: string
): Promise<FacebookComment[]> {
  const wall = wallOf(page.id);
  const storyPart = postId.includes('_') ? postId.split('_').pop() || postId : postId;
  const known = wall.posts.find((p) => p.id === postId || p.storyId === storyPart);
  if (known && Date.now() - known.readAt < pageCommentTiming.postReloadGapMs) {
    return toTree(known.comments, known.url);
  }
  const nick = requireCookieNickForPage(page.id);
  const url = known?.url || `https://www.facebook.com/${page.id}/posts/${storyPart}`;
  return exclusive(nick.id, async () => {
    const session = await openSession(nick.id);
    await rest();
    const post = await readSinglePost(session, page, url, known);
    saveWall(page.id, { ...wall, posts: putPost(wall.posts, post) });
    return toTree(post.comments, post.url);
  });
}

/** Bình luận mới dưới bài hoặc trả lời một bình luận của Trang bằng cookie. */
export async function writeCookieComment(
  page: FacebookPage,
  targetId: string,
  text: string,
  photo?: UploadedFile
): Promise<{ id: string }> {
  const nick = requireCookieNickForPage(page.id);
  if (photo && !photo.mimeType.startsWith('image/')) {
    throw new Error('Bình luận bằng cookie chỉ kèm được ảnh');
  }
  const wall = wallOf(page.id);
  const storyPart = targetId.includes('_') ? targetId.split('_').pop() || targetId : targetId;
  let post = wall.posts.find((p) => p.id === targetId || p.storyId === storyPart);
  let targetComment: StoredComment | undefined;
  if (!post) {
    for (const p of wall.posts) {
      const found = p.comments.find((c) => c.id === targetId);
      if (found) {
        post = p;
        targetComment = found;
        break;
      }
    }
  }
  const feedbackId = targetComment ? targetComment.feedbackId : post?.feedbackId;
  if (!post || !feedbackId) {
    throw new Error('Không tìm thấy mã bình luận để trả lời, hãy tải lại bình luận của Trang trước');
  }

  const recent = sentTodayTimes(nick.id);
  if (tooManySent(nick.id)) {
    throw new Error('Nick quản lý đã bình luận quá nhiều trong 24 giờ qua để tránh bị khoá');
  }
  const waitMs = Math.max(0, ...recent) + REPLY_GAP_MS - Date.now();
  if (waitMs > 0) throw new Error(`Chờ thêm ${Math.ceil(waitMs / 1000)} giây rồi gửi tiếp`);

  const localId = `local_${crypto.randomUUID()}`;
  await exclusive(nick.id, async () => {
    const session = await openSession(nick.id);
    await rest();
    const { rec } = await openAsPage(session, page.id, post!.url);
    const mediaId = photo ? await uploadPhoto(rec, photo) : '';
    noteSent(nick.id);
    await createComment(rec, { feedbackId, groupId: '', text, mediaId });

    const made: StoredComment = {
      id: localId,
      parentId: targetComment ? targetComment.parentId || targetComment.id : '',
      feedbackId: '',
      authorId: rec.uid,
      authorName: page.name,
      fromPage: true,
      text,
      hasMedia: Boolean(photo),
      createdAt: Date.now(),
    };
    const latest = wallOf(page.id);
    const cur = latest.posts.find((p) => p.id === post!.id) || post!;
    saveWall(page.id, {
      ...latest,
      posts: putPost(latest.posts, { ...cur, comments: [...cur.comments, made] }),
    });
  });

  return { id: localId };
}

/** Thích một bình luận trên bài của Trang bằng cookie. */
export async function likeCookieComment(page: FacebookPage, commentId: string): Promise<void> {
  const nick = requireCookieNickForPage(page.id);
  const wall = wallOf(page.id);
  let post: StoredPost | undefined;
  let target: StoredComment | undefined;
  for (const p of wall.posts) {
    const found = p.comments.find((c) => c.id === commentId);
    if (found) {
      post = p;
      target = found;
      break;
    }
  }
  if (!post || !target?.feedbackId) {
    throw new Error('Không tìm thấy mã bình luận để thích, hãy tải lại bài');
  }
  if (tooManyReacted(nick.id)) {
    throw new Error('Nick quản lý đã thả cảm xúc quá nhiều trong 24 giờ qua');
  }
  await exclusive(nick.id, async () => {
    const session = await openSession(nick.id);
    await rest();
    const { rec } = await openAsPage(session, page.id, post!.url);
    noteReacted(nick.id);
    await reactFeedback(rec, { feedbackId: target!.feedbackId, reaction: 'like' });
    const latest = wallOf(page.id);
    const cur = latest.posts.find((p) => p.id === post!.id) || post!;
    saveWall(page.id, {
      ...latest,
      posts: putPost(latest.posts, {
        ...cur,
        comments: cur.comments.map((c) => (c.id === commentId ? { ...c, likedByPage: true } : c)),
      }),
    });
  });
}

/** Tên người bình luận có sẵn trong phần đã đọc bằng cookie, không gọi mạng. */
export function savedCookieAuthors(pageId: string, postId: string): CommentAuthorSource[] {
  const storyPart = postKeyOf(postId);
  const known = wallOf(pageId).posts.find((p) => p.id === postId || p.storyId === storyPart);
  return known?.comments || [];
}

export interface CookiePostAuthors {
  /** comments null = bài này chưa mở được */
  results: Array<{ postId: string; comments: CommentAuthorSource[] | null }>;
  /** Vì sao dừng giữa chừng, rỗng = đã đọc hết */
  stopped: '' | 'busy' | 'signedOut' | 'notManager';
}

/**
 * Đọc vài bài bằng nick quản lý để lấy tên người bình luận cho đường Graph.
 * Mỗi lần chỉ giữ nick cho một bài, nick có việc khác thì nhường ngay.
 */
export async function readCookiePostAuthors(
  page: FacebookPage,
  nickId: string,
  targets: ReadonlyArray<{ postId: string; url: string }>
): Promise<CookiePostAuthors> {
  const results: CookiePostAuthors['results'] = [];
  const done = (stopped: CookiePostAuthors['stopped']): CookiePostAuthors => ({ results, stopped });
  let session: Awaited<ReturnType<typeof openSession>> | null = null;
  let failures = 0;
  for (const t of targets) {
    await rest();
    if (isNickBusy(nickId)) return done('busy');
    const storyPart = postKeyOf(t.postId);
    const url =
      normalizeFacebookPostUrl(t.url) || `https://www.facebook.com/${page.id}/posts/${storyPart}`;
    let comments: CommentAuthorSource[] | null = null;
    try {
      comments = await exclusive(nickId, async () => {
        session ||= await openSession(nickId);
        const { rec, html } = await openAsPage(session, page.id, url);
        return readFacebookHtml(html, rec.uid).comments.map((c) => ({
          id: normalizeCommentId(c.id),
          authorName: c.authorName,
        }));
      });
      failures = 0;
    } catch (err) {
      if (isCookieAuthStopError(err)) return done('signedOut');
      if (isCookieNotManagerError(err)) return done('notManager');
      failures++;
    }
    results.push({ postId: t.postId, comments });
    if (failures >= 2) break;
  }
  return done('');
}
