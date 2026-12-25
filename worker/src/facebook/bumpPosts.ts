import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { dispatchPushNotification } from '../db/firebase';
import { expandSpin, longestSpin } from '../utils/spintax';
import {
  checkCommentFile,
  isVideoFile,
  searchStickers,
  stickerPacks,
  stickersOf,
  uploadCommentFile,
  type Sticker,
  type StickerPack,
} from './commentMedia';
import { postComments, writeComment } from './facebookComments';
import { getPersonalRecord, listPersonalRecords } from './facebookPersonalStore';
import { readPost } from './facebookPosts';
import type { UploadedFile } from './facebookService';
import { getFacebookState } from './facebookStore';
import { FacebookError } from './graphClient';
import {
  cleanPostUrl,
  createComment,
  exclusive,
  isNickBusy,
  noteSent,
  readFacebookHtml,
  tooManySent,
  type FoundStory,
} from './personalComments';
import { openAsPage } from './personalGroups';
import { openPage, openSession, UnsureError } from './personalWeb';

/**
 * Bình luận vào bài đã đăng để bài nổi lên lại. Mỗi lúc chỉ một tài khoản bình luận, có quãng nghỉ
 * và giới hạn mỗi ngày. Tài khoản phải chấm thử được một lần rồi mới được tự chạy.
 */
export type BumpPlace = 'group' | 'page' | 'nick';

export interface BumpActor {
  kind: 'nick' | 'page';
  id: string;
  /** Nick đang quản lý Trang, cần khi Trang bình luận ở ngoài bài của chính mình */
  via: string;
}

export interface BumpLine {
  id: string;
  text: string;
  file: UploadedFile | null;
  sticker: Sticker | null;
}

export interface BumpPost {
  id: string;
  url: string;
  place: BumpPlace;
  /** Tên nhóm, Trang hoặc nick chứa bài */
  placeName: string;
  /** Trang sở hữu bài và mã bài theo API chính thức */
  pageId: string;
  graphId: string;
  /** Mã bài đọc được trên trang web, và nick đã đọc */
  storyId: string;
  readerId: string;
  text: string;
  picture: string;
  createdAt: number;
  addedAt: number;
  mode: 'auto' | 'remind';
  on: boolean;
  actors: BumpActor[];
  lines: BumpLine[];
  everyHours: number;
  perDay: number;
  /** Giờ Việt Nam, toHour = 24 là tới nửa đêm */
  fromHour: number;
  toHour: number;
  nextAt: number;
  lastAt: number;
  lastLineId: string;
  fails: number;
  error: string;
  /** Tới giờ, chờ người dùng tự chấm */
  due: { actor: BumpActor | null; lineId: string; text: string } | null;
}

export interface BumpLog {
  id: string;
  postId: string;
  postText: string;
  actorKey: string;
  actorName: string;
  text: string;
  media: '' | 'photo' | 'video' | 'sticker';
  at: number;
  state: 'done' | 'failed' | 'unsure' | 'skipped';
  error: string;
  url: string;
  by: 'auto' | 'trial' | 'remind';
}

interface Store {
  posts: BumpPost[];
  log: BumpLog[];
  /** Tài khoản đã chấm thử được ở loại bài nào */
  proven: Record<string, BumpPlace[]>;
  /** Tài khoản bị Facebook chặn, nghỉ tới khi người dùng cho chạy lại */
  stopped: Record<string, { at: number; reason: string }>;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MAX_POSTS = 100;
const MAX_LINES = 50;
const MAX_ACTORS = 20;
const MAX_TEXT = 2000;
const MAX_LOG = 600;
export const bumpLimits = { perActorDay: 15, perPostDay: 5, minEveryHours: 2 };
/** Khách vừa bình luận thì bài đã nổi rồi, không cần chấm */
const FRESH_MS = HOUR;
const LATE_MS = 30 * MIN;
const MAX_FAILS = 3;

export const bumpTiming = {
  tick: 20_000,
  actorGap: [5 * MIN, 15 * MIN],
  anyGap: [MIN, 3 * MIN],
  first: [2 * MIN, 10 * MIN],
  read: [2_000, 5_000],
  type: [4_000, 12_000],
  trialGap: MIN,
};

const between = ([a, b]: number[]): number => a + Math.random() * (b - a);
const nap = (range: number[]): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, between(range)));

