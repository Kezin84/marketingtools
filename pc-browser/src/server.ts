import { spawn } from 'node:child_process';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { remoteAccess } from './access.js';
import { checkPower } from './powerCheck.js';
import { notifySlotFreed, setPaused } from './automationRegistry.js';
import {
  ensureCamoufoxInstalled,
  getCamoufoxStatus,
  getFingerprintPresets,
  getProfileFingerprintDetails,
  regenerateDeviceProfile,
  updateDeviceProfile,
} from './browserLauncher.js';
import { phoneLinkView, setPhoneLink, stopPhoneJobs } from './phoneTasks.js';
import { testProxyConnection } from './proxyTest.js';
import { assignScript, forgetProfile, removeScript } from './profileScripts.js';
import { handleFlowRoute } from './flowRoutes.js';
import { handleDesktopRoute, handleDesktopUpgrade } from './desktop.js';
import { handleRemoteRoute } from './remote.js';
import { handleWorkflowRoute } from './workflowRoutes.js';
import { shutdownAllWorkflowRuns, startScheduler, stopWorkflowRuns } from './workflowRunner.js';
import {
  captureProfileScreen,
  closeAllManual,
  closeProfileBrowser,
  exportCookiesFromProfile,
  getFullState,
  importCookiesToProfile,
  isProfileBusy,
  openManualBatch,
  openManualProfile,
  shutdownAll,
} from './runner.js';
import {
  bulkCreateProxies,
  clearLogs,
  createProfile,
  createProxy,
  deleteProfile,
  deleteProxy,
  getConfig,
  getProfile,
  getProxy,
  normalizeProxyInput,
  proxyRecordToConfig,
  pushLog,
  tokenMatches,
  toProfileView,
  toProxyPoolView,
  updateProfile,
  updateProxy,
  updateSettings,
} from './store.js';
import type {
  DeviceOs,
  ProxyConfig,
  ProxyType,
  SurfSettings,
  UpdateFingerprintInput,
} from './types.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
/** Đang chạy thử với màn hình giả thì không được tắt hay cho máy ngủ thật */
const TRYING = Boolean(process.env.PC_DESKTOP_DEMO);

function setCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PC-Token, X-Desk-Pass');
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

function stringList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
}

function checkToken(req: IncomingMessage): boolean {
  const raw = req.headers['x-pc-token'];
  return tokenMatches((Array.isArray(raw) ? raw[0] : raw) || '');
}

