import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { findLast, lastOwn } from '../inbox/readState';
import { restoreCall, type ZaloMessage } from './zaloMessage';

/**
 * Tin nhắn Zalo lưu trên điện thoại, mã hóa, mỗi cuộc trò chuyện một tệp.
 * Zalo Web chỉ trả về tin gần đây nên SUPER SONAI phải tự giữ.
 */
export interface ZaloThread {
  id: string;
  name: string;
  avatar: string;
  /** Nhóm chưa đặt ảnh: ảnh vài thành viên để ghép */
  faces?: string[];
  /** Tin của người khác sau mốc này là chưa đọc */
  readTs: number;
  /** Người kia đã xem tới mốc này */
  otherReadTs: number;
  /** Nhóm: ai đã xem tới giờ nào, chỉ giữ người đã xem tin cuối mình gửi */
  seen?: Record<string, number>;
  /** Mở từ danh bạ khi chưa có tin nào */
  openedAt: number;
  messages: ZaloMessage[];
  pinned?: boolean;
  /** Ẩn trò chuyện như trong app Zalo */
  hidden?: boolean;
  /** Tắt thông báo tới lúc này, -1 = tới khi bật lại */
  mutedUntil?: number;
  blocked?: boolean;
  /** Tự tay đánh dấu chưa đọc */
  marked?: boolean;
  /** Vừa kết bạn lúc này, trong khi SUPER SONAI đang chạy */
  friendAt?: number;
  /** Đã xóa cuộc trò chuyện: tin tới mốc này không nhận lại nữa */
  clearedTs?: number;
  /** Mã các tin đã xóa, vì mỗi lần nối lại Zalo gửi lại tin gần đây */
  gone?: string[];
}

const ROOT = path.join(env.dataDir, 'zalo-chat');
const KEEP = 300;
/** Kéo tin cũ lên thì bộ nhớ được giữ nhiều hơn trên đĩa, nhưng không quá mức này */
const MAX_IN_MEMORY = 1_500;
const MAX_GONE = 500;
const WRITE_DELAY_MS = 2_000;

const cache = new Map<string, Map<string, ZaloThread>>();
const dirty = new Map<string, { account: string; chat: string }>();
let timer: NodeJS.Timeout | null = null;

function dirOf(account: string): string {
  if (!/^[\w-]+$/.test(account)) throw new Error('Mã nick không hợp lệ');
  return path.join(ROOT, account);
}

export function threadsOf(account: string): Map<string, ZaloThread> {
  const known = cache.get(account);
  if (known) return known;
  const dir = dirOf(account);
  const threads = new Map<string, ZaloThread>();
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!name.endsWith('.enc')) continue;
    try {
      const blob = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as EncryptedBlob;
      const thread = decryptJson<ZaloThread>(blob);
      thread.messages.forEach(restoreCall);
      threads.set(thread.id, thread);
    } catch (err) {
      console.warn(`[zalo] Không đọc được tệp tin nhắn ${name}:`, (err as Error).message);
    }
  }
  cache.set(account, threads);
  return threads;
}

export function getThread(account: string, chat: string): ZaloThread {
  const threads = threadsOf(account);
  let thread = threads.get(chat);
  if (!thread) {
    thread = { id: chat, name: '', avatar: '', readTs: 0, otherReadTs: 0, openedAt: 0, messages: [] };
    threads.set(chat, thread);
  }
  return thread;
}

/** Ghi trễ một chút để nhiều tin liền nhau chỉ ghi một lần */
export function touchThread(account: string, chat: string): void {
  dirty.set(`${account}|${chat}`, { account, chat });
  timer ??= setTimeout(flushZaloThreads, WRITE_DELAY_MS);
}

