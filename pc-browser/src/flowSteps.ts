import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { findOnce, findsCheck, readItems, readNumber, readSpot } from './flowPage.js';
import {
  addRows,
  getTable,
  openSecret,
  patchRow,
  recall,
  remember,
  resolveUpload,
  safeName,
  savePath,
  saveTableImage,
  tableImagePath,
} from './flowStore.js';
import { buildXlsx } from './flowXlsx.js';
import { sendTelegramFile, sendTelegramHtmlMessage } from './workflowStore.js';
import type { PageTarget, WorkflowStep } from './workflowTypes.js';

/** Các bước làm được trên mọi trang web. Mỗi bước trả về một câu kể lại việc vừa làm. */

export interface FlowEnv {
  page: Page;
  workflowId: string;
  profileId: string;
  /** Chữ và số kịch bản đang nhớ */
  vars: Record<string, string>;
  /** Ảnh và tệp đang nhớ: tên và đường dẫn trên máy */
  files: Record<string, string>;
  lists: Record<string, Array<Record<string, string>>>;
  /** Bộ nhớ sao chép riêng của lượt chạy, không đụng tới bộ nhớ của Windows */
  clip: { text: string; file: string } | null;
  row: { tableId: string; rowId: string; no: number } | null;
  rowText: string;
  rowKey: string;
  /** Chạy tiếp từ dòng này, chỉ dùng cho bảng đầu tiên gặp */
  startRow: number;
  /** Thoát sớm: dừng cả lượt, thoát vòng lặp, hay qua dòng sau */
  signal: '' | 'end' | 'break' | 'next';
  /** Trang hiện bảng hỏi thì bấm gì */
  dialog: 'ok' | 'no';
  /** Chạy thử: không gửi báo, không ghi nhớ cho lần sau */
  trial: boolean;
  runDir: string;
  shots: number;
}
export interface FlowHost {
  stopped: () => boolean;
  /** Trả về false khi người dùng bấm dừng */
  sleep: (ms: number) => Promise<boolean>;
  /** Người dùng xin tự làm thì đứng yên ở đây. Chỉ gọi lúc chưa làm gì dở trên trang. */
  rest: () => Promise<boolean>;
  runSteps: (steps: WorkflowStep[]) => Promise<boolean>;
  /** Kể việc đang làm dở, ví dụ dòng nào trên bao nhiêu dòng */
  tell: (text: string) => void;
  /** Một dòng hỏng nhưng được phép qua dòng sau */
  rowFailed: (err: unknown) => Promise<void>;
}
/** Trang đòi xác minh: dừng hẳn và báo, không thử lại */
export class VerifyError extends Error {}

const rand = (a: number, b: number): number =>
  a + Math.floor(Math.random() * (Math.max(a, b) - a + 1));
const num = (v: unknown, fallback: number, min = 0, max = 1e9): number => {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' && v !== null ? Math.max(min, Math.min(max, n)) : fallback;
};
const VAR = /\{\{\s*([^{}\n]+?)\s*\}\}/g;
export const fill = (raw: unknown, vars: Record<string, string>): string =>
  String(raw ?? '').replace(VAR, (_m, k: string) => vars[k] ?? '');
/** Ô chỉ ghi đúng một tên thì trả về tên đó */
const soleName = (raw: unknown): string =>
  String(raw ?? '').match(/^\s*\{\{\s*([^{}\n]+?)\s*\}\}\s*$/)?.[1] || '';
