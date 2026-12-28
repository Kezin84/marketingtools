import crypto from 'node:crypto';
import path from 'node:path';
import { readEncrypted, writeEncrypted } from '../autoReply/plainSend';
import { sendingAs } from '../autoReply/sentBy';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { localVault } from '../db/localStore';
import type { MediaAttachment, PostScriptItem } from '../types';
import { expandSpin } from '../utils/spintax';
import { accountManager, delay } from './accountManager';
import { fetchNativeScheduledMessages } from './dialogSync';
import { sendTelegramPost, type TelegramSendError } from './messageSender';

/**
 * Đăng bài vào nhiều nhóm Telegram. Điện thoại tự đăng lần lượt nên tắt web vẫn chạy tiếp,
 * mỗi nick một hàng riêng, và nhớ nhóm nào đã đăng, nhóm nào lỗi vì sao.
 * Bài hẹn giờ thì đưa sẵn lên Telegram, lịch lặp thì recurringEngine đăng rồi báo kết quả vào đây.
 */

type TargetState = 'waiting' | 'sending' | 'sent' | 'failed';
export interface PostRunTarget {
  id: string;
  account: string;
  chat: string;
  title: string;
  topic: number | null;
  topicTitle: string;
  /** Đăng bài thứ mấy trong posts */
  post: number;
  /** Giờ hẹn trên Telegram tính bằng giây, 0 = đăng luôn */
  plan: number;
  state: TargetState;
  error: string;
  at: number;
  /** Mã tin vừa đăng, để mở lại bài */
  message: number;
  /** Nhóm bắt chờ giữa hai tin: chưa tới lúc này thì đăng nhóm khác trước */
  after: number;
}
interface PostRun {
  id: string;
  name: string;
  kind: 'now' | 'plan' | 'campaign';
  campaign: string;
  posts: PostScriptItem[];
  targets: PostRunTarget[];
  minSec: number;
  maxSec: number;
  repeatSec: number;
  state: 'running' | 'paused' | 'done';
  /** Vì sao tự dừng, rỗng = người dùng tự bấm */
  reason: string;
  /** recurringEngine đang đăng, chỗ này chỉ ghi lại */
  outside: boolean;
  createdAt: number;
  finishedAt: number;
  /** Nick thôi đăng trong đợt này, kèm lý do */
  stopped: Record<string, string>;
  errors: Record<string, number>;
  floods: Record<string, number>;
}
export type PostRunAction = 'pause' | 'resume' | 'retry' | 'stop' | 'delete';

const MAX_TARGETS = 3_000;
const MAX_OPEN = 50;
const MAX_KEPT = 100;
const MAX_GAP_SEC = 3_600;
const MAX_ERRORS = 5;
const MAX_FLOODS = 3;
/** Telegram bắt chờ lâu hơn chừng này thì nick đó thôi, để người dùng tự quyết */
const MAX_FLOOD_SEC = 15 * 60;
const MAX_SLOW_SEC = 10 * 60;
/** Bài hẹn chỉ là đưa lên Telegram trước nên không cần nghỉ lâu */
const PLAN_GAP_SEC = 0.85;

export const postRunTiming = { tickMs: 500, secondMs: 1_000 };

interface Saved {
  runs: PostRun[];
  /** Lúc sớm nhất nick được đăng tiếp, tính chung cho mọi đợt */
  nextAt: Record<string, number>;
}
const filePath = path.join(env.dataDir, 'telegram-posts.enc');
let saved: Saved | null = null;
let timer: NodeJS.Timeout | null = null;
const busy = new Set<string>();

const load = (): Saved => (saved ??= readEncrypted<Saved>(filePath) || { runs: [], nextAt: {} });

function save(): void {
  const s = load();
  const done = s.runs.filter((r) => r.state === 'done').sort((a, b) => b.finishedAt - a.finishedAt);
  const old = new Set(done.slice(MAX_KEPT));
  if (old.size) s.runs = s.runs.filter((r) => !old.has(r));
  writeEncrypted(filePath, s);
}

function find(id: string): PostRun {
  const r = load().runs.find((x) => x.id === id);
  if (!r) throw new Error('Không tìm thấy đợt đăng này');
  return r;
}
const nickName = (account: string): string => localVault.getById(account)?.nick || 'Telegram';
const online = (account: string): boolean => Boolean(accountManager.getClient(account)?.connected);
const count = (r: PostRun, state: TargetState): number =>
  r.targets.filter((t) => t.state === state).length;

