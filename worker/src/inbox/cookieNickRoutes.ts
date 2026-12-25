import { Router } from 'express';
import { env } from '../config/env';
import type { CookieNicks } from './cookieNicks';
import { handle, mountInboxRoutes, readProxyBody, str } from './inboxRoutes';

/** Đường dẫn của một nền tảng đăng nhập bằng cookie. Gắn SAU requireFirebaseAuth. */
export function createCookieNickRouter(nicks: CookieNicks): Router {
  const { inbox } = nicks;
  const router = Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!env.allowedAdminEmail) {
      res.status(403).json({
        error: `Worker chưa đặt ALLOWED_ADMIN_EMAIL trong file .env nên phần ${nicks.name} bị khóa.`,
      });
      return;
    }
    next();
  });

  router.get(
    '/accounts',
    handle(() => nicks.list())
  );
  router.post(
    '/login',
    handle((req) =>
      nicks.login({
        id: str(req.body?.id),
        cookie: String(req.body?.cookie ?? ''),
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        proxy: readProxyBody(req.body?.proxy),
      })
    )
  );
  router.post(
    '/update',
    handle((req) =>
      nicks.update(str(req.body?.id), {
        ...(typeof req.body?.note === 'string' ? { note: req.body.note } : {}),
        ...(req.body?.proxy !== undefined ? { proxy: readProxyBody(req.body.proxy) } : {}),
      })
    )
  );
  router.post(
    '/delete',
    handle((req) => nicks.remove(str(req.body?.id)))
  );
  router.post(
    '/reconnect',
    handle((req) => inbox.restartInbox(str(req.body?.id)))
  );
  router.post(
    '/find',
    handle((req) => inbox.inboxSearch(str(req.body?.id), str(req.body?.query)))
  );
  router.post(
    '/open',
    handle((req) => inbox.inboxOpen(str(req.body?.id), str(req.body?.user)))
  );
  router.get(
    '/auto-reply',
    handle(() => nicks.autoReply.snapshot())
  );
  router.post(
    '/auto-reply/settings',
    handle((req) => nicks.autoReply.save(req.body?.settings))
  );
  mountInboxRoutes(router, '/inbox', inbox);
  return router;
}