const words = (raw: string): string[] =>
  raw
    .split(/[\r\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
const targetOf = (raw: unknown): PageTarget | null => {
  const t = raw as PageTarget | undefined;
  return t && Array.isArray(t.css) && t.css.length ? t : null;
};
const short = (s: string, n = 60): string => (s.length > n ? `${s.slice(0, n)}…` : s);
const secs = (ms: number): string => `${(ms / 1000).toFixed(1).replace('.', ',')} giây`;

// ---- Chờ và tìm ----

interface Want {
  target: PageTarget | null;
  texts: string[];
  name: string;
}
const wantOf = (
  p: Record<string, unknown>,
  env: FlowEnv,
  key = 'target',
  textKey = 'texts'
): Want => {
  const target = targetOf(p[key]);
  const texts = words(fill(p[textKey], env.vars));
  return { target, texts, name: target?.label || texts.join(' hoặc ') };
};

async function waitFor(
  env: FlowEnv,
  host: FlowHost,
  want: Want,
  ms: number,
  o: { clickable?: boolean; hidden?: boolean } = {}
): Promise<Locator | null> {
  let end = Date.now() + ms;
  for (;;) {
    const hit = await findOnce(env.page, { ...want, ...o }).catch(() => null);
    if (hit || host.stopped() || Date.now() >= end) return hit;
    if (!(await host.sleep(300))) return null;
    const from = Date.now();
    if (!(await host.rest())) return null;
    end += Date.now() - from;
  }
}
async function need(
  env: FlowEnv,
  host: FlowHost,
  p: Record<string, unknown>,
  o: { clickable?: boolean; hidden?: boolean; want?: Want } = {}
): Promise<Locator> {
  const want = o.want || wantOf(p, env);
  if (!want.target && !want.texts.length) throw new Error('Chưa chọn chỗ trên trang');
  const sec = num(p.maxSec, 15, 1, 600);
  const hit = await waitFor(env, host, want, sec * 1000, o);
  if (hit) return hit;
  const check = await findsCheck(env.page);
  if (check) throw new VerifyError(check);
  throw new Error(`Chờ ${sec} giây không thấy “${short(want.name)}”`);
}

// ---- Chuột ----

/** Nút trả tiền thì máy không bao giờ tự bấm */
const PAY =
  /(thanh toán|trả tiền|chuyển tiền|chuyển khoản|nạp tiền|đặt hàng|đặt mua|place order|pay now|pay \$|confirm payment|complete purchase|checkout)/i;
async function guardPay(loc: Locator): Promise<void> {
  const label = await loc
    .evaluate((el) => {
      const b = (el.closest('button,a,[role=button],input') || el) as HTMLElement;
      return `${b.innerText || ''} ${(b as HTMLInputElement).value || ''} ${b.getAttribute('aria-label') || ''}`.trim();
    })
    .catch(() => '');
  if (label.length < 60 && PAY.test(label)) {
    throw new Error(`“${short(label, 40)}” là nút trả tiền, máy không tự bấm`);
  }
}

/** Bấm xong mà trang mở thẻ mới thì đi theo thẻ đó */
async function follow(env: FlowEnv, host: FlowHost, job: () => Promise<unknown>): Promise<boolean> {
  const ctx = env.page.context();
  let opened: Page | null = null;
  const onPage = (pg: Page): void => void (opened = pg);
  ctx.on('page', onPage);
  try {
    await job();
    if (!(await host.sleep(rand(700, 1400)))) return false;
  } finally {
    ctx.off('page', onPage);
  }
  const next = opened as Page | null;
  if (!next || next.isClosed()) return false;
  env.page = next;
  await next.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => undefined);
  return true;
}

async function dragTo(
  env: FlowEnv,
  host: FlowHost,
  from: Locator,
  p: Record<string, unknown>
): Promise<void> {
  await from.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
  const a = await from.boundingBox();
  if (!a) throw new Error('Không kéo được chỗ này');
  const x = a.x + a.width / 2;
  const y = a.y + a.height / 2;
  let tx = x + num(p.dx, 0, -5000, 5000);
  let ty = y + num(p.dy, 0, -5000, 5000);
  const dropAt = wantOf(p, env, 'drop', 'dropTexts');
  if (dropAt.target || dropAt.texts.length) {
    const to = await need(env, host, p, { want: dropAt, clickable: false });
    const b = await to.boundingBox();
    if (!b) throw new Error('Không thấy chỗ để thả');
    tx = b.x + b.width / 2;
    ty = b.y + b.height / 2;
  } else if (tx === x && ty === y) {
    throw new Error('Chưa chọn chỗ thả');
  }
  const m = env.page.mouse;
  await m.move(x, y, { steps: 6 });
  await m.down();
  await host.sleep(rand(120, 260));
  // Nhích nhẹ trước để trang nhận ra là đang kéo
  await m.move(x + Math.sign(tx - x) * 6, y + Math.sign(ty - y) * 6, { steps: 3 });
  await m.move(tx, ty, { steps: rand(14, 26) });
  await host.sleep(rand(150, 320));
  await m.move(tx, ty);
  await m.up();
}

const MOUSE: Record<string, string> = {
  click: 'Đã bấm',
  double: 'Đã bấm đúp',
  right: 'Đã bấm chuột phải',
  hover: 'Đã rê tới',
  drag: 'Đã kéo',
};
async function doMouse(
  env: FlowEnv,
  host: FlowHost,
  p: Record<string, unknown>,
  modifiers: Array<'Control' | 'Shift' | 'Alt'> = []
): Promise<string> {
  const how = String(p.mouse || 'click');
  const want = wantOf(p, env);
  const loc = await need(env, host, p, { clickable: true });
  if (how === 'hover') {
    await loc.hover({ timeout: 8_000 });
    await host.sleep(rand(500, 1000));
  } else if (how === 'drag') {
    await dragTo(env, host, loc, p);
    await host.sleep(rand(500, 1000));
  } else {
    await guardPay(loc);
    const moved = await follow(env, host, () =>
      loc.click({
        timeout: 10_000,
        delay: rand(40, 110),
        modifiers,
        ...(how === 'double' ? { clickCount: 2 } : {}),
        ...(how === 'right' ? { button: 'right' as const } : {}),
      })
    );
    if (moved) return `${MOUSE[how] || MOUSE.click} “${short(want.name)}”, chuyển sang thẻ mới`;
  }
  return `${MOUSE[how] || MOUSE.click} “${short(want.name)}”`;
}

// ---- Bàn phím, sao chép, dán ----

const KEY_NAMES: Record<string, string> = {
  ctrl: 'Control',
  control: 'Control',
  cmd: 'Meta',
  win: 'Meta',
  esc: 'Escape',
  del: 'Delete',
  space: 'Space',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  pgdn: 'PageDown',
  pgup: 'PageUp',
};
const normalKeys = (raw: string): string =>
  raw
    .split('+')
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => KEY_NAMES[k.toLowerCase()] || (k.length === 1 ? k.toLowerCase() : k))
    .join('+');
/** Những phím điều khiển cửa sổ hay máy tính, không phải trang web */
const WINDOW_KEYS = /^(Alt\+F4|Control\+(Shift\+)?[wqtn]|F1[12]|Meta(\+.*)?)$/;

const takeSelection = (page: Page): Promise<string> =>
  page
    .evaluate(() => {
      const el = document.activeElement as HTMLInputElement | null;
      if (el && typeof el.selectionStart === 'number' && el.type !== 'password') {
        return el.value.slice(el.selectionStart, el.selectionEnd ?? undefined);
      }
      return String(window.getSelection() || '');
    })
    .catch(() => '');

/** Ảnh hoặc tệp đang nhớ với tên này, kể cả ảnh nằm trong ô của dòng đang làm */
const fileOf = (env: FlowEnv, name: string): string =>
  !name
    ? ''
    : env.files[name] ||
      (env.row?.tableId ? tableImagePath(env.row.tableId, env.vars[name] || '') : '');

