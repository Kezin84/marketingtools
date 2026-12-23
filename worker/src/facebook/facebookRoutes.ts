import { Router, type Request, type Response } from 'express';
import { env } from '../config/env';
import {
  completeLogin,
  connectWithUserToken,
  createLoginUrl,
  disconnectFacebook,
  facebookStatus,
  getAvatars,
  listConversations,
  listMessages,
  markSeen,
  moderateConversation,
  reactToMessage,
  refreshPages,
  saveFacebookConfig,
  sendAttachment,
  sendText,
  setConversationFlags,
  setEnabledPages,
  type FlagPatch,
  type UploadedFile,
} from './facebookService';
import {
  actOnComment,
  markCommentsDone,
  postComments,
  privateReply,
  recentComments,
  writeComment,
} from './facebookComments';
import {
  deletePost,
  getPostJob,
  listPosts,
  startPost,
  updatePost,
  type PostPatch,
} from './facebookPosts';
import {
  checkPersonalAccount,
  getPersonalAvatarBuffer,
  listPersonalAccounts,
  loginPersonalAccount,
  removePersonalAccount,
  testPersonalProxy,
  updatePersonalAccountMeta,
} from './facebookPersonal';
import type { PersonalProxyConfig } from './facebookHttp';
import { waitForEvents } from './facebookWatcher';
import {
  disableInbox,
  enableInbox,
  forgetInbox,
  inboxChats,
  inboxMedia,
  inboxMessages,
  inboxReact,
  inboxRead,
  inboxSend,
  reloginInbox,
  restartInbox,
  submitInboxPin,
  waitForInboxEvents,
} from './personalInbox';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const readFile = (v: unknown): UploadedFile => {
  const f = (v || {}) as Record<string, unknown>;
  return { filename: str(f.filename), mimeType: str(f.mimeType), name: str(f.name).slice(0, 200) };
};

function readPostPatch(body: Record<string, unknown> | undefined): PostPatch {
  return {
    ...(typeof body?.message === 'string' ? { message: body.message } : {}),
    ...(typeof body?.scheduleAt === 'number' ? { scheduleAt: body.scheduleAt } : {}),
    ...(body?.publishNow === true ? { publishNow: true } : {}),
  };
}

function readFlagPatch(body: Record<string, unknown> | undefined): FlagPatch {
  const patch: FlagPatch = {};
  for (const key of ['pinned', 'archived', 'marked'] as const) {
    const v = body?.[key];
    if (typeof v === 'boolean') patch[key] = v;
  }
  for (const key of ['mutedUntil', 'doneAt'] as const) {
    const v = body?.[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= -1) patch[key] = Math.floor(v);
  }
  if (Object.keys(patch).length === 0) throw new Error('Không có gì để đổi');
  return patch;
}

