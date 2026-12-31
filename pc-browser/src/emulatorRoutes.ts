import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { notifySlotFreed, stopAllWorkflowTargets, stopWorkflowTarget } from './automationRegistry.js';
import {
  applyProxyToInstance,
  captureEmulatorScreenshot,
  cloneEmulatorInstance,
  createEmulatorInstance,
  installApkToInstance,
  launchAppOnInstance,
  launchEmulatorInstance,
  quitAllEmulatorInstances,
  quitEmulatorInstance,
  randomizeEmulatorDevice,
  rebootEmulatorInstance,
  removeEmulatorInstance,
  sendEmulatorInput,
  sortEmulatorWindows,
  updateEmulatorInstance,
} from './emulatorController.js';
import {
  enqueueEmulatorSurf,
  getEmulatorFullState,
  isEmulatorBusy,
  pauseEmulatorRunner,
  resumeEmulatorRunner,
  stopEmulatorRunner,
  stopSingleEmulatorSurf,
} from './emulatorRunner.js';
import { updateEmulatorSettings } from './emulatorStore.js';
import type {
  EmulatorDeviceSpec,
  EmulatorSettings,
  EmulatorTargetApp,
} from './emulatorTypes.js';
import type { ProxyConfig } from './types.js';

const MAX_APK_BYTES = 350 * 1024 * 1024; // 350 MB

export interface EmulatorRouteHelpers {
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
}

function saveUploadedApk(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const tmpPath = path.join(os.tmpdir(), `supersonai_${crypto.randomBytes(6).toString('hex')}.apk`);
    const ws = fs.createWriteStream(tmpPath, { mode: 0o600 });
    let bytes = 0;
    let failed = false;

    const fail = (err: Error): void => {
      if (failed) return;
      failed = true;
      ws.destroy();
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      reject(err);
    };

    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_APK_BYTES) {
        req.destroy();
        fail(new Error('Tệp APK quá lớn (tối đa 350 MB)'));
        return;
      }
      ws.write(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      if (bytes < 100) {
        fail(new Error('Tệp APK tải lên bị rỗng'));
        return;
      }
      ws.end(() => resolve(tmpPath));
    });
    req.on('error', (err) => fail(err));
    ws.on('error', (err) => fail(err));
  });
}

