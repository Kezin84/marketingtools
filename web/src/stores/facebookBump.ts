import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerOutdatedError,
  WorkerUnreachableError,
  type BumpActor,
  type BumpLog,
  type BumpPost,
  type BumpSetup,
  type BumpState,
} from '@/utils/facebookApi';

const RUNNING_MS = 3_000;
const VIEWING_MS = 15_000;
const AWAY_MS = 5 * 60_000;

export const bumpKey = (a: Pick<BumpActor, 'kind' | 'id'>): string => `${a.kind}:${a.id}`;

/** Bình luận cho bài đã đăng nổi lên lại. Worker giữ danh sách, giờ hẹn và tự chạy. */
export const useFacebookBumpStore = defineStore('facebookBump', () => {
  const toast = useToastStore();
  const state = ref<BumpState | null>(null);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  /** Việc đang làm: add, save, delete, answer, resume, hoặc trial:<tài khoản> */
  const busy = ref('');
  let timer = 0;
  let viewing = false;

  const posts = computed(() => state.value?.posts || []);
  const dueCount = computed(() => posts.value.filter((p) => p.due).length);

  function plan(): void {
    window.clearTimeout(timer);
    if (!viewing && !posts.value.some((p) => p.on)) return;
    const wait = !viewing ? AWAY_MS : state.value?.running ? RUNNING_MS : VIEWING_MS;
    timer = window.setTimeout(() => void load(), wait);
  }

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    try {
      state.value = await facebookApi.bump();
      loadState.value = 'ready';
    } catch (err) {
      const outdated = err instanceof WorkerOutdatedError;
      if (outdated || loadState.value !== 'ready') {
        loadState.value = outdated ? 'outdated' : 'error';
        loadError.value = (err as Error).message;
      }
    }
    plan();
  }

  function setViewing(on: boolean): void {
    viewing = on;
    if (on) void load();
    else plan();
  }

  async function run<T>(what: string, fn: () => Promise<T>): Promise<T | null> {
    if (busy.value) return null;
    busy.value = what;
    try {
      return await fn();
    } catch (err) {
      toast.error((err as Error).message);
      return null;
    } finally {
      busy.value = '';
      await load();
    }
  }

  const add = (input: Parameters<typeof facebookApi.addBump>[0]): Promise<BumpPost | null> =>
    run('add', () => facebookApi.addBump(input));
  const save = (
    id: string,
    patch: Partial<BumpSetup> & { on?: boolean }
  ): Promise<BumpPost | null> => run('save', () => facebookApi.saveBump(id, patch));
  const remove = async (id: string): Promise<boolean> =>
    (await run('delete', () => facebookApi.deleteBump(id).then(() => true))) === true;
  const answer = (id: string, done: boolean) =>
    run('answer', () => facebookApi.answerBump(id, done));
  const resume = (key: string) => run('resume', () => facebookApi.resumeBump(key));
  const trial = (id: string, actor: BumpActor, lineId: string): Promise<BumpLog | null> =>
    run(`trial:${bumpKey(actor)}`, async () => {
      try {
        return await facebookApi.trialBump(id, actor, lineId);
      } catch (err) {
        if (err instanceof WorkerUnreachableError) {
          throw new Error(
            'Mất kết nối giữa chừng. Xem nhật ký bên dưới để biết đã chấm được chưa.'
          );
        }
        throw err;
      }
    });

  return {
    state,
    posts,
    dueCount,
    loadState,
    loadError,
    busy,
    load,
    setViewing,
    add,
    save,
    remove,
    answer,
    resume,
    trial,
  };
});
