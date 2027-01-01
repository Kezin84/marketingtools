import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { WriteBatch } from 'firebase-admin/firestore';
import { env } from '../config/env';
import {
  getDb,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';

/**
 * Sổ tin Telegram: danh sách trò chuyện, tin gần đây, nhóm của từng nick. Web đọc thẳng ở đây nên
 * Firestore hết lượt vẫn thấy tin mới. Firestore chỉ là bản dự phòng, được chép theo sau.
 */
export type Row = Record<string, unknown>;

export const bookTiming = {
  /** Gom các thay đổi liền nhau rồi mới báo web */
  gather: 250,
  /** Nhóm đông tin: gom lâu hơn, web gọi qua Cloudflare có hạn số lần mỗi ngày */
  gatherGroups: 5_000,
  hold: 25_000,
  /** Chép sang Firestore: tin thường và nhóm */
  copy: 2_000,
  copyGroups: 60_000,
  copyTimeout: 20_000,
  copyRetry: 30_000,
  save: 10_000,
};
const MAX_MESSAGES = 60;
const MAX_CHATS_IN_RAM = 300;
const MAX_NEWS = 500;
const MAX_OWED = 6_000;
const BATCH = 400;
const RECENT = 150;
export const PAGE = 25;

const boot = crypto.randomBytes(6).toString('hex');
let seq = 0;
let ready = false;
/** Đã chép đủ hội thoại cũ từ Firestore, chưa thì lần sau chép tiếp */
let complete = false;

const chats = new Map<string, Row>();
const chatRev = new Map<string, number>();
const dialogs = new Map<string, Map<string, Row>>();
const dialogRev = new Map<string, number>();
const accounts = new Map<string, Row>();
const accountRev = new Map<string, number>();
const messages = new Map<string, Map<string, Row>>();

interface News {
  seq: number;
  conv: string;
  /** Bỏ trống = xóa hết tin, hoặc bỏ hẳn cuộc trò chuyện khi gone */
  id?: string;
  gone?: boolean;
}
const news: News[] = [];
/** Mục đã bỏ gần nhất, web đang ở trước mốc này thì phải tải lại */
let trimmedTo = 0;
/** Phần sửa của tin không có trong sổ, giữ tạm để báo web */
const patches = new Map<string, Row>();

const clean = (data: Row): Row =>
  Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
export const convIdOf = (accountId: string, chatId: string): string => `${accountId}__${chatId}`;

// ---- Báo web ----

const wakers = new Set<() => void>();
let bell: { timer: NodeJS.Timeout; at: number } | null = null;

function ring(wait: number): void {
  const at = Date.now() + wait;
  if (bell && bell.at <= at) return;
  if (bell) clearTimeout(bell.timer);
  const timer = setTimeout(() => {
    bell = null;
    for (const wake of [...wakers]) wake();
  }, wait);
  bell = { timer, at };
}

function addNews(item: Omit<News, 'seq'>): void {
  news.push({ seq: ++seq, ...item });
  if (news.length > MAX_NEWS) trimmedTo = news.shift()?.seq || 0;
}

// ---- Chép sang Firestore ----

interface Owed {
  /** null = xóa */
  data: Row | null;
  due: number;
}
const owed = new Map<string, Owed>();
const copiedAt = new Map<string, number>();
let copyTimer: NodeJS.Timeout | null = null;
let copying: Promise<void> | null = null;

function owe(key: string, data: Row | null, wait = bookTiming.copy): void {
  const before = owed.get(key);
  const due = Math.min(before?.due ?? Infinity, Date.now() + wait);
  owed.set(key, { data: data && before?.data ? { ...before.data, ...data } : data, due });
  if (owed.size > MAX_OWED) {
    // Hết lượt ghi cả ngày: bỏ bớt nội dung tin cũ, lúc mở hội thoại lại tải từ Telegram
    const old = [...owed.keys()].find((k) => k.startsWith('m/')) ?? owed.keys().next().value;
    if (old) owed.delete(old);
  }
  copySoon();
}

function copySoon(): void {
  if (copyTimer || owed.size === 0) return;
  copyTimer = setTimeout(() => {
    copyTimer = null;
    void copy(false).finally(copySoon);
  }, bookTiming.copy);
  copyTimer.unref?.();
}

function writeOne(batch: WriteBatch, key: string, data: Row | null): void {
  const [kind, a, b] = key.split('/');
  const db = getDb();
  const ref =
    kind === 'd'
      ? db.collection('accounts').doc(a).collection('dialogs').doc(b)
      : kind === 'm'
        ? db.collection('conversations').doc(a).collection('messages').doc(b)
        : db.collection('conversations').doc(a);
  if (data) batch.set(ref, data, { merge: true });
  else batch.delete(ref);
}

async function copyRound(all: boolean): Promise<void> {
  if (isFirestoreQuotaExceeded()) return;
  const now = Date.now();
  const items = [...owed].filter(([, o]) => all || o.due <= now).slice(0, BATCH);
  if (items.length === 0) return;
  const batch = getDb().batch();
  for (const [key, o] of items) {
    writeOne(batch, key, o.data);
    owed.delete(key);
    if (key.startsWith('c/')) copiedAt.set(key.slice(2), now);
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      batch.commit(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('quá lâu')), bookTiming.copyTimeout);
      }),
    ]);
  } catch (err) {
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
    else console.warn('[Sổ tin] Chưa chép được sang Firestore:', (err as Error).message);
    // Dữ liệu Firestore không nhận thì thử lại cũng vậy
    if ((err as { code?: number }).code === 3) return;
    for (const [key, o] of items) {
      const newer = owed.get(key);
      if (!newer) owed.set(key, { data: o.data, due: Date.now() + bookTiming.copyRetry });
      else if (newer.data && o.data) newer.data = { ...o.data, ...newer.data };
    }
  } finally {
    clearTimeout(timer);
  }
}

