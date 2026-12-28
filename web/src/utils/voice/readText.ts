/** Đổi chữ viết tắt, số, tiền, giờ, ngày thành chữ để đọc lên nghe đúng, rồi chia thành từng câu. */
const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const UNITS = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ'];
const SHORT: Record<string, string> = {
  ko: 'không',
  k: 'không',
  đc: 'được',
  dc: 'được',
  vs: 'với',
  mn: 'mọi người',
  ae: 'anh em',
  sđt: 'số điện thoại',
  stk: 'số tài khoản',
  đt: 'điện thoại',
  nt: 'nhắn tin',
  tks: 'cảm ơn',
  thanks: 'cảm ơn',
  ok: 'ô kê',
  oke: 'ô kê',
};

const MEASURE: Record<string, string> = {
  kg: 'ki lô',
  g: 'gam',
  km: 'cây số',
  m: 'mét',
  cm: 'xăng ti mét',
  mm: 'mi li mét',
  ml: 'mi li lít',
  l: 'lít',
};

/** full = đọc cả "không trăm" khi đứng sau nhóm lớn hơn */
function threeDigits(n: number, full: boolean): string {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const out: string[] = [];
  if (h > 0 || full) out.push(DIGITS[h], 'trăm');
  if (t === 0) {
    if (u > 0) out.push(...(out.length ? ['lẻ'] : []), DIGITS[u]);
  } else {
    out.push(...(t === 1 ? ['mười'] : [DIGITS[t], 'mươi']));
    if (u === 1 && t > 1) out.push('mốt');
    else if (u === 4 && t > 1) out.push('tư');
    else if (u === 5) out.push('lăm');
    else if (u > 0) out.push(DIGITS[u]);
  }
  return out.join(' ');
}

const oneByOne = (s: string): string =>
  [...s.replace(/\D/g, '')].map((d) => DIGITS[Number(d)]).join(' ');

export function numberToWords(raw: string): string {
  const s = raw.replace(/^0+(?=\d)/, '');
  if (s.length > 15) return oneByOne(s);
  if (s === '0') return DIGITS[0];
  const groups: number[] = [];
  for (let i = s.length; i > 0; i -= 3) groups.unshift(Number(s.slice(Math.max(0, i - 3), i)));
  return groups
    .flatMap((g, i) => (g ? [threeDigits(g, i > 0), UNITS[groups.length - 1 - i]] : []))
    .filter(Boolean)
    .join(' ');
}

const decimal = (whole: string, frac: string): string =>
  `${numberToWords(whole)} phẩy ${frac.length <= 2 && frac[0] !== '0' ? numberToWords(frac) : oneByOne(frac)}`;

