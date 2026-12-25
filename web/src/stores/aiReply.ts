import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { aiApi, aiGroupOf, type AiGroup, type AiMode, type AiState } from '@/utils/aiApi';

/** Đang mở trang thì hỏi dày, còn lại chỉ để cập nhật số trên menu */
const VIEWING_MS = 4_000;
const BACKGROUND_MS = 45_000;
const OUTDATED_MS = 5 * 60_000;

const EMPTY: AiState = {
  hasKey: false,
  hasKnowledge: false,
  lastError: '',
  accounts: [],
  drafts: [],
  logs: [],
  muted: [],
  usage: { calls: 0, tokensIn: 0, tokensOut: 0 },
};

/** Phản hồi khách bằng AI. Mỗi trang tự lọc theo nền tảng của mình. */
export const useAiReplyStore = defineStore('aiReply', () => {
  const state = ref<AiState>(EMPTY);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const viewing = ref(false);
  let timer: number | null = null;
  /** Tăng khi có lệnh mới hoặc đăng xuất, để câu trả lời cũ về muộn không ghi đè */
  let version = 0;
  let running = false;

  const counts = computed(() => {
    const map: Partial<Record<AiGroup, number>> = {};
    for (const d of state.value.drafts) {
      const group = aiGroupOf(d.platform);
      map[group] = (map[group] || 0) + 1;
    }
    return map;
  });
  /** Worker trên điện thoại đã có kịch bản và nhật ký gửi nhận */
  const hasScripts = computed(() => (state.value.version || 0) >= 2);
  /** Có danh sách nhiều model ở trang Cài đặt AI */
  const hasModels = computed(() => (state.value.version || 0) >= 3);
  /** Tự gửi được mà không cần duyệt câu nào */
  const hasNoReview = computed(() => (state.value.version || 0) >= 4);
  const draftCount = (group: AiGroup): number => counts.value[group] || 0;

  function plan(): void {
    if (timer) window.clearTimeout(timer);
    timer = null;
    if (!running) return;
    const ms =
      loadState.value === 'outdated'
        ? OUTDATED_MS
        : viewing.value && !document.hidden
          ? VIEWING_MS
          : BACKGROUND_MS;
    timer = window.setTimeout(() => void load(), ms);
  }

  async function load(): Promise<void> {
    const at = version;
    try {
      const next = await aiApi.state();
      if (at !== version) return;
      state.value = next;
      loadState.value = 'ready';
      loadError.value = '';
    } catch (err) {
      if (at !== version) return;
      const outdated = err instanceof WorkerOutdatedError;
      // Đang dùng mà mạng chập chờn thì giữ nguyên màn hình
      if (outdated || loadState.value !== 'ready') {
        loadState.value = outdated ? 'outdated' : 'error';
        loadError.value = (err as Error).message;
      }
    } finally {
      plan();
    }
  }

  /** Chạy một lệnh rồi tải lại */
  async function act<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } finally {
      version++;
      await load();
    }
  }

  const setMode = (keys: string[], mode: AiMode) => act(() => aiApi.setAccounts(keys, { mode }));

  function setViewing(on: boolean): void {
    viewing.value = on;
    if (on) void load();
  }
  function onVisible(): void {
    if (!document.hidden) void load();
  }

  function start(): void {
    if (running) return;
    running = true;
    document.addEventListener('visibilitychange', onVisible);
    void load();
  }
  function stop(): void {
    running = false;
    version++;
    document.removeEventListener('visibilitychange', onVisible);
    plan();
    state.value = EMPTY;
    loadState.value = 'idle';
  }

  return {
    state,
    loadState,
    loadError,
    draftCount,
    hasScripts,
    hasModels,
    hasNoReview,
    load,
    act,
    setMode,
    setViewing,
    start,
    stop,
  };
});
