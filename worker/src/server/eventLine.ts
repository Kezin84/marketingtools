import type { Request, Response } from 'express';
import { waitForCallEvents } from '../calls/callHub';
import { waitForEvents } from '../facebook/facebookWatcher';
import { messengerInbox } from '../facebook/personalInbox';
import type { NickInbox } from '../inbox/nickInbox';
import { instagramNicks } from '../instagram/instagram';
import { waitForBook } from '../telegram/chatBook';
import { threadsNicks } from '../threads/threads';
import { whatsappNicks } from '../whatsapp/whatsapp';
import { waitForZaloEvents } from '../zalo/zaloChat';

/**
 * Web chờ tin mới của mọi nền tảng bằng một yêu cầu. Trình duyệt chỉ mở được 6 đường tới một địa chỉ
 * http, mỗi nền tảng giữ một đường thì tin gửi đi phải đợi tới lượt.
 */
type Query = Record<string, string>;
type OnClose = (fn: () => void) => void;
type Wait = (q: Query, onClose: OnClose) => Promise<unknown>;

const nicks =
  (inbox: NickInbox): Wait =>
  (q, onClose) =>
    inbox.waitForInboxEvents(Number(q.since) || 0, q.boot || '', onClose);

/** Tên là đường dẫn cũ của từng nền tảng, web bản cũ vẫn gọi riêng */
const WAITS = new Map<string, Wait>([
  [
    'calls/events',
    (q, end) => waitForCallEvents(Number(q.since) || 0, q.boot || '', q.page || '', end),
  ],
  [
    'facebook/events',
    (q, end) => waitForEvents(Number(q.since) || 0, q.boot || '', q.active === '1', end),
  ],
  ['facebook/personal/inbox/events', nicks(messengerInbox)],
  ['instagram/inbox/events', nicks(instagramNicks.inbox)],
  ['telegram/events', (q, end) => waitForBook(Number(q.since) || 0, q.boot || '', end)],
  ['threads/inbox/events', nicks(threadsNicks.inbox)],
  ['whatsapp/inbox/events', nicks(whatsappNicks.inbox)],
  [
    'zalo/chat/events',
    (q, end) => waitForZaloEvents(Number(q.since) || 0, q.boot || '', end, q.wait !== '0'),
  ],
]);

const queryOf = (raw: unknown): Query =>
  Object.fromEntries(
    Object.entries(raw && typeof raw === 'object' ? raw : {}).map(([k, v]) => [
      k,
      String(v).trim().slice(0, 200),
    ])
  );

export async function waitForAll(raw: unknown, onClose: OnClose): Promise<Record<string, unknown>> {
  const closers: Array<() => void> = [];
  const jobs = Object.entries(raw && typeof raw === 'object' ? raw : {}).flatMap(([name, q]) => {
    const wait = WAITS.get(name);
    if (!wait) return [];
    const job = wait(queryOf(q), (fn) => void closers.push(fn)).then(
      (result) => [name, { result }] as const,
      (err: Error) => [name, { error: err.message }] as const
    );
    return [job];
  });
  const closeAll = (): void => closers.forEach((fn) => fn());
  onClose(closeAll);
  // Một nơi có tin là trả lời ngay, các nơi còn lại trả lời luôn theo
  await Promise.race(jobs);
  closeAll();
  return Object.fromEntries(await Promise.all(jobs));
}

export async function sendAllEvents(req: Request, res: Response): Promise<void> {
  const waits = (req.body as { waits?: unknown } | undefined)?.waits;
  if (!waits || typeof waits !== 'object' || !Object.keys(waits).some((k) => WAITS.has(k))) {
    res.status(400).json({ ok: false, error: 'Thiếu nơi cần chờ' });
    return;
  }
  const result = await waitForAll(waits, (fn) => void res.once('close', fn));
  if (!res.destroyed) res.json({ ok: true, result });
}
