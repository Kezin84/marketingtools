import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useGroupShareStore, type ShareGroup } from '@/stores/groupShare';
import { useGroupShareDraftStore, type ShareAcc } from '@/stores/groupShareDraft';
import { useToastStore } from '@/stores/toast';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { MAX_POSTS, planJobs, type GroupMode } from '@/utils/groupPlan';
import {
  groupRunApi,
  type GroupRunAction,
  type GroupRunDetail,
  type GroupRunList,
} from '@/utils/groupRunApi';
import { DAY_MS } from '@/utils/postCalendar';
import { toDraftFile, toUploaded, type DraftFile } from '@/utils/postExtras';
import { pickPostMedia } from '@/utils/postMedia';

const DRAFT_KEY = 'telehub_group_posts_draft';
const WHERE_KEY = 'telehub_facebook_post_where';
const BUSY_MS = 3_000;
const IDLE_MS = 15_000;

export interface GroupDraftPost {
  id: string;
  text: string;
  files: DraftFile[];
}
export interface GroupDraft {
  posts: GroupDraftPost[];
  /** "nick:ID" hoặc "page:ID" → các nhóm sẽ đăng */
  picks: Record<string, string[]>;
  mode: GroupMode;
  way: 'auto' | 'manual';
  minMin: number | '';
  maxMin: number | '';
  perDay: number | '';
  scheduleOn: boolean;
  scheduleAt: string;
}
const newPost = (): GroupDraftPost => ({ id: crypto.randomUUID(), text: '', files: [] });
const emptyDraft = (): GroupDraft => ({
  posts: [newPost()],
  picks: {},
  mode: 'split',
  way: 'auto',
  minMin: 5,
  maxMin: 15,
  perDay: 20,
  scheduleOn: false,
  scheduleAt: '',
});
function readDraft(): GroupDraft {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') as GroupDraft | null;
    if (saved?.posts?.length) return { ...emptyDraft(), ...saved };
  } catch {
    // Bản lưu hỏng thì soạn lại từ đầu
  }
  return emptyDraft();
}

export const accKey = (a: ShareAcc): string => `${a.page ? 'page' : 'nick'}:${a.id}`;
/** Nhóm thêm bằng link thì mã nhóm nằm trong link, nếu link có số */
export const fbIdOf = (g: ShareGroup): string =>
  g.fbId || g.url.match(/\/groups\/(\d+)(?:\/|$)/)?.[1] || '';

