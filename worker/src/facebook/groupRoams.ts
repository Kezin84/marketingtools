import crypto from 'node:crypto';
import path from 'node:path';
import { readEncrypted, wait, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { expandSpin } from '../utils/spintax';
import {
  AlreadyDoneError,
  authorRecent,
  checkActor,
  checkLine,
  claimRoamNick,
  cleanLineActors,
  cleanReactions,
  DailyLimitError,
  DEFAULT_REACT_PER_DAY,
  executeInteract,
  foldText,
  getNickNextAt,
  hasAnyCommented,
  hasCommented,
  hasReacted,
  interactFreeAt,
  isRoamNickBusy,
  lineIndicesForActor,
  markCommented,
  markReacted,
  MAX_REACT_PER_DAY,
  NICK_TROUBLE,
  nickIdOf,
  postKeys,
  releaseRoamNick,
  saveSharedState,
  setNickNextAt,
  type CommentActor,
  type CommentLine,
  type InteractMode,
} from './commentRuns';
import { listPersonalRecords } from './facebookPersonalStore';
import { getFacebookState } from './facebookStore';
import {
  commentTiming,
  exclusive,
  reactedTodayCount,
  readFacebookHtml,
  sentTodayCount,
  type FoundStory,
  type ReactionKind,
} from './personalComments';
import { openAsPage } from './personalGroups';
import { openPage, openSession, UnsureError } from './personalWeb';

/**
 * Luồng Chọn nhóm (Bình luận dạo): điện thoại định kỳ mở ngẫu nhiên một nhóm đã lưu,
 * đọc bài mới, lọc theo từ khoá/thời gian/lịch sử rồi chọn ngẫu nhiên một bài đạt để tương tác.
 * Dùng chung hàm gửi, sổ nghỉ nextAt, giới hạn ngày và lịch sử với commentRuns.ts.
 */

export interface RoamGroupRef {
  id: string;
  name: string;
  url: string;
}

export interface RoamActorPlan extends CommentActor {
  groups: RoamGroupRef[];
}

export interface RoamFilter {
  /** Từ khoá cần có, rỗng = lấy hết, khớp ít nhất 1 từ là đạt */
  include: string[];
  /** Từ khoá loại trừ */
  exclude: string[];
  /** Chỉ lấy bài trong vòng N giờ (6, 12, 24, 48) */
  maxHours: number;
  /** Bỏ bài đã có tài khoản khác trong SUPER SONAI bình luận */
  skipOtherActors: boolean;
  /** Bỏ người đăng vừa được bình luận trong 7 ngày qua */
  skipRecentAuthor: boolean;
  /** Tên người đăng cần bỏ qua */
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

interface InflightEntry {
  postId: string;
  feedbackId: string;
  postUrl: string;
  groupId: string;
  groupName: string;
  authorName: string;
  snippet: string;
  text: string;
  at: number;
}

export interface GroupRoam {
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
  /** Khung giờ chạy theo giờ Việt Nam (UTC+7), mặc định 8..22 */
  fromHour: number;
  toHour: number;
  state: 'running' | 'paused';
  reason: string;
  createdAt: number;
  updatedAt: number;
  lineCursor: number;
  /** Con trỏ xoay câu riêng của từng tài khoản; lượt cũ thiếu trường này sẽ khởi tạo dần */
  lineCursors?: Record<string, number>;
  stopped: Record<string, string>;
  strikes: Record<string, number>;
  resting: Record<string, number>;
  inflight: Record<string, InflightEntry>;
  log: GroupRoamLog[];
}

export type GroupRoamAction = 'pause' | 'resume' | 'delete';

export interface NewGroupRoam {
  id: string;
  name: string;
  actors: RoamActorPlan[];
  lines: CommentLine[];
  interact?: InteractMode;
  reactions?: ReactionKind[];
  filter?: Partial<RoamFilter>;
  minMin: number;
  maxMin: number;
  perDay: number;
  reactPerDay?: number;
  perGroup: number;
  fromHour: number;
  toHour: number;
}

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

const MAX_ROAMS = 10;
const MAX_ACTORS = 20;
const MAX_GROUPS_PER_ACTOR = 200;
const MAX_LINES = 50;
const MAX_LOG = 300;
const MAX_TEST_GROUPS = 5;
const MAX_TEST_JOBS = 20;
const TEST_JOB_TTL_MS = 30 * 60_000;
const MIN_GAP = 5;
const DEFAULT_MIN_GAP = 10;
const DEFAULT_MAX_GAP = 30;
const MAX_GAP = 720;
const DEFAULT_PER_DAY = 10;
const MAX_PER_DAY = 20;
const DEFAULT_PER_GROUP = 2;
const MAX_PER_GROUP = 5;
const DEFAULT_FROM_HOUR = 8;
const DEFAULT_TO_HOUR = 22;
const ALLOWED_HOURS = [6, 12, 24, 48];
const MAX_STRIKES = 3;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const VN_OFFSET_MS = 7 * HOUR_MS;
const RECENT_AUTHOR_DAYS = 7;

export const groupRoamTiming = {
  tickMs: 2_000,
  minuteMs: 60_000,
  readMinMin: 3,
  readMaxMin: 6,
  groupCooldownMin: 20,
  restMs: 1_500,
  now: (): number => Date.now(),
};

interface Saved {
  roams: GroupRoam[];
  /** Số lượt từng tài khoản đã tương tác trong từng nhóm 24h qua: "actor::groupId" -> timestamps */
  groupUsed: Record<string, number[]>;
  /** Lần đọc gần nhất từng nhóm theo tài khoản: "actor::groupId" -> timestamp */
  lastReadGroup: Record<string, number>;
  /** Thời điểm sớm nhất tài khoản được đọc nhóm kế tiếp */
  nextReadActor: Record<string, number>;
}

const filePath = path.join(env.dataDir, 'facebook-group-roams.enc');
let saved: Saved | null = null;
let timer: NodeJS.Timeout | null = null;
const busy = new Set<string>();
/** Các bài đang được một tài khoản giữ chỗ để gửi, tránh hai nick đọc cùng lúc bình luận trùng bài */
const claimingPosts = new Set<string>();
const testJobs = new Map<string, TestReadJob>();

function load(): Saved {
  if (!saved) {
    const raw = readEncrypted<Saved>(filePath);
    saved = raw
      ? {
          roams: (raw.roams || []).map((r) => ({
            ...r,
            lineCursors: r.lineCursors || {},
            inflight: r.inflight || {},
            stopped: r.stopped || {},
            strikes: r.strikes || {},
            resting: r.resting || {},
            log: r.log || [],
          })),
          groupUsed: raw.groupUsed || {},
          lastReadGroup: raw.lastReadGroup || {},
          nextReadActor: raw.nextReadActor || {},
        }
      : { roams: [], groupUsed: {}, lastReadGroup: {}, nextReadActor: {} };
  }
  return saved;
}

function save(): void {
  const s = load();
  const now = groupRoamTiming.now();
  // Dọn sổ quá hạn 24 giờ cho gọn tệp
  for (const [k, arr] of Object.entries(s.groupUsed)) {
    const fresh = arr.filter((t) => now - t < DAY_MS);
    if (fresh.length) s.groupUsed[k] = fresh;
    else delete s.groupUsed[k];
  }
  writeEncrypted(filePath, s);
}

function find(id: string): GroupRoam {
  const r = load().roams.find((x) => x.id === id);
  if (!r) throw new Error('Không tìm thấy lượt dạo nhóm này');
  return r;
}

/** Giờ Việt Nam (UTC+7), 0..23, không phụ thuộc múi giờ của máy chạy */
export function vnHourOf(ts: number): number {
  return new Date(ts + VN_OFFSET_MS).getUTCHours();
}

export function inActiveHours(ts: number, fromHour: number, toHour: number): boolean {
  const h = vnHourOf(ts);
  return h >= fromHour && h < toHour;
}

const vnDayStart = (ts: number): number =>
  Math.floor((ts + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;

function getNickNextReadAt(actor: CommentActor): number {
  const s = load();
  const nickKey = `nick:${nickIdOf(actor)}`;
  return Math.max(s.nextReadActor[actor.key] || 0, s.nextReadActor[nickKey] || 0);
}

function setNickNextReadAt(actor: CommentActor, at: number): void {
  const s = load();
  const nickKey = `nick:${nickIdOf(actor)}`;
  s.nextReadActor[actor.key] = Math.max(s.nextReadActor[actor.key] || 0, at);
  s.nextReadActor[nickKey] = Math.max(s.nextReadActor[nickKey] || 0, at);
}

const safePerDay = (r: GroupRoam): number =>
  Math.min(MAX_PER_DAY, Math.max(1, Math.round(Number(r.perDay) || DEFAULT_PER_DAY)));
const safePerGroup = (r: GroupRoam): number =>
  Math.min(MAX_PER_GROUP, Math.max(1, Math.round(Number(r.perGroup) || DEFAULT_PER_GROUP)));

function groupUsedToday(actorKey: string, groupId: string, now: number): number {
  const key = `${actorKey}::${groupId}`;
  const list = (load().groupUsed[key] || []).filter((t) => now - t < DAY_MS);
  load().groupUsed[key] = list;
  return list.length;
}

function noteGroupUsed(actorKey: string, groupId: string, now: number): void {
  const key = `${actorKey}::${groupId}`;
  const list = (load().groupUsed[key] || []).filter((t) => now - t < DAY_MS);
  list.push(now);
  load().groupUsed[key] = list;
}

// ---- Đọc bài trong nhóm và lọc ----

const groupFeedUrl = (groupId: string): string =>
  `https://www.facebook.com/groups/${groupId}/?sorting_setting=CHRONOLOGICAL`;

const groupSlugOf = (url: string): string => url.match(/\/groups\/([^/?#]+)/)?.[1] || '';

function belongsToGroup(story: FoundStory, group: RoamGroupRef): boolean {
  if (!story.feedbackId || !story.createdAt) return false;
  if (story.groupId) return story.groupId === group.id;
  const slug = groupSlugOf(group.url);
  return (
    story.url.includes(`/groups/${group.id}/`) ||
    Boolean(slug && story.url.includes(`/groups/${slug}/`))
  );
}

function ownProfileIds(): Set<string> {
  return new Set([
    ...listPersonalRecords().map((r) => r.uid),
    ...getFacebookState().pages.flatMap((p) => (p.profileId ? [p.id, p.profileId] : [p.id])),
  ]);
}

export function evaluatePost(
  story: FoundStory,
  actorKey: string,
  filter: RoamFilter,
  interact: InteractMode,
  nowMs: number
): { ok: boolean; reason: string } {
  if (story.owner && ownProfileIds().has(story.owner)) {
    return { ok: false, reason: 'Bài của nick hoặc Trang trong SUPER SONAI' };
  }
  const ageMs = nowMs - story.createdAt;
  if (ageMs > filter.maxHours * HOUR_MS) {
    return { ok: false, reason: `Quá ${filter.maxHours} giờ` };
  }
  const foldedAuthor = foldText(story.ownerName).trim();
  if (foldedAuthor && filter.skipAuthors.length) {
    const blocked = filter.skipAuthors.find((name) => {
      const f = foldText(name).trim();
      return Boolean(f && foldedAuthor.includes(f));
    });
    if (blocked) {
      return { ok: false, reason: `Người đăng nằm trong danh sách bỏ qua (${blocked})` };
    }
  }
  if (interact === 'react') {
    if (hasReacted(actorKey, story)) {
      return { ok: false, reason: 'Tài khoản này đã thả cảm xúc bài này rồi' };
    }
  } else if (hasCommented(actorKey, story)) {
    return { ok: false, reason: 'Tài khoản này đã bình luận bài này rồi' };
  }
  if (filter.skipOtherActors && hasAnyCommented(story)) {
    return { ok: false, reason: 'Đã có tài khoản khác trong app bình luận bài này' };
  }
  if (
    filter.skipRecentAuthor &&
    authorRecent(story.owner, story.ownerName, RECENT_AUTHOR_DAYS, nowMs)
  ) {
    return {
      ok: false,
      reason: `Người này vừa được bình luận trong ${RECENT_AUTHOR_DAYS} ngày qua`,
    };
  }
  const foldedText = foldText(story.text);
  for (const kw of filter.exclude) {
    const f = foldText(kw).trim();
    if (f && foldedText.includes(f)) {
      return { ok: false, reason: `Có từ loại trừ "${kw}"` };
    }
  }
  if (filter.include.length) {
    const matched = filter.include.some((kw) => {
      const f = foldText(kw).trim();
      return Boolean(f && foldedText.includes(f));
    });
    if (!matched) {
      return { ok: false, reason: 'Thiếu từ khoá cần có' };
    }
  }
  return { ok: true, reason: '' };
}

/** Mở trang nhóm (đã nằm trong exclusive của nick), tách danh sách bài thuộc đúng nhóm này */
async function readGroupStoriesInSession(
  actor: CommentActor,
  group: RoamGroupRef
): Promise<FoundStory[]> {
  const nickId = nickIdOf(actor);
  const url = groupFeedUrl(group.id);
  const nick = await openSession(nickId);
  await wait(groupRoamTiming.restMs);
  const { rec, html } = actor.key.startsWith('page:')
    ? await openAsPage(nick, actor.key.slice(5), url)
    : { rec: nick, html: (await openPage(nickId, url)).html };
  const { stories } = readFacebookHtml(html, rec.uid);
  return stories
    .filter((s) => belongsToGroup(s, group))
    .map((s) => ({
      ...s,
      groupId: s.groupId || group.id,
      groupName: s.groupName || group.name,
      url: s.url || `https://www.facebook.com/groups/${group.id}/posts/${s.id}`,
    }));
}

// ---- Chuẩn hoá đầu vào ----

const between = (v: number, min: number, max: number, fallback: number): number =>
  Math.min(max, Math.max(min, Math.round(Number.isFinite(v) ? v : fallback)));

function cleanWordList(raw: unknown, max = 50): string[] {
  const arr = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const val = String(item || '')
      .trim()
      .slice(0, 100);
    if (!val) continue;
    const key = foldText(val);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(val);
    if (out.length >= max) break;
  }
  return out;
}

export function cleanFilter(raw?: Partial<RoamFilter>): RoamFilter {
  const hours = Number(raw?.maxHours);
  return {
    include: cleanWordList(raw?.include),
    exclude: cleanWordList(raw?.exclude),
    maxHours: ALLOWED_HOURS.includes(hours) ? hours : 24,
    skipOtherActors: raw?.skipOtherActors !== false,
    skipRecentAuthor: raw?.skipRecentAuthor !== false,
    skipAuthors: cleanWordList(raw?.skipAuthors, 100),
  };
}

function cleanGroups(raw: RoamGroupRef[]): RoamGroupRef[] {
  const seen = new Set<string>();
  const out: RoamGroupRef[] = [];
  for (const g of raw) {
    const id = String(g.id || '').trim();
    if (!/^\d+$/.test(id)) throw new Error(`Nhóm "${g.name || id}" thiếu mã nhóm từ Facebook`);
    if (seen.has(id)) continue;
    seen.add(id);
    const url =
      g.url && g.url.startsWith('https://www.facebook.com/')
        ? g.url.slice(0, 300)
        : `https://www.facebook.com/groups/${id}/`;
    out.push({
      id,
      name: String(g.name || `Nhóm ${id}`)
        .trim()
        .slice(0, 200),
      url,
    });
  }
  if (out.length > MAX_GROUPS_PER_ACTOR) {
    throw new Error(`Mỗi tài khoản chọn tối đa ${MAX_GROUPS_PER_ACTOR} nhóm`);
  }
  return out;
}

async function validateRoamConfig(input: NewGroupRoam) {
  const interact: InteractMode =
    input.interact === 'react' || input.interact === 'both' ? input.interact : 'comment';
  const reactions = cleanReactions(input.reactions);
  const reactPerDay = between(
    input.reactPerDay ?? DEFAULT_REACT_PER_DAY,
    1,
    MAX_REACT_PER_DAY,
    DEFAULT_REACT_PER_DAY
  );
  const lines: CommentLine[] =
    interact === 'react'
      ? []
      : (input.lines || []).map((l) => {
          const who = cleanLineActors(l.actors);
          return who.length
            ? { text: l.text, file: l.file, actors: who }
            : { text: l.text, file: l.file };
        });
  if (interact !== 'react' && !lines.length) throw new Error('Hãy viết ít nhất một câu bình luận');
  if (lines.length > MAX_LINES) throw new Error(`Tối đa ${MAX_LINES} câu bình luận`);
  for (const [i, l] of lines.entries()) await checkLine(l, i);

  if (!input.actors?.length) throw new Error('Hãy chọn ít nhất một nick hoặc Trang và nhóm');
  if (input.actors.length > MAX_ACTORS) throw new Error(`Tối đa ${MAX_ACTORS} tài khoản`);
  const seenActors = new Set<string>();
  const actors: RoamActorPlan[] = [];
  for (const a of input.actors) {
    checkActor(a);
    if (seenActors.has(a.key)) throw new Error(`Trùng tài khoản ${a.name}`);
    seenActors.add(a.key);
    const groups = cleanGroups(a.groups || []);
    if (!groups.length) throw new Error(`${a.name} chưa chọn nhóm nào`);
    actors.push({ key: a.key, via: a.via, name: a.name.slice(0, 100), groups });
  }
  if (interact !== 'react') {
    for (const a of actors) {
      if (!lineIndicesForActor(lines, a.key).length) {
        throw new Error(`${a.name} chưa có câu bình luận nào`);
      }
    }
  }

  const minMin = between(input.minMin, MIN_GAP, MAX_GAP, DEFAULT_MIN_GAP);
  const maxMin = Math.max(minMin, between(input.maxMin, MIN_GAP, MAX_GAP, DEFAULT_MAX_GAP));
  const perDay = between(input.perDay, 1, MAX_PER_DAY, DEFAULT_PER_DAY);
  const perGroup = between(input.perGroup, 1, MAX_PER_GROUP, DEFAULT_PER_GROUP);
  const fromHour = between(input.fromHour, 0, 23, DEFAULT_FROM_HOUR);
  const toHour = between(input.toHour, 1, 24, DEFAULT_TO_HOUR);
  if (toHour <= fromHour) throw new Error('Giờ kết thúc phải sau giờ bắt đầu');

  const totalGroups = new Set(actors.flatMap((a) => a.groups.map((g) => g.id))).size;
  const name =
    String(input.name || '')
      .trim()
      .slice(0, 80) || `Dạo ${totalGroups} nhóm (${actors.length} tài khoản)`;

  return {
    name,
    actors,
    lines,
    interact,
    reactions,
    filter: cleanFilter(input.filter),
    minMin,
    maxMin,
    perDay,
    reactPerDay,
    perGroup,
    fromHour,
    toHour,
  };
}

// ---- Đọc thử (chạy nền, tuyệt đối không gửi hay ghi lịch sử/sổ đếm) ----

function pruneTestJobs(): void {
  const cutoff = Date.now() - TEST_JOB_TTL_MS;
  for (const [id, j] of testJobs) {
    if (j.state !== 'running' && j.createdAt < cutoff) testJobs.delete(id);
  }
  while (testJobs.size > MAX_TEST_JOBS) {
    const oldest = [...testJobs.values()]
      .filter((j) => j.state !== 'running')
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!oldest) break;
    testJobs.delete(oldest.id);
  }
}

async function runTestRead(
  job: TestReadJob,
  actor: CommentActor,
  groups: RoamGroupRef[],
  filter: RoamFilter,
  interact: InteractMode
): Promise<void> {
  const nickId = nickIdOf(actor);
  try {
    await exclusive(nickId, async () => {
      const seen = new Set<string>();
      for (let i = 0; i < groups.length; i++) {
        if (i > 0) {
          const gap =
            commentTiming.minGap + Math.random() * (commentTiming.maxGap - commentTiming.minGap);
          await wait(gap);
        }
        const g = groups[i]!;
        try {
          const stories = await readGroupStoriesInSession(actor, g);
          const nowMs = groupRoamTiming.now();
          for (const s of stories) {
            const key = s.id || s.feedbackId;
            if (seen.has(key)) continue;
            seen.add(key);
            const verdict = evaluatePost(s, actor.key, filter, interact, nowMs);
            job.items.push({
              groupId: g.id,
              groupName: s.groupName || g.name,
              postId: s.id,
              url: s.url,
              authorName: s.ownerName || 'Thành viên',
              snippet: s.text.replace(/\s+/g, ' ').trim().slice(0, 280),
              createdAt: s.createdAt,
              ok: verdict.ok,
              reason: verdict.reason,
            });
          }
        } catch (err) {
          const msg = (err as Error).message;
          if (NICK_TROUBLE.test(msg)) {
            job.error = msg;
            job.state = 'failed';
            return;
          }
          job.items.push({
            groupId: g.id,
            groupName: g.name,
            postId: '',
            url: g.url,
            authorName: '',
            snippet: '',
            createdAt: 0,
            ok: false,
            reason: `Không đọc được nhóm: ${msg}`,
          });
        }
        job.done++;
      }
      job.state = 'done';
    });
  } catch (err) {
    job.error = (err as Error).message;
    job.state = 'failed';
  }
}

const snapTestJob = (j: TestReadJob): TestReadJob => ({ ...j, items: [...j.items] });

export function startTestRead(input: {
  actor: CommentActor;
  groups: RoamGroupRef[];
  filter?: Partial<RoamFilter>;
  interact?: InteractMode;
}): TestReadJob {
  checkActor(input.actor);
  const nickId = nickIdOf(input.actor);
  if (isRoamNickBusy(nickId))
    throw new Error('Nick này đang bận đọc hoặc gửi bình luận, chờ một chút');
  const groups = cleanGroups(input.groups || []);
  if (!groups.length) throw new Error('Hãy chọn ít nhất một nhóm để đọc thử');
  if (groups.length > MAX_TEST_GROUPS) {
    throw new Error(`Mỗi lần đọc thử tối đa ${MAX_TEST_GROUPS} nhóm`);
  }
  const interact: InteractMode =
    input.interact === 'react' || input.interact === 'both' ? input.interact : 'comment';
  const filter = cleanFilter(input.filter);

  pruneTestJobs();
  const job: TestReadJob = {
    id: crypto.randomUUID(),
    actorKey: input.actor.key,
    state: 'running',
    total: groups.length,
    done: 0,
    items: [],
    error: '',
    createdAt: Date.now(),
  };
  testJobs.set(job.id, job);
  void runTestRead(job, input.actor, groups, filter, interact);
  return snapTestJob(job);
}

export function getTestReadJob(id: string): TestReadJob {
  const job = testJobs.get(id);
  if (!job) throw new Error('Không tìm thấy phiên đọc thử này');
  return snapTestJob(job);
}

// ---- Xem, tạo, sửa, điều khiển ----

function toView(r: GroupRoam) {
  const { lines, log, strikes: _strikes, resting, inflight: _inflight, ...rest } = r;
  const now = groupRoamTiming.now();
  const dayStart = vnDayStart(now);
  const todaySent = log.filter((l) => l.state === 'sent' && l.at >= dayStart).length;
  const todayFailed = log.filter((l) => l.state !== 'sent' && l.at >= dayStart).length;
  const nextCandidates = r.actors
    .filter((a) => !r.stopped[a.key])
    .map((a) => Math.max(getNickNextAt(a), getNickNextReadAt(a), resting[a.key] || 0));
  const nextAt = nextCandidates.length ? Math.min(...nextCandidates) : 0;
  const groupCount = new Set(r.actors.flatMap((a) => a.groups.map((g) => g.id))).size;
  return {
    ...rest,
    lineCount: lines.length,
    groupCount,
    logCount: log.length,
    todaySent,
    todayFailed,
    nextAt: r.state === 'running' && nextAt > now ? nextAt : 0,
  };
}

export function listGroupRoams() {
  const s = load();
  const today: Record<string, number> = {};
  const reactToday: Record<string, number> = {};
  for (const rec of listPersonalRecords()) {
    today[rec.id] = sentTodayCount(rec.id);
    reactToday[rec.id] = reactedTodayCount(rec.id);
  }
  return {
    roams: [...s.roams].sort((a, b) => b.createdAt - a.createdAt).map(toView),
    today,
    reactToday,
    lineActors: true,
  };
}

export function readGroupRoam(id: string) {
  const r = find(id);
  return { ...toView(r), lines: r.lines, log: r.log };
}

export async function createGroupRoam(input: NewGroupRoam) {
  if (!/^[\w-]{8,64}$/.test(input.id)) throw new Error('Mã lượt dạo nhóm không hợp lệ');
  const same = (): GroupRoam | undefined => load().roams.find((r) => r.id === input.id);
  if (same()) return toView(same()!);

  const cfg = await validateRoamConfig(input);
  if (same()) return toView(same()!);

  const s = load();
  if (s.roams.length >= MAX_ROAMS) {
    throw new Error(`Tối đa ${MAX_ROAMS} lượt dạo nhóm. Xoá bớt rồi tạo mới.`);
  }
  const now = groupRoamTiming.now();
  const roam: GroupRoam = {
    id: input.id,
    ...cfg,
    state: 'running',
    reason: '',
    createdAt: now,
    updatedAt: now,
    lineCursor: 0,
    lineCursors: {},
    stopped: {},
    strikes: {},
    resting: {},
    inflight: {},
    log: [],
  };
  s.roams = [...s.roams, roam];
  save();
  tick();
  return toView(roam);
}

export async function updateGroupRoam(input: NewGroupRoam) {
  const existing = find(input.id);
  const cfg = await validateRoamConfig(input);
  // Giữ nguyên nhật ký, chỉ cập nhật cấu hình và mở lại các nick nếu người dùng đã chỉnh
  Object.assign(existing, cfg, {
    updatedAt: groupRoamTiming.now(),
    stopped: {},
    strikes: {},
    resting: {},
    reason: '',
  });
  save();
  tick();
  return readGroupRoam(existing.id);
}

export function controlGroupRoam(id: string, action: GroupRoamAction) {
  const r = find(id);
  if (action === 'delete') {
    if (Object.keys(r.inflight).length > 0) {
      throw new Error('Lượt này đang gửi dở một bài, chờ xong rồi xoá');
    }
    load().roams = load().roams.filter((x) => x !== r);
  } else if (action === 'pause') {
    r.state = 'paused';
    r.reason = '';
  } else if (action === 'resume') {
    Object.assign(r, { state: 'running', reason: '', stopped: {}, strikes: {}, resting: {} });
  }
  save();
  tick();
  return listGroupRoams();
}

// ---- Tự động dạo nhóm ----

const randRange = (min: number, max: number): number => min + Math.random() * (max - min);
const sendRestMs = (r: GroupRoam): number => {
  const min = Math.max(MIN_GAP, Number(r.minMin) || MIN_GAP);
  const max = Math.max(min, Number(r.maxMin) || min);
  return Math.round(randRange(min, max) * groupRoamTiming.minuteMs);
};
const readRestMs = (): number => {
  const min = Math.max(1, Number(groupRoamTiming.readMinMin) || 1);
  const max = Math.max(min, Number(groupRoamTiming.readMaxMin) || min);
  return Math.round(randRange(min, max) * groupRoamTiming.minuteMs);
};

function pushLog(r: GroupRoam, entry: Omit<GroupRoamLog, 'id'>): void {
  r.log = [{ ...entry, id: crypto.randomUUID() }, ...r.log].slice(0, MAX_LOG);
}

function notify(r: GroupRoam, title: string, body: string, actor?: CommentActor): void {
  void dispatchPushNotification({
    title,
    body,
    fcmTag: `fbgroam_${r.id}`,
    conversationId: '',
    accountId: actor ? nickIdOf(actor) : '',
    accountNick: actor?.name || '',
    url: `/facebook/roam?roam=${encodeURIComponent(r.id)}`,
  }).catch((err) => console.warn('[Dạo nhóm] Lỗi gửi thông báo:', (err as Error).message));
}

function stopActor(r: GroupRoam, actor: CommentActor, reason: string): void {
  r.stopped[actor.key] = `${actor.name}: ${reason}`;
  notify(r, `${actor.name} đã dừng dạo nhóm`, reason, actor);
  if (r.actors.every((a) => Boolean(r.stopped[a.key]))) {
    r.state = 'paused';
    r.reason = r.stopped[actor.key];
  }
}

async function roamOne(r: GroupRoam, actor: RoamActorPlan, group: RoamGroupRef): Promise<void> {
  const s = load();
  const now = groupRoamTiming.now();
  const nickId = nickIdOf(actor);

  // Ghi nhận lần đọc ngay lập tức theo cả tài khoản lẫn nick thật để tránh đọc dồn dập
  s.lastReadGroup[`${actor.key}::${group.id}`] = now;
  setNickNextReadAt(actor, now + readRestMs());
  save();

  // Đếm lỗi đọc riêng với lỗi gửi: đọc được một lần là tính lại từ đầu
  const readKey = `${actor.key}:read`;
  let stories: FoundStory[] = [];
  try {
    stories = await exclusive(nickId, () => readGroupStoriesInSession(actor, group));
    delete r.strikes[readKey];
  } catch (err) {
    const msg = (err as Error).message;
    if (NICK_TROUBLE.test(msg)) {
      stopActor(r, actor, msg);
    } else {
      const n = (r.strikes[readKey] = (r.strikes[readKey] || 0) + 1);
      if (n >= MAX_STRIKES) {
        stopActor(r, actor, `Lỗi ${MAX_STRIKES} lần liên tiếp khi đọc nhóm. Lỗi cuối: ${msg}`);
      }
    }
    save();
    return;
  }

  // Lượt đã bị người dùng tạm dừng, xoá hoặc sửa bỏ tài khoản này trong lúc đang đọc nhóm
  if (
    r.state !== 'running' ||
    !load().roams.includes(r) ||
    r.stopped[actor.key] ||
    !r.actors.some((a) => a.key === actor.key)
  ) {
    return;
  }

  const evalNow = groupRoamTiming.now();
  const matched = stories.filter((st) => {
    if (!evaluatePost(st, actor.key, r.filter, r.interact, evalNow).ok) return false;
    const ks = postKeys(st);
    if (ks.some((k) => claimingPosts.has(`${actor.key}::${k}`))) return false;
    if (r.filter.skipOtherActors && ks.some((k) => claimingPosts.has(`any::${k}`))) return false;
    return true;
  });
  if (!matched.length) return;

  const chosen = matched[Math.floor(Math.random() * matched.length)]!;
  let text = '';
  let file = null;
  if (r.interact !== 'react') {
    const pool = lineIndicesForActor(r.lines, actor.key);
    if (!pool.length) return;
    const cursors = (r.lineCursors ??= {});
    // Mỗi tài khoản bắt đầu lệch một câu để các nick không cùng gửi một câu
    const turn =
      cursors[actor.key] ??
      Math.max(
        0,
        r.actors.findIndex((a) => a.key === actor.key)
      );
    cursors[actor.key] = turn + 1;
    const line = r.lines[pool[turn % pool.length]!]!;
    text = expandSpin(line.text).trim();
    file = line.file;
  }

  const claimKeys = postKeys(chosen).flatMap((k) => [`${actor.key}::${k}`, `any::${k}`]);
  for (const ck of claimKeys) claimingPosts.add(ck);

  const snippet = chosen.text.replace(/\s+/g, ' ').trim().slice(0, 220);
  r.inflight[actor.key] = {
    postId: chosen.id,
    feedbackId: chosen.feedbackId,
    postUrl: chosen.url,
    groupId: group.id,
    groupName: chosen.groupName || group.name,
    authorName: chosen.ownerName || '',
    snippet,
    text,
    at: evalNow,
  };
  save();

  try {
    const res = await executeInteract({
      actor,
      post: {
        id: chosen.id,
        url: chosen.url,
        feedbackId: chosen.feedbackId,
        groupId: chosen.groupId || group.id,
        authorName: chosen.ownerName,
        authorId: chosen.owner,
      },
      interact: r.interact,
      text,
      file,
      reactions: r.reactions,
      perDay: safePerDay(r),
      reactPerDay: r.reactPerDay,
    });
    const doneAt = groupRoamTiming.now();
    delete r.inflight[actor.key];
    r.strikes[actor.key] = 0;
    noteGroupUsed(actor.key, group.id, doneAt);
    pushLog(r, {
      at: doneAt,
      actor: actor.key,
      actorName: actor.name,
      groupId: group.id,
      groupName: chosen.groupName || group.name,
      postUrl: res.url || chosen.url,
      authorName: chosen.ownerName || '',
      snippet,
      text,
      reacted: res.reacted,
      state: 'sent',
      error: '',
      note: res.note,
    });
    setNickNextAt(actor, doneAt + sendRestMs(r));
    saveSharedState();
    save();
  } catch (err) {
    const failAt = groupRoamTiming.now();
    delete r.inflight[actor.key];
    if (err instanceof DailyLimitError) {
      r.resting[actor.key] = err.freeAt + groupRoamTiming.minuteMs;
      save();
      return;
    }
    if (err instanceof AlreadyDoneError) {
      save();
      return;
    }
    const msg = (err as Error).message;
    const unsure = err instanceof UnsureError;
    if (unsure) noteGroupUsed(actor.key, group.id, failAt);
    if (!unsure && NICK_TROUBLE.test(msg)) {
      stopActor(r, actor, msg);
    } else {
      pushLog(r, {
        at: failAt,
        actor: actor.key,
        actorName: actor.name,
        groupId: group.id,
        groupName: chosen.groupName || group.name,
        postUrl: chosen.url,
        authorName: chosen.ownerName || '',
        snippet,
        text,
        reacted: '',
        state: unsure ? 'unsure' : 'failed',
        error: msg,
        note: '',
      });
      const n = (r.strikes[actor.key] = (r.strikes[actor.key] || 0) + 1);
      if (n >= MAX_STRIKES) {
        stopActor(r, actor, `Lỗi ${MAX_STRIKES} lượt liên tiếp. Lỗi cuối: ${msg}`);
      }
      setNickNextAt(actor, failAt + sendRestMs(r));
      saveSharedState();
    }
    save();
  } finally {
    for (const ck of claimKeys) claimingPosts.delete(ck);
  }
}

function tick(): void {
  if (!timer) return;
  const now = groupRoamTiming.now();
  const s = load();
  let dirty = false;
  const active = s.roams.filter(
    (r) => r.state === 'running' && inActiveHours(now, r.fromHour, r.toHour)
  );
  const cooldownMs =
    Math.max(1, Number(groupRoamTiming.groupCooldownMin) || 1) * groupRoamTiming.minuteMs;

  for (const actorKey of new Set(active.flatMap((r) => r.actors.map((a) => a.key)))) {
    if (busy.has(actorKey)) continue;

    for (const r of active) {
      const plan = r.actors.find((a) => a.key === actorKey);
      if (!plan || r.stopped[actorKey] || (r.resting[actorKey] || 0) > now) continue;
      if (getNickNextAt(plan) > now || getNickNextReadAt(plan) > now) break;
      const nickId = nickIdOf(plan);
      if (isRoamNickBusy(nickId)) break;
      const freeAt = interactFreeAt(nickId, r.interact, safePerDay(r), r.reactPerDay);
      if (freeAt) {
        r.resting[actorKey] = freeAt + groupRoamTiming.minuteMs;
        dirty = true;
        continue;
      }
      const maxPerGroup = safePerGroup(r);
      const eligible = plan.groups.filter((g) => {
        if (groupUsedToday(actorKey, g.id, now) >= maxPerGroup) return false;
        const lastRead = s.lastReadGroup[`${actorKey}::${g.id}`] || 0;
        return lastRead + cooldownMs <= now;
      });
      if (!eligible.length) continue;

      if (!claimRoamNick(nickId)) break;
      const group = eligible[Math.floor(Math.random() * eligible.length)]!;
      busy.add(actorKey);
      void roamOne(r, plan, group)
        .catch((err) => console.warn('[Dạo nhóm] Lỗi:', (err as Error).message))
        .finally(() => {
          busy.delete(actorKey);
          releaseRoamNick(nickId);
        });
      break;
    }
  }
  if (dirty) save();
}

export function startGroupRoams(): void {
  if (!env.allowedAdminEmail || timer) return;
  timer = setInterval(tick, groupRoamTiming.tickMs);
  let cut = false;
  for (const r of load().roams) {
    const entries = Object.entries(r.inflight || {});
    if (!entries.length) continue;
    for (const [actorKey, inf] of entries) {
      const postRef = { id: inf.postId, feedbackId: inf.feedbackId, url: inf.postUrl };
      if (r.interact !== 'react') markCommented(actorKey, postRef);
      if (r.interact !== 'comment') markReacted(actorKey, postRef);
      const at = groupRoamTiming.now();
      noteGroupUsed(actorKey, inf.groupId, inf.at || at);
      const actor = r.actors.find((a) => a.key === actorKey);
      pushLog(r, {
        at,
        actor: actorKey,
        actorName: actor?.name || actorKey,
        groupId: inf.groupId,
        groupName: inf.groupName,
        postUrl: inf.postUrl,
        authorName: inf.authorName,
        snippet: inf.snippet,
        text: inf.text,
        reacted: '',
        state: 'unsure',
        error: 'Điện thoại tắt lúc đang gửi',
        note: '',
      });
      delete r.inflight[actorKey];
      cut = true;
    }
  }
  if (cut) {
    saveSharedState();
    save();
  }
}

export function stopGroupRoams(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
