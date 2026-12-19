import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import { Api } from 'teleproto';
import { env } from '../config/env';
import { getAuth, isFirestoreQuotaExceeded } from '../db/firebase';
import { executeCommandDirect } from '../commands/commandProcessor';
import { accountManager } from '../telegram/accountManager';
import { entityHasPhoto } from '../telegram/dialogSync';
import {
  getBatchMainOutboxStatus,
  getChatOutboxReadStatus,
  type BatchOutboxRequestItem,
} from '../telegram/readReceipts';
import type { MediaAttachment } from '../types';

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

export function startMediaServer(): void {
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
    })
  );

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

        const safeEntity = entityId.replace(/[^a-zA-Z0-9_-]/g, '');
        const cacheKey = `avatar_${accountId}_${safeEntity}`;
        const jpgPath = path.join(env.cacheDir, `${cacheKey}.jpg`);
        const nonePath = path.join(env.cacheDir, `${cacheKey}.none`);
        const forceRefresh = req.query.refresh === '1';

        if (!forceRefresh) {
          // Serve cached JPEG (24h TTL)
          if (fs.existsSync(jpgPath)) {
            const stat = fs.statSync(jpgPath);
            if (Date.now() - stat.mtimeMs < 24 * 60 * 60 * 1000) {
              res.setHeader('Content-Type', 'image/jpeg');
              res.setHeader('Cache-Control', 'private, max-age=86400');
              fs.createReadStream(jpgPath).pipe(res);
              return;
            }
          }
          // Respect negative cache for users/groups without avatar (12h TTL)
          if (fs.existsSync(nonePath)) {
            const stat = fs.statSync(nonePath);
            if (Date.now() - stat.mtimeMs < 12 * 60 * 60 * 1000) {
              res.status(404).end();
              return;
            }
          }
        }

        let job = inflightAvatars.get(cacheKey);
        if (!job) {
          job = (async () => {
            const client = accountManager.requireOnlineClient(accountId);
            const target =
              entityId === 'me'
                ? 'me'
                : await accountManager.resolveInputPeer(client, entityId);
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
        }

        const buf = await job;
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

        const cacheKey = `${accountId}_${chatId.replace(/[^a-zA-Z0-9-]/g, '')}_${msgId}`;
        const cachedMetaPath = path.join(env.cacheDir, `${cacheKey}.json`);
        const cachedBinPath = path.join(env.cacheDir, `${cacheKey}.bin`);

        if (fs.existsSync(cachedMetaPath) && fs.existsSync(cachedBinPath)) {
          const meta = JSON.parse(fs.readFileSync(cachedMetaPath, 'utf8')) as {
            mimeType: string;
          };
          res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
          res.setHeader('Cache-Control', 'private, max-age=86400');
          fs.createReadStream(cachedBinPath).pipe(res);
          return;
        }

        const client = accountManager.requireOnlineClient(accountId);
        const peer = await accountManager.resolveInputPeer(client, chatId);
        const msgs = await client.getMessages(peer, { ids: [msgId] });
        const msg = msgs[0];
        if (!msg || !msg.media) {
          res.status(404).json({ error: 'Tin nhắn không có media' });
          return;
        }

        let mimeType = 'application/octet-stream';
        if (msg.media instanceof Api.MessageMediaPhoto) {
          mimeType = 'image/jpeg';
        } else if (
          msg.media instanceof Api.MessageMediaDocument &&
          msg.media.document instanceof Api.Document
        ) {
          mimeType = msg.media.document.mimeType || 'application/octet-stream';
        }

        const buffer = await client.downloadMedia(msg, {});
        if (!buffer || !(buffer instanceof Buffer)) {
          res.status(404).json({ error: 'Không tải được media từ Telegram' });
          return;
        }

        fs.writeFileSync(cachedBinPath, buffer);
        fs.writeFileSync(cachedMetaPath, JSON.stringify({ mimeType }));

        res.setHeader('Content-Type', mimeType);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.send(buffer);
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  );

  app.listen(env.mediaServerPort, () => {
    console.log(
      `[MediaServer] Đang chạy tại http://localhost:${env.mediaServerPort} (sẵn sàng cho Local hoặc Cloudflare Tunnel)`
    );
  });
}
