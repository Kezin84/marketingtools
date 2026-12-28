import { defineStore } from 'pinia';
import { reactive, ref, watch } from 'vue';
import type { MediaAttachment } from '@/types';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import {
  zaloGroupApi,
  zaloPostApi,
  type NewZaloPost,
  type ZaloGroup,
  type ZaloPost,
  type ZaloPostGroup,
} from '@/utils/zaloApi';

const POLL_MS = 3_000;
/** Danh sách nhóm hỏi Zalo khá lâu nên giữ lại một lúc */
const GROUPS_MS = 10 * 60_000;
const DRAFT_KEY = 'telehub_zalo_post_draft';

export interface ZaloPostDraft {
  /** Có = đang sửa bài đã hẹn */
  post: string;
  html: string;
  files: MediaAttachment[];
  targets: ZaloPostGroup[];
  minSec: number | '';
  maxSec: number | '';
  scheduleOn: boolean;
  /** YYYY-MM-DDTHH:mm */
  scheduleAt: string;
  repeat: 'none' | 'daily' | 'days' | 'hours';
  days: number[];
  hours: number | '';
}
const emptyDraft = (): ZaloPostDraft => ({
  post: '',
  html: '',
  files: [],
  targets: [],
  minSec: 30,
  maxSec: 90,
  scheduleOn: false,
  scheduleAt: '',
  repeat: 'none',
  days: [],
  hours: 3,
});
function savedDraft(): ZaloPostDraft {
  try {
    return { ...emptyDraft(), ...(JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') as Partial<ZaloPostDraft>) };
  } catch {
    return emptyDraft();
  }
}

export const useZaloPostsStore = defineStore('zaloPosts', () => {
  const posts = ref<ZaloPost[]>([]);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const draft = ref<ZaloPostDraft>(savedDraft());
  watch(draft, (d) => localStorage.setItem(DRAFT_KEY, JSON.stringify(d)), { deep: true });
  /** Nhóm của từng nick */
  const groups = reactive<
    Record<string, { list: ZaloGroup[]; loading: boolean; error: string; at: number }>
  >({});

  let viewing = false;
  let timer = 0;
  /** Tăng khi có lệnh mới, để câu trả lời cũ về muộn không ghi đè */
  let version = 0;

  async function load(): Promise<void> {
    const at = ++version;
    try {
      const list = await zaloPostApi.list();
      if (at !== version) return;
      posts.value = list;
      loadState.value = 'ready';
      loadError.value = '';
    } catch (err) {
      if (at !== version) return;
      loadError.value = (err as Error).message;
      if (err instanceof WorkerOutdatedError) loadState.value = 'outdated';
      else if (loadState.value !== 'ready') loadState.value = 'error';
    }
  }
  function plan(): void {
    window.clearTimeout(timer);
    if (!viewing) return;
    timer = window.setTimeout(async () => {
      if (!document.hidden && loadState.value !== 'outdated') await load();
      plan();
    }, POLL_MS);
  }
  function setViewing(on: boolean): void {
    viewing = on;
    if (on) void load();
    plan();
  }

  async function loadGroups(account: string, force = false): Promise<void> {
    groups[account] ??= { list: [], loading: false, error: '', at: 0 };
    // Lấy lại từ groups, vì ??= trả về đối tượng gốc mà màn hình không theo dõi
    const g = groups[account];
    if (g.loading || (!force && g.list.length && Date.now() - g.at < GROUPS_MS)) return;
    g.loading = true;
    g.error = '';
    try {
      g.list = await zaloGroupApi.list(account);
      g.at = Date.now();
    } catch (err) {
      g.error =
        err instanceof WorkerOutdatedError
          ? 'Điện thoại chưa có phần này. Cài gói cập nhật mới rồi thử lại.'
          : (err as Error).message;
    } finally {
      g.loading = false;
    }
  }

  async function save(input: NewZaloPost): Promise<ZaloPost> {
    const post = await zaloPostApi.save(input);
    await load();
    return post;
  }
  async function control(
    id: string,
    action: Parameters<typeof zaloPostApi.control>[1],
    target = ''
  ): Promise<void> {
    const list = await zaloPostApi.control(id, action, target);
    version++;
    posts.value = list;
  }
  /** Giữ lại nhóm và giãn cách cho bài sau, chỉ xóa nội dung và giờ hẹn */
  function clearDraft(all = false): void {
    const { targets, minSec, maxSec } = draft.value;
    draft.value = { ...emptyDraft(), ...(all ? {} : { targets, minSec, maxSec }) };
  }

  return { posts, loadState, loadError, draft, groups, load, setViewing, loadGroups, save, control, clearDraft };
});
