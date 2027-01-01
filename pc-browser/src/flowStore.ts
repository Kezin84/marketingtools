import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, writeJsonAtomic } from './store.js';

/** Bảng dữ liệu, ô mật khẩu, tệp để dùng, ảnh mẫu và những thứ nhớ giữa các lượt chạy. */

const TABLES_DIR = path.join(DATA_DIR, 'tables');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const SAMPLES_DIR = path.join(DATA_DIR, 'samples');
const MEMORY_PATH = path.join(DATA_DIR, 'flow-memory.json');
const SECRETS_PATH = path.join(DATA_DIR, 'secrets.json');
const KEY_PATH = path.join(DATA_DIR, 'secrets.key');
const SAVE_ROOT = path.join(os.homedir(), 'Downloads', 'SUPER SONAI');
const MAX_ROWS = 10_000;
const MAX_COLS = 40;
const MAX_CELL = 20_000;
export const IMG_PREFIX = 'anh:';

const uid = (p: string): string => `${p}_${crypto.randomBytes(5).toString('hex')}`;
/** Tên tệp do người khác đưa vào thì bỏ hết đường dẫn và ký tự lạ */
export const safeName = (raw: string, fallback = 'tep'): string =>
  path
    .basename(raw.replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120)
    .trim() || fallback;

// ---- Bảng dữ liệu ----

export interface FlowRow {
  id: string;
  c: Record<string, string>;
  /** Lượt chạy gần nhất đã làm tới dòng này */
  run?: { at: number; ok: boolean; note: string };
}
export interface FlowTable {
  id: string;
  name: string;
  cols: string[];
  rows: FlowRow[];
  createdAt: number;
  updatedAt: number;
}
export interface FlowTableInfo {
  id: string;
  name: string;
  cols: string[];
  count: number;
  updatedAt: number;
}

let tables: Map<string, FlowTable> | null = null;
const dirty = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const tableFile = (id: string): string => path.join(TABLES_DIR, `${id}.json`);

function allTables(): Map<string, FlowTable> {
  if (tables) return tables;
  tables = new Map();
  if (!fs.existsSync(TABLES_DIR)) return tables;
  for (const f of fs.readdirSync(TABLES_DIR)) {
    if (!/^tb_[a-f0-9]+\.json$/.test(f)) continue;
    try {
      const t = JSON.parse(fs.readFileSync(path.join(TABLES_DIR, f), 'utf8')) as FlowTable;
      tables.set(t.id, t);
    } catch {
      console.warn('[PC-Flow] Khong doc duoc bang', f);
    }
  }
  return tables;
}

/** Ghi dồn sau nửa giây, kịch bản sửa nhiều dòng liền nhau không phải ghi đĩa từng lần */
function touch(t: FlowTable): void {
  t.updatedAt = Math.max(Date.now(), t.updatedAt + 1);
  dirty.add(t.id);
  flushTimer ??= setTimeout(flushTables, 500);
}
export function flushTables(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  fs.mkdirSync(TABLES_DIR, { recursive: true });
  for (const id of dirty) {
    const t = tables?.get(id);
    if (t) writeJsonAtomic(tableFile(id), t);
  }
  dirty.clear();
}

