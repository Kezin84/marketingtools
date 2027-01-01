import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { receiveFile } from './flowRoutes.js';
import { safeName } from './flowStore.js';
import { DATA_DIR, pushLog, tokenMatches, writeJsonAtomic } from './store.js';
import type { WorkflowRouteHelpers } from './workflowRoutes.js';
import { acceptWs, type WsLink } from './wsLink.js';

/**
 * Điều khiển cả máy tính Windows từ điện thoại hay máy khác. Phần chụp màn hình, chuột, phím nằm ở
 * desktop-helper.cs; tệp này mở chương trình đó lúc có người vào, chuyển hình và thao tác qua lại.
 */

const SOURCE = path.join(import.meta.dirname, 'desktop-helper.cs');
const SAVED = path.join(DATA_DIR, 'desktop.json');
const CSC = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
);
/** Chỉ dùng khi chạy thử: thư mục có sẵn demo.png, không đụng tới màn hình và chuột thật */
const DEMO = process.env.PC_DESKTOP_DEMO || '';

interface Visit {
  who: string;
  at: number;
  seconds: number;
}
interface Saved {
  allowed: boolean;
  last: Visit | null;
}
let saved: Saved | null = null;
function load(): Saved {
  if (saved) return saved;
  saved = { allowed: false, last: null };
  try {
    const raw = JSON.parse(fs.readFileSync(SAVED, 'utf8')) as Partial<Saved>;
    saved = { allowed: raw.allowed === true, last: raw.last || null };
  } catch {
    // Chưa từng bật
  }
  return saved;
}
function save(patch: Partial<Saved>): void {
  saved = { ...load(), ...patch };
  writeJsonAtomic(SAVED, saved);
}

// ---- Chương trình chụp màn hình ----
let building: Promise<string> | null = null;
function helperExe(): Promise<string> {
  building ??= (async () => {
    const source = fs.readFileSync(SOURCE);
    const mark = crypto.createHash('sha1').update(source).digest('hex').slice(0, 10);
    const exe = path.join(DATA_DIR, `dieu-khien-${mark}.exe`);
    if (fs.existsSync(exe)) return exe;
    if (!fs.existsSync(CSC)) throw new Error('Windows này thiếu .NET nên chưa điều khiển được');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    for (const old of fs.readdirSync(DATA_DIR)) {
      if (/^dieu-khien-\w+\.exe$/.test(old)) {
        try {
          fs.rmSync(path.join(DATA_DIR, old));
        } catch {
          // Bản cũ còn đang chạy, lần sau xoá
        }
      }
    }
    const args = ['/nologo', '/codepage:65001', '/optimize+', '/target:winexe', `/out:${exe}`];
    args.push('/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', SOURCE);
    await new Promise<void>((resolve, reject) => {
      execFile(CSC, args, { windowsHide: true, timeout: 60_000 }, (err, out) => {
        if (!err) return resolve();
        console.error('[PC-Browser] Khong tao duoc chuong trinh dieu khien:', out || err.message);
        reject(new Error('Máy tính chưa tạo được phần điều khiển'));
      });
    });
    return exe;
  })();
  building.catch(() => (building = null));
  return building;
}

// ---- Ai đang điều khiển ----
interface Session {
  link: WsLink;
  who: string;
  since: number;
  proc: ChildProcess | null;
  over: boolean;
  /** Nhắn đều để bên kia biết đường nối còn sống, kể cả khi màn hình đứng yên */
  beat: NodeJS.Timeout;
}
let active: Session | null = null;

type Why = 'token' | 'off' | 'taken' | 'kicked' | 'locked' | 'failed' | 'left';
function finish(s: Session, why: Why, text = ''): void {
  if (s.over) return;
  s.over = true;
  clearInterval(s.beat);
  s.link.send(JSON.stringify({ t: 'end', why, text }));
  s.link.close();
  // Đóng đầu vào thì chương trình tự nhả hết phím rồi thoát, quá 2 giây mới tắt hẳn
  s.proc?.stdin?.end();
  const proc = s.proc;
  if (proc) setTimeout(() => proc.exitCode === null && proc.kill(), 2_000).unref();
  if (active !== s) return;
  active = null;
  const seconds = Math.round((Date.now() - s.since) / 1000);
  save({ last: { who: s.who, at: s.since, seconds } });
  pushLog('info', `${s.who} đã thôi điều khiển máy tính`);
}
export function stopDesktop(): void {
  if (active) finish(active, 'left');
}