function toView(r: PostRun) {
  const { targets, posts, errors: _errors, floods: _floods, ...rest } = r;
  const accounts = [...new Set(targets.map((t) => t.account))];
  const nextAt = Math.min(...accounts.map((a) => load().nextAt[a] || 0));
  return {
    ...rest,
    accounts,
    offline: r.state === 'running' && !r.outside ? accounts.filter((a) => !online(a)) : [],
    nextAt: r.state === 'running' && !r.outside && nextAt > Date.now() ? nextAt : 0,
    postCount: posts.length,
    names: targets.slice(0, 3).map((t) => t.title),
    count: {
      total: targets.length,
      waiting: count(r, 'waiting') + count(r, 'sending'),
      sent: count(r, 'sent'),
      failed: count(r, 'failed'),
    },
  };
}
export const listPostRuns = () =>
  [...load().runs].sort((a, b) => b.createdAt - a.createdAt).map(toView);
export function readPostRun(id: string) {
  const r = find(id);
  return { ...toView(r), posts: r.posts, targets: r.targets };
}

// ---- Tạo ----

const firstLine = (html: string): string =>
  html
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean) || '';

function toPost(raw: Partial<PostScriptItem> | undefined): PostScriptItem {
  const post: PostScriptItem = {
    id: String(raw?.id || crypto.randomUUID()),
    label: String(raw?.label || '').slice(0, 100),
    html: String(raw?.html || '').slice(0, 60_000),
    attachments: (Array.isArray(raw?.attachments) ? raw.attachments : []).slice(
      0,
      10
    ) as MediaAttachment[],
    linkPreview: raw?.linkPreview !== false,
    silent: Boolean(raw?.silent),
    invertMedia: Boolean(raw?.invertMedia),
  };
  if (!post.html.trim() && !post.attachments.length) throw new Error('Bài chưa có nội dung');
  return post;
}

export interface NewPostRun {
  /** Mã do web đặt, bấm lại lúc mạng chập chờn cũng không đăng hai lần */
  id?: string;
  name?: string;
  posts?: Array<Partial<PostScriptItem>>;
  targets?: Array<Partial<PostRunTarget>>;
  minSec?: number;
  maxSec?: number;
  repeatSec?: number;
}
const newTarget = (t: Partial<PostRunTarget>, i: number): PostRunTarget => ({
  id: String(i),
  account: String(t.account || ''),
  chat: String(t.chat || ''),
  title: String(t.title || t.chat || '').slice(0, 200),
  topic: Number(t.topic) || null,
  topicTitle: String(t.topicTitle || '').slice(0, 200),
  post: Number(t.post) || 0,
  plan: Math.max(0, Math.floor(Number(t.plan) || 0)),
  state: 'waiting',
  error: '',
  at: 0,
  message: 0,
  after: 0,
});

export function createPostRun(raw: NewPostRun) {
  const id = /^[\w-]{8,64}$/.test(raw.id || '') ? raw.id! : crypto.randomUUID();
  const same = load().runs.find((r) => r.id === id);
  if (same) return toView(same);

  const posts = (Array.isArray(raw.posts) ? raw.posts : []).slice(0, 50).map(toPost);
  if (!posts.length) throw new Error('Bài chưa có nội dung');
  const targets = (Array.isArray(raw.targets) ? raw.targets : []).map(newTarget);
  if (!targets.length) throw new Error('Chưa chọn nhóm nào');
  if (targets.length > MAX_TARGETS)
    throw new Error(`Mỗi đợt tối đa ${MAX_TARGETS} lượt đăng, bớt nhóm hoặc bớt giờ`);
  for (const t of targets) {
    if (!localVault.getById(t.account)) throw new Error('Có nick không còn trong SUPER SONAI');
    if (!t.chat || !posts[t.post]) throw new Error('Nhóm đã chọn không hợp lệ, chọn lại');
  }
  const s = load();
  if (s.runs.filter((r) => r.state !== 'done').length >= MAX_OPEN)
    throw new Error(`Đang có ${MAX_OPEN} đợt chưa xong. Xoá bớt rồi thử lại.`);
  const gap = (v: unknown): number => Math.min(MAX_GAP_SEC, Math.max(0, Number(v) || 0));
  const minSec = gap(raw.minSec);
  const run: PostRun = {
    id,
    name:
      String(raw.name || '')
        .trim()
        .slice(0, 120) ||
      posts[0].label ||
      firstLine(posts[0].html).slice(0, 80) ||
      'Bài đăng ảnh',
    kind: targets.some((t) => t.plan) ? 'plan' : 'now',
    campaign: '',
    posts,
    targets,
    minSec,
    maxSec: Math.max(minSec, gap(raw.maxSec)),
    repeatSec: Math.max(0, Number(raw.repeatSec) || 0),
    state: 'running',
    reason: '',
    outside: false,
    createdAt: Date.now(),
    finishedAt: 0,
    stopped: {},
    errors: {},
    floods: {},
  };
  s.runs = [...s.runs, run];
  save();
  tick();
  return toView(run);
}

