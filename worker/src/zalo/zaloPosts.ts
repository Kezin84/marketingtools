import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readEncrypted, writeEncrypted } from '../autoReply/plainSend';
import { sendingAs } from '../autoReply/sentBy';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { resolveUpload, type UploadedFile } from '../facebook/facebookService';
import { applyVariables } from '../telegram/formatHelper';
import { expandSpin, longestSpin } from '../utils/spintax';
import { listZaloAccounts } from './zaloAccounts';
import { isZaloLocked, postZalo, requireLive, zaloMessageFile } from './zaloChat';
import { htmlToZalo } from './zaloStyle';

/**
 * Đăng một bài, hoặc chia sẻ một tin, vào nhiều nhóm Zalo. Mỗi nick gửi lần lượt từng nhóm,
 * cách nhau một khoảng ngẫu nhiên. Hẹn giờ và lặp lại do worker tự canh.
 */

type TargetState = 'waiting' | 'sending' | 'sent' | 'failed';
export interface ZaloPostTarget {
  account: string;
  /** g + mã nhóm */
  chat: string;
  name: string;
  state: TargetState;
  error: string;
  at: number;
}
/** days: 0 = Chủ nhật … 6 = Thứ bảy, theo giờ Việt Nam */
export type ZaloRepeat =
  | { kind: 'none' }
  | { kind: 'days'; days: number[] }
  | { kind: 'hours'; hours: number };

interface ZaloPost {
  id: string;
  kind: 'post' | 'share';
  html: string;
  files: UploadedFile[];
  targets: ZaloPostTarget[];
  minSec: number;
  maxSec: number;
  repeat: ZaloRepeat;
  /** waiting = chờ tới giờ hẹn */
  state: 'waiting' | 'running' | 'paused' | 'done';
  /** Vì sao tự dừng, rỗng = người dùng tự bấm */
  reason: string;
  /** Đang gửi dở một lượt */
  inRound: boolean;
  /** Giờ của lượt tới */
  startAt: number;
  createdAt: number;
  finishedAt: number;
  rounds: number;
  /** Nick lỗi liên tiếp nên thôi gửi trong lượt này, kèm lý do */
  stopped: Record<string, string>;
  errors: Record<string, number>;
}
export type ZaloPostAction = 'pause' | 'resume' | 'now' | 'retry' | 'delete';

export interface NewZaloPost {
  /** Có = sửa bài đang chờ */
  post?: string;
  kind?: string;
  html?: string;
  files?: UploadedFile[];
  targets?: Array<{ account?: string; chat?: string; name?: string }>;
  minSec?: number;
  maxSec?: number;
  /** 0 = gửi ngay */
  startAt?: number;
  repeat?: ZaloRepeat;
  /** Chia sẻ: lấy ảnh, video, tệp của tin này */
  from?: { id: string; chat: string; message: string };
}

const MAX_TEXT = 2_000;
const MAX_FILES = 10;
const MAX_FILE_MB = 25;
const MAX_TARGETS = 500;
const MAX_OPEN = 50;
const MAX_KEPT = 100;
const MIN_GAP_SEC = 3;
const MAX_GAP_SEC = 3_600;
/** Lỗi liên tiếp chừng này nhóm thì nick đó dừng, có thể đang bị Zalo hạn chế */
const MAX_ERRORS = 5;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const VN_OFFSET = 7 * HOUR;
/** Worker tắt lúc tới giờ hẹn mà bật lại trễ hơn chừng này thì không tự gửi nữa */
const LATE_MS = HOUR;

export const zaloPostTiming = { tickMs: 1_000, secondMs: 1_000 };

interface Saved {
  posts: ZaloPost[];
  /** Lúc sớm nhất nick được gửi tiếp, tính chung cho mọi bài */
  nextAt: Record<string, number>;
}
const filePath = path.join(env.dataDir, 'zalo-posts.enc');
let saved: Saved | null = null;
let timer: NodeJS.Timeout | null = null;
const busy = new Set<string>();