export function flushZaloThreads(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  for (const { account, chat } of dirty.values()) {
    const thread = cache.get(account)?.get(chat);
    if (!thread) continue;
    const dir = dirOf(account);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${chat}.enc`);
    const body = JSON.stringify(encryptJson({ ...thread, messages: thread.messages.slice(-KEEP) }));
    fs.writeFileSync(`${file}.tmp`, body, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
  dirty.clear();
}

export function forgetThreads(account: string): void {
  for (const key of [...dirty.keys()]) if (key.startsWith(`${account}|`)) dirty.delete(key);
  cache.delete(account);
  fs.rmSync(dirOf(account), { recursive: true, force: true });
}

const ECHO_MS = 60_000;
/** Zalo báo lại trước cả khi lệnh gửi trả lời */
const EARLY_ECHO_MS = 5_000;

/** Mã tin lúc gửi và lúc Zalo báo lại có thể lệch nhau, khi đó so nội dung */
function findTwin(list: ZaloMessage[], m: ZaloMessage): number {
  const within = m.raw ? ECHO_MS : EARLY_ECHO_MS;
  for (let i = list.length - 1; i >= 0; i--) {
    const x = list[i];
    const twin = x.mine && !x.raw === Boolean(m.raw) && x.kind === m.kind && x.text === m.text;
    if (twin && Math.abs(x.ts - m.ts) < within) return i;
  }
  return -1;
}

/** Đồng hồ điện thoại và của Zalo có thể lệch nhau */
const CLOCK_GAP_MS = 5_000;
const CALL_LATE_MS = 15_000;

/** Tin cuộc gọi Zalo báo về có phải của cuộc gọi mình tự ghi không. Dòng tự ghi lấy giờ lúc tắt máy. */
function isSameCall(own: ZaloMessage, theirs: ZaloMessage): boolean {
  const [a, b] = [own.call?.result, theirs.call?.result];
  return (
    own.mine === theirs.mine &&
    own.call?.video === theirs.call?.video &&
    // Một bên nói đã nghe, một bên nói chưa thì là hai cuộc khác nhau
    (!a || !b || (a === 'answered') === (b === 'answered')) &&
    theirs.ts >= (own.callAt || own.ts) - CLOCK_GAP_MS &&
    theirs.ts <= own.ts + CALL_LATE_MS
  );
}
const nearest = (list: ZaloMessage[], ts: number): ZaloMessage | undefined =>
  list.reduce<ZaloMessage | undefined>(
    (best, x) => (!best || Math.abs(x.ts - ts) <= Math.abs(best.ts - ts) ? x : best),
    undefined
  );

/** Mỗi cuộc gọi chỉ một dòng: phần gốc lấy của Zalo, kết quả và thời lượng lấy của mình */
function joinCall(thread: ZaloThread, m: ZaloMessage): boolean {
  if (!m.call || m.call.group) return false;
  const list = thread.messages;
  const twin = m.raw
    ? nearest(
        list.filter((x) => x.callRef && !x.raw && isSameCall(x, m)),
        m.ts
      )
    : nearest(
        list.filter((x) => x.call && !x.call.group && x.raw && !x.callRef && isSameCall(m, x)),
        m.ts
      );
  if (!twin) return false;
  const [own, theirs] = m.raw ? [twin, m] : [m, twin];
  const known = own.call?.result ? own : theirs;
  list[list.indexOf(twin)] = {
    ...theirs,
    ts: twin.ts,
    call: known.call,
    text: known.text,
    kind: own.kind,
    callRef: own.callRef,
    callAt: own.callAt,
  };
  return true;
}

/**
 * Thêm tin, trả về false nếu tin đã có đủ. Tin mình vừa gửi được ghi tạm trước,
 * khi Zalo báo lại thì bản đầy đủ thay vào chỗ đó.
 */
export function putMessage(thread: ZaloThread, m: ZaloMessage): boolean {
  if (m.ts <= (thread.clearedTs || 0) || thread.gone?.includes(m.id)) return false;
  const list = thread.messages;
  let at = list.findIndex((x) => x.id === m.id);
  if (at < 0 && joinCall(thread, m)) return true;
  if (at < 0 && m.mine && !m.call) at = findTwin(list, m);
  if (at >= 0) {
    const old = list[at];
    if (old.raw || !m.raw) return false;
    list[at] = { ...m, reactions: old.reactions, deleted: old.deleted };
    return true;
  }
  let i = list.length;
  while (i > 0 && (list[i - 1].ts > m.ts || (list[i - 1].ts === m.ts && list[i - 1].id > m.id))) i--;
  list.splice(i, 0, m);
  if (list.length > MAX_IN_MEMORY) list.splice(0, list.length - KEEP);
  return true;
}

const isNumber = (id: string): boolean => /^\d{10,}$/.test(id);

/**
 * Giờ của tin vừa được xem. Mã Zalo báo có thể là mã khác của cùng tin đó, hoặc của tin không còn lưu ở đây:
 * mã của Zalo tăng dần nên biết được tin nào của mình nằm trước nó.
 */
function seenUpTo(thread: ZaloThread, ids: string[], sentAt: number): number {
  const known = findLast(
    thread.messages,
    (m) => ids.includes(m.id) || ids.includes(m.raw?.cliMsgId || '')
  );
  if (known) return known.ts;
  if (sentAt > 1e12) return sentAt;
  const before = findLast(
    thread.messages,
    (m) =>
      m.mine && isNumber(m.id) && ids.some((id) => isNumber(id) && id.length === m.id.length && id >= m.id)
  );
  return before?.ts || 0;
}

/** Những người này đã xem tin. Trả về false nếu đã biết rồi. */
export function markSeen(thread: ZaloThread, people: string[], ids: string[], sentAt = 0): boolean {
  const ts = people.length > 0 ? seenUpTo(thread, ids, sentAt) : 0;
  if (!ts) return false;
  const further = ts > thread.otherReadTs;
  if (further) thread.otherReadTs = ts;
  const own = lastOwn(thread.messages);
  if (thread.id.startsWith('u') || !own || ts < own.ts) return further;
  const kept = Object.entries(thread.seen || {}).filter(([, at]) => at >= own.ts);
  const fresh = people.filter((p) => !kept.some(([uid]) => uid === p));
  if (fresh.length === 0) return further;
  thread.seen = Object.fromEntries([...kept, ...fresh.map((p) => [p, ts] as const)]);
  return true;
}

/** Bỏ một tin và không nhận lại nó nữa */
export function dropMessage(thread: ZaloThread, m: ZaloMessage): void {
  thread.messages = thread.messages.filter((x) => x !== m);
  thread.gone = [...(thread.gone || []), m.id].slice(-MAX_GONE);
}

export function clearThread(thread: ZaloThread): void {
  thread.clearedTs = Math.max(thread.clearedTs || 0, thread.messages.at(-1)?.ts || 0);
  thread.messages = [];
  thread.gone = [];
  thread.openedAt = 0;
  thread.marked = false;
}

export const isMuted = (t: ZaloThread): boolean => t.mutedUntil === -1 || (t.mutedUntil || 0) > Date.now();

export const unreadOf = (t: ZaloThread): number =>
  t.messages.reduce((n, m) => n + (!m.mine && !m.deleted && m.kind !== 'notice' && m.ts > t.readTs ? 1 : 0), 0);
