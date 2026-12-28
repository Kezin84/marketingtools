import { callWorker, qs, type UploadedFile } from '@/utils/facebookApi';
import type { GroupMode } from '@/utils/groupPlan';
import { sayMoment, type CalendarCard } from '@/utils/postCalendar';
import type { PostRow, PostView } from '@/utils/postView';

/** Đợt đăng bài vào nhóm Facebook trên điện thoại, xem worker facebook/groupRuns.ts */
export interface GroupRef {
  id: string;
  fbId: string;
  name: string;
  url: string;
}
export interface GroupPostContent {
  text: string;
  files: UploadedFile[];
}
export interface GroupActor {
  /** "nick:ID" hoặc "page:ID" */
  key: string;
  /** Nick đăng thay Trang */
  via: string;
  name: string;
}
export interface GroupJob {
  id: string;
  actor: string;
  post: number;
  kind: 'wall' | 'group' | 'share';
  /** Vị trí trong groups, nhóm đầu là nhóm chính */
  groups: number[];
  text: string;
  state: 'waiting' | 'sending' | 'sent' | 'failed';
  error: string;
  unsure: boolean;
  pending: boolean;
  url: string;
  at: number;
}
export interface GroupRun {
  id: string;
  name: string;
  mode: GroupMode;
  way: 'auto' | 'manual';
  actors: GroupActor[];
  minMin: number;
  maxMin: number;
  perDay: number;
  startAt: number;
  begun: boolean;
  state: 'running' | 'paused' | 'done';
  reason: string;
  createdAt: number;
  finishedAt: number;
  waitUntil: number;
  stopped: Record<string, string>;
  nextAt: number;
  postCount: number;
  groupCount: number;
  count: { total: number; waiting: number; sent: number; failed: number };
}
export type GroupRunDetail = GroupRun & {
  posts: GroupPostContent[];
  groups: GroupRef[];
  jobs: GroupJob[];
};
export interface GroupRunList {
  runs: GroupRun[];
  /** Lần cuối đăng vào từng nhóm */
  last: Record<string, number>;
}
export type NewGroupRun = Pick<
  GroupRun,
  'id' | 'mode' | 'way' | 'actors' | 'minMin' | 'maxMin' | 'perDay' | 'startAt'
> & {
  posts: GroupPostContent[];
  groups: GroupRef[];
  jobs: Array<Pick<GroupJob, 'actor' | 'post' | 'kind' | 'groups'>>;
};
export type GroupRunAction =
  'pause' | 'resume' | 'retry' | 'stop' | 'delete' | 'mark' | 'skip' | 'nowait';

const ROOT = 'facebook/group-runs';
export const groupRunApi = {
  list: () => callWorker<GroupRunList>(ROOT),
  one: (id: string) => callWorker<GroupRunDetail>(`${ROOT}/one?${qs({ id })}`),
  create: (run: NewGroupRun) => callWorker<GroupRun>(`${ROOT}/create`, run, 60_000),
  control: (id: string, action: GroupRunAction, job = '', url = '') =>
    callWorker<GroupRunList>(`${ROOT}/control`, { id, action, job, url }),
};

// ---- Đưa về dạng vẽ chung với các nền tảng khác ----

export const isPlanned = (r: GroupRun): boolean => r.state !== 'done' && !r.begun && r.startAt > 0;

export function groupView(r: GroupRun): PostView {
  const manual = r.way === 'manual';
  const planned = isPlanned(r);
  return {
    id: `groups:${r.id}`,
    name: r.name,
    state: r.state,
    kind: manual ? 'remind' : 'now',
    locked: false,
    ...(planned
      ? {
          planned:
            r.state === 'paused'
              ? 'Đang tạm dừng'
              : `${r.groupCount} nhóm, ${manual ? 'nhắc bạn đăng' : 'tự đăng'} lúc ${sayMoment(r.startAt)}`,
        }
      : manual && r.state === 'running'
        ? { note: `Còn ${r.count.waiting} lượt chờ bạn bấm đăng` }
        : {}),
    warn: r.state === 'done' ? '' : r.reason || Object.values(r.stopped).join(' '),
    nextAt: r.nextAt,
    at: r.state === 'done' ? r.finishedAt : r.startAt || r.createdAt,
    accounts: r.actors.map((a) => a.key),
    count: r.count,
    minSec: r.minMin * 60,
    maxSec: r.maxMin * 60,
  };
}
export const groupCard = (r: GroupRun): CalendarCard => ({
  key: `groups:${r.id}`,
  at: r.startAt || r.createdAt,
  title: r.name,
  sub: `${r.groupCount} nhóm`,
  tone: r.state === 'done' ? 'done' : r.state === 'paused' ? 'paused' : 'once',
  ...(isPlanned(r)
    ? { state: 'Đã hẹn', mood: 'dim' as const }
    : r.state === 'done'
      ? r.count.sent
        ? { state: `Đã đăng ${r.count.sent}/${r.count.total}`, mood: 'good' as const }
        : { state: 'Chưa đăng được', mood: 'bad' as const }
      : { state: `Đang đăng ${r.count.sent}/${r.count.total}`, mood: 'main' as const }),
  runs: r.state === 'done' ? 0 : 1,
});

export function jobName(r: GroupRunDetail, j: GroupJob): string {
  if (j.kind === 'wall') return `Tường của ${r.actors.find((a) => a.key === j.actor)?.name}`;
  const first = r.groups[j.groups[0]!]?.name || 'Nhóm Facebook';
  return j.groups.length > 1 ? `${first} và ${j.groups.length - 1} nhóm nữa` : first;
}
/** Chỗ mở lại: bài đã đăng, không có thì mở nhóm */
export const jobUrl = (r: GroupRunDetail, j: GroupJob): string =>
  j.url ||
  r.groups[j.groups[0]!]?.url ||
  `https://www.facebook.com/${j.actor.startsWith('page:') ? j.actor.slice(5) : 'me'}`;

export const groupRows = (r: GroupRunDetail): PostRow[] =>
  r.jobs.map((j) => ({
    id: j.id,
    name: jobName(r, j),
    account: j.actor,
    chat: String(j.post),
    state: j.state,
    error:
      j.error && j.unsure
        ? `${j.error.replace(/\.$/, '')}. Bài có thể đã lên rồi, xem trên Facebook trước khi đăng lại`
        : j.error || (j.state === 'waiting' && r.way === 'manual' ? 'Chờ bạn bấm đăng' : ''),
    at: j.at,
    plan: 0,
    open: true,
    note: j.pending ? 'chờ quản trị nhóm duyệt' : j.kind === 'share' ? 'share từ tường' : '',
    ...(j.state === 'failed' || (j.state === 'waiting' && r.way === 'manual')
      ? { go: 'Tự bấm' }
      : {}),
  }));
