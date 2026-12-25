import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { env } from '../config/env';
import { dispatchPushNotification, getNotificationSettings } from '../db/firebase';
import { formatExternalPushNotification } from '../utils/notificationFormat';
import {
  extractCookieKeys,
  getPersonalRecord,
  listPersonalRecords,
  updatePersonalRecord,
} from './facebookPersonalStore';
import type { PersonalAccountRecord } from './facebookPersonalStore';
import { resolveUpload, type UploadedFile } from './facebookService';

/**
 * Tin nhắn Messenger của nick cá nhân. Phần nói chuyện với Facebook nằm ở chương trình riêng
 * (thư mục messenger/, biên dịch thành dist/bin/fbmsg), mỗi nick một tiến trình để proxy và dữ liệu tách hẳn nhau.
 */
const BINARY = process.env.FBMSG_PATH || path.join(env.workerRoot, 'dist', 'bin', 'fbmsg');
const ROOT = path.join(env.dataDir, 'fbmsg');
const MAX_FILE_MB = 25;
const MAX_RECENT = 100;

export const inboxTiming = {
  firstStart: 10_000,
  startGap: 4_000,
  ready: 60_000,
  call: 85_000,
  restart: 5_000,
  maxRestart: 5 * 60_000,
  stop: 10_000,
  hold: 25_000,
  /** Gom nhiều thay đổi liền nhau rồi mới báo web một lần */
  settle: 300,
  typingGap: 3_000,
  presence: 8_000,
};

export type InboxPhase = 'starting' | 'connecting' | 'connected' | 'logged_out' | 'error';

export interface InboxState {
  phase: InboxPhase;
  error: string;
  /** Đã nhập mã PIN nên đọc được tin mã hóa cũ */
  history: boolean;
}

export interface InboxMessage {
  id: string;
  ts: number;
  sender: string;
  senderName: string;
  mine: boolean;
  kind: string;
  text: string;
  /** failed = Facebook không nhận */
  status?: string;
  error?: string;
}

type RecentEvent = { seq: number; account: string; chat: string } & (
  | {
      type: 'message';
      accountName: string;
      chatName: string;
      dm: boolean;
      name: string;
      text: string;
      at: number;
    }
  | { type: 'error'; text: string }
);

interface Session {
  id: string;
  child: ChildProcess;
  ready: Promise<{ loggedIn: boolean }>;
  calls: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
  exited: Promise<void>;
  stopping: boolean;
  needPin: boolean;
  startedAt: number;
}

const sessions = new Map<string, Session>();
const states = new Map<string, InboxState>();
const retries = new Map<string, { failures: number; timer: NodeJS.Timeout | null }>();
const busy = new Set<string>();
let callId = 0;

const boot = crypto.randomBytes(6).toString('hex');
const changedAt = new Map<string, { account: string; chat: string; seq: number }>();
const recent: RecentEvent[] = [];
const typing = new Map<
  string,
  { account: string; chat: string; on: boolean; seq: number; at: number }
>();
const waiters = new Set<() => void>();
let seq = 1;
let settleTimer: NodeJS.Timeout | null = null;

interface InboxListener {
  /** Tin riêng người khác vừa gửi tới, không tính nhóm */
  onMessage: (id: string, chat: string, message: InboxMessage) => void;
  onChange: (id: string, chat: string) => void;
}
let listener: InboxListener | null = null;
export function setInboxListener(next: InboxListener | null): void {
  listener = next;
}

function wake(): void {
  settleTimer ??= setTimeout(() => {
    settleTimer = null;
    for (const fn of [...waiters]) fn();
  }, inboxTiming.settle);
}

function bump(account: string, chat = ''): void {
  changedAt.set(`${account}|${chat}`, { account, chat, seq: ++seq });
  wake();
}

function setState(id: string, patch: Partial<InboxState>): void {
  const before = states.get(id) || {
    phase: 'starting',
    error: '',
    history: false,
  };
  const next = { ...before, ...patch };
  states.set(id, next);
  if (
    next.phase !== before.phase ||
    next.error !== before.error ||
    next.history !== before.history
  ) {
    bump(id);
  }
}

