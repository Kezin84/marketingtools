import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { dispatchPushNotification } from '../db/firebase';
import { feedOptions, uploadPhoto } from './facebookPosts';
import { getPersonalRecord } from './facebookPersonalStore';
import {
  guarded,
  readUpload,
  requirePage,
  resolveUpload,
  type UploadedFile,
} from './facebookService';
import type { FacebookPage } from './facebookStore';
import { FacebookError, graph } from './graphClient';
import { expandSpin, longestSpin } from '../utils/spintax';

/**
 * Đăng story (tin 24 giờ) và reel cho nhiều Trang, nhiều nick trong một lượt, giãn cách từng acc.
 * Trang thì worker tự đăng bằng API chính thức. Nick cá nhân không có API nên tới giờ chỉ nhắc,
 * người dùng tự bấm đăng trên app Facebook.
 */
export type StoryKind = 'story' | 'reel';
export type StoryTargetType = 'page' | 'nick';

export interface StoryJob {
  id: string;
  /** Các acc của cùng một lần bấm đăng */
  batchId: string;
  kind: StoryKind;
  target: StoryTargetType;
  targetId: string;
  targetName: string;
  text: string;
  files: UploadedFile[];
  at: number;
  /** Giãn cách với acc trước trong cùng lượt */
  gapMs: number;
  createdAt: number;
  startedAt: number;
  doneAt: number;
  /** due = tới giờ, chờ người dùng tự đăng bằng nick */
  state: 'scheduled' | 'running' | 'due' | 'done' | 'failed';
  step: string;
  /** Số tệp đã lên, đăng lại thì tiếp từ đây */
  posted: number;
  error: string;
  /** Mất liên lạc giữa chừng: có thể đã lên rồi */
  unsure: boolean;
  warning: string;
  url: string;
}

const MAX_FILES = 10;
const MAX_TARGETS = 60;
const MAX_TEXT = 20_000;
const MAX_PHOTO_MB = 10;
const MAX_VIDEO_MB = 50;
const MAX_KEPT = 300;
const DAY_MS = 24 * 60 * 60_000;
const MAX_AHEAD_MS = 60 * DAY_MS;
const MAX_GAP_MIN = 24 * 60;
/** Facebook chỉ cho mỗi Trang đăng 30 reel trong 24 giờ */
const REELS_PER_DAY = 30;
/** Một acc không đăng hai lần sát nhau, dù ở hai lượt khác nhau */
const SAME_TARGET_MS = 10 * 60_000;
/** Worker tắt đúng lúc tới giờ: trễ hơn chừng này thì không tự đăng nữa */
const LATE_MS = 60 * 60_000;
/** Nhịp kiểm tra không khớp tuyệt đối với giờ hẹn */
const SLACK_MS = 20_000;
const BUSY_MS = 5 * 60_000;
const UPLOAD_TIMEOUT_MS = 15 * 60_000;

/** Bài thử rút ngắn các khoảng chờ này */
export const storyTiming = { tickMs: 15_000, pollMs: 5_000, polls: 24, betweenFilesMs: 3_000 };

const VIDEO_ERRORS: Record<number, string> = {
  1363040: 'Tỉ lệ khung hình phải từ 16:9 tới 9:16.',
  1363127: 'Video quá nhỏ, cần ít nhất 540 x 960.',
  1363128: 'Reel phải dài từ 3 tới 90 giây.',
  1363129: 'Video phải từ 24 tới 60 khung hình mỗi giây.',
};

const filePath = path.join(env.dataDir, 'facebook-stories.enc');
let jobs: StoryJob[] | null = null;
let timer: NodeJS.Timeout | null = null;
let queue: Promise<void> = Promise.resolve();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const isVideo = (f: UploadedFile): boolean => f.mimeType.startsWith('video/');

function load(): StoryJob[] {
  if (!jobs) {
    jobs = fs.existsSync(filePath)
      ? decryptJson<StoryJob[]>(JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob)
      : [];
  }
  return jobs;
}

function save(next: StoryJob[]): void {
  const waiting = next.filter((j) => ['scheduled', 'running', 'due'].includes(j.state));
  const finished = next
    .filter((j) => !waiting.includes(j))
    .sort((a, b) => b.doneAt - a.doneAt)
    .slice(0, MAX_KEPT);
  const kept = [...waiting, ...finished];
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(kept)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
  jobs = kept;
}

