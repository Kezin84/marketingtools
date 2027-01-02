import { FacebookError, graph } from './graphClient';
import {
  assertGraphId,
  canReadComments,
  canUseCommentApi,
  flagsOf,
  guarded,
  hasPageApi,
  requireEnabledPage,
  requirePage,
  setConversationFlags,
  type UploadedFile,
} from './facebookService';
import { feedOptions, toPost, uploadPhoto, type FacebookPost } from './facebookPosts';
import { allCommentsKey, isCommentKey, type FacebookPage } from './facebookStore';
import {
  likeCookieComment,
  postCookieComments,
  recentCookieComments,
  writeCookieComment,
} from './pageCookieComments';
import { applyKnownCommentAuthors, scheduleCommentAuthorFill } from './commentAuthors';

const MAX_COMMENT = 8000;
const MAX_PRIVATE = 2000;
const CACHE_MS = 8_000;

export interface FacebookComment {
  id: string;
  text: string;
  fromPage: boolean;
  /** Rỗng = Facebook không cho biết tên */
  authorName: string;
  createdAt: number;
  image: string;
  link: string;
  likes: number;
  likedByPage: boolean;
  hidden: boolean;
  canPrivateReply: boolean;
  replies: FacebookComment[];
}

export interface CommentedPost {
  post: FacebookPost;
  comments: FacebookComment[];
}

interface RawComment {
  id: string;
  message?: string;
  created_time: string;
  from?: { id?: string; name?: string };
  permalink_url?: string;
  attachment?: { url?: string; media?: { image?: { src?: string } } };
  like_count?: number;
  user_likes?: boolean;
  is_hidden?: boolean;
  can_reply_privately?: boolean;
  comments?: { data?: RawComment[] };
}

const BASIC = 'id,message,created_time,from';
const FULL = `${BASIC},attachment,like_count,user_likes,is_hidden`;
const FIELD_LEVELS = [`${FULL},permalink_url,can_reply_privately`, FULL, BASIC];
let fieldLevel = 0;
/** Số bài gần nhất và số bình luận mỗi bài, Facebook chê nhiều quá thì bớt */
const RECENT_SIZES = [
  [25, 15],
  [10, 10],
  [5, 5],
] as const;
const sizeLevel = new Map<string, number>();

const withReplies = (fields: string): string => `${fields},comments.limit(20){${fields}}`;

function toComment(c: RawComment, pageId: string): FacebookComment {
  const src = c.attachment?.media?.image?.src || '';
  return {
    id: c.id,
    text: c.message || '',
    fromPage: c.from?.id === pageId,
    authorName: c.from?.name || '',
    createdAt: Date.parse(c.created_time) || 0,
    image: /^https:\/\//i.test(src) ? src : '',
    link: /^https:\/\//i.test(c.permalink_url || '') ? String(c.permalink_url) : '',
    likes: c.like_count || 0,
    likedByPage: Boolean(c.user_likes),
    hidden: Boolean(c.is_hidden),
    canPrivateReply: c.can_reply_privately !== false,
    replies: (c.comments?.data || [])
      .map((r) => toComment(r, pageId))
      .sort((a, b) => a.createdAt - b.createdAt),
  };
}

/** Trường phụ bị từ chối thì bớt dần, vẫn phải đọc được chữ. */
async function withFields<T>(load: (fields: string) => Promise<T>): Promise<T> {
  for (let level = fieldLevel; ; level++) {
    try {
      const res = await load(FIELD_LEVELS[level]);
      fieldLevel = level;
      return res;
    } catch (err) {
      const canDrop = err instanceof FacebookError && err.code === 100 && !err.subcode;
      if (!canDrop || level >= FIELD_LEVELS.length - 1) throw err;
    }
  }
}

const recentCache = new Map<string, { at: number; value: CommentedPost[] }>();
export const dropCommentCache = (pageId: string): void => void recentCache.delete(pageId);
export function keepCommentCache(pageId: string): void {
  const cached = recentCache.get(pageId);
  if (cached) cached.at = Date.now();
}

let commentAuthorsListener: ((pageId: string) => void) | null = null;
/** Nghe lúc vừa lấy thêm được tên người bình luận, để web tải lại */
export function setCommentAuthorsListener(fn: ((pageId: string) => void) | null): void {
  commentAuthorsListener = fn;
}

