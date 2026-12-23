import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerOutdatedError,
  WorkerUnreachableError,
  type StoryJob,
  type StoryKind,
} from '@/utils/facebookApi';
import { toUploaded } from '@/utils/postExtras';
import { measureVideo, pickStoryMedia, toStoryImage, type StoryFile } from '@/utils/storyMedia';

const RUNNING_POLL_MS = 3_000;
const IDLE_POLL_MS = 20_000;
const GAP_KEY = 'telehub_facebook_story_gap';

const emptyContent = () => ({
  batchId: crypto.randomUUID() as string,
  text: '',
  files: [] as StoryFile[],
});

export interface StoryBatch {
  id: string;
  jobs: StoryJob[];
}

/** Story và reel cho nhiều Trang, nhiều nick. Worker giữ danh sách, giờ hẹn và giãn cách. */
export const useFacebookStoriesStore = defineStore('facebookStories', () => {
  const toast = useToastStore();
  const jobs = ref<StoryJob[]>([]);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const draft = ref({
    ...emptyContent(),
    kind: 'story' as StoryKind,
    /** "page:ID" hoặc "nick:ID", theo thứ tự đăng */
    targets: [] as string[],
    gapMinutes: Number(localStorage.getItem(GAP_KEY) ?? 5),
    scheduleOn: false,
    scheduleAt: '',
  });
  /** Tin của nick đang mở phần chuyển sang Facebook */
  const openId = ref('');
  const uploading = ref(false);
  const sending = ref(false);
  let timer = 0;
  let viewing = false;

  const isWaiting = (j: StoryJob) => ['scheduled', 'running', 'due'].includes(j.state);
  /** Lượt còn việc lên trước, theo giờ gần nhất. Lượt xong thì mới nhất lên trước. */
  const batches = computed<StoryBatch[]>(() => {
    const groups = new Map<string, StoryJob[]>();
    for (const j of jobs.value) groups.set(j.batchId, [...(groups.get(j.batchId) || []), j]);
    const next = (b: StoryBatch) => Math.min(...b.jobs.filter(isWaiting).map((j) => j.at));
    const last = (b: StoryBatch) => Math.max(...b.jobs.map((j) => j.doneAt || j.at));
    return [...groups]
      .map(([id, list]) => ({ id, jobs: list }))
      .sort((a, b) => {
        const [x, y] = [next(a), next(b)];
        if (x === y) return last(b) - last(a);
        return x - y;
      });
  });
  const waitingCount = computed(() => jobs.value.filter(isWaiting).length);

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    try {
      jobs.value = await facebookApi.stories();
      loadState.value = 'ready';
    } catch (err) {
      const outdated = err instanceof WorkerOutdatedError;
      if (outdated || loadState.value !== 'ready') {
        loadState.value = outdated ? 'outdated' : 'error';
        loadError.value = (err as Error).message;
      }
    }
    window.clearTimeout(timer);
    if (!viewing) return;
    const busy = jobs.value.some(
      (j) => j.state === 'running' || (j.state === 'scheduled' && j.at <= Date.now())
    );
    timer = window.setTimeout(() => void load(), busy ? RUNNING_POLL_MS : IDLE_POLL_MS);
  }

  function setViewing(on: boolean): void {
    viewing = on;
    window.clearTimeout(timer);
    if (on) void load();
  }

  function setKind(kind: StoryKind): void {
    const d = draft.value;
    if (d.kind === kind) return;
    d.kind = kind;
    if (kind === 'reel') {
      const kept = d.files.filter((f) => f.mimeType.startsWith('video/')).slice(0, 1);
      if (kept.length < d.files.length) toast.info('Reel chỉ có một video, đã bỏ các tệp còn lại');
      d.files = kept;
    }
  }
  function setGap(minutes: number): void {
    draft.value.gapMinutes = minutes;
    localStorage.setItem(GAP_KEY, String(minutes));
  }

  async function addFiles(files: File[]): Promise<void> {
    if (uploading.value || files.length === 0) return;
    const { kind } = draft.value;
    const ok = pickStoryMedia(files, kind, draft.value.files.length, toast.error);
    if (ok.length === 0) return;
    uploading.value = true;
    try {
      const ready = await Promise.all(ok.map(toStoryImage));
      const sizes = await Promise.all(ready.map(measureVideo));
      const done = (await uploadMediaFiles(ready)).map((f, i) => ({ ...f, ...sizes[i] }));
      // Đổi sang reel trong lúc đang tải ảnh story lên
      if (draft.value.kind !== kind) return;
      draft.value.files = kind === 'reel' ? done : [...draft.value.files, ...done];
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      uploading.value = false;
    }
  }

  async function submit(): Promise<StoryJob[] | null> {
    if (sending.value || uploading.value) return null;
    const d = draft.value;
    sending.value = true;
    try {
      // Mã lượt giữ nguyên tới khi worker nhận, nên bấm lại sau khi mất mạng không đăng hai lần
      const made = await facebookApi
        .createStories({
          batchId: d.batchId,
          kind: d.kind,
          targets: d.targets.map((t) => ({
            type: t.startsWith('nick:') ? 'nick' : 'page',
            id: t.slice(5),
          })),
          text: d.kind === 'reel' ? d.text.trim() : '',
          files: d.files.map(toUploaded),
          at: d.scheduleOn ? new Date(d.scheduleAt).getTime() : 0,
          gapMinutes: d.gapMinutes,
        })
        .catch(async (err) => {
          if (!(err instanceof WorkerUnreachableError)) throw err;
          await load();
          const arrived = jobs.value.filter((j) => j.batchId === d.batchId);
          if (arrived.length === 0) throw err;
          return arrived;
        });
      draft.value = { ...d, ...emptyContent(), scheduleOn: false, scheduleAt: '' };
      await load();
      return made;
    } catch (err) {
      toast.error((err as Error).message);
      return null;
    } finally {
      sending.value = false;
    }
  }

  async function act(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      toast.error((err as Error).message);
    }
    await load();
  }
  const remove = (ids: string[]): Promise<void> => act(() => facebookApi.deleteStories(ids));
  const retry = (ids: string[]): Promise<void> => act(() => facebookApi.retryStories(ids));
  const markDone = (id: string): Promise<void> => act(() => facebookApi.doneStory(id));

  return {
    jobs,
    batches,
    waitingCount,
    loadState,
    loadError,
    draft,
    openId,
    uploading,
    sending,
    isWaiting,
    load,
    setViewing,
    setKind,
    setGap,
    addFiles,
    submit,
    remove,
    retry,
    markDone,
  };
});
