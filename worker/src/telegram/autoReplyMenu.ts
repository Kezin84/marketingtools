import type { AutoReplyAskAnswer, AutoReplyAskSet, AutoReplyMenuOption, MediaAttachment } from '../types';
import { parseTelegramHtml } from './formatHelper';

/**
 * Menu lựa chọn cho khách nhắn riêng. Nick cá nhân không gửi được nút bấm nên khách chọn bằng
 * cách nhắn số hoặc từ khoá, Trang Facebook thì có thêm nút. File này chỉ đọc hiểu tin khách và dựng nội dung, không gửi gì.
 */

export const MENU_MAX_OPTIONS = 9;
export const MENU_MAX_DEPTH = 3;
export const DEFAULT_MENU_INTRO = 'Bạn cần gì ạ? Nhắn số giúp mình nhé:';
export const DEFAULT_MENU_FOOTER = 'Nhắn 0 để xem lại menu.';

export const DEFAULT_ASK_REPLIES: Record<AutoReplyAskAnswer, string> = {
  check: 'Dạ {name} chờ chút, mình kiểm tra rồi báo lại ngay ạ.',
  yes: 'Dạ có ạ. {name} chờ chút, mình nhắn lại ngay nhé.',
  no: 'Dạ món này bên mình chưa có ạ. {name} cần món khác cứ nhắn mình nhé.',
};
export const DEFAULT_FOLLOW_HTML = 'Dạ {name} ơi, bạn cần mình hỗ trợ thêm gì không ạ?';

/** Nút trả lời nhanh của Messenger chỉ hiện được 20 ký tự */
const BUTTON_LIMIT = 20;
export const MENU_BUTTON = 'Xem lại menu';
const BACK_LINE = '0. Quay lại menu chính';
const TEXT_LIMIT = 4000;
const CAPTION_LIMIT = 1000;
/** Câu dài thường là khách đang kể chuyện, không phải đang chọn mục */
const MAX_KEYWORD_MESSAGE_WORDS = 8;

export interface ReplyPart {
  html: string;
  attachments: MediaAttachment[];
}

/** withMedia: gửi lại cả ảnh của menu, không chỉ phần chữ */
export type MenuChoice =
  | { type: 'root'; withMedia: boolean }
  /** button: khách bấm đúng nút của mục này, không phải đoán từ chữ */
  | { type: 'option'; option: AutoReplyMenuOption; button?: boolean };

export function normalizeMenuOptions(raw: unknown, depth = 1): AutoReplyMenuOption[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((o): o is Partial<AutoReplyMenuOption> => Boolean(o) && typeof o === 'object')
    .filter((o) => String(o.title || '').trim().length > 0)
    .slice(0, MENU_MAX_OPTIONS)
    .map((o, idx) => {
      const children = depth < MENU_MAX_DEPTH ? normalizeMenuOptions(o.children, depth + 1) : [];
      const action =
        o.action === 'human'
          ? 'human'
          : o.action === 'submenu' && children.length > 0
            ? 'submenu'
            : 'reply';
      return {
        id: String(o.id || `opt_${depth}_${idx}`),
        title: String(o.title).trim(),
        keywords: Array.isArray(o.keywords)
          ? o.keywords.map((k) => String(k).trim()).filter(Boolean)
          : [],
        action,
        replyHtml: typeof o.replyHtml === 'string' ? o.replyHtml : '',
        replyAttachments: Array.isArray(o.replyAttachments) ? o.replyAttachments : [],
        children: action === 'submenu' ? children : [],
      };
    });
}

export function findMenuOption(
  options: AutoReplyMenuOption[],
  id: string | undefined
): AutoReplyMenuOption | null {
  if (!id) return null;
  for (const o of options) {
    if (o.id === id) return o;
    const inner = findMenuOption(o.children, id);
    if (inner) return inner;
  }
  return null;
}

function toWords(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\uFE0F\u20E3]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

function fold(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

/** "gia" khớp "giá", nhưng "già" không khớp "giá": chỉ bỏ qua dấu khi một bên gõ không dấu */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const fa = fold(a);
  const fb = fold(b);
  return fa === fb && (a === fa || b === fb);
}

function containsPhrase(words: string[], phrase: string[]): boolean {
  if (phrase.length === 0 || phrase.length > words.length) return false;
  for (let i = 0; i + phrase.length <= words.length; i++) {
    if (phrase.every((p, j) => sameWord(words[i + j], p))) return true;
  }
  return false;
}

function isSamePhrase(a: string[], b: string[]): boolean {
  return a.length > 0 && a.length === b.length && a.every((w, i) => sameWord(w, b[i]));
}

