import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerUnreachableError,
  type FacebookPost,
  type FacebookPostJob,
  type PersonalPost,
  type PostExtras,
} from '@/utils/facebookApi';
import { useFacebookScope } from '@/utils/facebookScope';
import {
  activeMentions,
  emptyExtras,
  toDraftFile,
  toUploaded,
  type DraftFile,
} from '@/utils/postExtras';
import { pickPostMedia } from '@/utils/postMedia';

export type PostKind = 'published' | 'scheduled';
const SCOPE_KEY = 'telehub_facebook_post_scope';
const POLL_MS = 1_500;
/** Mất kết nối điện thoại quá chừng này lần hỏi thì thôi, khoảng 1 phút */
const MAX_LOST = 20;

/** Một bài đang soạn, đăng được lên cả Trang và nick cá nhân. */
export interface FacebookDraft {
  text: string;
  files: DraftFile[];
  /** Trang được gắn thẻ, vị trí, cảm xúc */
  extras: PostExtras;
  /** Bạn bè được gắn thẻ, theo từng nick: bạn của nick này không gắn được bằng nick khác */
  friends: Record<string, PostExtras['tags']>;
  pageIds: string[];
  nickIds: string[];
  /** Bài của nick: nhắc mình đăng, hoặc điện thoại tự đăng */
  mode: PersonalPost['mode'];
  audience: PersonalPost['audience'];
  scheduleOn: boolean;
  scheduleAt: string;
  firstComment: string;
}
/** Một nơi của lần bấm Đăng gần nhất */
export interface PostTry extends FacebookPostJob {
  kind: 'page' | 'nick';
  id: string;
  name: string;
  /** Mã đăng của Trang, hoặc mã bài của nick */
  jobId: string;
  /** Mất liên lạc với điện thoại, chưa biết bài đã lên chưa */
  lost: boolean;
  at: number;
}
export interface PostRun {
  at: number;
  /** 0 = đăng ngay */
  scheduleAt: number;
  draft: FacebookDraft;
  rows: PostTry[];
}

