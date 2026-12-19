const ALLOWED_TAGS = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ins',
  's',
  'del',
  'strike',
  'code',
  'pre',
  'a',
  'blockquote',
  'tg-spoiler',
  'spoiler',
  'tg-emoji',
  'br',
]);

/**
 * Safely renders Telegram HTML into sanitized browser HTML for live preview and Inbox display.
 */
export function renderTelegramHtmlSafe(input: string): string {
  if (!input) return '';
  const doc = new DOMParser().parseFromString(`<div>${input}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';
  return sanitizeNode(root);
}

function sanitizeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const childrenHtml = Array.from(el.childNodes).map(sanitizeNode).join('');

  if (tag === 'div') {
    return childrenHtml;
  }
  if (!ALLOWED_TAGS.has(tag)) {
    return childrenHtml;
  }
  if (tag === 'br') {
    return '<br />';
  }
  if (tag === 'tg-spoiler' || tag === 'spoiler') {
    return `<span class="tg-spoiler" onclick="this.classList.toggle('revealed')" title="Nhấn để xem spoiler">${childrenHtml}</span>`;
  }
  if (tag === 'tg-emoji') {
    return `<span class="inline-block" title="Telegram Custom Emoji">${childrenHtml}</span>`;
  }
  if (tag === 'blockquote') {
    const expandable = el.hasAttribute('expandable');
    if (expandable) {
      return `<blockquote class="relative"><span class="text-[10px] uppercase tracking-wider text-sky-400 block mb-0.5">Trích dẫn mở rộng</span>${childrenHtml}</blockquote>`;
    }
    return `<blockquote>${childrenHtml}</blockquote>`;
  }
  if (tag === 'a') {
    const rawHref = (el.getAttribute('href') || '').trim();
    if (/^tg:\/\/user\?id=\d+/i.test(rawHref)) {
      return `<span class="font-semibold text-sky-300">@${childrenHtml}</span>`;
    }
    const safeHref = /^(https?:|mailto:|tg:)/i.test(rawHref) ? rawHref : '#';
    return `<a href="${escapeAttr(safeHref)}" target="_blank" rel="noopener noreferrer">${childrenHtml}</a>`;
  }
  if (tag === 'pre') {
    return `<pre>${childrenHtml}</pre>`;
  }
  return `<${tag}>${childrenHtml}</${tag}>`;
}

export function extractPlainText(html: string): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(
    `<div>${html.replace(/<br\s*\/?>/gi, '\n')}</div>`,
    'text/html'
  );
  return doc.body.textContent || '';
}

export function getTelegramCharLimit(hasMedia: boolean, isPremium = false): number {
  if (!hasMedia) return 4096;
  return isPremium ? 2048 : 1024;
}

export function extractFirstUrl(html: string): string | null {
  const hrefMatch = html.match(/href=["'](https?:\/\/[^"']+)["']/i);
  if (hrefMatch) return hrefMatch[1];
  const plain = extractPlainText(html);
  const urlMatch = plain.match(/https?:\/\/[^\s<>]+/i);
  return urlMatch ? urlMatch[0] : null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}
