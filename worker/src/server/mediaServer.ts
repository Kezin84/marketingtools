import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import { Api, utils } from 'teleproto';
import { env } from '../config/env';
import { getAuth, isFirestoreQuotaExceeded } from '../db/firebase';
import { executeCommandDirect } from '../commands/commandProcessor';
import { createFacebookRouter } from '../facebook/facebookRoutes';
import { createPcPowerRouter } from './pcPowerRoutes';
import { createSharedPcRouter } from './sharedPcRoutes';
import { chatSwitchView, setChatSwitch } from '../autoReply/chatSwitch';
import { startZaloAutoReply } from '../zalo/zaloAutoReply';
import { startZaloChats } from '../zalo/zaloChat';
import { startFriendQueue } from '../zalo/zaloFriendQueue';
import { createPostRunRouter } from '../telegram/postRunRoutes';
import { startPostRuns } from '../telegram/postRuns';
import { startZaloPosts } from '../zalo/zaloPosts';
import { handle as handleJson, str } from '../inbox/inboxRoutes';
import { openLink } from '../links/openLink';
import { createZaloRouter } from '../zalo/zaloRoutes';
import { createAiRouter } from '../ai/aiRoutes';
import { createCallRouter } from '../calls/callRoutes';
import { createMediaRouter, MEDIA_PATH, serveMediaSockets } from '../calls/mediaLink';
import { registerPageCalls } from '../calls/pageCalls';
import { registerTelegramCalls } from '../calls/telegramCalls';
import { registerWhatsAppCalls } from '../calls/whatsappCalls';
import { registerZaloCalls } from '../calls/zaloCalls';
import { startFacebookAutoReply } from '../facebook/facebookAutoReply';
import { startFacebookWatcher } from '../facebook/facebookWatcher';
import { createPageHookRouter, PAGE_HOOK_PATH } from '../facebook/pageCallApi';
import { startPersonalInboxes } from '../facebook/personalInbox';
import { createCookieNickRouter } from '../inbox/cookieNickRoutes';
import { instagramNicks } from '../instagram/instagram';
import { threadsNicks } from '../threads/threads';
import { whatsappNicks } from '../whatsapp/whatsapp';
import { createWhatsAppRouter } from '../whatsapp/whatsappRoutes';
import { formatUserStatusLabel, getTelegramPresence } from '../telegram/presence';
import { startBump } from '../facebook/bumpPosts';
import { createCommentRunRouter } from '../facebook/commentRunRoutes';
import { startCommentRuns } from '../facebook/commentRuns';
import { startInvites } from '../facebook/peopleInvites';
import { createPeoplePcRouter, startPeoplePc } from '../facebook/peoplePc';
import { createPeopleRouter } from '../facebook/peopleRoutes';
import { startScans } from '../facebook/peopleScans';
import { createGroupRoamRouter } from '../facebook/groupRoamRoutes';
import { startGroupRoams } from '../facebook/groupRoams';
import { createGroupRunRouter } from '../facebook/groupRunRoutes';
import { startGroupRuns } from '../facebook/groupRuns';
import { startCookiePagePosts } from '../facebook/pageCookiePosts';
import { startPersonalPosts } from '../facebook/personalPosts';
import { startOutreach } from '../outreach/outreachEngine';
import { createOutreachRouter } from '../outreach/outreachRoutes';
import { startStories } from '../facebook/storyQueue';
import { accountManager } from '../telegram/accountManager';
import { createChatBookRouter } from '../telegram/chatBookRoutes';
import { entityHasPhoto } from '../telegram/dialogSync';
import {
  getBatchMainOutboxStatus,
  getChatOutboxReadStatus,
  type BatchOutboxRequestItem,
} from '../telegram/readReceipts';
import { documentThumb } from '../telegram/messageMedia';
import { createChatStickerRouter } from '../stickers/chatStickerRoutes';
import { createStickerRouter } from '../telegram/stickerRoutes';
import { downloadStoryMediaBuffer } from '../telegram/storyEngine';
import type { MediaAttachment } from '../types';
import { proveDirectRoute, sendDirectRoute, timeReplies } from './directRoute';
import { sendAllEvents } from './eventLine';
import { createPushRouter, type PushImage } from './pushMedia';
import {
  removeWorkerAsrModels,
  setWorkerAsrEnabled,
  startWorkerAsrInstall,
  workerAsrStatus,
} from '../voice/tinyasr';

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').slice(0, 12);
    const id = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    cb(null, `${id}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB per file
    files: 10,
  },
});

async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const idToken = bearer || queryToken;

    if (!idToken) {
      res.status(401).json({ error: 'Thiếu Firebase ID Token' });
      return;
    }

    const decoded = await getAuth().verifyIdToken(idToken);
    if (
      env.allowedAdminEmail &&
      (decoded.email || '').toLowerCase() !== env.allowedAdminEmail
    ) {
      res.status(403).json({ error: 'Tài khoản không có quyền truy cập Worker này' });
      return;
    }

    next();
  } catch (err) {
    res.status(401).json({ error: `Xác thực thất bại: ${(err as Error).message}` });
  }
}

const inflightAvatars = new Map<string, Promise<Buffer | null>>();

interface CachedParticipantsEntry {
  fetchedAt: number;
  members: Array<{
    id: string;
    name: string;
    username: string | null;
    hasPhoto: boolean;
    isBot: boolean;
  }>;
}
const participantsCache = new Map<string, CachedParticipantsEntry>();

interface CachedEntityProfileEntry {
  fetchedAt: number;
  profile: Record<string, unknown>;
}
const entityProfileCache = new Map<string, CachedEntityProfileEntry>();

const MAX_MEDIA_CACHE_BYTES = 300 * 1024 * 1024; // Cap worker/data/cache at 300 MB (safe for 15 GB VPS)
const MAX_SINGLE_CACHE_FILE_BYTES = 60 * 1024 * 1024; // Do not persist huge videos (> 60 MB) to disk cache
let lastCachePruneAt = 0;

function pruneMediaCache(force = false): void {
  const now = Date.now();
  if (!force && now - lastCachePruneAt < 5 * 60_000) return;
  lastCachePruneAt = now;

  try {
    if (!fs.existsSync(env.cacheDir)) return;
    const entries = fs
      .readdirSync(env.cacheDir)
      .map((name) => {
        const fullPath = path.join(env.cacheDir, name);
        try {
          const st = fs.statSync(fullPath);
          if (!st.isFile()) return null;
          return { fullPath, size: st.size, mtimeMs: st.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { fullPath: string; size: number; mtimeMs: number } => Boolean(x));

    let totalBytes = entries.reduce((sum, f) => sum + f.size, 0);
    if (totalBytes <= MAX_MEDIA_CACHE_BYTES) return;

    // Delete oldest files first until under 80% of cap
    const targetBytes = Math.floor(MAX_MEDIA_CACHE_BYTES * 0.8);
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let removed = 0;
    for (const file of entries) {
      if (totalBytes <= targetBytes) break;
      try {
        fs.unlinkSync(file.fullPath);
        totalBytes -= file.size;
        removed++;
      } catch {
        // Ignore locked file
      }
    }
    if (removed > 0) {
      console.log(
        `[MediaCache] Đã tự động dọn ${removed} file cache cũ (còn ${Math.round(totalBytes / 1024 / 1024)} MB / 300 MB).`
      );
    }
  } catch {
    // Ignore cache prune errors
  }
}

const mediaCacheKey = (accountId: string, chatId: string, msgId: number): string =>
  `${path.basename(String(accountId || ''))}_${chatId.replace(/[^a-zA-Z0-9-]/g, '')}_${msgId}`;

interface LoadedMedia {
  mimeType: string;
  /** Tệp đã nằm trong bộ nhớ đệm, còn tệp quá lớn thì chỉ có nội dung */
  path?: string;
  buffer?: Buffer;
}
const inflightMedia = new Map<string, Promise<LoadedMedia | null>>();

/** Tệp hoặc ảnh nhỏ (thumb) của một tin nhắn, trình duyệt hỏi dồn thì chỉ tải một lần */
function loadMessageMedia(
  accountId: string,
  chatId: string,
  msgId: number,
  thumb: boolean,
  refresh: boolean
): Promise<LoadedMedia | null> {
  const cacheKey = mediaCacheKey(accountId, chatId, msgId) + (thumb ? '_thumb' : '');
  const metaPath = path.join(env.cacheDir, `${cacheKey}.json`);
  const binPath = path.join(env.cacheDir, `${cacheKey}.bin`);
  if (!refresh && fs.existsSync(metaPath) && fs.existsSync(binPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { mimeType?: string };
    return Promise.resolve({
      mimeType: meta.mimeType || 'application/octet-stream',
      path: binPath,
    });
  }
  const running = inflightMedia.get(cacheKey);
  if (running) return running;

  const job = (async (): Promise<LoadedMedia | null> => {
    const client = accountManager.requireOnlineClient(accountId);
    const peer = await accountManager.resolveInputPeer(client, chatId);
    const [msg] = await client.getMessages(peer, { ids: [msgId] });
    if (!msg?.media) return null;
    const doc =
      msg.media instanceof Api.MessageMediaDocument && msg.media.document instanceof Api.Document
        ? msg.media.document
        : null;
    const small = thumb && doc ? documentThumb(doc) : null;
    if (thumb && !small) return null;

    const isPhoto = Boolean(small) || msg.media instanceof Api.MessageMediaPhoto;
    const mimeType = isPhoto ? 'image/jpeg' : doc?.mimeType || 'application/octet-stream';
    const buffer = await client.downloadMedia(msg, small ? { thumb: small } : {});
    if (!Buffer.isBuffer(buffer)) throw new Error('Không tải được media từ Telegram');
    if (buffer.length > MAX_SINGLE_CACHE_FILE_BYTES) return { mimeType, buffer };
    try {
      fs.writeFileSync(binPath, buffer);
      fs.writeFileSync(metaPath, JSON.stringify({ mimeType }));
      pruneMediaCache(false);
      return { mimeType, path: binPath };
    } catch {
      // Bộ nhớ điện thoại đầy thì trả thẳng nội dung
      return { mimeType, buffer };
    }
  })().finally(() => inflightMedia.delete(cacheKey));
  inflightMedia.set(cacheKey, job);
  return job;
}

export function invalidateTelegramMediaCache(
  accountId: string,
  chatId: string,
  msgId: number
): void {
  const cacheKey = mediaCacheKey(accountId, chatId, msgId);
  for (const name of ['.json', '.bin', '_thumb.json', '_thumb.bin']) {
    try {
      fs.rmSync(path.join(env.cacheDir, cacheKey + name), { force: true });
    } catch {
      // Ignore cache unlink errors
    }
  }
}

/** Ảnh đại diện của khách, nhóm hoặc chính nick ("me"). Có ảnh nhớ 24 giờ, không có ảnh nhớ 12 giờ */
async function loadAvatar(
  accountId: string,
  entityId: string,
  refresh = false
): Promise<Buffer | null> {
  const cacheKey = `avatar_${path.basename(accountId)}_${entityId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const jpgPath = path.join(env.cacheDir, `${cacheKey}.jpg`);
  const nonePath = path.join(env.cacheDir, `${cacheKey}.none`);
  const fresh = (file: string, hours: number): boolean =>
    fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < hours * 60 * 60 * 1000;
  if (!refresh) {
    if (fresh(jpgPath, 24)) return fs.promises.readFile(jpgPath);
    if (fresh(nonePath, 12)) return null;
  }
  const running = inflightAvatars.get(cacheKey);
  if (running) return running;
  const job = (async () => {
    const client = accountManager.requireOnlineClient(accountId);
    const target =
      entityId === 'me' ? 'me' : await accountManager.resolveInputPeer(client, entityId);
    const result = await client.downloadProfilePhoto(target, { isBig: false });
    if (result && Buffer.isBuffer(result) && result.length > 0) {
      fs.writeFileSync(jpgPath, result);
      if (fs.existsSync(nonePath)) fs.unlinkSync(nonePath);
      return result;
    }
    fs.writeFileSync(nonePath, '1');
    return null;
  })().finally(() => {
    inflightAvatars.delete(cacheKey);
  });
  inflightAvatars.set(cacheKey, job);
  return job;
}

/** Ảnh trong một tin Telegram, chỉ ảnh chứ không phải video hay tệp */
async function loadPhoto(
  accountId: string,
  chatId: string,
  msgId: number
): Promise<PushImage | null> {
  const found = await loadMessageMedia(accountId, chatId, msgId, false, false);
  if (found?.mimeType !== 'image/jpeg') return null;
  const buffer = found.path ? await fs.promises.readFile(found.path) : found.buffer;
  return buffer ? { buffer, mime: found.mimeType } : null;
}

export function invalidateAvatarCache(accountId: string, entityId: string): void {
  const safeAcc = path.basename(String(accountId || ''));
  const safeEntity = String(entityId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeAcc || !safeEntity) return;
  const cacheKey = `avatar_${safeAcc}_${safeEntity}`;
  for (const ext of ['.jpg', '.none']) {
    const filePath = path.join(env.cacheDir, `${cacheKey}${ext}`);
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore unlink errors
    }
  }
}