const filePath = path.join(env.dataDir, 'facebook-bump.enc');
let store: Store | null = null;
let timer: NodeJS.Timeout | null = null;
let running = '';
const restUntil = new Map<string, number>();
let anyUntil = 0;

function load(): Store {
  if (!store) {
    store = fs.existsSync(filePath)
      ? decryptJson<Store>(JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob)
      : { posts: [], log: [], proven: {}, stopped: {} };
  }
  return store;
}

function save(change: Partial<Store>): void {
  const next = { ...load(), ...change };
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(next)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
  store = next;
}

function patch(id: string, change: Partial<BumpPost>): void {
  save({ posts: load().posts.map((p) => (p.id === id ? { ...p, ...change } : p)) });
}

function requirePost(id: string): BumpPost {
  const post = load().posts.find((p) => p.id === id);
  if (!post) throw new Error('Không tìm thấy bài này');
  return post;
}

export const actorKey = (a: BumpActor): string => `${a.kind}:${a.id}`;

function actorName(a: BumpActor): string {
  if (a.kind === 'page')
    return getFacebookState().pages.find((p) => p.id === a.id)?.name || 'Trang';
  const rec = getPersonalRecord(a.id);
  return rec?.note || rec?.name || 'Nick Facebook';
}

const mediaOf = (line: BumpLine | undefined): BumpLog['media'] => {
  if (line?.sticker) return 'sticker';
  if (!line?.file) return '';
  return isVideoFile(line.file) ? 'video' : 'photo';
};

/** Trang bình luận bài của chính mình bằng API chính thức, trừ khi kèm thứ API không nhận */
const isOfficial = (post: BumpPost, a: BumpActor, line: BumpLine): boolean =>
  a.kind === 'page' && post.pageId === a.id && ['', 'photo'].includes(mediaOf(line));

/** Lý do tài khoản không gửi được câu này, rỗng = gửi được */
function blocker(post: BumpPost, a: BumpActor, line: BumpLine): string {
  if (a.kind === 'page') {
    const page = getFacebookState().pages.find((p) => p.id === a.id && p.enabled);
    if (!page) return 'Trang này chưa nối hoặc đang tắt';
    if (isOfficial(post, a, line)) return '';
    if (!a.via) {
      return post.pageId === a.id
        ? 'Video và nhãn dán cần chọn thêm nick quản lý Trang'
        : 'Trang chấm ở bài này cần chọn nick quản lý Trang';
    }
  }
  const rec = getPersonalRecord(a.kind === 'nick' ? a.id : a.via);
  if (!rec) return 'Không tìm thấy nick cá nhân';
  return rec.cookie ? '' : 'Nick này chưa có cookie';
}

// ---- Giờ chạy (giờ Việt Nam) ----

const VN = 7 * HOUR;
const dayStart = (at: number): number => Math.floor((at + VN) / DAY) * DAY - VN;
const sent = (l: BumpLog): boolean => l.state === 'done' || l.state === 'unsure';

const usedOn = (at: number, match: (l: BumpLog) => boolean): number =>
  load().log.filter((l) => sent(l) && dayStart(l.at) === dayStart(at) && match(l)).length;

/** Dời vào khung giờ được chạy, và sang hôm sau khi bài đã đủ lượt trong ngày */
function fit(post: BumpPost, at: number): number {
  const open = (day: number) => day + post.fromHour * HOUR;
  const width = (post.toHour - post.fromHour) * HOUR;
  const soon = (day: number) => open(day) + Math.random() * Math.min(HOUR, width / 2);
  let day = dayStart(at);
  let next = at;
  if (next < open(day)) next = soon(day);
  else if (next >= day + post.toHour * HOUR) {
    day += DAY;
    next = soon(day);
  }
  if (usedOn(next, (l) => l.postId === post.id && l.by !== 'trial') >= post.perDay)
    next = soon(day + DAY);
  return Math.round(next);
}

