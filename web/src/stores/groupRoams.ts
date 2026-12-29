import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import type { RoamDraftLine } from '@/stores/commentRuns';
import { fbIdOf } from '@/stores/groupPosts';
import { useGroupShareStore, type ShareGroup } from '@/stores/groupShare';
import { useGroupShareDraftStore, type ShareAcc } from '@/stores/groupShareDraft';
import { useToastStore } from '@/stores/toast';
import {
  lineIndicesForActor,
  prepareLinesForSend,
  type InteractMode,
  type ReactionKind,
} from '@/utils/commentRunApi';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import {
  GROUP_ROAM_LIMITS,
  groupRoamApi,
  type GroupRoamAction,
  type GroupRoamDetail,
  type GroupRoamList,
  type NewGroupRoam,
  type TestReadJob,
  type TestReadPost,
} from '@/utils/groupRoamApi';
import { toDraftFile, toUploaded } from '@/utils/postExtras';

const DRAFT_KEY = 'telehub_group_roams_draft';
const BUSY_MS = 4_000;
const IDLE_MS = 15_000;
const TEST_POLL_MS = 1_500;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export interface GroupRoamDraft {
  /** Rỗng = đang tạo mới, có giá trị = đang sửa lượt dạo này */
  editingId: string;
  name: string;
  /** "nick:ID" hoặc "page:ID" -> danh sách mã ShareGroup đã chọn */
  picks: Record<string, string[]>;
  include: string[];
  exclude: string[];
  maxHours: number;
  skipOtherActors: boolean;
  skipRecentAuthor: boolean;
  skipAuthorsText: string;
  interact: InteractMode;
  reactions: ReactionKind[];
  lines: RoamDraftLine[];
  minMin: number | '';
  maxMin: number | '';
  perDay: number | '';
  reactPerDay: number | '';
  perGroup: number | '';
  fromHour: number | '';
  toHour: number | '';
}

const newLine = (): RoamDraftLine => ({
  id: crypto.randomUUID(),
  text: '',
  file: null,
  actors: [],
});
const emptyDraft = (): GroupRoamDraft => ({
  editingId: '',
  name: '',
  picks: {},
  include: [],
  exclude: [],
  maxHours: 24,
  skipOtherActors: true,
  skipRecentAuthor: true,
  skipAuthorsText: '',
  interact: 'comment',
  reactions: ['like', 'love'],
  lines: [newLine()],
  minMin: GROUP_ROAM_LIMITS.defaultMinGap,
  maxMin: GROUP_ROAM_LIMITS.defaultMaxGap,
  perDay: GROUP_ROAM_LIMITS.defaultPerDay,
  reactPerDay: GROUP_ROAM_LIMITS.defaultReactPerDay,
  perGroup: GROUP_ROAM_LIMITS.defaultPerGroup,
  fromHour: GROUP_ROAM_LIMITS.defaultFromHour,
  toHour: GROUP_ROAM_LIMITS.defaultToHour,
});

function readDraft(): GroupRoamDraft {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') as GroupRoamDraft | null;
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
      if (!Array.isArray(merged.include)) merged.include = [];
      if (!Array.isArray(merged.exclude)) merged.exclude = [];
      if (!Array.isArray(merged.reactions) || !merged.reactions.length)
        merged.reactions = ['like', 'love'];
      if (!merged.picks || typeof merged.picks !== 'object') merged.picks = {};
      return merged;
    }
  } catch {
    // Bản lưu hỏng thì soạn lại từ đầu
  }
  return emptyDraft();
}

export const groupAccKey = (a: ShareAcc): string => `${a.page ? 'page' : 'nick'}:${a.id}`;

