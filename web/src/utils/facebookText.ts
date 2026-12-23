import { replaceEmojisWithAppleImg } from '@/utils/appleEmoji';

const URL_REGEX = /(https?:\/\/[^\s<>"']+)/gi;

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
    .split(URL_REGEX)
    .map((part, i) => {
      if (i % 2 === 0) return replaceEmojisWithAppleImg(escapeHtml(part));
      const tail = part.match(/[.,!?;:)\]]+$/)?.[0] || '';
      const url = escapeHtml(tail ? part.slice(0, -tail.length) : part);
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${escapeHtml(tail)}`;
    })
    .join('');
}