const label = (r?: PersonalAccountRecord): string => r?.note || r?.name || 'Facebook';
const dirOf = (id: string): string => {
  if (!/^[\w-]+$/.test(id)) throw new Error('Mã nick không hợp lệ');
  return path.join(ROOT, id);
};

const COOKIE_HELP = 'Hãy lấy lại cookie đầy đủ rồi bấm Cập nhật ở mục Nick cá nhân.';
const REASONS: Array<[RegExp, string]> = [
  [/MISSING_COOKIES/, `Cookie bị thiếu. ${COOKIE_HELP}`],
  [
    /CHECKPOINT|account-suspended/i,
    'Facebook đang khóa tạm nick này (checkpoint). Mở Facebook bằng trình duyệt để xử lý trước.',
  ],
  [
    /CHALLENGE|CONSENT/i,
    'Facebook đang chờ bạn xác nhận gì đó. Mở Facebook bằng trình duyệt để xác nhận trước.',
  ],
  [
    /META_TOKEN_ERROR|cookie-removed|not-logged-in|redirected-to-login|user-id-is-zero|unauthorized/i,
    `Phiên đăng nhập đã hết hạn. ${COOKIE_HELP}`,
  ],
  [
    /RATE_LIMITED/,
    'Facebook đang chặn đăng nhập quá nhiều lần từ mạng này. Chờ ít phút rồi thử lại.',
  ],
  [
    /PIN_EXHAUSTED/,
    'Nhập sai mã PIN quá nhiều lần nên Facebook đã khóa. Đặt lại mã PIN trong app Messenger rồi thử lại.',
  ],
  [
    /INBOX_LOAD_FAILED|inbox-load-failed/,
    'Facebook chưa mở được hộp thư của nick này. Thử lại sau ít phút.',
  ],
  [/proxy|socks/i, 'Không kết nối được qua proxy của nick này.'],
  [/not match cookies/, `Cookie không khớp với nick này. ${COOKIE_HELP}`],
  [
    /transient|connect-error|timeout|no such host|connection refused/i,
    'Mất kết nối tới Facebook, đang tự nối lại.',
  ],
];
function explain(code: string, message: string): string {
  const hit = REASONS.find(([re]) => re.test(code)) || REASONS.find(([re]) => re.test(message));
  return hit ? hit[1] : message;
}

function proxyUrl(r: PersonalAccountRecord): string {
  const p = r.proxy;
  if (!p?.enabled || !p.host || !p.port) return '';
  const auth = p.username
    ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password || '')}@`
    : '';
  return `${p.type}://${auth}${p.host}:${p.port}`;
}

function cookiesOf(r: PersonalAccountRecord): Record<string, string> {
  const keys = extractCookieKeys(r.cookie);
  const missing = ['c_user', 'xs', 'datr'].filter((k) => !keys.includes(k));
  if (missing.length > 0) {
    throw new Error(
      r.cookie
        ? `Cookie của nick này thiếu ${missing.join(', ')} nên chưa đọc được tin nhắn. ${COOKIE_HELP}`
        : `Nick này đăng nhập bằng token, mà tin nhắn cần cookie. ${COOKIE_HELP}`
    );
  }
  return Object.fromEntries(
    r.cookie
      .split(';')
      .map((part) => [
        part.slice(0, part.indexOf('=')).trim(),
        part.slice(part.indexOf('=') + 1).trim(),
      ])
      .filter(([k]) => k)
  );
}

const KIND_LABEL: Record<string, string> = {
  image: '[Ảnh]',
  video: '[Video]',
  audio: '[Tin thoại]',
  file: '[Tệp]',
  sticker: '[Nhãn dán]',
};

