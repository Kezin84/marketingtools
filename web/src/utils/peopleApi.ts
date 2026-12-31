import { callWorker, qs } from '@/utils/facebookApi';

/** Tìm người, kết bạn trên Facebook, xem worker facebook/peopleRoutes.ts */

export type PersonFrom = 'comment' | 'reaction' | 'share' | 'member';
/** phone = điện thoại chạy bằng cookie, pc = Trình duyệt ảo trên máy tính */
export type PeopleWay = 'phone' | 'pc';

export interface FoundPerson {
  uid: string;
  name: string;
  url: string;
  avatar: string;
  from: PersonFrom[];
  /** LIKE, LOVE... */
  reaction: string;
  text: string;
  /** 0 = Facebook không cho biết */
  at: number;
  /** friends = đã là bạn, sent = đã gửi lời mời, incoming = họ mời mình, no = không cho mời */
  relation: '' | 'can' | 'friends' | 'sent' | 'incoming' | 'no';
  admin: boolean;
}

export interface PeopleScan {
  id: string;
  title: string;
  kind: 'post' | 'group';
  nick: string;
  way: PeopleWay;
  sources: Array<{ url: string; name: string; done: boolean }>;
  wants: PostWants;
  limit: number;
  state: 'waiting' | 'running' | 'done' | 'failed' | 'stopped';
  step: string;
  notes: string[];
  error: string;
  count: number;
  /** Người dùng tên ẩn danh, không mời được */
  hidden: number;
  createdAt: number;
  finishedAt: number;
  /** Vì sao chưa bắt đầu được, rỗng = không vướng gì */
  offline: string;
}
export interface PostWants {
  comments: boolean;
  reactions: boolean;
  shares: boolean;
}

export type InviteState = 'waiting' | 'sending' | 'sent' | 'friend' | 'skipped' | 'failed';
export interface Invite {
  id: string;
  uid: string;
  url: string;
  name: string;
  avatar: string;
  source: string;
  state: InviteState;
  error: string;
  retry: boolean;
  at: number;
}
export interface InviteRules {
  way: PeopleWay;
  minMin: number;
  maxMin: number;
  /** Phút trong ngày, giờ Việt Nam */
  from: number;
  to: number;
  limitOn: boolean;
  limit: number;
  grow: boolean;
}
export interface InviteQueue extends InviteRules {
  nick: string;
  paused: boolean;
  /** Vì sao tự dừng, rỗng = mình tự bấm */
  pauseReason: string;
  nextAt: number;
  items: Invite[];
  today: number;
  /** 0 = không giới hạn */
  limitNow: number;
  offline: string;
}

export interface ScanDetail {
  scan: PeopleScan;
  people: FoundPerson[];
  /** Ai đang chờ mời, đã mời, theo mã người */
  states: Record<string, { state: InviteState; nick: string }>;
}
export interface NewScan {
  kind: PeopleScan['kind'];
  nick: string;
  way: PeopleWay;
  sources: Array<{ url: string; name: string }>;
  wants: PostWants;
  limit: number;
}
export type NewInvite = Pick<FoundPerson, 'uid' | 'url' | 'name' | 'avatar'>;
export type ScanAction = 'stop' | 'again' | 'delete' | 'rename';
export type InviteAction = 'pause' | 'resume' | 'retry' | 'clear' | 'check';
type Queues = { queues: InviteQueue[] };

export const PEOPLE_LIMITS = {
  links: 20,
  groups: 10,
  minPeople: 10,
  maxPeople: 5_000,
  people: 500,
  minGap: 2,
  maxGap: 1_440,
  maxPerDay: 200,
  waiting: 2_000,
};
export const DEFAULT_RULES: InviteRules = {
  way: 'phone',
  minMin: 10,
  maxMin: 30,
  from: 8 * 60,
  to: 21 * 60,
  limitOn: true,
  limit: 10,
  grow: false,
};

const ROOT = 'facebook/people';
export const peopleApi = {
  /** Không có gì mới từ lần hỏi trước thì chỉ trả same */
  list: (rev: string) =>
    callWorker<{ rev: string; same?: boolean; scans?: PeopleScan[]; queues?: InviteQueue[] }>(
      `${ROOT}/?${qs({ rev })}`
    ),
  scan: (id: string) => callWorker<ScanDetail>(`${ROOT}/scan?${qs({ id })}`),
  createScan: (input: NewScan) => callWorker<PeopleScan>(`${ROOT}/scan`, input),
  controlScan: (id: string, action: ScanAction, title = '') =>
    callWorker<PeopleScan[]>(`${ROOT}/scan/control`, { id, action, title }),
  invite: (input: { nicks: string[]; people: NewInvite[]; source: string }) =>
    callWorker<Queues & { added: number; dup: number }>(`${ROOT}/invite`, input),
  setRules: (nicks: string[], rules: InviteRules) =>
    callWorker<Queues>(`${ROOT}/invite/rules`, { nicks, rules }),
  control: (nick: string, action: InviteAction) =>
    callWorker<Queues>(`${ROOT}/invite/control`, { nick, action }),
  /** Không truyền mã nào = bỏ hết người chưa mời */
  drop: (nick: string, ids: string[] = []) =>
    callWorker<Queues>(`${ROOT}/invite/drop`, { nick, ids }),
  pcKey: () => callWorker<{ key: string }>(`${ROOT}/pc-key`, {}),
};