const nextTurn = (post: BumpPost, from: number): number =>
  fit(post, from + post.everyHours * HOUR * between([0.75, 1.25]));

// ---- Thêm và sửa bài ----

const DEFAULTS = { everyHours: 6, perDay: 2, fromHour: 8, toHour: 22 };

function addPost(
  info: Pick<
    BumpPost,
    | 'url'
    | 'place'
    | 'placeName'
    | 'pageId'
    | 'graphId'
    | 'storyId'
    | 'readerId'
    | 'text'
    | 'picture'
    | 'createdAt'
  >
): BumpPost {
  const { posts } = load();
  const same = posts.find(
    (p) =>
      p.url === info.url ||
      (info.graphId && p.graphId === info.graphId) ||
      (info.storyId && p.storyId === info.storyId)
  );
  if (same) throw new Error('Bài này đã có trong danh sách');
  if (posts.length >= MAX_POSTS) throw new Error(`Danh sách tối đa ${MAX_POSTS} bài`);
  const post: BumpPost = {
    ...info,
    text: info.text.slice(0, 500),
    ...DEFAULTS,
    id: crypto.randomUUID(),
    addedAt: Date.now(),
    mode: 'auto',
    on: false,
    actors: [],
    lines: [],
    nextAt: 0,
    lastAt: 0,
    lastLineId: '',
    fails: 0,
    error: '',
    due: null,
  };
  save({ posts: [post, ...posts] });
  return post;
}

export async function addPagePost(pageId: string, postId: string): Promise<BumpPost> {
  const found = await readPost(pageId, postId);
  if (!found.permalink) throw new Error('Facebook không cho biết link của bài này');
  return addPost({
    url: found.permalink,
    place: 'page',
    placeName: found.pageName,
    pageId,
    graphId: found.id,
    storyId: found.id.split('_')[1] || '',
    readerId: '',
    text: found.message,
    picture: found.picture,
    createdAt: found.createdAt,
  });
}

function pickStory(html: string, uid: string, storyId: string, url: string): FoundStory {
  const { stories } = readFacebookHtml(html, uid);
  const story =
    stories.find((s) => s.id === storyId) ||
    stories.find((s) => s.id && url.includes(s.id)) ||
    (!storyId || stories.length === 1 ? stories[0] : undefined);
  if (!story?.feedbackId) {
    throw new Error('Tài khoản này không xem được bài. Có thể chưa vào nhóm, hoặc bài đã bị xóa.');
  }
  return { ...story, groupId: story.groupId || url.match(/\/groups\/(\d+)/)?.[1] || '' };
}

/** Bài trong nhóm, trên tường nick, hoặc bài bất kỳ mà nick xem được */
export function addPostByUrl(nickId: string, rawUrl: string): Promise<BumpPost> {
  const rec = getPersonalRecord(nickId);
  if (!rec?.cookie) throw new Error('Hãy chọn một nick có cookie để đọc bài');
  const url = cleanPostUrl(rawUrl.trim());
  return exclusive(nickId, async () => {
    const { html, finalUrl } = await openPage(nickId, url);
    const story = pickStory(html, rec.uid, '', finalUrl);
    const link = story.url || cleanPostUrl(finalUrl);
    const inGroup = Boolean(story.groupId) || link.includes('/groups/');
    const page = getFacebookState().pages.find((p) => p.id === story.owner);
    const owner = listPersonalRecords().find((r) => r.uid === story.owner);
    return addPost({
      url: link,
      place: inGroup ? 'group' : page ? 'page' : 'nick',
      placeName: inGroup
        ? story.groupName || 'Nhóm Facebook'
        : page?.name || owner?.name || 'Bài trên Facebook',
      pageId: !inGroup && page ? page.id : '',
      graphId: !inGroup && page ? `${page.id}_${story.id}` : '',
      storyId: story.id,
      readerId: nickId,
      text: story.text,
      picture: '',
      createdAt: story.createdAt,
    });
  });
}

