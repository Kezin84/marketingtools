import { Router } from 'express';
import { handle } from '../inbox/inboxRoutes';
import {
  acceptCall,
  askConsent,
  hangUp,
  sendToCall,
  startCall,
  waitForCallEvents,
  type CallPlatform,
} from './callHub';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
const MAX_SIGNALS = 200;

export function createCallRouter(): Router {
  const router = Router();
  router.get(
    '/events',
    handle((req) =>
      waitForCallEvents(
        Number(req.query.since) || 0,
        str(req.query.boot),
        str(req.query.page),
        (fn) => void req.res?.once('close', fn)
      )
    )
  );
  router.post(
    '/start',
    handle((req) =>
      startCall({
        platform: str(req.body?.platform) as CallPlatform,
        account: str(req.body?.account),
        chat: str(req.body?.chat),
        video: req.body?.video === true,
        page: str(req.body?.page),
      })
    )
  );
  router.post(
    '/ask',
    handle((req) =>
      askConsent(
        str(req.body?.platform) as CallPlatform,
        str(req.body?.account),
        str(req.body?.chat)
      )
    )
  );
  router.post(
    '/accept',
    handle((req) => acceptCall(str(req.body?.id), str(req.body?.page)))
  );
  router.post(
    '/hangup',
    handle((req) => hangUp(str(req.body?.id), str(req.body?.page), str(req.body?.failed)))
  );
  router.post(
    '/signal',
    handle((req) => {
      const items: unknown = req.body?.items;
      if (!Array.isArray(items) || items.length > MAX_SIGNALS)
        throw new Error('Tin cuộc gọi sai dạng');
      sendToCall(str(req.body?.id), str(req.body?.page), items);
    })
  );
  return router;
}
