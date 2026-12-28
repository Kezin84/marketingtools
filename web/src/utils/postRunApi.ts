import type { NativeScheduledItem, PostScriptItem } from '@/types';
import { callWorker, qs } from '@/utils/facebookApi';

/** Đợt đăng bài Telegram do điện thoại tự chạy, xem worker telegram/postRuns.ts */
export interface PostRunTarget {
  id: string;
  account: string;
  chat: string;
  title: string;
  topic: number | null;
  topicTitle: string;
  /** Đăng bài thứ mấy */
  post: number;
  /** Giờ hẹn trên Telegram tính bằng giây, 0 = đăng luôn */
  plan: number;
  state: 'waiting' | 'sending' | 'sent' | 'failed';
  error: string;
  at: number;
  message: number;
}
export interface PostRun {
  id: string;
  name: string;
  /** plan = đưa bài hẹn lên Telegram, campaign = một lượt của lịch lặp */
  kind: 'now' | 'plan' | 'campaign';
  campaign: string;
  minSec: number;
  maxSec: number;
  state: 'running' | 'paused' | 'done';
  reason: string;
  /** Lịch lặp đang đăng, không tạm dừng được */
  outside: boolean;
  createdAt: number;
  finishedAt: number;
  stopped: Record<string, string>;
  accounts: string[];
  offline: string[];
  nextAt: number;
  postCount: number;
  names: string[];
  count: { total: number; waiting: number; sent: number; failed: number };
}
export type PostRunDetail = PostRun & { posts: PostScriptItem[]; targets: PostRunTarget[] };
export interface NewPostRun {
  id: string;
  name: string;
  posts: PostScriptItem[];
  targets: Array<
    Pick<PostRunTarget, 'account' | 'chat' | 'title' | 'topic' | 'topicTitle' | 'post' | 'plan'>
  >;
  minSec: number;
  maxSec: number;
  repeatSec: number;
}
export type PostRunAction = 'pause' | 'resume' | 'retry' | 'stop' | 'delete';

export const postRunApi = {
  list: () => callWorker<PostRun[]>('posts'),
  one: (id: string) => callWorker<PostRunDetail>(`posts/one?${qs({ id })}`),
  create: (run: NewPostRun) => callWorker<PostRun>('posts/create', run),
  control: (id: string, action: PostRunAction, target = '') =>
    callWorker<PostRun[]>('posts/control', { id, action, target }),
  test: (account: string, post: PostScriptItem, group: string) =>
    callWorker<boolean>('posts/test', { account, post, group }, 120_000),
  move: (account: string, chat: string, title: string, messages: number[], at: number) =>
    callWorker<NativeScheduledItem[]>('posts/move', { account, chat, title, messages, at }),
};
