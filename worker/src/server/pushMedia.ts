import fs from 'node:fs';
import { Router, type Response } from 'express';
import { getAvatars, listMessages, setConversationFlags } from '../facebook/facebookService';
import { messengerInbox } from '../facebook/personalInbox';
import { instagramNicks } from '../instagram/instagram';
import { markConversationRead } from '../telegram/inboxHandler';
import { threadsNicks } from '../threads/threads';
import { readPushTicket, type PushPlatform, type PushRef } from '../utils/pushTicket';
import { whatsappNicks } from '../whatsapp/whatsapp';
import { readZalo, zaloFace, zaloPhoto } from '../zalo/zaloChat';

export interface PushImage {
  buffer: Buffer;
  mime: string;
}
/** Phần Telegram nằm sẵn trong máy chủ tệp */
export interface TelegramMedia {
  face: (accountId: string, chatId: string) => Promise<Buffer | null>;
  photo: (accountId: string, chatId: string, msgId: number) => Promise<PushImage | null>;
}

export const pushMediaTiming = { image: 6_000 };
const MAX_IMAGE = 8 * 1024 * 1024;
const IMAGE = /^image\/(png|jpeg|gif|webp)$/;

const INBOXES = {
  messenger: messengerInbox,
  instagram: instagramNicks.inbox,
  threads: threadsNicks.inbox,
  whatsapp: whatsappNicks.inbox,
};
const inboxOf = (p: PushPlatform) => INBOXES[p as keyof typeof INBOXES];

async function download(url = ''): Promise<PushImage | null> {
  // Địa chỉ nằm trong tin của người lạ: chỉ nhận tên miền thật, không cho trỏ vào mạng nội bộ
  if (!/^https:\/\/([\w-]+\.)+[a-z]{2,}\//i.test(url)) return null;
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(pushMediaTiming.image),
  });
  const mime = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!res.ok || !IMAGE.test(mime) || Number(res.headers.get('content-length')) > MAX_IMAGE) {
    await res.body?.cancel();
    return null;
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  return buffer.length > 0 && buffer.length <= MAX_IMAGE ? { buffer, mime } : null;
}

/** Ảnh trên máy chủ tin nhắn của nick, có nền tảng cho địa chỉ thẳng */
async function fromInbox(p: PushPlatform, id: string, uri = ''): Promise<PushImage | null> {
  if (!uri.startsWith('mxc://')) return download(uri);
  const file = await inboxOf(p).inboxMedia(id, uri);
  if (!IMAGE.test(file.mime) || (await fs.promises.stat(file.path)).size > MAX_IMAGE) return null;
  return { buffer: await fs.promises.readFile(file.path), mime: file.mime };
}

async function faceOf(r: PushRef, tg: TelegramMedia): Promise<PushImage | null> {
  if (r.p === 'telegram') {
    const buffer = await tg.face(r.a, r.c);
    return buffer && { buffer, mime: 'image/jpeg' };
  }
  if (r.p === 'zalo') return download(zaloFace(r.a, r.c));
  if (r.p === 'page') return r.u ? download((await getAvatars(r.a, [r.u])).urls[r.u]) : null;
  const chats = (await inboxOf(r.p).inboxChats(r.a)) as Array<{ id: string; avatar?: string }>;
  return fromInbox(r.p, r.a, chats.find((c) => c.id === r.c)?.avatar);
}

async function photoOf(r: PushRef, tg: TelegramMedia): Promise<PushImage | null> {
  if (!r.m) return null;
  if (r.p === 'telegram') return tg.photo(r.a, r.c, Number(r.m) || 0);
  if (r.p === 'zalo') return download(zaloPhoto(r.a, r.c, r.m));
  if (r.p === 'page') {
    const last = (await listMessages(r.a, r.c))
      .filter((m) => m.fromCustomer)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    return last?.sticker
      ? null
      : download(last?.attachments.find((a) => a.kind === 'image')?.url);
  }
  return fromInbox(r.p, r.a, r.m);
}

/** Như nút "Đã xem hết" trong app: chỉ xóa số chưa đọc, người nhắn không thấy "đã xem" */
async function markSeen(r: PushRef): Promise<void> {
  if (r.p === 'telegram') return markConversationRead(r.a, r.c, false);
  if (r.p === 'zalo') return readZalo(r.a, r.c, false);
  if (r.p === 'page') {
    setConversationFlags(r.a, r.c, { doneAt: r.t || Date.now(), marked: false });
    return;
  }
  await inboxOf(r.p).inboxRead(r.a, r.c, false);
}

/** Điện thoại chỉ chờ ảnh vài giây, quá lâu thì thông báo hiện không kèm ảnh */
const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Chờ ảnh quá lâu')), pushMediaTiming.image);
    }),
  ]).finally(() => clearTimeout(timer));
};

/** Dùng lúc app đang đóng nên không có phiên đăng nhập: mỗi yêu cầu phải kèm vé đã ký */
export function createPushRouter(tg: TelegramMedia): Router {
  const router = Router();
  const image =
    (load: (r: PushRef, tg: TelegramMedia) => Promise<PushImage | null>) =>
    async (raw: unknown, res: Response): Promise<void> => {
      const ref = readPushTicket(raw);
      if (!ref) return void res.status(403).end();
      const found = await inTime(load(ref, tg)).catch(() => null);
      if (!found) return void res.status(404).end();
      res.setHeader('Content-Type', found.mime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(found.buffer);
    };
  const face = image(faceOf);
  const photo = image(photoOf);
  router.get('/face', (req, res) => void face(req.query.t, res));
  router.get('/photo', (req, res) => void photo(req.query.t, res));
  router.post('/seen', async (req, res) => {
    const ref = readPushTicket(req.query.t);
    if (!ref) return void res.status(403).json({ ok: false, error: 'Thông báo này đã quá hạn' });
    try {
      await markSeen(ref);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });
  return router;
}
