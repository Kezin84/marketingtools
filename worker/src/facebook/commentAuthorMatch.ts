import type { FacebookComment } from './facebookComments';

/**
 * Các hàm thuần để ghép tên người bình luận từ đường cookie vào bình luận đọc từ Graph API.
 * Chỉ ghép theo đúng mã bình luận trong cùng một bài viết, tuyệt đối không đoán theo chữ hay giờ.
 */
export interface CommentAuthorSource {
  id: string;
  authorName: string;
}

export interface CommentAuthorIndex {
  /** Mã đầy đủ đã chuẩn hoá -> tên, chuỗi rỗng = trùng tên khác nhau */
  exact: Map<string, string>;
  /** Phần số sau dấu gạch dưới -> tên, chuỗi rỗng = trùng tên khác nhau (mơ hồ, không dùng) */
  byTail: Map<string, string>;
}

export interface PostAuthorAttempt {
  at: number;
  /** Các mã bình luận thiếu tên đã thử ở lần gần nhất */
  triedIds: ReadonlySet<string>;
}

export interface EnrichCandidate {
  postId: string;
  missingIds: string[];
  newestMissingAt: number;
}

export const DEFAULT_MAX_ENRICH_POSTS = 5;
export const DEFAULT_RETRY_MISSING_MS = 6 * 60 * 60_000;

/** Phần mã bài viết để đối chiếu cùng một bài giữa Graph ("pageId_postId") và cookie ("postId"). */
export function postKeyOf(postId: string): string {
  const clean = postId.trim();
  if (!clean) return '';
  const at = clean.lastIndexOf('_');
  return at >= 0 ? clean.slice(at + 1) || clean : clean;
}

/** Phần số sau dấu gạch dưới của mã bình luận; bỏ qua mã tạm local_ hoặc chuỗi không phải số. */
export function commentTailId(commentId: string): string {
  const clean = commentId.trim();
  if (!clean || clean.startsWith('local_')) return '';
  const at = clean.lastIndexOf('_');
  const tail = at >= 0 ? clean.slice(at + 1) : clean;
  return /^\d+$/.test(tail) ? tail : '';
}

function putUnique(map: Map<string, string>, key: string, name: string): void {
  if (!key || !name) return;
  const prev = map.get(key);
  if (prev === undefined) {
    map.set(key, name);
  } else if (prev !== name) {
    // Cùng mã mà hai tên khác nhau thì đánh dấu mơ hồ để không đoán bừa
    map.set(key, '');
  }
}

/** Lập bảng tra cứu tên cho các bình luận của MỘT bài viết. */
export function indexCommentAuthors(items: ReadonlyArray<CommentAuthorSource>): CommentAuthorIndex {
  const exact = new Map<string, string>();
  const byTail = new Map<string, string>();
  for (const item of items) {
    const id = item.id.trim();
    const name = item.authorName.trim();
    if (!id || !name || id.startsWith('local_')) continue;
    putUnique(exact, id, name);
    putUnique(byTail, commentTailId(id), name);
  }
  return { exact, byTail };
}

/** Tìm tên cho một mã bình luận trong bảng của cùng bài viết: ưu tiên khớp trọn mã, rồi mới tới phần sau dấu _. */
export function resolveAuthorName(commentId: string, index: CommentAuthorIndex): string {
  const id = commentId.trim();
  if (!id || id.startsWith('local_')) return '';
  const direct = index.exact.get(id);
  if (direct) return direct;
  const tail = commentTailId(id);
  return tail ? index.byTail.get(tail) || '' : '';
}

/**
 * Bù tên cho bình luận (và trả lời) không phải của Trang mà đang thiếu tên.
 * Giữ nguyên bình luận của Trang hoặc đã có tên sẵn.
 */
