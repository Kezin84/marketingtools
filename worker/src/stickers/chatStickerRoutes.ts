import { Router, type Request } from 'express';
import type { FileSize } from '../telegram/stickers';
import { sendStickerFile } from '../telegram/stickerRoutes';
import { isZaloLocked } from '../zalo/zaloChat';
import {
  addPack,
  fave,
  findGifs,
  findStickers,
  gifs,
  itemFile,
  keywords,
  library,
  packIcon,
  packOfMessage,
  removePack,
  saveGif,
  searchPacks,
  sendItem,
  toUpload,
  viewPack,
} from './chatStickers';
import { handle } from '../inbox/inboxRoutes';
import { PLATFORMS, type ItemRef, type Platform, type Scope } from './types';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const sizeOf = (v: unknown): FileSize => (v === 'thumb' || v === 'small' ? v : 'full');

function refOf(raw: unknown): ItemRef {
  const r = (raw || {}) as Record<string, unknown>;
  return { id: str(r.id), set: str(r.set), chat: str(r.chat), msg: str(r.msg), url: str(r.url) };
}

const paramsOf = (req: Request): Record<string, unknown> =>
  (req.method === 'GET' ? req.query : req.body || {}) as Record<string, unknown>;

/** Cuộc trò chuyện Zalo đang ẩn thì phải kèm chìa khóa lấy được khi nhập đúng mã PIN */
function scopeOf(req: Request): Scope {
  const p = paramsOf(req);
  const [, platform, id] = /^(\w+):([\w-]+)$/.exec(str(p.account)) || [];
  if (!PLATFORMS.includes(platform as Platform)) throw new Error('Thiếu nick đang chat');
  const scope = { platform: platform as Platform, id };
  if (scope.platform === 'zalo') {
    for (const chat of [str(p.chat), str((p.item as { chat?: unknown } | undefined)?.chat)]) {
      if (chat && isZaloLocked(id, chat, str(p.key))) {
        throw new Error('Cuộc trò chuyện này đang ẩn. Mở tab Ẩn và nhập mã PIN trước.');
      }
    }
  }
  return scope;
}

/** Cùng đường dẫn và cách trả lời với phần nhãn dán Telegram để web dùng chung một bảng */
export function createChatStickerRouter(): Router {
  const router = Router();
  const get = (path: string, fn: (scope: Scope, q: Request['query']) => unknown): void =>
    void router.get(
      path,
      handle((req) => fn(scopeOf(req), req.query))
    );
  const post = (path: string, fn: (scope: Scope, body: Record<string, unknown>) => unknown): void =>
    void router.post(
      path,
      handle((req) => fn(scopeOf(req), paramsOf(req)))
    );

  get('/library', library);
  get('/pack', (s, q) => viewPack(s, str(q.set)));
  get('/search', (s, q) => searchPacks(s, str(q.q)));
  get('/find', (s, q) => findStickers(s, str(q.q)));
  get('/of-message', (s, q) => packOfMessage(s, refOf(q)));
  get('/keywords', () => keywords());
  get('/gifs', gifs);
  get('/gifs/search', (s, q) => findGifs(s, str(q.q), str(q.offset)));
  router.get(
    '/file',
    sendStickerFile((req) => itemFile(scopeOf(req), refOf(req.query), sizeOf(req.query.size)))
  );
  router.get(
    '/icon',
    sendStickerFile((req) => packIcon(scopeOf(req), str(req.query.set)))
  );

  post('/add', (s, b) => addPack(s, str(b.name)));
  post('/remove', (s, b) => removePack(s, str(b.name)));
  post('/fave', (s, b) => fave(s, refOf(b.item), b.on !== false));
  post('/gifs/save', (s, b) => saveGif(s, refOf(b.item), b.on !== false));
  post('/send', (s, b) =>
    sendItem(s, { chat: str(b.chat), replyTo: str(b.replyTo), ref: refOf(b.item) })
  );
  post('/upload', (s, b) => toUpload(s, refOf(b.item)));
  return router;
}
