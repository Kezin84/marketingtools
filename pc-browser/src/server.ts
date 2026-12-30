import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { ensureCamoufoxInstalled, getCamoufoxStatus } from './browserLauncher.js';
import { testProxyConnection } from './proxyTest.js';
import {
  closeProfileBrowser,
  enqueueSurf,
  getFullState,
  importCookiesToProfile,
  isProfileBusy,
  openManualProfile,
  pauseRunner,
  pumpQueue,
  resumeRunner,
  stopRunner,
} from './runner.js';
import {
  clearLogs,
  createProfile,
  deleteProfile,
  getConfig,
  getProfile,
  normalizeProxyInput,
  pushLog,
  toProfileView,
  updateProfile,
  updateSettings,
} from './store.js';
import type { ProxyConfig, SurfSettings } from './types.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function setCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PC-Token');
  // Bắt buộc để trình duyệt cho trang https:// (Cloudflare Pages) gọi vào 127.0.0.1 trên máy tính
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Max-Age', '600');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Dữ liệu gửi lên quá lớn'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        const parsed = JSON.parse(text) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new Error('Dữ liệu JSON không hợp lệ'));
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error('Không đọc được nội dung JSON'));
      }
    });
    req.on('error', reject);
  });
}

function checkToken(req: IncomingMessage): boolean {
  const expected = getConfig().token;
  const raw = req.headers['x-pc-token'];
  const provided = Array.isArray(raw) ? raw[0] : raw || '';
  if (!provided || provided.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

export function createPcBrowserServer(): http.Server {
  return http.createServer(async (req, res) => {
    setCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();

    try {
      // Ping công khai (không lộ dữ liệu nhạy cảm) để web biết máy tính đã bật hay chưa
      if (method === 'GET' && pathname === '/api/ping') {
        const cam = getCamoufoxStatus();
        return sendJson(res, 200, {
          ok: true,
          app: 'supersonai-pc-browser',
          version: 1,
          camoufoxInstalled: cam.installed,
        });
      }

      if (!checkToken(req)) {
        return sendJson(res, 401, {
          error: 'Sai hoặc chưa nhập mã kết nối Trạm PC. Hãy xem mã trong cửa sổ màu đen trên máy tính.',
        });
      }

      // Trạng thái toàn hệ thống
      if (method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, getFullState());
      }

      // Cài đặt lõi Camoufox nếu chưa có
      if (method === 'POST' && pathname === '/api/setup/camoufox') {
        void ensureCamoufoxInstalled()
          .then(() => pushLog('ok', 'Đã tải xong lõi trình duyệt Camoufox'))
          .catch((err) =>
            pushLog('error', `Tải Camoufox thất bại: ${(err as Error).message}`)
          );
        return sendJson(res, 200, { ok: true, started: true });
      }

      // Cập nhật cài đặt chung (số cửa sổ, ẩn/hiện, thời gian, lịch tự động...)
      if (method === 'PATCH' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const next = updateSettings(body as Partial<SurfSettings>);
        // Nếu tăng số luồng song song khi đang có hàng đợi thì chạy thêm ngay
        pumpQueue();
        return sendJson(res, 200, { ok: true, settings: next });
      }

      // Tạo hồ sơ nick mới
      if (method === 'POST' && pathname === '/api/profiles') {
        const body = await readJsonBody(req);
        const rec = createProfile({
          name: String(body.name || ''),
          note: typeof body.note === 'string' ? body.note : '',
          enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
          proxy: (body.proxy as Partial<ProxyConfig> | null | undefined) ?? undefined,
        });
        pushLog('info', `Đã tạo hồ sơ trình duyệt mới`, { id: rec.id, name: rec.name });
        return sendJson(res, 201, { ok: true, profile: toProfileView(rec, null) });
      }

      // Thử proxy chưa lưu (từ dialog tạo/sửa hồ sơ)
      if (method === 'POST' && pathname === '/api/proxy/test') {
        const body = await readJsonBody(req);
        const profileId = typeof body.profileId === 'string' ? body.profileId : '';
        const existing = profileId ? getProfile(profileId)?.proxy : undefined;
        const proxy = normalizeProxyInput(
          body.proxy as Partial<ProxyConfig> | null | undefined,
          existing
        );
        if (!proxy) {
          return sendJson(res, 400, { error: 'Chưa bật hoặc chưa nhập thông tin proxy' });
        }
        const result = await testProxyConnection(proxy);
        return sendJson(res, 200, result);
      }

      // Điều khiển hàng đợi lướt bảng tin
      if (method === 'POST' && pathname === '/api/run/start') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.profileIds)
          ? body.profileIds.filter((x): x is string => typeof x === 'string')
          : undefined;
        const result = enqueueSurf(ids);
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (method === 'POST' && pathname === '/api/run/pause') {
        pauseRunner();
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/run/resume') {
        resumeRunner();
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/run/stop') {
        await stopRunner();
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/logs/clear') {
        clearLogs();
        return sendJson(res, 200, { ok: true });
      }

      // Các route theo từng hồ sơ: /api/profiles/:id[/action]
      const profileMatch = pathname.match(/^\/api\/profiles\/([^/]+)(?:\/([^/]+))?$/);
      if (profileMatch) {
        const id = decodeURIComponent(profileMatch[1]!);
        const action = profileMatch[2] || '';

        if (!action && method === 'PATCH') {
          const body = await readJsonBody(req);
          if (body.proxy !== undefined && isProfileBusy(id)) {
            return sendJson(res, 409, {
              error: 'Hãy đóng trình duyệt của nick này trước khi đổi proxy.',
            });
          }
          const rec = updateProfile(id, {
            ...(body.name !== undefined ? { name: String(body.name) } : {}),
            ...(body.note !== undefined ? { note: String(body.note) } : {}),
            ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
            ...(body.proxy !== undefined
              ? { proxy: body.proxy as Partial<ProxyConfig> | null }
              : {}),
          });
          return sendJson(res, 200, { ok: true, profile: toProfileView(rec, null) });
        }

        if (!action && method === 'DELETE') {
          if (isProfileBusy(id)) {
            return sendJson(res, 409, {
              error: 'Hồ sơ đang mở hoặc đang lướt. Hãy đóng lại trước khi xóa.',
            });
          }
          const existing = getProfile(id);
          deleteProfile(id);
          if (existing) {
            pushLog('warn', `Đã xóa hồ sơ trình duyệt`, { id: existing.id, name: existing.name });
          }
          return sendJson(res, 200, { ok: true });
        }

        if (action === 'open-manual' && method === 'POST') {
          await openManualProfile(id);
          return sendJson(res, 200, { ok: true });
        }

        if (action === 'close' && method === 'POST') {
          await closeProfileBrowser(id);
          return sendJson(res, 200, { ok: true });
        }

        if (action === 'import-cookies' && method === 'POST') {
          const body = await readJsonBody(req);
          const rawCookie = typeof body.cookie === 'string' ? body.cookie : '';
          const result = await importCookiesToProfile(id, rawCookie);
          return sendJson(res, 200, { ok: true, ...result });
        }
      }

      return sendJson(res, 404, { error: 'Không tìm thấy đường dẫn API' });
    } catch (err) {
      const msg = (err as Error)?.message || 'Lỗi không xác định trên Trạm PC';
      return sendJson(res, 400, { error: msg });
    }
  });
}