function push(
  account: PersonalAccountRecord,
  n: {
    dm: boolean;
    name: string;
    title: string;
    text: string;
    tag: string;
    url: string;
  }
): void {
  const settings = getNotificationSettings();
  // Giống Telegram: tin nhóm thường không kêu điện thoại, chỉ hiện số chưa đọc trên web
  if (!n.dm || !settings.notifyDm) return;
  const nick = label(account);
  const fmt = formatExternalPushNotification(settings.displayFormat, {
    accountId: account.id,
    isPrivate: n.dm,
    isArchived: false,
    accountNick: nick,
    senderName: n.name,
    chatTitle: n.title,
    messageText: n.text,
  });
  void dispatchPushNotification({
    title: `[${nick}] ${n.title}`,
    body: n.text,
    fcmTitle: fmt.title,
    fcmBody: fmt.body,
    fcmEnabled: fmt.enabled && !fmt.muted,
    fcmTag: fmt.groupByChat ? n.tag : `${n.tag}_${Date.now()}`,
    conversationId: '',
    accountId: account.id,
    accountNick: nick,
    url: n.url,
  }).catch((err) => console.warn('[Messenger] Lỗi gửi thông báo:', (err as Error).message));
}

function onIncoming(
  id: string,
  ev: { chat: string; chatName: string; dm: boolean; message: InboxMessage }
): void {
  const account = getPersonalRecord(id);
  if (!account) return;
  const m = ev.message;
  const name = m.senderName || 'Người dùng Facebook';
  const chatName = ev.dm ? name : ev.chatName || 'Nhóm Messenger';
  const text = m.text || KIND_LABEL[m.kind] || '[Tin nhắn]';
  if (ev.dm) {
    onTyping(id, ev.chat, false);
    listener?.onMessage(id, ev.chat, m);
  }
  recent.push({
    type: 'message',
    seq: ++seq,
    account: id,
    chat: ev.chat,
    accountName: label(account),
    chatName,
    dm: ev.dm,
    name,
    text,
    at: m.ts,
  });
  if (recent.length > MAX_RECENT) recent.shift();
  wake();
  push(account, {
    dm: ev.dm,
    name,
    title: chatName,
    text,
    tag: `fbm_${id}_${ev.chat}`,
    url: `/facebook/messages?acc=${encodeURIComponent(id)}&chat=${encodeURIComponent(ev.chat)}`,
  });
}

const PHASES: Record<string, InboxPhase> = {
  CONNECTED: 'connected',
  BAD_CREDENTIALS: 'logged_out',
  LOGGED_OUT: 'logged_out',
  UNKNOWN_ERROR: 'error',
};

/** Đang gõ thì Facebook báo đi báo lại, chỉ chuyển cho web mỗi vài giây một lần */
function onTyping(account: string, chat: string, on: boolean): void {
  const key = `${account}|${chat}`;
  const last = typing.get(key);
  if (on ? last?.on && Date.now() - last.at < inboxTiming.typingGap : !last?.on) return;
  typing.set(key, { account, chat, on, seq: ++seq, at: Date.now() });
  wake();
}

function onEvent(s: Session, ev: Record<string, unknown>): void {
  const id = s.id;
  switch (ev.event) {
    case 'change':
      bump(id, String(ev.chat));
      listener?.onChange(id, String(ev.chat));
      break;
    case 'message':
      onIncoming(id, ev as unknown as Parameters<typeof onIncoming>[1]);
      break;
    case 'typing':
      onTyping(id, String(ev.chat), Number(ev.ms) > 0);
      break;
    case 'error':
      recent.push({
        type: 'error',
        seq: ++seq,
        account: id,
        chat: String(ev.chat),
        text: explain('', String(ev.message)),
      });
      if (recent.length > MAX_RECENT) recent.shift();
      wake();
      break;
    case 'state': {
      if (!ev.state) {
        setState(id, { history: ev.history === true });
        break;
      }
      const phase = PHASES[String(ev.state)] || 'connecting';
      const was = states.get(id)?.phase;
      const code = String(ev.error || '');
      const error =
        phase === 'connected' || (!code && !ev.message)
          ? ''
          : explain(code, String(ev.message || code));
      setState(id, { phase, history: ev.history === true, error });
      const account = getPersonalRecord(id);
      if (phase === 'logged_out' && was !== 'logged_out' && account?.inboxEnabled) {
        push(account, {
          dm: true,
          name: 'SUPER SONAI',
          title: 'Mất kết nối tin nhắn Facebook',
          text: error,
          tag: `fbm_state_${id}`,
          url: `/facebook/messages?acc=${encodeURIComponent(id)}`,
        });
      }
      break;
    }
  }
}