export interface BumpPatch {
  mode?: unknown;
  on?: unknown;
  actors?: unknown;
  lines?: unknown;
  everyHours?: unknown;
  perDay?: unknown;
  fromHour?: unknown;
  toHour?: unknown;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function readActors(raw: unknown): BumpActor[] {
  if (!Array.isArray(raw)) throw new Error('Danh sách tài khoản không hợp lệ');
  const actors = raw.map((v): BumpActor => {
    const a = obj(v);
    return {
      kind: a.kind === 'page' ? 'page' : 'nick',
      id: str(a.id),
      via: a.kind === 'page' ? str(a.via) : '',
    };
  });
  const unique = [...new Map(actors.filter((a) => a.id).map((a) => [actorKey(a), a])).values()];
  if (unique.length > MAX_ACTORS) throw new Error(`Mỗi bài chọn tối đa ${MAX_ACTORS} tài khoản`);
  return unique;
}

async function readLines(raw: unknown, known: BumpLine[]): Promise<BumpLine[]> {
  if (!Array.isArray(raw)) throw new Error('Danh sách câu không hợp lệ');
  if (raw.length > MAX_LINES) throw new Error(`Mỗi bài tối đa ${MAX_LINES} câu`);
  const lines: BumpLine[] = [];
  for (const v of raw) {
    const o = obj(v);
    const f = obj(o.file);
    const s = obj(o.sticker);
    const file: UploadedFile | null = f.filename
      ? { filename: str(f.filename), mimeType: str(f.mimeType), name: str(f.name).slice(0, 200) }
      : null;
    const sticker: Sticker | null =
      !file && /^\d+$/.test(str(s.id))
        ? {
            id: str(s.id),
            label: str(s.label).slice(0, 100),
            url: /^https:\/\//.test(str(s.url)) ? str(s.url) : '',
          }
        : null;
    const text = str(o.text);
    if (!text && !file && !sticker) continue;
    if (longestSpin(text).length > MAX_TEXT) throw new Error(`Mỗi câu tối đa ${MAX_TEXT} ký tự`);
    const id = /^[\w-]{4,64}$/.test(str(o.id)) ? str(o.id) : crypto.randomUUID();
    if (file && known.find((k) => k.id === id)?.file?.filename !== file.filename)
      await checkCommentFile(file);
    lines.push({ id, text, file, sticker });
  }
  return lines;
}

const whole = (v: unknown, min: number, max: number, old: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : old;

const isProven = (a: BumpActor, place: BumpPlace): boolean =>
  Boolean(load().proven[actorKey(a)]?.includes(place));

export async function savePost(id: string, input: BumpPatch): Promise<BumpPost> {
  const lines =
    input.lines === undefined ? null : await readLines(input.lines, requirePost(id).lines);
  // Đọc lại sau khi chờ kiểm tra tệp
  const old = requirePost(id);
  const next: BumpPost = {
    ...old,
    lines: lines || old.lines,
    actors: input.actors === undefined ? old.actors : readActors(input.actors),
    mode: input.mode === 'auto' || input.mode === 'remind' ? input.mode : old.mode,
    on: typeof input.on === 'boolean' ? input.on : old.on,
    everyHours: whole(input.everyHours, bumpLimits.minEveryHours, 72, old.everyHours),
    perDay: whole(input.perDay, 1, bumpLimits.perPostDay, old.perDay),
    fromHour: whole(input.fromHour, 0, 23, old.fromHour),
    toHour: whole(input.toHour, 1, 24, old.toHour),
  };
  if (next.toHour <= next.fromHour) throw new Error('Giờ kết thúc phải sau giờ bắt đầu');
  if (next.on) {
    if (next.lines.length === 0) throw new Error('Hãy viết ít nhất một câu trước khi bật');
    if (next.mode === 'auto') {
      if (next.actors.length === 0) throw new Error('Hãy chọn ít nhất một tài khoản để chấm');
      if (!next.actors.some((a) => isProven(a, next.place))) {
        throw new Error(
          'Chưa có tài khoản nào chấm thử được. Bấm "Chấm thử 1 lần" trước rồi hãy bật.'
        );
      }
    }
  }
  const timed = (['on', 'mode', 'everyHours', 'perDay', 'fromHour', 'toHour'] as const).some(
    (k) => next[k] !== old[k]
  );
  if (!next.on) Object.assign(next, { nextAt: 0, due: null });
  else if (timed || !next.nextAt) {
    const soon = Date.now() + between(bumpTiming.first);
    const spaced = next.lastAt ? next.lastAt + next.everyHours * HOUR * between([0.75, 1.25]) : 0;
    Object.assign(next, { nextAt: fit(next, Math.max(soon, spaced)), due: null });
  }
  if (next.on && !old.on) Object.assign(next, { error: '', fails: 0 });
  patch(id, next);
  return requirePost(id);
}

export function deletePost(id: string): void {
  if (running === id) throw new Error('Bài đang được chấm, chờ xong rồi mới xóa được');
  save({ posts: load().posts.filter((p) => p.id !== id) });
}

export function resumeActor(key: string): void {
  const { [key]: _gone, ...stopped } = load().stopped;
  save({ stopped });
}

export const bumpState = () => {
  const { posts, log, proven, stopped } = load();
  return { posts, log: log.slice(0, 200), proven, stopped, running, limits: bumpLimits };
};

// ---- Chấm ----

function addLog(entry: Omit<BumpLog, 'id' | 'at'>): BumpLog {
  const made = { ...entry, id: crypto.randomUUID(), at: Date.now() };
  save({ log: [made, ...load().log].slice(0, MAX_LOG) });
  return made;
}

function notify(post: BumpPost, title: string, body: string): void {
  void dispatchPushNotification({
    title,
    body,
    fcmTag: `fbbump_${post.id}`,
    conversationId: '',
    accountId: '',
    accountNick: post.placeName,
    url: `/facebook/bump?post=${encodeURIComponent(post.id)}`,
  }).catch((err) => console.warn('[Up bài] Lỗi gửi thông báo:', (err as Error).message));
}

/** Bài đang có khách nói chuyện, để lượt này lại */
class FreshError extends Error {}

const ourIds = (): Set<string> =>
  new Set([
    ...listPersonalRecords().map((r) => r.uid),
    ...getFacebookState().pages.map((p) => p.id),
  ]);

async function comment(
  post: BumpPost,
  actor: BumpActor,
  line: BumpLine,
  text: string,
  polite: boolean
): Promise<string> {
  const skipIfFresh = (at: number): void => {
    if (polite && Date.now() - at < FRESH_MS)
      throw new FreshError('Vừa có khách bình luận nên bỏ qua lượt này');
  };
  if (isOfficial(post, actor, line)) {
    if (polite) {
      const { comments } = await postComments(actor.id, post.graphId);
      skipIfFresh(Math.max(0, ...comments.filter((c) => !c.fromPage).map((c) => c.createdAt)));
    }
    try {
      await writeComment(actor.id, post.graphId, text, line.file || undefined);
      return '';
    } catch (err) {
      if (err instanceof FacebookError && err.isUnsure) throw new UnsureError(err.message);
      throw err;
    }
  }

  const nickId = actor.kind === 'nick' ? actor.id : actor.via;
  return exclusive(nickId, async () => {
    if (tooManySent(nickId)) throw new Error('Nick này đã bình luận quá nhiều trong 24 giờ qua');
    const nick = await openSession(nickId);
    await nap(bumpTiming.read);
    const { rec, html } =
      actor.kind === 'page'
        ? await openAsPage(nick, actor.id, post.url)
        : { rec: nick, html: (await openPage(nickId, post.url)).html };
    const story = pickStory(html, rec.uid, post.storyId, post.url);
    const ours = ourIds().add(rec.uid);
    skipIfFresh(
      Math.max(
        0,
        ...readFacebookHtml(html, rec.uid)
          .comments.filter((c) => !ours.has(c.authorId))
          .map((c) => c.createdAt)
      )
    );
    const mediaId =
      line.sticker?.id ||
      (line.file ? await uploadCommentFile(rec, story.feedbackId, line.file) : '');
    await nap(bumpTiming.type);
    noteSent(nickId);
    return createComment(rec, {
      feedbackId: story.feedbackId,
      groupId: story.groupId,
      text,
      mediaId,
    });
  });
}

const ACCOUNT_TROUBLE = /tạm chặn|xác minh|đăng xuất|đăng nhập|cookie/;

async function run(
  post: BumpPost,
  actor: BumpActor,
  line: BumpLine,
  by: 'auto' | 'trial'
): Promise<BumpLog> {
  const key = actorKey(actor);
  const text = expandSpin(line.text).trim();
  const base = {
    postId: post.id,
    postText: post.text.slice(0, 120),
    actorKey: key,
    actorName: actorName(actor),
    text,
    media: mediaOf(line),
    by,
  };
  running = post.id;
  try {
    const url = await comment(post, actor, line, text, by === 'auto');
    const { proven } = load();
    if (!isProven(actor, post.place)) {
      save({ proven: { ...proven, [key]: [...(proven[key] || []), post.place] } });
    }
    patch(post.id, { lastAt: Date.now(), lastLineId: line.id, fails: 0, error: '' });
    return addLogAndPlan(post.id, { ...base, state: 'done', error: '', url });
  } catch (err) {
    const error = (err as Error).message;
    if (err instanceof FreshError) {
      return addLogAndPlan(post.id, { ...base, state: 'skipped', error, url: '' });
    }
    if (ACCOUNT_TROUBLE.test(error)) {
      save({ stopped: { ...load().stopped, [key]: { at: Date.now(), reason: error } } });
      notify(post, `${base.actorName} đã ngừng up bài`, error);
      patch(post.id, { error: `${base.actorName}: ${error}` });
    } else {
      const now = load().posts.find((p) => p.id === post.id);
      const fails = (now?.fails || 0) + (by === 'auto' ? 1 : 0);
      const off = by === 'auto' && fails >= MAX_FAILS;
      patch(post.id, {
        error,
        fails,
        ...(err instanceof UnsureError ? { lastAt: Date.now(), lastLineId: line.id } : {}),
        ...(off ? { on: false, nextAt: 0 } : {}),
      });
      if (off) notify(post, 'Đã tắt up một bài vì lỗi liên tiếp', error);
    }
    return addLogAndPlan(post.id, {
      ...base,
      state: err instanceof UnsureError ? 'unsure' : 'failed',
      error,
      url: '',
    });
  } finally {
    running = '';
    restUntil.set(key, Date.now() + between(bumpTiming.actorGap));
    anyUntil = Date.now() + between(bumpTiming.anyGap);
  }
}

/** Ghi nhật ký trước rồi mới tính giờ kế tiếp, để lượt vừa xong được đếm vào giới hạn ngày */
function addLogAndPlan(id: string, entry: Omit<BumpLog, 'id' | 'at'>): BumpLog {
  const made = addLog(entry);
  const post = load().posts.find((p) => p.id === id);
  if (post?.on) patch(id, { nextAt: nextTurn(post, Date.now()), due: null });
  return made;
}

/** Bấm "Chấm thử 1 lần": gửi thật một bình luận */
export async function trial(id: string, raw: unknown, lineId: string): Promise<BumpLog> {
  const post = requirePost(id);
  const [actor] = readActors([raw]);
  if (!actor) throw new Error('Hãy chọn tài khoản để chấm thử');
  if (running) throw new Error('Đang chấm một bài khác, chờ xong rồi thử lại');
  const key = actorKey(actor);
  const lines = lineId ? post.lines.filter((l) => l.id === lineId) : post.lines;
  if (lines.length === 0) throw new Error('Hãy viết ít nhất một câu và lưu lại trước');
  const usable = lines.filter((l) => !blocker(post, actor, l));
  if (usable.length === 0) throw new Error(blocker(post, actor, lines[0]));
  if (usedOn(Date.now(), (l) => l.actorKey === key) >= bumpLimits.perActorDay) {
    throw new Error(`Tài khoản này đã chấm đủ ${bumpLimits.perActorDay} lượt hôm nay`);
  }
  const last = load().log.find((l) => l.actorKey === key && l.state !== 'skipped');
  const wait = last ? last.at + bumpTiming.trialGap - Date.now() : 0;
  if (wait > 0) throw new Error(`Chờ thêm ${Math.ceil(wait / 1000)} giây rồi thử tiếp`);
  // Người dùng chủ động thử lại nghĩa là đã xử lý xong nick
  resumeActor(key);
  return run(post, actor, pickLine(post, usable), 'trial');
}

function pickLine(post: BumpPost, lines: BumpLine[]): BumpLine {
  const other = lines.filter((l) => l.id !== post.lastLineId);
  const pool = other.length > 0 ? other : lines;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** Tài khoản tới lượt: ai lâu chưa chấm bài này thì chấm trước */
function nextActor(
  post: BumpPost
): { actor: BumpActor; lines: BumpLine[] } | { why: string; wait: number } {
  const { log, stopped } = load();
  const now = Date.now();
  let why = 'Chưa có tài khoản nào chấm thử được';
  let wait = HOUR;
  const ready: Array<{ actor: BumpActor; lines: BumpLine[]; last: number }> = [];
  for (const actor of post.actors) {
    const key = actorKey(actor);
    if (!isProven(actor, post.place)) continue;
    if (stopped[key]) {
      why = `${actorName(actor)} đang ngừng: ${stopped[key].reason}`;
      continue;
    }
    const lines = post.lines.filter((l) => !blocker(post, actor, l));
    if (lines.length === 0) {
      why = post.lines[0] ? blocker(post, actor, post.lines[0]) : 'Chưa có câu nào';
      continue;
    }
    if (usedOn(now, (l) => l.actorKey === key) >= bumpLimits.perActorDay) {
      why = 'Các tài khoản đã chấm đủ lượt hôm nay';
      continue;
    }
    const nickId = actor.kind === 'nick' ? actor.id : actor.via;
    const free = Math.max(
      restUntil.get(key) || 0,
      nickId && isNickBusy(nickId) ? now + 2 * MIN : 0
    );
    if (free > now) {
      why = '';
      wait = Math.min(wait, free - now);
      continue;
    }
    ready.push({
      actor,
      lines,
      last: log.find((l) => l.postId === post.id && l.actorKey === key)?.at || 0,
    });
  }
  if (ready.length === 0) return { why, wait };
  const oldest = Math.min(...ready.map((r) => r.last));
  const pool = ready.filter((r) => r.last === oldest);
  return pool[Math.floor(Math.random() * pool.length)];
}

function remind(post: BumpPost): void {
  const line = pickLine(post, post.lines);
  const { log } = load();
  const lastOf = (a: BumpActor) =>
    log.find((l) => l.postId === post.id && l.actorKey === actorKey(a))?.at || 0;
  const actor = [...post.actors].sort((a, b) => lastOf(a) - lastOf(b))[0] || null;
  const text = expandSpin(line.text).trim();
  patch(post.id, { due: { actor, lineId: line.id, text } });
  notify(
    post,
    `Tới giờ up bài: ${post.placeName}`,
    text || post.text.slice(0, 120) || 'Mở để chấm'
  );
}

/** Người dùng đã tự chấm (done) hoặc bỏ lượt */
export function answerReminder(id: string, done: boolean): BumpPost {
  const post = requirePost(id);
  if (!post.due) throw new Error('Bài này chưa tới giờ chấm');
  const { actor, lineId, text } = post.due;
  if (done) patch(id, { lastAt: Date.now(), lastLineId: lineId, error: '' });
  addLogAndPlan(id, {
    postId: id,
    postText: post.text.slice(0, 120),
    actorKey: actor ? actorKey(actor) : '',
    actorName: actor ? actorName(actor) : 'Tự chấm',
    text,
    media: mediaOf(post.lines.find((l) => l.id === lineId)),
    state: done ? 'done' : 'skipped',
    error: done ? '' : 'Đã bỏ lượt này',
    url: '',
    by: 'remind',
  });
  return requirePost(id);
}

function tick(): void {
  const now = Date.now();
  const waiting = load()
    .posts.filter((p) => p.on && !p.due && p.nextAt && p.nextAt <= now)
    .sort((a, b) => a.nextAt - b.nextAt);
  for (const post of waiting) {
    if (post.lines.length === 0) {
      patch(post.id, { on: false, nextAt: 0, error: 'Bài không còn câu nào để chấm' });
      continue;
    }
    // Worker vừa bật lại hoặc đã qua khung giờ: dời đi chứ không chấm dồn
    const planned = fit(post, now);
    if (planned > now || now - post.nextAt > LATE_MS) {
      patch(post.id, {
        nextAt: planned > now ? planned : fit(post, now + between(bumpTiming.first)),
      });
      continue;
    }
    if (post.mode === 'remind') {
      remind(post);
      continue;
    }
    if (running || now < anyUntil) continue;
    const turn = nextActor(post);
    if ('why' in turn) {
      patch(post.id, {
        nextAt: fit(post, now + turn.wait),
        ...(turn.why ? { error: turn.why } : {}),
      });
      continue;
    }
    void run(post, turn.actor, pickLine(post, turn.lines), 'auto').catch((err) =>
      console.warn('[Up bài]', (err as Error).message)
    );
  }
}

export function startBump(): void {
  if (!env.allowedAdminEmail || timer) return;
  timer = setInterval(() => {
    try {
      tick();
    } catch (err) {
      console.warn('[Up bài]', (err as Error).message);
    }
  }, bumpTiming.tick);
}

export function stopBump(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

// ---- Nhãn dán ----

const stickerCache = new Map<string, { at: number; value: unknown }>();

async function cached<T>(key: string, read: () => Promise<T>): Promise<T> {
  const old = stickerCache.get(key);
  if (old && Date.now() - old.at < DAY) return old.value as T;
  const value = await read();
  stickerCache.set(key, { at: Date.now(), value });
  return value;
}

/** Mã phiên của nick dùng lại được trong ít phút, khỏi mở trang chủ mỗi lần lật nhãn dán */
const sessions = new Map<string, { at: number; rec: Awaited<ReturnType<typeof openSession>> }>();
async function stickerSession(nickId: string) {
  const old = sessions.get(nickId);
  if (old && Date.now() - old.at < 10 * MIN) return old.rec;
  const rec = await openSession(nickId);
  sessions.set(nickId, { at: Date.now(), rec });
  return rec;
}

export const listStickerPacks = (nickId: string): Promise<StickerPack[]> =>
  cached(`packs:${nickId}`, async () => stickerPacks(await stickerSession(nickId)));

export const listStickers = (nickId: string, packId: string): Promise<Sticker[]> =>
  cached(`pack:${packId}`, async () => stickersOf(await stickerSession(nickId), packId));

export const findStickers = (nickId: string, words: string): Promise<Sticker[]> =>
  cached(`find:${words.trim().toLowerCase()}`, async () =>
    searchStickers(await stickerSession(nickId), words)
  );
