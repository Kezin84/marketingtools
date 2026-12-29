import crypto from 'node:crypto';
import path from 'node:path';
import { readEncrypted, wait, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { expandSpin } from '../utils/spintax';
import { getPostJob, startPost } from './facebookPosts';
import { getPersonalRecord, type PersonalAccountRecord } from './facebookPersonalStore';
import {
  canUsePostApi,
  hasPageApi,
  resolveUpload,
  type UploadedFile,
} from './facebookService';
import { getFacebookState } from './facebookStore';
import { exclusive, isNickBusy } from './personalComments';
import { openAsPage } from './personalGroups';
import { createStory, type StoryResult } from './personalStory';
import { openSession, UnsureError, uploadPhoto } from './personalWeb';

/**
 * Đăng nhiều bài vào nhiều nhóm Facebook, bằng nick và bằng Trang (nhờ nick quản lý Trang).
 * - auto: điện thoại tự đăng từng lượt, nghỉ giữa hai lượt, mỗi nick có giới hạn nhóm trong ngày.
 * - manual: người dùng tự bấm đăng, ở đây chỉ nhớ lượt nào xong và nhắc khi tới giờ.
 */
export type GroupRunMode = 'each' | 'split' | 'cross' | 'wall';
type JobKind = 'wall' | 'group' | 'share';
type JobState = 'waiting' | 'sending' | 'sent' | 'failed';

export interface GroupRef {
  id: string;
  /** Mã nhóm trên Facebook, rỗng = chỉ tự bấm được */
  fbId: string;
  name: string;
  url: string;
}
interface GroupPost {
  text: string;
  files: UploadedFile[];
}
/** key = "nick:ID" hoặc "page:ID". via = nick dùng để đăng thay Trang. */
interface GroupActor {
  key: string;
  via: string;
  name: string;
}
interface GroupJob {
  id: string;
  actor: string;
  post: number;
  kind: JobKind;
  /** Nhóm đầu là nhóm chính, các nhóm sau nhận kèm */
  groups: number[];
  /** Chữ đã chọn sẵn cho lượt này, để đăng lại vẫn y như vậy */
  text: string;
  state: JobState;
  error: string;
  /** Có thể đã lên rồi */
  unsure: boolean;
  /** Chờ quản trị nhóm duyệt */
  pending: boolean;
  url: string;
  /** Mã bài trên tường, để share vào nhóm */
  story: string;
  at: number;
  /** Đăng lại sau khi lỗi rõ ràng thì dùng mã mới */
  tries: number;
}
interface GroupRun {
  id: string;
  name: string;
  mode: GroupRunMode;
  way: 'auto' | 'manual';
  posts: GroupPost[];
  groups: GroupRef[];
  actors: GroupActor[];
  jobs: GroupJob[];
  minMin: number;
  maxMin: number;
  perDay: number;
  /** Giờ hẹn, 0 = bắt đầu luôn */
  startAt: number;
  begun: boolean;
  state: 'running' | 'paused' | 'done';
  reason: string;
  createdAt: number;
  finishedAt: number;
  /** Tự bấm: nghỉ tới lúc này */
  waitUntil: number;
  stopped: Record<string, string>;
  strikes: Record<string, number>;
  /** Hết phần trong ngày: nghỉ tới lúc này */
  resting: Record<string, number>;
}
export type GroupRunAction =
  'pause' | 'resume' | 'retry' | 'stop' | 'delete' | 'mark' | 'skip' | 'nowait';

const MAX_POSTS = 10;
const MAX_GROUPS = 1_000;
const MAX_JOBS = 2_000;
const MAX_CROSS = 10;
const MAX_TEXT = 20_000;
const MAX_PHOTOS = 10;
const MAX_PHOTO_MB = 10;
const MAX_VIDEO_MB = 50;
const MAX_OPEN = 20;
const MAX_KEPT = 50;
const MIN_GAP = 2;
const MAX_GAP = 720;
const MAX_PER_DAY = 50;
const MAX_STRIKES = 3;
const DAY_MS = 24 * 60 * 60_000;
const MAX_AHEAD_MS = 60 * DAY_MS;
/** Điện thoại tắt lúc tới giờ, bật lại trễ hơn chừng này thì hỏi lại chứ không tự đăng */
const LATE_MS = 60 * 60_000;
export const groupRunTiming = { tickMs: 2_000, minuteMs: 60_000, restMs: 1_500, pollMs: 2_000 };

interface Saved {
  runs: GroupRun[];
  /** Lúc sớm nhất nick hoặc Trang được đăng tiếp, tính chung cho mọi đợt */
  nextAt: Record<string, number>;
  /** Đã đăng vào bao nhiêu nhóm trong 24 giờ qua */
  used: Record<string, Array<{ at: number; n: number }>>;
  /** Lần cuối đăng vào từng nhóm */
  last: Record<string, number>;
}
const filePath = path.join(env.dataDir, 'facebook-group-runs.enc');
let saved: Saved | null = null;
let timer: NodeJS.Timeout | null = null;
const busy = new Set<string>();

const load = (): Saved =>
  (saved ??= readEncrypted<Saved>(filePath) || { runs: [], nextAt: {}, used: {}, last: {} });
function save(): void {
  const s = load();
  const done = s.runs.filter((r) => r.state === 'done').sort((a, b) => b.finishedAt - a.finishedAt);
  const old = new Set(done.slice(MAX_KEPT));
  if (old.size) s.runs = s.runs.filter((r) => !old.has(r));
  writeEncrypted(filePath, s);
}
function find(id: string): GroupRun {
  const r = load().runs.find((x) => x.id === id);
  if (!r) throw new Error('Không tìm thấy đợt đăng này');
  return r;
}
const actorOf = (r: GroupRun, key: string): GroupActor => r.actors.find((a) => a.key === key)!;
const count = (r: GroupRun, state: JobState): number =>
  r.jobs.filter((j) => j.state === state).length;

function usedToday(actor: string): Array<{ at: number; n: number }> {
  const s = load();
  s.used[actor] = (s.used[actor] || []).filter((u) => u.at > Date.now() - DAY_MS);
  return s.used[actor];
}
/** 0 = còn đăng được n nhóm nữa, khác 0 = phải chờ tới lúc đó */
function dayFreeAt(actor: string, n: number, perDay: number): number {
  const used = usedToday(actor);
  let total = used.reduce((sum, u) => sum + u.n, 0);
  for (const u of used) {
    if (total + n <= perDay) return 0;
    total -= u.n;
    if (total + n <= perDay) return u.at + DAY_MS;
  }
  return total + n <= perDay ? 0 : Date.now() + DAY_MS;
}

function toView(r: GroupRun) {
  const { posts, groups, jobs, strikes: _strikes, resting, ...rest } = r;
  const next = r.actors
    .filter((a) => jobs.some((j) => j.actor === a.key && j.state === 'waiting'))
    .map((a) => Math.max(load().nextAt[a.key] || 0, resting[a.key] || 0));
  const nextAt = next.length ? Math.min(...next) : 0;
  return {
    ...rest,
    nextAt: r.way === 'auto' && r.state === 'running' && nextAt > Date.now() ? nextAt : 0,
    postCount: posts.length,
    groupCount: groups.length,
    count: {
      total: jobs.length,
      waiting: count(r, 'waiting') + count(r, 'sending'),
      sent: count(r, 'sent'),
      failed: count(r, 'failed'),
    },
  };
}
export const listGroupRuns = () => ({
  runs: [...load().runs].sort((a, b) => b.createdAt - a.createdAt).map(toView),
  last: load().last,
});
export function readGroupRun(id: string) {
  const r = find(id);
  return { ...toView(r), posts: r.posts, groups: r.groups, jobs: r.jobs };
}

// ---- Tạo ----

export interface NewGroupRun {
  /** Mã do web đặt, bấm lại lúc mạng chập chờn cũng không đăng hai lần */
  id: string;
  mode: GroupRunMode;
  way: 'auto' | 'manual';
  posts: GroupPost[];
  groups: GroupRef[];
  actors: GroupActor[];
  jobs: Array<Pick<GroupJob, 'actor' | 'post' | 'kind' | 'groups'>>;
  minMin: number;
  maxMin: number;
  perDay: number;
  startAt: number;
}
const isVideo = (f: UploadedFile): boolean => f.mimeType.startsWith('video/');
const between = (v: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(Number(v) || 0)));

