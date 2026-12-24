import { Router, type Request, type Response } from 'express';
import {
  checkZaloAccount,
  listZaloAccounts,
  loginZalo,
  noteZaloAccount,
  removeZaloAccount,
} from './zaloAccounts';
import {
  openZaloChat,
  reactZalo,
  readZalo,
  reconnectZalo,
  removeZaloMessage,
  sendZalo,
  waitForZaloEvents,
  zaloChats,
  zaloContacts,
  zaloMessages,
} from './zaloChat';
import { cancelZaloQr, startZaloQr, zaloQrStatus } from './zaloQr';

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
    handle((req) => zaloChats(str(req.query.id)))
  );
  router.get(
    '/chat/messages',
    handle((req) =>
      zaloMessages(
        str(req.query.id),
        str(req.query.chat),
        Number(req.query.before) || 0,
        str(req.query.beforeId)
      )
    )
  );
  router.get(
    '/chat/contacts',
    handle((req) => zaloContacts(str(req.query.id)))
  );
  router.post(
    '/chat/open',
    handle((req) => openZaloChat(str(req.body?.id), str(req.body?.chat)))
  );
  router.post(
    '/chat/reconnect',
    handle((req) => reconnectZalo(str(req.body?.id)))
  );
  router.post(
    '/chat/send',
    handle((req) => {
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
    handle((req) =>
      reactZalo(str(req.body?.id), str(req.body?.chat), str(req.body?.message), str(req.body?.emoji))
    )
  );
  router.post(
    '/chat/remove',
    handle((req) =>
      removeZaloMessage(
        str(req.body?.id),
        str(req.body?.chat),
        str(req.body?.message),
        req.body?.all === true
      )
    )
  );
  router.post(
    '/chat/read',
    handle((req) => readZalo(str(req.body?.id), str(req.body?.chat), req.body?.seen === true))
  );
  return router;
}
