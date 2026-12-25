import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { dispatchPushNotification } from '../db/firebase';
import { listZaloAccounts } from './zaloAccounts';
import { requireLive } from './zaloChat';
import {
  acceptZaloFriend,
  addZaloFriend,
  checkFriendMessage,
  findZaloPerson,
  toZaloPhone,
  ZaloPersonError,
} from './zaloFriends';
import { expandSpin, longestSpin } from '../utils/spintax';

/** Gửi lời mời kết bạn cho nhiều số, mỗi nick một hàng chờ, cách nhau một khoảng ngẫu nhiên. */

/** already = đã là bạn bè hoặc đã gửi lời mời từ trước, không gửi thêm */
type ItemState = 'waiting' | 'sending' | 'sent' | 'friend' | 'already' | 'failed';
interface Item {
  id: string;
  phone: string;
  message: string;
  name: string;
  state: ItemState;
  error: string;
  /** Lỗi do mạng hoặc do Zalo, gửi lại có thể được */
  retry: boolean;
  at: number;
}
interface FriendQueue {
  account: string;
  minMinutes: number;
  maxMinutes: number;
  paused: boolean;
  /** Vì sao tự dừng, rỗng = người dùng tự bấm */
  pauseReason: string;
  nextAt: number;
  /** Số lần lỗi liên tiếp */
  errors: number;
  items: Item[];
}
export type FriendQueueAction = 'pause' | 'resume' | 'retry' | 'clear';

const MAX_WAITING = 500;
const MAX_FINISHED = 500;
const MIN_GAP_MIN = 1;
const MAX_GAP_MIN = 24 * 60;
/** Lỗi liên tiếp chừng này lần thì dừng, có thể nick đang bị Zalo hạn chế */
const MAX_ERRORS = 3;

export const friendQueueTiming = { tickMs: 5_000, minuteMs: 60_000 };

const filePath = path.join(env.dataDir, 'zalo-friend-queue.enc');
let queues: FriendQueue[] | null = null;
let timer: NodeJS.Timeout | null = null;
const busy = new Set<string>();

function load(): FriendQueue[] {
  queues ??= fs.existsSync(filePath)
    ? decryptJson<FriendQueue[]>(JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob)
    : [];
  return queues;
}

const isOpen = (i: Item): boolean => i.state === 'waiting' || i.state === 'sending';

function save(): void {
  for (const q of load()) {
    const extra = q.items.filter((i) => !isOpen(i)).length - MAX_FINISHED;
    if (extra <= 0) continue;
    const old = new Set(q.items.filter((i) => !isOpen(i)).slice(0, extra));
    q.items = q.items.filter((i) => !old.has(i));
  }
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(load())), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

const queueOf = (account: string): FriendQueue | undefined => load().find((q) => q.account === account);

const randomGapMs = (q: FriendQueue): number =>
  Math.round((q.minMinutes + Math.random() * (q.maxMinutes - q.minMinutes)) * friendQueueTiming.minuteMs);

