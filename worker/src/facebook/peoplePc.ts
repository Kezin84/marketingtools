import crypto from 'node:crypto';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import { readEncrypted, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import { listPersonalRecords } from './facebookPersonalStore';
import {
  finishFriendCheck,
  finishInvite,
  inviteVeto,
  setPcSeen,
  takeFriendCheck,
  takeInvite,
  type Invite,
  type InviteQueue,
} from './peopleInvites';
import { cleanPerson } from './peopleParse';
import {
  beginScan,
  endScan,
  nameSource,
  scanSink,
  waitingPcScan,
  type PeopleScan,
} from './peopleScans';
import { PersonError } from './peopleWeb';
import { UnsureError } from './personalWeb';

/**
 * Trạm trình duyệt ảo trên máy tính tới lấy việc: quét người, mời kết bạn, xem ai đã đồng ý.
 * Máy tính không đăng nhập Firebase, nên dùng một mã riêng. Mã này chỉ mở được đúng ba việc trên.
 */

type Raw = Record<string, unknown>;
type Task = { id: string; nick: string; at: number } & (
  | { kind: 'scan'; scan: PeopleScan }
  | { kind: 'invite'; q: InviteQueue; item: Invite }
  | { kind: 'check'; q: InviteQueue; uids: string[] }
);

const SEEN_MS = 90_000;
/** Máy tính im lặng quá lâu thì coi như đã tắt giữa chừng */
const LOST_MS = 4 * 60_000;
const keyPath = path.join(env.dataDir, 'facebook-pc-key.enc');
let key = '';
const seen = new Map<string, number>();
const tasks = new Map<string, Task>();
let timer: NodeJS.Timeout | null = null;

const str = (v: unknown, max = 500): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

/** Mã nối máy tính, tạo một lần rồi dùng mãi */
export function pcKey(): string {
  key ||= readEncrypted<{ key: string }>(keyPath)?.key || '';
  if (!key) {
    key = crypto.randomBytes(32).toString('hex');
    writeEncrypted(keyPath, { key });
  }
  return key;
}

const same = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((s) => crypto.createHash('sha256').update(s).digest());
  return crypto.timingSafeEqual(x!, y!);
};

const pcSeen = (uid: string): boolean => Date.now() - (seen.get(uid) || 0) < SEEN_MS;

function close(t: Task, error: Error): void {
  tasks.delete(t.id);
  if (t.kind === 'scan') endScan(t.scan, error.message);
  if (t.kind === 'invite') finishInvite(t.q, t.item, error);
}

function next(body: Raw) {
  const uids = (Array.isArray(body.nicks) ? body.nicks : []).map((x) => str(x, 30)).filter(Boolean);
  const now = Date.now();
  for (const uid of uids) seen.set(uid, now);
  const idle = new Set((Array.isArray(body.idle) ? body.idle : []).map((x) => str(x, 30)));
  const working = new Set([...tasks.values()].map((t) => t.nick));
  const uidOf = new Map(
    listPersonalRecords()
      .filter((r) => idle.has(r.uid) && !working.has(r.id))
      .map((r) => [r.id, r.uid])
  );
  if (!uidOf.size) return null;
  const nicks = new Set(uidOf.keys());
  const id = crypto.randomUUID();
  const base = (nick: string) => ({ id, nickUid: uidOf.get(nick)! });

  const scan = waitingPcScan(nicks);
  if (scan) {
    beginScan(scan);
    tasks.set(id, { id, nick: scan.nick, at: now, kind: 'scan', scan });
    return {
      ...base(scan.nick),
      kind: 'scan',
      what: scan.kind,
      urls: scan.sources.map((s) => s.url),
      wants: scan.wants,
      limit: scan.limit,
    };
  }
  const allow = (q: InviteQueue): boolean => nicks.has(q.nick);
  const got = takeInvite('pc', allow);
  if (got) {
    tasks.set(id, { id, nick: got.q.nick, at: now, kind: 'invite', ...got });
    return { ...base(got.q.nick), kind: 'invite', uid: got.item.uid, url: got.item.url };
  }
  const check = takeFriendCheck('pc', allow);
  if (check) {
    tasks.set(id, { id, nick: check.q.nick, at: now, kind: 'check', ...check });
    return { ...base(check.q.nick), kind: 'check', uids: check.uids };
  }
  return null;
}

