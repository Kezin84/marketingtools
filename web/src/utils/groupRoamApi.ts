import { callWorker, qs } from '@/utils/facebookApi';
import type { CommentActor, CommentLine, InteractMode, ReactionKind } from '@/utils/commentRunApi';
import type { PostView } from '@/utils/postView';
import { shortClock } from '@/utils/restTime';

/** Lượt dạo nhóm Facebook (luồng Chọn nhóm), xem worker facebook/groupRoams.ts */
export interface RoamGroupRef {
  id: string;
  name: string;
  url: string;
}

export interface RoamActorPlan extends CommentActor {
  groups: RoamGroupRef[];
}

export interface RoamFilter {
  include: string[];
  exclude: string[];
  maxHours: number;
  skipOtherActors: boolean;
  skipRecentAuthor: boolean;
  skipAuthors: string[];
}

export interface GroupRoamLog {
  id: string;
  at: number;
  actor: string;
  actorName: string;
  groupId: string;
  groupName: string;
  postUrl: string;
  authorName: string;
  snippet: string;
  text: string;
  reacted: ReactionKind | '';
  state: 'sent' | 'failed' | 'unsure';
  error: string;
  note: string;
}

export interface GroupRoam {
  id: string;
  name: string;
  actors: RoamActorPlan[];
  interact: InteractMode;
  reactions: ReactionKind[];
  filter: RoamFilter;
  minMin: number;
  maxMin: number;
  perDay: number;
  reactPerDay: number;
  perGroup: number;
  fromHour: number;
  toHour: number;
  state: 'running' | 'paused';
  reason: string;
  createdAt: number;
  updatedAt: number;
  stopped: Record<string, string>;
  lineCount: number;
  groupCount: number;
  logCount: number;
  todaySent: number;
  todayFailed: number;
  nextAt: number;
}

export type GroupRoamDetail = GroupRoam & {
  lines: CommentLine[];
  log: GroupRoamLog[];
};

export interface GroupRoamList {
  roams: GroupRoam[];
  today: Record<string, number>;
  reactToday: Record<string, number>;
  /** Điện thoại đã hỗ trợ chọn câu riêng cho từng tài khoản */
  lineActors?: boolean;
}

export interface NewGroupRoam {
  id: string;
  name: string;
  actors: RoamActorPlan[];
  lines: CommentLine[];
  interact: InteractMode;
  reactions: ReactionKind[];
  filter: RoamFilter;
  minMin: number;
  maxMin: number;
  perDay: number;
  reactPerDay: number;
  perGroup: number;
  fromHour: number;
  toHour: number;
}

export type GroupRoamAction = 'pause' | 'resume' | 'delete';

export interface TestReadPost {
  groupId: string;
  groupName: string;
  postId: string;
  url: string;
  authorName: string;
  snippet: string;
  createdAt: number;
  ok: boolean;
  reason: string;
}

export interface TestReadJob {
  id: string;
  actorKey: string;
  state: 'running' | 'done' | 'failed';
  total: number;
  done: number;
  items: TestReadPost[];
  error: string;
  createdAt: number;
}

export const GROUP_ROAM_LIMITS = {
  maxRoams: 10,
  maxTestGroups: 5,
  minGap: 5,
  maxGap: 720,
  defaultMinGap: 10,
  defaultMaxGap: 30,
  defaultPerDay: 10,
  maxPerDay: 20,
  defaultPerGroup: 2,
  maxPerGroup: 5,
  defaultReactPerDay: 20,
  maxReactPerDay: 20,
  defaultFromHour: 8,
  defaultToHour: 22,
};

const ROOT = 'facebook/group-roams';
export const groupRoamApi = {
  list: () => callWorker<GroupRoamList>(ROOT),
  one: (id: string) => callWorker<GroupRoamDetail>(`${ROOT}/one?${qs({ id })}`),
  create: (roam: NewGroupRoam) => callWorker<GroupRoam>(`${ROOT}/create`, roam, 60_000),
  update: (roam: NewGroupRoam) => callWorker<GroupRoamDetail>(`${ROOT}/update`, roam, 60_000),
  control: (id: string, action: GroupRoamAction) =>
    callWorker<GroupRoamList>(`${ROOT}/control`, { id, action }),
  startTestRead: (input: {
    actor: CommentActor;
    groups: RoamGroupRef[];
    filter: RoamFilter;
    interact: InteractMode;
  }) => callWorker<TestReadJob>(`${ROOT}/test-read`, input),
  getTestRead: (id: string) => callWorker<TestReadJob>(`${ROOT}/test-read?${qs({ id })}`),
};

/** Đưa lượt dạo nhóm về dạng PostView để hiển thị chung trong tab Đang chạy */
export function groupRoamView(r: GroupRoam, now = Date.now()): PostView {
  const dailyCap = r.actors.length * (r.interact === 'react' ? r.reactPerDay : r.perDay);
  const hours = `${r.fromHour}h tới ${r.toHour}h`;
  let note = '';
  if (r.state === 'paused') {
    note = `Dạo ${r.groupCount} nhóm, đang tạm dừng, hôm nay ${r.todaySent} lượt`;
  } else if (r.nextAt > now + 90_000) {
    note = `Dạo ${r.groupCount} nhóm (${hours}), nghỉ tới ${shortClock(r.nextAt)}`;
  } else {
    note = `Dạo ${r.groupCount} nhóm (${hours}), hôm nay đã làm ${r.todaySent} lượt`;
  }
  return {
    id: `roam:${r.id}`,
    name: r.name,
    state: r.state,
    kind: 'repeat',
    locked: false,
    note,
    warn: r.reason || Object.values(r.stopped).join(' '),
    nextAt: r.nextAt,
    at: r.updatedAt || r.createdAt,
    accounts: r.actors.map((a) => a.key),
    count: {
      total: Math.max(dailyCap, r.todaySent + r.todayFailed, 1),
      waiting: Math.max(0, dailyCap - r.todaySent),
      sent: r.todaySent,
      failed: r.todayFailed,
    },
    minSec: r.minMin * 60,
    maxSec: r.maxMin * 60,
  };
}