/** Facebook giấu tên người bình luận với app chưa được duyệt: điền tên đã biết, tên còn thiếu lấy ngầm sau. */
function withNames(page: FacebookPage, posts: CommentedPost[]): CommentedPost[] {
  const named = posts.map((x) => ({
    ...x,
    comments: applyKnownCommentAuthors(page.id, x.post.id, x.comments),
  }));
  scheduleCommentAuthorFill(
    page,
    named.map((x) => ({
      postId: x.post.id,
      permalink: x.post.permalink,
      comments: x.comments,
    })),
    (pageId) => {
      dropCommentCache(pageId);
      commentAuthorsListener?.(pageId);
    }
  );
  return named;
}

/** Hỏi nhẹ: số bình luận của các bài gần đây có đổi không. */
export async function peekComments(pageId: string): Promise<string> {
  const page = requirePage(pageId);
  const res = await guarded(() =>
    graph<{
      data: Array<{
        id: string;
        updated_time?: string;
        comments?: { summary?: { total_count?: number } };
      }>;
    }>(`${pageId}/published_posts`, {
      ...feedOptions(page),
      params: { fields: 'id,updated_time,comments.limit(0).summary(true)', limit: '25' },
    })
  );
  return res.data
    .map((p) => `${p.id}@${p.updated_time || ''}@${p.comments?.summary?.total_count || 0}`)
    .join('|');
}

/** Giờ đánh dấu đã xử lý: mã bình luận → giờ, "" = cả Trang */
const doneOf = (pageId: string): Record<string, number> =>
  Object.fromEntries(
    Object.entries(flagsOf(pageId))
      .filter(([id, f]) => f.doneAt && isCommentKey(id))
      .map(([id, f]) => [id === allCommentsKey(pageId) ? '' : id, f.doneAt as number])
  );

type RawCommentedPost = Parameters<typeof toPost>[0] & { comments?: { data?: RawComment[] } };

/** at của từng bình luận; "" = mọi bình luận của Trang tới giờ đó. */
export function markCommentsDone(pageId: string, commentId: string, at: number): void {
  setConversationFlags(pageId, commentId || allCommentsKey(pageId), { doneAt: at });
}

/** Bình luận ở các bài gần đây của một Trang. */
export async function recentComments(
  pageId: string
): Promise<{ posts: CommentedPost[]; done: Record<string, number> }> {
  const page = requireEnabledPage(pageId);
  if (!hasPageApi(pageId) || !canReadComments()) {
    const posts = await recentCookieComments(page);
    return { posts, done: doneOf(pageId) };
  }
  const cached = recentCache.get(pageId);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return { posts: cached.value, done: doneOf(pageId) };
  }
  const load = (level: number) => {
    const [posts, comments] = RECENT_SIZES[level];
    return withFields((fields) =>
      guarded(() =>
        graph<{ data: RawCommentedPost[] }>(`${pageId}/published_posts`, {
          ...feedOptions(page),
          params: {
            fields:
              'id,message,story,created_time,permalink_url,full_picture,' +
              `comments.limit(${comments}).order(reverse_chronological){${withReplies(fields)}}`,
            limit: String(posts),
          },
        })
      )
    );
  };
  let res: Awaited<ReturnType<typeof load>>;
  for (let level = sizeLevel.get(pageId) || 0; ; level++) {
    try {
      res = await load(level);
      sizeLevel.set(pageId, level);
      break;
    } catch (err) {
      const tooMuch = err instanceof FacebookError && err.code === 1;
      if (!tooMuch || level === RECENT_SIZES.length - 1) throw err;
    }
  }
  const value = withNames(
    page,
    res.data
      .filter((p) => p.comments?.data?.length)
      .map((p) => ({
        post: toPost(p, page),
        comments: (p.comments?.data || []).map((c) => toComment(c, pageId)),
      }))
  );
  recentCache.set(pageId, { at: Date.now(), value });
  return { posts: value, done: doneOf(pageId) };
}

