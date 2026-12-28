import express, { Router, type Request, type Response } from 'express';
import { moveNativeScheduled } from './dialogSync';
import {
  controlPostRun,
  createPostRun,
  listPostRuns,
  readPostRun,
  testPost,
  type NewPostRun,
  type PostRunAction,
} from './postRuns';

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const ACTIONS: PostRunAction[] = ['pause', 'resume', 'retry', 'stop', 'delete'];

/** Các đợt đăng bài Telegram, xem postRuns.ts */
export function createPostRunRouter(): Router {
  const router = Router();
  // Một đợt có thể có cả nghìn lượt đăng
  router.use(express.json({ limit: '2mb' }));
  const handle =
    (fn: (body: Raw, req: Request) => unknown) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Raw;
        res.json({ ok: true, result: (await fn(body, req)) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };

  router.get('/', handle(listPostRuns));
  router.get(
    '/one',
    handle((_, req) => readPostRun(str(req.query.id)))
  );
  router.post(
    '/create',
    handle((b) => createPostRun(b as NewPostRun))
  );
  router.post(
    '/control',
    handle((b) => {
      const action = str(b.action) as PostRunAction;
      if (!ACTIONS.includes(action)) throw new Error('Lệnh không hợp lệ');
      return controlPostRun(str(b.id), action, str(b.target));
    })
  );
  router.post(
    '/test',
    handle((b) => testPost(str(b.account), (b.post || {}) as Raw, str(b.group)))
  );
  /** Đổi giờ bài hẹn đang nằm trên Telegram */
  router.post(
    '/move',
    handle((b) =>
      moveNativeScheduled(
        str(b.account),
        str(b.chat),
        (Array.isArray(b.messages) ? b.messages : []).map(Number),
        Number(b.at),
        str(b.title)
      )
    )
  );
  return router;
}
