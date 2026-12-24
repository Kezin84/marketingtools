import { Router, type Request, type Response } from 'express';
import {
  checkZaloAccount,
  listZaloAccounts,
  loginZalo,
  noteZaloAccount,
  removeZaloAccount,
} from './zaloAccounts';
import {
  deleteZaloChat,
  deleteZaloMessage,
  flagZaloChat,
  isZaloLocked,
  lockZaloHidden,
  openZaloChat,
  reactZalo,
  readZalo,
  reconnectZalo,
  removeZaloMessage,
  sendZalo,
  unlockZaloHidden,
  waitForZaloEvents,
  zaloChats,
  zaloContacts,
  zaloMessages,
  zaloPresence,
  type ZaloMute,
} from './zaloChat';
import { getZaloAutoReply, saveZaloAutoReply } from './zaloAutoReply';
import { cancelZaloQr, startZaloQr, zaloQrStatus } from './zaloQr';

const MUTES: ZaloMute[] = ['1h', '4h', '8am', 'forever', 'off'];
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function createZaloRouter(): Router {
  const router = Router();
  const handle =
    (fn: (req: Request) => unknown) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        res.json({ ok: true, result: (await fn(req)) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };

  router.get(
    '/accounts',
    handle(() => listZaloAccounts())
  );
  router.post(
    '/login',
    handle((req) =>
      loginZalo({
        id: str(req.body?.id),
        raw: str(req.body?.raw),
        note: str(req.body?.note),
      })
    )
  );
  router.post(
    '/qr/start',
    handle((req) => startZaloQr(str(req.body?.id), str(req.body?.note)))
  );
  router.post(
    '/qr/status',
    handle((req) => zaloQrStatus(str(req.body?.job)))
  );
  router.post(
    '/qr/cancel',
    handle((req) => cancelZaloQr(str(req.body?.job)))
  );
  router.post(
    '/check',
    handle((req) => checkZaloAccount(str(req.body?.id)))
  );
  router.post(
    '/note',
    handle((req) => noteZaloAccount(str(req.body?.id), str(req.body?.note)))
  );
  router.post(
    '/delete',
    handle((req) => removeZaloAccount(str(req.body?.id)))
  );

  // Tự động trả lời
  router.get(
    '/auto-reply',
    handle(() => getZaloAutoReply())
  );
  router.post(
    '/auto-reply/settings',
    handle((req) => saveZaloAutoReply(req.body?.settings))
  );

  /** Các lệnh lên một cuộc trò chuyện: đang ẩn thì phải kèm chìa khóa lấy được khi nhập đúng mã PIN */
  const onChat = (fn: (req: Request) => unknown) =>
    handle((req) => {
      const { id, chat, key } = (req.method === 'GET' ? req.query : req.body || {}) as Record<
        string,
        unknown
      >;
      if (isZaloLocked(str(id), str(chat), str(key))) {
        throw new Error('Cuộc trò chuyện này đang ẩn. Mở tab Ẩn và nhập mã PIN trước.');
      }
      return fn(req);
    });

  // Tin nhắn
  router.get(
    '/chat/events',
    handle((req) =>
      waitForZaloEvents(
        Number(req.query.since) || 0,
        str(req.query.boot),
        (fn) => void req.res?.once('close', fn),
        req.query.wait !== '0'
      )
    )
  );
  router.get(
    '/chat/chats',
    handle((req) => zaloChats(str(req.query.id), str(req.query.key)))
  );
  router.post(
    '/chat/unlock',
    handle((req) => unlockZaloHidden(str(req.body?.id), str(req.body?.pin)))
  );
  router.post(
    '/chat/lock',
    handle((req) => lockZaloHidden(str(req.body?.key)))
  );
  router.get(
    '/chat/messages',
    onChat((req) =>
      zaloMessages(
        str(req.query.id),
        str(req.query.chat),
        Number(req.query.before) || 0,
        str(req.query.beforeId)
      )
    )
  );
  router.get(
    '/chat/presence',
    handle((req) => {
      const [id, chat, key] = [str(req.query.id), str(req.query.chat), str(req.query.key)];
      return zaloPresence(id, isZaloLocked(id, chat, key) ? '' : chat);
    })
  );
  router.get(
    '/chat/contacts',
    handle((req) => zaloContacts(str(req.query.id)))
  );
  router.post(
    '/chat/open',
    onChat((req) => openZaloChat(str(req.body?.id), str(req.body?.chat)))
  );
  router.post(
    '/chat/reconnect',
    handle((req) => reconnectZalo(str(req.body?.id)))
  );
  router.post(
    '/chat/send',
    onChat((req) => {
      const file = req.body?.file;
      return sendZalo(str(req.body?.id), {
        chat: str(req.body?.chat),
        text: String(req.body?.text ?? ''),
        replyTo: str(req.body?.replyTo),
        ...(file
          ? {
              file: {
                filename: str(file.filename),
                mimeType: str(file.mimeType),
                name: str(file.name).slice(0, 200),
              },
            }
          : {}),
      });
    })
  );
  router.post(
    '/chat/react',
    onChat((req) =>
      reactZalo(str(req.body?.id), str(req.body?.chat), str(req.body?.message), str(req.body?.emoji))
    )
  );
  router.post(
    '/chat/remove',
    onChat((req) =>
      removeZaloMessage(
        str(req.body?.id),
        str(req.body?.chat),
        str(req.body?.message),
        req.body?.all === true
      )
    )
  );
  router.post(
    '/chat/delete-message',
    onChat((req) => deleteZaloMessage(str(req.body?.id), str(req.body?.chat), str(req.body?.message)))
  );
  router.post(
    '/chat/delete-chat',
    onChat((req) => deleteZaloChat(str(req.body?.id), str(req.body?.chat)))
  );
  router.post(
    '/chat/flag',
    onChat((req) =>
      flagZaloChat(str(req.body?.id), str(req.body?.chat), {
        pinned: bool(req.body?.pinned),
        hidden: bool(req.body?.hidden),
        blocked: bool(req.body?.blocked),
        unread: bool(req.body?.unread),
        mute: MUTES.find((m) => m === req.body?.mute),
      })
    )
  );
  router.post(
    '/chat/read',
    onChat((req) => readZalo(str(req.body?.id), str(req.body?.chat), req.body?.seen === true))
  );
  return router;
}