function copy(all: boolean): Promise<void> {
  copying = (copying || Promise.resolve()).then(() => copyRound(all));
  return copying;
}

/** Xóa cả phần tin cũ trong bản dự phòng mà sổ không giữ */
async function purge(convId: string): Promise<void> {
  if (isFirestoreQuotaExceeded()) return;
  try {
    const db = getDb();
    const col = db.collection('conversations').doc(convId).collection('messages');
    const snap = await col.limit(BATCH).get();
    if (snap.empty) return;
    const batch = db.batch();
    for (const d of snap.docs) batch.delete(d.ref);
    await batch.commit();
  } catch (err) {
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
  }
}

// ---- Lưu xuống máy ----

const chatsFile = path.join(env.dataDir, 'telegram-chats.json');
const dialogsFile = path.join(env.dataDir, 'telegram-dialogs.json');
const unsaved = new Set<string>();
let saveTimer: NodeJS.Timeout | null = null;

function saveFile(file: string): void {
  const data =
    file === chatsFile
      ? { ready, complete, chats: Object.fromEntries(chats) }
      : Object.fromEntries([...dialogs].map(([id, rows]) => [id, Object.fromEntries(rows)]));
  try {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn('[Sổ tin] Chưa lưu được xuống máy:', (err as Error).message);
  }
}

function saveNow(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  for (const file of unsaved) saveFile(file);
  unsaved.clear();
}

function saveSoon(file: string): void {
  unsaved.add(file);
  saveTimer ??= setTimeout(saveNow, bookTiming.save);
}

export function loadBook(): void {
  try {
    const saved = JSON.parse(fs.readFileSync(chatsFile, 'utf8')) as {
      ready?: boolean;
      complete?: boolean;
      chats?: Record<string, Row>;
    };
    for (const [id, row] of Object.entries(saved.chats || {})) chats.set(id, row);
    ready = Boolean(saved.ready);
    complete = Boolean(saved.complete);
  } catch {
    // Lần đầu chưa có sổ
  }
  try {
    const saved = JSON.parse(fs.readFileSync(dialogsFile, 'utf8')) as Record<
      string,
      Record<string, Row>
    >;
    for (const [id, rows] of Object.entries(saved)) dialogs.set(id, new Map(Object.entries(rows)));
  } catch {
    // Chưa có
  }
}