function setClip(env: FlowEnv, name: string, text: string, file = ''): void {
  env.clip = { text, file };
  if (!name) return;
  if (file) {
    env.files[name] = file;
    delete env.vars[name];
  } else {
    env.vars[name] = text;
    delete env.files[name];
  }
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};
/** Dán ảnh như người dùng bấm Ctrl V: trang nhận một tệp ảnh từ bộ nhớ sao chép */
async function pasteFile(env: FlowEnv, file: string): Promise<void> {
  const body = fs.readFileSync(file);
  const ext = path.extname(file).toLowerCase();
  const taken = await env.page.evaluate(
    ({ b64, name, type }) => {
      // Mọi thứ phải do chính trang tạo ra, đồ của bên điều khiển thì trang không đọc được
      type Win = typeof globalThis & { wrappedJSObject?: Win; Object: ObjectConstructor };
      const w = (window as unknown as Win).wrappedJSObject || (window as unknown as Win);
      const bin = atob(b64);
      const bytes = new w.Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const parts = new w.Array<BlobPart>();
      parts.push(bytes);
      const kind = new w.Object() as FilePropertyBag;
      kind.type = type;
      const init = new w.Object() as EventInit;
      init.bubbles = true;
      init.cancelable = true;
      const e = new w.ClipboardEvent('paste', init);
      e.clipboardData!.items.add(new w.File(parts, name, kind));
      const at = (document.activeElement || document.body) as Element & {
        wrappedJSObject?: Element;
      };
      return !(at.wrappedJSObject || at).dispatchEvent(e);
    },
    { b64: body.toString('base64'), name: path.basename(file), type: MIME[ext] || 'image/jpeg' }
  );
  if (taken) return;
  // Trang không nhận dán ảnh thì đưa thẳng vào ô chọn ảnh gần nhất
  const inputs = env.page.locator('input[type=file]');
  const n = await inputs.count();
  for (let i = n - 1; i >= 0; i--) {
    const accept = (await inputs.nth(i).getAttribute('accept')) || '';
    if (accept && !/image|\.(jpe?g|png)/i.test(accept)) continue;
    await inputs.nth(i).setInputFiles(file);
    return;
  }
  throw new Error('Trang này không nhận dán ảnh, hãy dùng bước Tải tệp lên');
}
async function paste(env: FlowEnv, raw: unknown): Promise<string> {
  const name = soleName(raw);
  const file = name ? fileOf(env, name) : raw ? '' : env.clip?.file;
  if (file) {
    await pasteFile(env, file);
    return `Đã dán ảnh ${name ? `“${name}”` : 'vừa chép'}`;
  }
  const text = raw ? fill(raw, env.vars) : env.clip?.text || '';
  if (!text) throw new Error(name ? `Chưa nhớ gì với tên “${name}”` : 'Chưa chép gì để dán');
  await env.page.keyboard.insertText(text);
  return `Đã dán “${short(text.replace(/\s+/g, ' '), 50)}”`;
}

async function pressKeys(
  env: FlowEnv,
  host: FlowHost,
  p: Record<string, unknown>
): Promise<string> {
  const combo = normalKeys(fill(p.keys, env.vars));
  if (!combo) throw new Error('Chưa chọn phím');
  if (WINDOW_KEYS.test(combo)) {
    throw new Error('Phím này điều khiển cửa sổ, hãy dùng bước Thẻ trang hoặc Dừng kịch bản');
  }
  const times = num(p.times, 1, 1, 200);
  const label = combo
    .replace('Control', 'Ctrl')
    .split('+')
    .map((k) => (k.length === 1 ? k.toUpperCase() : k))
    .join(' ');
  for (let i = 0; i < times; i++) {
    if (combo === 'Control+c' || combo === 'Control+x') {
      const text = await takeSelection(env.page);
      if (!text) throw new Error('Chưa bôi đen chữ nào để chép');
      setClip(env, String(p.name || '').trim(), text);
      if (combo === 'Control+x') await env.page.keyboard.press('Delete');
      return `Đã chép “${short(text.replace(/\s+/g, ' '), 50)}”`;
    }
    if (combo === 'Control+v') await paste(env, p.value);
    else {
      await env.page.keyboard.press(combo, { delay: rand(30, 80) }).catch(() => {
        throw new Error(`Không nhấn được phím ${label}`);
      });
    }
    if (times > 1 && !(await host.sleep(rand(80, 220)))) break;
  }
  await host.sleep(rand(250, 600));
  return times > 1 ? `Đã nhấn ${label} ${times} lần` : `Đã nhấn ${label}`;
}

// ---- Ảnh và tệp ----

const newFile = (env: FlowEnv, name: string, ext: string): string => {
  fs.mkdirSync(env.runDir, { recursive: true });
  env.shots += 1;
  return path.join(env.runDir, `${safeName(name, 'anh').replace(/\.+/g, '_')}-${env.shots}${ext}`);
};
async function fetchImage(env: FlowEnv, url: string, name: string): Promise<string> {
  const res = await env.page
    .context()
    .request.get(url, { timeout: 30_000, headers: { referer: env.page.url() } });
  const type = res.headers()['content-type'] || '';
  const body = await res.body();
  if (!res.ok() || !type.startsWith('image/') || body.length > 30 * 1024 * 1024) {
    throw new Error('Không tải được ảnh này');
  }
  const ext = type.includes('png')
    ? '.png'
    : type.includes('webp')
      ? '.webp'
      : type.includes('gif')
        ? '.gif'
        : '.jpg';
  const file = newFile(env, name, ext);
  fs.writeFileSync(file, body);
  return file;
}
async function takeImage(env: FlowEnv, loc: Locator, name: string): Promise<string> {
  const src = await readSpot(loc, 'image');
  if (/^https?:/.test(src)) {
    const got = await fetchImage(env, src, name).catch(() => '');
    if (got) return got;
  }
  const file = newFile(env, name, '.jpg');
  await loc.screenshot({ path: file, type: 'jpeg', quality: 88, timeout: 15_000 });
  return file;
}
const RISKY = /\.(exe|msi|bat|cmd|com|scr|js|jse|vbs|vbe|ps1|lnk|reg|hta|jar)$/i;

/** Danh sách tệp để tải lên: tên trong kho, đường dẫn, hoặc ảnh đang nhớ */
function filesOf(raw: unknown, env: FlowEnv): string[] {
  return String(raw ?? '')
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((line) => {
      const name = soleName(line);
      const own = fileOf(env, name);
      if (own) return own;
      const text = fill(line, env.vars);
      if (!text) throw new Error(`Chưa nhớ tệp nào với tên “${name}”`);
      return resolveUpload(text);
    });
}

// ---- Tính ----

