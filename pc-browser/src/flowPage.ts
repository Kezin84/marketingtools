import type { ElementHandle, Frame, Locator, Page } from 'playwright-core';
import type { PageTarget } from './workflowTypes.js';

/** Tìm và nhận ra một chỗ trên trang, dùng chung cho lúc chỉ tay và lúc chạy. */

export interface SpotView {
  target: PageTarget;
  /** Khung bao quanh, theo điểm ảnh của trang đang thấy */
  box: Box;
  text: string;
  number: string;
  link: string;
  image: string;
  /** Loại ô: nút, ô gõ, ô tích, danh sách chọn, hay chữ thường */
  kind: 'button' | 'field' | 'check' | 'select' | 'file' | 'password' | 'image' | 'text';
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PointResult {
  /** Đúng chỗ vừa chỉ, để đọc chữ hoặc chụp */
  exact: SpotView;
  /** Nút hoặc ô bấm được bao quanh chỗ đó */
  act: SpotView;
  /** Những chỗ giống như vậy trên trang, để lấy cả danh sách */
  similar: { target: PageTarget; count: number; boxes: Box[]; samples: string[] } | null;
}

/**
 * Chạy trong trang web. Viết dạng chữ vì trình biên dịch chèn thêm hàm phụ vào mã,
 * mà trang web thì không có hàm đó.
 */
const PAGE_LIB = String.raw`
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const esc = (s) => CSS.escape(s);
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const odd = (s) => !s || s.length > 60 || /\d{3,}/.test(s) || /[:]/.test(s) || /^[a-z0-9_-]{0,4}[A-Z0-9][a-zA-Z0-9_-]*\d[a-zA-Z0-9_-]*$/.test(s) || /^(css|sc|jsx|styled|emotion)-/.test(s) || /^x[a-z0-9]{5,8}$/.test(s);
const classesOf = (el) => [...el.classList].filter((c) => !odd(c) && !/^(active|selected|hover|focus|open|show|is-|has-|ng-|v-)/.test(c)).slice(0, 3);
const count = (css) => { try { return document.querySelectorAll(css).length; } catch { return 0; } };
const nth = (el) => {
  const same = [...(el.parentElement?.children || [])].filter((x) => x.tagName === el.tagName);
  return same.length > 1 ? ':nth-of-type(' + (same.indexOf(el) + 1) + ')' : '';
};
const tag = (el) => esc(el.tagName.toLowerCase());
const ATTRS = ['data-testid', 'data-test', 'data-qa', 'itemprop', 'name', 'placeholder', 'aria-label', 'title', 'alt'];
function keyOf(el) {
  if (el.id && !odd(el.id) && count('#' + esc(el.id)) === 1) return '#' + esc(el.id);
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v || v.length > 80) continue;
    const css = tag(el) + '[' + a + '=' + q(v) + ']';
    if (count(css) === 1) return css;
  }
  return '';
}
function pathTo(el, stop) {
  const parts = [];
  let cur = el;
  while (cur && cur !== stop && cur !== document.body && cur !== document.documentElement) {
    const key = cur !== el && !stop ? keyOf(cur) : '';
    if (key) { parts.unshift(key); return parts.join(' > '); }
    parts.unshift(tag(cur) + nth(cur));
    cur = cur.parentElement;
  }
  if (!stop) parts.unshift('body');
  return parts.join(' > ');
}
function cssOf(el) {
  const out = [];
  const key = keyOf(el);
  if (key) out.push(key);
  const cls = classesOf(el);
  const own = tag(el) + cls.map((c) => '.' + esc(c)).join('');
  if (cls.length) {
    if (count(own) === 1) out.push(own);
    else {
      let up = el.parentElement;
      for (let i = 0; up && i < 6; i++, up = up.parentElement) {
        const k = keyOf(up);
        const c = classesOf(up);
        const head = k || (c.length ? tag(up) + c.map((x) => '.' + esc(x)).join('') : '');
        if (head && count(head + ' ' + own) === 1) { out.push(head + ' ' + own); break; }
      }
    }
  }
  const p = pathTo(el, null);
  if (count(p) === 1) out.push(p);
  return [...new Set(out)];
}
const seen = (el) => {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.02;
};
const boxOf = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
const wordsOf = (el) => {
  if (el.matches('input,textarea,select')) {
    if (el.type === 'password') return '';
    if (el.tagName === 'SELECT') return clean(el.selectedOptions[0]?.text);
    return clean(el.value);
  }
  return clean(el.innerText ?? el.textContent);
};
const nameOf = (el) => clean(el.getAttribute('aria-label') || (el.matches('input,textarea') ? el.getAttribute('placeholder') || el.labels?.[0]?.innerText || (/^(submit|button)$/.test(el.type) ? el.value : '') : '') || (el.matches('select') ? el.labels?.[0]?.innerText || el.name : '') || (el.matches('img') ? el.alt : '') || wordsOf(el) || el.getAttribute('title')).slice(0, 80);
const kindOf = (el) => {
  const t = (el.getAttribute('type') || '').toLowerCase();
  const role = el.getAttribute('role') || '';
  if (el.tagName === 'INPUT') {
    if (t === 'password') return 'password';
    if (t === 'checkbox' || t === 'radio') return 'check';
    if (t === 'file') return 'file';
    if (/^(submit|button|image|reset)$/.test(t)) return 'button';
    return 'field';
  }
  if (el.tagName === 'SELECT' || role === 'combobox' || role === 'listbox') return 'select';
  if (el.tagName === 'TEXTAREA' || el.isContentEditable || role === 'textbox') return 'field';
  if (role === 'checkbox' || role === 'radio' || role === 'switch') return 'check';
  if (el.closest('button,a,[role=button],[role=link],[role=tab],[role=menuitem],summary')) return 'button';
  if (el.tagName === 'IMG') return 'image';
  return 'text';
};
const imageOf = (el) => {
  const img = el.matches('img') ? el : el.querySelector('img');
  if (img) return img.currentSrc || img.src || '';
  const m = /url\("?(.+?)"?\)/.exec(getComputedStyle(el).backgroundImage || '');
  return m ? new URL(m[1], location.href).href : '';
};
const linkOf = (el) => (el.closest('a[href]') || el.querySelector?.('a[href]'))?.href || '';
function spot(el) {
  const text = wordsOf(el);
  const label = nameOf(el) || ({ field: 'Ô nhập chữ', image: 'Hình ảnh', check: 'Ô tích', select: 'Danh sách chọn', password: 'Ô mật khẩu' })[kindOf(el)] || 'Chỗ đã chọn';
  const kind = kindOf(el);
  return { target: { css: cssOf(el), label, ...(kind === 'button' && text && text.length <= 60 ? { text } : {}) }, box: boxOf(el), text: text.slice(0, 500), number: '', link: linkOf(el), image: imageOf(el), kind };
}
const sign = (el) => el.tagName + '.' + classesOf(el).join('.');
function alike(el) {
  let best = null;
  let cur = el;
  for (let i = 0; cur && cur !== document.body && i < 10; i++, cur = cur.parentElement) {
    const box = cur.parentElement;
    if (!box) break;
    const same = [...box.children].filter((x) => x.tagName === cur.tagName);
    if (same.length < 2) continue;
    const inner = cur === el ? '' : pathTo(el, cur);
    const cls = classesOf(cur);
    const all = same.filter((x) => sign(x) === sign(cur)).length === same.length && cls.length;
    const head = cssOf(box)[0] || pathTo(box, null);
    const item = head + ' > ' + tag(cur) + (all ? '.' + esc(cls[0]) : '');
    const css = inner ? item + ' > ' + inner : item;
    const found = [...document.querySelectorAll(css)].filter(seen);
    if (found.length >= 2 && found.includes(el) && (!best || found.length > best.found.length)) best = { css, found };
  }
  // Trang dựng bằng lớp đặt tên thì tìm theo lớp, không lệ thuộc thứ tự
  const cls = classesOf(el);
  if (cls.length) {
    const css = tag(el) + cls.map((c) => '.' + esc(c)).join('');
    const found = [...document.querySelectorAll(css)].filter(seen);
    if (found.length >= 2 && found.length <= 500 && (!best || found.length > best.found.length)) best = { css, found };
  }
  if (!best) return null;
  return { target: { css: [best.css], label: nameOf(el) || 'Danh sách' }, count: best.found.length, boxes: best.found.slice(0, 200).map(boxOf), samples: best.found.slice(0, 5).map((x) => wordsOf(x).slice(0, 120)) };
}
`;
const inPage = <T>(frame: Frame | Page, body: string, arg: unknown): Promise<T> =>
  frame.evaluate(
    `(() => { ${PAGE_LIB}\nconst arg = ${JSON.stringify(arg ?? null)};\n${body} })()`
  ) as Promise<T>;

/** "389.000đ" ra 389000, "1,2tr" ra 1200000 */
export function readNumber(raw: string): string {
  const m = /-?\s?\d[\d.,\u00a0\s]*/.exec(raw);
  if (!m) return '';
  let s = m[0].replace(/[\s\u00a0]/g, '').replace(/[.,]+$/, '');
  const dot = s.lastIndexOf('.');
  const comma = s.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    const dec = dot > comma ? '.' : ',';
    s = s
      .split(dec === '.' ? ',' : '.')
      .join('')
      .replace(dec, '.');
  } else if (dot >= 0 || comma >= 0) {
    const sep = dot >= 0 ? '.' : ',';
    const parts = s.split(sep);
    const grouped = parts.slice(1).every((p) => p.length === 3) && !/^-?0$/.test(parts[0]!);
    s = grouped ? parts.join('') : parts.length === 2 ? parts.join('.') : parts.join('');
  }
  let n = Number(s);
  if (!Number.isFinite(n)) return '';
  const unit = raw
    .slice(m.index + m[0].length)
    .trim()
    .toLowerCase();
  if (/^(k|nghìn|ngàn)(?![\p{L}])/u.test(unit)) n *= 1_000;
  else if (/^(tr|triệu)(?![\p{L}])/u.test(unit)) n *= 1_000_000;
  else if (/^tỷ(?![\p{L}])/u.test(unit)) n *= 1_000_000_000;
  return String(Math.round(n * 1e6) / 1e6);
}