const load = (): Saved => (saved ??= readEncrypted<Saved>(filePath) || { posts: [], nextAt: {} });

function save(): void {
  const s = load();
  const done = s.posts.filter((p) => p.state === 'done').sort((a, b) => b.finishedAt - a.finishedAt);
  const old = new Set(done.slice(MAX_KEPT));
  if (old.size) s.posts = s.posts.filter((p) => !old.has(p));
  writeEncrypted(filePath, s);
}

function find(id: string): ZaloPost {
  const p = load().posts.find((x) => x.id === id);
  if (!p) throw new Error('Không tìm thấy bài này');
  return p;
}

/** Lượt kế tiếp sau thời điểm now, giữ nguyên giờ phút của lượt đầu. 0 = không lặp */
export function nextRepeat(startAt: number, repeat: ZaloRepeat, now: number): number {
  if (repeat.kind === 'none') return 0;
  const step = repeat.kind === 'hours' ? repeat.hours * HOUR : DAY;
  let at = startAt + Math.max(1, Math.floor((now - startAt) / step) + 1) * step;
  if (repeat.kind === 'days') {
    while (!repeat.days.includes(new Date(at + VN_OFFSET).getUTCDay())) at += DAY;
  }
  return at;
}

const count = (p: ZaloPost, state: TargetState): number => p.targets.filter((t) => t.state === state).length;

function offlineReason(account: string): string {
  try {
    requireLive(account);
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

function toView(p: ZaloPost) {
  const { targets, errors: _errors, ...rest } = p;
  const accounts = [...new Set(targets.map((t) => t.account))];
  const nextAt = Math.min(...accounts.map((a) => load().nextAt[a] || 0));
  return {
    ...rest,
    accounts,
    offline: Object.fromEntries(
      (p.state === 'running' ? accounts : []).map((a) => [a, offlineReason(a)]).filter(([, why]) => why)
    ) as Record<string, string>,
    nextAt: p.state === 'running' && nextAt > Date.now() ? nextAt : 0,
    names: targets.slice(0, 3).map((t) => t.name),
    count: {
      total: targets.length,
      waiting: count(p, 'waiting') + count(p, 'sending'),
      sent: count(p, 'sent'),
      failed: count(p, 'failed'),
    },
  };
}
export const listZaloPosts = () =>
  [...load().posts].sort((a, b) => b.createdAt - a.createdAt).map(toView);
export const readZaloPost = (id: string) => ({ ...toView(find(id)), targets: find(id).targets });

// ---- Soạn ----

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
};

/** Tải ảnh, video, tệp của tin về worker để gửi lại như tin mới */
async function copyMessageFile(from: NonNullable<NewZaloPost['from']>): Promise<UploadedFile | null> {
  const m = zaloMessageFile(from.id, from.chat, from.message);
  if (m.deleted) throw new Error('Tin này đã bị thu hồi');
  if (m.kind === 'text') return null;
  if (!['image', 'video', 'file'].includes(m.kind)) throw new Error('Loại tin này chưa chia sẻ được');
  const url = URL.canParse(m.media || '') ? new URL(m.media!) : null;
  if (url?.protocol !== 'https:' || !/\.[a-z]+$/i.test(url.hostname)) {
    throw new Error('Tin này chưa có tệp để chia sẻ, chờ vài giây rồi thử lại');
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) }).catch(() => null);
  if (!res?.ok) throw new Error('Không tải được tệp của tin này, có thể Zalo đã xóa');
  const tooBig = `Chỉ chia sẻ được tệp tối đa ${MAX_FILE_MB} MB`;
  if (Number(res.headers.get('content-length')) > MAX_FILE_MB * 1024 * 1024) throw new Error(tooBig);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_FILE_MB * 1024 * 1024) throw new Error(tooBig);
  const type = (res.headers.get('content-type') || '').split(';')[0];
  const mimeType =
    m.kind === 'video'
      ? 'video/mp4'
      : m.kind === 'image'
        ? type.startsWith('image/')
          ? type
          : 'image/jpeg'
        : 'application/octet-stream';
  const ext = EXTENSIONS[mimeType] || path.extname(m.fileName || '').replace(/[^\w.]/g, '').slice(0, 12);
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  await fs.promises.writeFile(path.join(env.uploadsDir, filename), data);
  return { filename, mimeType, name: m.fileName || `${m.kind === 'video' ? 'video' : 'anh'}${ext}` };
}