/** Cộng trừ nhân chia có ngoặc, không dùng eval */
export function calculate(raw: string): number {
  const src = raw
    .replace(/[×x]/gi, '*')
    .replace(/[:÷]/g, '/')
    .replace(/\s+/g, '')
    .replace(/,/g, '.');
  let i = 0;
  const bad = (): never => {
    throw new Error(`Phép tính “${short(raw, 40)}” chưa đúng`);
  };
  function atom(): number {
    if (src[i] === '-') {
      i++;
      return -atom();
    }
    if (src[i] === '(') {
      i++;
      const v = sum();
      if (src[i++] !== ')') bad();
      return percent(v);
    }
    const m = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (!m) return bad();
    i += m[0].length;
    return percent(Number(m[0]));
  }
  function percent(v: number): number {
    if (src[i] !== '%') return v;
    i++;
    return v / 100;
  }
  function product(): number {
    let v = atom();
    while (src[i] === '*' || src[i] === '/') {
      const op = src[i++];
      const b = atom();
      if (op === '/' && b === 0) throw new Error('Không chia được cho 0');
      v = op === '*' ? v * b : v / b;
    }
    return v;
  }
  function sum(): number {
    let v = product();
    while (src[i] === '+' || src[i] === '-') v = src[i++] === '+' ? v + product() : v - product();
    return v;
  }
  const out = sum();
  if (i < src.length || !Number.isFinite(out)) bad();
  return Math.round(out * 1e6) / 1e6;
}
function doCalc(p: Record<string, unknown>, vars: Record<string, string>): string {
  const input = fill(p.input, vars);
  const a = fill(p.a, vars);
  const b = fill(p.b, vars);
  switch (String(p.op || 'math')) {
    case 'math': {
      // Giá trị kiểu "389.000đ" trong phép tính thì đổi ra số trước
      const expr = String(p.input ?? '').replace(VAR, (_m, k: string) => {
        const n = readNumber(vars[k] ?? '');
        if (!n) throw new Error(`“${k}” chưa có số để tính`);
        return n.startsWith('-') ? `(${n})` : n;
      });
      const v = calculate(expr);
      return String(p.round === false ? v : Math.round(v));
    }
    case 'number': {
      const n = readNumber(input);
      if (!n) throw new Error('Trong câu này không có số nào');
      return n;
    }
    case 'replace':
      return a ? input.split(a).join(b) : input;
    case 'between': {
      const from = a ? input.indexOf(a) : 0;
      if (from < 0) return '';
      const rest = input.slice(from + a.length);
      const to = b ? rest.indexOf(b) : -1;
      return (to < 0 ? rest : rest.slice(0, to)).trim();
    }
    case 'line': {
      const lines = input
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
      const n = num(p.a, 1, -500, 500);
      return (n < 0 ? lines[lines.length + n] : lines[n - 1]) || '';
    }
    case 'money': {
      const n = Number(readNumber(input));
      return Number.isFinite(n) ? n.toLocaleString('vi-VN') : '';
    }
    case 'now':
      return new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
    case 'upper':
      return input.toUpperCase();
    default:
      return input.trim();
  }
}

// ---- So sánh ----

const OPS: Record<string, string> = {
  eq: 'bằng',
  ne: 'khác',
  gt: 'lớn hơn',
  lt: 'nhỏ hơn',
  has: 'có chứa',
  nothas: 'không chứa',
  empty: 'đang trống',
  filled: 'đã có',
};
function compare(left: string, op: string, right: string): boolean {
  const l = left.trim();
  const r = right.trim();
  const nl = readNumber(l);
  const nr = readNumber(r);
  const bothNumbers =
    Boolean(nl && nr) && /^[\d.,\s\u00a0đ₫$€%-]+$/i.test(l) && /^[\d.,\s\u00a0đ₫$€%-]+$/i.test(r);
  const same = bothNumbers ? Number(nl) === Number(nr) : l.toLowerCase() === r.toLowerCase();
  switch (op) {
    case 'ne':
      return !same;
    case 'gt':
    case 'lt':
      // Một bên còn trống thì coi như chưa đúng, không phải lỗi
      if (!l || !r) return false;
      if (!nl || !nr) throw new Error(`“${short(nl ? r : l, 30)}” không phải số nên không so được`);
      return op === 'gt' ? Number(nl) > Number(nr) : Number(nl) < Number(nr);
    case 'has':
      return words(r).some((w) => l.toLowerCase().includes(w.toLowerCase()));
    case 'nothas':
      return !words(r).some((w) => l.toLowerCase().includes(w.toLowerCase()));
    case 'empty':
      return !l;
    case 'filled':
      return Boolean(l);
    default:
      return same;
  }
}

// ---- Bảng che ----

const CLOSERS = [
  'từ chối tất cả',
  'từ chối',
  'chỉ cookie cần thiết',
  'chỉ chấp nhận cần thiết',
  'reject all',
  'decline',
  'decline optional cookies',
  'để sau',
  'lúc khác',
  'không, cảm ơn',
  'bỏ qua',
  'not now',
  'no thanks',
  'maybe later',
  'skip',
  'đóng',
  'close',
  'dismiss',
  'đã hiểu',
  'tôi đã hiểu',
  'got it',
  '×',
  'x',
  '✕',
];
/** Nút đóng nằm trong lớp nổi che trang, không bấm nhầm nút của trang chính */
const overlayButton = (
  page: Page,
  labels: string[]
): Promise<{ x: number; y: number; name: string } | null> =>
  page.evaluate((list) => {
    const all = [
      ...document.querySelectorAll<HTMLElement>('button,a,[role=button],[aria-label],span,div'),
    ];
    for (const want of list) {
      for (const el of all) {
        const name = (el.getAttribute('aria-label') || el.innerText || '').trim().toLowerCase();
        if (name !== want) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 6 || r.height < 6 || r.bottom < 0 || r.top > innerHeight) continue;
        let up: HTMLElement | null = el;
        let over = false;
        while (up && up !== document.body && !over) {
          const pos = getComputedStyle(up).position;
          over =
            pos === 'fixed' ||
            up.getAttribute('role') === 'dialog' ||
            up.getAttribute('aria-modal') === 'true';
          up = up.parentElement;
        }
        if (over) return { x: r.left + r.width / 2, y: r.top + r.height / 2, name };
      }
    }
    return null;
  }, labels);

// ---- Từng bước ----

