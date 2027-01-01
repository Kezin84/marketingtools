import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { BrowserContext, Dialog, FileChooser, Page } from 'playwright-core';
import {
  isWatched,
  markWatched,
  startedScriptOf,
  watchedAt,
  type HoldState,
} from './automationRegistry.js';
import { resolveUpload } from './flowStore.js';
import { closeProfileBrowser, handSessionOf, isProfileBusy, openManualProfile } from './runner.js';
import { getSettings, listProfiles, pushLog } from './store.js';
import type { WorkflowRouteHelpers } from './workflowRoutes.js';

/**
 * Điều khiển hồ sơ từ điện thoại: gửi hình trang đang mở về, nhận cú chạm và chữ gõ rồi làm thật
 * trên trang. Hồ sơ đang tắt thì mở ẩn, không hiện cửa sổ trên máy tính.
 */
interface Remote {
  context: BrowserContext;
  page: Page | null;
  /** Các thao tác làm lần lượt, không chồng lên nhau */
  jobs: Promise<unknown>;
  shot: { page: Page; job: Promise<Shot> } | null;
  chooser: FileChooser | null;
  dialog: Dialog | null;
  titles: Map<Page, string>;
  ids: Map<Page, string>;
  listening: Set<Page>;
  note: string;
}
interface Shot {
  hash: string;
  image: Buffer;
  info: PageInfo;
}
interface PageInfo {
  title: string;
  w: number;
  h: number;
  /** Các ô gõ được đang thấy, để điện thoại bật bàn phím ngay lúc chạm */
  fields: Array<{ x: number; y: number; w: number; h: number; kind: string }>;
  focus: string;
  /** Chia ngang trang thành 48 dải, dải nào nhiều nội dung, để điện thoại biết nên xem chỗ nào */
  mass: number[];
}

const IDLE_MS = 10 * 60_000;
const remotes = new Map<string, Remote>();
const openErrors = new Map<string, string>();
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const num = (v: unknown, max = 10_000): number =>
  Number.isFinite(Number(v)) ? Math.max(-max, Math.min(max, Number(v))) : 0;

/** Đang mở kiểu gì và có cho bấm không */
function sourceOf(id: string): {
  context: BrowserContext | null;
  mode: 'hidden' | 'window' | 'script';
  hold: HoldState;
  canAct: boolean;
} | null {
  const hand = handSessionOf(id);
  if (hand) {
    return {
      context: hand.context,
      mode: hand.hidden ? 'hidden' : 'window',
      hold: '',
      canAct: true,
    };
  }
  const script = startedScriptOf(id);
  if (!script) return null;
  const hold = script.holdState?.() || '';
  return {
    context: script.context(),
    mode: 'script',
    hold,
    canAct: hold === 'held' || hold === 'code',
  };
}

function remoteOf(id: string): Remote | null {
  const context = sourceOf(id)?.context;
  const old = remotes.get(id);
  if (old && old.context === context) return old;
  remotes.delete(id);
  if (!context) return null;
  const r: Remote = {
    context,
    page: startedScriptOf(id)?.page?.() || null,
    jobs: Promise.resolve(),
    shot: null,
    chooser: null,
    dialog: null,
    titles: new Map(),
    ids: new Map(),
    listening: new Set(),
    note: '',
  };
  remotes.set(id, r);
  context.on('page', (p) => (r.page = p));
  context.on('close', () => {
    if (remotes.get(id) === r) remotes.delete(id);
  });
  context.on('dialog', (d) => {
    const src = sourceOf(id);
    // Kịch bản đang tự chạy thì nó tự trả lời
    if (src?.mode === 'script' && !(src.canAct && isWatched(id))) return;
    if (d.type() === 'beforeunload' || !isWatched(id)) {
      void (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => undefined);
      return;
    }
    r.dialog = d;
  });
  return r;
}

const pagesOf = (r: Remote): Page[] => r.context.pages().filter((p) => !p.isClosed());
function pageOf(r: Remote): Page | null {
  if (!r.page || r.page.isClosed()) {
    const all = pagesOf(r);
    r.page = all[all.length - 1] || null;
  }
  return r.page;
}
const tabId = (r: Remote, p: Page): string => {
  if (!r.ids.has(p)) r.ids.set(p, crypto.randomBytes(4).toString('hex'));
  return r.ids.get(p)!;
};

