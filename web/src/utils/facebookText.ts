import { replaceEmojisWithAppleImg } from '@/utils/appleEmoji';
import { chatLinkAttr, URL_PATTERN, withScheme } from '@/utils/chatLink';

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Tin Facebook là chữ thuần: khử HTML, biến link thành bấm được, hiện emoji như bên Telegram. */
export function renderFacebookText(text: string): string {
  return text
    .split(URL_PATTERN)
    .map((part, i) => {
      if (i % 2 === 0) return replaceEmojisWithAppleImg(escapeHtml(part));
      const tail = part.match(/[.,!?;:)\]]+$/)?.[0] || '';
      const url = tail ? part.slice(0, -tail.length) : part;
      return `<a href="${escapeHtml(withScheme(url))}"${chatLinkAttr(url)} target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>${escapeHtml(tail)}`;
    })
    .join('');
}
