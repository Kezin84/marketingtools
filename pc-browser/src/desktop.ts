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
/** Mã PIN chỉ lưu dạng đã băm, mở tệp ra cũng không đọc được mã */
interface Pin {
  salt: string;
  hash: string;
}
interface Saved {
  /** Của bản chưa có mã PIN: máy đã từng cho phép thì được đặt mã đầu tiên từ xa */
  allowed: boolean;
  pin: Pin | null;
  /** Số lần nhập sai liên tiếp */
  wrong: number;
  /** Nhập sai nhiều quá thì tới lúc này mới được nhập tiếp */
  waitUntil: number;
  last: Visit | null;
}
let saved: Saved | null = null;
function load(): Saved {
  if (saved) return saved;
  saved = { allowed: false, pin: null, wrong: 0, waitUntil: 0, last: null };
  try {
    const raw = JSON.parse(fs.readFileSync(SAVED, 'utf8')) as Partial<Saved>;
    saved = {
      allowed: raw.allowed === true,
      pin: raw.pin?.salt && raw.pin.hash ? raw.pin : null,
      wrong: Number(raw.wrong) || 0,
      waitUntil: Number(raw.waitUntil) || 0,
      last: raw.last || null,
    };
  } catch {
    // Chưa từng bật
  }
  return saved;
}
function save(patch: Partial<Saved>): void {
  saved = { ...load(), ...patch };
  writeJsonAtomic(SAVED, saved);
}

// ---- Mã PIN ----
const TRIES = 5;
const WAIT_MS = 5 * 60_000;
const hashPin = (pin: string, salt: string): Buffer =>
  crypto.scryptSync(pin, Buffer.from(salt, 'hex'), 32);
const waitLeft = (): number => Math.max(0, Math.ceil((load().waitUntil - Date.now()) / 1000));
/** Đúng thì trả về ok. Sai 5 lần liền thì phải chờ 5 phút, kể cả khi chương trình chạy lại */
function checkPin(raw: unknown): { ok: boolean; left: number; wait: number } {
  const now = load();
  const wait = waitLeft();
  if (!now.pin || wait) return { ok: false, left: 0, wait };
  const ok = crypto.timingSafeEqual(
    hashPin(String(raw ?? '').slice(0, 12), now.pin.salt),
    Buffer.from(now.pin.hash, 'hex')
  );
  if (ok) {
    if (now.wrong) save({ wrong: 0 });
    return { ok, left: TRIES, wait: 0 };
  }
  const wrong = now.wrong + 1;
  if (wrong < TRIES) {
    save({ wrong });
    return { ok, left: TRIES - wrong, wait: 0 };
  }
  save({ wrong: 0, waitUntil: Date.now() + WAIT_MS });
  pushLog('warn', `Nhập sai mã PIN ${TRIES} lần, tạm khoá 5 phút`);
  return { ok, left: 0, wait: waitLeft() };
}
const waitText = (seconds: number): string =>
  `Nhập sai nhiều lần, chờ ${Math.ceil(seconds / 60)} phút rồi thử lại`;
function savePin(pin: string): void {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPin(pin, salt).toString('hex');
  save({ pin: { salt, hash }, allowed: false, wrong: 0, waitUntil: 0 });
}
function easyPin(pin: string): boolean {
  const step = (way: number): boolean =>
    [...pin].every((d, i) => !i || (Number(pin[i - 1]) + way + 10) % 10 === Number(d));
  return step(0) || step(1) || step(-1);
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
  /** Giấy vào cửa cho phần gửi tệp, lấy tệp, chỉ người đã nhập đúng mã PIN mới có */
  pass: string;
  /** Nhắn đều để bên kia biết đường nối còn sống, kể cả khi màn hình đứng yên */
  beat: NodeJS.Timeout;
}
let active: Session | null = null;
/** Nhập đúng mã PIN rồi thì 10 phút không dùng tới mới phải nhập lại */
const PASS_MS = 10 * 60_000;
const passes = new Map<string, number>();
/** use: đang dùng thật thì gia hạn. Trang tự hỏi lại đều đều thì không */
const passOk = (raw: unknown, use = false): boolean => {
  for (const [p, until] of passes) if (until < Date.now()) passes.delete(p);
  const pass = typeof raw === 'string' ? raw : '';
  if (!pass || !passes.has(pass)) return false;
  if (use && passes.get(pass) !== Infinity) passes.set(pass, Date.now() + PASS_MS);
  return true;
};
const newPass = (until: number): string => {
  const pass = crypto.randomBytes(24).toString('hex');
  passes.set(pass, until);
  return pass;
};

