import express, { Router, type Request, type Response } from 'express';
import { readFile, str } from '../inbox/inboxRoutes';
import { cleanLineActors, type InteractMode } from './commentRuns';
import {
  controlGroupRoam,
  createGroupRoam,
  getTestReadJob,
  listGroupRoams,
  readGroupRoam,
  startTestRead,
  updateGroupRoam,
  type GroupRoamAction,
  type NewGroupRoam,
  type RoamFilter,
  type RoamGroupRef,
} from './groupRoams';
import type { ReactionKind } from './personalComments';

type Raw = Record<string, unknown>;
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v : []).map((x) => (x || {}) as Raw);
const strList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).map((x) => str(x).slice(0, 100)).filter(Boolean);
const ACTIONS: GroupRoamAction[] = ['pause', 'resume', 'delete'];

const readGroups = (v: unknown): RoamGroupRef[] =>
  list(v).map((g) => ({
    id: str(g.id).slice(0, 80),
    name: str(g.name).slice(0, 200),
    url: str(g.url).slice(0, 300),
  }));

const readFilter = (v: unknown): Partial<RoamFilter> => {
  const f = (v && typeof v === 'object' ? v : {}) as Raw;
  return {
    include: strList(f.include),
    exclude: strList(f.exclude),
    maxHours: Number(f.maxHours) || 24,
    skipOtherActors: f.skipOtherActors !== false,
    skipRecentAuthor: f.skipRecentAuthor !== false,
    skipAuthors: strList(f.skipAuthors),
  };
};

const readRoamBody = (b: Raw): NewGroupRoam => ({
  id: str(b.id),
  name: str(b.name).slice(0, 80),
  actors: list(b.actors).map((a) => ({
    key: str(a.key),
    via: str(a.via),
    name: str(a.name).slice(0, 100),
    groups: readGroups(a.groups),
  })),
  lines: list(b.lines).map((l) => {
    const actors = cleanLineActors(l.actors);
    return {
      text: String(l.text ?? ''),
      file: l.file && typeof l.file === 'object' ? readFile(l.file as Raw) : null,
      ...(actors.length ? { actors } : {}),
    };
  }),
  interact: (b.interact === 'react' || b.interact === 'both'
    ? b.interact
    : 'comment') as InteractMode,
  reactions: strList(b.reactions) as ReactionKind[],
  filter: readFilter(b.filter),
  minMin: Number(b.minMin),
  maxMin: Number(b.maxMin),
  perDay: Number(b.perDay),
  reactPerDay: Number(b.reactPerDay),
  perGroup: Number(b.perGroup),
  fromHour: Number(b.fromHour),
  toHour: Number(b.toHour),
});

/** Các lượt dạo nhóm Facebook (luồng Chọn nhóm), xem groupRoams.ts */
export function createGroupRoamRouter(): Router {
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

  router.get('/', handle(listGroupRoams));
  router.get(
    '/one',
    handle((_, req) => readGroupRoam(str(req.query.id)))
  );
  router.post(
    '/create',
    handle((b) => createGroupRoam(readRoamBody(b)))
  );
  router.post(
    '/update',
    handle((b) => updateGroupRoam(readRoamBody(b)))
  );
  router.post(
    '/control',
    handle((b) => {
      const action = str(b.action) as GroupRoamAction;
      if (!ACTIONS.includes(action)) throw new Error('Lệnh không hợp lệ');
      return controlGroupRoam(str(b.id), action);
    })
  );
  router.post(
    '/test-read',
    handle((b) => {
      const a = (b.actor && typeof b.actor === 'object' ? b.actor : {}) as Raw;
      return startTestRead({
        actor: { key: str(a.key), via: str(a.via), name: str(a.name).slice(0, 100) },
        groups: readGroups(b.groups),
        filter: readFilter(b.filter),
        interact: (b.interact === 'react' || b.interact === 'both'
          ? b.interact
          : 'comment') as InteractMode,
      });
    })
  );
  router.get(
    '/test-read',
    handle((_, req) => getTestReadJob(str(req.query.id)))
  );
  return router;
}
