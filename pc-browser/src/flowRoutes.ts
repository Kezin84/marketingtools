import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { endPick, pickAt, pickDo, pickFind, startPick } from './flowPick.js';
import { tableSheet } from './flowSteps.js';
import {
  addRows,
  createTable,
  deleteRows,
  deleteSample,
  deleteSecret,
  deleteTable,
  deleteUpload,
  getTable,
  IMG_PREFIX,
  listSamples,
  listSecrets,
  listTables,
  listUploads,
  newUploadPath,
  patchRow,
  readSample,
  resetRows,
  saveSample,
  saveSecret,
  tableImagePath,
  updateTable,
} from './flowStore.js';
import { readTrace, runImagePath } from './flowTrace.js';
import { buildXlsx } from './flowXlsx.js';
import { controlRun, liveTrace } from './workflowRunner.js';
import type { WorkflowRouteHelpers } from './workflowRoutes.js';
import type { PageTarget, WorkflowStep } from './workflowTypes.js';

const MAX_UPLOAD = 500 * 1024 * 1024;
const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function sendFile(res: ServerResponse, file: string): void {
  if (!file) {
    res.statusCode = 410;
    res.end();
    return;
  }
  res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}

/** Nhận tệp to, ghi thẳng xuống đĩa chứ không giữ trong bộ nhớ */
export function receiveFile(
  req: IncomingMessage,
  rawName: string,
  dir?: string
): Promise<string> {
  const { name, file } = newUploadPath(rawName, dir);
  const tmp = `${file}.dang-tai`;
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    let size = 0;
    const fail = (msg: string): void => {
      out.destroy();
      fs.rm(tmp, { force: true }, () => reject(new Error(msg)));
    };
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_UPLOAD) {
        req.unpipe(out);
        req.resume();
        fail('Tệp tối đa 500 MB');
      }
    });
    req.on('aborted', () => fail('Đang gửi thì mất kết nối'));
    out.on('error', () => fail('Máy tính không ghi được tệp'));
    out.on('finish', () => {
      fs.renameSync(tmp, file);
      resolve(name);
    });
    req.pipe(out);
  });
}

const list = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : []);
const ids = (raw: unknown): string[] => list(raw).filter((x): x is string => typeof x === 'string');

/** Các đường /api/flow: bảng dữ liệu, ô mật khẩu, tệp, chỉ trên trang, chạy từng bước, xem lại. */
export async function handleFlowRoute(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  url: URL,
  { sendJson, readJsonBody }: WorkflowRouteHelpers
): Promise<boolean> {
  const parts = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
  if (parts[0] !== 'flow') return false;
  const [, area, id = '', sub = '', extra = ''] = parts;
  const ok = (data: object = {}): true => {
    sendJson(res, 200, { ok: true, ...data });
    return true;
  };
  const is = (m: string, a: string): boolean => method === m && area === a;

  if (is('GET', 'state')) {
    return ok({
      tables: listTables(),
      secrets: listSecrets(),
      uploads: listUploads(),
      samples: listSamples(),
    });
  }

  // ---- Bảng dữ liệu ----
  if (area === 'tables') {
    if (method === 'GET' && id && sub === 'img') {
      sendFile(res, tableImagePath(id, IMG_PREFIX + extra));
      return true;
    }
    if (method === 'GET' && id && sub === 'xlsx') {
      const t = getTable(id);
      const body = buildXlsx(t.name, tableSheet(id));
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.end(body);
      return true;
    }
    if (method === 'GET' && id) return ok({ table: getTable(id) });
    if (method === 'DELETE' && id) {
      deleteTable(id);
      return ok();
    }
    const body = await readJsonBody(req);
    if (method === 'POST' && !id) {
      const t = createTable(String(body.name || ''), body.cols);
      const rows = list(body.rows);
      if (rows.length) addRows(t.id, rows);
      return ok({ table: getTable(t.id) });
    }
    if (method === 'PATCH' && !sub) {
      const r = body.rename as { from?: unknown; to?: unknown } | undefined;
      return ok({
        table: updateTable(id, {
          name: body.name,
          cols: body.cols,
          ...(r ? { rename: { from: String(r.from ?? ''), to: String(r.to ?? '') } } : {}),
        }),
      });
    }
    if (method === 'POST' && sub === 'rows') return ok({ rows: addRows(id, list(body.rows)) });
    if (method === 'PATCH' && sub === 'rows') return ok({ row: patchRow(id, extra, body.cells) });
    if (method === 'POST' && sub === 'remove-rows') {
      deleteRows(id, ids(body.ids));
      return ok();
    }
    if (method === 'POST' && sub === 'reset') {
      resetRows(id);
      return ok();
    }
    return false;
  }

  // ---- Ô mật khẩu: chỉ ghi vào và xoá, không có đường nào đọc ra ----
  if (is('POST', 'secrets')) {
    const b = await readJsonBody(req);
    await saveSecret(String(b.name || ''), String(b.value || ''), String(b.site || ''));
    return ok({ secrets: listSecrets() });
  }
  if (is('DELETE', 'secrets')) {
    deleteSecret(id);
    return ok({ secrets: listSecrets() });
  }

  // ---- Tệp để tải lên ----
  if (is('POST', 'uploads')) {
    return ok({
      name: await receiveFile(req, url.searchParams.get('name') || 'tep'),
      uploads: listUploads(),
    });
  }
  if (is('DELETE', 'uploads')) {
    deleteUpload(id);
    return ok({ uploads: listUploads() });
  }

  // ---- Ảnh mẫu của riêng bạn ----
  if (is('GET', 'samples')) return ok({ image: readSample(id) });
  if (is('POST', 'samples')) {
    saveSample(id, String((await readJsonBody(req)).image || ''));
    return ok({ samples: listSamples() });
  }
  if (is('DELETE', 'samples')) {
    deleteSample(id);
    return ok({ samples: listSamples() });
  }

  // ---- Chỉ trên trang ----
  if (is('POST', 'pick')) {
    const b = await readJsonBody(req);
    if (!id) {
      return ok({
        view: await startPick({
          profileId: String(b.profileId || ''),
          url: String(b.url || ''),
          runId: String(b.runId || ''),
        }),
      });
    }
    if (sub === 'at') return ok({ spot: await pickAt(id, Number(b.x) || 0, Number(b.y) || 0) });
    if (sub === 'do') return ok({ view: await pickDo(id, b) });
    if (sub === 'find') {
      return ok(await pickFind(id, (b.target as PageTarget | null) || null, ids(b.texts)));
    }
    if (sub === 'end') {
      await endPick(id);
      return ok();
    }
  }

  // ---- Chạy từng bước và xem lại ----
  if (is('POST', 'runs') && sub === 'control') {
    const b = await readJsonBody(req);
    controlRun(id, String(b.action || ''), b.step as WorkflowStep | undefined);
    return ok();
  }
  if (is('GET', 'runs') && sub === 'img') {
    sendFile(res, runImagePath(id, extra));
    return true;
  }
  if (is('GET', 'runs') && id) return ok({ trace: liveTrace(id) || readTrace(id) });
  return false;
}