function onPacket(s: Session, type: string, body: Buffer): void {
  if (s.over) return;
  const text = (): string => body.toString('utf8');
  const tell = (o: object): void => s.link.send(JSON.stringify(o));
  if (type === 'F') s.link.send(body);
  else if (type === 'S') {
    tell({
      t: 'screens',
      list: text()
        .split(';')
        .map((x) => x.split(' ').map(Number)),
    });
  } else if (type === 'E') tell({ t: 'blocked', on: text() === 'blocked' });
  else if (type === 'C') tell({ t: 'copied', text: text() });
  else if (type === 'N') tell({ t: 'copied', text: null });
  else if (type === 'B') {
    if (text() === 'locked') {
      save({ allowed: false });
      pushLog('warn', 'Đã tắt cho phép điều khiển từ bảng trên máy tính');
      finish(s, 'locked');
    } else finish(s, 'kicked');
  }
}

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');
const num = (v: unknown, min: number, max: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
};
/** Đổi thao tác nhận từ web thành một dòng lệnh, lạ thì bỏ qua */
export function toLine(raw: unknown): string {
  if (!Array.isArray(raw)) return '';
  const [cmd, a, b, c, d] = raw as unknown[];
  const spot = (v: unknown): number => num(v, 0, 32_000);
  switch (cmd) {
    case 'ack':
    case 'up':
      return cmd;
    case 'm':
      return `m ${spot(a)} ${spot(b)}`;
    case 'b':
      return `b ${num(a, 0, 2)} ${b ? 1 : 0}${c === undefined ? '' : ` ${spot(c)} ${spot(d)}`}`;
    case 'w':
      return `w ${num(a, -9_000, 9_000)} ${num(b, -9_000, 9_000)}`;
    case 'k':
      return `k ${num(a, 8, 254)} ${b ? 1 : 0}`;
    case 'press':
      return Array.isArray(a) && a.length && a.length < 7
        ? `press ${a.map((k) => num(k, 8, 254)).join(' ')}`
        : '';
    case 'copy':
      return `copy ${num(a, 1, 254)}`;
    case 't':
    case 'paste':
      return typeof a === 'string' && a ? `${cmd} ${b64(a.slice(0, 200_000))}` : '';
    case 'view':
      return `view ${num(a, 0, 15)} ${num(b, 20, 95)} ${num(c, 30, 100)}`;
    default:
      return '';
  }
}

async function begin(link: WsLink, hello: Record<string, unknown>): Promise<Session | null> {
  const refuse = (why: Why, text = ''): null => {
    link.send(JSON.stringify({ t: 'end', why, text }));
    link.close();
    return null;
  };
  if (!tokenMatches(String(hello.token || ''))) return refuse('token');
  if (!load().allowed) return refuse('off');
  const who = safeName(String(hello.who || ''), 'Thiết bị khác').slice(0, 24);
  const beat = setInterval(() => link.send(JSON.stringify({ t: 'hi' })), 4_000);
  const s: Session = { link, who, since: Date.now(), proc: null, over: false, beat };
  // Mỗi lúc một người: người vào sau được điều khiển, người trước dừng lại
  if (active) finish(active, 'taken');
  active = s;
  link.onClose = () => finish(s, 'left');
  let exe: string;
  try {
    exe = await helperExe();
  } catch (err) {
    finish(s, 'failed', (err as Error).message);
    return null;
  }
  if (s.over) return null;
  const args = DEMO ? ['--demo', path.join(DEMO, 'demo.png'), path.join(DEMO, 'lenh.txt')] : [];
  // Không dùng windowsHide: nó giấu luôn bảng báo đang có người điều khiển
  const proc = spawn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  s.proc = proc;
  proc.stdin.on('error', () => undefined);
  proc.stderr.on('data', (d: Buffer) => console.error('[PC-Browser] Dieu khien:', String(d)));
  const dead = (): void => finish(s, 'failed', 'Phần điều khiển trên máy tính vừa dừng');
  proc.on('error', dead);
  proc.on('exit', dead);
  let rest: Buffer = Buffer.alloc(0);
  let parts: Buffer[] = [];
  let have = 0;
  proc.stdout.on('data', (d: Buffer) => {
    parts.push(d);
    have += d.length;
    // Gói to thì gom đủ rồi mới nối, khỏi chép đi chép lại
    if (rest.length >= 4 && rest.length + have < 4 + rest.readUInt32LE(0)) return;
    rest = Buffer.concat([rest, ...parts]);
    parts = [];
    have = 0;
    while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32LE(0)) {
      const end = 4 + rest.readUInt32LE(0);
      onPacket(s, String.fromCharCode(rest[4]!), rest.subarray(5, end));
      rest = rest.subarray(end);
    }
  });
  const view = `${num(hello.screen, 0, 15)} ${num(hello.quality, 20, 95)} ${num(hello.scale, 30, 100)}`;
  proc.stdin.write(`start ${view} ${b64(who)}\n`);
  link.send(JSON.stringify({ t: 'ready', name: os.hostname() }));
  pushLog('warn', `${who} bắt đầu điều khiển máy tính`);
  return s;
}

/** Nhận đường nối hai chiều ở /api/desktop/live. Mã kết nối nằm ở câu đầu tiên, không nằm ở địa chỉ. */
export function handleDesktopUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
  if ((req.url || '').split('?')[0] !== '/api/desktop/live' || process.platform !== 'win32') {
    socket.destroy();
    return;
  }
  const link = acceptWs(req, socket, head);
  if (!link) return;
  let s: Session | null = null;
  let asked = false;
  const slow = setTimeout(() => !asked && link.close(), 10_000);
  link.onText = (text) => {
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!asked) {
      asked = true;
      clearTimeout(slow);
      void begin(link, (msg || {}) as Record<string, unknown>).then((now) => (s = now));
      return;
    }
    const line = toLine(msg);
    if (line && s && !s.over) s.proc?.stdin?.write(`${line}\n`);
  };
}