export async function runFlowStep(
  step: WorkflowStep,
  env: FlowEnv,
  host: FlowHost
): Promise<{ ok: boolean; note: string }> {
  const p = step.params || {};
  const done = (note: string): { ok: boolean; note: string } => ({ ok: !host.stopped(), note });
  const nameTo = (fallback: string): string => String(p.name || '').trim() || fallback;

  switch (step.type) {
    case 'click':
      return done(await doMouse(env, host, p));

    case 'hold_click': {
      const mods = (Array.isArray(p.mods) ? p.mods : ['Control']).filter(
        (m): m is 'Control' | 'Shift' | 'Alt' => ['Control', 'Shift', 'Alt'].includes(String(m))
      );
      const list = targetOf(p.target) ? [] : words(fill(p.texts, env.vars));
      if (list.length < 2) return done(await doMouse(env, host, { ...p, mouse: 'click' }, mods));
      for (const t of list) await doMouse(env, host, { ...p, texts: t, mouse: 'click' }, mods);
      return done(`Đã chọn ${list.length} mục`);
    }

    case 'type_text': {
      const secret = String(p.secret || '');
      const text = secret ? await openSecret(secret, env.page.url()) : fill(p.text, env.vars);
      if (!text) throw new Error('Nội dung gõ đang trống');
      const loc = await need(env, host, p, { clickable: false });
      await loc.click({ timeout: 8_000 }).catch(() => undefined);
      if (p.clear !== false) await loc.fill('', { timeout: 5_000 }).catch(() => undefined);
      if (text.length > 300) await env.page.keyboard.insertText(text);
      else await loc.pressSequentially(text, { delay: rand(45, 120), timeout: 60_000 });
      if (p.pressEnter === true) {
        await host.sleep(rand(200, 500));
        await follow(env, host, () => env.page.keyboard.press('Enter'));
      }
      return done(
        secret ? `Đã gõ mật khẩu “${secret}”` : `Đã gõ “${short(text.replace(/\s+/g, ' '), 50)}”`
      );
    }

    case 'wait_for': {
      const want = wantOf(p, env);
      if (!want.target && !want.texts.length) throw new Error('Chưa chọn thứ cần chờ');
      const from = Date.now();
      const sec = num(p.maxSec, 20, 1, 3600);
      if (p.state === 'hide') {
        while (await findOnce(env.page, { ...want, clickable: false })) {
          if (Date.now() - from > sec * 1000)
            throw new Error(`Chờ ${sec} giây mà “${short(want.name)}” vẫn còn`);
          if (!(await host.sleep(400)) || !(await host.rest())) return done('');
        }
        return done(`Đã mất sau ${secs(Date.now() - from)}`);
      }
      await need(env, host, { ...p, maxSec: sec }, { want, clickable: false });
      return done(`Thấy sau ${secs(Date.now() - from)}`);
    }

    case 'select_option': {
      const value = fill(p.value, env.vars).trim();
      if (!value) throw new Error('Chưa ghi mục cần chọn');
      const loc = await need(env, host, p, { clickable: false });
      const options = await loc
        .evaluate((el) =>
          el.tagName === 'SELECT'
            ? [...(el as HTMLSelectElement).options].map((o) => o.text.trim())
            : null
        )
        .catch(() => null);
      if (options) {
        const low = value.toLowerCase();
        const at = options.findIndex((o) => o.toLowerCase() === low);
        const near = at >= 0 ? at : options.findIndex((o) => o.toLowerCase().includes(low));
        if (near < 0) throw new Error(`Danh sách không có mục “${value}”`);
        await loc.selectOption({ index: near }, { timeout: 8_000 });
      } else {
        await loc.click({ timeout: 8_000 });
        await host.sleep(rand(400, 800));
        const item = await need(
          env,
          host,
          { maxSec: p.maxSec },
          { want: { target: null, texts: [value], name: value }, clickable: false }
        );
        await item.click({ timeout: 8_000 });
      }
      await host.sleep(rand(300, 700));
      return done(`Đã chọn “${short(value)}”`);
    }

    case 'check_box': {
      const on = p.on !== false;
      const loc = await need(env, host, p, { clickable: true, hidden: true });
      const now = await loc.isChecked({ timeout: 3_000 }).catch(() => null);
      if (now === null || now !== on) {
        await loc
          .click({ timeout: 8_000 })
          .catch(() => loc.evaluate((el) => (el as HTMLElement).click()));
      }
      await host.sleep(rand(250, 600));
      return done(
        now === on ? `Ô đã ${on ? 'tích' : 'bỏ tích'} sẵn` : on ? 'Đã tích' : 'Đã bỏ tích'
      );
    }

    case 'tab': {
      const ctx = env.page.context();
      const act = String(p.action || 'new');
      if (act === 'new') {
        env.page = await ctx.newPage();
        const url = fill(p.url, env.vars).trim();
        if (url) {
          await env.page.goto(/^https?:/i.test(url) ? url : `https://${url}`, {
            waitUntil: 'domcontentloaded',
            timeout: 45_000,
          });
        }
        return done('Đã mở thẻ mới');
      }
      const pages = ctx.pages().filter((x) => !x.isClosed());
      const at = pages.indexOf(env.page);
      if (act === 'close') {
        if (pages.length < 2) throw new Error('Chỉ còn một thẻ, đóng nữa là hết');
        await env.page.close();
        env.page = pages[at > 0 ? at - 1 : 1]!;
      } else env.page = pages[act === 'first' ? 0 : (at + 1) % pages.length]!;
      await env.page.bringToFront().catch(() => undefined);
      return done(act === 'close' ? 'Đã đóng thẻ' : 'Đã chuyển thẻ');
    }

    case 'go_back': {
      const act = String(p.action || 'back');
      const opts = { waitUntil: 'domcontentloaded' as const, timeout: 45_000 };
      if (act === 'reload') await env.page.reload(opts);
      else if (!(await env.page.goBack(opts).catch(() => null)) && !env.page.url())
        throw new Error('Không còn trang trước để quay lại');
      await host.sleep(rand(600, 1200));
      return done(act === 'reload' ? 'Đã tải lại trang' : 'Đã về trang trước');
    }

    case 'close_overlay': {
      env.dialog = p.dialog === 'ok' ? 'ok' : 'no';
      const own = words(fill(p.texts, env.vars)).map((x) => x.toLowerCase());
      let n = 0;
      for (; n < 3; n++) {
        const b = await overlayButton(env.page, [...own, ...CLOSERS]).catch(() => null);
        if (!b) break;
        await env.page.mouse.click(b.x, b.y, { delay: rand(40, 90) });
        if (!(await host.sleep(rand(500, 900)))) break;
      }
      if (!n) await env.page.keyboard.press('Escape').catch(() => undefined);
      return done(n ? `Đã đóng ${n} bảng che` : 'Không có bảng che nào');
    }

    case 'press_key':
    case 'hotkey':
      return done(await pressKeys(env, host, p));

    case 'copy': {
      const name = nameTo('Vừa chép');
      const what = String(p.what || 'text');
      if (what === 'url') {
        setClip(env, name, env.page.url());
        return done(`Đã chép địa chỉ trang`);
      }
      if (what === 'selection' || what === 'value') {
        const text = what === 'value' ? fill(p.value, env.vars) : await takeSelection(env.page);
        if (!text)
          throw new Error(
            what === 'value' ? 'Chưa ghi chữ để chép' : 'Chưa bôi đen chữ nào để chép'
          );
        setClip(env, name, text);
        return done(`Đã chép “${short(text.replace(/\s+/g, ' '), 50)}”`);
      }
      const loc = await need(env, host, p, { clickable: false });
      if (what === 'image') {
        setClip(env, name, '', await takeImage(env, loc, name));
        return done(`Đã chép ảnh, nhớ là “${name}”`);
      }
      const text = await readSpot(loc, what === 'link' ? 'link' : 'text');
      if (!text)
        throw new Error(what === 'link' ? 'Chỗ này không có link' : 'Chỗ này không có chữ');
      setClip(env, name, text);
      return done(`Đã chép “${short(text.replace(/\s+/g, ' '), 50)}”`);
    }

    case 'paste': {
      const want = wantOf(p, env);
      if (want.target || want.texts.length) {
        const loc = await need(env, host, p, { clickable: false });
        await loc.click({ timeout: 8_000 });
        await host.sleep(rand(200, 450));
      }
      const note = await paste(env, p.value);
      await host.sleep(rand(400, 900));
      return done(note);
    }

    case 'screenshot': {
      const name = nameTo('Ảnh chụp');
      const file = newFile(env, name, '.jpg');
      const opts = { path: file, type: 'jpeg' as const, quality: 85, timeout: 30_000 };
      if (p.area === 'spot') {
        const loc = await need(env, host, p, { clickable: false });
        await loc.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
        await loc.screenshot(opts);
      } else await env.page.screenshot({ ...opts, scale: 'css', fullPage: p.area === 'full' });
      setClip(env, name, '', file);
      return done(`Đã chụp, nhớ là “${name}”`);
    }

    case 'read_value': {
      const name = nameTo('Đọc được');
      const take = String(p.take || 'text');
      let loc: Locator;
      try {
        loc = await need(env, host, p, { clickable: false });
      } catch (err) {
        if (p.missing !== 'empty' || err instanceof VerifyError) throw err;
        env.vars[name] = '';
        return done('Không thấy, để trống');
      }
      if (take === 'image') {
        setClip(env, name, '', await takeImage(env, loc, name));
        return done(`Đã lấy ảnh, nhớ là “${name}”`);
      }
      const raw = await readSpot(loc, take === 'number' ? 'text' : take);
      const value = take === 'number' ? readNumber(raw) : raw;
      if (!value && p.missing !== 'empty') {
        throw new Error(
          take === 'number'
            ? `“${short(raw, 40)}” không có số nào`
            : 'Thấy chỗ đó nhưng không có gì để đọc'
        );
      }
      env.vars[name] = value;
      delete env.files[name];
      return done(short(value.replace(/\s+/g, ' '), 80) || 'Trống');
    }

    case 'read_list': {
      const cols = (Array.isArray(p.cols) ? p.cols : []) as Array<{
        name: string;
        take: string;
        target?: PageTarget;
      }>;
      const use = cols.filter((c) => c.name && targetOf(c.target));
      if (!use.length) throw new Error('Chưa chỉ món nào trên trang');
      await need(env, host, p, {
        want: { target: use[0]!.target!, texts: [], name: use[0]!.name },
        clickable: false,
      });
      const ask = use.map((c) => ({
        name: c.name,
        css: c.target!.css[0]!,
        take: c.take === 'number' ? 'text' : c.take,
      }));
      const max = num(p.max, 100, 1, 2000);
      const found = new Map<string, Record<string, string>>();
      const scrolls = num(p.scrolls, 0, 0, 100);
      for (let i = 0; i <= scrolls; i++) {
        for (const it of await readItems(env.page, ask, use[0]!.target!.frame)) {
          for (const c of use) if (c.take === 'number') it[c.name] = readNumber(it[c.name] || '');
          found.set(JSON.stringify(it), it);
        }
        if (i === scrolls || found.size >= max) break;
        await env.page.mouse.wheel(0, rand(700, 1100));
        if (!(await host.sleep(rand(900, 1600)))) return done('');
      }
      const list = [...found.values()].filter((x) => Object.values(x).some(Boolean)).slice(0, max);
      const name = nameTo('Danh sách');
      env.lists[name] = list;
      env.vars[name] = list.map((x) => Object.values(x).join(' | ')).join('\n');
      if (!p.tableId) return done(`Lấy được ${list.length} món`);
      const t = getTable(String(p.tableId));
      // Không chọn cột nào để so thì lấy cột đầu tiên món nào cũng có chữ
      const full = use.find((c) => list.every((x) => x[c.name]))?.name;
      const key = String(p.unique || full || '');
      const idOf = (c: Record<string, string>): string =>
        key ? c[key] || '' : use.map((u) => c[u.name] || '').join('\u0001');
      const had = new Set(t.rows.map((r) => idOf(r.c)));
      const fresh = list.filter(
        (x) => !idOf(x) || (!had.has(idOf(x)) && Boolean(had.add(idOf(x))))
      );
      addRows(t.id, fresh);
      return done(`Lấy được ${list.length} món, ghi thêm ${fresh.length} dòng vào “${t.name}”`);
    }

    case 'each_row':
      return eachRow(step, env, host);

    case 'write_row': {
      const t = getTable(String(p.tableId || ''));
      const cells: Record<string, string> = {};
      for (const c of (Array.isArray(p.cells) ? p.cells : []) as Array<{
        col: string;
        value: string;
      }>) {
        if (!c.col) continue;
        const file = fileOf(env, soleName(c.value));
        cells[c.col] =
          file && MIME[path.extname(file).toLowerCase()]
            ? saveTableImage(t.id, file)
            : file
              ? path.basename(file)
              : fill(c.value, env.vars);
      }
      if (!Object.keys(cells).length) throw new Error('Chưa chọn cột nào để ghi');
      const mode = String(p.mode || 'add');
      let rowId = '';
      if (mode === 'current') {
        if (env.row?.tableId !== t.id)
          throw new Error(
            `Không có dòng nào của “${t.name}” đang làm, hãy đặt bước này trong Lấy từng dòng`
          );
        rowId = env.row.rowId;
      } else if (mode === 'find') {
        const v = fill(p.findValue, env.vars).trim().toLowerCase();
        rowId =
          t.rows.find((r) => (r.c[String(p.findCol || '')] || '').trim().toLowerCase() === v)?.id ||
          '';
      }
      const old = t.rows.find((r) => r.id === rowId);
      if (old) {
        // Ảnh cũ bị thay thì xoá luôn cho nhẹ máy
        for (const k of Object.keys(cells)) {
          const gone = tableImagePath(t.id, old.c[k] || '');
          if (gone) fs.rmSync(gone, { force: true });
        }
        patchRow(t.id, rowId, cells);
        for (const [k, v] of Object.entries(cells)) if (env.row?.rowId === rowId) env.vars[k] = v;
        return done(`Đã sửa dòng ${t.rows.indexOf(old) + 1} của “${t.name}”`);
      }
      addRows(t.id, [cells]);
      return done(`Đã thêm dòng ${t.rows.length} vào “${t.name}”`);
    }

    case 'calc': {
      const name = nameTo('Kết quả');
      env.vars[name] = doCalc(p, env.vars);
      delete env.files[name];
      return done(short(env.vars[name]!.replace(/\s+/g, ' '), 80) || 'Trống');
    }

    case 'random_pick': {
      const list = String(p.lines ?? '')
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (!list.length) throw new Error('Chưa ghi câu nào để chọn');
      const pick = fill(list[rand(0, list.length - 1)], env.vars);
      env.vars[nameTo('Câu đã chọn')] = pick;
      return done(short(pick, 80));
    }

    case 'export_table': {
      const t = getTable(String(p.tableId || ''));
      const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
      const file = savePath('', `${safeName(t.name)} ${day}.xlsx`);
      fs.writeFileSync(file, buildXlsx(t.name, tableSheet(t.id)));
      env.files[nameTo('Tệp Excel')] = file;
      return done(`Đã lưu ${t.rows.length} dòng vào ${file}`);
    }

    case 'if': {
      let yes: boolean;
      let note: string;
      if (p.test === 'see' || p.test === 'notsee') {
        const want = wantOf(p, env);
        if (!want.target && !want.texts.length) throw new Error('Chưa chọn thứ cần xem');
        const hit = await waitFor(env, host, want, num(p.maxSec, 3, 0, 120) * 1000, {
          clickable: false,
        });
        yes = Boolean(hit) === (p.test === 'see');
        note = `${hit ? 'Có' : 'Không'} thấy “${short(want.name)}”`;
      } else {
        const left = fill(p.left, env.vars);
        const right = fill(p.right, env.vars);
        const op = String(p.op || 'eq');
        yes = compare(left, op, right);
        note = `${yes ? 'Đúng' : 'Không đúng'}, “${short(left, 30) || 'trống'}” ${OPS[op] || ''}${['empty', 'filled'].includes(op) ? '' : ` “${short(right, 30)}”`}`;
      }
      host.tell(note);
      const ok = await host.runSteps((yes ? step.steps : step.other) || []);
      return { ok, note };
    }

    case 'changed': {
      const now = fill(p.value, env.vars).trim();
      const key = `${env.workflowId}|${step.id}|${env.rowKey || env.profileId}`;
      const before = recall(key);
      env.vars[String(p.oldName || '').trim() || 'Lần trước'] = before ?? '';
      let yes: boolean;
      if (before === undefined) yes = p.first === 'run';
      else if (p.dir === 'up') yes = compare(now, 'gt', before);
      else if (p.dir === 'down') yes = compare(now, 'lt', before);
      else yes = compare(now, 'ne', before);
      const note =
        before === undefined
          ? 'Lần đầu, chưa có gì để so'
          : `${yes ? 'Có khác' : 'Không khác'}, trước là “${short(before, 30)}”`;
      host.tell(note);
      // Chạy thử thì không ghi nhớ, để lần chạy thật vẫn so với lần thật trước đó
      if (!env.trial) remember(key, now);
      const ok = await host.runSteps((yes ? step.steps : step.other) || []);
      return { ok, note };
    }

    case 'stop': {
      const what = String(p.what || 'run');
      env.signal = what === 'loop' ? 'break' : what === 'row' ? 'next' : 'end';
      return {
        ok: false,
        note:
          what === 'loop' ? 'Thoát vòng lặp' : what === 'row' ? 'Qua dòng sau' : 'Dừng kịch bản',
      };
    }

    case 'upload_file': {
      const files = filesOf(p.files, env);
      if (!files.length) throw new Error('Chưa chọn tệp nào');
      const want = wantOf(p, env);
      let box: Locator | null = null;
      if (want.target || want.texts.length) {
        const loc = await need(env, host, p, { clickable: true, hidden: true });
        if (await loc.evaluate((el) => el.matches('input[type=file]'))) box = loc;
        else {
          const wait = env.page.waitForEvent('filechooser', { timeout: 6_000 }).catch(() => null);
          await loc.click({ timeout: 8_000 });
          const chooser = await wait;
          if (chooser) {
            await chooser.setFiles(chooser.isMultiple() ? files : files[0]!);
            await host.sleep(rand(1000, 2000));
            return done(`Đã đưa lên ${chooser.isMultiple() ? files.length : 1} tệp`);
          }
        }
      }
      box ??= env.page.locator('input[type=file]').last();
      if (!(await box.count())) throw new Error('Trang này không có ô chọn tệp');
      const many = await box.evaluate((el) => (el as HTMLInputElement).multiple);
      await box.setInputFiles(many ? files : files[0]!, { timeout: 60_000 });
      await host.sleep(rand(1000, 2000));
      return done(`Đã đưa lên ${many ? files.length : 1} tệp`);
    }

    case 'download_file': {
      const loc = await need(env, host, p, { clickable: p.what !== 'image' });
      const folder = fill(p.folder, env.vars);
      let file: string;
      if (p.what === 'image') {
        const img = await takeImage(env, loc, 'anh');
        file = savePath(folder, path.basename(img));
        fs.copyFileSync(img, file);
      } else {
        const wait = env.page.waitForEvent('download', {
          timeout: num(p.maxSec, 30, 5, 600) * 1000,
        });
        wait.catch(() => undefined);
        await loc.click({ timeout: 8_000 });
        const got = await wait.catch(() => {
          throw new Error('Bấm rồi mà trang không gửi tệp nào về');
        });
        const name = got.suggestedFilename();
        if (RISKY.test(name)) {
          await got.cancel().catch(() => undefined);
          throw new Error(
            `“${short(name, 40)}” là tệp chạy được, có thể chứa mã độc nên máy không tải`
          );
        }
        file = savePath(folder, name);
        await got.saveAs(file);
      }
      env.files[nameTo('Tệp tải về')] = file;
      return done(`Đã lưu ${file}`);
    }

    case 'notify': {
      const text = fill(p.message, { ...env.vars, url: env.page.url() }).trim();
      const raw = soleName(p.image) || String(p.image || '').trim();
      const file = fileOf(env, raw);
      if (raw && !file) throw new Error(`Chưa có ảnh nào tên “${raw}” để gửi`);
      if (!text && !file) throw new Error('Chưa ghi nội dung báo');
      if (env.trial) return done(`Chạy thử nên chưa gửi: ${short(text, 80)}`);
      const res = file
        ? await sendTelegramFile(file, text)
        : await sendTelegramHtmlMessage(TAGS.test(text) ? text : escapeText(text));
      if (!res.ok) return done(`Chưa gửi được: ${res.error}`);
      return done('Đã gửi');
    }

    default:
      return done('');
  }
}
/** Câu có sẵn thẻ in đậm, link của Telegram thì gửi nguyên */
const TAGS = /<\/?(b|i|u|s|a|code|pre)\b/i;
const escapeText = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Bảng thành các dòng chữ để ghi Excel */
export function tableSheet(tableId: string): string[][] {
  const t = getTable(tableId);
  return [t.cols, ...t.rows.map((r) => t.cols.map((c) => (r.c[c] || '').replace(/^anh:/, 'ảnh ')))];
}

