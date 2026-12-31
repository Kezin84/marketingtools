import crypto from 'node:crypto';
import path from 'node:path';
import { readEncrypted, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { NICK_TROUBLE } from './commentRuns';
import { getPersonalRecord, listPersonalRecords } from './facebookPersonalStore';
import { isNickBusy } from './personalComments';
import { UnsureError } from './personalWeb';
import { PersonError, readNewFriends, sendInvite, type InviteResult } from './peopleWeb';

/**
 * Hàng chờ mời kết bạn của từng nick: mỗi lần một người, cách nhau một khoảng ngẫu nhiên, trong khung giờ,
 * có thể giới hạn số người mỗi ngày. Nick chạy bằng Trình duyệt ảo thì máy tính tới lấy việc, xem peoplePc.ts.
 */

export type InviteWay = 'phone' | 'pc';
/** skipped = không mời: đã là bạn, đã mời từ trước, hoặc người này không nhận */
type InviteState = 'waiting' | 'sending' | 'sent' | 'friend' | 'skipped' | 'failed';

export interface Invite {
  id: string;
  /** Rỗng khi người dùng chỉ đưa tên người dùng, mở trang cá nhân ra mới biết */
  uid: string;
  url: string;
  name: string;
  avatar: string;
  /** Lấy từ đâu: tên lần quét, danh sách tự dán... */
  source: string;
  state: InviteState;
  error: string;
  /** Gửi lại có thể được */
  retry: boolean;
  at: number;
}

export interface InviteRules {
  way: InviteWay;
  minMin: number;
  maxMin: number;
  /** Phút trong ngày, giờ Việt Nam */
  from: number;
  to: number;
  limitOn: boolean;
  limit: number;
  /** Mỗi tuần tự thêm vài người */
  grow: boolean;
}
export interface InviteQueue extends InviteRules {
  nick: string;
  growAt: number;
  paused: boolean;
  /** Vì sao tự dừng, rỗng = người dùng tự bấm */
  pauseReason: string;
  nextAt: number;
  errors: number;
  /** Giờ các lời mời đã gửi gần đây */
  sentAt: number[];
  /** Lần tới xem ai đã đồng ý */
  checkAt: number;
  items: Invite[];
}
interface Book {
  queues: InviteQueue[];
  /** Ai đã được nick nào mời, giữ lâu hơn hàng chờ để không mời trùng */
  known: Record<string, { nick: string; at: number }>;
}
export type InviteAction = 'pause' | 'resume' | 'retry' | 'clear' | 'check';

const MIN_GAP = 2;
const MAX_GAP = 24 * 60;
const MAX_LIMIT = 200;
const MAX_WAITING = 2000;
const MAX_FINISHED = 1000;
const MAX_KNOWN = 20_000;
const MAX_ERRORS = 3;
const GROW_STEP = 2;
const GROW_TOP = 20;
const DAY = 24 * 60 * 60_000;
const VN = 7 * 60 * 60_000;
/** Quá lâu mà chưa đồng ý thì thôi không hỏi nữa */
const WATCH_DAYS = 30;
const DEFAULTS: InviteRules = {
  way: 'phone',
  minMin: 10,
  maxMin: 30,
  from: 8 * 60,
  to: 21 * 60,
  limitOn: true,
  limit: 10,
  grow: false,
};
/** Facebook báo nick làm quá nhiều, dù không dùng mã lỗi tạm chặn quen thuộc */
const TOO_MUCH =
  /giới hạn|quá nhanh|quá nhiều|tính năng này|limit|too (?:many|fast)|temporar|feature right now/i;

export const inviteTiming = { tickMs: 5_000, minuteMs: 60_000, now: (): number => Date.now() };

const filePath = path.join(env.dataDir, 'facebook-invites.enc');
let book: Book | null = null;
let timer: NodeJS.Timeout | null = null;
const busy = new Set<string>();
/** Đổi mỗi khi có thay đổi, web gửi lại số này thì khỏi trả cả danh sách */
let rev = Date.now();
export const inviteRev = (): number => rev;

const load = (): Book => (book ??= readEncrypted<Book>(filePath) || { queues: [], known: {} });
const isOpen = (i: Invite): boolean => i.state === 'waiting' || i.state === 'sending';

function save(): void {
  const b = load();
  for (const q of b.queues) {
    const done = q.items.filter((i) => !isOpen(i));
    if (done.length <= MAX_FINISHED) continue;
    const old = new Set(done.sort((x, y) => x.at - y.at).slice(0, done.length - MAX_FINISHED));
    q.items = q.items.filter((i) => !old.has(i));
  }
  const keys = Object.keys(b.known);
  if (keys.length > MAX_KNOWN) {
    keys.sort((x, y) => b.known[x]!.at - b.known[y]!.at);
    for (const k of keys.slice(0, keys.length - MAX_KNOWN)) delete b.known[k];
  }
  writeEncrypted(filePath, b);
  rev++;
}

// ---- Giờ giấc ----

const dayStart = (ts: number): number => Math.floor((ts + VN) / DAY) * DAY - VN;
const minuteOfDay = (ts: number): number => Math.floor(((ts + VN) % DAY) / 60_000);
const inHours = (q: InviteRules, ts: number): boolean => {
  const m = minuteOfDay(ts);
  return m >= q.from && m < q.to;
};
const sentToday = (q: InviteQueue): number => {
  const from = dayStart(inviteTiming.now());
  return q.sentAt.filter((t) => t >= from).length;
};
/** 0 = không giới hạn */
export function limitToday(q: InviteQueue): number {
  if (!q.limitOn) return 0;
  if (!q.grow || !q.growAt || q.limit >= GROW_TOP) return q.limit;
  const weeks = Math.floor((inviteTiming.now() - q.growAt) / (7 * DAY));
  return Math.min(GROW_TOP, q.limit + Math.max(0, weeks) * GROW_STEP);
}
const gap = (min: number, max: number): number =>
  Math.round((min + Math.random() * (max - min)) * inviteTiming.minuteMs);

// ---- Người trùng ----

const keysOf = (p: Pick<Invite, 'uid' | 'url'>): string[] => {
  const slug = /facebook\.com\/([\w.]+)$/.exec(p.url)?.[1]?.toLowerCase();
  return [...(p.uid ? [p.uid] : []), ...(slug && slug !== 'profile.php' ? [`u:${slug}`] : [])];
};
const nickName = (id: string): string => {
  const r = getPersonalRecord(id);
  return r?.note || r?.name || 'Facebook';
};

/** Người này đang ở hàng chờ hoặc đã được mời bởi nick nào */
function ownerOf(p: Pick<Invite, 'uid' | 'url'>, except = ''): string {
  const keys = keysOf(p);
  const b = load();
  for (const q of b.queues) {
    const hit = q.items.some(
      (i) =>
        i.id !== except &&
        (isOpen(i) || i.state === 'sent' || i.state === 'friend') &&
        keysOf(i).some((k) => keys.includes(k))
    );
    if (hit) return q.nick;
  }
  for (const k of keys) if (b.known[k]) return b.known[k]!.nick;
  return '';
}

/** Người trong danh sách quét đang ở bước nào, theo mã người */
export function inviteStates(
  uids: Set<string>
): Record<string, { state: InviteState; nick: string }> {
  const out: Record<string, { state: InviteState; nick: string }> = {};
  const b = load();
  for (const uid of uids) if (b.known[uid]) out[uid] = { state: 'sent', nick: b.known[uid]!.nick };
  for (const q of b.queues) {
    for (const i of q.items)
      if (i.uid && uids.has(i.uid)) out[i.uid] = { state: i.state, nick: q.nick };
  }
  return out;
}

// ---- Xem và chỉnh ----

/** Vì sao nick này chưa chạy được, rỗng = chạy được */
let pcSeen: (uid: string) => boolean = () => false;
export const setPcSeen = (fn: typeof pcSeen): void => void (pcSeen = fn);
export function nickOffline(id: string, way: InviteWay): string {
  const r = getPersonalRecord(id);
  if (!r) return 'Nick này không còn trên điện thoại';
  if (way === 'pc') {
    return pcSeen(r.uid) ? '' : 'Máy tính chưa mở, hoặc Trình duyệt ảo chưa có hồ sơ của nick này';
  }
  if (!r.cookie) return 'Nick này chưa có cookie';
  if (r.status === 'checkpoint') return 'Facebook đang đòi xác minh nick này';
  if (r.status === 'expired') return 'Nick đã bị đăng xuất';
  return '';
}

export const inviteView = () => ({
  rev,
  queues: load().queues.map(({ errors: _errors, sentAt: _sentAt, growAt: _growAt, ...q }) => ({
    ...q,
    today: sentToday(load().queues.find((x) => x.nick === q.nick)!),
    limitNow: limitToday(load().queues.find((x) => x.nick === q.nick)!),
    offline: nickOffline(q.nick, q.way),
  })),
});

function queueOf(nick: string): InviteQueue {
  const old = load().queues.find((q) => q.nick === nick);
  if (old) return old;
  if (!getPersonalRecord(nick)) throw new Error('Không tìm thấy nick cá nhân này');
  const q: InviteQueue = {
    ...DEFAULTS,
    nick,
    growAt: 0,
    paused: false,
    pauseReason: '',
    nextAt: 0,
    errors: 0,
    sentAt: [],
    checkAt: 0,
    items: [],
  };
  load().queues.push(q);
  return q;
}

const whole = (v: number, min: number, max: number, what: string): number => {
  if (!Number.isFinite(v) || v < min || v > max)
    throw new Error(`${what} phải từ ${min} tới ${max}`);
  return Math.round(v);
};

/** Đổi cách mời của một hay nhiều nick */
export function setInviteRules(nicks: string[], r: InviteRules) {
  const rules: InviteRules = {
    way: r.way === 'pc' ? 'pc' : 'phone',
    minMin: whole(r.minMin, MIN_GAP, MAX_GAP, 'Khoảng nghỉ'),
    maxMin: whole(r.maxMin, MIN_GAP, MAX_GAP, 'Khoảng nghỉ'),
    from: whole(r.from, 0, 1439, 'Giờ bắt đầu'),
    to: whole(r.to, 1, 1440, 'Giờ kết thúc'),
    limitOn: Boolean(r.limitOn),
    limit: whole(r.limit, 1, MAX_LIMIT, 'Số người mỗi ngày'),
    grow: Boolean(r.grow),
  };
  if (rules.maxMin < rules.minMin) throw new Error('Khoảng nghỉ: số sau không nhỏ hơn số trước');
  if (rules.to <= rules.from) throw new Error('Giờ kết thúc phải sau giờ bắt đầu');
  for (const nick of new Set(nicks)) {
    const q = queueOf(nick);
    if (rules.grow && !q.grow) q.growAt = inviteTiming.now();
    const gapChanged = q.minMin !== rules.minMin || q.maxMin !== rules.maxMin;
    Object.assign(q, rules);
    // Vừa rút ngắn khoảng nghỉ thì khỏi chờ hết khoảng nghỉ dài đã hẹn
    if (gapChanged && q.nextAt) {
      const last = Math.max(0, ...q.sentAt);
      if (last) q.nextAt = Math.min(q.nextAt, last + gap(q.minMin, q.maxMin));
    }
  }
  save();
  return inviteView();
}

export interface NewInvite {
  uid: string;
  url: string;
  name: string;
  avatar: string;
}

/** Chia đều cho các nick. Ai đã có nick khác mời thì bỏ qua. */
export function addInvites(input: { nicks: string[]; people: NewInvite[]; source: string }) {
  const nicks = [...new Set(input.nicks)];
  if (!nicks.length) throw new Error('Hãy chọn nick đi mời');
  const queues = nicks.map(queueOf);
  const own = new Set(listPersonalRecords().map((r) => r.uid));
  const taken = new Set(
    load().queues.flatMap((q) =>
      q.items.filter((i) => isOpen(i) || i.state === 'sent' || i.state === 'friend').flatMap(keysOf)
    )
  );
  const { known } = load();
  const fresh: NewInvite[] = [];
  let dup = 0;
  for (const p of input.people) {
    const keys = keysOf(p);
    if (!keys.length) continue;
    if (own.has(p.uid) || keys.some((k) => taken.has(k) || known[k])) {
      dup++;
      continue;
    }
    for (const k of keys) taken.add(k);
    fresh.push(p);
  }
  const room = queues.map((q) => MAX_WAITING - q.items.filter(isOpen).length);
  if (fresh.length > room.reduce((a, b) => a + Math.max(0, b), 0)) {
    throw new Error(`Mỗi nick chờ tối đa ${MAX_WAITING} người`);
  }
  let turn = 0;
  for (const p of fresh) {
    while (room[turn % queues.length]! <= 0) turn++;
    const k = turn++ % queues.length;
    room[k]!--;
    queues[k]!.items.push({
      id: crypto.randomUUID(),
      uid: p.uid,
      url: p.url,
      name: p.name,
      avatar: p.avatar,
      source: input.source,
      state: 'waiting',
      error: '',
      retry: false,
      at: inviteTiming.now(),
    });
  }
  save();
  return { added: fresh.length, dup, ...inviteView() };
}

export function controlInvites(nick: string, action: InviteAction) {
  const q = load().queues.find((x) => x.nick === nick);
  if (!q) return inviteView();
  if (action === 'pause') Object.assign(q, { paused: true, pauseReason: '' });
  if (action === 'clear') q.items = q.items.filter((i) => isOpen(i) || i.state === 'sent');
  if (action === 'check') q.checkAt = 1;
  if (action === 'retry') {
    for (const i of q.items)
      if (i.retry) Object.assign(i, { state: 'waiting', error: '', retry: false });
  }
  if (action === 'resume' || action === 'retry')
    Object.assign(q, { paused: false, pauseReason: '', errors: 0 });
  save();
  return inviteView();
}

/** Bỏ những người chưa mời. Không truyền mã nào = bỏ hết. */
export function dropInvites(nick: string, ids: string[]) {
  const q = load().queues.find((x) => x.nick === nick);
  if (q) {
    const drop = new Set(ids);
    q.items = q.items.filter((i) => i.state !== 'waiting' || (drop.size > 0 && !drop.has(i.id)));
    save();
  }
  return inviteView();
}

// ---- Gửi ----

function tell(q: InviteQueue, title: string, body: string): void {
  const nick = nickName(q.nick);
  void dispatchPushNotification({
    title: `[${nick}] ${title}`,
    body,
    fcmTag: `facebook_invite_${q.nick}`,
    conversationId: '',
    accountId: q.nick,
    accountNick: nick,
    url: '/facebook/people?tab=invite',
  }).catch((err) => console.warn('[facebook] Lỗi gửi thông báo:', (err as Error).message));
}

function pause(q: InviteQueue, reason: string): void {
  if (q.paused) return;
  Object.assign(q, { paused: true, pauseReason: reason });
  tell(q, 'Đã dừng mời kết bạn', reason);
}

/** Tới lượt mời ai, chưa tới lượt thì null. Gọi xong là người đó chuyển sang đang mời. */
export function takeInvite(
  way: InviteWay,
  allow: (q: InviteQueue) => boolean
): { q: InviteQueue; item: Invite } | null {
  const now = inviteTiming.now();
  for (const q of load().queues) {
    if (q.way !== way || q.paused || q.nextAt > now || !inHours(q, now)) continue;
    if (q.items.some((i) => i.state === 'sending') || !allow(q)) continue;
    const limit = limitToday(q);
    if (limit && sentToday(q) >= limit) continue;
    const item = q.items.find((i) => i.state === 'waiting');
    if (!item) continue;
    Object.assign(item, { state: 'sending', at: now, error: '' });
    save();
    return { q, item };
  }
  return null;
}

/** Biết chắc người này là ai rồi mới xem được nick khác đã mời chưa */
export function inviteVeto(q: InviteQueue, item: Invite, uid: string): string {
  if (listPersonalRecords().some((r) => r.uid === uid)) return 'Đây là nick của bạn';
  const other = ownerOf({ uid, url: '' }, item.id);
  return other && other !== q.nick ? `Nick ${nickName(other)} đã mời người này` : '';
}

const noteSent = (q: InviteQueue, item: Invite): void => {
  const now = inviteTiming.now();
  q.sentAt = [...q.sentAt.filter((t) => now - t < 2 * DAY), now];
  for (const k of keysOf(item)) load().known[k] = { nick: q.nick, at: now };
};

export function finishInvite(q: InviteQueue, item: Invite, result: InviteResult | Error): void {
  // Người dùng có thể đã bỏ người này hoặc xoá nick trong lúc đang gửi
  if (!load().queues.includes(q) || !q.items.includes(item)) return;
  const now = inviteTiming.now();
  let rest = gap(q.minMin, q.maxMin);
  if (result instanceof Error) {
    const { message } = result;
    if (result instanceof PersonError) {
      Object.assign(item, { state: 'skipped', error: message });
      q.errors = 0;
      rest = gap(1, 3);
    } else if (NICK_TROUBLE.test(message) || TOO_MUCH.test(message)) {
      Object.assign(item, { state: 'waiting', error: '' });
      pause(q, message);
    } else {
      Object.assign(item, { state: 'failed', error: message, retry: true });
      if (result instanceof UnsureError) noteSent(q, item);
      q.errors++;
      if (q.errors >= MAX_ERRORS) pause(q, `Lỗi ${q.errors} lần liên tiếp. Lỗi cuối: ${message}`);
    }
  } else {
    item.uid = result.uid || item.uid;
    item.name = result.name || item.name;
    item.avatar = result.avatar || item.avatar;
    q.errors = 0;
    if (result.state === 'already') {
      Object.assign(item, { state: 'skipped', error: result.note });
      // Mới chỉ xem trang cá nhân, chưa mời ai nên không cần nghỉ lâu
      rest = gap(1, 3);
    } else {
      item.state = result.state;
      noteSent(q, item);
      if (!q.checkAt) q.checkAt = now + gap(180, 300);
    }
  }
  item.at = now;
  q.nextAt = now + rest;
  save();
}

/** Tới lúc xem ai đã đồng ý */
export function takeFriendCheck(
  way: InviteWay,
  allow: (q: InviteQueue) => boolean
): { q: InviteQueue; uids: string[] } | null {
  const now = inviteTiming.now();
  for (const q of load().queues) {
    if (q.way !== way || !q.checkAt || q.checkAt > now || !allow(q)) continue;
    // Nick đang bị chặn thì để yên, trừ khi người dùng tự bấm xem
    if (q.paused && q.pauseReason && q.checkAt !== 1) continue;
    const uids = q.items
      .filter((i) => i.state === 'sent' && i.uid && now - i.at < WATCH_DAYS * DAY)
      .map((i) => i.uid);
    q.checkAt = uids.length ? now + gap(180, 300) : 0;
    save();
    if (uids.length) return { q, uids };
  }
  return null;
}

export function finishFriendCheck(q: InviteQueue, uids: string[]): void {
  const now = inviteTiming.now();
  const yes = new Set(uids);
  const said = q.items.filter((i) => i.state === 'sent' && yes.has(i.uid));
  if (!said.length || !load().queues.includes(q)) return;
  for (const i of said) Object.assign(i, { state: 'friend', at: now });
  save();
  const names = said.map((i) => i.name || i.uid);
  tell(
    q,
    said.length === 1 ? `${names[0]} đã đồng ý kết bạn` : `${said.length} người đã đồng ý kết bạn`,
    said.length === 1
      ? 'Bấm để xem danh sách bạn mới'
      : `${names.slice(0, 3).join(', ')}${said.length > 3 ? ` và ${said.length - 3} người nữa` : ''}`
  );
}

function tick(): void {
  if (!timer) return;
  const ready = (q: InviteQueue): boolean =>
    !busy.has(q.nick) && !isNickBusy(q.nick) && !nickOffline(q.nick, 'phone');
  const gone = load().queues.filter((q) => !getPersonalRecord(q.nick));
  if (gone.length) {
    load().queues = load().queues.filter((q) => !gone.includes(q));
    save();
  }
  for (;;) {
    const next = takeInvite('phone', ready);
    if (!next) break;
    const { q, item } = next;
    busy.add(q.nick);
    void sendInvite(q.nick, item, (uid) => inviteVeto(q, item, uid))
      .then(
        (r) => finishInvite(q, item, r),
        (err: Error) => finishInvite(q, item, err)
      )
      .catch((err) => console.warn('[facebook] Lỗi hàng chờ kết bạn:', (err as Error).message))
      .finally(() => busy.delete(q.nick));
  }
  const check = takeFriendCheck('phone', ready);
  if (check) {
    const { q, uids } = check;
    busy.add(q.nick);
    void readNewFriends(q.nick, uids)
      .then((yes) => finishFriendCheck(q, yes))
      .catch((err) =>
        console.warn('[facebook] Chưa xem được ai đã đồng ý:', (err as Error).message)
      )
      .finally(() => busy.delete(q.nick));
  }
}

export function startInvites(): void {
  if (timer) return;
  // Tắt giữa lúc đang mời thì không rõ đã mời chưa. Mời lại vẫn an toàn vì luôn mở trang cá nhân xem trước.
  let cut = false;
  for (const q of load().queues) {
    for (const i of q.items) {
      if (i.state !== 'sending') continue;
      i.state = 'waiting';
      q.nextAt = Math.max(q.nextAt, inviteTiming.now() + gap(q.minMin, q.maxMin));
      cut = true;
    }
  }
  if (cut) save();
  timer = setInterval(tick, inviteTiming.tickMs);
}

export function stopInvites(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