async function checkPost(p: GroupPost, i: number, auto: boolean): Promise<void> {
  const name = `Bài ${i + 1}`;
  if (!p.text.trim() && !p.files.length) throw new Error(`${name} chưa có nội dung`);
  if (p.text.length > MAX_TEXT) throw new Error(`${name} quá dài`);
  if (p.files.some((f) => !/^(image|video)\//.test(f.mimeType)))
    throw new Error(`${name}: chỉ kèm được ảnh hoặc video`);
  const videos = p.files.filter(isVideo).length;
  if (videos > 1 || (videos && p.files.length > 1))
    throw new Error(`${name}: chỉ kèm một video, hoặc nhiều ảnh`);
  if (videos && auto) throw new Error(`${name} có video. Tự đăng vào nhóm chỉ kèm được ảnh.`);
  if (p.files.length > MAX_PHOTOS) throw new Error(`${name}: tối đa ${MAX_PHOTOS} ảnh`);
  for (const f of p.files) await resolveUpload(f, videos ? MAX_VIDEO_MB : MAX_PHOTO_MB);
}
function checkActor(a: GroupActor, auto: boolean): void {
  const [kind, id] = [a.key.slice(0, 5), a.key.slice(5)];
  if (kind === 'page:') {
    if (!getFacebookState().pages.some((p) => p.id === id && p.enabled))
      throw new Error(`Trang ${a.name} chưa được bật trong SUPER SONAI`);
  } else if (kind !== 'nick:' || !getPersonalRecord(id))
    throw new Error('Có nick không còn trong SUPER SONAI');
  if (!auto) return;
  const rec = getPersonalRecord(kind === 'page:' ? a.via : id);
  if (!rec?.cookie)
    throw new Error(
      kind === 'page:'
        ? `Trang ${a.name} cần một nick quản lý đã có cookie mới tự đăng được`
        : `${a.name} chưa có cookie nên không tự đăng được`
    );
}

export async function createGroupRun(input: NewGroupRun) {
  if (!/^[\w-]{8,64}$/.test(input.id)) throw new Error('Mã đợt đăng không hợp lệ');
  const same = (): GroupRun | undefined => load().runs.find((r) => r.id === input.id);
  if (same()) return toView(same()!);

  const auto = input.way === 'auto';
  const { posts, groups, actors } = input;
  if (!posts.length) throw new Error('Bài chưa có nội dung');
  if (posts.length > MAX_POSTS) throw new Error(`Mỗi đợt tối đa ${MAX_POSTS} bài`);
  if (!groups.length || !input.jobs.length) throw new Error('Chưa chọn nhóm nào');
  if (groups.length > MAX_GROUPS || input.jobs.length > MAX_JOBS)
    throw new Error(`Mỗi đợt tối đa ${MAX_JOBS} lượt đăng, bớt bài hoặc bớt nhóm`);
  if (groups.some((g) => !g.url.startsWith('https://www.facebook.com/')))
    throw new Error('Có nhóm sai link, xem lại danh sách nhóm');
  if (auto && groups.some((g) => !/^\d+$/.test(g.fbId)))
    throw new Error('Có nhóm chưa lấy từ Facebook nên không tự đăng được');
  for (const a of actors) checkActor(a, auto);
  for (const [i, p] of posts.entries()) await checkPost(p, i, auto);
  // Trong lúc chờ đọc tệp có thể đã có lệnh trùng mã chạy trước
  if (same()) return toView(same()!);

  const now = Date.now();
  if (input.startAt && input.startAt < now - 60_000) throw new Error('Giờ hẹn đã qua');
  if (input.startAt > now + MAX_AHEAD_MS) throw new Error('Chỉ hẹn trước được tối đa 60 ngày');
  const s = load();
  if (s.runs.filter((r) => r.state !== 'done').length >= MAX_OPEN)
    throw new Error(`Đang có ${MAX_OPEN} đợt chưa xong. Xoá bớt rồi thử lại.`);

  const jobs = input.jobs.map((j, i): GroupJob => {
    const wall = j.kind === 'wall';
    const own = j.groups.slice(0, j.kind === 'group' ? MAX_CROSS : 1);
    if (!actors.some((a) => a.key === j.actor) || !posts[j.post])
      throw new Error('Lượt đăng không hợp lệ, chọn lại nhóm');
    if (!wall && (!own.length || own.some((g) => !groups[g])))
      throw new Error('Nhóm đã chọn không hợp lệ, chọn lại');
    return {
      id: String(i),
      actor: j.actor,
      post: j.post,
      kind: j.kind,
      groups: wall ? [] : own,
      text: expandSpin(posts[j.post].text).trim(),
      state: 'waiting',
      error: '',
      unsure: false,
      pending: false,
      url: '',
      story: '',
      at: 0,
      tries: 0,
    };
  });
  const minMin = between(input.minMin, auto ? MIN_GAP : 0, MAX_GAP);
  const widest = Math.max(1, ...jobs.map((j) => j.groups.length));
  const first = posts[0].text
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  const run: GroupRun = {
    id: input.id,
    name: (first || 'Bài đăng ảnh').slice(0, 80),
    mode: input.mode,
    way: input.way,
    posts,
    groups,
    actors,
    jobs,
    minMin,
    maxMin: Math.max(minMin, between(input.maxMin, 0, MAX_GAP)),
    perDay: Math.max(widest, between(input.perDay, 1, MAX_PER_DAY)),
    startAt: input.startAt > now ? input.startAt : 0,
    begun: false,
    state: 'running',
    reason: '',
    createdAt: now,
    finishedAt: 0,
    waitUntil: 0,
    stopped: {},
    strikes: {},
    resting: {},
  };
  s.runs = [...s.runs, run];
  save();
  tick();
  return toView(run);
}

// ---- Điều khiển ----

const restMs = (r: GroupRun): number =>
  Math.round((r.minMin + Math.random() * (r.maxMin - r.minMin)) * groupRunTiming.minuteMs);

export function controlGroupRun(id: string, action: GroupRunAction, job = '', url = '') {
  const r = find(id);
  const target = r.jobs.find((j) => j.id === job);
  const wake = { state: 'running', reason: '', stopped: {}, strikes: {} } as const;
  if (action === 'delete') {
    if (count(r, 'sending')) throw new Error('Đang đăng dở một nhóm, chờ xong rồi xoá');
    load().runs = load().runs.filter((x) => x !== r);
  } else if (action === 'pause') {
    if (r.state === 'running') Object.assign(r, { state: 'paused', reason: '' });
  } else if (action === 'resume') {
    // Đợt hẹn giờ mà chưa tới giờ thì vẫn chờ tới giờ
    if (r.state === 'paused') Object.assign(r, { ...wake, begun: r.startAt <= Date.now() });
  } else if (action === 'stop') {
    // Giữ lại những lượt đã đăng, bỏ các lượt chưa tới
    r.jobs = r.jobs.filter((j) => j.state !== 'waiting');
    if (r.jobs.length) Object.assign(r, { state: 'done', finishedAt: Date.now(), reason: '' });
    else load().runs = load().runs.filter((x) => x !== r);
  } else if (action === 'nowait') {
    r.waitUntil = 0;
  } else if (action === 'retry') {
    const again = r.jobs.filter((j) => j.state === 'failed' && (!job || j === target));
    if (!again.length) return listGroupRuns();
    for (const j of again) {
      // Lần trước không chắc đã lên chưa thì giữ mã cũ, để Facebook không tạo bài thứ hai
      if (!j.unsure) j.tries++;
      Object.assign(j, { state: 'waiting', error: '', unsure: false });
    }
    Object.assign(r, { ...wake, begun: true, finishedAt: 0 });
  } else {
    if (!target) throw new Error('Không tìm thấy lượt đăng này');
    if (target.state === 'sending') throw new Error('Điện thoại đang đăng lượt này');
    if (action === 'mark') {
      const link = /^https:\/\/([\w-]+\.)?(facebook\.com|fb\.watch)\//.test(url) ? url : '';
      const story = link.match(/(?:\/posts\/|story_fbid=|fbid=|\/permalink\/)(\d+)/)?.[1] || '';
      Object.assign(target, {
        state: 'sent',
        error: '',
        unsure: false,
        at: Date.now(),
        url: link,
        story,
      });
      note(r, target);
    } else if (target.state === 'waiting')
      Object.assign(target, { state: 'failed', error: 'Bạn đã bỏ qua lượt này', at: Date.now() });
    if (r.way === 'manual') {
      r.begun = true;
      if (action === 'mark' && count(r, 'waiting')) r.waitUntil = Date.now() + restMs(r);
    }
    settle(r);
  }
  save();
  tick();
  return listGroupRuns();
}

/** Ghi lại để tính giới hạn trong ngày và lần đăng gần nhất của nhóm */
function note(r: GroupRun, j: GroupJob): void {
  const s = load();
  usedToday(j.actor).push({ at: Date.now(), n: j.groups.length || 1 });
  for (const g of j.groups) s.last[r.groups[g].id] = Date.now();
}

// ---- Tự đăng ----

function notify(r: GroupRun, title: string, body: string, actor = r.actors[0]): void {
  void dispatchPushNotification({
    title,
    body,
    fcmTag: `fbgroups_${r.id}`,
    conversationId: '',
    accountId: actor.via || actor.key.slice(5),
    accountNick: actor.name,
    url: `/facebook/posts?groups=${encodeURIComponent(r.id)}`,
  }).catch((err) => console.warn('[Đăng nhóm] Lỗi gửi thông báo:', (err as Error).message));
}
function pauseWith(r: GroupRun, reason: string, actor?: string): void {
  Object.assign(r, { state: 'paused', reason });
  notify(r, 'Đã dừng đăng vào nhóm', `${r.name}: ${reason}`, actor ? actorOf(r, actor) : undefined);
}
/** Hết lượt thì đóng đợt này, còn lượt mà nick nào cũng phải dừng thì chờ người dùng */
function settle(r: GroupRun): void {
  if (r.state === 'done' || count(r, 'sending')) return;
  const left = r.jobs.filter((j) => j.state === 'waiting');
  if (!left.length) Object.assign(r, { state: 'done', reason: '', finishedAt: Date.now() });
  else if (r.state === 'running' && left.every((j) => r.stopped[j.actor]))
    pauseWith(r, `Còn ${left.length} lượt chưa đăng. ${r.stopped[left[0].actor]}`, left[0].actor);
}

/** Lỗi của cả nick chứ không riêng nhóm nào: đăng tiếp chỉ làm nặng thêm */
const NICK_TROUBLE =
  /tạm chặn|xác minh|đăng xuất|đăng nhập|cookie|mã phiên|không chuyển sang Trang|hồ sơ của Trang|đã đổi trang web|không còn trong/i;

async function openActor(a: GroupActor): Promise<PersonalAccountRecord> {
  if (a.key.startsWith('nick:')) return openSession(a.key.slice(5));
  const nick = await openSession(a.via);
  await wait(groupRunTiming.restMs);
  const pageId = a.key.slice(5);
  return (await openAsPage(nick, pageId, `https://www.facebook.com/${pageId}`)).rec;
}
const token = (r: GroupRun, j: GroupJob): string => `${r.id}-${j.id}-${j.tries}`;

/** Bài lên tường Trang đi bằng đường chính thức của Facebook, không cần nick */
async function wallOfPage(r: GroupRun, j: GroupJob): Promise<StoryResult> {
  const pageId = j.actor.slice(5);
  const id = crypto.createHash('sha1').update(token(r, j)).digest('hex');
  let job = startPost(id, {
    pageId,
    message: j.text,
    files: r.posts[j.post].files,
    scheduleAt: 0,
    firstComment: '',
    extras: { tags: [], place: null, feeling: '' },
  });
  while (job.state === 'running') {
    await wait(groupRunTiming.pollMs);
    job = getPostJob(id);
  }
  if (job.state === 'failed') throw new (job.unsure ? UnsureError : Error)(job.error);
  return {
    url: `https://www.facebook.com/${job.postId}`,
    id: job.postId.split('_').pop() || '',
    pending: false,
  };
}

async function publish(r: GroupRun, j: GroupJob): Promise<StoryResult> {
  const actor = actorOf(r, j.actor);
  // Trang có API và đủ quyền đăng bài thì đăng tường bằng API; thiếu thì tự chuyển sang đăng bằng cookie
  if (
    j.kind === 'wall' &&
    j.actor.startsWith('page:') &&
    hasPageApi(j.actor.slice(5)) &&
    canUsePostApi()
  ) {
    return wallOfPage(r, j);
  }
  let share = '';
  if (j.kind === 'share') {
    const wall = r.jobs.find((x) => x.kind === 'wall' && x.actor === j.actor && x.post === j.post);
    if (wall?.state !== 'sent') throw new Error('Bài chưa lên tường nên chưa share được');
    share = wall.story;
    if (!share) throw new Error('Không lấy được mã bài trên tường, hãy tự bấm share');
  }
  return exclusive(actor.via || actor.key.slice(5), async () => {
    const rec = await openActor(actor);
    const photoIds: string[] = [];
    if (!share)
      for (const f of r.posts[j.post].files) {
        await wait(groupRunTiming.restMs);
        photoIds.push(await uploadPhoto(rec, f));
      }
    await wait(groupRunTiming.restMs);
    const [main, ...also] = j.groups.map((g) => r.groups[g].fbId);
    return createStory(rec, {
      token: token(r, j),
      text: share ? '' : j.text,
      photoIds,
      ...(main ? { group: main, alsoTo: also } : { privacy: 'EVERYONE' as const }),
      ...(share ? { share } : {}),
    });
  });
}

async function sendOne(r: GroupRun, j: GroupJob): Promise<void> {
  Object.assign(j, { state: 'sending', at: Date.now(), error: '' });
  save();
  try {
    const res = await publish(r, j);
    Object.assign(j, { state: 'sent', url: res.url, story: res.id, pending: res.pending });
    r.strikes[j.actor] = 0;
    note(r, j);
  } catch (err) {
    const error = (err as Error).message;
    const unsure = err instanceof UnsureError;
    if (!unsure && NICK_TROUBLE.test(error)) {
      // Lượt này chưa đăng, giữ lại để bấm Đăng tiếp là chạy
      Object.assign(j, { state: 'waiting', at: 0 });
      r.stopped[j.actor] = `${actorOf(r, j.actor).name}: ${error}`;
    } else {
      Object.assign(j, { state: 'failed', error, unsure });
      if (unsure) note(r, j);
      // Bài chưa lên tường thì không có gì để share
      if (j.kind === 'wall')
        for (const x of r.jobs)
          if (
            x.kind === 'share' &&
            x.actor === j.actor &&
            x.post === j.post &&
            x.state === 'waiting'
          )
            Object.assign(x, { state: 'failed', error: 'Bài chưa lên tường nên chưa share được' });
      const n = (r.strikes[j.actor] = (r.strikes[j.actor] || 0) + 1);
      if (n >= MAX_STRIKES)
        r.stopped[j.actor] =
          `${actorOf(r, j.actor).name} lỗi ${MAX_STRIKES} lượt liên tiếp. Lỗi cuối: ${error}`;
    }
  }
  if (j.state !== 'waiting') j.at = Date.now();
  load().nextAt[j.actor] = Date.now() + restMs(r);
  settle(r);
  save();
}

function begin(r: GroupRun, now: number): void {
  r.begun = true;
  if (r.startAt && now - r.startAt > LATE_MS)
    return pauseWith(
      r,
      'Lúc tới giờ hẹn điện thoại đang tắt nên chưa đăng. Bấm Đăng tiếp nếu vẫn muốn đăng.'
    );
  if (r.way === 'manual' && r.startAt)
    notify(r, 'Tới giờ đăng vào nhóm', `${r.name}, ${r.jobs.length} lượt chờ bạn bấm`);
}

function tick(): void {
  if (!timer) return;
  const now = Date.now();
  const s = load();
  let dirty = false;
  for (const r of s.runs) {
    if (r.state !== 'running' || r.begun || r.startAt > now) continue;
    begin(r, now);
    dirty = true;
  }
  const running = s.runs.filter((r) => r.state === 'running' && r.begun && r.way === 'auto');
  for (const actor of new Set(running.flatMap((r) => r.actors.map((a) => a.key)))) {
    if (busy.has(actor) || (s.nextAt[actor] || 0) > now) continue;
    for (const r of running) {
      if (r.stopped[actor] || (r.resting[actor] || 0) > now) continue;
      const j = r.jobs.find((x) => x.actor === actor && x.state === 'waiting');
      if (!j) continue;
      const a = actorOf(r, actor);
      const nick = a.via || actor.slice(5);
      // Nick đang làm việc khác, hoặc Trang khác cũng đang mượn nick này
      if (isNickBusy(nick)) break;
      const freeAt = dayFreeAt(actor, j.groups.length || 1, r.perDay);
      if (freeAt) {
        r.resting[actor] = freeAt + 60_000;
        dirty = true;
        continue;
      }
      busy.add(actor);
      void sendOne(r, j)
        .catch((err) => console.warn('[Đăng nhóm] Lỗi:', (err as Error).message))
        .finally(() => busy.delete(actor));
      break;
    }
  }
  if (dirty) save();
}

export function startGroupRuns(): void {
  if (!env.allowedAdminEmail || timer) return;
  timer = setInterval(tick, groupRunTiming.tickMs);
  let cut = false;
  for (const r of load().runs) {
    // Tắt giữa lúc đang đăng thì không rõ đã lên chưa, để người dùng tự xem
    for (const j of r.jobs) {
      if (j.state !== 'sending') continue;
      Object.assign(j, {
        state: 'failed',
        error: 'Điện thoại tắt lúc đang đăng',
        unsure: true,
        at: Date.now(),
      });
      note(r, j);
      cut = true;
    }
    if (cut) settle(r);
  }
  if (cut) save();
}
export function stopGroupRuns(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