const POLITE_WORDS = new Set(
  'a ạ à nha nhé nhe nhen em anh chị chi ad admin shop sốp bạn ban ơi oi đi với voi dạ da vâng vang ok oke'.split(' ')
);
const NUMBER_WORDS = new Set('số so chọn chon mục muc phím phim nhắn nhan'.split(' '));
const ASK_WORDS = new Set('xem lại lai gửi gui cho xin mình minh'.split(' '));

function parseMenuNumber(words: string[]): number | null {
  const rest = words.filter((w) => !POLITE_WORDS.has(w) && !NUMBER_WORDS.has(w));
  return rest.length === 1 && /^\d{1,2}$/.test(rest[0]) ? Number(rest[0]) : null;
}

/** Độ dài cụm từ khớp dài nhất của mục này, 0 là không khớp */
function scoreOption(option: AutoReplyMenuOption, words: string[], core: string[]): number {
  let best = 0;
  for (const kw of option.keywords) {
    const phrase = toWords(kw);
    if (phrase.length > best && containsPhrase(words, phrase)) best = phrase.length;
  }
  // Tên mục cũng dùng được như từ khoá: "Xem menu, bảng giá" khớp khi khách nhắn "bảng giá"
  for (const piece of [option.title, ...option.title.split(/[,/&|+]|\s+và\s+/i)]) {
    const phrase = toWords(piece);
    if (phrase.length <= best) continue;
    if (phrase.length >= 2 ? containsPhrase(words, phrase) : isSamePhrase(core, phrase)) {
      best = phrase.length;
    }
  }
  return best;
}

function bestKeywordMatch(
  options: AutoReplyMenuOption[],
  words: string[],
  core: string[]
): AutoReplyMenuOption | null {
  let best: AutoReplyMenuOption | null = null;
  let bestScore = 0;
  for (const o of options) {
    const score = scoreOption(o, words, core);
    if (score > bestScore) {
      best = o;
      bestScore = score;
    }
  }
  return best;
}

function flattenOptions(options: AutoReplyMenuOption[]): AutoReplyMenuOption[] {
  return options.flatMap((o) => [o, ...flattenOptions(o.children)]);
}

/** Tên nút của từng mục, có số đứng trước để khớp với danh sách trong tin */
export function menuButtons(options: AutoReplyMenuOption[], isRoot: boolean): string[] {
  const titles = options.map((o, i) => {
    const chars = Array.from(`${i + 1}. ${o.title.replace(/\s+/g, ' ')}`);
    return chars.length > BUTTON_LIMIT ? `${chars.slice(0, BUTTON_LIMIT - 1).join('')}…` : chars.join('');
  });
  return isRoot ? titles : [...titles, MENU_BUTTON];
}

/** Bấm nút là khách gửi nguyên tên nút dưới dạng tin nhắn thường */
function resolveButton(
  options: AutoReplyMenuOption[],
  level: AutoReplyMenuOption[],
  text: string
): MenuChoice | null {
  const clean = text.trim();
  if (clean === MENU_BUTTON) return { type: 'root', withMedia: false };
  const levels = [level, options, ...flattenOptions(options).map((o) => o.children)];
  for (const list of levels) {
    const i = menuButtons(list, true).indexOf(clean);
    if (i >= 0) return { type: 'option', option: list[i], button: true };
  }
  return null;
}

/**
 * Đoán khách đang chọn mục nào. Số và từ khoá của mục chỉ có tác dụng khi khách vừa nhận menu
 * (`sessionActive`), để số "2" trong câu chuyện khác không bị hiểu nhầm.
 */
export function resolveMenuChoice(params: {
  options: AutoReplyMenuOption[];
  currentMenuId?: string;
  sessionActive: boolean;
  text: string;
  /** Khách của kênh này có nút để bấm */
  buttons?: boolean;
}): MenuChoice | null {
  const current = findMenuOption(params.options, params.currentMenuId);
  const level = current?.children.length ? current.children : params.options;
  const tapped = params.buttons ? resolveButton(params.options, level, params.text) : null;
  if (tapped) return tapped;

  const words = toWords(params.text);
  if (words.length === 0) return null;
  const core = words.filter((w) => !POLITE_WORDS.has(w));

  if (params.sessionActive) {
    const num = parseMenuNumber(words);
    if (num !== null) {
      if (num === 0) return { type: 'root', withMedia: false };
      const option = level[num - 1];
      return option ? { type: 'option', option } : null;
    }

    if (words.length <= MAX_KEYWORD_MESSAGE_WORDS) {
      const option =
        bestKeywordMatch(level, words, core) ||
        bestKeywordMatch(flattenOptions(params.options), words, core);
      if (option) return { type: 'option', option };
    }
  }

  const asked = core.filter((w) => !ASK_WORDS.has(w));
  return asked.length === 1 && asked[0] === 'menu' ? { type: 'root', withMedia: true } : null;
}

