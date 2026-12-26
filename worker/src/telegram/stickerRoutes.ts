import { Router, type Request, type Response } from 'express';
import { notifyManualOutgoingDm } from './autoReplyEngine';
import { markConversationRead } from './inboxHandler';
import {
  addPack,
  emojiKeywords,
  explainStickerError,
  faveSticker,
  packIcon,
  packOfEmoji,
  removePack,
  savedGifs,
  saveGif,
  searchGifs,
  searchPacks,
  sendStickerOrGif,
  stickerFile,
  stickerLibrary,
  stickerPack,
  type DocRef,
  type FileSize,
  type PackKind,
  type StickerFile,
} from './stickers';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const kindOf = (v: unknown): PackKind => (v === 'emoji' ? 'emoji' : 'sticker');
const sizeOf = (v: unknown): FileSize => (v === 'thumb' || v === 'small' ? v : 'full');

function refOf(raw: unknown): DocRef {
  const r = (raw || {}) as Record<string, unknown>;
  return { id: str(r.id), set: str(r.set), chat: str(r.chat), msg: Number(r.msg) || 0 };
}

function accountOf(req: Request): string {
  const account = str(req.method === 'GET' ? req.query.account : req.body?.account);
  if (!account) throw new Error('Thiếu nick Telegram');
  return account;
}

/** Nội dung một tệp không bao giờ đổi nên trình duyệt được giữ lâu */
export const sendStickerFile =
  (
    find: (req: Request) => Promise<StickerFile>,
    explain: (req: Request, err: unknown) => Error = (_req, err) => err as Error
  ) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      const found = await find(req);
      res.sendFile(found.path, {
        headers: {
          'Content-Type': found.mime,
          'Cache-Control': 'private, max-age=2592000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
        cacheControl: false,
        dotfiles: 'allow',
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: explain(req, err).message });
    }
  };

export function createStickerRouter(): Router {
  const router = Router();
  const handle =
    (fn: (req: Request, account: string) => Promise<unknown>) =>
    async (req: Request, res: Response): Promise<void> => {
      let account = '';
      try {
        account = accountOf(req);
        res.json({ ok: true, result: (await fn(req, account)) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: explainStickerError(account, err).message });
      }
    };
  const file = (find: (req: Request, account: string) => Promise<StickerFile>) =>
    sendStickerFile(
      async (req) => find(req, accountOf(req)),
      (req, err) => explainStickerError(str(req.query.account), err)
    );

  router.get(
    '/library',
    handle((_req, account) => stickerLibrary(account))
  );
  router.get(
    '/pack',
    handle((req, account) => stickerPack(account, str(req.query.set)))
  );
  router.get(
    '/search',
    handle((req, account) => searchPacks(account, kindOf(req.query.kind), str(req.query.q)))
  );
  router.get(
    '/emoji-set',
    handle((req, account) => packOfEmoji(account, str(req.query.id)))
  );
  router.get(
    '/keywords',
    handle((_req, account) => emojiKeywords(account))
  );
  router.get(
    '/gifs',
    handle((_req, account) => savedGifs(account))
  );
  router.get(
    '/gifs/search',
    handle((req, account) => searchGifs(account, str(req.query.q), str(req.query.offset)))
  );
  router.get(
    '/file',
    file((req, account) => stickerFile(account, refOf(req.query), sizeOf(req.query.size)))
  );
  router.get(
    '/icon',
    file((req, account) => packIcon(account, str(req.query.set)))
  );

  router.post(
    '/add',
    handle((req, account) => {
      const others: unknown[] = Array.isArray(req.body.others) ? req.body.others : [];
      const all = [account, ...others.map(str).filter(Boolean)];
      return addPack([...new Set(all)], str(req.body.name));
    })
  );
  router.post(
    '/remove',
    handle((req, account) => removePack(account, str(req.body.name)))
  );
  router.post(
    '/fave',
    handle((req, account) => faveSticker(account, refOf(req.body.item), req.body.on !== false))
  );
  router.post(
    '/gifs/save',
    handle((req, account) => saveGif(account, refOf(req.body.item), req.body.on !== false))
  );
  router.post(
    '/send',
    handle(async (req, account) => {
      const chat = str(req.body.chat);
      if (!chat) throw new Error('Thiếu cuộc trò chuyện');
      notifyManualOutgoingDm(account, chat);
      const res = await sendStickerOrGif({
        account,
        chat,
        ref: refOf(req.body.item),
        replyToMsgId: Number(req.body.replyToMsgId) || null,
        replyPreview: str(req.body.replyPreview) || null,
      });
      void markConversationRead(account, chat).catch(() => undefined);
      return res;
    })
  );
  return router;
}