/** Trước khi tắt: lưu xuống máy và chép nốt phần còn nợ */
export async function closeBook(): Promise<void> {
  saveNow();
  if (copyTimer) clearTimeout(copyTimer);
  copyTimer = null;
  await Promise.race([copy(true), new Promise((r) => setTimeout(r, 4_000))]);
}

// ---- Danh sách trò chuyện ----

export const getChat = (convId: string): Row | undefined => chats.get(convId);
export const allChats = (): Row[] => [...chats.values()];
export const isBookReady = (): boolean => ready;
export const isBookComplete = (): boolean => complete;

export interface PutOptions {
  /** Cộng thêm vào số chưa đọc */
  add?: number;
  /** Đang lập sổ: khỏi chép ngược sang Firestore */
  local?: boolean;
}

/** Ghi một cuộc trò chuyện, chưa có thì tạo */
export function putChat(convId: string, data: Row, { add, local }: PutOptions = {}): void {
  const before = chats.get(convId);
  const patch = clean(data);
  if (add !== undefined) patch.unreadCount = Number(before?.unreadCount || 0) + add;
  chats.set(convId, { ...before, ...patch, id: convId });
  chatRev.set(convId, ++seq);
  saveSoon(chatsFile);
  const crowd = add !== undefined && (patch.category ?? before?.category) === 'group';
  ring(crowd ? bookTiming.gatherGroups : bookTiming.gather);
  if (local) return;
  const wait = crowd
    ? (copiedAt.get(convId) || 0) + bookTiming.copyGroups - Date.now()
    : bookTiming.copy;
  owe(`c/${convId}`, patch, Math.max(bookTiming.copy, wait));
}

/** Chỉ sửa cuộc đã có, không tạo hội thoại rỗng */
export function editChat(convId: string, data: Row): void {
  if (chats.has(convId)) putChat(convId, data);
}

export function dropChat(convId: string): void {
  chats.delete(convId);
  chatRev.delete(convId);
  copiedAt.delete(convId);
  forgetMessages(convId);
  addNews({ conv: convId, gone: true });
  ring(bookTiming.gather);
  saveSoon(chatsFile);
  owe(`c/${convId}`, null);
  void purge(convId);
}

// ---- Tin nhắn ----

function shelfOf(convId: string): Map<string, Row> {
  const shelf = messages.get(convId) || new Map<string, Row>();
  // Đưa về cuối để cuộc lâu không đụng tới bị bỏ trước
  messages.delete(convId);
  messages.set(convId, shelf);
  if (messages.size > MAX_CHATS_IN_RAM) {
    const oldest = messages.keys().next().value;
    if (oldest) messages.delete(oldest);
    if (oldest) whole.delete(oldest);
  }
  return shelf;
}

/** Cuộc có tin gần đây liền mạch. Tin nhóm thường không được giữ nội dung nên tới là đứt mạch */
const whole = new Set<string>();
export const noteWhole = (convId: string): void => void (messages.has(convId) && whole.add(convId));
export const noteGap = (convId: string): void => void whole.delete(convId);

const timeOf = (m: Row): number => Number(m.createdAt || 0);

/** quiet = tin cũ vừa tải từ Telegram, web tự nhận qua câu trả lời nên khỏi báo */
export function putMessage(convId: string, id: number | string, data: Row, quiet = false): void {
  const key = String(id);
  const shelf = shelfOf(convId);
  const before = shelf.get(key);
  const patch = clean(data);
  const next = { ...before, ...patch };
  if (before && JSON.stringify(before) === JSON.stringify(next)) return;
  // Chỉ sửa một phần (cảm xúc, lượt xem) của tin mà sổ không giữ
  const partial = !before && patch.createdAt === undefined;
  if (!partial) {
    shelf.set(key, next);
    if (shelf.size > MAX_MESSAGES) {
      const oldest = [...shelf].reduce((a, b) => (timeOf(a[1]) <= timeOf(b[1]) ? a : b));
      shelf.delete(oldest[0]);
    }
  }
  if (!quiet) {
    if (partial) patches.set(`${convId}/${key}`, patch);
    addNews({ conv: convId, id: key });
    ring(bookTiming.gather);
  }
  owe(`m/${convId}/${key}`, patch);
}
export function dropMessages(convId: string, ids: number[]): void {
  const shelf = messages.get(convId);
  for (const id of ids) {
    shelf?.delete(String(id));
    addNews({ conv: convId, id: String(id), gone: true });
    owe(`m/${convId}/${id}`, null);
  }
  ring(bookTiming.gather);
}

