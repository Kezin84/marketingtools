import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useGroupShareDraftStore, type ShareAcc } from '@/stores/groupShareDraft';
import { useToastStore } from '@/stores/toast';
import {
  commentRunApi,
  lineIndicesForActor,
  planCommentJobs,
  postHistoryKeys,
  prepareLinesForSend,
  ROAM_LIMITS,
  type CommentRunAction,
  type CommentRunDetail,
  type CommentRunList,
  type InteractMode,
  type ReactionKind,
  type ReadLinkItem,
  type ReadLinksJob,
} from '@/utils/commentRunApi';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { toDraftFile, toUploaded, type DraftFile } from '@/utils/postExtras';

const DRAFT_KEY = 'telehub_comment_runs_draft';
const BUSY_MS = 3_000;
const IDLE_MS = 15_000;
const READ_POLL_MS = 1_500;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export interface RoamDraftLine {
  id: string;
  text: string;
  file: DraftFile | null;
  /** Rỗng = mọi tài khoản đều dùng; có phần tử = chỉ các tài khoản đó dùng */
  actors: string[];
}

export interface RoamDraftPost extends ReadLinkItem {
  id: string;
}

export interface RoamDraft {
  linksText: string;
  readerId: string;
  posts: RoamDraftPost[];
  /** Danh sách "nick:ID" hoặc "page:ID" */
  actors: string[];
  perPost: number;
  interact: InteractMode;
  reactions: ReactionKind[];
  lines: RoamDraftLine[];
  minMin: number | '';
  maxMin: number | '';
  perDay: number | '';
  reactPerDay: number | '';
  scheduleOn: boolean;
  scheduleAt: string;
}

const newLine = (): RoamDraftLine => ({
  id: crypto.randomUUID(),
  text: '',
  file: null,
  actors: [],
});
const emptyDraft = (): RoamDraft => ({
  linksText: '',
  readerId: '',
  posts: [],
  actors: [],
  perPost: 1,
  interact: 'comment',
  reactions: ['like', 'love'],
  lines: [newLine()],
  minMin: ROAM_LIMITS.defaultMinGap,
  maxMin: ROAM_LIMITS.defaultMaxGap,
  perDay: ROAM_LIMITS.defaultPerDay,
  reactPerDay: ROAM_LIMITS.defaultReactPerDay,
  scheduleOn: false,
  scheduleAt: '',
});

function readDraft(): RoamDraft {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') as RoamDraft | null;
    if (saved && typeof saved === 'object') {
      const merged = { ...emptyDraft(), ...saved };
      if (!Array.isArray(merged.lines) || !merged.lines.length) merged.lines = [newLine()];
      else {
        merged.lines = merged.lines.map((l) => ({
          id: l.id || crypto.randomUUID(),
          text: typeof l.text === 'string' ? l.text : '',
          file: l.file || null,
          actors: Array.isArray(l.actors) ? l.actors.filter((x) => typeof x === 'string') : [],
        }));
      }
      if (!Array.isArray(merged.posts)) merged.posts = [];
      if (!Array.isArray(merged.actors)) merged.actors = [];
      if (!Array.isArray(merged.reactions) || !merged.reactions.length)
        merged.reactions = ['like', 'love'];
      return merged;
    }
  } catch {
    // Bản lưu hỏng thì soạn lại từ đầu
  }
  return emptyDraft();
}

export const roamAccKey = (a: ShareAcc): string => `${a.page ? 'page' : 'nick'}:${a.id}`;