/**
 * Trang bấm chọn ảnh thì điện thoại hiện nút chọn ảnh. Chỉ nghe khi có người đang điều khiển,
 * vì lúc nghe thì bảng chọn tệp trên máy tính không hiện ra nữa.
 */
function listen(r: Remote, on: boolean): void {
  for (const p of on ? pagesOf(r) : [...r.listening]) {
    if (on === r.listening.has(p)) continue;
    if (on) {
      r.listening.add(p);
      p.on('filechooser', onChooser);
    } else {
      r.listening.delete(p);
      p.off('filechooser', onChooser);
    }
  }
  if (!on) r.chooser = null;
}
function onChooser(chooser: FileChooser): void {
  for (const r of remotes.values()) if (r.listening.has(chooser.page())) r.chooser = chooser;
}

setInterval(() => {
  for (const [id, r] of remotes) {
    if (!isWatched(id) || !sourceOf(id)?.canAct) listen(r, false);
    // Người xem đi mất khi trang đang hỏi thì trả lời Huỷ, không để trang đứng hình
    if (r.dialog && !isWatched(id)) {
      void r.dialog.dismiss().catch(() => undefined);
      r.dialog = null;
    }
  }
  if (!getSettings().remoteAutoClose) return;
  for (const p of listProfiles()) {
    const s = handSessionOf(p.id);
    if (!s?.hidden || Date.now() - Math.max(s.startedAt, watchedAt(p.id)) < IDLE_MS) continue;
    pushLog('info', 'Hồ sơ mở ẩn đã 10 phút không ai xem nên tự đóng', { id: p.id, name: p.name });
    void closeProfileBrowser(p.id);
  }
}, 4_000).unref();

const INFO = `(() => {
  const out = [];
  const kindOf = (el) => {
    const t = el.tagName;
    if (t === 'SELECT') return 'select';
    if (t === 'TEXTAREA') return 'multi';
    if (t !== 'INPUT') return 'multi';
    if (/^(button|submit|reset|checkbox|radio|file|range|color|hidden|image)$/.test(el.type)) return '';
    if (/^(date|time|month|week|datetime-local|password|email|tel|url|search|number)$/.test(el.type)) return el.type;
    if (el.inputMode === 'numeric' || el.autocomplete === 'one-time-code') return 'number';
    return 'text';
  };
  let focus = '';
  const walk = (doc, ox, oy, depth) => {
    const a = doc.activeElement;
    if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) focus = kindOf(a);
    for (const el of doc.querySelectorAll('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) {
      if (out.length > 60) return;
      const kind = kindOf(el);
      if (!kind || el.disabled || el.readOnly) continue;
      const b = el.getBoundingClientRect();
      if (b.width < 8 || b.height < 8 || b.bottom + oy < 0 || b.top + oy > innerHeight) continue;
      out.push({ x: Math.round(b.left + ox), y: Math.round(b.top + oy), w: Math.round(b.width), h: Math.round(b.height), kind });
    }
    if (depth > 1) return;
    for (const f of doc.querySelectorAll('iframe')) {
      let inner = null;
      try { inner = f.contentDocument; } catch {}
      if (!inner?.body) continue;
      const b = f.getBoundingClientRect();
      walk(inner, ox + b.left + f.clientLeft, oy + b.top + f.clientTop, depth + 1);
    }
  };
  walk(document, 0, 0, 0);
  const mass = new Array(48).fill(0);
  const step = innerWidth / 48;
  const add = (b, k) => {
    const high = Math.min(b.bottom, innerHeight) - Math.max(b.top, 0);
    if (high <= 0 || b.width < 2) return;
    for (let i = Math.max(0, Math.floor(b.left / step)); i < 48 && i * step < b.right; i++) mass[i] += high * k;
  };
  const texts = document.createTreeWalker(document.body || document, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = texts.nextNode(), i = 0; n && i < 1500; n = texts.nextNode(), i++) {
    if (!n.data.trim()) continue;
    range.selectNodeContents(n);
    add(range.getBoundingClientRect(), 1);
  }
  for (const el of [...document.images].slice(0, 200)) add(el.getBoundingClientRect(), 0.25);
  for (const f of out) add({ left: f.x, right: f.x + f.w, top: f.y, bottom: f.y + f.h, width: f.w }, 1);
  return { mass: mass.map(Math.round), title: document.title, w: innerWidth, h: innerHeight, fields: out, focus };
})()`;