/**
 * Người hỏi có đang ngồi ở chính máy này không. Đường từ xa đi qua Tailscale cũng tới từ 127.0.0.1,
 * nhưng Tailscale luôn ghi thêm địa chỉ thật của người hỏi.
 */
export function isHere(req: IncomingMessage): boolean {
  if (!/^(::ffff:)?127\.|^::1$/.test(req.socket.remoteAddress || '')) return false;
  const via = String(req.headers['x-forwarded-for'] || '').trim();
  const mine = (ip: string): boolean =>
    Object.values(os.networkInterfaces()).some((l) => l?.some((a) => a.address === ip));
  if (via) return mine(via);
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '');
}

// ---- Gửi tệp, lấy tệp ----
const PLACES = {
  downloads: { id: '{374DE290-123F-4565-9164-39C4925E467B}', usual: 'Downloads' },
  desktop: { id: 'Desktop', usual: 'Desktop' },
};
type Place = keyof typeof PLACES;
const folders = new Map<Place, string>();
/** Thư mục có thể đã được dời sang ổ khác nên hỏi Windows */
async function folder(place: Place): Promise<string> {
  const { id, usual } = PLACES[place];
  if (DEMO) return path.join(DEMO, usual);
  const known = folders.get(place);
  if (known) return known;
  const out = await new Promise<string>((resolve) => {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
    execFile('reg', ['query', key, '/v', id], { windowsHide: true }, (_e, o) => resolve(o || ''));
  });
  const raw = /REG_(?:EXPAND_)?SZ\s+(.+)/.exec(out)?.[1]?.trim() || '';
  const moved = raw.replace(/%([^%]+)%/g, (_m, k: string) => process.env[k] || '');
  const dir = moved && fs.existsSync(moved) ? moved : path.join(os.homedir(), usual);
  folders.set(place, dir);
  return dir;
}
async function listFiles(): Promise<object[]> {
  const all: Array<{ place: Place; name: string; size: number; at: number }> = [];
  for (const place of Object.keys(PLACES) as Place[]) {
    const dir = await folder(place);
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (
        !e.isFile() ||
        /^(desktop\.ini|~\$.*|.*\.(crdownload|part|dang-tai|lnk|url))$/i.test(e.name)
      )
        continue;
      const st = await fs.promises.stat(path.join(dir, e.name)).catch(() => null);
      if (st) all.push({ place, name: e.name, size: st.size, at: st.mtimeMs });
    }
  }
  return all.sort((a, b) => b.at - a.at).slice(0, 100);
}
const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
};

/** Các đường /api/desktop, đã kiểm mã kết nối */
export async function handleDesktopRoute(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  url: URL,
  { sendJson, readJsonBody }: WorkflowRouteHelpers
): Promise<boolean> {
  const sub = url.pathname.replace(/^\/api\/desktop\/?/, '').replace(/\/+$/, '');
  const view = (): void =>
    sendJson(res, 200, {
      supported: process.platform === 'win32',
      allowed: load().allowed,
      here: isHere(req),
      active: active && { who: active.who, since: active.since },
      last: load().last,
    });

  if (method === 'GET' && !sub) {
    view();
    return true;
  }
  if (method === 'POST' && sub === 'allow') {
    const on = (await readJsonBody(req)).on === true;
    if (!isHere(req)) throw new Error('Chỉ bật, tắt được khi ngồi ở máy tính');
    if (on) await helperExe();
    save({ allowed: on });
    if (!on && active) finish(active, 'locked');
    pushLog('info', on ? 'Đã cho phép điều khiển máy tính từ xa' : 'Đã tắt điều khiển từ xa');
    view();
    return true;
  }
  if (!load().allowed) throw new Error('Máy tính đang tắt Cho phép điều khiển');
  if (method === 'POST' && sub === 'upload') {
    const name = url.searchParams.get('name') || 'tep';
    sendJson(res, 200, { name: await receiveFile(req, name, await folder('downloads')) });
    return true;
  }
  if (method === 'GET' && sub === 'files') {
    sendJson(res, 200, { files: await listFiles() });
    return true;
  }
  if (method === 'GET' && sub === 'file') {
    const place = url.searchParams.get('place') === 'desktop' ? 'desktop' : 'downloads';
    const name = url.searchParams.get('name') || '';
    // Chỉ lấy tệp nằm ngay trong hai thư mục này
    if (!name || name !== path.win32.basename(name) || name.includes(':'))
      throw new Error('Không thấy tệp này');
    const file = path.join(await folder(place), name);
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st?.isFile()) throw new Error('Tệp này vừa bị xoá hoặc đổi tên');
    res.setHeader(
      'Content-Type',
      TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream'
    );
    res.setHeader('Content-Length', st.size);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
    return true;
  }
  return false;
}