export function controlPostRun(id: string, action: PostRunAction, target = '') {
  const r = find(id);
  if (r.outside) throw new Error('Lịch lặp đang đăng, đợi đăng xong đã');
  const wake = { reason: '', stopped: {}, errors: {}, floods: {} };
  if (action === 'delete') {
    load().runs = load().runs.filter((x) => x !== r);
  } else if (action === 'pause') {
    if (r.state === 'running') Object.assign(r, { state: 'paused', reason: '' });
  } else if (action === 'resume') {
    if (r.state === 'paused') Object.assign(r, { state: 'running', ...wake });
  } else if (action === 'stop') {
    // Giữ lại những nhóm đã đăng, bỏ các nhóm chưa tới lượt
    r.targets = r.targets.filter((t) => t.state !== 'waiting');
    if (r.targets.length) Object.assign(r, { state: 'done', finishedAt: Date.now(), reason: '' });
    else load().runs = load().runs.filter((x) => x !== r);
  } else {
    const again = r.targets.filter((t) => t.state === 'failed' && (!target || t.id === target));
    if (!again.length) return listPostRuns();
    for (const t of again) Object.assign(t, { state: 'waiting', error: '', after: 0 });
    Object.assign(r, { state: 'running', ...wake });
  }
  save();
  tick();
  return listPostRuns();
}

/** Đăng thử vào Tin đã lưu của chính nick đó */
export async function testPost(account: string, raw: Partial<PostScriptItem>, group: string) {
  const self = accountManager.getRuntime(account).telegramUserId;
  if (!self || !online(account)) throw new Error('Nick này chưa kết nối, hãy bật nick rồi thử lại');
  const post = toPost(raw);
  await sendTelegramPost(
    account,
    self,
    { ...post, html: expandSpin(post.html, { html: true }) },
    { groupName: group }
  );
  return true;
}

// ---- Đăng ----

const SAY: Array<[RegExp, string]> = [
  [/CHAT_SEND_(MEDIA|PHOTOS|VIDEOS|DOCS|GIFS)_FORBIDDEN/, 'Nhóm này không cho đăng ảnh, tệp'],
  [/USER_BANNED_IN_CHANNEL/, 'Nick này đang bị chặn đăng trong nhóm'],
  [/CHAT_WRITE_FORBIDDEN|CHAT_SEND_PLAIN_FORBIDDEN/, 'Nhóm này không cho nick đăng bài'],
  [/CHAT_ADMIN_REQUIRED/, 'Chỉ người quản lý mới đăng được ở đây'],
  [/CHANNEL_PRIVATE|CHANNEL_INVALID|CHAT_ID_INVALID/, 'Nick này không còn trong nhóm'],
  [/TOPIC_(CLOSED|DELETED)/, 'Chủ đề này đã đóng hoặc đã xoá'],
  [/SCHEDULE_TOO_MUCH/, 'Nhóm này đã đủ 100 bài hẹn, Telegram không nhận thêm'],
  [/Could not find|không tìm thấy @username/i, 'Nick này không thấy nhóm, có thể đã rời nhóm'],
];
const say = (message: string): string => SAY.find(([re]) => re.test(message))?.[1] || message;
const clock = (ms: number): string =>
  new Date(ms).toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  });

function pauseWith(r: PostRun, reason: string, account: string): void {
  Object.assign(r, { state: 'paused', reason });
  void dispatchPushNotification({
    title: `[${nickName(account)}] Đã dừng đăng bài`,
    body: `${r.name}: ${reason}`,
    fcmTag: `post_run_${r.id}`,
    conversationId: '',
    accountId: account,
    accountNick: nickName(account),
    url: `/composer?run=${encodeURIComponent(r.id)}`,
  }).catch((err) => console.warn('[Đăng bài] Lỗi gửi thông báo:', (err as Error).message));
}