type Why =
  'token' | 'off' | 'pin' | 'wait' | 'changed' | 'taken' | 'kicked' | 'locked' | 'failed' | 'left';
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
  if (why === 'kicked' || why === 'locked' || why === 'changed') passes.clear();
  else if (passes.has(s.pass)) passes.set(s.pass, Date.now() + PASS_MS);
  if (active !== s) return;
  active = null;
  const seconds = Math.round((Date.now() - s.since) / 1000);
  save({ last: { who: s.who, at: s.since, seconds } });
  pushLog('info', `${s.who} đã thôi điều khiển máy tính`);
}
export function stopDesktop(): void {
  if (active) finish(active, 'left');
}

/** Xoá mã PIN: không ai vào được nữa cho tới khi ngồi ở máy tính đặt mã mới */
function closeDoor(): void {
  save({ pin: null, allowed: false, wrong: 0, waitUntil: 0 });
  if (active) finish(active, 'locked');
  passes.clear();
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
  else if (type === 'P') tell({ t: 'shot', ok: text() === 'ok' });
  else if (type === 'B') {
    if (text() === 'locked') {
      closeDoor();
      pushLog('warn', 'Đã tắt điều khiển từ xa bằng bảng trên máy tính');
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
    case 'shot':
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
  const refuse = (why: Why, more: object = {}): null => {
    link.send(JSON.stringify({ t: 'end', why, text: '', ...more }));
    link.close();
    return null;
  };
  if (!tokenMatches(String(hello.token || ''))) return refuse('token');
  if (!load().pin) return refuse('off');
  // Trang đang mở là bản cũ nên chưa biết hỏi mã PIN
  if (hello.pin === undefined) return refuse('pin', { text: 'Tải lại trang để nhập mã PIN' });
  const known = passOk(hello.pass, true);
  if (!hello.pin && !known) return refuse('pin');
  if (!known) {
    const check = checkPin(hello.pin);
    if (!check.ok)
      return check.wait
        ? refuse('wait', { seconds: check.wait })
        : refuse('pin', { left: check.left });
  }
  const who = safeName(String(hello.who || ''), 'Thiết bị khác').slice(0, 24);
  const beat = setInterval(() => link.send(JSON.stringify({ t: 'hi' })), 4_000);
  const pass = newPass(Infinity);
  const s: Session = { link, who, since: Date.now(), proc: null, over: false, pass, beat };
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
  link.send(JSON.stringify({ t: 'ready', name: os.hostname(), pass }));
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

// ---- Hình màn hình cho trang Điều khiển máy tính ----
const shooting = new Map<string, Promise<{ image: string; screens: number }>>();
function picture(screen: number, full: boolean): Promise<{ image: string; screens: number }> {
  const key = `${screen} ${full}`;
  const going = shooting.get(key);
  if (going) return going;
  const job = (async () => {
    const exe = await helperExe();
    const args = [
      ...(DEMO ? ['--demo', path.join(DEMO, 'demo.png'), path.join(DEMO, 'lenh.txt')] : []),
      ...['--pic', String(screen), full ? 'full' : 'small'],
    ];
    const out = await new Promise<Buffer>((resolve, reject) => {
      const room = { encoding: 'buffer' as const, maxBuffer: 80 * 1024 * 1024, timeout: 15_000 };
      execFile(exe, args, { ...room, windowsHide: true }, (err, data) => {
        if (!err && data.length > 1) return resolve(data);
        reject(
          new Error(
            (err as { code?: unknown } | null)?.code === 3
              ? 'Máy tính đang ở màn hình khoá nên không chụp được'
              : 'Máy tính chưa chụp được màn hình'
          )
        );
      });
    });
    const kind = full ? 'image/png' : 'image/jpeg';
    return {
      image: `data:${kind};base64,${out.subarray(1).toString('base64')}`,
      screens: out[0]!,
    };
  })().finally(() => shooting.delete(key));
  shooting.set(key, job);
  return job;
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
      pin: Boolean(load().pin),
      // Đặt mã đầu tiên: ngồi ở máy tính, hoặc máy đã từng cho phép điều khiển từ bản trước
      canSet: isHere(req) || Boolean(load().pin) || load().allowed,
      wait: waitLeft(),
      open: passOk(req.headers['x-desk-pass']),
      here: isHere(req),
      active: active && { who: active.who, since: active.since },
      last: load().last,
    });

  if (method === 'GET' && !sub) {
    view();
    return true;
  }
  // Nhập mã PIN ngay trên trang để thấy hình, chụp, gửi và lấy tệp mà không cần vào điều khiển
  if (method === 'POST' && sub === 'unlock') {
    const body = await readJsonBody(req);
    if (!load().pin) throw new Error('Máy tính chưa có mã PIN');
    const check = checkPin(body.pin);
    if (check.wait) throw new Error(waitText(check.wait));
    if (!check.ok) throw new Error(`Mã PIN chưa đúng, còn ${check.left} lần`);
    pushLog('info', `${safeName(String(body.who || ''), 'Thiết bị khác')} vừa nhập đúng mã PIN`);
    sendJson(res, 200, { pass: newPass(Date.now() + PASS_MS) });
    return true;
  }
  // Đặt mã, đổi mã. Để trống mã mới là tắt hẳn điều khiển từ xa
  if (method === 'POST' && sub === 'pin') {
    const body = await readJsonBody(req);
    const next = String(body.pin ?? '');
    const old = load().pin;
    if (next && !/^\d{6}$/.test(next)) throw new Error('Mã PIN phải đủ 6 số');
    if (next && easyPin(next)) throw new Error('Mã này dễ đoán quá, chọn mã khác');
    if (!isHere(req)) {
      if (!old && !load().allowed) throw new Error('Mã PIN đầu tiên phải đặt khi ngồi ở máy tính');
      if (old) {
        const check = checkPin(body.old);
        if (check.wait) throw new Error(waitText(check.wait));
        if (!check.ok) throw new Error(`Mã PIN cũ chưa đúng, còn ${check.left} lần`);
      }
    }
    // Chỉ hỏi mã cũ đúng chưa, để báo sai ngay trước khi chọn mã mới
    if (body.check === true) {
      view();
      return true;
    }
    if (next) {
      await helperExe();
      savePin(next);
      if (active) finish(active, 'changed');
      passes.clear();
      pushLog('info', old ? 'Đã đổi mã PIN điều khiển máy tính' : 'Đã đặt mã PIN điều khiển');
    } else {
      closeDoor();
      pushLog('info', 'Đã tắt điều khiển từ xa');
    }
    view();
    return true;
  }
  const full = url.searchParams.get('full') === '1';
  // Hình nhỏ trên trang tự xem lại đều đều nên không tính là đang dùng
  if (!passOk(req.headers['x-desk-pass'], sub !== 'picture' || full))
    throw new Error('Nhập mã PIN rồi mới làm được việc này');
  if (method === 'GET' && sub === 'picture') {
    sendJson(res, 200, await picture(num(url.searchParams.get('screen'), 0, 15), full));
    return true;
  }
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