function readRepeat(raw: ZaloRepeat | undefined): ZaloRepeat {
  if (raw?.kind === 'hours') {
    const hours = Math.round(Number(raw.hours));
    if (!(hours >= 1 && hours <= 72)) throw new Error('Lặp lại mỗi 1 tới 72 giờ');
    return { kind: 'hours', hours };
  }
  if (raw?.kind === 'days') {
    const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => raw.days?.includes(d));
    if (!days.length) throw new Error('Chọn ít nhất một ngày trong tuần');
    return { kind: 'days', days };
  }
  return { kind: 'none' };
}

export async function saveZaloPost(raw: NewZaloPost) {
  const old = raw.post ? find(raw.post) : null;
  const known = new Set(listZaloAccounts().map((a) => a.id));
  const targets = new Map<string, ZaloPostTarget>();
  for (const t of Array.isArray(raw.targets) ? raw.targets : []) {
    const [account, chat] = [String(t?.account || ''), String(t?.chat || '')];
    if (!known.has(account) || !/^g\d{1,30}$/.test(chat)) throw new Error('Nhóm đã chọn không hợp lệ, chọn lại');
    if (isZaloLocked(account, chat, '')) throw new Error('Có nhóm đang ẩn bằng mã PIN, bỏ chọn nhóm đó');
    targets.set(`${account}|${chat}`, {
      account,
      chat,
      name: String(t.name || 'Nhóm Zalo').slice(0, 200),
      state: 'waiting',
      error: '',
      at: 0,
    });
  }
  if (!targets.size) throw new Error('Chưa chọn nhóm nào');
  if (targets.size > MAX_TARGETS) throw new Error(`Mỗi bài gửi tối đa ${MAX_TARGETS} nhóm`);

  const html = String(raw.html || '').slice(0, 60_000).trim();
  if (htmlToZalo(longestSpin(html, true)).text.length > MAX_TEXT) {
    throw new Error(`Nội dung tối đa ${MAX_TEXT} ký tự`);
  }
  const minSec = Math.round(Number(raw.minSec));
  const maxSec = Math.round(Number(raw.maxSec));
  if (!(minSec >= MIN_GAP_SEC && maxSec >= minSec && maxSec <= MAX_GAP_SEC)) {
    throw new Error(`Giãn cách phải từ ${MIN_GAP_SEC} giây tới 60 phút, số sau không nhỏ hơn số trước`);
  }
  const repeat = readRepeat(raw.repeat);
  const now = Date.now();
  let startAt = Number(raw.startAt) || now;
  if (startAt > now + 365 * DAY) throw new Error('Chỉ hẹn được trong vòng một năm');
  if (startAt < now - 60_000) throw new Error('Giờ hẹn đã qua, chọn giờ khác');
  if (repeat.kind === 'days' && raw.startAt && !repeat.days.includes(new Date(startAt + VN_OFFSET).getUTCDay())) {
    startAt = nextRepeat(startAt, repeat, startAt);
  }

  const files = (Array.isArray(raw.files) ? raw.files : []).map((f) => ({
    filename: String(f?.filename || ''),
    mimeType: String(f?.mimeType || ''),
    name: String(f?.name || '').slice(0, 200),
  }));
  if (files.length > MAX_FILES) throw new Error(`Mỗi bài tối đa ${MAX_FILES} tệp`);
  for (const f of files) await resolveUpload(f, MAX_FILE_MB);
  if (raw.from) {
    const f = await copyMessageFile(raw.from);
    if (f) files.push(f);
  }
  if (!files.length && !htmlToZalo(html).text) throw new Error('Bài chưa có nội dung');

  if (old?.inRound) throw new Error('Bài này đang gửi, không sửa được nữa');
  if (!old && load().posts.filter((p) => p.state !== 'done').length >= MAX_OPEN) {
    throw new Error(`Chỉ giữ tối đa ${MAX_OPEN} bài đang chờ. Xóa bớt rồi thử lại.`);
  }
  const post: ZaloPost = {
    id: old?.id || crypto.randomUUID(),
    kind: raw.kind === 'share' ? 'share' : 'post',
    html,
    files,
    targets: [...targets.values()],
    minSec,
    maxSec,
    repeat,
    state: 'waiting',
    reason: '',
    inRound: false,
    startAt,
    createdAt: old?.createdAt || now,
    finishedAt: 0,
    rounds: old?.rounds || 0,
    stopped: {},
    errors: {},
  };
  const s = load();
  if (old && !s.posts.includes(old)) throw new Error('Bài này vừa bị xóa');
  s.posts = [...s.posts.filter((p) => p !== old), post];
  save();
  tick();
  return toView(post);
}

