import type { PostRun, PostTry } from '@/stores/facebookPosts';
import type { FacebookPost, PersonalPost } from '@/utils/facebookApi';
import { sayMoment, type CalendarCard } from '@/utils/postCalendar';
import { toUploaded } from '@/utils/postExtras';
import type { PostRow, PostView } from '@/utils/postView';

const firstLine = (text: string): string =>
  text
    .split('\n')
    .find((l) => l.trim())
    ?.trim() || '';
export const pageTitle = (p: FacebookPost): string => firstLine(p.message) || 'Bài không có chữ';
export function nickTitle(p: Pick<PersonalPost, 'text' | 'files'>): string {
  if (firstLine(p.text)) return firstLine(p.text);
  return p.files.some((f) => f.mimeType.startsWith('video/')) ? 'Video' : `${p.files.length} ảnh`;
}
export const nickMode = (p: PersonalPost): string =>
  p.mode === 'auto' ? 'tự đăng' : 'nhắc bạn đăng';

const MOOD = {
  scheduled: { state: 'Đã hẹn', mood: 'dim' },
  running: { state: 'Đang đăng', mood: 'main' },
  due: { state: 'Chờ bạn đăng', mood: 'wait' },
  done: { state: 'Đã đăng', mood: 'good' },
  failed: { state: 'Chưa đăng được', mood: 'bad' },
} as const;
export const nickState = (p: PersonalPost): string => MOOD[p.state].state;

export const pageCard = (p: FacebookPost): CalendarCard => ({
  key: `page:${p.id}`,
  ref: `page:${p.id}`,
  at: p.scheduledAt || p.createdAt,
  title: pageTitle(p),
  sub: p.pageName,
  tone: p.scheduledAt ? 'once' : 'done',
  ...MOOD[p.scheduledAt ? 'scheduled' : 'done'],
  movable: p.scheduledAt > 0,
  runs: p.scheduledAt ? 1 : 0,
});
export const nickCard = (p: PersonalPost, name: string): CalendarCard => ({
  key: `nick:${p.id}`,
  ref: `nick:${p.id}`,
  at: p.doneAt || p.at,
  title: nickTitle(p),
  sub: p.state === 'scheduled' ? `${name}, ${nickMode(p)}` : name,
  tone: p.state === 'scheduled' ? 'once' : 'done',
  ...MOOD[p.state],
  movable: p.state === 'scheduled',
  runs: p.state === 'scheduled' ? 1 : 0,
});

const single = {
  state: 'paused',
  locked: true,
  warn: '',
  nextAt: 0,
  accounts: [],
  count: { total: 1, waiting: 1, sent: 0, failed: 0 },
  minSec: 0,
  maxSec: 0,
} satisfies Partial<PostView>;
/** Bài hẹn của Trang trong danh sách */
export const pagePlan = (p: FacebookPost): PostView => ({
  ...single,
  id: `page:${p.id}`,
  name: pageTitle(p),
  kind: 'now',
  at: p.scheduledAt,
  planned: `${p.pageName}, sẽ đăng lúc ${sayMoment(p.scheduledAt)}`,
});
/** Bài đang chờ hoặc đang đăng của nick trong danh sách */
export const nickPlan = (p: PersonalPost, name: string): PostView => ({
  ...single,
  id: `nick:${p.id}`,
  name: nickTitle(p),
  kind: p.mode === 'remind' ? 'remind' : 'now',
  at: p.at,
  planned:
    p.state === 'due'
      ? `${name}, chờ bạn bấm Đăng trên Facebook`
      : p.state === 'running'
        ? `${name}, đang đăng`
        : `${name}, ${p.mode === 'auto' ? 'tự đăng' : 'nhắc bạn đăng'} lúc ${sayMoment(p.at)}`,
});

export const UNSURE = 'Bài có thể đã lên rồi, xem trên Facebook trước khi đăng lại.';
const failText = (error: string, unsure: boolean): string =>
  unsure ? `${error.replace(/([^.!?])$/, '$1.')} ${UNSURE}` : error.replace(/\.$/, '');

/** Một nơi của lần đăng gần nhất. Bài của nick thì hỏi danh sách trên điện thoại xem tới đâu rồi. */
function runRow(r: PostTry, run: PostRun, posts: PersonalPost[]): PostRow {
  const row: PostRow = {
    id: `${r.kind}:${r.id}`,
    name: r.name,
    account: r.kind,
    chat: r.id,
    state: r.state === 'running' ? 'sending' : r.state === 'done' ? 'sent' : 'failed',
    error: failText(r.error, r.unsure),
    at: r.at,
    plan: run.scheduleAt,
    open: true,
  };
  if (r.kind === 'page' || r.state !== 'done') return row;
  const p = posts.find((x) => x.id === r.jobId);
  if (!p) return { ...row, open: false };
  if (p.state === 'scheduled')
    return p.at > Date.now() ? { ...row, plan: p.at } : { ...row, state: 'sending' };
  if (p.state === 'running') return { ...row, state: 'sending' };
  if (p.state === 'due')
    return {
      ...row,
      state: 'waiting',
      error: 'Chờ bạn bấm Đăng trên Facebook',
      go: 'Sang Facebook',
    };
  if (p.state === 'failed')
    return { ...row, state: 'failed', error: failText(p.error, p.unsure), at: p.doneAt };
  return { ...row, at: p.doneAt, plan: 0 };
}
export const runRows = (run: PostRun, posts: PersonalPost[]): PostRow[] =>
  run.rows.map((r) => runRow(r, run, posts));

export function runView(run: PostRun, rows: PostRow[]): PostView {
  const n = (...states: Array<PostRow['state']>): number =>
    rows.filter((r) => states.includes(r.state)).length;
  const count = {
    total: rows.length,
    waiting: n('waiting', 'sending'),
    sent: n('sent'),
    failed: n('failed'),
  };
  const due = n('waiting');
  const live = count.waiting > 0;
  return {
    id: 'run',
    name: nickTitle({ text: run.draft.text, files: run.draft.files.map(toUploaded) }),
    state: live ? 'running' : 'done',
    kind: run.scheduleAt ? 'plan' : due && !n('sending') ? 'remind' : 'now',
    locked: live,
    note: !live
      ? ''
      : n('sending')
        ? run.scheduleAt
          ? 'Đang hẹn từng nơi'
          : 'Đang đăng'
        : `Còn ${due} bài chờ bạn bấm Đăng trên Facebook`,
    warn: run.rows
      .filter((r) => r.warning)
      .map((r) => `${r.name}: ${r.warning}`)
      .join(' '),
    nextAt: 0,
    at: Math.max(run.at, ...rows.map((r) => r.at)),
    accounts: [],
    count,
    minSec: 0,
    maxSec: 0,
  };
}