/** Bình luận dạo Facebook (luồng Dán link): bài đang soạn, đọc link và các đợt chạy trên điện thoại. */
export const useCommentRunsStore = defineStore('commentRuns', () => {
  const accounts = useGroupShareDraftStore();
  const toast = useToastStore();

  // ---- Bài đang soạn ----
  const draft = ref<RoamDraft>(readDraft());
  watch(draft, (d) => localStorage.setItem(DRAFT_KEY, JSON.stringify(d)), { deep: true });

  const okPosts = computed(() => draft.value.posts.filter((p) => p.ok));
  const badPosts = computed(() => draft.value.posts.filter((p) => !p.ok));
  const filledLines = computed(() =>
    draft.value.lines.filter((l) => Boolean(l.text.trim() || l.file))
  );
  const selectedActors = computed(() =>
    accounts.allAccs.flatMap((acc) => {
      const key = roamAccKey(acc);
      return draft.value.actors.includes(key) ? [{ key, acc }] : [];
    })
  );
  const usableLines = computed(() =>
    prepareLinesForSend(
      filledLines.value,
      selectedActors.value.map((a) => a.key)
    )
  );
  const hasCustomLineActors = computed(() => usableLines.value.some((x) => x.actors.length > 0));
  const missingLineActor = computed(() => {
    if (draft.value.interact === 'react') return null;
    return (
      selectedActors.value.find((a) => !lineIndicesForActor(usableLines.value, a.key).length) ||
      null
    );
  });
  const jobs = computed(() =>
    planCommentJobs(
      okPosts.value.length,
      selectedActors.value.map((a) => a.key),
      usableLines.value,
      draft.value.perPost,
      draft.value.interact === 'react'
    )
  );

  function addLine(): void {
    if (draft.value.lines.length >= ROAM_LIMITS.maxLines) return;
    draft.value.lines.push(newLine());
  }
  function removeLine(id: string): void {
    if (draft.value.lines.length <= 1) return;
    draft.value.lines = draft.value.lines.filter((l) => l.id !== id);
  }
  function toggleActor(key: string): void {
    const cur = draft.value.actors;
    draft.value.actors = cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key];
  }
  function removePost(id: string): void {
    draft.value.posts = draft.value.posts.filter((p) => p.id !== id);
  }
  function clearBrokenPosts(): void {
    draft.value.posts = draft.value.posts.filter((p) => p.ok);
    draft.value.linksText = draft.value.posts.map((p) => p.url || p.inputUrl).join('\n');
    toast.success('Đã bỏ các link hỏng');
  }
  function clearAllPosts(): void {
    draft.value.posts = [];
  }

  const uploadingLine = ref('');
  async function uploadLinePhoto(lineId: string, files: File[]): Promise<void> {
    if (uploadingLine.value || !files.length) return;
    const file = files[0]!;
    if (!file.type.startsWith('image/')) {
      toast.error('Bình luận dạo chỉ kèm được 1 ảnh');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      toast.error('Ảnh tối đa 10 MB');
      return;
    }
    uploadingLine.value = lineId;
    try {
      const [done] = await uploadMediaFiles([file]);
      if (!done) throw new Error('Chưa tải được ảnh lên');
      const target = draft.value.lines.find((l) => l.id === lineId);
      if (target) target.file = done;
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      uploadingLine.value = '';
    }
  }

  // ---- Đọc danh sách link trên điện thoại ----
  const reading = ref(false);
  const readProgress = ref<{ done: number; total: number; merged: number } | null>(null);
  let readPollTimer = 0;
  let readSession = 0;

  function stopReadPolling(): void {
    window.clearTimeout(readPollTimer);
    readPollTimer = 0;
    reading.value = false;
  }

  function applyReadJob(job: ReadLinksJob): void {
    readProgress.value = { done: job.done, total: job.total, merged: job.merged };
    draft.value.posts = job.items.map((item, i) => ({
      ...item,
      id: item.storyId || item.feedbackId || `${item.inputUrl}_${i}`,
    }));
  }

  async function readLinks(nickId: string): Promise<void> {
    const urls = draft.value.linksText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!urls.length) {
      toast.info('Dán ít nhất một link bài viết trước khi đọc');
      return;
    }
    if (urls.length > ROAM_LIMITS.maxLinks) {
      toast.error(`Mỗi lần đọc tối đa ${ROAM_LIMITS.maxLinks} link`);
      return;
    }
    if (!nickId) {
      toast.error('Chọn một nick có cookie để đọc link bài');
      return;
    }
    stopReadPolling();
    const mine = ++readSession;
    reading.value = true;
    readProgress.value = { done: 0, total: urls.length, merged: 0 };
    try {
      const started = await commentRunApi.startReadLinks(nickId, urls);
      if (mine !== readSession) return;
      applyReadJob(started);
      if (started.state !== 'running') {
        finishRead(started);
        return;
      }
      const poll = async (): Promise<void> => {
        if (mine !== readSession || !viewing) {
          stopReadPolling();
          return;
        }
        try {
          const next = await commentRunApi.getReadLinks(started.id);
          if (mine !== readSession) return;
          applyReadJob(next);
          if (next.state === 'running') {
            readPollTimer = window.setTimeout(() => void poll(), READ_POLL_MS);
          } else {
            finishRead(next);
          }
        } catch (err) {
          if (mine !== readSession) return;
          stopReadPolling();
          toast.error((err as Error).message);
        }
      };
      readPollTimer = window.setTimeout(() => void poll(), READ_POLL_MS);
    } catch (err) {
      if (mine !== readSession) return;
      stopReadPolling();
      readProgress.value = null;
      if (err instanceof WorkerOutdatedError) {
        loadState.value = 'outdated';
        toast.error(
          'Điện thoại chưa có phần bình luận dạo. Cài gói mới trên điện thoại rồi thử lại.'
        );
      } else {
        toast.error((err as Error).message);
      }
    }
  }

  function finishRead(job: ReadLinksJob): void {
    stopReadPolling();
    if (job.state === 'failed' && job.error) {
      toast.error(job.error);
      return;
    }
    const ok = job.items.filter((i) => i.ok).length;
    const bad = job.items.length - ok;
    const parts = [`Đã đọc ${ok} bài hợp lệ`];
    if (bad) parts.push(`${bad} link hỏng`);
    if (job.merged) parts.push(`đã gộp ${job.merged} link trùng`);
    toast.success(parts.join(', '));
  }

  // ---- Các đợt trên điện thoại ----
  const runs = ref<CommentRunList['runs']>([]);
  const today = ref<Record<string, number>>({});
  const reactToday = ref<Record<string, number>>({});
  const history = ref<Set<string>>(new Set());
  const reactHistory = ref<Set<string>>(new Set());
  const supportsLineActors = ref(true);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const opened = ref('');
  const detail = ref<CommentRunDetail | null>(null);
  let viewing = false;
  let timer = 0;
  let version = 0;
  let historyRev = '';

  function take(list: CommentRunList): void {
    runs.value = list.runs;
    today.value = list.today || {};
    reactToday.value = list.reactToday || {};
    // Lịch sử không đổi thì điện thoại không gửi lại, giữ bản đang có
    if (list.history || !list.historyRev) {
      history.value = new Set(list.history || []);
      reactHistory.value = new Set(list.reactHistory || []);
    }
    historyRev = list.historyRev || '';
    supportsLineActors.value = Boolean(list.lineActors);
    loadState.value = 'ready';
    loadError.value = '';
  }

  const hasCommentedBefore = (
    actorKey: string,
    post: { id?: string; storyId?: string; feedbackId?: string; url?: string }
  ): boolean => postHistoryKeys(post).some((k) => history.value.has(`${actorKey}::${k}`));

  const hasReactedBefore = (
    actorKey: string,
    post: { id?: string; storyId?: string; feedbackId?: string; url?: string }
  ): boolean => postHistoryKeys(post).some((k) => reactHistory.value.has(`${actorKey}::${k}`));

  async function loadDetail(): Promise<void> {
    const id = opened.value;
    if (!id) return;
    try {
      const d = await commentRunApi.one(id);
      if (opened.value === id) detail.value = d;
    } catch {
      // Giữ bản đang có, lần hỏi sau lấy lại
    }
  }

  let asking: Promise<void> | null = null;
  const load = (): Promise<void> => (asking ??= ask().finally(() => (asking = null)));
  async function ask(): Promise<void> {
    const mine = version;
    try {
      const list = await commentRunApi.list(historyRev);
      if (mine === version) take(list);
    } catch (err) {
      if (mine !== version) return;
      if (err instanceof WorkerOutdatedError) {
        loadState.value = 'outdated';
        loadError.value = err.message;
      } else if (loadState.value !== 'ready') {
        loadState.value = 'error';
        loadError.value = (err as Error).message;
      }
    }
  }

  function plan(): void {
    window.clearTimeout(timer);
    if (!viewing || loadState.value === 'outdated') return;
    const live = runs.value.some((r) => r.state === 'running' && r.begun);
    timer = window.setTimeout(
      async () => {
        if (!document.hidden) await Promise.all([load(), loadDetail()]);
        plan();
      },
      live ? BUSY_MS : IDLE_MS
    );
  }

  function setViewing(on: boolean): void {
    viewing = on;
    if (on) {
      void load().then(plan);
    } else {
      window.clearTimeout(timer);
      stopReadPolling();
    }
  }

  function open(id: string): void {
    if (opened.value === id) return;
    opened.value = id;
    detail.value = null;
    void loadDetail();
  }

  // ---- Tạo và điều khiển đợt ----
  const sending = ref(false);
  /** Mã đợt giữ nguyên tới khi điện thoại nhận, bấm lại lúc mạng chập chờn không tạo hai đợt */
  let runId = crypto.randomUUID() as string;
  async function submit(startAt: number): Promise<string> {
    if (sending.value) return '';
    const d = draft.value;
    const reactOnly = d.interact === 'react';
    const posts = okPosts.value.map((p) => ({
      id: p.storyId || p.feedbackId,
      url: p.url,
      feedbackId: p.feedbackId,
      groupId: p.groupId,
      placeName: p.placeName,
      authorName: p.authorName,
      snippet: p.snippet,
      createdAt: p.createdAt,
    }));
    const prepared = usableLines.value;
    const lines = reactOnly
      ? []
      : prepared.map(({ line: l, actors: who }) => ({
          text: l.text.trim(),
          file: l.file ? toUploaded(l.file) : null,
          ...(who.length ? { actors: who } : {}),
        }));
    const actors = selectedActors.value.map((a) => ({
      key: a.key,
      via: a.acc.page ? accounts.readerOf(a.acc) : '',
      name: a.acc.option.name,
    }));
    const planned = planCommentJobs(
      posts.length,
      actors.map((a) => a.key),
      lines,
      d.perPost,
      reactOnly
    );
    sending.value = true;
    try {
      const made = await commentRunApi.create({
        id: runId,
        posts,
        lines,
        actors,
        jobs: planned,
        interact: d.interact,
        reactions: d.reactions.length ? d.reactions : ['like', 'love'],
        reactPerDay: Number(d.reactPerDay) || ROAM_LIMITS.defaultReactPerDay,
        minMin: Number(d.minMin) || ROAM_LIMITS.defaultMinGap,
        maxMin: Number(d.maxMin) || ROAM_LIMITS.defaultMaxGap,
        perDay: Number(d.perDay) || ROAM_LIMITS.defaultPerDay,
        startAt,
      });
      runId = crypto.randomUUID();
      Object.assign(draft.value, {
        linksText: '',
        posts: [],
        scheduleOn: false,
        scheduleAt: '',
      });
      readProgress.value = null;
      await asking;
      await load();
      plan();
      return made.id;
    } catch (err) {
      if (err instanceof WorkerOutdatedError) {
        loadState.value = 'outdated';
        toast.error(
          'Điện thoại chưa có phần bình luận dạo. Cài gói mới trên điện thoại rồi thử lại.'
        );
      } else {
        toast.error((err as Error).message);
      }
      return '';
    } finally {
      sending.value = false;
    }
  }

  const acting = ref(false);
  async function control(id: string, action: CommentRunAction, job = ''): Promise<boolean> {
    acting.value = true;
    try {
      const list = await commentRunApi.control(id, action, job);
      version++;
      take(list);
      if (runs.value.some((r) => r.id === id)) await loadDetail();
      plan();
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      acting.value = false;
    }
  }

  /** Đưa câu viết sẵn và cài đặt của một đợt về ô soạn */
  function copy(r: CommentRunDetail): void {
    draft.value.lines = r.lines.length
      ? r.lines.map((l) => ({
          id: crypto.randomUUID(),
          text: l.text,
          file: l.file ? toDraftFile(l.file) : null,
          actors: Array.isArray(l.actors) ? [...l.actors] : [],
        }))
      : [newLine()];
    draft.value.actors = r.actors.map((a) => a.key);
    draft.value.interact = r.interact || 'comment';
    draft.value.reactions = r.reactions?.length ? [...r.reactions] : ['like', 'love'];
    draft.value.reactPerDay = r.reactPerDay || ROAM_LIMITS.defaultReactPerDay;
    draft.value.minMin = r.minMin;
    draft.value.maxMin = r.maxMin;
    draft.value.perDay = r.perDay;
  }

  return {
    draft,
    okPosts,
    badPosts,
    filledLines,
    usableLines,
    hasCustomLineActors,
    missingLineActor,
    selectedActors,
    jobs,
    addLine,
    removeLine,
    toggleActor,
    removePost,
    clearBrokenPosts,
    clearAllPosts,
    uploadingLine,
    uploadLinePhoto,
    reading,
    readProgress,
    readLinks,
    runs,
    today,
    reactToday,
    history,
    reactHistory,
    supportsLineActors,
    hasCommentedBefore,
    hasReactedBefore,
    loadState,
    loadError,
    opened,
    detail,
    open,
    load,
    setViewing,
    sending,
    submit,
    acting,
    control,
    copy,
  };
});
