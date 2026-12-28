import type { Request, Response, Router } from 'express';
import type { PersonalProxyConfig } from '../facebook/facebookHttp';
import type { UploadedFile } from '../facebook/facebookService';
import { readVoice } from '../utils/voice';
import type { InboxMention, NickInbox } from './nickInbox';

/** Đường dẫn tin nhắn dùng chung cho Messenger và Instagram. */

export const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export const readFile = (v: unknown): UploadedFile => {
  const f = (v || {}) as Record<string, unknown>;
  const voice = readVoice(f.voice);
  return {
    filename: str(f.filename),
    mimeType: str(f.mimeType),
    name: str(f.name).slice(0, 200),
    ...(f.alt ? { alt: str(f.alt).slice(0, 1000) } : {}),
    ...(voice ? { voice } : {}),
  };
};

const MAX_MENTIONS = 50;
/** Chỉ giữ chỗ tag đúng là một chữ "@..." trong tin */
export const readMentions = (v: unknown, said: string): InboxMention[] =>
  (Array.isArray(v) ? v : [])
    .slice(0, MAX_MENTIONS)
    .map((x: Record<string, unknown> | null) => ({
      id: str(x?.id),
      offset: Number(x?.offset),
      length: Number(x?.length),
    }))
    .filter(
      (m) =>
        m.id &&
        Number.isInteger(m.offset) &&
        Number.isInteger(m.length) &&
        m.length > 1 &&
        m.offset + m.length <= said.length &&
        said[m.offset] === '@'
    );

export function readProxyBody(
  raw: unknown
): string | Partial<PersonalProxyConfig> | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const rawType = str(o.type).toLowerCase();
    const type: PersonalProxyConfig['type'] =
      rawType === 'socks5' || rawType === 'https' ? rawType : 'http';
    return {
      enabled: o.enabled === true,
      type,
      host: str(o.host),
      port: Number(o.port) || 0,
      ...(typeof o.username === 'string' ? { username: o.username } : {}),
      ...(typeof o.password === 'string' ? { password: o.password } : {}),
    };
  }
  return undefined;
}

export const handle =
  (fn: (req: Request) => unknown) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      res.json({ ok: true, result: (await fn(req)) ?? null });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  };

export function mountInboxRoutes(router: Router, prefix: string, inbox: NickInbox): void {
  router.get(
    `${prefix}/events`,
    handle((req) =>
      inbox.waitForInboxEvents(
        Number(req.query.since) || 0,
        str(req.query.boot),
        (fn) => void req.res?.once('close', fn)
      )
    )
  );
  router.get(
    `${prefix}/presence`,
    handle((req) => inbox.inboxPresence(str(req.query.id), str(req.query.chat)))
  );
  router.get(
    `${prefix}/chats`,
    handle((req) => inbox.inboxChats(str(req.query.id)))
  );
  router.get(
    `${prefix}/messages`,
    handle((req) =>
      inbox.inboxMessages(
        str(req.query.id),
        str(req.query.chat),
        Number(req.query.before) || 0,
        str(req.query.beforeId)
      )
    )
  );
  router.get(
    `${prefix}/members`,
    handle((req) => inbox.inboxMembers(str(req.query.id), str(req.query.chat)))
  );
  // Nhắn riêng với một người trong nhóm
  router.post(
    `${prefix}/person`,
    handle((req) => inbox.inboxPerson(str(req.body?.id), str(req.body?.member)))
  );
  router.post(
    `${prefix}/send`,
    handle((req) => {
      const text = String(req.body?.text ?? '');
      const mentions = readMentions(req.body?.mentions, text);
      return inbox.inboxSend(str(req.body?.id), {
        chat: str(req.body?.chat),
        text,
        replyTo: str(req.body?.replyTo),
        ...(req.body?.file ? { file: readFile(req.body.file) } : {}),
        ...(mentions.length ? { mentions } : {}),
      });
    })
  );
  router.post(
    `${prefix}/react`,
    handle((req) =>
      inbox.inboxReact(str(req.body?.id), str(req.body?.message), str(req.body?.emoji).slice(0, 40))
    )
  );
  router.post(
    `${prefix}/remove`,
    handle((req) =>
      inbox.inboxRemove(str(req.body?.id), str(req.body?.message), req.body?.all === true)
    )
  );
  router.post(
    `${prefix}/read`,
    handle((req) =>
      inbox.inboxRead(str(req.body?.id), str(req.body?.chat), req.body?.seen === true)
    )
  );
  router.get(`${prefix}/media`, async (req, res) => {
    try {
      const file = await inbox.inboxMedia(str(req.query.id), str(req.query.uri));
      // Tệp do người lạ gửi: chỉ ảnh, video, tiếng được mở thẳng, còn lại phải tải về
      const inline = /^(image\/(png|jpeg|gif|webp)|video\/[\w.+-]+|audio\/[\w.+-]+)$/.test(
        file.mime
      );
      const name = str(req.query.name).slice(0, 200) || file.name;
      if (!inline) res.attachment(name || `tep-${inbox.platform}`);
      res.setHeader('Content-Type', inline ? file.mime : 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.sendFile(file.path, { dotfiles: 'allow', cacheControl: false }, (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });
}