const taskOf = (body: Raw): Task => {
  const t = tasks.get(str(body.id, 60));
  if (!t) throw new Error('Việc này không còn nữa');
  t.at = Date.now();
  return t;
};

/** Kết quả từng đợt của việc quét. go = false thì máy tính dừng lại. */
function scanned(body: Raw) {
  const t = taskOf(body);
  if (t.kind !== 'scan') throw new Error('Việc này không phải quét người');
  const sink = scanSink(t.scan);
  const step = str(body.step, 100);
  if (step) sink.step(step);
  for (const n of (Array.isArray(body.notes) ? body.notes : []).slice(0, 10))
    sink.note(str(n, 300));
  sink.hidden(
    (Array.isArray(body.hidden) ? body.hidden : []).map((x) => str(x, 30)).filter(Boolean)
  );
  if (typeof body.source === 'number' && str(body.name))
    nameSource(t.scan, body.source, str(body.name, 80));
  const people = (Array.isArray(body.people) ? body.people : [])
    .slice(0, 1000)
    .flatMap((x) => cleanPerson(x) || []);
  const go = sink.add(people);
  if (body.done === true) {
    tasks.delete(t.id);
    endScan(t.scan, str(body.error, 300));
  }
  return { go };
}

function invited(body: Raw) {
  const t = taskOf(body);
  if (t.kind !== 'invite') throw new Error('Việc này không phải mời kết bạn');
  const uid = str(body.uid, 30);
  if (body.ask === true) return { why: inviteVeto(t.q, t.item, uid) };
  tasks.delete(t.id);
  const error = str(body.error, 300);
  const state = str(body.state, 20);
  if (error) {
    const Kind =
      body.fault === 'person' ? PersonError : body.fault === 'unsure' ? UnsureError : Error;
    finishInvite(t.q, t.item, new Kind(error));
  } else if (state === 'sent' || state === 'friend' || state === 'already') {
    const avatar = str(body.avatar, 1000);
    finishInvite(t.q, t.item, {
      state,
      uid: /^\d{5,20}$/.test(uid) ? uid : '',
      name: str(body.name, 100),
      avatar: avatar.startsWith('https://') ? avatar : '',
      note: str(body.note, 200),
    });
  } else finishInvite(t.q, t.item, new UnsureError('Máy tính không cho biết kết quả'));
  return { why: '' };
}

function checked(body: Raw) {
  const t = taskOf(body);
  if (t.kind !== 'check') throw new Error('Việc này không phải xem bạn mới');
  tasks.delete(t.id);
  const ours = new Set(t.uids);
  finishFriendCheck(
    t.q,
    (Array.isArray(body.uids) ? body.uids : []).map((x) => str(x, 30)).filter((x) => ours.has(x))
  );
  return null;
}

/** Gắn TRƯỚC requireFirebaseAuth, tự kiểm tra mã riêng */
export function createPeoplePcRouter(): Router {
  const router = Router();
  router.use((req, res, next) => {
    const given = req.header('x-pc-key') || '';
    if (!env.allowedAdminEmail || !given || !same(given, pcKey())) {
      res.status(401).json({ ok: false, error: 'Mã nối máy tính không đúng' });
      return;
    }
    next();
  });
  router.use(express.json({ limit: '2mb' }));
  const handle =
    (fn: (body: Raw) => unknown) =>
    (req: Request, res: Response): void => {
      try {
        res.json({ ok: true, result: fn((req.body || {}) as Raw) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };
  router.post('/next', handle(next));
  router.post('/scanned', handle(scanned));
  router.post('/invited', handle(invited));
  router.post('/checked', handle(checked));
  return router;
}

export function startPeoplePc(): void {
  if (timer) return;
  setPcSeen(pcSeen);
  timer = setInterval(() => {
    for (const t of [...tasks.values()]) {
      if (Date.now() - t.at < LOST_MS) continue;
      close(
        t,
        t.kind === 'invite'
          ? new UnsureError('Máy tính tắt giữa chừng, không rõ đã mời chưa')
          : new Error('Máy tính ngừng trả lời giữa chừng')
      );
    }
  }, 15_000);
}

export function stopPeoplePc(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