// Viết tắt thì so đúng từng chữ; từ có dấu thì chấp nhận khách gõ không dấu
const NO_SHORT = new Set(['ko', 'k', 'kh', 'hk', 'hok', 'hem', 'khum']);
const TAIL_WORDS = ['vậy', 'thế', 'ta', 'nữa', 'đó', 'z', 'v', 'zậy', 'dạ', 'luôn', 'hen', 'he'];
/** Hỏi "có ... không" nhưng không phải hỏi hàng: không được trả lời bừa là có */
const NOT_STOCK_PHRASES = [
  'giảm', 'khuyến mãi', 'sale', 'bớt', 'rẻ', 'free', 'miễn phí', 'tặng', 'ship', 'giao', 'cod', 'trả',
  'đổi', 'hoàn', 'bảo hành', 'phải', 'thể', 'được', 'gì', 'ai', 'đâu', 'nợ', 'cọc', 'giá', 'tiền',
].map((p) => p.split(' '));
const PRICE_PHRASES = [
  'bao nhiêu', 'bao nhiu', 'nhiêu tiền', 'nhiu tiền', 'mấy tiền', 'giá sao', 'giá nhiêu', 'giá thế nào',
].map((p) => p.split(' '));
const QUESTION_ENDINGS = ['chưa', 'hả', 'sao', 'nào', 'đâu', 'mấy', 'nhiêu', 'nhiu'];

function isNoWord(word: string): boolean {
  return NO_SHORT.has(word) || sameWord(word, 'không') || sameWord(word, 'hông');
}

/** stock: hỏi có/còn hàng không; other: câu hỏi khác; null: không phải câu hỏi */
export function classifyQuestion(text: string): 'stock' | 'other' | null {
  let found: 'stock' | 'other' | null = text.includes('?') && toWords(text).length > 0 ? 'other' : null;
  for (const clause of text.split(/[?!.,;\n]+/)) {
    const words = toWords(clause);
    while (
      words.length > 0 &&
      (POLITE_WORDS.has(words[words.length - 1]) ||
        TAIL_WORDS.some((w) => sameWord(words[words.length - 1], w)))
    ) {
      words.pop();
    }
    if (words.length < 2) continue;
    const last = words[words.length - 1];
    const asksIfAny =
      isNoWord(last) && words.slice(0, -1).some((w) => sameWord(w, 'có') || sameWord(w, 'còn'));
    if (asksIfAny && !NOT_STOCK_PHRASES.some((p) => containsPhrase(words, p))) return 'stock';
    if (
      isNoWord(last) ||
      QUESTION_ENDINGS.some((w) => sameWord(last, w)) ||
      PRICE_PHRASES.some((p) => containsPhrase(words, p))
    ) {
      found = 'other';
    }
  }
  return found;
}

export const ASK_MAX_SETS = 100;
const MAX_SETS_PER_MESSAGE = 3;
/** Câu kể dài mà không hỏi gì thì không coi là đang hỏi món */
const MAX_STATEMENT_WORDS = 10;

export function normalizeAskSets(raw: unknown): AutoReplyAskSet[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is Partial<AutoReplyAskSet> => Boolean(s) && typeof s === 'object')
    .map((s, i) => ({
      id: String(s.id || `set_${i}`),
      name: String(s.name || '').trim(),
      keywords: Array.isArray(s.keywords)
        ? s.keywords.map((k) => String(k).trim()).filter(Boolean)
        : [],
      onlyQuestions: Boolean(s.onlyQuestions),
      replyHtml: typeof s.replyHtml === 'string' ? s.replyHtml : '',
      replyAttachments: Array.isArray(s.replyAttachments) ? s.replyAttachments : [],
      handoff: s.handoff !== false,
    }))
    .filter(
      (s) => s.keywords.length > 0 && (hasHtmlContent(s.replyHtml) || s.replyAttachments.length > 0)
    )
    .slice(0, ASK_MAX_SETS);
}

/** Khách chỉ nhắn một con số, tức là đang chọn mục trong menu */
export function isMenuNumber(text: string): boolean {
  return parseMenuNumber(toWords(text)) !== null;
}

/**
 * Các bộ từ khoá khớp với tin khách. Từ khoá dài thắng từ khoá ngắn nằm trong nó: "tôm hùm" chỉ
 * khớp bộ Tôm hùm, không khớp thêm bộ Tôm. "có tôm với mực không" thì khớp cả hai bộ.
 */