/** Đăng nhiều bài vào nhiều nhóm Facebook: bài đang soạn và các đợt đang chạy trên điện thoại. */
export const useGroupPostsStore = defineStore('groupPosts', () => {
  const share = useGroupShareStore();
  const accounts = useGroupShareDraftStore();
  const toast = useToastStore();

  // ---- Soạn ----
  /** Trang Đăng bài đang soạn bài lên tường hay vào nhóm */
  const where = ref<'wall' | 'group'>(
    localStorage.getItem(WHERE_KEY) === 'group' ? 'group' : 'wall'
  );
  watch(where, (w) => localStorage.setItem(WHERE_KEY, w));
  /** Đang chọn nhóm cho nick hoặc Trang nào */
  const picking = ref('');
  const draft = ref(readDraft());
  watch(draft, (d) => localStorage.setItem(DRAFT_KEY, JSON.stringify(d)), { deep: true });
  const at = ref(0);
  const post = computed({
    get: () => draft.value.posts[at.value] || draft.value.posts[0]!,
    set: (p: GroupDraftPost) =>
      (draft.value.posts = draft.value.posts.map((x) => (x.id === p.id ? p : x))),
  });
  function addPost(): void {
    if (draft.value.posts.length >= MAX_POSTS) return;
    draft.value.posts.push(newPost());
    at.value = draft.value.posts.length - 1;
  }
  function removePost(i: number): void {
    draft.value.posts.splice(i, 1);
    if (!draft.value.posts.length) draft.value.posts.push(newPost());
    at.value = Math.min(at.value, draft.value.posts.length - 1);
  }
  const uploading = ref(false);
  async function addFiles(files: File[]): Promise<void> {
    if (uploading.value || !files.length) return;
    const { id } = post.value;
    const ok = pickPostMedia(files, post.value.files, toast.error);
    if (!ok.length) return;
    uploading.value = true;
    try {
      const uploaded = await uploadMediaFiles(ok);
      // Tải lâu, trong lúc đó có thể đã chuyển sang bài khác
      const target = draft.value.posts.find((p) => p.id === id);
      if (target) target.files = [...target.files, ...uploaded];
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      uploading.value = false;
    }
  }

  // ---- Nhóm ----
  /** Nhóm mà nick hoặc Trang này vào được. Nhóm thêm bằng tay thì không rõ nên cho chọn hết. */
  const groupsOf = (a: ShareAcc): ShareGroup[] =>
    share.groups.filter((g) => !g.accountIds?.length || g.accountIds.includes(a.id));
  const actors = computed(() =>
    accounts.allAccs.flatMap((acc) => {
      const key = accKey(acc);
      const mine = groupsOf(acc);
      const groups = (draft.value.picks[key] || []).flatMap(
        (id) => mine.find((g) => g.id === id) || []
      );
      return groups.length ? [{ key, acc, groups }] : [];
    })
  );
  const pickedOf = (key: string): number =>
    actors.value.find((a) => a.key === key)?.groups.length || 0;
  const total = computed(() => actors.value.reduce((n, a) => n + a.groups.length, 0));
  const jobs = computed(() =>
    planJobs(
      draft.value.mode,
      draft.value.posts.length,
      actors.value.map((a) => ({ key: a.key, groups: a.groups.map((g) => g.id) }))
    )
  );

  // ---- Các đợt trên điện thoại ----
  const runs = ref<GroupRunList['runs']>([]);
  const last = ref<GroupRunList['last']>({});
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  /** Lần cuối đăng vào nhóm, tính cả bài share từ trang Share vào nhóm */
  const lastAt = (id: string): number => Math.max(last.value[id] || 0, share.lastAt(id));
  /** Nội quy cho đăng lại từ lúc nào, 0 = đăng được luôn */
  function freeAt(g: ShareGroup): number {
    const at = lastAt(g.id);
    const next = at && g.everyDays ? at + g.everyDays * DAY_MS : 0;
    return next > Date.now() ? next : 0;
  }
  const opened = ref('');
  const detail = ref<GroupRunDetail | null>(null);
  let viewing = false;
  let timer = 0;
  /** Tăng khi có lệnh mới, để câu trả lời cũ về muộn không ghi đè */
  let version = 0;

  function take(list: GroupRunList): void {
    runs.value = list.runs;
    last.value = list.last;
    loadState.value = 'ready';
  }
  async function loadDetail(): Promise<void> {
    const id = opened.value;
    if (!id) return;
    try {
      const d = await groupRunApi.one(id);
      if (opened.value === id) detail.value = d;
    } catch {
      // Giữ bản đang có, lần hỏi sau lấy lại
    }
  }
  let asking: Promise<void> | null = null;
  /** Đang hỏi dở thì chờ chung một câu trả lời */
  const load = (): Promise<void> => (asking ??= ask().finally(() => (asking = null)));
  async function ask(): Promise<void> {
    const mine = version;
    try {
      const list = await groupRunApi.list();
      if (mine === version) take(list);
    } catch (err) {
      if (mine !== version) return;
      if (err instanceof WorkerOutdatedError) loadState.value = 'outdated';
      else if (loadState.value !== 'ready') loadState.value = 'error';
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
      share.start();
      void load().then(plan);
    } else {
      share.stop();
      window.clearTimeout(timer);
    }
  }
  function open(id: string): void {
    if (opened.value === id) return;
    opened.value = id;
    detail.value = null;
    void loadDetail();
  }

  const sending = ref(false);
  /** Mã đợt giữ nguyên tới khi điện thoại nhận, bấm lại lúc mạng chập chờn không thành hai đợt */
  let runId = crypto.randomUUID() as string;
  async function submit(startAt: number): Promise<string> {
    if (sending.value) return '';
    const d = draft.value;
    const groups = [
      ...new Map(actors.value.flatMap((a) => a.groups).map((g) => [g.id, g])).values(),
    ];
    const spot = new Map(groups.map((g, i) => [g.id, i]));
    sending.value = true;
    try {
      const made = await groupRunApi.create({
        id: runId,
        mode: d.mode,
        way: d.way,
        posts: d.posts.map((p) => ({ text: p.text.trim(), files: p.files.map(toUploaded) })),
        groups: groups.map((g) => ({ id: g.id, fbId: fbIdOf(g), name: g.name, url: g.url })),
        actors: actors.value.map((a) => ({
          key: a.key,
          via: a.acc.page ? accounts.readerOf(a.acc) : '',
          name: a.acc.option.name,
        })),
        jobs: jobs.value.map((j) => ({ ...j, groups: j.groups.map((g) => spot.get(g)!) })),
        minMin: Number(d.minMin) || 0,
        maxMin: Number(d.maxMin) || 0,
        perDay: Number(d.perDay) || 1,
        startAt,
      });
      runId = crypto.randomUUID();
      Object.assign(draft.value, { posts: [newPost()], scheduleOn: false, scheduleAt: '' });
      at.value = 0;
      // Câu đang hỏi dở là từ trước khi có đợt này
      await asking;
      await load();
      plan();
      return made.id;
    } catch (err) {
      toast.error((err as Error).message);
      return '';
    } finally {
      sending.value = false;
    }
  }
  const acting = ref(false);
  async function control(id: string, action: GroupRunAction, job = '', url = ''): Promise<boolean> {
    acting.value = true;
    try {
      const list = await groupRunApi.control(id, action, job, url);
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
  /** Đưa các bài của một đợt về ô soạn */
  function copy(r: GroupRunDetail): void {
    draft.value.posts = r.posts.map((p) => ({
      id: crypto.randomUUID(),
      text: p.text,
      files: p.files.map(toDraftFile),
    }));
    draft.value.mode = r.mode;
    draft.value.way = r.way;
    at.value = 0;
  }

  return {
    where,
    picking,
    draft,
    at,
    post,
    addPost,
    removePost,
    uploading,
    addFiles,
    groupsOf,
    actors,
    pickedOf,
    total,
    jobs,
    runs,
    lastAt,
    freeAt,
    loadState,
    detail,
    opened,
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