export function startMediaServer(): void {
  pruneMediaCache(true);
  const app = express();

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (env.corsOrigins.includes('*') || env.corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        // Allow *.pages.dev automatically for Cloudflare Pages deployments
        if (/^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(origin)) {
          return callback(null, true);
        }
        return callback(null, true);
      },
      credentials: true,
      exposedHeaders: ['X-Worker-Ms'],
      // Trình duyệt khỏi hỏi phép lại trước mỗi lần gửi
      maxAge: 2 * 60 * 60,
    })
  );
  app.use(timeReplies);

  // Nội dung trả lời riêng của nhiều Trang gộp lại lớn hơn các lệnh khác
  app.use(
    ['facebook', 'zalo', 'instagram', 'threads', 'whatsapp'].map((p) => `/api/${p}/auto-reply`),
    requireFirebaseAuth,
    express.json({ limit: '4mb' })
  );
  // Meta báo cuộc gọi của Trang, cần nguyên văn nội dung để kiểm chữ ký
  app.use(PAGE_HOOK_PATH, createPageHookRouter());
  // Chào khách hàng loạt trên Facebook và Zalo
  app.use('/api/outreach', requireFirebaseAuth, createOutreachRouter());
  app.use('/api/posts', requireFirebaseAuth, createPostRunRouter());
  app.use('/api/facebook/group-runs', requireFirebaseAuth, createGroupRunRouter());
  app.use('/api/facebook/comment-runs', requireFirebaseAuth, createCommentRunRouter());
  app.use('/api/facebook/group-roams', requireFirebaseAuth, createGroupRoamRouter());
  app.use('/api/facebook/people', requireFirebaseAuth, createPeopleRouter());
  // Máy tính tới lấy việc bằng mã riêng, không qua đăng nhập Firebase
  app.use('/api/facebook-pc', createPeoplePcRouter());
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      workerOnline: true,
      accountsConnected: accountManager.getConnectedCount(),
      firestoreQuotaExceeded: isFirestoreQuotaExceeded(),
      timestamp: Date.now(),
    });
  });

  app.get('/api/direct', requireFirebaseAuth, sendDirectRoute);
  app.get('/api/direct/check', proveDirectRoute);
  app.post('/api/events', requireFirebaseAuth, sendAllEvents);

  // Facebook Pages: đăng nhập, danh sách Trang, đọc & trả lời tin nhắn
  app.use('/api/facebook', requireFirebaseAuth, createFacebookRouter());
  // Bật máy tính từ xa bằng Wake-on-LAN qua mạng Wi-Fi nhà của điện thoại
  app.use('/api/pc-power', requireFirebaseAuth, createPcPowerRouter());
  // Địa chỉ và mã của máy tính, để máy nào đăng nhập web cũng tự nối được
  app.use('/api/shared-pc', requireFirebaseAuth, createSharedPcRouter());
  // Ảnh và nút "Đã xem" của thông báo điện thoại: vé ký sẵn thay cho phiên đăng nhập
  app.use('/api/push', createPushRouter({ face: loadAvatar, photo: loadPhoto }));

  // Nick Instagram và Threads: đăng nhập bằng cookie, đọc và trả lời tin nhắn
  app.use('/api/instagram', requireFirebaseAuth, createCookieNickRouter(instagramNicks));
  app.use('/api/threads', requireFirebaseAuth, createCookieNickRouter(threadsNicks));
  // Nick WhatsApp: liên kết bằng mã QR hoặc số điện thoại
  app.use('/api/whatsapp', requireFirebaseAuth, createWhatsAppRouter());

  // Nick Zalo cá nhân: đăng nhập, đọc và trả lời tin nhắn
  app.use('/api/zalo', requireFirebaseAuth, createZaloRouter());

  // Danh sách trò chuyện và tin gần đây của các nick Telegram
  app.use('/api/telegram/book', requireFirebaseAuth, createChatBookRouter());
  // Nhãn dán, icon động và GIF của từng nick Telegram
  app.use('/api/telegram/stickers', requireFirebaseAuth, createStickerRouter());
  // Nhãn dán và GIF của Zalo, Messenger, Instagram, WhatsApp và Trang
  app.use('/api/chat-stickers', requireFirebaseAuth, createChatStickerRouter());

  // Bấm link của nền tảng trong tin nhắn thì mở ngay trong SUPER SONAI
  app.post(
    '/api/open-link',
    requireFirebaseAuth,
    handleJson((req) =>
      openLink({
        platform: str(req.body?.platform),
        account: str(req.body?.account),
        kind: str(req.body?.kind),
        to: str(req.body?.to).slice(0, 200),
        join: req.body?.join === true,
      })
    )
  );

  // Web hỏi trước khi gửi tin thoại, bản cũ không có thì web không gửi nhầm thành tệp
  app.get('/api/voice/ready', requireFirebaseAuth, (_req, res) => void res.json({ result: true }));

  // Quản lý bộ nghe TinyASR trên worker (giúp AI Auto-Reply nghe hiểu tin thoại khách gửi)
  app.get('/api/voice/asr', requireFirebaseAuth, (_req, res) =>
    void res.json({ ok: true, result: workerAsrStatus() })
  );
  app.post(
    '/api/voice/asr',
    requireFirebaseAuth,
    handleJson(async (req) => {
      const action = str(req.body?.action);
      if (action === 'toggle') setWorkerAsrEnabled(req.body?.enabled !== false);
      else if (action === 'install') startWorkerAsrInstall();
      else if (action === 'remove') removeWorkerAsrModels();
      return workerAsrStatus();
    })
  );

  // Chuyển tiếp tệp tin thoại từ CDN ngoài (Facebook Page / Zalo) khi trình duyệt bị chặn CORS để gỡ băng bằng TinyASR
  const VOICE_CDN_HOST =
    /(^|\.)(fbcdn\.net|fbsbx\.com|zdn\.vn|zadn\.vn|zalo\.me|zaloapp\.com|cdninstagram\.com|whatsapp\.net)$/i;
  app.get('/api/voice/audio', requireFirebaseAuth, async (req, res) => {
    const raw = str(req.query.url);
    const parsed = URL.canParse(raw) ? new URL(raw) : null;
    if (parsed?.protocol !== 'https:' || !VOICE_CDN_HOST.test(parsed.hostname)) {
      res.status(400).json({ error: 'Đường dẫn tin thoại không hợp lệ' });
      return;
    }
    try {
      const upstream = await fetch(parsed, {
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: `Không tải được tin thoại (${upstream.status})` });
        return;
      }
      const len = Number(upstream.headers.get('content-length') || 0);
      if (len > 25 * 1024 * 1024) {
        res.status(413).json({ error: 'Tệp tin thoại quá lớn (tối đa 25 MB)' });
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > 25 * 1024 * 1024) {
        res.status(413).json({ error: 'Tệp tin thoại quá lớn (tối đa 25 MB)' });
        return;
      }
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mp4');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(buf);
    } catch (err) {
      res.status(502).json({ error: `Không tải được tin thoại: ${(err as Error).message}` });
    }
  });

  // Phản hồi khách bằng AI, dùng chung cho mọi nền tảng
  app.use('/api/ai', requireFirebaseAuth, createAiRouter());

  // Gọi thoại và video ngay trên web, dùng chung cho mọi nền tảng
  registerTelegramCalls();
  registerZaloCalls();
  registerWhatsAppCalls();
  registerPageCalls();
  app.use(MEDIA_PATH, requireFirebaseAuth, createMediaRouter());
  app.use('/api/calls', requireFirebaseAuth, createCallRouter());

  // Hai nút trong cuộc trò chuyện: trả lời AI, trả lời tự động
  const chatSwitch =
    (fn: (raw: Record<string, unknown>) => unknown) =>
    (req: express.Request, res: express.Response): void => {
      try {
        res.json({ ok: true, result: fn({ ...(req.method === 'GET' ? req.query : req.body) }) });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };
  app.get('/api/chat-auto', requireFirebaseAuth, chatSwitch(chatSwitchView));
  app.post('/api/chat-auto', requireFirebaseAuth, chatSwitch(setChatSwitch));

  // Upload attachments for posts / schedules / chat replies
  app.post(
    '/api/media/upload',
    requireFirebaseAuth,
    upload.array('files', 10),
    (req, res) => {
      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Chưa chọn tệp tải lên' });
        return;
      }

      const attachments: MediaAttachment[] = files.map((f) => {
        const mime = f.mimetype || 'application/octet-stream';
        const kind: MediaAttachment['kind'] = mime.startsWith('image/')
          ? 'photo'
          : mime.startsWith('video/')
            ? 'video'
            : 'document';
        return {
          id: path.parse(f.filename).name,
          filename: f.filename,
          originalName: f.originalname,
          mimeType: mime,
          size: f.size,
          kind,
          spoiler: false,
        };
      });

      res.json({ ok: true, attachments });
    }
  );

  // Serve uploaded files back to Composer / Scheduler preview
  app.get('/api/media/uploads/:filename', requireFirebaseAuth, (req, res) => {
    const safeName = path.basename(String(req.params.filename || ''));
    const fullPath = path.join(env.uploadsDir, safeName);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Không tìm thấy file' });
      return;
    }
    res.sendFile(fullPath);
  });

  // Fetch group participants for @mention autocomplete (0 Firestore reads/writes, 3-min RAM cache, fallback for hidden-member groups)
  app.get(
    '/api/telegram/participants/:accountId/:chatId',
    requireFirebaseAuth,
    async (req, res) => {
      try {
        const accountId = path.basename(String(req.params.accountId || ''));
        const chatId = String(req.params.chatId || '').trim();
        const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
        if (!accountId || !chatId) {
          res.status(400).json({ error: 'Thiếu accountId hoặc chatId' });
          return;
        }

        const cacheKey = `${accountId}__${chatId}__${q.toLowerCase()}`;
        const cached = participantsCache.get(cacheKey);
        if (cached && Date.now() - cached.fetchedAt < 3 * 60 * 1000) {
          res.json({ ok: true, members: cached.members });
          return;
        }

        const client = accountManager.requireOnlineClient(accountId);
        const peer = await accountManager.resolveInputPeer(client, chatId);
        const membersMap = new Map<
          string,
          { id: string; name: string; username: string | null; hasPhoto: boolean; isBot: boolean }
        >();

        try {
          const users = await client.getParticipants(peer, {
            limit: 60,
            search: q || undefined,
          });
          for (const u of users) {
            if (!(u instanceof Api.User) || u.deleted) continue;
            const id = u.id.toString();
            const name =
              [u.firstName, u.lastName].filter(Boolean).join(' ') ||
              u.username ||
              `User ${id}`;
            membersMap.set(id, {
              id,
              name,
              username: u.username || null,
              hasPhoto: entityHasPhoto(u),
              isBot: Boolean(u.bot),
            });
          }
        } catch {
          // Hidden-member supergroups throw CHAT_ADMIN_REQUIRED -> fallback to recent message senders!
          const recent = await client.getMessages(peer, { limit: 60 });
          const qLower = q.toLowerCase();
          for (const m of recent) {
            if (!(m instanceof Api.Message)) continue;
            const sender = await m.getSender().catch(() => undefined);
            if (!(sender instanceof Api.User) || sender.deleted) continue;
            const id = sender.id.toString();
            if (membersMap.has(id)) continue;
            const name =
              [sender.firstName, sender.lastName].filter(Boolean).join(' ') ||
              sender.username ||
              `User ${id}`;
            if (
              qLower &&
              !name.toLowerCase().includes(qLower) &&
              !(sender.username || '').toLowerCase().includes(qLower)
            ) {
              continue;
            }
            membersMap.set(id, {
              id,
              name,
              username: sender.username || null,
              hasPhoto: entityHasPhoto(sender),
              isBot: Boolean(sender.bot),
            });
          }
        }

        const members = Array.from(membersMap.values()).slice(0, 40);
        participantsCache.set(cacheKey, { fetchedAt: Date.now(), members });
        res.json({ ok: true, members });
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  );

  // Resolve & fetch full Telegram User / Group / Channel profile by @username or peerId (0 Firestore reads!)
  app.get(
    '/api/telegram/entity/:accountId/:target',
    requireFirebaseAuth,
    async (req, res) => {
      try {
        const accountId = path.basename(String(req.params.accountId || ''));
        const rawTarget = String(req.params.target || '').trim();
        const forceRefresh = req.query.refresh === '1';
        if (!accountId || !rawTarget) {
          res.status(400).json({ ok: false, error: 'Thiếu accountId hoặc target' });
          return;
        }

        const isNumeric = /^-?\d+$/.test(rawTarget);
        const normalizedTarget = isNumeric ? rawTarget : rawTarget.replace(/^@+/, '');
        const cacheKey = `${accountId}__${normalizedTarget.toLowerCase()}`;
        if (!forceRefresh) {
          const cached = entityProfileCache.get(cacheKey);
          if (cached && Date.now() - cached.fetchedAt < 2 * 60_000) {
            res.json({ ok: true, profile: cached.profile });
            return;
          }
        }

        const client = accountManager.requireOnlineClient(accountId);
        let entity: Api.User | Api.Channel | Api.Chat | null = null;

        if (isNumeric) {
          const peer = await accountManager.resolveInputPeer(client, normalizedTarget);
          const resolved = await client.getEntity(peer);
          if (
            resolved instanceof Api.User ||
            resolved instanceof Api.Channel ||
            resolved instanceof Api.Chat
          ) {
            entity = resolved;
          }
        } else {
          try {
            const resolved = await client.invoke(
              new Api.contacts.ResolveUsername({ username: normalizedTarget })
            );
            const peerId = resolved.peer ? utils.getPeerId(resolved.peer).toString() : '';
            const foundUser = (resolved.users || []).find(
              (u): u is Api.User =>
                u instanceof Api.User && utils.getPeerId(u).toString() === peerId
            );
            const foundChat = (resolved.chats || []).find(
              (c): c is Api.Channel | Api.Chat =>
                (c instanceof Api.Channel || c instanceof Api.Chat) &&
                utils.getPeerId(c).toString() === peerId
            );
            entity = foundUser || foundChat || null;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('USERNAME_NOT_OCCUPIED') || msg.includes('USERNAME_INVALID')) {
              res.status(404).json({
                ok: false,
                error: `Không tìm thấy tài khoản hoặc nhóm @${normalizedTarget} trên Telegram.`,
              });
              return;
            }
            throw err;
          }
        }

        if (!entity) {
          res.status(404).json({
            ok: false,
            error: `Không tìm thấy thông tin cho "${rawTarget}" trên Telegram.`,
          });
          return;
        }

        const peerId = utils.getPeerId(entity).toString();
        let profile: Record<string, unknown>;

        if (entity instanceof Api.User) {
          const inputUser = await client.getInputEntity(entity).catch(() => undefined);
          const full = inputUser
            ? await client
                .invoke(new Api.users.GetFullUser({ id: utils.getInputUser(inputUser) }))
                .catch(() => null)
            : null;
          const firstName = (entity.firstName || '').trim();
          const lastName = (entity.lastName || '').trim();
          const fullName =
            [firstName, lastName].filter(Boolean).join(' ').trim() ||
            (entity.username ? `@${entity.username}` : `User ${peerId}`);
          const st = formatUserStatusLabel(entity.status);

          profile = {
            kind: 'user',
            id: peerId,
            title: fullName,
            firstName,
            lastName,
            username: entity.username || null,
            phone: entity.phone ? `+${entity.phone.replace(/^\+/, '')}` : null,
            bio: (full?.fullUser?.about || '').trim(),
            statusLabel: entity.bot ? 'Bot Telegram' : st.label,
            isOnline: entity.bot ? false : st.isOnline,
            isBot: Boolean(entity.bot),
            isPremium: Boolean(entity.premium),
            isVerified: Boolean(entity.verified),
            isScam: Boolean(entity.scam),
            isFake: Boolean(entity.fake),
            hasPhoto: entityHasPhoto(entity),
            commonChatsCount: Number(full?.fullUser?.commonChatsCount || 0),
          };
        } else if (entity instanceof Api.Channel) {
          const inputChannel = await client.getInputEntity(entity).catch(() => undefined);
          const full = inputChannel
            ? await client
                .invoke(
                  new Api.channels.GetFullChannel({
                    channel: utils.getInputChannel(inputChannel),
                  })
                )
                .catch(() => null)
            : null;
          const fullChat =
            full?.fullChat instanceof Api.ChannelFull ? full.fullChat : null;

          profile = {
            kind: entity.megagroup ? 'supergroup' : 'channel',
            id: peerId,
            title: entity.title || peerId,
            username: entity.username || null,
            bio: (fullChat?.about || '').trim(),
            participantsCount: Number(fullChat?.participantsCount ?? entity.participantsCount ?? 0),
            isForum: Boolean(entity.forum),
            isVerified: Boolean(entity.verified),
            isScam: Boolean(entity.scam),
            isFake: Boolean(entity.fake),
            hasPhoto: entityHasPhoto(entity),
          };
        } else {
          const full = await client
            .invoke(new Api.messages.GetFullChat({ chatId: entity.id }))
            .catch(() => null);
          const fullChat = full?.fullChat instanceof Api.ChatFull ? full.fullChat : null;

          profile = {
            kind: 'group',
            id: peerId,
            title: entity.title || peerId,
            username: null,
            bio: (fullChat?.about || '').trim(),
            participantsCount: Number(entity.participantsCount || 0),
            hasPhoto: entityHasPhoto(entity),
          };
        }

        entityProfileCache.set(cacheKey, { fetchedAt: Date.now(), profile });
        res.json({ ok: true, profile });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.status(500).json({ ok: false, error: message });
      }
    }
  );

  // Cached real Telegram profile avatar / group photo proxy (entityId can be "me", chatId, or userId)
  app.get(
    '/api/media/avatar/:accountId/:entityId',
    requireFirebaseAuth,
    async (req, res) => {
      try {
        const accountId = path.basename(String(req.params.accountId || ''));
        const entityId = String(req.params.entityId || '').trim();
        if (!accountId || !entityId) {
          res.status(400).json({ error: 'Thiếu tham số avatar' });
          return;
        }

        const buf = await loadAvatar(accountId, entityId, req.query.refresh === '1');
        if (!buf) {
          res.status(404).end();
          return;
        }

        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.send(buf);
      } catch {
        res.status(404).end();
      }
    }
  );

  // Direct authenticated HTTP command execution (0 Firestore reads/writes, instant latency, works even if Firestore quota exceeded!)
  app.post('/api/commands', requireFirebaseAuth, async (req, res) => {
    try {
      const type = String(req.body?.type || '').trim();
      const payload =
        req.body?.payload && typeof req.body.payload === 'object'
          ? (req.body.payload as Record<string, unknown>)
          : {};
      const accountId =
        typeof req.body?.accountId === 'string' && req.body.accountId.trim()
          ? req.body.accountId.trim()
          : undefined;

      if (!type) {
        res.status(400).json({ ok: false, error: 'Thiếu command type' });
        return;
      }

      const result = await executeCommandDirect(type, payload, accountId);
      res.json({ ok: true, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: message });
    }
  });

  // Live Telegram read-receipts + list of readers (avatars/names/times) for Main chats (0 Firestore reads!)
  app.get(
    '/api/telegram/read-receipts/:accountId/:chatId',
    requireFirebaseAuth,
    async (req, res) => {
      try {
        const accountId = path.basename(String(req.params.accountId || ''));
        const chatId = String(req.params.chatId || '');
        const rawMsgId = req.query.msgId ? Number(req.query.msgId) : null;
        const msgId = rawMsgId && Number.isFinite(rawMsgId) ? rawMsgId : null;
        const forceRefresh = req.query.refresh === '1';

        if (!accountId || !chatId) {
          res.status(400).json({ error: 'Thiếu accountId hoặc chatId' });
          return;
        }

        const status = await getChatOutboxReadStatus(accountId, chatId, msgId, forceRefresh);
        res.json({ ok: true, ...status });
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  );

  // Batch outbox read status + reader avatars for visible Main (Bên ngoài) outgoing chats
  app.post(
    '/api/telegram/outbox-status',
    requireFirebaseAuth,
    async (req, res) => {
      try {
        const items = Array.isArray(req.body?.items)
          ? (req.body.items as BatchOutboxRequestItem[])
          : [];
        const statuses = await getBatchMainOutboxStatus(items);
        res.json({ ok: true, statuses });
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  );

  // Ai đang hoạt động, đang nhập trong các cuộc trò chuyện riêng đang hiện trên web
  app.post('/api/telegram/presence', requireFirebaseAuth, async (req, res) => {
    try {
      const items = (Array.isArray(req.body?.items) ? (req.body.items as unknown[]) : [])
        .slice(0, 300)
        .map((it) => {
          const { accountId, chatId } = (it || {}) as { accountId?: unknown; chatId?: unknown };
          return { accountId: String(accountId || ''), chatId: String(chatId || '') };
        });
      res.json({ result: await getTelegramPresence(items) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // On-demand cached Telegram media proxy for Inbox (Zero Firebase Storage cost!)
  app.get(
    '/api/media/telegram/:accountId/:chatId/:msgId',
    requireFirebaseAuth,
    async (req, res) => {
      try {
        const accountId = path.basename(String(req.params.accountId || ''));
        const chatId = String(req.params.chatId || '');
        const msgId = Number(req.params.msgId || 0);
        if (!accountId || !chatId || !msgId) {
          res.status(400).json({ error: 'Thiếu tham số media' });
          return;
        }

        const thumb = req.query.thumb === '1';
        const found = await loadMessageMedia(
          accountId,
          chatId,
          msgId,
          thumb,
          req.query.refresh === '1'
        );
        if (!found) {
          res.status(404).json({ error: 'Tin nhắn không có media' });
          return;
        }
        if (found.path) {
          // sendFile trả được từng đoạn, iPhone cần vậy mới phát video và tin thoại
          res.sendFile(found.path, {
            headers: { 'Content-Type': found.mimeType, 'Cache-Control': 'private, max-age=86400' },
            cacheControl: false,
            dotfiles: 'allow',
          });
          return;
        }
        res.setHeader('Content-Type', found.mimeType);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.send(found.buffer);
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  );

  // Story media thumbnail preview proxy
  app.get(
    '/api/media/story/:accountId/:storyId',
    requireFirebaseAuth,
    async (req, res) => {
      try {
        const accountId = path.basename(String(req.params.accountId || ''));
        const storyId = Number(req.params.storyId || 0);
        if (!accountId || !storyId) {
          res.status(400).json({ error: 'Thiếu tham số Story' });
          return;
        }

        const cacheKey = `story_${accountId}_${storyId}`;
        const cachedBinPath = path.join(env.cacheDir, `${cacheKey}.jpg`);
        if (fs.existsSync(cachedBinPath)) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Cache-Control', 'private, max-age=3600');
          fs.createReadStream(cachedBinPath).pipe(res);
          return;
        }

        const media = await downloadStoryMediaBuffer(accountId, storyId);
        if (!media) {
          res.status(404).json({ error: 'Không có ảnh xem trước cho Story này' });
          return;
        }

        if (media.buffer.length <= MAX_SINGLE_CACHE_FILE_BYTES) {
          try {
            fs.writeFileSync(cachedBinPath, media.buffer);
          } catch {
            // Skip caching on disk write failure
          }
        }

        res.setHeader('Content-Type', media.mimeType);
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.send(media.buffer);
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  );

  startFacebookAutoReply();
  startFacebookWatcher();
  startPersonalInboxes();
  instagramNicks.start();
  threadsNicks.start();
  whatsappNicks.start();
  startZaloAutoReply();
  startZaloChats();
  startFriendQueue();
  startZaloPosts();
  startPostRuns();
  startOutreach();
  startPersonalPosts();
  startCookiePagePosts();
  startGroupRuns();
  startCommentRuns();
  startGroupRoams();
  startPeoplePc();
  startScans();
  startInvites();
  startStories();
  startBump();
  const server = app.listen(env.mediaServerPort, () => {
    console.log(
      `[MediaServer] Đang chạy tại http://localhost:${env.mediaServerPort} (sẵn sàng cho Local hoặc Cloudflare Tunnel)`
    );
  });
  serveMediaSockets(server);
}
