import path from 'node:path';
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
  hideMessage,
  listMessages,
  markSeen,
  moderateConversation,
  reactToMessage,
  refreshPages,
  removeCookiePage,
  saveFacebookConfig,
  sendAttachment,
  sendText,
  setConversationFlags,
  setEnabledPages,
  type FlagPatch,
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
  exportPersonalSessionForBrowser,
  getPersonalAvatarBuffer,
  listPersonalAccounts,
  loginPersonalAccount,
  removePersonalAccount,
  testPersonalProxy,
  updatePersonalAccountMeta,
} from './facebookPersonal';
import { cancelFacebookQr, facebookQrStatus, startFacebookQr } from './facebookQr';
import { mountInboxRoutes, readFile, readProxyBody, str } from '../inbox/inboxRoutes';
import { waitForEvents } from './facebookWatcher';
import { releasePageCalls, setPageCalls } from './pageCallApi';
import { getFacebookAutoReply, notePageReply, saveFacebookAutoReply } from './facebookAutoReply';
import {
  disableInbox,
  enableInbox,
  forgetInbox,
  messengerInbox,
  reloginInbox,
  restartInbox,
  submitInboxPin,
} from './personalInbox';
import {
  addPagePost,
  addPostByUrl,
  answerReminder,
  bumpState,
  deletePost as deleteBump,
  findStickers,
  listStickerPacks,
  listStickers,
  resumeActor,
  savePost as saveBump,
  trial,
} from './bumpPosts';
import {
  addPersonalWallPost,
  forgetPersonalWall,
  getPersonalWall,
  refreshPersonalWall,
  reloadPersonalWallPost,
  replyPersonalComment,
} from './personalComments';
import {
  createPersonalPost,
  deletePersonalPost,
  listPersonalPosts,
  markPersonalPostDone,
  updatePersonalPost,
} from './personalPosts';
import { checkPageRole, readJoinedGroups, readPageGroups } from './personalGroups';
import { importPagesFromNick } from './personalPages';
import { keepRemoteFile } from '../utils/keepFile';
import { findPages, readExtras } from './postExtras';
import {
  createStories,
  deleteStories,
  listStories,
  markStoryDone,
  retryStories,
} from './storyQueue';