export function createPcBrowserServer(): http.Server {
  const server = http.createServer(async (req, res) => {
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
          version: 9,
          camoufoxInstalled: cam.installed,
        });
      }

      if (!checkToken(req)) {
        return sendJson(res, 401, {
          error: 'Sai hoặc chưa nhập mã kết nối Trạm PC. Hãy xem mã trong cửa sổ màu đen trên máy tính.',
        });
      }

      if (method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, getFullState());
      }

      // Địa chỉ để điện thoại và máy khác vào được máy này
      if (method === 'GET' && pathname === '/api/access') {
        return sendJson(res, 200, await remoteAccess(req.socket.localPort || getConfig().port));
      }

      // ---- Nối với điện thoại để làm việc Tìm người, kết bạn ----
      if (pathname === '/api/phone-link') {
        if (method === 'POST') {
          const body = await readJsonBody(req);
          await setPhoneLink(String(body.url || ''), String(body.key || ''));
        }
        return sendJson(res, 200, phoneLinkView());
      }

      // ---- BỘ TẠO KỊCH BẢN (WORKFLOW AUTOMATION + BẮT TỪ KHÓA) ----
      if (pathname.startsWith('/api/workflows')) {
        const handled = await handleWorkflowRoute(req, res, method, pathname, {
          sendJson,
          readJsonBody,
        });
        if (handled) return;
      }

      if (pathname === '/api/desktop' || pathname.startsWith('/api/desktop/')) {
        const handled = await handleDesktopRoute(req, res, method, url, { sendJson, readJsonBody });
        if (handled) return;
      }

      if (pathname.startsWith('/api/remote/')) {
        const handled = await handleRemoteRoute(req, res, method, url, { sendJson, readJsonBody });
        if (handled) return;
      }

      if (pathname.startsWith('/api/flow/')) {
        const handled = await handleFlowRoute(req, res, method, url, { sendJson, readJsonBody });
        if (handled) return;
      }

      if (method === 'GET' && pathname === '/api/fingerprint/presets') {
        const presets = await getFingerprintPresets();
        return sendJson(res, 200, { ok: true, presets });
      }

      if (method === 'POST' && pathname === '/api/setup/camoufox') {
        void ensureCamoufoxInstalled()
          .then(() => pushLog('ok', 'Đã tải xong lõi trình duyệt Camoufox'))
          .catch((err) =>
            pushLog('error', `Tải Camoufox thất bại: ${(err as Error).message}`)
          );
        return sendJson(res, 200, { ok: true, started: true });
      }

      if (method === 'PATCH' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const next = updateSettings(body as Partial<SurfSettings>);
        notifySlotFreed();
        return sendJson(res, 200, { ok: true, settings: next });
      }

      // ---- KHO PROXY DÙNG CHUNG ----
      if (method === 'POST' && pathname === '/api/proxies') {
        const body = await readJsonBody(req);
        const rec = createProxy({
          name: typeof body.name === 'string' ? body.name : undefined,
          type: body.type as ProxyType | undefined,
          host: String(body.host || ''),
          port: Number(body.port),
          username: typeof body.username === 'string' ? body.username : undefined,
          password: typeof body.password === 'string' ? body.password : undefined,
          note: typeof body.note === 'string' ? body.note : undefined,
        });
        pushLog('info', `Đã thêm proxy "${rec.name}" vào Kho Proxy`);
        return sendJson(res, 201, { ok: true, proxy: toProxyPoolView(rec) });
      }

      if (method === 'POST' && pathname === '/api/proxies/bulk') {
        const body = await readJsonBody(req);
        const text = typeof body.text === 'string' ? body.text : '';
        const defaultType: ProxyType =
          body.type === 'https' || body.type === 'socks5' ? body.type : 'http';
        const resBulk = bulkCreateProxies(text, defaultType);
        if (resBulk.added.length > 0) {
          pushLog('ok', `Đã nhập ${resBulk.added.length} proxy vào Kho Proxy`);
        }
        return sendJson(res, 201, {
          ok: true,
          addedCount: resBulk.added.length,
          invalidLines: resBulk.invalidLines,
        });
      }

      const proxyMatch = pathname.match(/^\/api\/proxies\/([^/]+)(?:\/([^/]+))?$/);
      if (proxyMatch) {
        const id = decodeURIComponent(proxyMatch[1]!);
        const action = proxyMatch[2] || '';

        if (!action && method === 'PATCH') {
          const body = await readJsonBody(req);
          const rec = updateProxy(id, {
            ...(body.name !== undefined ? { name: String(body.name) } : {}),
            ...(body.type !== undefined ? { type: body.type as ProxyType } : {}),
            ...(body.host !== undefined ? { host: String(body.host) } : {}),
            ...(body.port !== undefined ? { port: Number(body.port) } : {}),
            ...(body.username !== undefined ? { username: String(body.username) } : {}),
            ...(body.password !== undefined ? { password: String(body.password) } : {}),
            ...(body.note !== undefined ? { note: String(body.note) } : {}),
          });
          return sendJson(res, 200, { ok: true, proxy: toProxyPoolView(rec) });
        }

        if (!action && method === 'DELETE') {
          const existing = getProxy(id);
          deleteProxy(id);
          if (existing) pushLog('warn', `Đã xóa proxy "${existing.name}" khỏi Kho Proxy`);
          return sendJson(res, 200, { ok: true });
        }

        if (action === 'test' && method === 'POST') {
          const existing = getProxy(id);
          if (!existing) return sendJson(res, 404, { error: 'Không tìm thấy proxy trong kho' });
          try {
            const result = await testProxyConnection(proxyRecordToConfig(existing));
            const updated = updateProxy(id, {
              lastIp: result.ip,
              lastCountry: result.country,
              lastLatencyMs: result.latencyMs,
              lastCheckedAt: Date.now(),
              lastError: '',
            });
            return sendJson(res, 200, { ...result, proxy: toProxyPoolView(updated) });
          } catch (err) {
            const msg = (err as Error)?.message || 'Không kết nối được proxy';
            updateProxy(id, { lastCheckedAt: Date.now(), lastError: msg });
            return sendJson(res, 400, { error: msg });
          }
        }
      }

      // Thử proxy chưa lưu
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

      // ---- HỒ SƠ MÁY ẢO ----
      if (method === 'POST' && pathname === '/api/profiles') {
        const body = await readJsonBody(req);
        const rec = createProfile({
          name: String(body.name || ''),
          group: typeof body.group === 'string' ? body.group : undefined,
          startUrl: typeof body.startUrl === 'string' ? body.startUrl : undefined,
          note: typeof body.note === 'string' ? body.note : '',
          enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
          proxyId: typeof body.proxyId === 'string' ? body.proxyId : undefined,
          proxy: (body.proxy as Partial<ProxyConfig> | null | undefined) ?? undefined,
        });
        pushLog('info', `Đã tạo hồ sơ trình duyệt mới (${rec.group})`, {
          id: rec.id,
          name: rec.name,
        });
        return sendJson(res, 201, { ok: true, profile: toProfileView(rec, null) });
      }

      // ---- ĐIỀU KHIỂN CHẠY ----
      if (method === 'POST' && pathname === '/api/scripts/assign') {
        const body = await readJsonBody(req);
        const count = assignScript(stringList(body.profileIds), String(body.workflowId || ''), {
          ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
          ...(body.schedule !== undefined ? { schedule: body.schedule } : {}),
        });
        return sendJson(res, 200, { ok: true, count });
      }

      if (method === 'POST' && pathname === '/api/scripts/remove') {
        const body = await readJsonBody(req);
        removeScript(stringList(body.profileIds), String(body.workflowId || ''));
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/run/open-manual-batch') {
        const body = await readJsonBody(req);
        const result = await openManualBatch(stringList(body.profileIds));
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (method === 'POST' && pathname === '/api/run/close-all-manual') {
        const closed = await closeAllManual();
        return sendJson(res, 200, { ok: true, closed });
      }

      if (method === 'POST' && pathname === '/api/run/pause') {
        setPaused(true);
        pushLog('info', 'Đã tạm dừng các kịch bản');
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/run/resume') {
        setPaused(false);
        pushLog('info', 'Các kịch bản chạy tiếp');
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/run/stop') {
        setPaused(false);
        stopWorkflowRuns();
        stopPhoneJobs();
        pushLog('warn', 'Đã dừng mọi kịch bản đang chạy');
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/logs/clear') {
        clearLogs();
        return sendJson(res, 200, { ok: true });
      }

      // ---- ĐIỀU KHIỂN NGUỒN MÁY TÍNH (TẮT / NGỦ AN TOÀN) ----
      if (method === 'GET' && pathname === '/api/power/check') {
        return sendJson(res, 200, await checkPower(getFullState().system.mac || ''));
      }

      if (method === 'POST' && pathname === '/api/power/shutdown') {
        if (process.platform !== 'win32') {
          return sendJson(res, 400, { error: 'Lệnh tắt máy từ xa hiện chỉ hỗ trợ Windows.' });
        }
        // Tắt thường: ứng dụng còn tệp chưa lưu thì Windows dừng lại hỏi. Có /f là ép đóng hết
        const gentle = (await readJsonBody(req)).gentle === true;
        pushLog('warn', gentle ? 'Nhận lệnh tắt máy từ xa' : 'Nhận lệnh tắt luôn máy tính từ xa');
        sendJson(res, 200, { ok: true, action: 'shutdown', delaySec: gentle ? 0 : 5 });
        const args = gentle ? ['/s', '/t', '0'] : ['/s', '/f', '/t', '5'];
        if (TRYING) return console.log('[PC-Browser] Chay thu, khong tat may:', args.join(' '));
        void (async () => {
          await Promise.allSettled([shutdownAll(), shutdownAllWorkflowRuns()]);
          spawn('shutdown', args, {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          }).unref();
        })();
        return;
      }

      if (method === 'POST' && pathname === '/api/power/sleep') {
        if (process.platform !== 'win32') {
          return sendJson(res, 400, { error: 'Lệnh cho máy ngủ hiện chỉ hỗ trợ Windows.' });
        }
        pushLog('info', 'Nhận lệnh cho máy tính ngủ (Sleep) — đang đóng gọn trình duyệt...');
        sendJson(res, 200, { ok: true, action: 'sleep' });
        if (TRYING) return console.log('[PC-Browser] Chay thu, khong cho may ngu');
        void (async () => {
          await Promise.allSettled([shutdownAll(), shutdownAllWorkflowRuns()]);
          await new Promise((r) => setTimeout(r, 800));
          spawn(
            'powershell',
            [
              '-NoProfile',
              '-WindowStyle',
              'Hidden',
              '-Command',
              'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)',
            ],
            { detached: true, stdio: 'ignore', windowsHide: true }
          ).unref();
          // Máy ngủ thì đồng hồ này cũng dừng, thức dậy mới đếm tiếp: khi đó bật lại lịch tự động
          setTimeout(() => {
            startScheduler();
            pushLog('info', 'Máy đã thức dậy, lịch tự động chạy tiếp');
          }, 60_000);
        })();
        return;
      }

      const profileMatch = pathname.match(/^\/api\/profiles\/([^/]+)(?:\/(.+))?$/);
      if (profileMatch) {
        const id = decodeURIComponent(profileMatch[1]!);
        const action = profileMatch[2] || '';

        if (!action && method === 'PATCH') {
          const body = await readJsonBody(req);
          if ((body.proxy !== undefined || body.proxyId !== undefined) && isProfileBusy(id)) {
            return sendJson(res, 409, {
              error: 'Hãy đóng trình duyệt của hồ sơ này trước khi đổi proxy.',
            });
          }
          const rec = updateProfile(id, {
            ...(body.name !== undefined ? { name: String(body.name) } : {}),
            ...(body.group !== undefined ? { group: String(body.group) } : {}),
            ...(body.startUrl !== undefined ? { startUrl: String(body.startUrl) } : {}),
            ...(body.note !== undefined ? { note: String(body.note) } : {}),
            ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
            ...(body.proxyId !== undefined
              ? { proxyId: body.proxyId === null ? null : String(body.proxyId) }
              : {}),
            ...(body.proxy !== undefined
              ? { proxy: body.proxy as Partial<ProxyConfig> | null }
              : {}),
          });
          return sendJson(res, 200, { ok: true, profile: toProfileView(rec, null) });
        }

        if (!action && method === 'DELETE') {
          if (isProfileBusy(id)) {
            return sendJson(res, 409, {
              error: 'Hồ sơ đang mở hoặc đang chạy. Hãy đóng lại trước khi xóa.',
            });
          }
          const existing = getProfile(id);
          deleteProfile(id);
          forgetProfile(id);
          if (existing) {
            pushLog('warn', `Đã xóa hồ sơ trình duyệt`, { id: existing.id, name: existing.name });
          }
          return sendJson(res, 200, { ok: true });
        }

        if (action === 'open-manual' && method === 'POST') {
          await openManualProfile(id);
          return sendJson(res, 200, { ok: true });
        }

        if (action === 'screen' && method === 'GET') {
          const shot = await captureProfileScreen(id);
          return sendJson(res, 200, { ok: true, shot });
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

        if (action === 'export-cookies' && method === 'POST') {
          const result = await exportCookiesFromProfile(id);
          return sendJson(res, 200, { ok: true, ...result });
        }

        if (action === 'fingerprint' && method === 'GET') {
          const rec = getProfile(id);
          if (!rec) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ' });
          const fingerprint = await getProfileFingerprintDetails(rec);
          return sendJson(res, 200, { ok: true, fingerprint });
        }

        if (action === 'fingerprint' && method === 'PATCH') {
          const rec = getProfile(id);
          if (!rec) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ' });
          if (isProfileBusy(id)) {
            return sendJson(res, 409, {
              error: 'Hãy đóng trình duyệt của hồ sơ này trước khi sửa thông số.',
            });
          }
          const body = await readJsonBody(req);
          const fingerprint = await updateDeviceProfile(rec, body as UpdateFingerprintInput);
          pushLog(
            'info',
            `Đã sửa thông số máy, màn hình ${fingerprint.screenWidth}×${fingerprint.screenHeight}, ${fingerprint.cpuCores} nhân`,
            { id: rec.id, name: rec.name }
          );
          return sendJson(res, 200, { ok: true, fingerprint });
        }

        if (action === 'fingerprint/regenerate' && method === 'POST') {
          const rec = getProfile(id);
          if (!rec) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ' });
          if (isProfileBusy(id)) {
            return sendJson(res, 409, {
              error: 'Hãy đóng trình duyệt của hồ sơ này trước khi đổi thông số.',
            });
          }
          const body = await readJsonBody(req);
          const osKey =
            body.osKey === 'windows' || body.osKey === 'macos' || body.osKey === 'linux'
              ? (body.osKey as DeviceOs)
              : undefined;
          await regenerateDeviceProfile(id, osKey);
          const fingerprint = await getProfileFingerprintDetails(rec);
          pushLog(
            'info',
            `Đã đổi sang thông số máy mới, màn hình ${fingerprint.screenWidth}×${fingerprint.screenHeight}, ${fingerprint.cpuCores} nhân`,
            { id: rec.id, name: rec.name }
          );
          return sendJson(res, 200, { ok: true, fingerprint });
        }
      }

      return sendJson(res, 404, { error: 'Không tìm thấy đường dẫn API' });
    } catch (err) {
      const msg = (err as Error)?.message || 'Lỗi không xác định trên Trạm PC';
      return sendJson(res, 400, { error: msg });
    }
  });
  server.on('upgrade', handleDesktopUpgrade);
  return server;
}