/** Nick chưa nối được tới Zalo thì hàng chờ đứng yên, nối lại được là chạy tiếp */
function offlineReason(account: string): string {
  try {
    requireLive(account);
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

export const listFriendQueues = () =>
  load().map(({ errors: _errors, items, ...q }) => ({
    ...q,
    offline: offlineReason(q.account),
    items: items.map(({ message: _message, ...i }) => i),
  }));

export interface NewFriendBatch {
  id: string;
  phones: string[];
  message: string;
  minMinutes: number;
  maxMinutes: number;
}

/** Thêm vào cuối hàng chờ của nick. Khoảng cách mới áp dụng cho cả các số còn đang chờ. */
export function addFriendBatch(input: NewFriendBatch) {
  if (!listZaloAccounts().some((a) => a.id === input.id)) throw new Error('Không tìm thấy nick Zalo này');
  checkFriendMessage(longestSpin(input.message));
  const { minMinutes, maxMinutes } = input;
  if (!(minMinutes >= MIN_GAP_MIN && maxMinutes >= minMinutes && maxMinutes <= MAX_GAP_MIN)) {
    throw new Error('Khoảng cách phải từ 1 phút tới 24 giờ, số sau không nhỏ hơn số trước');
  }
  const old = queueOf(input.id);
  const taken = new Set((old?.items || []).filter(isOpen).map((i) => i.phone));
  const made: Item[] = [];
  for (const raw of input.phones) {
    const item: Item = {
      id: crypto.randomUUID(),
      phone: raw.trim().slice(0, 30),
      message: expandSpin(input.message).trim(),
      name: '',
      state: 'waiting',
      error: '',
      retry: false,
      at: 0,
    };
    try {
      item.phone = toZaloPhone(raw);
    } catch (err) {
      Object.assign(item, { state: 'failed', error: (err as Error).message, at: Date.now() });
    }
    if (!item.phone || taken.has(item.phone)) continue;
    taken.add(item.phone);
    made.push(item);
  }
  const waiting = made.filter(isOpen).length;
  if (waiting === 0) throw new Error('Không có số mới nào hợp lệ để gửi');
  if (waiting + (old?.items || []).filter(isOpen).length > MAX_WAITING) {
    throw new Error(`Mỗi nick chờ tối đa ${MAX_WAITING} số`);
  }
  const q: FriendQueue = old || {
    account: input.id,
    minMinutes,
    maxMinutes,
    paused: false,
    pauseReason: '',
    nextAt: 0,
    errors: 0,
    items: [],
  };
  if (!old) load().push(q);
  Object.assign(q, { minMinutes, maxMinutes, paused: false, pauseReason: '', errors: 0 });
  q.items.push(...made);
  save();
  tick();
  return listFriendQueues();
}

export function controlFriendQueue(account: string, action: FriendQueueAction) {
  const q = queueOf(account);
  if (!q) return listFriendQueues();
  if (action === 'pause') Object.assign(q, { paused: true, pauseReason: '' });
  if (action === 'clear') q.items = q.items.filter(isOpen);
  if (action === 'retry') {
    for (const i of q.items) if (i.retry) Object.assign(i, { state: 'waiting', error: '', retry: false, at: 0 });
  }
  if (action === 'resume' || action === 'retry') {
    Object.assign(q, { paused: false, pauseReason: '', errors: 0 });
  }
  save();
  tick();
  return listFriendQueues();
}

/** Bỏ các số chưa gửi. Không truyền mã nào = bỏ hết. */
export function dropFriendItems(account: string, ids: string[]) {
  const q = queueOf(account);
  if (q) {
    q.items = q.items.filter((i) => i.state !== 'waiting' || (ids.length > 0 && !ids.includes(i.id)));
    save();
  }
  return listFriendQueues();
}

function pauseByErrors(q: FriendQueue, error: string): void {
  q.paused = true;
  q.pauseReason = `Lỗi ${q.errors} lần liên tiếp nên đã dừng. Lỗi cuối: ${error}`;
  const account = listZaloAccounts().find((a) => a.id === q.account);
  const nick = account?.note || account?.name || 'Zalo';
  void dispatchPushNotification({
    title: `[${nick}] Đã dừng gửi lời mời kết bạn`,
    body: q.pauseReason,
    fcmTag: `zalo_friend_${q.account}`,
    conversationId: '',
    accountId: q.account,
    accountNick: nick,
    url: '/zalo/chat',
  }).catch((err) => console.warn('[zalo] Lỗi gửi thông báo:', (err as Error).message));
}

async function sendOne(q: FriendQueue, item: Item): Promise<void> {
  Object.assign(item, { state: 'sending', at: Date.now() });
  save();
  try {
    const p = await findZaloPerson(q.account, item.phone);
    item.name = p.name;
    if (p.relation === 'self') throw new ZaloPersonError('Đây là chính nick này');
    if (p.relation === 'friend' || p.relation === 'sent') item.state = 'already';
    else if (p.relation === 'incoming') {
      await acceptZaloFriend(q.account, p.uid);
      item.state = 'friend';
    } else {
      const { relation } = await addZaloFriend(q.account, p.uid, item.message);
      item.state = relation === 'friend' ? 'friend' : 'sent';
    }
    q.errors = 0;
  } catch (err) {
    const { message } = err as Error;
    const personal = err instanceof ZaloPersonError;
    Object.assign(item, { state: 'failed', error: message, retry: !personal });
    q.errors = personal ? 0 : q.errors + 1;
    if (q.errors >= MAX_ERRORS && !q.paused) pauseByErrors(q, message);
  }
  item.at = Date.now();
  // Số nào cũng đã phải hỏi Zalo, nên không gửi được cũng vẫn chờ đủ khoảng cách
  q.nextAt = item.at + randomGapMs(q);
  save();
}

function tick(): void {
  if (!timer) return;
  const known = new Set(listZaloAccounts().map((a) => a.id));
  if (load().some((q) => !known.has(q.account))) {
    queues = load().filter((q) => known.has(q.account));
    save();
  }
  for (const q of load()) {
    if (q.paused || q.nextAt > Date.now() || busy.has(q.account)) continue;
    const item = q.items.find((i) => i.state === 'waiting');
    if (!item || offlineReason(q.account)) continue;
    busy.add(q.account);
    void sendOne(q, item)
      .catch((err) => console.warn('[zalo] Lỗi hàng chờ kết bạn:', (err as Error).message))
      .finally(() => busy.delete(q.account));
  }
}

export function startFriendQueue(): void {
  if (timer) return;
  // Tắt giữa lúc đang gửi thì không rõ đã gửi chưa. Gửi lại vẫn an toàn vì luôn hỏi Zalo trước.
  for (const q of load()) {
    const cut = q.items.find((i) => i.state === 'sending');
    if (!cut) continue;
    Object.assign(cut, { state: 'failed', error: 'Worker tắt lúc đang gửi, có thể đã gửi rồi', retry: true });
    q.nextAt = Date.now() + randomGapMs(q);
    save();
  }
  timer = setInterval(tick, friendQueueTiming.tickMs);
}

export function stopFriendQueue(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
