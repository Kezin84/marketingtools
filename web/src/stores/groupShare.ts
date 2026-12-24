import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { doc, onSnapshot, setDoc, type Unsubscribe } from 'firebase/firestore';
import { db } from '@/config/firebase';
import type { JoinedGroups } from '@/utils/facebookApi';

/**
 * Share bài của Trang hoặc nick vào nhóm Facebook. Facebook không còn cho app đăng vào nhóm, nên phần này chỉ
 * chép sẵn nội dung và mở đúng nhóm; người dùng tự dán và tự bấm Đăng.
 */
export interface ShareGroup {
  id: string;
  name: string;
  url: string;
  rules: string;
  /** Cách mấy ngày mới được đăng lại, 0 = không giới hạn */
  everyDays: number;
  /** Tên nick hoặc Trang hay dùng để đăng ở nhóm này */
  identity: string;
  /** Các nick và Trang đã tham gia nhóm này */
  accountIds?: string[];
  /** Mã nhóm trên Facebook, chỉ có khi lấy từ Facebook */
  fbId?: string;
}
export interface ShareLog {
  postId: string;
  groupId: string;
  identity: string;
  at: number;
}
export interface SharePost {
  id: string;
  pageName: string;
  /** Tên acc có bài, dạng "Trang ..." hoặc "Nick ..." */
  owner: string;
  message: string;
  permalink: string;
  picture?: string;
}
interface RunItem {
  postId: string;
  groupId: string;
  identity: string;
  caption: string;
  state: 'todo' | 'done' | 'skipped';
}
/** Khoảng nghỉ giữa hai nhóm, tính bằng phút */
export interface ShareGap {
  min: number;
  max: number;
}
export interface ShareRun {
  posts: SharePost[];
  items: RunItem[];
  /** Lượt share từ bản cũ không có hai mục này */
  gap?: ShareGap;
  /** Chờ tới giờ này mới đăng nhóm kế tiếp */
  waitUntil?: number;
}

const RUN_KEY = 'telehub_group_share_run';
const GAP_KEY = 'telehub_group_share_gap';
export const MAX_GAP_MIN = 720;
const MAX_LOG = 1500;
const DAY = 86_400_000;
const settingsDoc = () => doc(db, 'settings', 'facebook_groups');

function readRun(): ShareRun | null {
  try {
    const saved = JSON.parse(localStorage.getItem(RUN_KEY) || 'null') as
      | (ShareRun & { post?: SharePost })
      | null;
    // Lượt dở từ bản cũ chỉ có một bài chung cho mọi nhóm
    const { post, ...run } = saved || {};
    if (post) return { ...(run as ShareRun), posts: [post], items: saved!.items.map((i) => ({ ...i, postId: post.id })) };
    return saved;
  } catch {
    return null;
  }
}

function readGap(): ShareGap {
  try {
    const g = JSON.parse(localStorage.getItem(GAP_KEY) || 'null') as ShareGap | null;
    if (g && g.min >= 0 && g.max >= g.min && g.max <= MAX_GAP_MIN) return { min: g.min, max: g.max };
  } catch {
    // Bản lưu hỏng thì dùng mặc định
  }
  return { min: 5, max: 15 };
}

const randomWait = (gap: ShareGap): number =>
  Math.round((gap.min + Math.random() * (gap.max - gap.min)) * 60_000);

/** Chỉ nhận link nhóm thật của Facebook */
export function normalizeGroupUrl(raw: string): string {
  try {
    const url = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
    const slug = url.pathname.match(/^\/(?:groups|share\/g)\/[^/]+/)?.[0];
    return /(^|\.)facebook\.com$/i.test(url.hostname) && slug ? `https://www.facebook.com${slug}/` : '';
  } catch {
    return '';
  }
}