/** Bài hẹn đã lên Telegram thì lấy lại danh sách để lịch trên web có ngay */
async function refreshPlans(r: PostRun): Promise<void> {
  const chats = new Map(
    r.targets
      .filter((t) => t.plan && t.state === 'sent')
      .map((t) => [`${t.account}|${t.chat}`, t] as const)
  );
  for (const t of chats.values()) {
    await fetchNativeScheduledMessages(t.account, t.chat, t.title).catch(() => undefined);
    await delay(400);
  }
}

/** Hết nhóm để đăng thì đóng đợt này */
function settle(r: PostRun): void {
  if (r.state !== 'running' || r.outside || r.targets.some((t) => t.state === 'sending')) return;
  const left = r.targets.filter((t) => t.state === 'waiting');
  if (left.some((t) => !r.stopped[t.account])) return;
  if (left.length) {
    const { account } = left[0];
    pauseWith(r, `Còn ${left.length} nhóm chưa đăng. ${r.stopped[account]}`, account);
  } else Object.assign(r, { state: 'done', finishedAt: Date.now() });
  if (r.kind === 'plan') void refreshPlans(r);
}

async function sendOne(r: PostRun, t: PostRunTarget): Promise<void> {
  Object.assign(t, { state: 'sending', at: Date.now(), after: 0 });
  save();
  let rest = 0;
  try {
    if (t.plan && t.plan * 1000 < Date.now() + 15_000)
      throw new Error('Giờ hẹn đã qua, chưa đưa lên Telegram được');
    const post = r.posts[t.post];
    const res = await sendingAs('post', () =>
      sendTelegramPost(
        t.account,
        t.chat,
        {
          html: expandSpin(post.html, { html: true }),
          attachments: post.attachments,
          linkPreview: post.linkPreview,
          silent: post.silent,
          invertMedia: post.invertMedia,
          topMsgId: t.topic,
          scheduleDate: t.plan || null,
          scheduleRepeatPeriod: t.plan ? r.repeatSec || null : null,
        },
        { groupName: t.title }
      )
    );
    Object.assign(t, { state: 'sent', error: '', message: res.messageIds[0] || 0 });
    r.errors[t.account] = 0;
  } catch (err) {
    const why = (err as { telegramError?: TelegramSendError }).telegramError;
    const wait = why?.waitSeconds || 0;
    const message = say(why?.message || (err as Error).message);
    if (why?.code === 'FLOOD_WAIT') {
      const floods = (r.floods[t.account] = (r.floods[t.account] || 0) + 1);
      t.state = 'waiting';
      rest = wait + 5;
      if (wait > MAX_FLOOD_SEC || floods > MAX_FLOODS)
        r.stopped[t.account] =
          `Telegram bắt nick ${nickName(t.account)} nghỉ tới ${clock(Date.now() + wait * 1000)}.`;
    } else if (why?.code === 'SLOW_MODE' && wait <= MAX_SLOW_SEC && !t.error) {
      // Nhóm bắt chờ giữa hai tin: quay lại nhóm này sau, một lần thôi
      Object.assign(t, {
        state: 'waiting',
        error: `Nhóm bắt chờ, sẽ đăng lúc ${clock(Date.now() + (wait + 2) * 1000)}`,
        after: Date.now() + (wait + 2) * postRunTiming.secondMs,
      });
    } else {
      Object.assign(t, { state: 'failed', error: message });
      const n = (r.errors[t.account] = (r.errors[t.account] || 0) + 1);
      if (why?.code === 'PEER_FLOOD' || n >= MAX_ERRORS)
        r.stopped[t.account] =
          why?.code === 'PEER_FLOOD'
            ? `Telegram đang hạn chế nick ${nickName(t.account)}.`
            : `Nick ${nickName(t.account)} lỗi ${MAX_ERRORS} nhóm liên tiếp. Lỗi cuối: ${message}`;
    }
  }
  t.at = Date.now();
  const gap = t.plan ? PLAN_GAP_SEC : r.minSec + Math.random() * (r.maxSec - r.minSec);
  load().nextAt[t.account] = t.at + Math.round(Math.max(rest, gap) * postRunTiming.secondMs);
  settle(r);
  save();
}