/** Nhật ký của chương trình con: chỉ in dòng lỗi. Trả về lý do nếu đây là lỗi làm chương trình dừng. */
function logLine(id: string, line: string): string {
  try {
    const j = JSON.parse(line) as {
      level?: string;
      message?: string;
      error?: string;
    };
    if (j.level === 'error' || j.level === 'fatal' || j.level === 'panic') {
      const detail = j.error ? `: ${String(j.error).slice(0, 200)}` : '';
      console.warn(`[Messenger ${id}] ${j.message || ''}${detail}`);
    }
    return '';
  } catch {
    return line.slice(0, 300);
  }
}

function startSession(r: PersonalAccountRecord): Session {
  const running = sessions.get(r.id);
  if (running) return running;
  const id = r.id;
  if (!fs.existsSync(BINARY)) {
    throw new Error(
      'Worker trên điện thoại chưa có phần tin nhắn cá nhân. Hãy cài gói cập nhật mới.'
    );
  }
  // tar trên Windows không giữ quyền chạy
  if (process.platform !== 'win32') fs.chmodSync(BINARY, 0o700);
  const dir = dirOf(id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  setState(id, { phase: 'starting', error: '' });
  const child = spawn(BINARY, [], {
    cwd: dir,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      PREFIX: process.env.PREFIX,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP,
      GOMEMLIMIT: '160MiB',
      TELEHUB_FB_DIR: dir,
      TELEHUB_FB_PROXY: proxyUrl(r),
    },
  });

  let markReady: (v: { loggedIn: boolean }) => void = () => {};
  let markFailed: (e: Error) => void = () => {};
  const ready = new Promise<{ loggedIn: boolean }>((resolve, reject) => {
    markReady = resolve;
    markFailed = reject;
  });
  ready.catch(() => {});
  let markExited: () => void = () => {};
  const exited = new Promise<void>((resolve) => (markExited = resolve));
  const s: Session = {
    id,
    child,
    ready,
    calls: new Map(),
    exited,
    stopping: false,
    needPin: false,
    startedAt: Date.now(),
  };
  sessions.set(id, s);
  const readyTimer = setTimeout(() => {
    markFailed(new Error('Phần tin nhắn cá nhân khởi động quá lâu'));
    child.kill('SIGKILL');
  }, inboxTiming.ready);

  let fatal = '';
  readline.createInterface({ input: child.stderr! }).on('line', (line) => {
    fatal ||= logLine(id, line);
  });
  readline.createInterface({ input: child.stdout! }).on('line', (line) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (msg.event === 'ready') {
      clearTimeout(readyTimer);
      markReady({ loggedIn: msg.loggedIn === true });
    } else if (msg.event) {
      onEvent(s, msg);
    } else {
      const call = s.calls.get(Number(msg.id));
      s.calls.delete(Number(msg.id));
      if (typeof msg.error === 'string')
        call?.reject(new Error(explain(String(msg.code || ''), msg.error)));
      else call?.resolve(msg.result ?? null);
    }
  });
  child.stdin!.on('error', () => {});

  let ended = false;
  const onEnd = (reason: string): void => {
    if (ended) return;
    ended = true;
    clearTimeout(readyTimer);
    const error = new Error(`Phần tin nhắn cá nhân vừa dừng (${reason})`);
    markFailed(error);
    for (const call of s.calls.values()) call.reject(error);
    s.calls.clear();
    if (sessions.get(id) === s) sessions.delete(id);
    markExited();
    if (s.stopping) return;
    console.warn(`[Messenger ${id}] Tiến trình dừng: ${reason}`);
    setState(id, { phase: 'error', error: error.message });
    scheduleRestart(id, Date.now() - s.startedAt > inboxTiming.maxRestart);
  };
  child.on('error', (err) => onEnd(err.message));
  child.on('exit', (code, signal) => onEnd(fatal || `mã thoát ${signal || code}`));
  return s;
}