export const useGroupShareStore = defineStore('groupShare', () => {
  const groups = ref<ShareGroup[]>([]);
  const log = ref<ShareLog[]>([]);
  const ready = ref(false);
  const error = ref('');
  const posts = ref<SharePost[]>([]);
  /** Lượt share đang làm dở, giữ lại vì điện thoại hay tải lại trang khi từ Facebook quay về */
  const run = ref<ShareRun | null>(readRun());
  const gap = ref<ShareGap>(readGap());
  let unsub: Unsubscribe | null = null;

  watch(
    run,
    (r) => {
      if (r) localStorage.setItem(RUN_KEY, JSON.stringify(r));
      else localStorage.removeItem(RUN_KEY);
    },
    { deep: true }
  );

  function start(): void {
    unsub ??= onSnapshot(
      settingsDoc(),
      // Cần cả lần báo "máy chủ xác nhận y như bản tạm", không thì ready không bao giờ bật
      { includeMetadataChanges: true },
      (snap) => {
        const data = snap.data() as { groups?: ShareGroup[]; log?: ShareLog[] } | undefined;
        groups.value = data?.groups || [];
        log.value = data?.log || [];
        // Bản lưu tạm trên máy có thể trống, chưa chắc là chưa có nhóm nào
        if (!snap.metadata.fromCache || snap.exists()) ready.value = true;
        error.value = '';
      },
      (err) => {
        error.value = `Không tải được danh sách nhóm: ${err.message}`;
      }
    );
  }
  function stop(): void {
    unsub?.();
    unsub = null;
    ready.value = false;
  }

  const lastAt = (groupId: string): number =>
    log.value.reduce((max, l) => (l.groupId === groupId ? Math.max(max, l.at) : max), 0);
  const alreadyShared = (groupId: string, postId: string): boolean =>
    log.value.some((l) => l.groupId === groupId && l.postId === postId);
  /** 0 = đăng được ngay */
  const nextAt = (g: ShareGroup): number => {
    const last = lastAt(g.id);
    const next = last && g.everyDays ? last + g.everyDays * DAY : 0;
    return next > Date.now() ? next : 0;
  };

  async function saveGroups(next: ShareGroup[]): Promise<void> {
    if (!ready.value) throw new Error('Danh sách nhóm chưa tải xong, thử lại sau vài giây.');
    await setDoc(settingsDoc(), { groups: next }, { merge: true });
  }

  /** Gộp nhóm lấy từ nick hoặc Trang vào danh sách, giữ nguyên tên, nội quy và số ngày đã sửa. Trả về số nhóm mới. */
  async function importGroups(accountId: string, identity: string, found: JoinedGroups): Promise<number> {
    const left = new Map(found.groups.map((g) => [g.id, g]));
    const merged = groups.value.map((g) => {
      const hit =
        (g.fbId && left.get(g.fbId)) ||
        [...left.values()].find((f) => g.url === f.url || g.url === `https://www.facebook.com/groups/${f.id}/`);
      const others = (g.accountIds || []).filter((id) => id !== accountId);
      if (hit) {
        left.delete(hit.id);
        return { ...g, fbId: hit.id, accountIds: [...others, accountId] };
      }
      // Đọc đủ mà không thấy nghĩa là acc đã rời nhóm
      return found.complete && g.fbId && g.accountIds ? { ...g, accountIds: others } : g;
    });
    const fresh = [...left.values()].map((f): ShareGroup => ({
      id: crypto.randomUUID(),
      name: f.name,
      url: f.url,
      rules: '',
      everyDays: 0,
      identity,
      accountIds: [accountId],
      fbId: f.id,
    }));
    await saveGroups([...merged, ...fresh]);
    return fresh.length;
  }

  const toSharePost = (p: Omit<SharePost, 'owner'> & { owner?: string }): SharePost => ({
    id: p.id,
    pageName: p.pageName,
    message: p.message,
    permalink: p.permalink,
    picture: p.picture,
    owner: p.owner || `Trang ${p.pageName}`,
  });
  /** Chỉ share một bài này */
  function pick(p: Parameters<typeof toSharePost>[0]): void {
    posts.value = [toSharePost(p)];
  }
  /** Thêm vào hoặc bỏ khỏi các bài sẽ share */
  function toggle(p: Parameters<typeof toSharePost>[0]): void {
    posts.value = posts.value.some((x) => x.id === p.id)
      ? posts.value.filter((x) => x.id !== p.id)
      : [...posts.value, toSharePost(p)];
  }

  function begin(items: Omit<RunItem, 'state'>[]): void {
    if (posts.value.length === 0 || items.length === 0) return;
    localStorage.setItem(GAP_KEY, JSON.stringify(gap.value));
    run.value = {
      posts: posts.value,
      items: items.map((i) => ({ ...i, state: 'todo' })),
      gap: { ...gap.value },
      waitUntil: 0,
    };
  }

  const current = computed(() => run.value?.items.find((i) => i.state === 'todo') || null);

  async function finish(state: 'done' | 'skipped'): Promise<void> {
    const item = current.value;
    if (!item || !run.value) return;
    // Chưa tải xong lịch sử mà ghi thì sẽ xóa mất lịch sử cũ
    if (!ready.value) throw new Error('lịch sử share chưa tải xong, thử lại sau vài giây.');
    if (state === 'done') {
      const entry: ShareLog = {
        postId: item.postId,
        groupId: item.groupId,
        identity: item.identity,
        at: Date.now(),
      };
      const next = [entry, ...log.value].slice(0, MAX_LOG);
      item.state = state;
      run.value.waitUntil = current.value && run.value.gap ? Date.now() + randomWait(run.value.gap) : 0;
      await setDoc(settingsDoc(), { log: next }, { merge: true });
      return;
    }
    item.state = state;
  }

  return {
    groups, log, ready, error, posts, run, gap, current,
    start, stop, lastAt, alreadyShared, nextAt, saveGroups, importGroups, pick, toggle, begin, finish,
  };
});