/** Chỉ tải từ máy chủ tệp của Facebook */
function keepPageFile(raw: string, name: string) {
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (url?.protocol !== 'https:' || !/\.(fbcdn\.net|fbsbx\.com)$/.test(url.hostname)) {
    throw new Error('Tệp này không nằm trên Facebook');
  }
  const type = path.extname(name || url.pathname).toLowerCase();
  const kind = /^\.(jpe?g|png|webp|gif)$/.test(type)
    ? 'image'
    : type === '.mp4'
      ? 'video'
      : /^\.(mp3|m4a|aac|ogg|opus|wav)$/.test(type)
        ? 'audio'
        : 'file';
  return keepRemoteFile({ url, kind, name, from: 'Facebook', noRedirect: true });
}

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
  for (const key of ['mutedUntil', 'doneAt', 'seenAt'] as const) {
    const v = body?.[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= -1) patch[key] = Math.floor(v);
  }
  if (Object.keys(patch).length === 0) throw new Error('Không có gì để đổi');
  return patch;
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
  // Cất tệp khách gửi cho Trang vào Kho nội dung
  router.post('/keep', handle((req) => keepPageFile(str(req.body?.url), str(req.body?.name))));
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
    handle(async (req) => {
      const ids = Array.isArray(req.body?.enabledIds) ? req.body.enabledIds.map(String) : null;
      if (!ids) throw new Error('Thiếu danh sách Trang');
      await releasePageCalls(ids);
      setEnabledPages(ids);
      return facebookStatus();
    })
  );
  router.post(
    '/pages/remove',
    handle((req) => {
      removeCookiePage(str(req.body?.pageId));
      return facebookStatus();
    })
  );
  router.post(
    '/page-calls',
    handle(async (req) => {
      await setPageCalls(str(req.body?.pageId), req.body?.on === true, str(req.body?.base));
      return facebookStatus();
    })
  );
  router.post(
    '/disconnect',
    handle(async () => {
      await releasePageCalls();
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
    handle((req) => {
      const pageId = str(req.body?.pageId);
      const customerId = str(req.body?.customerId);
      notePageReply(pageId, customerId);
      return sendText(pageId, customerId, String(req.body?.text ?? ''), str(req.body?.replyToId));
    })
  );
  router.post(
    '/send-attachment',
    handle((req) => {
      const pageId = str(req.body?.pageId);
      const customerId = str(req.body?.customerId);
      notePageReply(pageId, customerId);
      return sendAttachment(pageId, customerId, readFile(req.body));
    })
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
    '/messages/hide',
    handle((req) => hideMessage(str(req.body?.pageId), str(req.body?.messageId)))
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
        extras: readExtras(req.body?.extras),
      })
    )
  );
  router.get(
    '/pages/find',
    handle((req) => findPages(str(req.query.q), req.query.places === '1'))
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

  // Tự động trả lời
  router.get('/auto-reply', handle(() => getFacebookAutoReply()));
  router.post(
    '/auto-reply/settings',
    handle((req) => saveFacebookAutoReply(req.body?.settings))
  );

  // Story và reel, nhiều Trang và nick trong một lượt
  const readIds = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : []);
  router.get('/stories', handle(() => listStories()));
  router.post(
    '/stories/create',
    handle((req) =>
      createStories({
        batchId: str(req.body?.batchId),
        kind: req.body?.kind === 'reel' ? 'reel' : 'story',
        targets: (Array.isArray(req.body?.targets) ? req.body.targets : []).map(
          (t: Record<string, unknown> | null) => ({
            type: t?.type === 'nick' ? 'nick' : 'page',
            id: str(t?.id),
          })
        ),
        text: String(req.body?.text ?? ''),
        files: Array.isArray(req.body?.files) ? req.body.files.map(readFile) : [],
        at: Number(req.body?.at) || 0,
        gapMinutes: Number(req.body?.gapMinutes ?? 0),
      })
    )
  );
  router.post('/stories/delete', handle((req) => deleteStories(readIds(req.body?.ids))));
  router.post('/stories/retry', handle((req) => retryStories(readIds(req.body?.ids))));
  router.post('/stories/done', handle((req) => markStoryDone(str(req.body?.id))));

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
    '/personal/export-session',
    handle((req) => exportPersonalSessionForBrowser(str(req.body?.id)))
  );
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
    '/personal/qr/start',
    handle((req) =>
      startFacebookQr(
        {
          accountId: str(req.body?.accountId),
          note: typeof req.body?.note === 'string' ? req.body.note : undefined,
          userAgent: str(req.body?.userAgent) || undefined,
          proxy: readProxyBody(req.body?.proxy),
        },
        reloginInbox
      )
    )
  );
  router.post(
    '/personal/qr/status',
    handle((req) => facebookQrStatus(str(req.body?.job)))
  );
  router.post(
    '/personal/qr/cancel',
    handle((req) => cancelFacebookQr(str(req.body?.job)))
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
      if (deleted) {
        forgetPersonalWall(id);
        await forgetInbox(id);
      }
      return { deleted, accounts: listPersonalAccounts() };
    })
  );
  // Bài đăng lên tường nick cá nhân
  router.get('/personal/posts', handle(() => listPersonalPosts()));
  router.post(
    '/personal/posts/create',
    handle((req) => {
      const audience = str(req.body?.audience);
      return createPersonalPost({
        id: str(req.body?.id),
        accountId: str(req.body?.accountId),
        mode: req.body?.mode === 'auto' ? 'auto' : 'remind',
        text: String(req.body?.text ?? ''),
        files: Array.isArray(req.body?.files) ? req.body.files.map(readFile) : [],
        // Giá trị lạ thì về mức kín nhất
        audience: audience === 'EVERYONE' || audience === 'FRIENDS' ? audience : 'SELF',
        at: Number(req.body?.at) || 0,
        extras: readExtras(req.body?.extras),
      });
    })
  );
  router.post(
    '/personal/posts/update',
    handle((req) =>
      updatePersonalPost(str(req.body?.id), {
        at: Number(req.body?.at) || 0,
        ...(typeof req.body?.text === 'string' ? { text: req.body.text } : {}),
      })
    )
  );
  router.post('/personal/posts/delete', handle((req) => deletePersonalPost(str(req.body?.id))));
  router.post('/personal/posts/done', handle((req) => markPersonalPostDone(str(req.body?.id))));

  // Nhóm mà nick đã tham gia
  router.post('/personal/groups', handle((req) => readJoinedGroups(str(req.body?.id))));
  // Đường dẫn riêng để worker bản cũ không trả nhầm nhóm của nick
  router.post(
    '/personal/page-groups',
    handle((req) => readPageGroups(str(req.body?.id), str(req.body?.pageId)))
  );

  // Nick có quản lý Trang không
  router.post(
    '/personal/page-role',
    handle(async (req) => {
      await checkPageRole(str(req.body?.id), str(req.body?.pageId));
      return listPersonalAccounts();
    })
  );

  // Lấy danh sách Trang mà nick cá nhân đang quản lý bằng cookie
  router.post(
    '/personal/pages',
    handle(async (req) => {
      const res = await importPagesFromNick(str(req.body?.id));
      return { ...res, status: facebookStatus(), accounts: listPersonalAccounts() };
    })
  );

  // Bình luận trên tường nick cá nhân
  router.get('/personal/comments', handle((req) => getPersonalWall(str(req.query.id))));
  router.post('/personal/comments/refresh', handle((req) => refreshPersonalWall(str(req.body?.id))));
  router.post(
    '/personal/comments/add',
    handle((req) => addPersonalWallPost(str(req.body?.id), str(req.body?.url)))
  );
  router.post(
    '/personal/comments/reload',
    handle((req) => reloadPersonalWallPost(str(req.body?.id), str(req.body?.postId)))
  );
  router.post(
    '/personal/comments/reply',
    handle((req) =>
      replyPersonalComment(str(req.body?.id), {
        postId: str(req.body?.postId),
        commentId: str(req.body?.commentId),
        text: String(req.body?.text ?? ''),
        photo: req.body?.photo ? readFile(req.body.photo) : undefined,
      })
    )
  );

  // Bình luận cho bài đã đăng nổi lên lại
  router.get('/bump', handle(() => bumpState()));
  router.post(
    '/bump/add',
    handle((req) =>
      str(req.body?.pageId)
        ? addPagePost(str(req.body.pageId), str(req.body?.postId))
        : addPostByUrl(str(req.body?.nickId), str(req.body?.url))
    )
  );
  router.post('/bump/save', handle((req) => saveBump(str(req.body?.id), req.body?.patch || {})));
  router.post('/bump/delete', handle((req) => deleteBump(str(req.body?.id))));
  router.post(
    '/bump/trial',
    handle((req) => trial(str(req.body?.id), req.body?.actor, str(req.body?.lineId)))
  );
  router.post(
    '/bump/answer',
    handle((req) => answerReminder(str(req.body?.id), req.body?.done === true))
  );
  router.post('/bump/resume', handle((req) => resumeActor(str(req.body?.key))));
  router.post(
    '/bump/stickers',
    handle(async (req) => {
      const nickId = str(req.body?.nickId);
      if (str(req.body?.packId)) return { stickers: await listStickers(nickId, str(req.body.packId)) };
      if (str(req.body?.query)) return { stickers: await findStickers(nickId, str(req.body.query)) };
      return { packs: await listStickerPacks(nickId) };
    })
  );

  // Tin nhắn Messenger của nick cá nhân
  router.post('/personal/inbox/enable', handle((req) => enableInbox(str(req.body?.id))));
  router.post(
    '/personal/inbox/pin',
    handle((req) => submitInboxPin(str(req.body?.id), str(req.body?.pin)))
  );
  router.post('/personal/inbox/disable', handle((req) => disableInbox(str(req.body?.id))));
  mountInboxRoutes(router, '/personal/inbox', messengerInbox);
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
