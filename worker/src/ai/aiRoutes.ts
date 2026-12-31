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
import {
  aiModelsView,
  changeAiKey,
  deleteAiModel,
  orderAiModels,
  saveAiModel,
  switchAiModel,
  testAiModel,
} from './aiModels';
import { listAiExchanges, readAiExchange } from './aiExchanges';
import { spinText } from './aiSpin';
import { deleteAiScript, listAiScripts, saveAiScript } from './aiScripts';
import {
  saveTranslateSettings,
  translateSettingsView,
  translateText,
  type TranslateDirection,
  type TranslateMode,
} from './aiTranslate';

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
  router.get(
    '/models',
    handle(() => aiModelsView())
  );
  router.post(
    '/models/save',
    handle((b) => saveAiModel(b))
  );
  router.post(
    '/models/switch',
    handle((b) => switchAiModel(str(b.id), b.on === true))
  );
  router.post(
    '/models/order',
    handle((b) => orderAiModels(Array.isArray(b.ids) ? b.ids.map(str) : []))
  );
  router.post(
    '/models/test',
    handle((b) => testAiModel(str(b.id)))
  );
  router.post(
    '/models/delete',
    handle((b) => deleteAiModel(str(b.id)))
  );
  router.post(
    '/models/key',
    handle((b) => changeAiKey(str(b.provider), str(b.apiKey)))
  );
  router.post(
    '/accounts',
    handle((b) => {
      const keys = Array.isArray(b.keys) ? b.keys.map(str).filter(Boolean) : [];
      if (keys.length === 0) throw new Error('Chưa chọn nick nào');
      const mode = MODES.find((m) => m === b.mode);
      if (b.mode !== undefined && !mode) throw new Error('Chế độ không đúng');
      setAiAccounts(keys, {
        mode,
        ...(typeof b.note === 'string' ? { note: b.note } : {}),
        ...(typeof b.noReview === 'boolean' ? { noReview: b.noReview } : {}),
      });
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
  router.post(
    '/spin',
    handle((b) =>
      spinText({
        text: str(b.text),
        count: Number(b.count),
        tone: str(b.tone),
        html: b.html === true,
        oneLine: b.oneLine === true,
        many: b.many === true,
        max: Number(b.max) || 0,
        avoid: Array.isArray(b.avoid) ? b.avoid.map(str) : [],
      })
    )
  );
  router.get(
    '/scripts',
    handle(() => listAiScripts())
  );
  router.post(
    '/scripts/save',
    handle((b) => saveAiScript(b))
  );
  router.post(
    '/scripts/delete',
    handle((b) => deleteAiScript(str(b.id)))
  );
  router.post(
    '/exchanges',
    handle((b) => listAiExchanges(str(b.group), str(b.account)))
  );
  router.post(
    '/exchange',
    handle((b) => readAiExchange(str(b.id)))
  );
  router.get(
    '/translate/settings',
    handle(() => translateSettingsView())
  );
  router.post(
    '/translate/settings',
    handle((b) => saveTranslateSettings(b))
  );
  router.post(
    '/translate',
    handle((b) =>
      translateText({
        text: str(b.text),
        targetLang: str(b.targetLang) || 'vi',
        targetName: str(b.targetName) || undefined,
        sourceLang: str(b.sourceLang) || undefined,
        direction: (str(b.direction) === 'out' ? 'out' : 'in') as TranslateDirection,
        context: Array.isArray(b.context) ? b.context.map(str) : undefined,
        mode: (str(b.mode) || undefined) as TranslateMode | undefined,
      })
    )
  );
  return router;
}