export function listTables(): FlowTableInfo[] {
  return [...allTables().values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((t) => ({
      id: t.id,
      name: t.name,
      cols: t.cols,
      count: t.rows.length,
      updatedAt: t.updatedAt,
    }));
}
export function getTable(id: string): FlowTable {
  const t = allTables().get(id);
  if (!t) throw new Error('Bảng này không còn nữa');
  return t;
}

const cleanCol = (raw: unknown): string =>
  String(raw ?? '')
    .replace(/[{}\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
function cleanCols(raw: unknown): string[] {
  const out: string[] = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    const name = cleanCol(c);
    if (name && !out.includes(name)) out.push(name);
  }
  if (out.length > MAX_COLS) throw new Error(`Mỗi bảng tối đa ${MAX_COLS} cột`);
  return out;
}
const cleanCells = (raw: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const name = cleanCol(k);
    if (name) out[name] = String(v ?? '').slice(0, MAX_CELL);
  }
  return out;
};

export function createTable(name: string, cols: unknown): FlowTable {
  const clean = cleanCol(name);
  if (!clean) throw new Error('Hãy đặt tên cho bảng');
  const list = cleanCols(cols);
  const t: FlowTable = {
    id: uid('tb'),
    name: clean,
    cols: list.length ? list : ['Tên'],
    rows: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  allTables().set(t.id, t);
  touch(t);
  return t;
}

export function updateTable(
  id: string,
  patch: { name?: unknown; cols?: unknown; rename?: { from: string; to: string } }
): FlowTable {
  const t = getTable(id);
  if (patch.name !== undefined) {
    const clean = cleanCol(patch.name);
    if (!clean) throw new Error('Hãy đặt tên cho bảng');
    t.name = clean;
  }
  if (patch.rename) {
    const from = patch.rename.from;
    const to = cleanCol(patch.rename.to);
    const at = t.cols.indexOf(from);
    if (at < 0 || !to) throw new Error('Không đổi được tên cột');
    if (to !== from && t.cols.includes(to)) throw new Error('Bảng đã có cột này');
    t.cols[at] = to;
    for (const r of t.rows) {
      if (to === from || r.c[from] === undefined) continue;
      r.c[to] = r.c[from];
      delete r.c[from];
    }
  }
  if (patch.cols !== undefined) {
    const list = cleanCols(patch.cols);
    if (!list.length) throw new Error('Bảng cần ít nhất một cột');
    t.cols = list;
    for (const r of t.rows) for (const k of Object.keys(r.c)) if (!list.includes(k)) delete r.c[k];
  }
  touch(t);
  return t;
}
export function deleteTable(id: string): void {
  getTable(id);
  allTables().delete(id);
  dirty.delete(id);
  fs.rmSync(tableFile(id), { force: true });
  fs.rmSync(path.join(TABLES_DIR, id), { recursive: true, force: true });
}

/** Cột nào bảng chưa có thì thêm vào cuối */
function growCols(t: FlowTable, cells: Record<string, string>): void {
  for (const k of Object.keys(cells)) {
    if (t.cols.includes(k)) continue;
    if (t.cols.length >= MAX_COLS) throw new Error(`Mỗi bảng tối đa ${MAX_COLS} cột`);
    t.cols.push(k);
  }
}
export function addRows(id: string, list: unknown[]): FlowRow[] {
  const t = getTable(id);
  if (t.rows.length + list.length > MAX_ROWS) {
    throw new Error(`Mỗi bảng tối đa ${MAX_ROWS.toLocaleString('vi-VN')} dòng`);
  }
  const out = list.map((x): FlowRow => {
    const c = cleanCells(x);
    growCols(t, c);
    return { id: uid('r'), c };
  });
  t.rows.push(...out);
  touch(t);
  return out;
}
export function patchRow(
  tableId: string,
  rowId: string,
  cells: unknown,
  run?: FlowRow['run']
): FlowRow | null {
  const t = getTable(tableId);
  const row = t.rows.find((r) => r.id === rowId);
  if (!row) return null;
  const c = cleanCells(cells);
  growCols(t, c);
  Object.assign(row.c, c);
  if (run) row.run = run;
  touch(t);
  return row;
}
export function deleteRows(tableId: string, ids: string[]): void {
  const t = getTable(tableId);
  const gone = new Set(ids);
  t.rows = t.rows.filter((r) => !gone.has(r.id));
  touch(t);
}
/** Cho chạy lại từ đầu: quên việc đã làm tới dòng nào */
export function resetRows(tableId: string): void {
  const t = getTable(tableId);
  for (const r of t.rows) delete r.run;
  touch(t);
}

export function saveTableImage(tableId: string, file: string): string {
  getTable(tableId);
  const name = `${crypto.randomBytes(8).toString('hex')}${path.extname(file) || '.jpg'}`;
  const dir = path.join(TABLES_DIR, tableId);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(file, path.join(dir, name));
  return IMG_PREFIX + name;
}
/** Đường dẫn ảnh của một ô, ô không phải ảnh thì trả về rỗng */
export function tableImagePath(tableId: string, cell: string): string {
  if (!cell.startsWith(IMG_PREFIX)) return '';
  const file = path.join(
    TABLES_DIR,
    path.basename(tableId),
    path.basename(cell.slice(IMG_PREFIX.length))
  );
  return fs.existsSync(file) ? file : '';
}

// ---- Nhớ giữa các lượt ----

let memory: Record<string, string> | null = null;
function loadMemory(): Record<string, string> {
  if (memory) return memory;
  try {
    memory = JSON.parse(fs.readFileSync(MEMORY_PATH, 'utf8')) as Record<string, string>;
  } catch {
    memory = {};
  }
  return memory;
}
export const recall = (key: string): string | undefined => loadMemory()[key];
export function remember(key: string, value: string): void {
  loadMemory()[key] = value.slice(0, MAX_CELL);
  writeJsonAtomic(MEMORY_PATH, loadMemory());
}
/** Xoá kịch bản thì quên luôn những gì nó đã nhớ */
export function forgetMemory(workflowId: string): void {
  const all = loadMemory();
  const keys = Object.keys(all).filter((k) => k.startsWith(`${workflowId}|`));
  if (!keys.length) return;
  for (const k of keys) delete all[k];
  writeJsonAtomic(MEMORY_PATH, all);
}

// ---- Ô mật khẩu ----

interface StoredSecret {
  name: string;
  /** Chỉ cho gõ vào trang này, trống là trang nào cũng được */
  site: string;
  box: string;
  updatedAt: number;
}
let masterKey: Buffer | null = null;

/** Khoá được Windows giữ hộ, chép tệp sang máy khác hay tài khoản Windows khác thì không mở được */
function winProtect(data: Buffer, open: boolean): Promise<Buffer> {
  const verb = open ? 'Unprotect' : 'Protect';
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${verb}($b,$null,'CurrentUser'))`;
  return new Promise((resolve, reject) => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
    });
    let out = '';
    ps.stdout.on('data', (d: Buffer) => (out += d.toString()));
    ps.on('error', reject);
    ps.on('close', (code) =>
      code === 0 && out.trim()
        ? resolve(Buffer.from(out.trim(), 'base64'))
        : reject(new Error('Windows không mở được ô mật khẩu'))
    );
    ps.stdin.end(data.toString('base64'));
  });
}
async function getKey(): Promise<Buffer> {
  if (masterKey) return masterKey;
  const win = process.platform === 'win32';
  if (fs.existsSync(KEY_PATH)) {
    const raw = Buffer.from(fs.readFileSync(KEY_PATH, 'utf8'), 'base64');
    masterKey = win ? await winProtect(raw, true) : raw;
  } else {
    const key = crypto.randomBytes(32);
    const stored = win ? await winProtect(key, false) : key;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(KEY_PATH, stored.toString('base64'), { mode: 0o600 });
    masterKey = key;
  }
  return masterKey;
}
function readSecrets(): StoredSecret[] {
  try {
    const raw = JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8')) as unknown;
    return Array.isArray(raw) ? (raw as StoredSecret[]) : [];
  } catch {
    return [];
  }
}
export const listSecrets = (): Array<Omit<StoredSecret, 'box'>> =>
  readSecrets().map(({ name, site, updatedAt }) => ({ name, site, updatedAt }));

export async function saveSecret(rawName: string, value: string, rawSite: string): Promise<void> {
  const name = cleanCol(rawName);
  if (!name || !value) throw new Error('Hãy nhập tên và mật khẩu');
  let site = rawSite.trim().toLowerCase();
  if (site) {
    try {
      site = new URL(/^https?:/.test(site) ? site : `https://${site}`).hostname.replace(
        /^www\./,
        ''
      );
    } catch {
      throw new Error('Địa chỉ trang chưa đúng');
    }
  }
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await getKey(), iv);
  const body = Buffer.concat([c.update(value, 'utf8'), c.final()]);
  const box = Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  const rest = readSecrets().filter((s) => s.name !== name);
  writeJsonAtomic(SECRETS_PATH, [...rest, { name, site, box, updatedAt: Date.now() }]);
}
export function deleteSecret(name: string): void {
  writeJsonAtomic(
    SECRETS_PATH,
    readSecrets().filter((s) => s.name !== name)
  );
}
export async function openSecret(name: string, pageUrl: string): Promise<string> {
  const s = readSecrets().find((x) => x.name === name);
  if (!s) throw new Error(`Không còn mật khẩu tên “${name}”`);
  if (s.site) {
    let host = '';
    try {
      host = new URL(pageUrl).hostname;
    } catch {
      // Trang trống
    }
    if (host !== s.site && !host.endsWith(`.${s.site}`)) {
      throw new Error(`Mật khẩu “${name}” chỉ được gõ ở trang ${s.site}`);
    }
  }
  const raw = Buffer.from(s.box, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', await getKey(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

// ---- Tệp để tải lên trang ----

export const listUploads = (): Array<{ name: string; size: number; at: number }> =>
  fs.existsSync(UPLOADS_DIR)
    ? fs
        .readdirSync(UPLOADS_DIR)
        .filter((n) => !n.endsWith('.dang-tai'))
        .map((name) => {
          const st = fs.statSync(path.join(UPLOADS_DIR, name));
          return { name, size: st.size, at: st.mtimeMs };
        })
        .sort((a, b) => b.at - a.at)
    : [];
/** Chỗ ghi một tệp mới, trùng tên thì thêm số */
export function newUploadPath(
  rawName: string,
  dir = UPLOADS_DIR
): { name: string; file: string } {
  fs.mkdirSync(dir, { recursive: true });
  return freePath(dir, safeName(rawName));
}
function freePath(dir: string, name: string): { name: string; file: string } {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 1; ; i++) {
    const n = i === 1 ? name : `${base} (${i})${ext}`;
    const file = path.join(dir, n);
    if (!fs.existsSync(file)) return { name: n, file };
  }
}
export function deleteUpload(name: string): void {
  fs.rmSync(path.join(UPLOADS_DIR, safeName(name)), { force: true });
}
/** Tên trong kho tệp, hoặc đường dẫn đầy đủ trên máy tính */
export function resolveUpload(raw: string): string {
  const text = raw.trim().replace(/^"(.*)"$/, '$1');
  const file = path.isAbsolute(text) ? text : path.join(UPLOADS_DIR, safeName(text));
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new Error(`Không thấy tệp “${path.basename(text)}” trên máy tính`);
  }
  return file;
}

