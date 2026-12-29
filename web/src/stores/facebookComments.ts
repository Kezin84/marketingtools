import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useToastStore } from '@/stores/toast';
import { announceFacebook } from '@/utils/facebookAlert';
import { useFacebookScope } from '@/utils/facebookScope';
import {
  facebookApi,
  type FacebookComment,
  type FacebookCommentAction,
  type FacebookPost,
} from '@/utils/facebookApi';

export const UNKNOWN_AUTHOR = 'Người dùng Facebook';
/** activeId khi đang viết bình luận mới dưới bài, không phải trả lời ai */
export const NEW_COMMENT = 'new';
const SCOPE_KEY = 'telehub_facebook_comment_scope';
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export interface CommentThread {
  post: FacebookPost;
  comment: FacebookComment;
  lastAt: number;
  waiting: boolean;
}

export const authorOf = (c: FacebookComment, post: FacebookPost): string =>
  c.fromPage ? post.pageName : c.authorName || UNKNOWN_AUTHOR;

export const useFacebookCommentsStore = defineStore('facebookComments', () => {
  const fb = useFacebookStore();
  const toast = useToastStore();
  const personal = useFacebookPersonalStore();

  const nicks = computed(() => personal.accounts.filter((a) => a.hasCookie));
  const { scope, nickId, pageId, setScope } = useFacebookScope(SCOPE_KEY, nicks);

  /** Bấm chọn ở danh sách: thoát luôn khỏi bài đang xem riêng */
  function selectScope(next: string): void {
    if (focus.value) clearFocus();
    setScope(next);
  }

  const byPage = ref<Record<string, Array<{ post: FacebookPost; comments: FacebookComment[] }>>>({});
  /** Trang → mã bình luận → giờ đánh dấu đã xử lý, mã rỗng = cả Trang */
  const done = ref<Record<string, Record<string, number>>>({});
  const errors = ref<Record<string, string>>({});
  const loadingIds = ref<Set<string>>(new Set());
  const loading = computed(() => loadingIds.value.size > 0);

  /** Đang xem riêng một bài, tải đủ bình luận của bài đó */
  const focus = ref<{ post: FacebookPost; comments: FacebookComment[]; after: string } | null>(null);
  const focusLoading = ref(false);
  const activeId = ref<string | null>(null);
  const viewing = ref(false);
  const drafts = ref<Record<string, string>>({});
  const sending = ref(false);

  const customerTimes = (c: FacebookComment): number[] =>
    [c, ...c.replies].filter((x) => !x.fromPage).map((x) => x.createdAt);

  function toThread(post: FacebookPost, comment: FacebookComment): CommentThread {
    const all = [comment, ...comment.replies];
    const lastCustomer = Math.max(0, ...customerTimes(comment));
    const lastPage = Math.max(0, ...all.filter((x) => x.fromPage).map((x) => x.createdAt));
    const marks = done.value[post.pageId] || {};
    return {
      post,
      comment,
      lastAt: Math.max(...all.map((x) => x.createdAt)),
      waiting:
        !comment.hidden &&
        lastCustomer > Math.max(lastPage, marks[comment.id] || 0, marks[''] || 0),
    };
  }
  const newestFirst = (list: CommentThread[]) => list.sort((a, b) => b.lastAt - a.lastAt);

  const recentThreads = computed(() =>
    newestFirst(
      fb.commentEnabledPages.flatMap((p) =>
        (byPage.value[p.id] || []).flatMap((x) => x.comments.map((c) => toThread(x.post, c)))
      )
    )
  );
  const threads = computed(() => {
    const f = focus.value;
    return f ? newestFirst(f.comments.map((c) => toThread(f.post, c))) : recentThreads.value;
  });
  const waitingCount = computed(() => recentThreads.value.filter((t) => t.waiting).length);
  const waitingByPage = computed<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const t of recentThreads.value) {
      if (t.waiting) map[t.post.pageId] = (map[t.post.pageId] || 0) + 1;
    }
    return map;
  });
  const activeThread = computed(
    () => threads.value.find((t) => t.comment.id === activeId.value) || null
  );
  const activePost = computed(() =>
    activeId.value === NEW_COMMENT ? focus.value?.post || null : activeThread.value?.post || null
  );

  const pageOn = (id: string): boolean => fb.commentEnabledPages.some((p) => p.id === id);

  function alertNew(pageId: string, fresh: CommentThread[], since: number, known: Set<string>): void {
    const page = fb.commentEnabledPages.find((p) => p.id === pageId);
    if (!page) return;
    const incoming = fresh.flatMap(({ post, comment }) =>
      [comment, ...comment.replies]
        .filter((c) => !c.fromPage && c.createdAt > since && !known.has(c.id))
        .map((c) => ({ post, comment, c }))
    );
    announceFacebook(
      page,
      incoming.map(({ post, comment, c }) => ({
        id: `fbc_${c.id}`,
        name: authorOf(c, post),
        avatarUrl: '',
        text: `💬 ${c.text || '[Ảnh hoặc nhãn dán]'}`,
        count: 1,
        at: c.createdAt,
        url: commentUrl(post, comment.id),
        onScreen: viewing.value && activeId.value === comment.id,
      })),
      fb.openUrl
    );
  }

  const commentUrl = (post: FacebookPost, commentId = ''): string =>
    `/facebook/comments?${new URLSearchParams({
      page: post.pageId,
      post: post.id,
      ...(commentId ? { comment: commentId } : {}),
    }).toString()}`;

  async function refreshOne(pageId: string): Promise<void> {
    if (loadingIds.value.has(pageId)) return;
    loadingIds.value = new Set([...loadingIds.value, pageId]);
    let error = '';
    try {
      const res = await facebookApi.recentComments(pageId);
      if (!pageOn(pageId)) return;
      const before = byPage.value[pageId];
      byPage.value = { ...byPage.value, [pageId]: res.posts };
      done.value = { ...done.value, [pageId]: res.done };
      if (before) {
        const old = before.flatMap((x) => x.comments.flatMap((c) => [c, ...c.replies]));
        const since = Math.max(0, ...old.map((c) => c.createdAt));
        const fresh = res.posts.flatMap((x) => x.comments.map((c) => toThread(x.post, c)));
        alertNew(pageId, fresh, since, new Set(old.map((c) => c.id)));
      }
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loadingIds.value = new Set([...loadingIds.value].filter((id) => id !== pageId));
      const { [pageId]: _old, ...others } = errors.value;
      errors.value = error ? { ...others, [pageId]: error } : others;
    }
  }

  async function refresh(ids = fb.commentEnabledPages.map((p) => p.id)): Promise<void> {
    const queue = ids.filter(pageOn);
    if (!queue.length && !(focus.value && ids.includes(focus.value.post.pageId))) return;
    const next = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) await refreshOne(id);
    };
    const focused = focus.value && ids.includes(focus.value.post.pageId);
    await Promise.all([next(), next(), next(), focused ? loadFocus() : null]);
  }

  /** Tải nền chỉ cho các Trang API (tránh mở Facebook bằng cookie khi chưa xem trang Bình luận). */
  async function ensure(): Promise<void> {
    if (!fb.status?.canComment) return;
    const missing = fb.apiEnabledPages.map((p) => p.id).filter((id) => !byPage.value[id]);
    if (missing.length > 0) await refresh(missing);
  }

  /** Khi người dùng thật sự mở trang Bình luận thì tải thêm các Trang cookie chưa có dữ liệu. */
  async function ensureVisible(): Promise<void> {
    const missing = fb.commentEnabledPages
      .map((p) => p.id)
      .filter((id) => !byPage.value[id] && !errors.value[id]);
    if (missing.length > 0) await refresh(missing);
  }

  async function loadFocus(more = false): Promise<void> {
    const target = focus.value;
    if (!target || (more && !target.after)) return;
    focusLoading.value = true;
    const { pageId, id } = target.post;
    try {
      const res = await facebookApi.postComments(pageId, id, more ? target.after : '');
      const now = focus.value;
      if (now?.post.id !== id) return;
      const ids = new Set(res.comments.map((c) => c.id));
      const kept = now.comments.filter((c) => !ids.has(c.id));
      // Tải lại phần đầu: bình luận mới hơn mốc cũ nhất vừa nhận mà không còn thì đã bị xoá
      const oldest = Math.min(...res.comments.map((c) => c.createdAt));
      const older = more ? kept : res.after ? kept.filter((c) => c.createdAt < oldest) : [];
      focus.value = {
        post: now.post,
        comments: more ? [...older, ...res.comments] : [...res.comments, ...older],
        after: more || older.length === 0 ? res.after : now.after,
      };
      done.value = { ...done.value, [pageId]: res.done };
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      if (focus.value?.post.id === id) focusLoading.value = false;
    }
  }

  function focusPost(post: FacebookPost, commentId: string | null = null): void {
    if (scope.value !== `page:${post.pageId}`) setScope('all');
    const known = (byPage.value[post.pageId] || []).find((x) => x.post.id === post.id);
    focus.value = { post: known?.post || post, comments: known?.comments || [], after: '' };
    activeId.value = commentId;
    void loadFocus();
  }

  function clearFocus(): void {
    focus.value = null;
    focusLoading.value = false;
    activeId.value = null;
  }

  /** Mở từ link thông báo, lúc đó có thể chưa tải bài nào. */
  function focusById(pageId: string, postId: string, commentId: string | null): void {
    const page = fb.commentEnabledPages.find((p) => p.id === pageId);
    if (!page) return;
    focusPost(
      {
        id: postId,
        pageId,
        pageName: page.name,
        message: '',
        createdAt: 0,
        scheduledAt: 0,
        permalink: '',
        picture: '',
        comments: 0,
        reactions: 0,
        shares: 0,
      },
      commentId
    );
  }

  /** Sửa một bình luận ở mọi danh sách đang giữ, fn trả về null = bỏ đi. */
  function patchComment(id: string, fn: (c: FacebookComment) => FacebookComment | null): void {
    const walk = (list: FacebookComment[]): FacebookComment[] =>
      list.flatMap((c) => {
        const next = c.id === id ? fn(c) : c;
        return next ? [{ ...next, replies: walk(next.replies) }] : [];
      });
    byPage.value = Object.fromEntries(
      Object.entries(byPage.value).map(([pageId, posts]) => [
        pageId,
        posts.map((x) => ({ ...x, comments: walk(x.comments) })),
      ])
    );
    if (focus.value) focus.value = { ...focus.value, comments: walk(focus.value.comments) };
  }

  const PATCHES: Record<
    FacebookCommentAction,
    (c: FacebookComment, text: string) => FacebookComment | null
  > = {
    like: (c) => ({ ...c, likedByPage: true, likes: c.likes + 1 }),
    unlike: (c) => ({ ...c, likedByPage: false, likes: Math.max(0, c.likes - 1) }),
    hide: (c) => ({ ...c, hidden: true }),
    unhide: (c) => ({ ...c, hidden: false }),
    edit: (c, text) => ({ ...c, text }),
    delete: () => null,
  };

  async function act(
    pageId: string,
    comment: FacebookComment,
    action: FacebookCommentAction,
    text = ''
  ): Promise<boolean> {
    try {
      await facebookApi.actOnComment(pageId, comment.id, action, text);
      patchComment(comment.id, (c) => PATCHES[action](c, text));
      if (action === 'delete' && activeId.value === comment.id) activeId.value = null;
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
  }

  async function markDone(thread: CommentThread, on: boolean): Promise<void> {
    const { pageId } = thread.post;
    const { id } = thread.comment;
    const before = done.value[pageId] || {};
    const at = on ? Math.max(...customerTimes(thread.comment)) : 0;
    done.value = { ...done.value, [pageId]: { ...before, [id]: at } };
    try {
      await facebookApi.commentsDone(pageId, id, at);
    } catch (err) {
      done.value = { ...done.value, [pageId]: before };
      toast.error((err as Error).message);
    }
  }

  /** Coi mọi bình luận tới lúc này của các Trang là đã xử lý. */
  async function markAllDone(pageIds: string[]): Promise<void> {
    const failed: string[] = [];
    for (const pageId of pageIds) {
      // Tính tới bình luận mới nhất đang thấy, cái vừa tới mà chưa hiện thì không bị bỏ qua
      const at = Math.max(
        0,
        ...(byPage.value[pageId] || []).flatMap((x) => x.comments.flatMap(customerTimes))
      );
      if (!at) continue;
      try {
        await facebookApi.commentsDone(pageId, '', at);
        done.value = { ...done.value, [pageId]: { ...done.value[pageId], '': at } };
      } catch (err) {
        failed.push((err as Error).message);
      }
    }
    if (failed.length > 0) toast.error(failed[0]);
    else toast.success('Đã đánh dấu xử lý hết');
  }

  /** Gửi câu đang soạn. privateTo có giá trị = nhắn riêng cho người viết bình luận đó. */
  async function submit(photo: File | null, privateTo: FacebookComment | null): Promise<boolean> {
    const id = activeId.value;
    const post = activePost.value;
    const text = id ? (drafts.value[id] || '').trim() : '';
    if (!id || !post || sending.value || (!text && !photo)) return false;
    if (photo && photo.size > MAX_PHOTO_BYTES) {
      toast.error('Facebook chỉ nhận ảnh tối đa 10 MB');
      return false;
    }
    sending.value = true;
    try {
      if (privateTo) {
        await facebookApi.privateReply(post.pageId, privateTo.id, text);
        patchComment(privateTo.id, (c) => ({ ...c, canPrivateReply: false }));
        toast.success('Đã nhắn riêng, xem tiếp trong mục Tin nhắn');
      } else {
        const [file] = photo ? await uploadMediaFiles([photo]) : [];
        const targetId = id === NEW_COMMENT ? post.id : id;
        const res = await facebookApi.writeComment(
          post.pageId,
          targetId,
          text,
          file && { filename: file.filename, mimeType: file.mimeType, name: file.originalName }
        );
        const written: FacebookComment = {
          id: res.id,
          text,
          fromPage: true,
          authorName: post.pageName,
          createdAt: Date.now(),
          image: '',
          link: '',
          likes: 0,
          likedByPage: false,
          hidden: false,
          canPrivateReply: false,
          replies: [],
        };
        if (id === NEW_COMMENT) {
          if (focus.value) {
            focus.value = { ...focus.value, comments: [written, ...focus.value.comments] };
          }
          if (activeId.value === NEW_COMMENT) activeId.value = null;
        } else {
          patchComment(id, (c) => ({ ...c, replies: [...c.replies, written] }));
        }
        // Ảnh chỉ có link sau khi Facebook nhận xong
        if (photo) void refresh([post.pageId]);
      }
      if ((drafts.value[id] || '').trim() === text) drafts.value = { ...drafts.value, [id]: '' };
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      sending.value = false;
    }
  }

  function reset(): void {
    byPage.value = {};
    done.value = {};
    errors.value = {};
    drafts.value = {};
    clearFocus();
  }

  return {
    scope,
    nicks,
    nickId,
    pageId,
    selectScope,
    waitingByPage,
    errors,
    loading,
    focus,
    focusLoading,
    activeId,
    viewing,
    drafts,
    sending,
    threads,
    waitingCount,
    activeThread,
    activePost,
    commentUrl,
    refresh,
    ensure,
    ensureVisible,
    loadFocus,
    focusPost,
    focusById,
    clearFocus,
    act,
    markDone,
    markAllDone,
    submit,
    reset,
  };
});