export function spellOut(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\b24\/7\b/g, 'hai mươi tư trên bảy')
    .replace(/(?:\+84|\b0)(?:[ .-]?\d){8,10}\b/g, (m) => ` ${oneByOne(m.replace(/^\+84/, '0'))} `)
    .replace(
      /(ngày\s+)?\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/gi,
      (_, _word, d, mo, y) =>
        `ngày ${numberToWords(d)} tháng ${numberToWords(mo)} năm ${numberToWords(y)}`
    )
    .replace(/(\d)\s?m2\b/g, '$1 mét vuông')
    .replace(/\b(\d)m(\d{1,2})\b/g, '$1 mét $2')
    .replace(/(\d\s?(?:k|tr|h|%|đ|kg|g|cm|m)?)\s?[-–]\s?(?=\d)/giu, '$1 đến ')
    .replace(
      /(\d+(?:\.\d{3})+|\d+)(?:[.,](\d+))?\s?(kg|km|cm|mm|ml|g|m|l)(?![\p{L}\p{N}])/gu,
      (_, a, b, u) => {
        const n = a.replace(/\./g, '');
        return `${b ? decimal(n, b) : numberToWords(n)} ${MEASURE[u]}`;
      }
    )
    .replace(/\b(\d{1,2})\/(\d{1,2})\b/g, (m, d, mo) =>
      +d >= 1 && +d <= 31 && +mo >= 1 && +mo <= 12
        ? `${numberToWords(d)} tháng ${numberToWords(mo)}`
        : m
    )
    .replace(/\b(\d{1,2})[:h](\d{2})\b/g, (m, h, mi) =>
      +h < 24 && +mi < 60 ? `${numberToWords(h)} giờ${+mi ? ` ${numberToWords(mi)}` : ''}` : m
    )
    .replace(/\b(\d{1,2})h\b/gi, (m, h) => (+h < 24 ? `${numberToWords(h)} giờ` : m))
    .replace(
      /(\d+(?:[.,]\d{3})+|\d+)(?:[.,](\d+))?\s*(k|tr|triệu|đ|₫|vnd|vnđ|đồng)(?![\p{L}])/giu,
      (_, a: string, b: string | undefined, u: string) => {
        const whole = a.replace(/[.,]/g, '');
        const unit = /^k$/i.test(u) ? 'nghìn' : /^tr/i.test(u) ? 'triệu' : 'đồng';
        return `${b ? decimal(whole, b) : numberToWords(whole)} ${unit}`;
      }
    )
    .replace(
      /(\d+)(?:[.,](\d+))?\s*%/g,
      (_, a, b) => `${b ? decimal(a, b) : numberToWords(a)} phần trăm`
    )
    .replace(/\b\d{1,3}(?:\.\d{3})+\b/g, (m) => numberToWords(m.replace(/\./g, '')))
    .replace(/\b(\d+),(\d+)\b/g, (_, a, b) => decimal(a, b))
    .replace(/\d+/g, (m) => ` ${numberToWords(m)} `)
    .replace(/&/g, ' và ')
    .replace(/\+/g, ' cộng ')
    .replace(/=/g, ' bằng ')
    .replace(/[\p{L}\p{N}]+/gu, (m) => SHORT[m.toLowerCase()] ?? m)
    .replace(/[ \t]+/g, ' ')
    .replace(/ ([,.!?;:])/g, '$1')
    .trim();
}

const MAX_SENTENCE = 240;
const JOIN_UNDER = 160;

/** Câu ngắn gộp lại cho liền mạch, câu quá dài thì cắt ở dấu phẩy hoặc khoảng trắng */
export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\n+/)) {
    let now = '';
    for (const part of line.match(/[^.!?…;:]+[.!?…;:]*\s*/g) || []) {
      const s = part.trim();
      if (!/[\p{L}\p{N}]/u.test(s)) continue;
      if (now && `${now} ${s}`.length <= JOIN_UNDER) {
        now += ` ${s}`;
        continue;
      }
      if (now) out.push(now);
      now = s;
      while (now.length > MAX_SENTENCE) {
        let cut = now.lastIndexOf(',', MAX_SENTENCE);
        if (cut < 80) cut = now.lastIndexOf(' ', MAX_SENTENCE);
        if (cut < 40) cut = MAX_SENTENCE;
        out.push(now.slice(0, cut + 1).trim());
        now = now.slice(cut + 1).trim();
      }
    }
    if (now) out.push(now);
  }
  return out;
}

const SWAP: Record<string, string> = {
  '–': '-',
  '‑': '-',
  '—': '-',
  _: ' ',
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'",
  '´': "'",
  '`': "'",
  '[': ' ',
  ']': ' ',
  '|': ' ',
  '/': ' ',
  '#': ' ',
  '→': ' ',
  '←': ' ',
};

/** Dạng chữ mà bộ đọc Korva nhận */
export function toKorvaText(sentence: string): string {
  let s = sentence
    .normalize('NFKD')
    .replace(/[\p{Extended_Pictographic}\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}\ufe0f\u200d]/gu, '')
    .replace(/[–‑—_“”‘’´`[\]|/#→←]/g, (c) => SWAP[c])
    .replace(/[♥☆♡©\\]/g, '')
    .replace(/@/g, ' a còng '.normalize('NFKD'))
    .replace(/ ([,.!?;:'])/g, '$1')
    .replace(/(["'])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (s && !/[.!?;:,'")\]}…]$/.test(s)) s += '.';
  return `<vi>${s}</vi>`;
}