function patch(id: string, change: Partial<StoryJob>): void {
  save(load().map((j) => (j.id === id ? { ...j, ...change } : j)));
}
const jobOf = (id: string): StoryJob | undefined => load().find((j) => j.id === id);

export const listStories = (): StoryJob[] => [...load()].sort((a, b) => a.at - b.at);

const timeOf = (j: StoryJob): number => j.doneAt || j.startedAt || j.at;
const sameTarget = (a: Pick<StoryJob, 'target' | 'targetId'>, b: StoryJob): boolean =>
  a.target === b.target && a.targetId === b.targetId;
/** Chắc chắn chưa lên thì không tính vào giãn cách */
const counts = (j: StoryJob): boolean => j.state !== 'failed' || j.unsure || j.posted > 0;

/** Lùi giờ cho tới khi cách mọi lần đăng khác của acc này đủ xa */
function freeSlot(target: Pick<StoryJob, 'target' | 'targetId'>, wanted: number, all: StoryJob[]): number {
  const taken = all.filter((j) => sameTarget(target, j) && counts(j)).map(timeOf);
  let at = wanted;
  for (;;) {
    const clash = taken.find((t) => Math.abs(t - at) < SAME_TARGET_MS);
    if (clash === undefined) return at;
    at = clash + SAME_TARGET_MS;
  }
}

function assertReelQuota(job: Pick<StoryJob, 'target' | 'targetId' | 'targetName'>, at: number, all: StoryJob[]): void {
  if (job.target !== 'page') return;
  const near = all.filter(
    (j) => j.kind === 'reel' && sameTarget(job, j) && counts(j) && Math.abs(timeOf(j) - at) < DAY_MS
  );
  if (near.length >= REELS_PER_DAY) {
    throw new Error(`Trang ${job.targetName} đã đủ ${REELS_PER_DAY} reel trong 24 giờ, Facebook không cho đăng thêm`);
  }
}

export interface NewStoryBatch {
  batchId: string;
  kind: StoryKind;
  targets: Array<{ type: StoryTargetType; id: string }>;
  text: string;
  files: UploadedFile[];
  /** 0 = ngay bây giờ */
  at: number;
  gapMinutes: number;
}

function readTarget(t: { type: StoryTargetType; id: string }) {
  if (t.type === 'page') {
    return { target: t.type, targetId: t.id, targetName: requirePage(t.id).name };
  }
  const rec = getPersonalRecord(t.id);
  if (!rec) throw new Error('Không tìm thấy nick cá nhân này');
  return { target: t.type, targetId: rec.id, targetName: rec.note || rec.name || 'Nick Facebook' };
}

