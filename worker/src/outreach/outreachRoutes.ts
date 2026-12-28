import express, { Router, type Request, type Response } from 'express';
import type { UploadedFile } from '../facebook/facebookService';
import { outreachChannel, type OutreachPlatform } from './outreachChannels';
import {
  controlCampaign,
  createCampaign,
  outreachPeople,
  outreachRecipients,
  outreachSentTo,
  outreachState,
  testOutreach,
  type CampaignAction,
} from './outreachEngine';

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): Raw[] =>
  Array.isArray(v) ? v.filter((x): x is Raw => Boolean(x) && typeof x === 'object') : [];
const ACTIONS: CampaignAction[] = ['pause', 'resume', 'now', 'stop', 'retry', 'delete'];

const toFile = (f: Raw): UploadedFile => ({
  filename: str(f.filename),
  mimeType: str(f.mimeType),
  name: str(f.name),
});
const toVariant = (v: Raw) => ({ text: str(v.text), files: list(v.files).map(toFile) });
function toPlatform(v: unknown): OutreachPlatform {
  outreachChannel(str(v));
  return v as OutreachPlatform;
}

export function createOutreachRouter(): Router {
  const router = Router();
  // Danh sách người nhận dài hơn các lệnh khác
  router.use(express.json({ limit: '1mb' }));
  const handle =
    (fn: (body: Raw) => unknown) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Raw;
        res.json({ ok: true, result: (await fn(body)) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };

  router.post(
    '/state',
    handle((b) => outreachState((Array.isArray(b.platforms) ? b.platforms : []).map(toPlatform)))
  );
  router.post(
    '/recipients',
    handle((b) => outreachRecipients(str(b.id)))
  );
  router.post(
    '/people',
    handle((b) => outreachPeople(str(b.platform), str(b.account)))
  );
  router.post(
    '/sent',
    handle((b) =>
      outreachSentTo(
        str(b.platform),
        list(b.people).map((p) => ({ to: str(p.to), account: str(p.account) }))
      )
    )
  );
  router.post(
    '/test',
    handle((b) =>
      testOutreach({
        platform: toPlatform(b.platform),
        account: str(b.account),
        to: str(b.to),
        name: str(b.name),
        variant: toVariant((b.variant || {}) as Raw),
      })
    )
  );
  router.post(
    '/create',
    handle((b) =>
      createCampaign({
        platform: toPlatform(b.platform),
        name: str(b.name),
        nicks: Array.isArray(b.nicks) ? b.nicks.map(str) : [],
        recipients: list(b.recipients).map((r) => ({
          to: str(r.to),
          name: str(r.name),
          account: str(r.account),
          until: Number(r.until) || 0,
          ref: str(r.ref),
        })),
        variants: list(b.variants).map(toVariant),
        order: b.order === 'random' ? 'random' : 'round',
        minSec: Number(b.minSec),
        maxSec: Number(b.maxSec),
        perNick: Number(b.perNick),
        skipSent: b.skipSent !== false,
        skipDays: Number(b.skipDays) || 0,
        skipKnown: b.skipKnown !== false,
        skipBad: b.skipBad === true,
        tags: Array.isArray(b.tags) ? b.tags.map(str).filter(Boolean).slice(0, 20) : [],
        startAt: Number(b.startAt) || 0,
      })
    )
  );
  router.post(
    '/control',
    handle((b) => {
      const action = ACTIONS.find((a) => a === b.action);
      if (!action) throw new Error('Lệnh không đúng');
      controlCampaign(str(b.id), action);
    })
  );
  return router;
}