export function matchAskSets(sets: AutoReplyAskSet[], text: string): AutoReplyAskSet[] {
  const words = toWords(text);
  if (words.length === 0) return [];
  const isQuestion = classifyQuestion(text) !== null;
  const hits: { set: AutoReplyAskSet; start: number; length: number }[] = [];

  for (const set of sets) {
    if (!isQuestion && (set.onlyQuestions || words.length > MAX_STATEMENT_WORDS)) continue;
    for (const kw of set.keywords) {
      const phrase = toWords(kw);
      if (phrase.length === 0) continue;
      for (let i = 0; i + phrase.length <= words.length; i++) {
        if (phrase.every((p, j) => sameWord(words[i + j], p))) {
          hits.push({ set, start: i, length: phrase.length });
        }
      }
    }
  }

  hits.sort((a, b) => b.length - a.length);
  const taken = new Set<number>();
  const chosen: { set: AutoReplyAskSet; start: number }[] = [];
  for (const h of hits) {
    const span = Array.from({ length: h.length }, (_, j) => h.start + j);
    if (span.some((i) => taken.has(i))) continue;
    span.forEach((i) => taken.add(i));
    if (!chosen.some((c) => c.set.id === h.set.id)) chosen.push({ set: h.set, start: h.start });
  }
  return chosen
    .sort((a, b) => a.start - b.start)
    .slice(0, MAX_SETS_PER_MESSAGE)
    .map((c) => c.set);
}

const CLOSING_PHRASES = [
  'cảm ơn', 'cám ơn', 'thanks', 'thank', 'tks', 'không cần', 'không mua', 'không lấy', 'đừng nhắn',
  'để sau', 'hôm khác', 'lần sau', 'đặt rồi', 'mua rồi', 'có rồi', 'khỏi',
].map((p) => p.split(' '));

/** Khách đã chốt câu chuyện hoặc từ chối: không nên nhắn hỏi lại nữa */
export function isClosingMessage(text: string): boolean {
  const words = toWords(text).map((w) => (isNoWord(w) ? 'không' : w));
  if (words.length === 0) return false;
  return (
    words.every((w) => POLITE_WORDS.has(w)) ||
    sameWord(words[0], 'thôi') ||
    CLOSING_PHRASES.some((p) => containsPhrase(words, p))
  );
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderMenuList(options: AutoReplyMenuOption[], introHtml: string, isRoot: boolean): string {
  const lines = options.map((o, i) => `${i + 1}. ${escapeHtml(o.title)}`);
  if (!isRoot) lines.push(BACK_LINE);
  return [introHtml.trim(), lines.join('\n')].filter(Boolean).join('\n\n');
}

export function hasHtmlContent(html: string): boolean {
  return html.replace(/<[^>]+>/g, '').trim().length > 0;
}

function plainLength(html: string): number {
  return parseTelegramHtml(html).plainLength;
}

/** Ghép phần đuôi (danh sách mục, dòng nhắc) vào cùng một tin nếu vừa, không thì tách thành tin sau */
export function joinReplyParts(
  html: string,
  attachments: MediaAttachment[],
  tailHtml: string
): ReplyPart[] {
  const hasBody = hasHtmlContent(html) || attachments.length > 0;
  if (!tailHtml) return hasBody ? [{ html, attachments }] : [];
  if (!hasBody) return [{ html: tailHtml, attachments: [] }];
  const joined = hasHtmlContent(html) ? `${html.trimEnd()}\n\n${tailHtml}` : tailHtml;
  const limit = attachments.length > 0 ? CAPTION_LIMIT : TEXT_LIMIT;
  if (plainLength(joined) <= limit) return [{ html: joined, attachments }];
  return [
    { html, attachments },
    { html: tailHtml, attachments: [] },
  ];
}

/** Ghép tin chào với menu có ảnh: chung một tin nếu vừa chú thích ảnh, không thì menu đi tin riêng */
export function joinMenuParts(
  html: string,
  attachments: MediaAttachment[],
  menuHtml: string,
  menuAttachments: MediaAttachment[]
): ReplyPart[] {
  if (!menuHtml || menuAttachments.length === 0) return joinReplyParts(html, attachments, menuHtml);
  if (attachments.length === 0) {
    const together = joinReplyParts(html, menuAttachments, menuHtml);
    if (together.length === 1) return together;
  }
  return [...joinReplyParts(html, attachments, ''), ...joinReplyParts('', menuAttachments, menuHtml)];
}