interface PostList {
  items: Record<string, FacebookPost[]>;
  after: Record<string, string>;
  errors: Record<string, string>;
  loading: boolean;
}
const emptyList = (): PostList => ({ items: {}, after: {}, errors: {}, loading: false });
const emptyDraft = (): FacebookDraft => ({
  text: '',
  files: [],
  extras: emptyExtras(),
  friends: {},
  pageIds: [],
  nickIds: [],
  mode: 'remind',
  audience: 'FRIENDS',
  scheduleOn: false,
  scheduleAt: '',
  firstComment: '',
});
const isRunning = (r: PostTry): boolean => r.state === 'running';
const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export const useFacebookPostsStore = defineStore('facebookPosts', () => {
  const fb = useFacebookStore();
  const toast = useToastStore();
  const messenger = useMessengerStore();

  const personal = useFacebookPersonalStore();
  const personalPosts = usePersonalPostsStore();
  const nicks = computed(() => personal.accounts);
  const { scope, nickId, pageId, setScope } = useFacebookScope(SCOPE_KEY, nicks);

  const draft = ref(emptyDraft());
  const uploading = ref(false);
  const run = ref<PostRun | null>(null);
  const posting = computed(() => Boolean(run.value?.rows.some(isRunning)));

  const lists = ref<Record<PostKind, PostList>>({
    published: emptyList(),
    scheduled: emptyList(),
  });
  const wantedIds = (): string[] =>
    fb.postEnabledPages.map((p) => p.id).filter((id) => !pageId.value || pageId.value === id);

  function visible(kind: PostKind): FacebookPost[] {
    const all = wantedIds().flatMap((id) => lists.value[kind].items[id] || []);
    return kind === 'scheduled'
      ? all.sort((a, b) => a.scheduledAt - b.scheduledAt)
      : all.sort((a, b) => b.createdAt - a.createdAt);
  }
  const find = (id: string): FacebookPost | undefined =>
    Object.values(lists.value)
      .flatMap((l) => Object.values(l.items).flat())
      .find((p) => p.id === id);
  const canLoadMore = (kind: PostKind): boolean =>
    wantedIds().some((id) => lists.value[kind].after[id]);

  async function load(kind: PostKind, more = false, only = wantedIds()): Promise<void> {
    const list = lists.value[kind];
    if (more && list.loading) return;
    const queue = only.filter((id) => !more || list.after[id]);
    if (queue.length === 0) return;
    list.loading = true;
    const next = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          const res = await facebookApi.posts(id, kind, more ? list.after[id] : '');
          const fresh = new Set(res.items.map((p) => p.id));
          const known = more ? (list.items[id] || []).filter((p) => !fresh.has(p.id)) : [];
          list.items[id] = [...known, ...res.items];
          list.after[id] = res.after;
          delete list.errors[id];
        } catch (err) {
          list.errors[id] = (err as Error).message;
        }
      }
    };
    await Promise.all([next(), next(), next()]);
    list.loading = false;
  }

  async function addFiles(files: File[]): Promise<void> {
    if (uploading.value || files.length === 0) return;
    const ok = pickPostMedia(files, draft.value.files, toast.error);
    if (ok.length === 0) return;
    uploading.value = true;
    try {
      const uploaded = await uploadMediaFiles(ok);
      draft.value.files = [...draft.value.files, ...uploaded];
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      uploading.value = false;
    }
  }

  /** Gọi điện thoại cho tới khi biết chắc nơi này xong hay lỗi */
  async function send(row: PostTry, d: FacebookDraft, scheduleAt: number): Promise<void> {
    const create = async (): Promise<FacebookPostJob> => {
      const input = { files: d.files.map(toUploaded) };
      if (row.kind === 'page')
        return facebookApi.createPost({
          ...input,
          jobId: row.jobId,
          pageId: row.id,
          message: d.text.trim(),
          scheduleAt,
          firstComment: scheduleAt ? '' : d.firstComment.trim(),
          extras: { ...d.extras, tags: activeMentions(d.text, d.extras.tags) },
        });
      // Mã bài giữ nguyên nên gọi lại sau khi mất mạng không tạo hai bài
      await facebookApi.createPersonalPost({
        ...input,
        id: row.jobId,
        accountId: row.id,
        mode: d.mode,
        text: d.text.trim(),
        audience: d.audience,
        at: scheduleAt,
        extras: { ...d.extras, tags: d.friends[row.id] || [] },
      });
      await personalPosts.load();
      return { state: 'done', step: '', postId: row.jobId, error: '', unsure: false, warning: '' };
    };
    let lost = 0;
    let started = false;
    while (isRunning(row)) {
      try {
        const job = started ? await facebookApi.postJob(row.jobId) : await create();
        started = true;
        lost = 0;
        Object.assign(row, job, { at: Date.now() });
      } catch (err) {
        const retry = started || err instanceof WorkerUnreachableError;
        if (!retry || ++lost > MAX_LOST) {
          Object.assign(row, {
            state: 'failed',
            error: (err as Error).message,
            unsure: retry,
            lost: retry,
            at: Date.now(),
          } satisfies Partial<PostTry>);
        }
      }
      if (isRunning(row)) await sleep(POLL_MS);
    }
  }
  /** Đăng ở mấy nơi này rồi tải lại danh sách bài của các Trang vừa đăng */
  async function sendAll(now: PostRun, rows: PostTry[]): Promise<void> {
    await Promise.all(rows.map((row) => send(row, now.draft, now.scheduleAt)));
    const pages = rows.filter((r) => r.kind === 'page' && r.state === 'done').map((r) => r.id);
    if (pages.length) void load(now.scheduleAt ? 'scheduled' : 'published', false, pages);
  }

  /** picked: các nơi đang chọn, dạng "page:ID" và "nick:ID" */
  function submit(picked: Set<string>): void {
    if (posting.value || uploading.value) return;
    const d = draft.value;
    const place = (kind: PostTry['kind'], id: string, name: string): PostTry => ({
      kind,
      id,
      name,
      jobId: crypto.randomUUID(),
      lost: false,
      at: Date.now(),
      state: 'running',
      step: '',
      postId: '',
      error: '',
      unsure: false,
      warning: '',
    });
    run.value = {
      at: Date.now(),
      scheduleAt: d.scheduleOn ? new Date(d.scheduleAt).getTime() : 0,
      draft: d,
      rows: [
        ...fb.postEnabledPages
          .filter((p) => picked.has(`page:${p.id}`))
          .map((p) => place('page', p.id, p.name)),
        ...nicks.value
          .filter((a) => picked.has(`nick:${a.id}`))
          .map((a) => place('nick', a.id, messenger.nickName(a.id))),
      ],
    };
    const { pageIds, nickIds, mode, audience } = d;
    draft.value = { ...emptyDraft(), pageIds: [...pageIds], nickIds: [...nickIds], mode, audience };
    void sendAll(run.value, run.value.rows);
  }

  /** Đăng lại những nơi lỗi */
  function retry(rows: PostTry[]): void {
    const now = run.value;
    if (!now || posting.value) return;
    for (const row of rows) {
      // Bài lỗi cũ của nick bỏ đi, trừ khi nó có thể đã lên rồi
      const old = row.kind === 'nick' && personalPosts.posts.find((p) => p.id === row.postId);
      if (old && old.state === 'failed' && !old.unsure) void personalPosts.remove(old.id);
      // Mất liên lạc thì hỏi lại đúng mã cũ, để điện thoại không đăng thêm lần nữa
      const jobId = row.lost ? row.jobId : crypto.randomUUID();
      Object.assign(row, { jobId, state: 'running', error: '', unsure: false, lost: false });
    }
    void sendAll(now, rows);
  }

  const copyDraft = (d: FacebookDraft): void => {
    draft.value = {
      ...d,
      files: d.files.map((f) => ({ ...f })),
      extras: { ...d.extras, tags: [...d.extras.tags] },
      friends: { ...d.friends },
      pageIds: [...d.pageIds],
      nickIds: [...d.nickIds],
      scheduleOn: false,
      scheduleAt: '',
    };
  };
  /** Đưa bài cũ của nick về ô soạn để sửa và gửi lại thành bài mới */
  const reuse = (p: PersonalPost): void =>
    copyDraft({
      ...emptyDraft(),
      text: p.text,
      files: p.files.map(toDraftFile),
      extras: { ...(p.extras || emptyExtras()), tags: [] },
      friends: p.extras?.tags.length ? { [p.accountId]: p.extras.tags } : {},
      nickIds: [p.accountId],
      mode: p.mode,
      audience: p.audience,
    });

  async function update(
    post: FacebookPost,
    patch: { message?: string; scheduleAt?: number; publishNow?: boolean }
  ): Promise<boolean> {
    try {
      await facebookApi.updatePost(post.pageId, post.id, patch);
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
    const kind: PostKind = post.scheduledAt ? 'scheduled' : 'published';
    const items = lists.value[kind].items[post.pageId] || [];
    if (patch.publishNow) {
      lists.value[kind].items[post.pageId] = items.filter((p) => p.id !== post.id);
      void load('published', false, [post.pageId]);
    } else {
      lists.value[kind].items[post.pageId] = items.map((p) =>
        p.id === post.id
          ? {
              ...p,
              message: patch.message ?? p.message,
              scheduledAt: patch.scheduleAt || p.scheduledAt,
            }
          : p
      );
    }
    return true;
  }

  async function remove(post: FacebookPost): Promise<boolean> {
    try {
      await facebookApi.deletePost(post.pageId, post.id);
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
    for (const list of Object.values(lists.value)) {
      if (!list.items[post.pageId]) continue;
      list.items[post.pageId] = list.items[post.pageId].filter((p) => p.id !== post.id);
    }
    return true;
  }

  function reset(): void {
    draft.value = emptyDraft();
    run.value = null;
    lists.value = { published: emptyList(), scheduled: emptyList() };
  }

  return {
    draft,
    uploading,
    run,
    posting,
    lists,
    scope,
    nicks,
    nickId,
    pageId,
    setScope,
    visible,
    find,
    canLoadMore,
    load,
    addFiles,
    submit,
    retry,
    copyDraft,
    reuse,
    update,
    remove,
    reset,
  };
});
