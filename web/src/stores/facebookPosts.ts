import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerUnreachableError,
  type FacebookPost,
  type FacebookPostJob,
} from '@/utils/facebookApi';
import { useFacebookScope } from '@/utils/facebookScope';
import { activeMentions, emptyExtras, toUploaded, type DraftFile } from '@/utils/postExtras';
import { pickPostMedia } from '@/utils/postMedia';

export type PostKind = 'published' | 'scheduled';
const SCOPE_KEY = 'telehub_facebook_post_scope';
const POLL_MS = 1_500;
/** Mất kết nối worker quá chừng này lần hỏi thì thôi, khoảng 1 phút */
const MAX_LOST = 20;

export interface PostProgress extends FacebookPostJob {
  jobId: string;
  pageId: string;
  pageName: string;
}

interface PostList {
  items: Record<string, FacebookPost[]>;
  after: Record<string, string>;
  errors: Record<string, string>;
  loading: boolean;
}
const emptyList = (): PostList => ({ items: {}, after: {}, errors: {}, loading: false });
const emptyDraft = () => ({
  text: '',
  files: [] as DraftFile[],
  extras: emptyExtras(),
  pageIds: [] as string[],
  scheduleOn: false,
  scheduleAt: '',
  firstComment: '',
});
const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export const useFacebookPostsStore = defineStore('facebookPosts', () => {
  const fb = useFacebookStore();
  const toast = useToastStore();

  const personal = useFacebookPersonalStore();
  const nicks = computed(() => personal.accounts);
  const { scope, nickId, pageId, setScope } = useFacebookScope(SCOPE_KEY, nicks);

  const draft = ref(emptyDraft());
  // Chọn Trang nào ở cột bên trái thì ô soạn đăng lên đúng Trang đó
  watch(
    pageId,
    (id) => {
      if (id) draft.value.pageIds = [id];
    },
    { immediate: true }
  );
  const uploading = ref(false);
  const progress = ref<PostProgress[]>([]);
  const posting = computed(() => progress.value.some((p) => p.state === 'running'));

  const lists = ref<Record<PostKind, PostList>>({
    published: emptyList(),
    scheduled: emptyList(),
  });
  const wantedIds = (): string[] =>
    fb.enabledPages
      .map((p) => p.id)
      .filter((id) => !pageId.value || pageId.value === id);

  function visible(kind: PostKind): FacebookPost[] {
    const all = wantedIds().flatMap((id) => lists.value[kind].items[id] || []);
    return kind === 'scheduled'
      ? all.sort((a, b) => a.scheduledAt - b.scheduledAt)
      : all.sort((a, b) => b.createdAt - a.createdAt);
  }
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

  async function runJob(
    row: PostProgress,
    input: Omit<Parameters<typeof facebookApi.createPost>[0], 'jobId' | 'pageId'>
  ): Promise<void> {
    let lost = 0;
    let started = false;
    while (row.state === 'running') {
      try {
        const job = started
          ? await facebookApi.postJob(row.jobId)
          : await facebookApi.createPost({ ...input, jobId: row.jobId, pageId: row.pageId });
        started = true;
        lost = 0;
        Object.assign(row, job);
      } catch (err) {
        const retry = started || err instanceof WorkerUnreachableError;
        if (!retry || ++lost > MAX_LOST) {
          Object.assign(row, {
            state: 'failed',
            error: (err as Error).message,
            unsure: retry,
          } satisfies Partial<PostProgress>);
        }
      }
      if (row.state === 'running') await sleep(POLL_MS);
    }
  }

  async function submit(): Promise<void> {
    if (posting.value || uploading.value) return;
    const d = draft.value;
    const scheduleAt = d.scheduleOn ? new Date(d.scheduleAt).getTime() : 0;
    const kind: PostKind = scheduleAt ? 'scheduled' : 'published';
    const input = {
      message: d.text.trim(),
      files: d.files.map(toUploaded),
      scheduleAt,
      firstComment: scheduleAt ? '' : d.firstComment.trim(),
      extras: { ...d.extras, tags: activeMentions(d.text, d.extras.tags) },
    };
    progress.value = fb.enabledPages
      .filter((p) => d.pageIds.includes(p.id))
      .map((p) => ({
        jobId: crypto.randomUUID(),
        pageId: p.id,
        pageName: p.name,
        state: 'running',
        step: 'Đang gửi tới điện thoại',
        postId: '',
        error: '',
        unsure: false,
        warning: '',
      }));
    const rows = progress.value;
    await Promise.all(rows.map((row) => runJob(row, input)));

    const ok = rows.filter((r) => r.state === 'done');
    const failed = rows.filter((r) => r.state === 'failed');
    if (failed.length === 0) {
      draft.value = { ...emptyDraft(), pageIds: d.pageIds };
      const what = scheduleAt ? 'Đã hẹn giờ' : 'Đã đăng';
      toast.success(`${what} lên ${ok.length} Trang`);
    } else {
      // Giữ bài soạn, chỉ chọn sẵn Trang chắc chắn chưa lên để bấm đăng lại
      draft.value.pageIds = failed.filter((r) => !r.unsure).map((r) => r.pageId);
      toast.error(`${failed.length} Trang chưa đăng được`);
    }
    if (ok.length > 0) void load(kind, false, ok.map((r) => r.pageId));
  }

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
    progress.value = [];
    lists.value = { published: emptyList(), scheduled: emptyList() };
  }

  return {
    draft,
    uploading,
    progress,
    posting,
    lists,
    scope,
    nicks,
    nickId,
    pageId,
    setScope,
    visible,
    canLoadMore,
    load,
    addFiles,
    submit,
    update,
    remove,
    reset,
  };
});