function scheduleRestart(id: string, wasStable: boolean): void {
  if (!getPersonalRecord(id)?.inboxEnabled) return;
  const r = retries.get(id) || { failures: 0, timer: null };
  r.failures = wasStable ? 1 : r.failures + 1;
  if (r.timer) clearTimeout(r.timer);
  const wait = Math.min(inboxTiming.maxRestart, inboxTiming.restart * 2 ** (r.failures - 1));
  r.timer = setTimeout(() => {
    r.timer = null;
    void resume(id);
  }, wait);
  retries.set(id, r);
}

function cancelRestart(id: string): void {
  const r = retries.get(id);
  if (r?.timer) clearTimeout(r.timer);
  retries.delete(id);
}

async function call<T>(
  s: Session,
  method: string,
  params: unknown = {},
  slowMessage = 'Facebook trả lời quá lâu, hãy thử lại'
): Promise<T> {
  await s.ready;
  const id = ++callId;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      s.calls.delete(id);
      reject(new Error(slowMessage));
    }, inboxTiming.call);
    s.calls.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v as T);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    s.child.stdin!.write(`${JSON.stringify({ id, method, params })}\n`);
  });
}

async function stopSession(id: string): Promise<void> {
  cancelRestart(id);
  const s = sessions.get(id);
  if (!s) return;
  s.stopping = true;
  s.child.stdin!.end();
  const killer = setTimeout(() => s.child.kill('SIGKILL'), inboxTiming.stop);
  await s.exited;
  clearTimeout(killer);
}

async function login(r: PersonalAccountRecord): Promise<{ needPin: boolean }> {
  const cookies = cookiesOf(r);
  const s = startSession(r);
  const slow = r.proxy?.enabled
    ? 'Chưa nối được tới Facebook qua proxy của nick này. Kiểm tra lại proxy rồi thử lại.'
    : 'Chưa nối được tới Facebook, hãy thử lại sau ít phút.';
  const res = await call<{ uid: string; needPin: boolean }>(s, 'login', { cookies }, slow);
  s.needPin = res.needPin;
  return { needPin: res.needPin };
}

/** Chạy lại nick đã bật: phiên cũ còn thì dùng tiếp, không thì đăng nhập bằng cookie đang lưu. */
async function resume(id: string): Promise<void> {
  const r = getPersonalRecord(id);
  if (!r?.inboxEnabled || busy.has(id)) return;
  try {
    const s = startSession(r);
    const { loggedIn } = await s.ready;
    if (!loggedIn) await login(r);
  } catch (err) {
    setState(id, { phase: 'error', error: (err as Error).message });
    if (!sessions.has(id) && !retries.get(id)?.timer) scheduleRestart(id, false);
  }
}

async function exclusive<T>(id: string, fn: (r: PersonalAccountRecord) => Promise<T>): Promise<T> {
  const r = getPersonalRecord(id);
  if (!r) throw new Error('Không tìm thấy nick cá nhân này');
  if (busy.has(id)) throw new Error('Nick này đang được xử lý, chờ một chút');
  busy.add(id);
  try {
    return await fn(r);
  } finally {
    busy.delete(id);
  }
}

export function enableInbox(id: string): Promise<{ needPin: boolean }> {
  return exclusive(id, async (r) => {
    cookiesOf(r);
    cancelRestart(id);
    try {
      const res = await login(r);
      updatePersonalRecord(id, { inboxEnabled: true });
      return res;
    } catch (err) {
      if (!r.inboxEnabled) {
        await stopSession(id);
        await wipe(id);
      } else {
        setState(id, { phase: 'error', error: (err as Error).message });
      }
      throw err;
    }
  });
}

export interface PinResult {
  outcome: 'ok' | 'wrong' | 'no-backup' | 'not-ready' | 'failed';
  attemptsLeft: number;
}