/** Gọi lại cùng mã lượt thì trả về lượt đã có, không đăng thêm lần nữa. */
export async function createStories(input: NewStoryBatch): Promise<StoryJob[]> {
  if (!/^[\w-]{8,64}$/.test(input.batchId)) throw new Error('Mã lượt đăng không hợp lệ');
  const existing = () => listStories().filter((j) => j.batchId === input.batchId);
  if (existing().length) return existing();

  const { files, kind } = input;
  const text = kind === 'reel' ? input.text.trim() : '';
  if (longestSpin(text).length > MAX_TEXT) throw new Error('Nội dung quá dài');
  if (files.some((f) => !/^(image|video)\//.test(f.mimeType))) {
    throw new Error('Chỉ đăng được ảnh hoặc video');
  }
  if (kind === 'reel' && (files.length !== 1 || !isVideo(files[0]))) {
    throw new Error('Reel cần đúng một video');
  }
  if (files.length === 0) throw new Error('Chưa chọn ảnh hoặc video');
  if (files.length > MAX_FILES) throw new Error(`Mỗi lượt tối đa ${MAX_FILES} tin`);
  if (input.targets.length === 0) throw new Error('Chưa chọn Trang hoặc nick');
  if (input.targets.length > MAX_TARGETS) throw new Error(`Mỗi lượt tối đa ${MAX_TARGETS} acc`);
  if (!(input.gapMinutes >= 0 && input.gapMinutes <= MAX_GAP_MIN)) {
    throw new Error('Giãn cách phải từ 0 tới 24 giờ');
  }
  const targets = input.targets.map(readTarget);
  if (new Set(targets.map((t) => `${t.target}:${t.targetId}`)).size < targets.length) {
    throw new Error('Có acc bị chọn hai lần');
  }
  for (const f of files) await resolveUpload(f, isVideo(f) ? MAX_VIDEO_MB : MAX_PHOTO_MB);
  // Trong lúc chờ đọc tệp có thể đã có lệnh trùng mã chạy trước
  if (existing().length) return existing();

  const now = Date.now();
  if (input.at && input.at < now - 60_000) throw new Error('Giờ hẹn đã qua');
  if (input.at > now + MAX_AHEAD_MS) throw new Error('Chỉ hẹn trước được tối đa 60 ngày');
  const start = Math.max(input.at, now);
  const gapMs = Math.round(input.gapMinutes * 60_000);
  const made = targets.map((t, i): StoryJob => {
    const at = freeSlot(t, start + i * gapMs, load());
    if (kind === 'reel') assertReelQuota(t, at, load());
    return {
      ...t,
      id: crypto.randomUUID(),
      batchId: input.batchId,
      kind,
      text: expandSpin(text),
      files,
      at,
      gapMs,
      createdAt: now,
      startedAt: 0,
      doneAt: 0,
      state: 'scheduled',
      step: '',
      posted: 0,
      error: '',
      unsure: false,
      warning: '',
      url: '',
    };
  });
  save([...load(), ...made]);
  tick();
  return existing();
}

/** Bỏ khỏi danh sách. Đang đăng dở thì giữ lại. */
export function deleteStories(ids: string[]): void {
  save(load().filter((j) => !ids.includes(j.id) || j.state === 'running'));
}

export function markStoryDone(id: string): void {
  const job = jobOf(id);
  if (!job) throw new Error('Không tìm thấy tin này');
  if (job.target !== 'nick') throw new Error('Tin này do SUPER SONAI tự đăng');
  if (job.state !== 'done') patch(id, { state: 'done', doneAt: Date.now() });
}

/** Đăng lại những acc bị lỗi, vẫn giãn cách như cũ */
export function retryStories(ids: string[]): void {
  const failed = listStories().filter((j) => ids.includes(j.id) && j.state === 'failed');
  if (failed.length === 0) throw new Error('Không có acc nào bị lỗi để đăng lại');
  const now = Date.now();
  failed.forEach((j, i) => {
    const others = load().filter((x) => x.id !== j.id);
    const at = freeSlot(j, now + i * j.gapMs, others);
    if (j.kind === 'reel') assertReelQuota(j, at, others);
    patch(j.id, {
      at,
      state: 'scheduled',
      startedAt: 0,
      doneAt: 0,
      step: '',
      error: '',
      unsure: false,
      warning: '',
    });
  });
  tick();
}

const LABEL: Record<StoryKind, string> = { story: 'story', reel: 'reel' };

function notify(job: StoryJob, title: string, body: string): void {
  void dispatchPushNotification({
    title,
    body,
    fcmTag: `fbstory_${job.id}`,
    conversationId: '',
    accountId: job.targetId,
    accountNick: job.targetName,
    url: `/facebook/stories?job=${encodeURIComponent(job.id)}`,
  }).catch((err) => console.warn('[Story] Lỗi gửi thông báo:', (err as Error).message));
}

function fail(job: StoryJob, error: string, unsure: boolean): void {
  patch(job.id, { state: 'failed', step: '', error, unsure, doneAt: Date.now() });
  notify(job, `Chưa đăng được ${LABEL[job.kind]}: ${job.targetName}`, error);
}

/** Sớm nhất được đăng, tính từ lúc lần trước của cùng lượt và của cùng acc đăng xong */
function allowedAt(job: StoryJob): number {
  // Nick thì tính từ lúc nhắc, người dùng bấm xong trễ không làm dồn các acc sau
  const last = (list: StoryJob[]) =>
    Math.max(0, ...list.map((j) => (j.target === 'page' && j.doneAt) || j.startedAt));
  const others = load().filter((j) => j.id !== job.id && counts(j));
  const batch = last(others.filter((j) => j.batchId === job.batchId));
  const target = last(others.filter((j) => sameTarget(job, j)));
  return Math.max(batch && batch + job.gapMs, target && target + SAME_TARGET_MS);
}

function tick(): void {
  const now = Date.now();
  for (const { id } of listStories().filter((j) => j.state === 'scheduled' && j.at <= now)) {
    const job = jobOf(id);
    if (!job) continue;
    if (job.target === 'page' && now - job.at > LATE_MS) {
      fail(job, 'Worker không chạy lúc tới giờ nên chưa đăng. Bấm Đăng lại hoặc hẹn giờ khác.', false);
      continue;
    }
    if (load().some((j) => j.batchId === job.batchId && j.state === 'running')) {
      // Acc trước còn đang tải video: chờ, và dời giờ để không bị tính là trễ
      if (now - job.at > BUSY_MS) patch(id, { at: now });
      continue;
    }
    // Worker vừa bật lại thì nhiều acc cùng tới giờ một lúc, vẫn phải giãn cách
    const allowed = allowedAt(job);
    if (allowed > now + SLACK_MS) {
      patch(id, { at: allowed });
      continue;
    }
    if (job.target === 'nick') {
      patch(id, { state: 'due', startedAt: now });
      const what = job.files.length > 1 ? `${job.files.length} tin` : `1 ${LABEL[job.kind]}`;
      notify(job, `Tới giờ đăng ${LABEL[job.kind]}: ${job.targetName}`, `Bấm để đăng ${what} lên Facebook`);
      continue;
    }
    patch(id, { state: 'running', startedAt: now, step: 'Chờ tới lượt' });
    queue = queue.then(() => run(id));
  }
}

class UnsureError extends Error {}

async function run(id: string): Promise<void> {
  patch(id, { startedAt: Date.now(), step: 'Đang chuẩn bị' });
  const job = jobOf(id);
  if (!job) return;
  try {
    const page = requirePage(job.targetId);
    if (job.kind === 'reel') {
      const done = await publishVideo(page, job, job.files[0]);
      patch(id, { posted: 1, url: `https://www.facebook.com/reel/${done.videoId}`, warning: done.warning });
    } else {
      await publishStories(page, job);
    }
    patch(id, { state: 'done', step: '', doneAt: Date.now() });
  } catch (err) {
    const posted = jobOf(id)?.posted || 0;
    const prefix = posted ? `Đã lên ${posted}/${job.files.length} tin. ` : '';
    fail(job, prefix + (err as Error).message, err instanceof UnsureError);
  }
}

async function publishStories(page: FacebookPage, job: StoryJob): Promise<void> {
  const total = job.files.length;
  let postId = '';
  for (let i = job.posted; i < total; i++) {
    const file = job.files[i];
    const step = total > 1 ? `Đang đăng tin ${i + 1}/${total}` : 'Đang đăng';
    patch(job.id, { step });
    if (isVideo(file)) {
      const done = await publishVideo(page, job, file);
      postId = done.postId;
      if (done.warning) patch(job.id, { warning: done.warning });
    } else {
      const photoId = await uploadPhoto(page, file, false);
      postId = await commit(() => callPage(page, 'photo_stories', { photo_id: photoId }));
    }
    patch(job.id, { posted: i + 1 });
    if (i + 1 < total) await sleep(storyTiming.betweenFilesMs);
  }
  const url = await storyUrl(page, postId);
  if (url) patch(job.id, { url });
}

interface Published {
  success?: boolean;
  post_id?: string | number;
}
const callPage = <T = Published>(
  page: FacebookPage,
  edge: string,
  body: Record<string, unknown>
): Promise<T> => graph<T>(`${page.id}/${edge}`, { ...feedOptions(page), method: 'POST', body });

/** Chỉ bước này mới làm tin lên Trang, mất liên lạc ở đây là không chắc đã lên hay chưa */
async function commit(fn: () => Promise<Published>): Promise<string> {
  try {
    const res = await guarded(fn);
    if (res.success === false) throw new Error('Facebook không nhận tin này.');
    return String(res.post_id ?? '');
  } catch (err) {
    if (!(err instanceof FacebookError)) throw err;
    if (err.isUnsure) throw new UnsureError(err.message);
    throw new Error(VIDEO_ERRORS[err.subcode] || VIDEO_ERRORS[err.code] || err.message);
  }
}

async function publishVideo(
  page: FacebookPage,
  job: StoryJob,
  file: UploadedFile
): Promise<{ videoId: string; postId: string; warning: string }> {
  const reel = job.kind === 'reel';
  const edge = reel ? 'video_reels' : 'video_stories';
  patch(job.id, { step: 'Đang tải video lên Facebook' });
  const started = await guarded(() =>
    callPage<{ video_id: string; upload_url: string }>(page, edge, { upload_phase: 'start' })
  );
  const videoId = String(started.video_id);
  await sendVideo(page, started.upload_url, file);
  patch(job.id, { step: 'Đang đăng' });
  const postId = await commit(() =>
    callPage(page, edge, {
      video_id: videoId,
      upload_phase: 'finish',
      ...(reel ? { video_state: 'PUBLISHED', ...(job.text ? { description: job.text } : {}) } : {}),
    })
  );
  patch(job.id, { step: 'Facebook đang xử lý video' });
  return { videoId, postId, warning: await waitVideo(page, videoId) };
}

async function sendVideo(page: FacebookPage, target: string, file: UploadedFile): Promise<void> {
  const url = new URL(target);
  // Mã của Trang nằm trong yêu cầu này, chỉ gửi cho đúng máy chủ của Facebook
  if (url.protocol !== 'https:' || url.hostname !== 'rupload.facebook.com') {
    throw new Error('Facebook trả về địa chỉ tải video lạ, đã dừng lại.');
  }
  const blob = await readUpload(file, MAX_VIDEO_MB);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `OAuth ${page.token}`, offset: '0', file_size: String(blob.size) },
      body: blob,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch {
    throw new Error('Mất mạng lúc đang tải video, chưa đăng gì. Bấm Đăng lại.');
  }
  const data = (await res.json().catch(() => null)) as {
    success?: boolean;
    debug_info?: { message?: string };
    error?: { message?: string };
  } | null;
  if (res.ok && data?.success) return;
  const detail = data?.debug_info?.message || data?.error?.message || `mã ${res.status}`;
  throw new Error(`Facebook không nhận video: ${String(detail).slice(0, 200)}`);
}