function shoot(r: Remote, page: Page): Promise<Shot> {
  if (r.shot?.page === page) return r.shot.job;
  const job = (async () => {
    const image = await page.screenshot({
      type: 'jpeg',
      quality: 62,
      scale: 'css',
      caret: 'initial',
      timeout: 8_000,
    });
    const info = (await page.evaluate(INFO)) as PageInfo;
    r.titles.set(page, info.title);
    return {
      image,
      info,
      hash: crypto.createHash('sha1').update(image).digest('hex').slice(0, 12),
    };
  })().finally(() => {
    if (r.shot?.job === job) r.shot = null;
  });
  r.shot = { page, job };
  return job;
}
/** Đang chụp mà trang hiện bảng hỏi thì hình bị kẹt, bỏ ngay để báo bảng hỏi cho điện thoại */
async function nextShot(r: Remote, page: Page): Promise<Shot | null> {
  let done = false;
  const stuck = async (): Promise<null> => {
    const until = Date.now() + 2_500;
    while (!done && !r.dialog && Date.now() < until) await wait(40);
    return null;
  };
  const shot = await Promise.race([shoot(r, page).catch(() => null), stuck()]);
  done = true;
  return shot;
}

/** Hình mới nhất. Trang chưa đổi gì thì chờ tối đa một giây rồi báo là vẫn vậy. */
async function frame(id: string, have: string): Promise<{ meta: object; image: Buffer | null }> {
  markWatched(id);
  const until = Date.now() + 1_000;
  let before = '';
  for (;;) {
    const src = sourceOf(id);
    if (!src) {
      const error = openErrors.get(id) || '';
      const state = error ? 'error' : isProfileBusy(id) ? 'busy' : 'off';
      return { meta: { state, error }, image: null };
    }
    const r = remoteOf(id);
    const page = r && pageOf(r);
    const base = { mode: src.mode, hold: src.hold, canAct: src.canAct };
    if (!r || !page) return { meta: { state: 'opening', ...base }, image: null };
    listen(r, src.canAct);
    const extra = (): object => ({
      state: 'on',
      ...base,
      url: page.url() === 'about:blank' ? '' : page.url(),
      tabs: pagesOf(r).map((p) => ({
        id: tabId(r, p),
        title:
          r.titles.get(p) ||
          p
            .url()
            .replace(/^https?:\/\/(www\.)?/, '')
            .slice(0, 60),
        on: p === page,
      })),
      chooser: r.chooser ? { many: r.chooser.isMultiple() } : null,
      dialog: r.dialog
        ? { type: r.dialog.type(), text: r.dialog.message(), value: r.dialog.defaultValue() }
        : null,
      note: r.note,
    });
    // Trang đang hiện bảng hỏi thì không chụp được, trả lời xong mới chụp tiếp
    const shot = r.dialog ? null : await nextShot(r, page);
    if (shot && shot.hash !== have) {
      const meta = { ...extra(), ...shot.info, hash: shot.hash };
      r.note = '';
      return { meta, image: shot.image };
    }
    const now = extra();
    before ||= JSON.stringify(now);
    if (Date.now() > until || r.dialog || r.note || before !== JSON.stringify(now)) {
      const meta = { ...now, ...(shot ? { ...shot.info, hash: shot.hash } : {}) };
      r.note = '';
      return { meta, image: null };
    }
    await wait(90);
  }
}