/** Luồng Chọn nhóm: cấu hình lượt dạo nhóm, đọc thử và nhật ký chạy trên điện thoại. */
export const useGroupRoamsStore = defineStore('groupRoams', () => {
  const share = useGroupShareStore();
  const accounts = useGroupShareDraftStore();
  const toast = useToastStore();

  const draft = ref<GroupRoamDraft>(readDraft());
  watch(draft, (d) => localStorage.setItem(DRAFT_KEY, JSON.stringify(d)), { deep: true });

  const picking = ref('');
  const groupsOf = (a: ShareAcc): ShareGroup[] =>
    share.groups.filter((g) => !g.accountIds?.length || g.accountIds.includes(a.id));

  const actors = computed(() =>
    accounts.allAccs.flatMap((acc) => {
      const key = groupAccKey(acc);
      const mine = groupsOf(acc);
      const groups = (draft.value.picks[key] || []).flatMap(
        (id) => mine.find((g) => g.id === id) || []
      );
      return groups.length ? [{ key, acc, groups }] : [];
    })
  );
  const pickedOf = (key: string): number =>
    actors.value.find((a) => a.key === key)?.groups.length || 0;
  const totalGroups = computed(
    () => new Set(actors.value.flatMap((a) => a.groups.map((g) => g.id))).size
  );
  const filledLines = computed(() =>
    draft.value.lines.filter((l) => Boolean(l.text.trim() || l.file))
  );
  const usableLines = computed(() =>
    prepareLinesForSend(
      filledLines.value,
      actors.value.map((a) => a.key)
    )
  );
  const hasCustomLineActors = computed(() => usableLines.value.some((x) => x.actors.length > 0));
  const missingLineActor = computed(() => {
    if (draft.value.interact === 'react') return null;
    return actors.value.find((a) => !lineIndicesForActor(usableLines.value, a.key).length) || null;
  });
  const skipAuthors = computed(() =>
    draft.value.skipAuthorsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  );

  function addLine(): void {
    if (draft.value.lines.length >= 50) return;
    draft.value.lines.push(newLine());
  }
  function removeLine(id: string): void {
    if (draft.value.lines.length <= 1) return;
    draft.value.lines = draft.value.lines.filter((l) => l.id !== id);
  }
  function setPicks(key: string, ids: string[]): void {
    draft.value.picks = { ...draft.value.picks, [key]: ids };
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

  // ---- Đọc thử bài mới trong nhóm ----
  const testing = ref(false);
  const testProgress = ref<{ done: number; total: number } | null>(null);
  const testPosts = ref<TestReadPost[]>([]);
  const testError = ref('');
  let testPollTimer = 0;
  let testSession = 0;

  function stopTestPolling(): void {
    window.clearTimeout(testPollTimer);
    testPollTimer = 0;
    testing.value = false;
  }

  function applyTestJob(job: TestReadJob): void {
    testProgress.value = { done: job.done, total: job.total };
    testPosts.value = job.items;
    testError.value = job.error;
  }

  async function runTestRead(actorKey: string): Promise<void> {
    const plan = actors.value.find((a) => a.key === actorKey) || actors.value[0];
    if (!plan) {
      toast.info('Chọn nhóm cho ít nhất một nick hoặc Trang trước khi đọc thử');
      return;
    }
    const via = plan.acc.page ? accounts.readerOf(plan.acc) : '';
    if (!accounts.readerOf(plan.acc)) {
      toast.error(
        plan.acc.page
          ? `Trang ${plan.acc.option.name} cần một nick quản lý có cookie`
          : `${plan.acc.option.name} chưa có cookie`
      );
      return;
    }
    const groups = plan.groups
      .map((g) => ({ id: fbIdOf(g), name: g.name, url: g.url }))
      .filter((g) => /^\d+$/.test(g.id))
      .slice(0, GROUP_ROAM_LIMITS.maxTestGroups);
    if (!groups.length) {
      toast.error('Các nhóm đã chọn chưa có mã từ Facebook, bấm Lấy nhóm mới trước');
      return;
    }
    stopTestPolling();
    const mine = ++testSession;
    testing.value = true;
    testError.value = '';
    testPosts.value = [];
    testProgress.value = { done: 0, total: groups.length };
    try {
      const started = await groupRoamApi.startTestRead({
        actor: { key: plan.key, via, name: plan.acc.option.name },
        groups,
        filter: {
          include: draft.value.include,
          exclude: draft.value.exclude,
          maxHours: draft.value.maxHours,
          skipOtherActors: draft.value.skipOtherActors,
          skipRecentAuthor: draft.value.skipRecentAuthor,
          skipAuthors: skipAuthors.value,
        },
        interact: draft.value.interact,
      });
      if (mine !== testSession) return;
      applyTestJob(started);
      if (started.state !== 'running') {
        finishTest(started);
        return;
      }
      const poll = async (): Promise<void> => {
        if (mine !== testSession || !viewing) {
          stopTestPolling();
          return;
        }
        try {
          const next = await groupRoamApi.getTestRead(started.id);
          if (mine !== testSession) return;
          applyTestJob(next);
          if (next.state === 'running') {
            testPollTimer = window.setTimeout(() => void poll(), TEST_POLL_MS);
          } else {
            finishTest(next);
          }
        } catch (err) {
          if (mine !== testSession) return;
          stopTestPolling();
          toast.error((err as Error).message);
        }
      };
      testPollTimer = window.setTimeout(() => void poll(), TEST_POLL_MS);
    } catch (err) {
      if (mine !== testSession) return;
      stopTestPolling();
      testProgress.value = null;
      if (err instanceof WorkerOutdatedError) {
        loadState.value = 'outdated';
        toast.error('Điện thoại chưa có phần Chọn nhóm. Cài gói mới trên điện thoại rồi thử lại.');
      } else {
        toast.error((err as Error).message);
      }
    }
  }

  function finishTest(job: TestReadJob): void {
    stopTestPolling();
    if (job.state === 'failed' && job.error) {
      toast.error(job.error);
      return;
    }
    const ok = job.items.filter((i) => i.ok).length;
    const skip = job.items.length - ok;
    toast.success(`Đọc thử xong: ${ok} bài đạt, ${skip} bài bị lọc`);
  }

  // ---- Danh sách lượt dạo trên điện thoại ----
  const roams = ref<GroupRoamList['roams']>([]);
  const today = ref<Record<string, number>>({});
  const reactToday = ref<Record<string, number>>({});
  const supportsLineActors = ref(true);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const opened = ref('');
  const detail = ref<GroupRoamDetail | null>(null);
  let viewing = false;
  let timer = 0;
  let version = 0;

  function take(list: GroupRoamList): void {
    roams.value = list.roams;
    today.value = list.today || {};
    reactToday.value = list.reactToday || {};
    supportsLineActors.value = Boolean(list.lineActors);
    loadState.value = 'ready';
    loadError.value = '';
  }

  async function loadDetail(): Promise<void> {
    const id = opened.value;
    if (!id) return;
    try {
      const d = await groupRoamApi.one(id);
      if (opened.value === id) detail.value = d;
    } catch {
      // Giữ bản đang có
    }
  }

  let asking: Promise<void> | null = null;
  const load = (): Promise<void> => (asking ??= ask().finally(() => (asking = null)));
  async function ask(): Promise<void> {
    const mine = version;
    try {
      const list = await groupRoamApi.list();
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
    const live = roams.value.some((r) => r.state === 'running');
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
      stopTestPolling();
    }
  }

  function open(id: string): void {
    if (opened.value === id) return;
    opened.value = id;
    detail.value = null;
    void loadDetail();
  }

  // ---- Tạo, sửa và điều khiển ----
  const sending = ref(false);
  let roamId = crypto.randomUUID() as string;

  function buildPayload(id: string): NewGroupRoam {
    const d = draft.value;
    const reactOnly = d.interact === 'react';
    return {
      id,
      name: d.name.trim(),
      actors: actors.value.map((a) => ({
        key: a.key,
        via: a.acc.page ? accounts.readerOf(a.acc) : '',
        name: a.acc.option.name,
        groups: a.groups.map((g) => ({ id: fbIdOf(g), name: g.name, url: g.url })),
      })),
      lines: reactOnly
        ? []
        : usableLines.value.map(({ line: l, actors: who }) => ({
            text: l.text.trim(),
            file: l.file ? toUploaded(l.file) : null,
            ...(who.length ? { actors: who } : {}),
          })),
      interact: d.interact,
      reactions: d.reactions.length ? d.reactions : ['like', 'love'],
      filter: {
        include: d.include,
        exclude: d.exclude,
        maxHours: d.maxHours,
        skipOtherActors: d.skipOtherActors,
        skipRecentAuthor: d.skipRecentAuthor,
        skipAuthors: skipAuthors.value,
      },
      minMin: Number(d.minMin) || GROUP_ROAM_LIMITS.defaultMinGap,
      maxMin: Number(d.maxMin) || GROUP_ROAM_LIMITS.defaultMaxGap,
      perDay: Number(d.perDay) || GROUP_ROAM_LIMITS.defaultPerDay,
      reactPerDay: Number(d.reactPerDay) || GROUP_ROAM_LIMITS.defaultReactPerDay,
      perGroup: Number(d.perGroup) || GROUP_ROAM_LIMITS.defaultPerGroup,
      fromHour: Number(d.fromHour),
      toHour: Number(d.toHour),
    };
  }

  async function submit(): Promise<string> {
    if (sending.value) return '';
    sending.value = true;
    const editing = draft.value.editingId;
    try {
      let id = '';
      if (editing) {
        const updated = await groupRoamApi.update(buildPayload(editing));
        id = updated.id;
        if (opened.value === id) detail.value = updated;
        draft.value.editingId = '';
        toast.success('Đã cập nhật lượt dạo nhóm');
      } else {
        const made = await groupRoamApi.create(buildPayload(roamId));
        id = made.id;
        roamId = crypto.randomUUID();
        draft.value.name = '';
        toast.success('Đã bật lượt dạo nhóm');
      }
      await asking;
      await load();
      plan();
      return id;
    } catch (err) {
      if (err instanceof WorkerOutdatedError) {
        loadState.value = 'outdated';
        toast.error('Điện thoại chưa có phần Chọn nhóm. Cài gói mới trên điện thoại rồi thử lại.');
      } else {
        toast.error((err as Error).message);
      }
      return '';
    } finally {
      sending.value = false;
    }
  }

  /** Nạp cấu hình một lượt dạo vào form để sửa mà không mất nhật ký */
  function startEdit(r: GroupRoamDetail): void {
    const picks: Record<string, string[]> = {};
    for (const a of r.actors) {
      const matchedIds = a.groups.flatMap((g) => {
        const found = share.groups.find((sg) => fbIdOf(sg) === g.id);
        return found ? [found.id] : [];
      });
      picks[a.key] = matchedIds;
    }
    draft.value = {
      editingId: r.id,
      name: r.name,
      picks,
      include: [...r.filter.include],
      exclude: [...r.filter.exclude],
      maxHours: r.filter.maxHours,
      skipOtherActors: r.filter.skipOtherActors,
      skipRecentAuthor: r.filter.skipRecentAuthor,
      skipAuthorsText: r.filter.skipAuthors.join('\n'),
      interact: r.interact,
      reactions: r.reactions.length ? [...r.reactions] : ['like', 'love'],
      lines: r.lines.length
        ? r.lines.map((l) => ({
            id: crypto.randomUUID(),
            text: l.text,
            file: l.file ? toDraftFile(l.file) : null,
            actors: Array.isArray(l.actors) ? [...l.actors] : [],
          }))
        : [newLine()],
      minMin: r.minMin,
      maxMin: r.maxMin,
      perDay: r.perDay,
      reactPerDay: r.reactPerDay,
      perGroup: r.perGroup,
      fromHour: r.fromHour,
      toHour: r.toHour,
    };
  }

  function cancelEdit(): void {
    draft.value.editingId = '';
    draft.value.name = '';
  }

  const acting = ref(false);
  async function control(id: string, action: GroupRoamAction): Promise<boolean> {
    acting.value = true;
    try {
      const list = await groupRoamApi.control(id, action);
      version++;
      take(list);
      if (roams.value.some((r) => r.id === id)) await loadDetail();
      plan();
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      acting.value = false;
    }
  }

  return {
    draft,
    picking,
    groupsOf,
    actors,
    pickedOf,
    totalGroups,
    filledLines,
    usableLines,
    hasCustomLineActors,
    missingLineActor,
    skipAuthors,
    addLine,
    removeLine,
    setPicks,
    uploadingLine,
    uploadLinePhoto,
    testing,
    testProgress,
    testPosts,
    testError,
    runTestRead,
    roams,
    today,
    reactToday,
    supportsLineActors,
    loadState,
    loadError,
    opened,
    detail,
    open,
    load,
    setViewing,
    sending,
    submit,
    startEdit,
    cancelEdit,
    acting,
    control,
  };
});