/** Mã PIN chỉ chuyển thẳng cho Facebook, không lưu và không tự thử lại vì sai nhiều lần là bị khóa. */
export function submitInboxPin(id: string, pin: string): Promise<PinResult> {
  if (!/^\d{6}$/.test(pin)) throw new Error('Mã PIN phải đúng 6 chữ số');
  return exclusive(id, async (r) => {
    if (!r.inboxEnabled) throw new Error('Hãy bật tin nhắn cho nick này trước');
    const s = sessions.get(id);
    if (!s?.needPin && !(await login(r)).needPin) {
      return {
        outcome: states.get(id)?.history ? 'ok' : 'no-backup',
        attemptsLeft: -1,
      };
    }
    const now = sessions.get(id);
    if (!now) throw new Error('Phần tin nhắn cá nhân vừa dừng, hãy thử lại');
    const res = await call<PinResult>(now, 'pin', { pin });
    if (res.outcome === 'ok' || res.outcome === 'no-backup') now.needPin = false;
    return res;
  });
}

async function wipe(id: string): Promise<void> {
  await fs.promises.rm(dirOf(id), {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
  states.delete(id);
  for (const [key, c] of changedAt) if (c.account === id) changedAt.delete(key);
  for (const [key, t] of typing) if (t.account === id) typing.delete(key);
  bump(id);
}

/** Tắt là xóa luôn tin đã lưu trên điện thoại. Tin trên Facebook không bị ảnh hưởng. */
export function disableInbox(id: string): Promise<void> {
  return exclusive(id, async () => {
    updatePersonalRecord(id, { inboxEnabled: false });
    await stopSession(id);
    await wipe(id);
  });
}

/** Gọi sau khi xóa nick. */
export async function forgetInbox(id: string): Promise<void> {
  await stopSession(id);
  await wipe(id);
}

/** Vừa đổi cookie: đăng nhập lại phần tin nhắn bằng cookie mới. */
export function reloginInbox(id: string): void {
  if (!getPersonalRecord(id)?.inboxEnabled) return;
  void exclusive(id, async (r) => {
    cancelRestart(id);
    await stopSession(id);
    await login(r);
  }).catch((err) => setState(id, { phase: 'error', error: (err as Error).message }));
}

/** Vừa đổi proxy: chạy lại qua đường mới. */
export async function restartInbox(id: string): Promise<void> {
  if (!getPersonalRecord(id)?.inboxEnabled) return;
  await stopSession(id);
  await resume(id);
}

function active(id: string): Session {
  if (!getPersonalRecord(id)?.inboxEnabled) throw new Error('Nick này chưa bật tin nhắn');
  const s = sessions.get(id);
  if (!s) throw new Error(states.get(id)?.error || 'Phần tin nhắn của nick này đang khởi động lại');
  return s;
}

export const inboxReady = (id: string): boolean => states.get(id)?.phase === 'connected';

export const inboxHasHistory = (id: string): boolean => Boolean(states.get(id)?.history);

const isChat = (v: string): boolean => /^![^\s]{1,200}$/.test(v);

export const inboxChats = (id: string): Promise<unknown> => call(active(id), 'chats');

export function inboxMessages(
  id: string,
  chat: string,
  before: number,
  beforeId: string
): Promise<unknown> {
  if (!isChat(chat)) throw new Error('Thiếu cuộc trò chuyện');
  return call(active(id), 'messages', { chat, before, beforeId, limit: 40 });
}

/** Mở cuộc trò chuyện riêng theo UID, kể cả người chưa từng nhắn */
export const inboxOpen = (id: string, user: string): Promise<{ chat: string; name: string }> =>
  call(active(id), 'open', { user });

export async function inboxSend(
  id: string,
  input: { chat: string; text: string; replyTo: string; file?: UploadedFile }
): Promise<unknown> {
  if (!isChat(input.chat)) throw new Error('Thiếu cuộc trò chuyện');
  const s = active(id);
  const { file, ...rest } = input;
  if (!file) return call(s, 'send', rest);
  const { path: filePath, mime } = await resolveUpload(file, MAX_FILE_MB);
  return call(s, 'send', {
    ...rest,
    file: filePath,
    name: file.name || file.filename,
    mime,
  });
}

export const inboxReact = (id: string, message: string, emoji: string): Promise<unknown> =>
  call(active(id), 'react', { message, emoji });

/** all = thu hồi với mọi người, không thì chỉ xóa khỏi SUPER SONAI */
export const inboxRemove = (id: string, message: string, all: boolean): Promise<unknown> =>
  call(active(id), 'remove', { message, all });

export const inboxRead = (id: string, chat: string, seen: boolean): Promise<unknown> =>
  call(active(id), 'read', { chat, seen });

export async function inboxMedia(
  id: string,
  media: string
): Promise<{ path: string; mime: string; name: string }> {
  if (!/^mxc:\/\/(direct|local)\/[\w-]+$/.test(media)) throw new Error('Tệp không hợp lệ');
  const res = await call<{ path: string; mime: string; name: string }>(active(id), 'media', {
    media,
  });
  if (path.dirname(path.resolve(res.path)) !== path.join(dirOf(id), 'media'))
    throw new Error('Tệp không hợp lệ');
  return res;
}

/**
 * Ai đang hoạt động, theo từng nick đang nối. lastSeen = 0 là không rõ.
 * Bản fbmsg cũ chưa có lệnh này, nick lỗi hay chậm thì coi như không biết.
 */
export async function inboxPresence(
  account: string,
  chat: string
): Promise<{ online: Record<string, string[]>; lastSeen: number }> {
  const online: Record<string, string[]> = {};
  let lastSeen = 0;
  const all = [...sessions].filter(([id]) => inboxReady(id));
  await Promise.all(
    all.map(async ([id, s]) => {
      let timer: NodeJS.Timeout | undefined;
      const res = await Promise.race([
        call<{ online: string[]; lastSeen: number }>(s, 'presence', {
          chat: id === account ? chat : '',
        }).catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), inboxTiming.presence);
        }),
      ]);
      clearTimeout(timer);
      if (!res) return;
      online[id] = res.online;
      if (id === account) lastSeen = res.lastSeen;
    })
  );
  return { online, lastSeen };
}

