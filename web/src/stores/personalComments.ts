import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerOutdatedError,
  WorkerUnreachableError,
  type PersonalComment,
  type PersonalWall,
  type PersonalWallPost,
} from '@/utils/facebookApi';
import { toUploaded } from '@/utils/postExtras';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export interface PersonalThread {
  comment: PersonalComment;
  replies: PersonalComment[];
  waiting: boolean;
}

/** Gom trả lời vào bình luận gốc. waiting = người khác nói câu cuối. */
export function threadsOf(post: PersonalWallPost): PersonalThread[] {
  const byId = new Map(post.comments.map((c) => [c.id, c]));
  const rootOf = (c: PersonalComment): PersonalComment => {
    let at = c;
    for (let i = 0; i < 5 && at.parentId; i++) {
      const up = byId.get(at.parentId);
      if (!up) break;
      at = up;
    }
    return at;
  };
  const threads = new Map<string, PersonalThread>();
  for (const c of post.comments) {
    const root = rootOf(c);
    const t = threads.get(root.id) || { comment: root, replies: [], waiting: false };
    if (c !== root) t.replies.push(c);
    threads.set(root.id, t);
  }
  return [...threads.values()]
    .map((t) => ({ ...t, waiting: !(t.replies.at(-1) || t.comment).mine }))
    .sort((a, b) => b.comment.createdAt - a.comment.createdAt);
}

/** Bình luận trên tường nick cá nhân. Worker chỉ đọc Facebook khi người dùng bấm. */
export const usePersonalCommentsStore = defineStore('personalComments', () => {
  const toast = useToastStore();
  const walls = ref<Record<string, PersonalWall>>({});
  const errors = ref<Record<string, string>>({});
  const outdated = ref(false);
  /** Nick → việc đang làm: refresh, add, mã bài đang đọc lại, hoặc mã đang trả lời */
  const busy = ref<Record<string, string>>({});
  const drafts = ref<Record<string, string>>({});

  const waitingByAccount = computed<Record<string, number>>(() =>
    Object.fromEntries(
      Object.entries(walls.value).map(([id, wall]) => [
        id,
        wall.posts.flatMap(threadsOf).filter((t) => t.waiting).length,
      ])
    )
  );

  /** Lấy phần worker đã lưu, không gọi Facebook */
  async function load(id: string): Promise<void> {
    if (!id) return;
    try {
      const wall = await facebookApi.personalWall(id);
      walls.value = { ...walls.value, [id]: wall };
      errors.value = { ...errors.value, [id]: '' };
      outdated.value = false;
    } catch (err) {
      outdated.value = err instanceof WorkerOutdatedError;
      errors.value = { ...errors.value, [id]: (err as Error).message };
    }
  }

  async function run(id: string, what: string, fn: () => Promise<PersonalWall>): Promise<boolean> {
    if (!id || busy.value[id]) return false;
    busy.value = { ...busy.value, [id]: what };
    try {
      const wall = await fn();
      walls.value = { ...walls.value, [id]: wall };
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      // Mất kết nối giữa chừng thì worker có thể vẫn làm xong
      if (err instanceof WorkerUnreachableError) void load(id);
      return false;
    } finally {
      busy.value = { ...busy.value, [id]: '' };
    }
  }

  const refresh = (id: string) => run(id, 'refresh', () => facebookApi.refreshPersonalWall(id));
  const add = (id: string, url: string) =>
    run(id, 'add', () => facebookApi.addPersonalWallPost(id, url));
  const reload = (id: string, postId: string) =>
    run(id, postId, () => facebookApi.reloadPersonalWallPost(id, postId));

  async function reply(
    id: string,
    postId: string,
    commentId: string,
    photo: File | null = null
  ): Promise<boolean> {
    const key = commentId || postId;
    const text = (drafts.value[key] || '').trim();
    if (!text && !photo) return false;
    if (photo && photo.size > MAX_PHOTO_BYTES) {
      toast.error('Facebook chỉ nhận ảnh tối đa 10 MB');
      return false;
    }
    const ok = await run(id, `reply_${key}`, async () => {
      const [file] = photo ? await uploadMediaFiles([photo]) : [];
      return facebookApi.replyPersonalComment(id, {
        postId,
        commentId,
        text,
        ...(file ? { photo: toUploaded(file) } : {}),
      });
    });
    if (ok) drafts.value = { ...drafts.value, [key]: '' };
    return ok;
  }

  return {
    walls,
    waitingByAccount,
    errors,
    outdated,
    busy,
    drafts,
    load,
    refresh,
    add,
    reload,
    reply,
  };
});