export function controlZaloPost(id: string, action: ZaloPostAction) {
  const p = find(id);
  if (action === 'delete') {
    load().posts = load().posts.filter((x) => x !== p);
  } else if (action === 'pause') {
    if (p.state === 'running' || p.state === 'waiting') Object.assign(p, { state: 'paused', reason: '' });
  } else if (action === 'retry') {
    if (!count(p, 'failed')) return listZaloPosts();
    for (const t of p.targets) if (t.state === 'failed') Object.assign(t, { state: 'waiting', error: '' });
    Object.assign(p, { state: 'running', reason: '', inRound: true, stopped: {}, errors: {} });
  } else if (action === 'now') {
    if (!p.inRound) startRound(p);
  } else if (p.state === 'paused') {
    const missed = !p.inRound && p.startAt < Date.now();
    if (missed && p.repeat.kind !== 'none') p.startAt = nextRepeat(p.startAt, p.repeat, Date.now());
    Object.assign(p, { state: p.inRound ? 'running' : 'waiting', reason: '', stopped: {}, errors: {} });
    if (missed && p.repeat.kind === 'none') startRound(p);
  }
  save();
  tick();
  return listZaloPosts();
}

// ---- Gửi ----

function startRound(p: ZaloPost): void {
  Object.assign(p, { state: 'running', reason: '', inRound: true, stopped: {}, errors: {}, rounds: p.rounds + 1 });
  for (const t of p.targets) Object.assign(t, { state: 'waiting', error: '', at: 0 });
}

const nickName = (account: string): string => {
  const a = listZaloAccounts().find((x) => x.id === account);
  return a?.note || a?.name || 'Zalo';
};

function pauseWith(p: ZaloPost, reason: string, account: string): void {
  Object.assign(p, { state: 'paused', reason });
  void dispatchPushNotification({
    title: `[${nickName(account)}] Đã dừng đăng bài Zalo`,
    body: reason,
    fcmTag: `zalo_post_${p.id}`,
    conversationId: '',
    accountId: account,
    accountNick: nickName(account),
    url: '/zalo/posts',
  }).catch((err) => console.warn('[zalo] Lỗi gửi thông báo:', (err as Error).message));
}

