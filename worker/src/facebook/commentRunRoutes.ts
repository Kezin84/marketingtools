import express, { Router, type Request, type Response } from 'express';
import { readFile, str } from '../inbox/inboxRoutes';
import {
  cleanLineActors,
  controlCommentRun,
  createCommentRun,
  getReadLinksJob,
  listCommentRuns,
  readCommentRun,
  startReadLinks,
  type CommentRunAction,
  type InteractMode,
} from './commentRuns';
import type { ReactionKind } from './personalComments';

type Raw = Record<string, unknown>;
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v : []).map((x) => (x || {}) as Raw);
const ACTIONS: CommentRunAction[] = ['pause', 'resume', 'retry', 'stop', 'delete'];

/** Các đợt bình luận dạo trên Facebook, xem commentRuns.ts */
export function createCommentRunRouter(): Router {
  const router = Router();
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

  router.get(
    '/',
    handle((_, req) => listCommentRuns(str(req.query.rev)))
  );
  router.get(
    '/one',
    handle((_, req) => readCommentRun(str(req.query.id)))
  );
  router.post(
    '/read-links',
    handle((b) => {
      const urls = (Array.isArray(b.urls) ? b.urls : []).map((u) => str(u).slice(0, 500));
      return startReadLinks(str(b.nickId), urls);
    })
  );
  router.get(
    '/read-links',
    handle((_, req) => getReadLinksJob(str(req.query.id)))
  );
  router.post(
    '/create',
    handle((b) =>
      createCommentRun({
        id: str(b.id),
        posts: list(b.posts).map((p) => ({
          id: str(p.id).slice(0, 100),
          url: str(p.url).slice(0, 500),
          feedbackId: str(p.feedbackId).slice(0, 300),
          groupId: str(p.groupId).slice(0, 100),
          placeName: str(p.placeName).slice(0, 200),
          authorName: str(p.authorName).slice(0, 150),
          snippet: str(p.snippet).slice(0, 300),
          createdAt: Number(p.createdAt) || 0,
        })),
        lines: list(b.lines).map((l) => {
          const actors = cleanLineActors(l.actors);
          return {
            text: String(l.text ?? ''),
            file: l.file && typeof l.file === 'object' ? readFile(l.file as Raw) : null,
            ...(actors.length ? { actors } : {}),
          };
        }),
        actors: list(b.actors).map((a) => ({
          key: str(a.key),
          via: str(a.via),
          name: str(a.name).slice(0, 100),
        })),
        jobs: list(b.jobs).map((j) => ({
          actor: str(j.actor),
          post: Number(j.post) || 0,
          ...(typeof j.line === 'number' ? { line: j.line } : {}),
        })),
        interact: (b.interact === 'react' || b.interact === 'both'
          ? b.interact
          : 'comment') as InteractMode,
        reactions: (Array.isArray(b.reactions) ? b.reactions : []).map(
          (x) => str(x) as ReactionKind
        ),
        reactPerDay: Number(b.reactPerDay),
        minMin: Number(b.minMin),
        maxMin: Number(b.maxMin),
        perDay: Number(b.perDay),
        startAt: Number(b.startAt) || 0,
      })
    )
  );
  router.post(
    '/control',
    handle((b) => {
      const action = str(b.action) as CommentRunAction;
      if (!ACTIONS.includes(action)) throw new Error('Lệnh không hợp lệ');
      return controlCommentRun(str(b.id), action, str(b.job));
    })
  );
  return router;
}
