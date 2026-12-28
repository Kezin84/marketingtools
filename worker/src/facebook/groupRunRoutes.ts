import express, { Router, type Request, type Response } from 'express';
import { readFile, str } from '../inbox/inboxRoutes';
import {
  controlGroupRun,
  createGroupRun,
  listGroupRuns,
  readGroupRun,
  type GroupRunAction,
  type GroupRunMode,
} from './groupRuns';

type Raw = Record<string, unknown>;
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v : []).map((x) => (x || {}) as Raw);
const MODES: GroupRunMode[] = ['each', 'split', 'cross', 'wall'];
const ACTIONS: GroupRunAction[] = [
  'pause',
  'resume',
  'retry',
  'stop',
  'delete',
  'mark',
  'skip',
  'nowait',
];

/** Các đợt đăng bài vào nhóm Facebook, xem groupRuns.ts */
export function createGroupRunRouter(): Router {
  const router = Router();
  // Một đợt có thể có mười bài dài và cả nghìn lượt đăng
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

  router.get('/', handle(listGroupRuns));
  router.get(
    '/one',
    handle((_, req) => readGroupRun(str(req.query.id)))
  );
  router.post(
    '/create',
    handle((b) => {
      const mode = str(b.mode) as GroupRunMode;
      if (!MODES.includes(mode)) throw new Error('Kiểu chia bài không hợp lệ');
      return createGroupRun({
        id: str(b.id),
        mode,
        // Giá trị lạ thì về cách an toàn cho nick
        way: b.way === 'auto' ? 'auto' : 'manual',
        posts: list(b.posts).map((p) => ({
          text: String(p.text ?? ''),
          files: list(p.files).map(readFile),
        })),
        groups: list(b.groups).map((g) => ({
          id: str(g.id).slice(0, 80),
          fbId: str(g.fbId),
          name: str(g.name).slice(0, 200),
          url: str(g.url).slice(0, 300),
        })),
        actors: list(b.actors).map((a) => ({
          key: str(a.key),
          via: str(a.via),
          name: str(a.name).slice(0, 100),
        })),
        jobs: list(b.jobs).map((j) => ({
          actor: str(j.actor),
          post: Number(j.post) || 0,
          kind: j.kind === 'wall' || j.kind === 'share' ? j.kind : 'group',
          groups: (Array.isArray(j.groups) ? j.groups : []).map(Number),
        })),
        minMin: Number(b.minMin),
        maxMin: Number(b.maxMin),
        perDay: Number(b.perDay),
        startAt: Number(b.startAt) || 0,
      });
    })
  );
  router.post(
    '/control',
    handle((b) => {
      const action = str(b.action) as GroupRunAction;
      if (!ACTIONS.includes(action)) throw new Error('Lệnh không hợp lệ');
      return controlGroupRun(str(b.id), action, str(b.job), str(b.url).slice(0, 500));
    })
  );
  return router;
}