function forgetMessages(convId: string): void {
  messages.delete(convId);
  whole.delete(convId);
  for (const key of owed.keys()) if (key.startsWith(`m/${convId}/`)) owed.delete(key);
}

export function clearChat(convId: string): void {
  forgetMessages(convId);
  addNews({ conv: convId });
  editChat(convId, { lastMessageText: '', unreadCount: 0, updatedAt: Date.now() });
  ring(bookTiming.gather);
  void purge(convId);
}

/** Các tin gần đây, sổ không giữ liền mạch thì trả rỗng để web tải từ Telegram */
export function latestMessages(convId: string): Row[] {
  if (!whole.has(convId)) return [];
  return [...(messages.get(convId)?.values() || [])]
    .sort((a, b) => timeOf(a) - timeOf(b))
    .slice(-PAGE);
}

// ---- Nhóm và người của từng nick ----

export const getDialogs = (accountId: string): Row[] | undefined => {
  const rows = dialogs.get(accountId);
  return rows && [...rows.values()];
};

/** Chép sẵn cả danh sách của một nick, phần đã sửa trong lúc chép thì giữ bản mới */
export function fillDialogs(accountId: string, rows: Row[]): void {
  dialogs.set(accountId, new Map(rows.map((r) => [String(r.id), r])));
  dialogRev.set(accountId, ++seq);
  saveSoon(dialogsFile);
}

export function putDialog(accountId: string, chatId: string, data: Row): void {
  const patch = clean(data);
  const rows = dialogs.get(accountId);
  const before = rows?.get(chatId);
  // Chưa đồng bộ mục này thì không tạo dòng thiếu tên
  if (rows && (before || patch.title)) {
    rows.set(chatId, { ...before, ...patch, id: chatId });
    dialogRev.set(accountId, ++seq);
    saveSoon(dialogsFile);
    ring(bookTiming.gatherGroups);
  }
  if (!before && rows && !patch.title) return;
  owe(`d/${accountId}/${chatId}`, patch);
}

export function dropDialog(accountId: string, chatId: string): void {
  if (dialogs.get(accountId)?.delete(chatId)) {
    dialogRev.set(accountId, ++seq);
    saveSoon(dialogsFile);
    ring(bookTiming.gather);
  }
  owe(`d/${accountId}/${chatId}`, null);
}

// ---- Nick ----

/** Phần này accountManager tự ghi Firestore */
export function putAccount(id: string, data: Row): void {
  accounts.set(id, { ...accounts.get(id), ...clean(data), id });
  accountRev.set(id, ++seq);
  ring(bookTiming.gather);
}

export function dropAccount(id: string): void {
  if (!accounts.delete(id)) return;
  accountRev.delete(id);
  accountsGoneAt = ++seq;
  ring(bookTiming.gather);
}
let accountsGoneAt = 0;

// ---- Lập sổ lần đầu ----

/** Chép hội thoại cũ vào sổ, dòng đã có thì chỉ bù phần còn thiếu */
export function fillChats(rows: Array<[string, Row]>, all: boolean): void {
  for (const [id, row] of rows) {
    chats.set(id, { ...row, ...chats.get(id), id });
    chatRev.set(id, ++seq);
  }
  ready = true;
  complete ||= all;
  saveSoon(chatsFile);
  ring(0);
}

// ---- Web hỏi ----

export interface BookList {
  ready: boolean;
  boot: string;
  seq: number;
  chats: Row[];
  accounts?: Row[];
}

const lastAt = (c: Row): number => Number(c.lastMessageAt || 0);

/** Không có nick: 150 cuộc gần nhất, thêm các cuộc ghim và chưa đọc */
export function listChats(accountId = ''): BookList {
  const all = allChats();
  if (accountId) {
    return { ready, boot, seq, chats: all.filter((c) => c.accountId === accountId) };
  }
  const recent = new Set(all.sort((a, b) => lastAt(b) - lastAt(a)).slice(0, RECENT));
  return {
    ready,
    boot,
    seq,
    chats: all.filter((c) => recent.has(c) || c.pinned || Number(c.unreadCount) > 0),
    accounts: [...accounts.values()],
  };
}