/** Xử lý mọi đường dẫn `/api/emulator/*`. Trả true nếu đã khớp đường dẫn. */
export async function handleEmulatorRoute(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  { sendJson, readJsonBody }: EmulatorRouteHelpers
): Promise<boolean> {
  if (!pathname.startsWith('/api/emulator')) return false;

  if (method === 'GET' && pathname === '/api/emulator/state') {
    const state = await getEmulatorFullState(false);
    sendJson(res, 200, state);
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulator/detect') {
    const state = await getEmulatorFullState(true);
    sendJson(res, 200, { ok: true, state });
    return true;
  }

  if (method === 'PATCH' && pathname === '/api/emulator/settings') {
    const body = await readJsonBody(req);
    const next = updateEmulatorSettings(body as Partial<EmulatorSettings>);
    notifySlotFreed('android');
    const state = await getEmulatorFullState(true);
    sendJson(res, 200, { ok: true, settings: next, state });
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulator/sort-windows') {
    await sortEmulatorWindows();
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulator/quit-all') {
    stopEmulatorRunner();
    stopAllWorkflowTargets('android');
    await quitAllEmulatorInstances();
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulator/run/start') {
    const body = await readJsonBody(req);
    const indices = Array.isArray(body.indices)
      ? body.indices
          .map((x) => Number(x))
          .filter((n) => Number.isInteger(n) && n >= 0)
      : undefined;
    const result = await enqueueEmulatorSurf(indices);
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulator/run/pause') {
    pauseEmulatorRunner();
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulator/run/resume') {
    resumeEmulatorRunner();
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulator/run/stop') {
    stopEmulatorRunner();
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulator/instances') {
    const body = await readJsonBody(req);
    const created = await createEmulatorInstance({
      name: String(body.name || ''),
      group: typeof body.group === 'string' ? body.group : undefined,
      note: typeof body.note === 'string' ? body.note : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
      targetApp: body.targetApp as EmulatorTargetApp | undefined,
      proxyId: typeof body.proxyId === 'string' ? body.proxyId : undefined,
      proxy: (body.proxy as Partial<ProxyConfig> | null | undefined) ?? undefined,
      presetId: typeof body.presetId === 'string' ? body.presetId : undefined,
      device: (body.device as Partial<EmulatorDeviceSpec> | undefined) ?? undefined,
    });
    sendJson(res, 201, { ok: true, ...created });
    return true;
  }

  const instMatch = pathname.match(/^\/api\/emulator\/instances\/(\d+)(?:\/(.+))?$/);
  if (!instMatch) return false;

  const index = Number(instMatch[1]);
  const action = instMatch[2] || '';

  if (!action && method === 'PATCH') {
    const body = await readJsonBody(req);
    await updateEmulatorInstance(index, {
      ...(body.name !== undefined ? { name: String(body.name) } : {}),
      ...(body.group !== undefined ? { group: String(body.group) } : {}),
      ...(body.note !== undefined ? { note: String(body.note) } : {}),
      ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
      ...(body.targetApp !== undefined ? { targetApp: body.targetApp as EmulatorTargetApp } : {}),
      ...(body.proxyId !== undefined
        ? { proxyId: body.proxyId === null ? null : String(body.proxyId) }
        : {}),
      ...(body.proxy !== undefined ? { proxy: body.proxy as Partial<ProxyConfig> | null } : {}),
      ...(body.device !== undefined ? { device: body.device as Partial<EmulatorDeviceSpec> } : {}),
      ...(body.randomizeIds !== undefined ? { randomizeIds: Boolean(body.randomizeIds) } : {}),
    });
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (!action && method === 'DELETE') {
    if (isEmulatorBusy(index)) {
      sendJson(res, 409, { error: 'Máy ảo đang chạy tự lướt. Hãy dừng lại trước khi xóa.' });
      return true;
    }
    await removeEmulatorInstance(index);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (action === 'clone' && method === 'POST') {
    const body = await readJsonBody(req);
    const created = await cloneEmulatorInstance(index, {
      name: String(body.name || ''),
      group: typeof body.group === 'string' ? body.group : undefined,
      note: typeof body.note === 'string' ? body.note : undefined,
      targetApp: body.targetApp as EmulatorTargetApp | undefined,
      randomizeDevice: body.randomizeDevice !== false,
      presetId: typeof body.presetId === 'string' ? body.presetId : undefined,
      proxyId: typeof body.proxyId === 'string' || body.proxyId === null ? body.proxyId : undefined,
      proxy: body.proxy as Partial<ProxyConfig> | null | undefined,
    });
    sendJson(res, 201, { ok: true, ...created });
    return true;
  }

  if (action === 'randomize-device' && method === 'POST') {
    const body = await readJsonBody(req);
    const device = await randomizeEmulatorDevice(
      index,
      typeof body.presetId === 'string' ? body.presetId : undefined
    );
    sendJson(res, 200, { ok: true, device });
    return true;
  }

  if (action === 'launch' && method === 'POST') {
    await launchEmulatorInstance(index);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (action === 'quit' && method === 'POST') {
    stopSingleEmulatorSurf(index);
    stopWorkflowTarget('android', index);
    await quitEmulatorInstance(index);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (action === 'reboot' && method === 'POST') {
    stopSingleEmulatorSurf(index);
    stopWorkflowTarget('android', index);
    await rebootEmulatorInstance(index);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (action === 'stop-surf' && method === 'POST') {
    stopSingleEmulatorSurf(index);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (action === 'apply-proxy' && method === 'POST') {
    const resProxy = await applyProxyToInstance(index);
    sendJson(res, 200, { ok: true, ...resProxy });
    return true;
  }

  if (action === 'install-apk' && method === 'POST') {
    const body = await readJsonBody(req);
    await installApkToInstance(index, String(body.apkPath || ''));
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (action === 'upload-apk' && method === 'POST') {
    const tmpApk = await saveUploadedApk(req);
    try {
      await installApkToInstance(index, tmpApk);
      sendJson(res, 200, { ok: true });
    } finally {
      try {
        fs.unlinkSync(tmpApk);
      } catch {
        // ignore
      }
    }
    return true;
  }

  if (action === 'launch-app' && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await launchAppOnInstance(index, String(body.app || ''));
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  if (action === 'screenshot' && method === 'GET') {
    const png = await captureEmulatorScreenshot(index);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.end(png);
    return true;
  }

  if (action === 'input' && method === 'POST') {
    const body = await readJsonBody(req);
    const kind = String(body.kind || '');
    if (kind === 'tap') {
      await sendEmulatorInput(index, { kind: 'tap', x: Number(body.x), y: Number(body.y) });
    } else if (kind === 'swipe') {
      await sendEmulatorInput(index, {
        kind: 'swipe',
        x1: Number(body.x1),
        y1: Number(body.y1),
        x2: Number(body.x2),
        y2: Number(body.y2),
        durationMs: body.durationMs !== undefined ? Number(body.durationMs) : undefined,
      });
    } else if (kind === 'key') {
      await sendEmulatorInput(index, { kind: 'key', key: String(body.key || '') });
    } else if (kind === 'text') {
      await sendEmulatorInput(index, { kind: 'text', text: String(body.text || '') });
    } else {
      sendJson(res, 400, { error: 'Lệnh điều khiển màn hình không hợp lệ' });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}
