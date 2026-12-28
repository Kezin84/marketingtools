import { defineStore } from 'pinia';
import { ref } from 'vue';
import { useToastStore } from '@/stores/toast';
import { facebookApi, WorkerOutdatedError, type PersonalPost } from '@/utils/facebookApi';

const RUNNING_POLL_MS = 2_500;
const IDLE_POLL_MS = 30_000;

/** Bài đăng lên tường nick cá nhân, điện thoại giữ danh sách và giờ hẹn. */
export const usePersonalPostsStore = defineStore('personalPosts', () => {
  const toast = useToastStore();
  const posts = ref<PersonalPost[]>([]);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  let timer = 0;
  let viewing = false;

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    try {
      posts.value = await facebookApi.personalPosts();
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
    const busy = posts.value.some(
      (p) => p.state === 'running' || (p.state === 'scheduled' && p.at <= Date.now())
    );
    timer = window.setTimeout(() => void load(), busy ? RUNNING_POLL_MS : IDLE_POLL_MS);
  }
  function setViewing(on: boolean): void {
    viewing = on;
    window.clearTimeout(timer);
    if (on) void load();
  }

  async function act(fn: () => Promise<unknown>): Promise<boolean> {
    let ok = true;
    try {
      await fn();
    } catch (err) {
      ok = false;
      toast.error((err as Error).message);
    }
    await load();
    return ok;
  }
  const remove = (id: string): Promise<boolean> => act(() => facebookApi.deletePersonalPost(id));
  const markDone = (id: string): Promise<boolean> => act(() => facebookApi.donePersonalPost(id));
  const update = (id: string, patch: { at?: number; text?: string }): Promise<boolean> =>
    act(() => facebookApi.updatePersonalPost(id, patch));

  return { posts, loadState, loadError, load, setViewing, remove, markDone, update };
});