// ---- Ai đang nhập ----

/** Không lưu lại, chỉ báo web. id là người đang gõ */
export interface BookTyping {
  conv: string;
  id: string;
  name: string;
  on: boolean;
}
const typing = new Map<string, BookTyping & { seq: number; at: number }>();
const TYPING_GAP = 3_000;
const TYPING_KEEP = 20_000;

export function noteTyping(conv: string, id: string, on: boolean, name = ''): void {
  const now = Date.now();
  for (const [key, t] of typing) if (now - t.at > TYPING_KEEP) typing.delete(key);
  const key = `${conv}/${id}`;
  const last = typing.get(key);
  if (on ? last?.on && last.name === name && now - last.at < TYPING_GAP : !last?.on) return;
  typing.set(key, { conv, id, name: name || last?.name || '', on, seq: ++seq, at: now });
  ring(bookTiming.gather);
}

export interface BookEvents {
  boot: string;
  seq: number;
  /** Web lỡ quá nhiều hoặc điện thoại vừa bật lại: tải lại từ đầu */
  reload: boolean;
  chats: Row[];
  goneChats: string[];
  messages: Array<{ conv: string; put: Row[]; gone: string[]; cleared: boolean }>;
  /** Các nick có danh sách nhóm vừa đổi */
  dialogs: string[];
  accounts: Row[] | null;
  typing: BookTyping[];
}

function eventsSince(since: number): BookEvents {
  const byConv = new Map<string, BookEvents['messages'][number]>();
  const goneChats: string[] = [];
  for (const n of news) {
    if (n.seq <= since) continue;
    if (n.gone && !n.id) {
      if (!chats.has(n.conv)) goneChats.push(n.conv);
      continue;
    }
    const item = byConv.get(n.conv) || { conv: n.conv, put: [], gone: [], cleared: false };
    byConv.set(n.conv, item);
    if (!n.id) {
      item.cleared = true;
      item.put = [];
      item.gone = [];
      continue;
    }
    item.put = item.put.filter((m) => m.id !== n.id);
    const row = messages.get(n.conv)?.get(n.id);
    const patch = patches.get(`${n.conv}/${n.id}`);
    if (n.gone) item.gone.push(n.id);
    else if (row) item.put.push(row);
    else if (patch) item.put.push({ ...patch, id: n.id });
  }
  for (const key of patches.keys()) {
    if (patches.size <= MAX_NEWS) break;
    patches.delete(key);
  }
  const changed = (rev: Map<string, number>): string[] =>
    [...rev].filter(([, at]) => at > since).map(([id]) => id);
  return {
    boot,
    seq,
    reload: trimmedTo > since,
    chats: changed(chatRev).flatMap((id): Row[] => {
      const row = chats.get(id);
      return row ? [row] : [];
    }),
    goneChats,
    messages: [...byConv.values()],
    dialogs: changed(dialogRev),
    accounts:
      changed(accountRev).length > 0 || accountsGoneAt > since ? [...accounts.values()] : null,
    typing: [...typing.values()]
      .filter((t) => t.seq > since)
      .map(({ conv, id, name, on }) => ({ conv, id, name, on })),
  };
}

export function waitForBook(
  since: number,
  clientBoot: string,
  onClose: (fn: () => void) => void
): Promise<BookEvents> {
  if (clientBoot !== boot || since > seq) {
    return Promise.resolve({ ...eventsSince(seq), reload: true });
  }
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      wakers.delete(wake);
      resolve(eventsSince(since));
    };
    // Chuông kêu vì chuyện web đã biết thì chờ tiếp
    const wake = (): void => {
      if (seq > since) done();
    };
    const timer = setTimeout(done, bookTiming.hold);
    onClose(done);
    // Đang gom thì chờ chuông, không thì tin tới giữa hai lượt hỏi phải báo ngay
    if (seq > since && !bell) done();
    else wakers.add(wake);
  });
}