/** Nơi cất các tệp kịch bản tải về: thư mục Downloads, mục SUPER SONAI */
export function savePath(folder: string, name: string): string {
  const sub = folder.trim() ? safeName(folder.trim(), '') : '';
  const dir = path.join(SAVE_ROOT, sub);
  fs.mkdirSync(dir, { recursive: true });
  return freePath(dir, safeName(name)).file;
}

// ---- Ảnh mẫu do người dùng thay ----

const sampleFile = (kind: string): string =>
  path.join(SAMPLES_DIR, `${kind.replace(/[^a-z_-]/g, '')}.img`);
export const listSamples = (): string[] =>
  fs.existsSync(SAMPLES_DIR) ? fs.readdirSync(SAMPLES_DIR).map((f) => f.replace(/\.img$/, '')) : [];
export function saveSample(kind: string, dataUrl: string): void {
  if (!/^[a-z_-]{2,30}$/.test(kind)) throw new Error('Bước này không có ảnh mẫu');
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
    throw new Error('Tệp này không phải ảnh');
  }
  fs.mkdirSync(SAMPLES_DIR, { recursive: true });
  fs.writeFileSync(sampleFile(kind), dataUrl);
}
export const readSample = (kind: string): string => {
  try {
    return fs.readFileSync(sampleFile(kind), 'utf8');
  } catch {
    return '';
  }
};
export const deleteSample = (kind: string): void => fs.rmSync(sampleFile(kind), { force: true });