/** Mọi bình luận của một bài. */
export async function postComments(
  pageId: string,
  postId: string,
  after = ''
): Promise<{ comments: FacebookComment[]; after: string; done: Record<string, number> }> {
  const page = requireEnabledPage(pageId);
  assertGraphId(postId, 'Bài đăng');
  if (!hasPageApi(pageId) || !canReadComments()) {
    return { comments: await postCookieComments(page, postId), after: '', done: doneOf(pageId) };
  }
  if (after) assertGraphId(after, 'Trang tiếp theo');
  const res = await withFields((fields) =>
    guarded(() =>
      graph<{ data: RawComment[]; paging?: { next?: string; cursors?: { after?: string } } }>(
        `${postId}/comments`,
        {
          ...feedOptions(page),
          params: {
            fields: withReplies(fields),
            order: 'reverse_chronological',
            limit: '25',
            ...(after ? { after } : {}),
          },
        }
      )
    )
  );
  const post =
    recentCache.get(pageId)?.value.find((x) => x.post.id === postId)?.post ||
    toPost({ id: postId, created_time: '' }, page);
  const [named] = withNames(page, [
    { post, comments: res.data.map((c) => toComment(c, pageId)) },
  ]);
  return {
    comments: named!.comments,
    after: res.paging?.next ? res.paging.cursors?.after || '' : '',
    done: doneOf(pageId),
  };
}

/** targetId là bài đăng (bình luận mới) hoặc bình luận (trả lời). */
export async function writeComment(
  pageId: string,
  targetId: string,
  text: string,
  photo?: UploadedFile
): Promise<{ id: string }> {
  const page = requireEnabledPage(pageId);
  assertGraphId(targetId, 'Bình luận');
  const clean = text.trim();
  if (!clean && !photo) throw new Error('Chưa nhập nội dung');
  if (clean.length > MAX_COMMENT) throw new Error(`Nội dung dài quá ${MAX_COMMENT} ký tự`);
  if (!hasPageApi(pageId) || !canUseCommentApi()) {
    return writeCookieComment(page, targetId, clean, photo);
  }
  const attachment = photo ? { attachment_id: await uploadPhoto(page, photo, false) } : {};
  const res = await guarded(() =>
    graph<{ id: string }>(`${targetId}/comments`, {
      ...feedOptions(page),
      method: 'POST',
      body: { ...(clean ? { message: clean } : {}), ...attachment },
    })
  );
  dropCommentCache(pageId);
  return { id: res.id };
}

function prepare(
  pageId: string,
  id: string,
  text: string,
  max: number,
  mayBeEmpty = false
): { page: FacebookPage; clean: string } {
  const page = requirePage(pageId);
  assertGraphId(id, 'Bình luận');
  const clean = text.trim();
  if (!clean && !mayBeEmpty) throw new Error('Chưa nhập nội dung');
  if (clean.length > max) throw new Error(`Nội dung dài quá ${max} ký tự`);
  return { page, clean };
}

/** Nhắn tin riêng cho người bình luận: mỗi bình luận một lần, trong 7 ngày. */
export async function privateReply(pageId: string, commentId: string, text: string): Promise<void> {
  const { page, clean } = prepare(pageId, commentId, text, MAX_PRIVATE);
  await guarded(() =>
    graph(`${pageId}/messages`, {
      ...feedOptions(page),
      usageFor: pageId,
      method: 'POST',
      body: { recipient: { comment_id: commentId }, message: { text: clean } },
    })
  );
  dropCommentCache(pageId);
}

export type CommentAction = 'like' | 'unlike' | 'hide' | 'unhide' | 'delete' | 'edit';

export async function actOnComment(
  pageId: string,
  commentId: string,
  action: string,
  text = ''
): Promise<void> {
  const page = requireEnabledPage(pageId);
  assertGraphId(commentId, 'Bình luận');
  if (!hasPageApi(pageId) || !canUseCommentApi()) {
    if (action === 'like') {
      await likeCookieComment(page, commentId);
      return;
    }
    throw new Error(
      'Thao tác này cần kết nối API của Trang (bản cookie hiện hỗ trợ đọc, trả lời và thích bình luận)'
    );
  }
  const options = feedOptions(page);
  const run = (path: string, extra: { method: 'POST' | 'DELETE'; body?: unknown }) =>
    guarded(() => graph(path, { ...options, ...extra }));
  switch (action as CommentAction) {
    case 'like':
      await run(`${commentId}/likes`, { method: 'POST' });
      break;
    case 'unlike':
      await run(`${commentId}/likes`, { method: 'DELETE' });
      break;
    case 'hide':
    case 'unhide':
      await run(commentId, { method: 'POST', body: { is_hidden: action === 'hide' } });
      break;
    case 'delete':
      await run(commentId, { method: 'DELETE' });
      break;
    case 'edit': {
      const { clean } = prepare(pageId, commentId, text, MAX_COMMENT);
      await run(commentId, { method: 'POST', body: { message: clean } });
      break;
    }
    default:
      throw new Error('Thao tác không hợp lệ');
  }
  dropCommentCache(pageId);
}