interface Phase {
  status?: string;
  publish_status?: string;
  error?: { message?: string };
  errors?: Array<{ message?: string }>;
}

/** Facebook nhận lệnh rồi mới soi video, nên phải hỏi lại xem có lên thật không. */
async function waitVideo(page: FacebookPage, videoId: string): Promise<string> {
  for (let i = 0; i < storyTiming.polls; i++) {
    await sleep(storyTiming.pollMs);
    const res = await graph<{
      status?: { video_status?: string } & Partial<
        Record<'uploading_phase' | 'processing_phase' | 'publishing_phase', Phase>
      >;
    }>(videoId, { ...feedOptions(page), params: { fields: 'status' } }).catch(() => null);
    const s = res?.status;
    if (!s) continue;
    const phases = [s.uploading_phase, s.processing_phase, s.publishing_phase];
    const message = phases.map((p) => p?.error?.message || p?.errors?.[0]?.message).find(Boolean);
    if (message || phases.some((p) => p?.status === 'error') || s.video_status === 'error') {
      throw new Error(`Facebook không xử lý được video: ${message || 'không rõ lý do'}`);
    }
    if (s.publishing_phase?.publish_status === 'published' || s.publishing_phase?.status === 'complete') {
      return '';
    }
  }
  return 'Facebook vẫn đang xử lý video, vài phút nữa mới hiện trên Trang.';
}

/** Lấy link để bấm xem. Không lấy được cũng không sao. */
async function storyUrl(page: FacebookPage, postId: string): Promise<string> {
  if (!postId) return '';
  const res = await graph<{ data: Array<{ post_id?: string | number; url?: string }> }>(
    `${page.id}/stories`,
    feedOptions(page)
  ).catch(() => null);
  const url = res?.data?.find((s) => String(s.post_id) === postId)?.url || '';
  return url.startsWith('https://') ? url : '';
}

export function startStories(): void {
  if (!env.allowedAdminEmail || timer) return;
  // Tắt giữa lúc đang đăng thì không biết đã lên chưa, không tự đăng lại
  for (const job of load().filter((j) => j.state === 'running')) {
    fail(job, 'Worker khởi động lại lúc đang đăng.', true);
  }
  timer = setInterval(tick, storyTiming.tickMs);
}

export function stopStories(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