const frameKey = (url: string): string => url.split(/[?#]/)[0]!;

/** Nhìn vào một điểm trên trang, chui được vào các khung lồng nhau */
export async function lookAt(page: Page, x: number, y: number): Promise<PointResult | null> {
  let frame: Frame = page.mainFrame();
  let dx = 0;
  let dy = 0;
  for (let deep = 0; deep < 5; deep++) {
    const handle = (await frame.evaluateHandle(
      ([px, py]) => document.elementFromPoint(px!, py!),
      [x - dx, y - dy]
    )) as ElementHandle<Element>;
    const inner = await handle.contentFrame().catch(() => null);
    if (!inner) break;
    const box = await handle.boundingBox();
    if (!box) break;
    dx = box.x;
    dy = box.y;
    frame = inner;
  }
  const res = await inPage<PointResult | null>(
    frame,
    `const el = document.elementFromPoint(arg.x, arg.y);
     if (!el || el === document.documentElement || el === document.body) return null;
     const svg = el.closest('svg');
     const exact = svg ? svg.parentElement || el : el;
     const label = exact.closest('label');
     const act = exact.closest('button,a[href],input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=textbox],[contenteditable=""],[contenteditable=true]') || (label && label.control) || exact;
     return { exact: spot(exact), act: spot(act), similar: alike(exact) };`,
    { x: x - dx, y: y - dy }
  );
  if (!res) return null;
  const key = frame === page.mainFrame() ? '' : frameKey(frame.url());
  const move = (b: Box): Box => ({ ...b, x: Math.round(b.x + dx), y: Math.round(b.y + dy) });
  for (const s of [res.exact, res.act]) {
    s.box = move(s.box);
    s.number = readNumber(s.text);
    if (key) s.target.frame = key;
  }
  if (res.similar) {
    res.similar.boxes = res.similar.boxes.map(move);
    if (key) res.similar.target.frame = key;
  }
  return res;
}

export interface FindOpts {
  target?: PageTarget | null;
  /** Chữ người dùng tự ghi, thấy chữ nào lấy chữ đó */
  texts?: string[];
  /** Chỉ tìm những thứ bấm được */
  clickable?: boolean;
  /** Ô chọn tệp thường bị giấu, vẫn phải tìm ra */
  hidden?: boolean;
}

const CLICKABLE =
  'button,a,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=radio],[role=checkbox],[role=switch],input[type=submit],input[type=button]';
const likeText = (t: string): RegExp =>
  new RegExp(
    `^\\s*${t
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+')}\\s*$`,
    'i'
  );

async function firstSeen(loc: Locator, hidden = false): Promise<Locator | null> {
  const n = Math.min(await loc.count().catch(() => 0), 30);
  for (let i = 0; i < n; i++) {
    const one = loc.nth(i);
    if (hidden || (await one.isVisible().catch(() => false))) return one;
  }
  return null;
}

async function byWords(frame: Frame, words: string, clickable: boolean): Promise<Locator | null> {
  const re = likeText(words);
  const lower = words.trim().toLowerCase();
  const hit =
    (await firstSeen(frame.locator(CLICKABLE).filter({ hasText: re }))) ||
    (await firstSeen(frame.getByLabel(re))) ||
    (await firstSeen(
      frame.locator(`input[type=submit][value=${JSON.stringify(words.trim())} i]`)
    )) ||
    (await firstSeen(frame.getByPlaceholder(re))) ||
    (await firstSeen(frame.getByText(re)));
  if (hit || clickable) return hit;
  // Chờ hoặc kiểm tra chữ thì chỉ cần câu có chứa chữ đó
  return lower ? firstSeen(frame.getByText(words.trim())) : null;
}

function framesFor(page: Page, target?: PageTarget | null): Frame[] {
  const all = page.frames();
  if (!target?.frame) return all;
  const own = all.filter((f) => frameKey(f.url()) === target.frame);
  return [...own, ...all.filter((f) => !own.includes(f))];
}

/** Tìm một lần, không chờ */
export async function findOnce(page: Page, o: FindOpts): Promise<Locator | null> {
  const t = o.target;
  for (const frame of framesFor(page, t)) {
    if (t?.css.length) {
      const words = t.text ? likeText(t.text) : null;
      for (const css of words ? t.css : []) {
        const same = await firstSeen(frame.locator(css).filter({ hasText: words! }), o.hidden);
        if (same) return same;
      }
      if (t.text) {
        const moved = await byWords(frame, t.text, true);
        if (moved) return moved;
      }
      for (const css of t.css) {
        const one = await firstSeen(frame.locator(css), o.hidden);
        if (one) return one;
      }
    }
    for (const w of o.texts || []) {
      const one = await byWords(frame, w, o.clickable !== false);
      if (one) return one;
    }
  }
  return null;
}

/** Đọc mọi chỗ giống nhau, gom mỗi món thành một dòng theo các cột */
export async function readItems(
  page: Page,
  cols: Array<{ name: string; css: string; take: string }>,
  frameUrl?: string
): Promise<Array<Record<string, string>>> {
  const frame = framesFor(page, { css: [], label: '', frame: frameUrl })[0]!;
  return inPage(
    frame,
    `const lists = arg.map((c) => { try { return [...document.querySelectorAll(c.css)].filter(seen); } catch { return []; } });
     const take = (el, how) => !el ? '' : how === 'link' ? linkOf(el) : how === 'image' ? imageOf(el) : wordsOf(el);
     const heads = lists[0];
     return heads.map((el) => {
       // Khung của một món: rộng nhất có thể mà chưa chạm sang món khác
       let box = el;
       while (box.parentElement && box.parentElement !== document.body && heads.filter((h) => box.parentElement.contains(h)).length === 1) box = box.parentElement;
       const row = {};
       arg.forEach((c, i) => { row[c.name] = take(i ? lists[i].find((x) => box.contains(x)) : el, c.take); });
       return row;
     });`,
    cols
  );
}

export const readSpot = (loc: Locator, take: string): Promise<string> =>
  loc.evaluate((el, how) => {
    const box = el as HTMLElement;
    if (how === 'link') {
      const a = box.closest('a[href]') || box.querySelector('a[href]');
      return (a as HTMLAnchorElement | null)?.href || '';
    }
    if (how === 'image') {
      const img = (box.matches('img') ? box : box.querySelector('img')) as HTMLImageElement | null;
      if (img) return img.currentSrc || img.src;
      const m = /url\("?(.+?)"?\)/.exec(getComputedStyle(box).backgroundImage || '');
      return m ? new URL(m[1]!, location.href).href : '';
    }
    if (box.matches('input,textarea')) {
      const input = box as HTMLInputElement;
      return input.type === 'password' ? '' : input.value.trim();
    }
    if (box.matches('select'))
      return (box as HTMLSelectElement).selectedOptions[0]?.text.trim() || '';
    return (box.innerText || '')
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .trim();
  }, take);

/** Trang đang đòi mã xác minh hoặc bắt chứng minh không phải máy. Gặp là dừng, không tự vượt. */
export async function findsCheck(page: Page): Promise<string> {
  for (const f of page.frames()) {
    if (
      !/recaptcha\/(api2|enterprise)\/bframe|hcaptcha\.com\/.*(challenge|frame=challenge)|challenges\.cloudflare\.com|geetest|arkoselabs|captcha/i.test(
        f.url()
      )
    )
      continue;
    const big = await f
      .frameElement()
      .then((h) => h.boundingBox())
      .catch(() => null);
    if (big && big.width > 120 && big.height > 50 && big.y > -50)
      return 'Trang đang bắt xác minh, cần bạn tự làm';
  }
  return inPage<string>(
    page,
    `const text = (document.body?.innerText || '').slice(0, 6000).toLowerCase();
     const words = ['nhập mã xác minh','nhập mã otp','nhập mã xác thực','mã xác nhận đã được gửi','xác minh bạn không phải','xác nhận bạn không phải','kéo mảnh ghép','kéo thanh trượt','verify you are human','enter the code we sent','enter verification code','are you a robot','unusual traffic'];
     return words.find((w) => text.includes(w)) ? 'Trang đang hỏi mã xác minh, cần bạn tự làm' : '';`,
    null
  ).catch(() => '');
}
