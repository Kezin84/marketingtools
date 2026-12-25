import { expandSpin, longestSpin } from '@/utils/spintax';
import {
  extractPlainText,
  serializeEditorDomToTelegramHtml,
  telegramHtmlToEditorHtml,
} from '@/utils/telegramFormat';

/**
 * Phần chữ đang bôi đen trong một ô có gắn data-spin.
 * data-spin="many" = lúc gửi ô này hiểu {câu 1|câu 2}, "one" = chỉ thay bằng một câu.
 * data-spin-html = ô gõ mã HTML, data-spin-line = mỗi dòng một câu, data-spin-max = giới hạn mỗi bản gửi đi.
 */
type Field = HTMLTextAreaElement | HTMLElement;
export interface SpinSelection {
  field: Field;
  many: boolean;
  html: boolean;
  oneLine: boolean;
  /** Đoạn đưa cho AI viết lại */
  source: string;
  /** Số ký tự tối đa của mỗi câu, 0 = không giới hạn */
  max: number;
  /** Thay đoạn đang bôi. Trả về hàm hoàn tác, null = ô đã bị đổi nên không thay được */
  replace: (text: string) => (() => boolean) | null;
}
export const SPIN_EVENT = 'telehub:spin';

const isLetter = (ch: string | undefined): boolean => !!ch && /[\p{L}\p{N}\p{M}]/u.test(ch);
/** Bôi lỡ nửa chữ thì lấy cả chữ đó */
function wordStart(text: string, at: number): number {
  while (at > 0 && isLetter(text[at]) && isLetter(text[at - 1])) at--;
  return at;
}
function wordEnd(text: string, at: number): number {
  while (at > 0 && at < text.length && isLetter(text[at - 1]) && isLetter(text[at])) at++;
  return at;
}
function wholeWords(range: Range): Range {
  const { startContainer: a, endContainer: b } = range;
  if (a instanceof Text) range.setStart(a, wordStart(a.data, range.startOffset));
  if (b instanceof Text) range.setEnd(b, wordEnd(b.data, range.endOffset));
  return range;
}

const isTextarea = (el: Element): el is HTMLTextAreaElement => el instanceof HTMLTextAreaElement;

export function spinField(): Field | null {
  const el = document.activeElement?.closest<HTMLElement>('[data-spin]');
  return el && (isTextarea(el) ? !el.readOnly && !el.disabled : el.isContentEditable) ? el : null;
}
function rangeIn(field: HTMLElement): Range | null {
  const sel = window.getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  return field.contains(range.commonAncestorContainer) ? range : null;
}
export function hasSpinText(field: Field): boolean {
  const text = isTextarea(field)
    ? field.value.slice(field.selectionStart, field.selectionEnd)
    : rangeIn(field)?.toString() || '';
  return /[\p{L}\p{N}]{2}|\p{L}\s+\p{L}/u.test(text);
}

/** Bôi đúng một cụm {câu 1|câu 2} thì tạo lại từ câu đầu, bôi nửa chừng thì báo */
function sourceOf(text: string, html: boolean): string {
  let depth = 0;
  let whole = text.startsWith('{') && text.endsWith('}');
  for (const [i, ch] of [...text].entries()) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (depth < 0) break;
    if (depth === 0 && i < [...text].length - 1) whole = false;
  }
  if (depth !== 0) throw new Error('Bạn đang bôi thiếu một dấu ngoặc { hoặc }');
  const first = expandSpin(text, { html, pick: () => 0 });
  if (first === text) return text;
  if (!whole) {
    throw new Error('Đoạn này đã có nhiều câu sẵn. Bôi trọn cụm trong ngoặc { } để tạo lại, hoặc bôi phần chữ khác.');
  }
  return first;
}

const changed = (field: Field): void => {
  field.dispatchEvent(new Event('input', { bubbles: true }));
};
function wrap(range: Range): HTMLElement {
  const box = document.createElement('div');
  box.append(range.cloneContents());
  return box;
}

export function readSpinSelection(field: Field): SpinSelection {
  const many = field.dataset.spin === 'many';
  const oneLine = 'spinLine' in field.dataset;
  const html = !isTextarea(field) || 'spinHtml' in field.dataset;
  const picked = isTextarea(field) ? null : rangeIn(field);
  const range = picked && wholeWords(picked.cloneRange());
  const at = isTextarea(field) ? wordStart(field.value, field.selectionStart) : 0;
  const before = isTextarea(field) ? field.value : field.innerHTML;
  const raw = isTextarea(field)
    ? field.value.slice(at, wordEnd(field.value, field.selectionEnd))
    : range
      ? serializeEditorDomToTelegramHtml(wrap(range))
      : '';
  const text = raw.trim();
  if (!text) throw new Error('Bôi đen đoạn muốn đổi câu trước đã');
  if (oneLine && text.includes('\n')) throw new Error('Ô này mỗi dòng là một câu, bôi trong một dòng thôi');
  const source = sourceOf(text, html);
  const lead = raw.slice(0, raw.indexOf(text));
  const trail = raw.slice(lead.length + text.length);

  const limit =
    Number(field.dataset.spinMax) || (!many && isTextarea(field) && field.maxLength > 0 ? field.maxLength : 0);
  const size = (s: string): number => {
    const longest = longestSpin(s, html);
    return (html ? extractPlainText(longest) : longest).length;
  };
  const room = limit && isTextarea(field) ? limit - (size(before) - size(text)) : 0;
  if (limit && room < 5) throw new Error(`Ô này tối đa ${limit} ký tự và đã gần đầy`);

  function replace(next: string): (() => boolean) | null {
    if (!field.isConnected) return null;
    if (isTextarea(field)) {
      if (field.value !== before) return null;
      const from = at + lead.length;
      if (field.maxLength > 0 && before.length - text.length + next.length > field.maxLength) {
        throw new Error(`Dài quá, ô này chỉ chứa được ${field.maxLength} ký tự. Bỏ bớt vài câu.`);
      }
      field.focus();
      field.setRangeText(next, from, from + text.length, 'end');
    } else {
      if (!range || field.innerHTML !== before) return null;
      field.focus();
      const box = document.createElement('div');
      box.innerHTML = telegramHtmlToEditorHtml(`${lead}${next}${trail}`);
      const nodes = [...box.childNodes];
      range.deleteContents();
      const holder = document.createDocumentFragment();
      holder.append(...nodes);
      range.insertNode(holder);
      // Bôi trọn chữ đậm thì thẻ đậm cũ còn lại rỗng
      for (const el of [nodes[0]?.previousSibling, nodes.at(-1)?.nextSibling]) {
        if (el instanceof HTMLElement && !el.textContent && !el.matches('br,img') && !el.querySelector('br,img')) el.remove();
      }
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    changed(field);
    const after = isTextarea(field) ? field.value : field.innerHTML;
    return () => {
      if (!field.isConnected || (isTextarea(field) ? field.value : field.innerHTML) !== after) return false;
      if (isTextarea(field)) field.value = before;
      else field.innerHTML = before;
      changed(field);
      return true;
    };
  }
  return { field, many, html, oneLine, source, max: Math.max(0, room), replace };
}