// ---- Từng dòng ----

async function eachRow(
  step: WorkflowStep,
  env: FlowEnv,
  host: FlowHost
): Promise<{ ok: boolean; note: string }> {
  const p = step.params || {};
  const from = String(p.from || 'table');
  interface Item {
    cells: Record<string, string>;
    rowId: string;
    no: number;
    skip: boolean;
  }
  let items: Item[];
  let title: string;
  let tableId = '';
  if (from === 'list') {
    const name = String(p.list || '').trim();
    title = name || 'danh sách';
    const list = env.lists[name];
    if (!list) throw new Error(`Chưa có danh sách nào tên “${name}”`);
    items = list.map((cells, i) => ({ cells, rowId: '', no: i + 1, skip: false }));
  } else if (from === 'lines') {
    const name = String(p.as || '').trim() || 'Dòng';
    title = name;
    items = fill(p.lines, env.vars)
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean)
      .map((v, i) => ({ cells: { [name]: v }, rowId: '', no: i + 1, skip: false }));
  } else {
    const t = getTable(String(p.tableId || ''));
    tableId = t.id;
    title = t.name;
    items = t.rows.map((r, i) => ({
      cells: Object.fromEntries(t.cols.map((c) => [c, r.c[c] || ''])),
      rowId: r.id,
      no: i + 1,
      skip: p.which === 'new' && r.run?.ok === true,
    }));
  }
  const start = env.startRow;
  env.startRow = 0;
  const limit = num(p.limit, 0, 0, 100_000);
  const todo = items.filter((x) => !x.skip && x.no >= start).slice(0, limit || undefined);
  const outer = { row: env.row, rowText: env.rowText, rowKey: env.rowKey };
  let bad = 0;
  let n = 0;
  for (const it of todo) {
    if (host.stopped()) break;
    Object.assign(env.vars, it.cells);
    for (const k of Object.keys(it.cells)) delete env.files[k];
    env.row = tableId
      ? { tableId, rowId: it.rowId, no: it.no }
      : { tableId: '', rowId: '', no: it.no };
    env.rowText = `Dòng ${it.no}`;
    env.rowKey = it.rowId || Object.values(it.cells)[0] || String(it.no);
    host.tell(`Dòng ${it.no} trên ${items.length}`);
    const mark = (ok: boolean, note = ''): void => {
      if (tableId && !env.trial)
        patchRow(tableId, it.rowId, {}, { at: Date.now(), ok, note: note.slice(0, 200) });
    };
    try {
      const ok = await host.runSteps(step.steps || []);
      if (!ok && !env.signal) return { ok: false, note: `Ngưng ở dòng ${it.no}` };
      mark(true);
      n += 1;
      const sig = env.signal;
      if (sig === 'end') return { ok: false, note: `Dừng ở dòng ${it.no}` };
      env.signal = '';
      if (sig === 'break') break;
    } catch (err) {
      mark(false, (err as Error).message);
      if (p.onBad !== 'next' || err instanceof VerifyError || host.stopped() || env.page.isClosed())
        throw err;
      bad += 1;
      await host.rowFailed(err);
    }
    if (it !== todo[todo.length - 1]) {
      const lo = num(p.minSec, 1, 0, 3600);
      if (!(await host.sleep(rand(lo * 1000, num(p.maxSec, 3, lo, 3600) * 1000)))) break;
    }
  }
  Object.assign(env, outer);
  if (!todo.length)
    return {
      ok: !host.stopped(),
      note: items.length ? 'Không còn dòng nào chưa làm' : `“${title}” đang trống`,
    };
  return { ok: !host.stopped(), note: `Xong ${n} dòng${bad ? `, hỏng ${bad} dòng` : ''}` };
}
