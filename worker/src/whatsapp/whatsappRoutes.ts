import type { Router } from 'express';
import { createNickRouter } from '../inbox/cookieNickRoutes';
import { handle, readProxyBody, str } from '../inbox/inboxRoutes';
import { whatsappNicks } from './whatsapp';

/** Gắn SAU requireFirebaseAuth. */
export function createWhatsAppRouter(): Router {
  const router = createNickRouter(whatsappNicks);
  router.post(
    '/link',
    handle((req) =>
      whatsappNicks.startLink({
        id: str(req.body?.id),
        phone: str(req.body?.phone),
        note: str(req.body?.note),
        proxy: readProxyBody(req.body?.proxy),
      })
    )
  );
  router.get(
    '/link',
    handle((req) => whatsappNicks.linkStatus(str(req.query.key)))
  );
  router.post(
    '/link/cancel',
    handle((req) => whatsappNicks.cancelLink(str(req.body?.key)))
  );
  return router;
}