/** Hết nhóm để gửi thì đóng lượt này */
function settle(p: ZaloPost): void {
  if (p.state !== 'running' || p.targets.some((t) => t.state === 'sending')) return;
  const left = p.targets.filter((t) => t.state === 'waiting');
  if (left.some((t) => !p.stopped[t.account])) return;
  if (left.length) {
    const [account] = left.map((t) => t.account);
    pauseWith(p, `Còn ${left.length} nhóm chưa gửi. ${p.stopped[account]}`, account);
    return;
  }
  Object.assign(p, { inRound: false, finishedAt: Date.now() });
  if (p.repeat.kind === 'none') p.state = 'done';
  else {
    p.state = 'waiting';
    if (p.startAt <= Date.now()) p.startAt = nextRepeat(p.startAt, p.repeat, Date.now());
  }
}

async function sendOne(p: ZaloPost, t: ZaloPostTarget): Promise<void> {
  Object.assign(t, { state: 'sending', at: Date.now() });
  save();
  try {
    if (isZaloLocked(t.account, t.chat, '')) throw new Error('Nhóm này đang ẩn bằng mã PIN');
    const html = applyVariables(expandSpin(p.html, { html: true }), { groupName: t.name });
    await sendingAs('post', () =>
      postZalo(t.account, t.chat, { ...htmlToZalo(html), files: p.files })
    );
    t.state = 'sent';
    p.errors[t.account] = 0;
  } catch (err) {
    const { message } = err as Error;
    Object.assign(t, { state: 'failed', error: message });
    p.errors[t.account] = (p.errors[t.account] || 0) + 1;
    if (p.errors[t.account] >= MAX_ERRORS) {
      p.stopped[t.account] = `Nick ${nickName(t.account)} lỗi ${MAX_ERRORS} nhóm liên tiếp. Lỗi cuối: ${message}`;
    }
  }
  t.at = Date.now();
  load().nextAt[t.account] =
    t.at + Math.round((p.minSec + Math.random() * (p.maxSec - p.minSec)) * zaloPostTiming.secondMs);
  settle(p);
  save();
}

function tick(): void {
  if (!timer) return;
  const now = Date.now();
  const s = load();
  const known = new Set(listZaloAccounts().map((a) => a.id));
  let dirty = false;
  for (const p of s.posts) {
    if (p.state === 'waiting' && p.startAt <= now) {
      dirty = true;
      if (now - p.startAt <= LATE_MS) startRound(p);
      else if (p.repeat.kind !== 'none') p.startAt = nextRepeat(p.startAt, p.repeat, now);
      else pauseWith(p, 'Lúc tới giờ hẹn worker đang tắt nên chưa gửi. Bấm Chạy tiếp để gửi bây giờ.', p.targets[0].account);
    }
    if (p.state !== 'running') continue;
    for (const { account } of p.targets) {
      if (known.has(account) || p.stopped[account]) continue;
      p.stopped[account] = 'Nick này không còn trong SUPER SONAI.';
      dirty = true;
    }
    if (dirty) settle(p);
  }
  const running = s.posts.filter((p) => p.state === 'running');
  for (const account of known) {
    if (busy.has(account) || (s.nextAt[account] || 0) > now) continue;
    const p = running.find(
      (x) => !x.stopped[account] && x.targets.some((t) => t.account === account && t.state === 'waiting')
    );
    if (!p || offlineReason(account)) continue;
    busy.add(account);
    void sendOne(p, p.targets.find((t) => t.account === account && t.state === 'waiting')!)
      .catch((err) => console.warn('[zalo] Lỗi đăng bài:', (err as Error).message))
      .finally(() => busy.delete(account));
  }
  if (dirty) save();
}

export function startZaloPosts(): void {
  if (timer) return;
  let cut = false;
  // Tắt giữa lúc đang gửi thì không rõ đã gửi chưa, để người dùng tự quyết gửi lại
  for (const p of load().posts) {
    for (const t of p.targets) {
      if (t.state !== 'sending') continue;
      Object.assign(t, { state: 'failed', error: 'Worker tắt lúc đang gửi, có thể đã gửi rồi' });
      cut = true;
    }
    settle(p);
  }
  if (cut) save();
  timer = setInterval(tick, zaloPostTiming.tickMs);
}

export function stopZaloPosts(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