function readProxyBody(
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

/** Gắn SAU requireFirebaseAuth. */
export function createFacebookRouter(): Router {
  const router = Router();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    // Mã Page mở được tin nhắn khách, nên không chạy khi worker cho mọi tài khoản Firebase vào
    if (!env.allowedAdminEmail) {
      res.status(403).json({
        error: 'Worker chưa đặt ALLOWED_ADMIN_EMAIL trong file .env nên phần Facebook bị khóa.',
      });
      return;
    }
    next();
  });

  const handle =
    (fn: (req: Request) => unknown) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        res.json({ ok: true, result: (await fn(req)) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };

  router.get('/status', handle(() => facebookStatus()));
  router.post(
    '/config',
    handle((req) => {
      saveFacebookConfig({
        appId: str(req.body?.appId),
        appSecret: str(req.body?.appSecret),
        configId: str(req.body?.configId),
      });
      return facebookStatus();
    })
  );
  router.post('/login-url', handle((req) => ({ url: createLoginUrl(str(req.body?.redirectUri), req.body?.full === true) })));
  router.post(
    '/login-complete',
    handle(async (req) => {
      await completeLogin(str(req.body?.code), str(req.body?.state));
      return facebookStatus();
    })
  );
  router.post(
    '/connect-token',
    handle(async (req) => {
      const token = str(req.body?.token);
      if (!/^[A-Za-z0-9]{50,1000}$/.test(token)) throw new Error('Mã truy cập không đúng dạng');
      await connectWithUserToken(token);
      return facebookStatus();
    })
  );
  router.post(
    '/refresh-pages',
    handle(async () => {
      await refreshPages();
      return facebookStatus();
    })
  );
  router.post(
    '/pages',
    handle((req) => {
      const ids = Array.isArray(req.body?.enabledIds) ? req.body.enabledIds.map(String) : null;
      if (!ids) throw new Error('Thiếu danh sách Trang');
      setEnabledPages(ids);
      return facebookStatus();
    })
  );
  router.post(
    '/disconnect',
    handle(async () => {
      const { revoked } = await disconnectFacebook();
      return { revoked, status: facebookStatus() };
    })
  );
  router.get(
    '/conversations',
    handle((req) => listConversations(str(req.query.pageId), str(req.query.after)))
  );
  router.get(
    '/events',
    handle((req) =>
      waitForEvents(
        Number(req.query.since) || 0,
        str(req.query.boot),
        req.query.active === '1',
        (fn) => void req.res?.once('close', fn)
      )
    )
  );
  router.get(
    '/messages',
    handle((req) => listMessages(str(req.query.pageId), str(req.query.conversationId)))
  );
  router.get(
    '/avatars',
    handle((req) => getAvatars(str(req.query.pageId), str(req.query.ids).split(',')))
  );
  router.post(
    '/send',
    handle((req) =>
      sendText(
        str(req.body?.pageId),
        str(req.body?.customerId),
        String(req.body?.text ?? ''),
        str(req.body?.replyToId)
      )
    )
  );
  router.post(
    '/send-attachment',
    handle((req) =>
      sendAttachment(str(req.body?.pageId), str(req.body?.customerId), readFile(req.body))
    )
  );
  router.post(
    '/react',
    handle((req) =>
      reactToMessage(
        str(req.body?.pageId),
        str(req.body?.customerId),
        str(req.body?.messageId),
        str(req.body?.reaction)
      )
    )
  );
  router.post(
    '/seen',
    handle((req) => markSeen(str(req.body?.pageId), str(req.body?.customerId)))
  );
  router.post(
    '/flags',
    handle((req) =>
      setConversationFlags(
        str(req.body?.pageId),
        str(req.body?.conversationId),
        readFlagPatch(req.body)
      )
    )
  );
  router.post(
    '/moderate',
    handle((req) =>
      moderateConversation(
        str(req.body?.pageId),
        str(req.body?.conversationId),
        str(req.body?.customerId),
        str(req.body?.kind)
      )
    )
  );

  // Bài đăng
  router.get(
    '/posts',
    handle((req) => listPosts(str(req.query.pageId), str(req.query.kind), str(req.query.after)))
  );
  router.post(
    '/posts/create',
    handle((req) =>
      startPost(str(req.body?.jobId), {
        pageId: str(req.body?.pageId),
        message: String(req.body?.message ?? ''),
        files: Array.isArray(req.body?.files) ? req.body.files.map(readFile) : [],
        scheduleAt: Number(req.body?.scheduleAt) || 0,
        firstComment: String(req.body?.firstComment ?? ''),
      })
    )
  );
  router.get('/posts/job', handle((req) => getPostJob(str(req.query.id))));
  router.post(
    '/posts/update',
    handle((req) =>
      updatePost(str(req.body?.pageId), str(req.body?.postId), readPostPatch(req.body))
    )
  );
  router.post(
    '/posts/delete',
    handle((req) => deletePost(str(req.body?.pageId), str(req.body?.postId)))
  );

  // Bình luận
  router.get('/comments/recent', handle((req) => recentComments(str(req.query.pageId))));
  router.get(
    '/comments/post',
    handle((req) =>
      postComments(str(req.query.pageId), str(req.query.postId), str(req.query.after))
    )
  );
  router.post(
    '/comments/write',
    handle((req) =>
      writeComment(
        str(req.body?.pageId),
        str(req.body?.targetId),
        String(req.body?.text ?? ''),
        req.body?.photo ? readFile(req.body.photo) : undefined
      )
    )
  );
  router.post(
    '/comments/private',
    handle((req) =>
      privateReply(str(req.body?.pageId), str(req.body?.commentId), String(req.body?.text ?? ''))
    )
  );
  router.post(
    '/comments/done',
    handle((req) =>
      markCommentsDone(
        str(req.body?.pageId),
        str(req.body?.commentId),
        Math.max(0, Number(req.body?.at) || 0)
      )
    )
  );
  router.post(
    '/comments/act',
    handle((req) =>
      actOnComment(
        str(req.body?.pageId),
        str(req.body?.commentId),
        str(req.body?.action),
        String(req.body?.text ?? '')
      )
    )
  );

  // Nick cá nhân (đăng nhập bằng Cookie hoặc Access Token)
  router.get('/personal', handle(() => listPersonalAccounts()));
  router.post(
    '/personal/test-proxy',
    handle((req) => testPersonalProxy(readProxyBody(req.body?.proxy) ?? null, str(req.body?.accountId) || undefined))
  );
  router.post(
    '/personal/login',
    handle(async (req) => {
      const rawMode = str(req.body?.mode);
      const mode =
        rawMode === 'token' || rawMode === 'both' ? rawMode : 'cookie';
      const { account, updated } = await loginPersonalAccount({
        mode,
        cookie: typeof req.body?.cookie === 'string' ? req.body.cookie : '',
        token: typeof req.body?.token === 'string' ? req.body.token : '',
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        userAgent: typeof req.body?.userAgent === 'string' ? req.body.userAgent : undefined,
        proxy: readProxyBody(req.body?.proxy),
        accountId: str(req.body?.accountId) || undefined,
      });
      if (mode !== 'token') reloginInbox(account.id);
      return { account, updated, accounts: listPersonalAccounts() };
    })
  );
  router.post(
    '/personal/check',
    handle(async (req) => {
      const account = await checkPersonalAccount(str(req.body?.id));
      return { account, accounts: listPersonalAccounts() };
    })
  );
  router.post(
    '/personal/update',
    handle(async (req) => {
      const account = updatePersonalAccountMeta(str(req.body?.id), {
        ...(typeof req.body?.note === 'string' ? { note: req.body.note } : {}),
        ...(typeof req.body?.userAgent === 'string' ? { userAgent: req.body.userAgent } : {}),
        ...(req.body?.proxy !== undefined ? { proxy: readProxyBody(req.body?.proxy) } : {}),
        ...(req.body?.clearCookie === true ? { clearCookie: true } : {}),
        ...(req.body?.clearToken === true ? { clearToken: true } : {}),
      });
      if (req.body?.clearCookie === true && account.inboxEnabled) await disableInbox(account.id);
      else if (req.body?.proxy !== undefined) void restartInbox(account.id);
      return { account, accounts: listPersonalAccounts() };
    })
  );
  router.post(
    '/personal/delete',
    handle(async (req) => {
      const id = str(req.body?.id);
      const { deleted } = removePersonalAccount(id);
      if (deleted) await forgetInbox(id);
      return { deleted, accounts: listPersonalAccounts() };
    })
  );
  // Tin nhắn Messenger của nick cá nhân
  router.post('/personal/inbox/enable', handle((req) => enableInbox(str(req.body?.id))));
  router.post(
    '/personal/inbox/pin',
    handle((req) => submitInboxPin(str(req.body?.id), str(req.body?.pin)))
  );
  router.post('/personal/inbox/disable', handle((req) => disableInbox(str(req.body?.id))));
  router.get(
    '/personal/inbox/events',
    handle((req) =>
      waitForInboxEvents(Number(req.query.since) || 0, str(req.query.boot), (fn) =>
        void req.res?.once('close', fn)
      )
    )
  );
  router.get('/personal/inbox/chats', handle((req) => inboxChats(str(req.query.id))));
  router.get(
    '/personal/inbox/messages',
    handle((req) =>
      inboxMessages(
        str(req.query.id),
        str(req.query.chat),
        Number(req.query.before) || 0,
        str(req.query.beforeId)
      )
    )
  );
  router.post(
    '/personal/inbox/send',
    handle((req) =>
      inboxSend(str(req.body?.id), {
        chat: str(req.body?.chat),
        text: String(req.body?.text ?? ''),
        replyTo: str(req.body?.replyTo),
        ...(req.body?.file ? { file: readFile(req.body.file) } : {}),
      })
    )
  );
  router.post(
    '/personal/inbox/react',
    handle((req) =>
      inboxReact(str(req.body?.id), str(req.body?.message), str(req.body?.emoji).slice(0, 40))
    )
  );
  router.post(
    '/personal/inbox/read',
    handle((req) => inboxRead(str(req.body?.id), str(req.body?.chat), req.body?.seen === true))
  );
  router.get('/personal/inbox/media', async (req, res) => {
    try {
      const file = await inboxMedia(str(req.query.id), str(req.query.uri));
      // Tệp do người lạ gửi: chỉ ảnh, video, tiếng được mở thẳng, còn lại phải tải về
      const inline = /^(image\/(png|jpeg|gif|webp)|video\/[\w.+-]+|audio\/[\w.+-]+)$/.test(file.mime);
      const name = str(req.query.name).slice(0, 200) || file.name;
      if (!inline) res.attachment(name || 'tep-messenger');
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
  router.get('/personal/:id/avatar', async (req, res) => {
    try {
      const id = str(req.params.id);
      const img = await getPersonalAvatarBuffer(id, req.query.refresh === '1');
      if (!img) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', img.contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(img.buffer);
    } catch {
      res.status(404).end();
    }
  });

  return router;
}