function tick(): void {
  if (!timer) return;
  const now = Date.now();
  const s = load();
  const running = s.runs.filter((r) => r.state === 'running' && !r.outside);
  if (!running.length) return;
  let dirty = false;
  for (const r of running) {
    for (const { account } of r.targets) {
      if (r.stopped[account] || localVault.getById(account)) continue;
      r.stopped[account] = 'Nick này không còn trong SUPER SONAI.';
      dirty = true;
    }
    if (dirty) settle(r);
  }
  const ready = (r: PostRun, account: string): PostRunTarget | undefined =>
    r.stopped[account]
      ? undefined
      : r.targets.find((t) => t.account === account && t.state === 'waiting' && t.after <= now);
  for (const account of new Set(running.flatMap((r) => r.targets.map((t) => t.account)))) {
    if (busy.has(account) || (s.nextAt[account] || 0) > now || !online(account)) continue;
    const r = running.find((x) => x.state === 'running' && ready(x, account));
    if (!r) continue;
    busy.add(account);
    void sendOne(r, ready(r, account)!)
      .catch((err) => console.warn('[Đăng bài] Lỗi:', (err as Error).message))
      .finally(() => busy.delete(account));
  }
  if (dirty) save();
}

export function startPostRuns(): void {
  if (timer) return;
  let cut = false;
  for (const r of load().runs) {
    // Tắt giữa lúc đang đăng thì không rõ đã lên chưa, để người dùng tự quyết đăng lại
    for (const t of r.targets) {
      if (t.state !== 'sending') continue;
      Object.assign(t, {
        state: 'failed',
        error: 'Điện thoại tắt lúc đang đăng, có thể đã lên rồi',
      });
      cut = true;
    }
    if (r.outside) {
      r.outside = false;
      if (count(r, 'waiting'))
        Object.assign(r, {
          state: 'paused',
          reason: 'Điện thoại khởi động lại giữa chừng. Bấm Đăng tiếp để đăng nốt.',
        });
      cut = true;
    }
    settle(r);
  }
  if (cut) save();
  timer = setInterval(tick, postRunTiming.tickMs);
}
export function stopPostRuns(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Lịch lặp tới giờ: ghi lại từng nhóm để hiện chung chỗ với các đợt khác */
export function trackCampaign(input: {
  campaign: string;
  name: string;
  post: Partial<PostScriptItem>;
  targets: Array<{
    accountId: string;
    chatId: string;
    chatTitle: string;
    topMsgId?: number | null;
    topicTitle?: string | null;
  }>;
  minSec: number;
  maxSec: number;
}) {
  const run: PostRun = {
    id: crypto.randomUUID(),
    name: input.name,
    kind: 'campaign',
    campaign: input.campaign,
    posts: [
      {
        id: 'one',
        label: '',
        html: '',
        attachments: [],
        linkPreview: true,
        silent: false,
        invertMedia: false,
        ...input.post,
      },
    ],
    targets: input.targets.map((t, i) =>
      newTarget(
        {
          account: t.accountId,
          chat: t.chatId,
          title: t.chatTitle,
          topic: t.topMsgId ?? null,
          topicTitle: t.topicTitle || '',
        },
        i
      )
    ),
    minSec: input.minSec,
    maxSec: input.maxSec,
    repeatSec: 0,
    state: 'running',
    reason: '',
    outside: true,
    createdAt: Date.now(),
    finishedAt: 0,
    stopped: {},
    errors: {},
    floods: {},
  };
  const put = (i: number, patch: Partial<PostRunTarget>): void => {
    Object.assign(run.targets[i] || {}, { at: Date.now(), ...patch });
    save();
  };
  load().runs = [...load().runs, run];
  save();
  return {
    sending: (i: number) => put(i, { state: 'sending' }),
    sent: (i: number, message = 0) => put(i, { state: 'sent', message }),
    failed: (i: number, error: string) => put(i, { state: 'failed', error: say(error) }),
    finish: (): void => {
      const left = count(run, 'waiting') + count(run, 'sending');
      for (const t of run.targets) if (t.state === 'sending') t.state = 'waiting';
      Object.assign(run, {
        outside: false,
        finishedAt: Date.now(),
        state: left ? 'paused' : 'done',
        reason: left ? 'Đợt này bị ngắt giữa chừng. Bấm Đăng tiếp để đăng nốt.' : '',
      });
      save();
    },
  };
}