const KEYS = new Set([
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
const cleanUrl = (raw: string): string => {
  const text = raw.trim();
  if (!text) throw new Error('Chưa nhập địa chỉ');
  // Không giống địa chỉ thì coi như từ cần tìm
  if (
    !/^https?:\/\//i.test(text) &&
    (/\s/.test(text) || !/\.[a-z]{2,}|^localhost|^\d+(\.\d+){3}/i.test(text))
  ) {
    return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
  }
  try {
    // Máy trong nhà gọi bằng số hay localhost thì không có https
    const scheme = /^(localhost|\d+(\.\d+){3})([:/]|$)/i.test(text) ? 'http' : 'https';
    return new URL(/^https?:\/\//i.test(text) ? text : `${scheme}://${text}`).href;
  } catch {
    throw new Error('Địa chỉ trang chưa đúng');
  }
};

async function typeText(page: Page, text: string): Promise<void> {
  // Chữ dài thì dán một lần, chữ ngắn thì gõ từng phím cho trang nhận đúng
  if (text.length > 60 || /[\r\n]/.test(text)) await page.keyboard.insertText(text);
  else await page.keyboard.type(text);
}

async function act(r: Remote, b: Record<string, unknown>): Promise<object> {
  const page = pageOf(r);
  if (!page) throw new Error('Trang này đã đóng');
  const load = (job: Promise<unknown>): void =>
    void job.catch((err: Error) => {
      // Vừa bấm sang trang khác nên trang cũ bị bỏ dở thì không phải lỗi
      if (/ABORTED|interrupted|closed/i.test(err.message)) return;
      r.note = 'Không mở được trang này, kiểm tra lại địa chỉ hoặc mạng, proxy';
    });
  const quiet = { waitUntil: 'commit', timeout: 40_000 } as const;
  const at = { x: num(b.x), y: num(b.y) };
  switch (String(b.do)) {
    case 'tap':
      await page.mouse.click(at.x, at.y, { delay: 45, clickCount: b.twice ? 2 : 1 });
      break;
    case 'drag': {
      const pts = (Array.isArray(b.points) ? b.points : []).slice(0, 200) as Array<
        [number, number]
      >;
      if (pts.length < 2) break;
      await page.mouse.move(num(pts[0]![0]), num(pts[0]![1]));
      await page.mouse.down();
      try {
        for (const p of pts.slice(1)) {
          await page.mouse.move(num(p[0]), num(p[1]));
          await wait(12);
        }
      } finally {
        await page.mouse.up();
      }
      break;
    }
    case 'scroll':
      if (b.x !== undefined) await page.mouse.move(at.x, at.y);
      await page.mouse.wheel(num(b.dx, 4_000), num(b.dy, 4_000));
      break;
    case 'type': {
      for (let i = Math.min(500, Math.max(0, num(b.del))); i > 0; i--) {
        await page.keyboard.press('Backspace');
      }
      const text = String(b.text ?? '').slice(0, 20_000);
      if (text) await typeText(page, text);
      break;
    }
    case 'key':
      if (KEYS.has(String(b.key))) await page.keyboard.press(String(b.key));
      break;
    case 'clear':
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');
      break;
    case 'goto':
      load(page.goto(cleanUrl(String(b.url || '')), quiet));
      break;
    case 'back':
      void page.goBack(quiet).catch(() => undefined);
      break;
    case 'reload':
      void page.reload(quiet).catch(() => undefined);
      break;
    case 'tab': {
      const next = pagesOf(r).find((p) => r.ids.get(p) === b.id);
      if (!next) throw new Error('Thẻ này đã đóng');
      r.page = next;
      await next.bringToFront().catch(() => undefined);
      break;
    }
    case 'new-tab':
      r.page = await r.context.newPage();
      break;
    case 'close-tab': {
      // Đóng thẻ cuối cùng là tắt luôn trình duyệt, nên mở thẻ trống thay vào trước
      if (pagesOf(r).length < 2) r.page = await r.context.newPage();
      await pagesOf(r)
        .find((p) => r.ids.get(p) === b.id)
        ?.close();
      break;
    }
    // Danh sách xổ xuống không hiện trong hình nên điện thoại tự hiện, chọn xong mới báo lại
    case 'options':
    case 'choose': {
      const box = await page.evaluateHandle(
        ([x, y]) => {
          let doc: Document = document;
          let px = x!;
          let py = y!;
          for (let i = 0; i < 4; i++) {
            const el = doc.elementFromPoint(px, py);
            const sel = el?.closest('select') || el?.closest('label')?.querySelector('select');
            if (sel) return sel;
            if (el?.tagName !== 'IFRAME') return null;
            const f = el as HTMLIFrameElement;
            const r0 = f.getBoundingClientRect();
            if (!f.contentDocument) return null;
            px -= r0.left + f.clientLeft;
            py -= r0.top + f.clientTop;
            doc = f.contentDocument;
          }
          return null;
        },
        [at.x, at.y]
      );
      const el = box.asElement();
      if (!el) return { options: [] };
      if (b.do === 'choose') {
        await el.selectOption({ index: num(b.index) }, { timeout: 4_000 });
        return {};
      }
      return {
        options: await el.evaluate((s) =>
          [...(s as HTMLSelectElement).options]
            .slice(0, 600)
            .map((o) => ({ text: o.text, on: o.selected, off: o.disabled }))
        ),
      };
    }
    /** Ô ngày, giờ: điện thoại chọn bằng bảng của nó rồi gửi kết quả */
    case 'fill': {
      const el = await page.evaluateHandle(
        ([x, y]) => document.elementFromPoint(x!, y!)?.closest('input') || null,
        [at.x, at.y]
      );
      await el.asElement()?.fill(String(b.text ?? ''), { timeout: 4_000 });
      break;
    }
    case 'answer': {
      const d = r.dialog;
      r.dialog = null;
      if (d) await (b.ok ? d.accept(String(b.text ?? '')) : d.dismiss());
      break;
    }
    case 'files': {
      const c = r.chooser;
      r.chooser = null;
      const names = (Array.isArray(b.names) ? b.names : []).map((x) => path.basename(String(x)));
      if (!c || !names.length) break;
      await c.setFiles(names.map((n) => resolveUpload(n)).filter(Boolean), { timeout: 60_000 });
      break;
    }
  }
  return {};
}

/** Gói gửi về: 4 byte độ dài phần thông tin, phần thông tin, rồi tới hình */
function pack(meta: object, image: Buffer | null): Buffer {
  const info = Buffer.from(JSON.stringify(meta), 'utf8');
  const size = Buffer.alloc(4);
  size.writeUInt32BE(info.length);
  return Buffer.concat(image ? [size, info, image] : [size, info]);
}

/** Các đường /api/remote/<hồ sơ>/... */
export async function handleRemoteRoute(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  url: URL,
  { sendJson, readJsonBody }: WorkflowRouteHelpers
): Promise<boolean> {
  const [, , id = '', sub = ''] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const ok = (data: object = {}): true => {
    sendJson(res, 200, { ok: true, ...data });
    return true;
  };
  if (method === 'GET' && sub === 'frame') {
    const { meta, image } = await frame(id, url.searchParams.get('have') || '');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.end(pack(meta, image));
    return true;
  }
  if (method !== 'POST') return false;
  if (sub === 'open') {
    markWatched(id);
    openErrors.delete(id);
    if (!sourceOf(id)) {
      if (isProfileBusy(id)) throw new Error('Hồ sơ này đang chờ tới lượt chạy kịch bản');
      // Không chờ mở xong, điện thoại hỏi hình liên tục nên sẽ tự thấy
      void openManualProfile(id, true).catch((err: Error) => openErrors.set(id, err.message));
    }
    return ok();
  }
  if (sub === 'hold') {
    const script = startedScriptOf(id);
    if (!script?.hold) throw new Error('Hồ sơ này không còn chạy kịch bản');
    markWatched(id);
    const on = (await readJsonBody(req)).on === true;
    const r = remotes.get(id);
    if (!on && r) listen(r, false);
    script.hold(on);
    return ok();
  }
  if (sub === 'act') {
    const b = await readJsonBody(req);
    markWatched(id);
    const src = sourceOf(id);
    const r = remoteOf(id);
    if (!src || !r) throw new Error('Hồ sơ này đã đóng');
    if (!src.canAct) throw new Error('Kịch bản đang chạy, tạm dừng rồi mới bấm được');
    // Đang có bảng hỏi thì mọi việc khác đều kẹt sau nó, nên trả lời trước
    if (b.do === 'answer') return ok(await act(r, b));
    const job = r.jobs.then(() => act(r, b));
    r.jobs = job.catch(() => undefined);
    return ok((await Promise.race([job, wait(6_000)])) || {});
  }
  return false;
}