export interface InboxEvents {
  boot: string;
  seq: number;
  states: Record<string, InboxState>;
  /** chat rỗng = trạng thái của nick thay đổi */
  changes: Array<{ account: string; chat: string }>;
  recent: RecentEvent[];
  /** Ai vừa gõ (on) hoặc vừa dừng */
  typing: Array<{ account: string; chat: string; on: boolean }>;
}

function collect(since: number, sameBoot: boolean): InboxEvents {
  const on = listPersonalRecords().filter((r) => r.inboxEnabled);
  return {
    boot,
    seq,
    states: Object.fromEntries(
      on.map((r) => [r.id, states.get(r.id) || { phase: 'starting', error: '', history: false }])
    ),
    changes: sameBoot
      ? [...changedAt.values()]
          .filter((c) => c.seq > since)
          .map(({ account, chat }) => ({ account, chat }))
      : on.map((r) => ({ account: r.id, chat: '' })),
    recent: sameBoot ? recent.filter((e) => e.seq > since) : [],
    typing: sameBoot
      ? [...typing.values()]
          .filter((t) => t.seq > since)
          .map(({ account, chat, on }) => ({ account, chat, on }))
      : [],
  };
}

/** Web gọi và chờ: có tin mới thì trả lời ngay, không có thì trả lời rỗng sau ít giây. */
export async function waitForInboxEvents(
  since: number,
  clientBoot: string,
  onClose: (fn: () => void) => void
): Promise<InboxEvents> {
  const sameBoot = clientBoot === boot;
  const now = collect(since, sameBoot);
  const news = now.changes.length + now.recent.length + now.typing.length;
  if (!sameBoot || news > 0) return now;
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(hold);
      waiters.delete(done);
      resolve();
    };
    const hold = setTimeout(done, inboxTiming.hold);
    waiters.add(done);
    onClose(done);
  });
  return collect(since, true);
}

export function startPersonalInboxes(): void {
  if (!env.allowedAdminEmail) return;
  // Chờ một chút để tiến trình của lần chạy trước kịp tắt hẳn
  const on = listPersonalRecords().filter((r) => r.inboxEnabled);
  on.forEach((r, i) => {
    setTimeout(() => void resume(r.id), inboxTiming.firstStart + i * inboxTiming.startGap);
  });
}

export async function stopPersonalInboxes(): Promise<void> {
  await Promise.all([...sessions.keys()].map(stopSession));
}
