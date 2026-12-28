import { defineStore } from 'pinia';
import { ref } from 'vue';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { postRunApi, type NewPostRun, type PostRun, type PostRunAction } from '@/utils/postRunApi';

const BUSY_MS = 2_000;
const IDLE_MS = 10_000;

/** Các đợt đăng bài Telegram đang chạy và đã xong trên điện thoại */
export const usePostRunsStore = defineStore('postRuns', () => {
  const runs = ref<PostRun[]>([]);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  let viewing = false;
  let timer = 0;
  /** Tăng khi có lệnh mới, để câu trả lời cũ về muộn không ghi đè */
  let version = 0;

  async function load(): Promise<void> {
    const at = ++version;
    try {
      const list = await postRunApi.list();
      if (at !== version) return;
      runs.value = list;
      loadState.value = 'ready';
    } catch (err) {
      if (at !== version) return;
      if (err instanceof WorkerOutdatedError) loadState.value = 'outdated';
      else if (loadState.value !== 'ready') loadState.value = 'error';
    }
  }
  function plan(): void {
    window.clearTimeout(timer);
    if (!viewing || loadState.value === 'outdated') return;
    const wait = runs.value.some((r) => r.state === 'running') ? BUSY_MS : IDLE_MS;
    timer = window.setTimeout(async () => {
      if (!document.hidden) await load();
      plan();
    }, wait);
  }
  function setViewing(on: boolean): void {
    viewing = on;
    if (on) void load().then(plan);
    else window.clearTimeout(timer);
  }
  async function create(run: NewPostRun): Promise<PostRun> {
    const made = await postRunApi.create(run);
    await load();
    plan();
    return made;
  }
  async function control(id: string, action: PostRunAction, target = ''): Promise<void> {
    const list = await postRunApi.control(id, action, target);
    version++;
    runs.value = list;
    plan();
  }
  return { runs, loadState, load, setViewing, create, control };
});
