import { Router, type Request, type Response } from 'express';
import {
  aiSettingsView,
  aiStateView,
  dropAiDraft,
  muteAiChat,
  redoAiDraft,
  saveAiSettings,
  sendAiDraft,
  setAiAccounts,
  testAi,
  type AiMode,
} from './aiReply';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const MODES: AiMode[] = ['off', 'draft', 'auto'];

export function createAiRouter(): Router {
  const router = Router();
  const handle =
    (fn: (body: Record<string, unknown>) => unknown) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
        res.json({ ok: true, result: (await fn(body)) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };

  router.get(
    '/state',
    handle(() => aiStateView())
  );
  router.get(
    '/settings',
    handle(() => aiSettingsView())
  );
  router.post(
    '/settings',
    handle((b) => saveAiSettings(b))
  );
  router.post(
    '/accounts',
    handle((b) => {
      const keys = Array.isArray(b.keys) ? b.keys.map(str).filter(Boolean) : [];
      if (keys.length === 0) throw new Error('Chưa chọn nick nào');
      const mode = MODES.find((m) => m === b.mode);
      if (b.mode !== undefined && !mode) throw new Error('Chế độ không đúng');
      setAiAccounts(keys, { mode, ...(typeof b.note === 'string' ? { note: b.note } : {}) });
      return aiStateView();
    })
  );
  router.post(
    '/draft/send',
    handle((b) => sendAiDraft(str(b.id), str(b.text)))
  );
  router.post(
    '/draft/drop',
    handle((b) => dropAiDraft(str(b.id)))
  );
  router.post(
    '/draft/redo',
    handle((b) => redoAiDraft(str(b.id), str(b.hint)))
  );
  router.post(
    '/mute',
    handle((b) =>
      muteAiChat(
        { platform: str(b.platform), account: str(b.account), chat: str(b.chat), name: str(b.name) },
        b.on === true
      )
    )
  );
  router.post(
    '/test',
    handle((b) => testAi(str(b.account), str(b.text)))
  );
  return router;
}