export function mergeCommentAuthors(
  comments: readonly FacebookComment[],
  index: CommentAuthorIndex
): { comments: FacebookComment[]; filled: number; missingIds: string[] } {
  let filled = 0;
  const missingIds: string[] = [];

  const walk = (list: readonly FacebookComment[]): FacebookComment[] =>
    list.map((c) => {
      const replies = c.replies.length > 0 ? walk(c.replies) : c.replies;
      const repliesChanged = replies !== c.replies && replies.some((r, i) => r !== c.replies[i]);
      if (c.fromPage || c.authorName.trim()) {
        return repliesChanged ? { ...c, replies } : c;
      }
      const found = resolveAuthorName(c.id, index);
      if (found) {
        filled++;
        return { ...c, authorName: found, replies };
      }
      missingIds.push(c.id);
      return repliesChanged ? { ...c, replies } : c;
    });

  return { comments: walk(comments), filled, missingIds };
}

/** Thu thập các mã bình luận (và trả lời) không phải của Trang mà đang thiếu tên, kèm mốc giờ mới nhất. */
export function missingCommentInfo(comments: readonly FacebookComment[]): {
  ids: string[];
  newestAt: number;
} {
  const ids: string[] = [];
  let newestAt = 0;
  const visit = (list: readonly FacebookComment[]) => {
    for (const c of list) {
      if (!c.fromPage && !c.authorName.trim()) {
        ids.push(c.id);
        if (c.createdAt > newestAt) newestAt = c.createdAt;
      }
      if (c.replies.length > 0) visit(c.replies);
    }
  };
  visit(comments);
  return { ids, newestAt };
}

/**
 * Bài đã thử mà vẫn thiếu tên thì chờ ít nhất 6 giờ mới thử lại, trừ khi xuất hiện bình luận mới thiếu tên.
 */
export function shouldRetryPost(
  missingIds: readonly string[],
  prev: PostAuthorAttempt | undefined,
  now: number,
  cooldownMs = DEFAULT_RETRY_MISSING_MS
): boolean {
  if (missingIds.length === 0) return false;
  if (!prev) return true;
  if (now - prev.at >= cooldownMs) return true;
  return missingIds.some((id) => !prev.triedIds.has(id));
}

/** Chọn tối đa maxPosts bài đang thiếu tên và tới lượt thử, ưu tiên bài có bình luận thiếu tên mới nhất. */
export function pickPostsToEnrich<T extends EnrichCandidate>(
  posts: readonly T[],
  attempts: ReadonlyMap<string, PostAuthorAttempt>,
  now: number,
  maxPosts = DEFAULT_MAX_ENRICH_POSTS,
  cooldownMs = DEFAULT_RETRY_MISSING_MS
): T[] {
  const byKey = new Map<string, T>();
  for (const p of posts) {
    const key = postKeyOf(p.postId);
    if (!key || p.missingIds.length === 0) continue;
    if (!shouldRetryPost(p.missingIds, attempts.get(key), now, cooldownMs)) continue;
    const prev = byKey.get(key);
    if (!prev || p.newestMissingAt > prev.newestMissingAt) {
      byKey.set(key, p);
    }
  }
  return [...byKey.values()]
    .sort((a, b) => b.newestMissingAt - a.newestMissingAt)
    .slice(0, maxPosts);
}

/** Lỗi nick bị đăng xuất, đòi xác minh hoặc hỏng phiên: phải dừng ngay, không thử tiếp. */
export function isCookieAuthStopError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /đăng xuất|xác minh|checkpoint|không còn đăng nhập|hãy dán (?:lại )?cookie|chuyển về nick chính|chưa có cookie/i.test(
    msg
  );
}

/** Nick không có quyền chuyển sang Trang này. */
export function isCookieNotManagerError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /không chuyển sang Trang được/i.test(msg);
}

/** Chuẩn hoá link bài viết trên facebook.com và bỏ tham số comment_id/reply_comment_id nếu có. */
export function normalizeFacebookPostUrl(raw: string): string {
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || (host !== 'facebook.com' && !host.endsWith('.facebook.com'))) {
      return '';
    }
    if (url.pathname === '/') return '';
    url.searchParams.delete('comment_id');
    url.searchParams.delete('reply_comment_id');
    const search = url.searchParams.toString();
    return `https://www.facebook.com${url.pathname}${search ? `?${search}` : ''}`;
  } catch {
    return '';
  }
}
