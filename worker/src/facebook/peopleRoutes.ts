import express, { Router, type Request, type Response } from 'express';
import { str } from '../inbox/inboxRoutes';
import {
  addInvites,
  controlInvites,
  dropInvites,
  inviteRev,
  inviteView,
  setInviteRules,
  type InviteAction,
} from './peopleInvites';
import { profileUrl } from './peopleParse';
import { pcKey } from './peoplePc';
import {
  controlScan,
  createScan,
  listScans,
  readScan,
  scanRev,
  type ScanAction,
} from './peopleScans';

type Raw = Record<string, unknown>;
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v : []).map((x) => (x || {}) as Raw);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v : []).map(str).filter(Boolean);
const SCAN_ACTIONS: ScanAction[] = ['stop', 'again', 'delete', 'rename'];
const INVITE_ACTIONS: InviteAction[] = ['pause', 'resume', 'retry', 'clear', 'check'];
const wayOf = (v: unknown): 'phone' | 'pc' => (v === 'pc' ? 'pc' : 'phone');

/** Tìm người, kết bạn. Gắn SAU requireFirebaseAuth. */
export function createPeopleRouter(): Router {
  const router = Router();
  // Danh sách vài nghìn người một lần
  router.use(express.json({ limit: '3mb' }));
  const handle =
    (fn: (body: Raw, req: Request) => unknown) =>
    (req: Request, res: Response): void => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, result: fn((req.body || {}) as Raw, req) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };

  router.get(
    '/',
    handle((_, req) => {
      // Nick rớt mạng, máy tính tắt, sang ngày mới đều không đổi số này, nên mỗi phút vẫn gửi lại một lần
      const rev = `${scanRev()}.${inviteRev()}.${Math.floor(Date.now() / 60_000)}`;
      if (str(req.query.rev) === rev) return { rev, same: true };
      return { rev, scans: listScans(), queues: inviteView().queues };
    })
  );
  router.get(
    '/scan',
    handle((_, req) => readScan(str(req.query.id)))
  );
  router.post(
    '/scan',
    handle((b) => {
      const w = (b.wants || {}) as Raw;
      return createScan({
        kind: b.kind === 'group' ? 'group' : 'post',
        nick: str(b.nick),
        way: wayOf(b.way),
        sources: list(b.sources).map((s) => ({
          url: str(s.url).slice(0, 600),
          name: str(s.name).slice(0, 120),
        })),
        wants: {
          comments: w.comments === true,
          reactions: w.reactions === true,
          shares: w.shares === true,
        },
        limit: Number(b.limit) || 0,
      });
    })
  );
  router.post(
    '/scan/control',
    handle((b) => {
      const action = str(b.action) as ScanAction;
      if (!SCAN_ACTIONS.includes(action)) throw new Error('Lệnh không hợp lệ');
      return controlScan(str(b.id), action, str(b.title).slice(0, 80));
    })
  );
  router.post(
    '/invite',
    handle((b) =>
      addInvites({
        nicks: strs(b.nicks),
        source: str(b.source).slice(0, 80) || 'Danh sách bạn dán',
        people: list(b.people).flatMap((p) => {
          const uid = /^\d{5,20}$/.test(str(p.uid)) ? str(p.uid) : '';
          const slug = /^https:\/\/www\.facebook\.com\/([\w.]{3,80})$/.exec(str(p.url))?.[1];
          if (!uid && !slug) return [];
          const avatar = str(p.avatar);
          return [
            {
              uid,
              url: uid ? profileUrl(uid, str(p.url)) : str(p.url),
              name: str(p.name).slice(0, 100),
              avatar: avatar.startsWith('https://') ? avatar.slice(0, 1000) : '',
            },
          ];
        }),
      })
    )
  );
  router.post(
    '/invite/rules',
    handle((b) => {
      const r = (b.rules || {}) as Raw;
      return setInviteRules(strs(b.nicks), {
        way: wayOf(r.way),
        minMin: Number(r.minMin),
        maxMin: Number(r.maxMin),
        from: Number(r.from),
        to: Number(r.to),
        limitOn: r.limitOn !== false,
        limit: Number(r.limit),
        grow: r.grow === true,
      });
    })
  );
  router.post(
    '/invite/control',
    handle((b) => {
      const action = str(b.action) as InviteAction;
      if (!INVITE_ACTIONS.includes(action)) throw new Error('Lệnh không hợp lệ');
      return controlInvites(str(b.nick), action);
    })
  );
  router.post(
    '/invite/drop',
    handle((b) => dropInvites(str(b.nick), strs(b.ids)))
  );
  router.post(
    '/pc-key',
    handle(() => ({ key: pcKey() }))
  );
  return router;
}
