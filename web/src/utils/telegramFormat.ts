import { longestSpin } from '@/utils/spintax';
import { replaceEmojisWithAppleImg } from '@/utils/appleEmoji';
import { chatLinkAttr, withScheme } from '@/utils/chatLink';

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

const BLOCK_TAGS = new Set([
  'div',
  'p',
  'blockquote',
  'pre',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

const RENDER_CACHE_MAX = 600;
const renderSafeCache = new Map<string, string>();
const plainTextCache = new Map<string, string>();

/**
 * Safely renders Telegram HTML into sanitized browser HTML for live preview and Inbox display.
 * Memoized with an LRU-style Map so typing in ChatWindow never re-parses 100 messages per keystroke.
 */
export function renderTelegramHtmlSafe(input: string): string {
  if (!input) return '';
  const cached = renderSafeCache.get(input);
  if (cached !== undefined) return cached;

  const doc = new DOMParser().parseFromString(`<div>${input}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  const result = root ? sanitizeNode(root, false) : '';

  if (renderSafeCache.size >= RENDER_CACHE_MAX) {
    const firstKey = renderSafeCache.keys().next().value;
    if (firstKey !== undefined) renderSafeCache.delete(firstKey);
  }
  renderSafeCache.set(input, result);
  return result;
}

function linkifyMentions(escapedWithAppleEmojis: string): string {
  // Turn standalone @username mentions into clickable profile triggers (without breaking emails)
  return escapedWithAppleEmojis.replace(
    /(^|[^\w/@.&;])@([a-zA-Z][a-zA-Z0-9_]{3,31})\b/g,
    (_m, prefix: string, uname: string) =>
      `${prefix}<button type="button" class="tg-mention" data-tg-username="${escapeAttr(uname)}" title="Xem hồ sơ @${escapeAttr(uname)}">@${uname}</button>`
  );
}

function sanitizeNode(node: Node, insideInteractiveOrCode = false): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const withEmojis = replaceEmojisWithAppleImg(escapeHtml(node.textContent || ''));
    return insideInteractiveOrCode ? withEmojis : linkifyMentions(withEmojis);
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const suppressMentions =
    insideInteractiveOrCode || tag === 'a' || tag === 'code' || tag === 'pre';
  const childrenHtml = Array.from(el.childNodes)
    .map((c) => sanitizeNode(c, suppressMentions))
    .join('');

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
    const emojiId = customEmojiId(el);
    return emojiId ? `<tg-cemoji emoji-id="${emojiId}">${childrenHtml}</tg-cemoji>` : childrenHtml;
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
    const userIdMatch = rawHref.match(/^tg:\/\/user\?id=(\d+)/i);
    if (userIdMatch) {
      const uid = userIdMatch[1];
      return `<button type="button" class="tg-mention" data-tg-user-id="${escapeAttr(uid)}" title="Xem hồ sơ người dùng">@${childrenHtml}</button>`;
    }
    // Telegram để nguyên link viết tắt như t.me/abc
    const href = /^[\w-]+(\.[\w-]+)+([/?#:]|$)/.test(rawHref) ? withScheme(rawHref) : rawHref;
    const safeHref = /^(https?:|mailto:|tg:)/i.test(href) ? href : '#';
    return `<a href="${escapeAttr(safeHref)}"${chatLinkAttr(safeHref)} target="_blank" rel="noopener noreferrer">${childrenHtml}</a>`;
  }
  if (tag === 'pre') {
    return `<pre>${childrenHtml}</pre>`;
  }
  return `<${tag}>${childrenHtml}</${tag}>`;
}

/**
 * Converts canonical Telegram HTML into rich WYSIWYG DOM HTML for the contenteditable editor.
 */
export function telegramHtmlToEditorHtml(input: string): string {
  if (!input) return '';
  // Normalize single newline adjacent to block tags so blocks don't produce double gaps
  const normalized = input
    .replace(/\r\n/g, '\n')
    .replace(/\n(<(?:blockquote|pre)\b)/gi, '$1')
    .replace(/(<\/(?:blockquote|pre)>)\n/gi, '$1');

  const doc = new DOMParser().parseFromString(`<div>${normalized}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';
  return toEditorNode(root, false);
}

function toEditorNode(node: Node, insidePre: boolean): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = node.textContent || '';
    const escaped = escapeHtml(raw);
    return insidePre ? escaped : escaped.replace(/\n/g, '<br>');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (tag === 'pre') {
    const text = (el.textContent || '').replace(/\r\n/g, '\n');
    return `<pre class="editor-pre">${escapeHtml(text)}</pre>`;
  }

  const children = Array.from(el.childNodes)
    .map((c) => toEditorNode(c, insidePre))
    .join('');

  if (tag === 'div') return children;
  if (tag === 'tg-emoji' || tag === 'tg-cemoji') {
    const emojiId = customEmojiId(el);
    return emojiId ? customEmojiEditorHtml(emojiId, el.textContent || '') : children;
  }
  if (tag === 'br') return '<br>';
  if (tag === 'b' || tag === 'strong') return `<b>${children}</b>`;
  if (tag === 'i' || tag === 'em') return `<i>${children}</i>`;
  if (tag === 'u' || tag === 'ins') return `<u>${children}</u>`;
  if (tag === 's' || tag === 'del' || tag === 'strike') return `<s>${children}</s>`;
  if (tag === 'code') return `<code class="editor-code">${children}</code>`;
  if (tag === 'tg-spoiler' || tag === 'spoiler') {
    return `<span class="editor-spoiler" data-tg-spoiler="true" title="Spoiler (Ẩn chữ trên Telegram)">${children}</span>`;
  }
  if (tag === 'blockquote') {
    const expandable = el.hasAttribute('expandable');
    if (expandable) {
      return `<blockquote class="editor-quote editor-quote-expandable" data-expandable="true">${children}</blockquote>`;
    }
    return `<blockquote class="editor-quote">${children}</blockquote>`;
  }
  if (tag === 'a') {
    const rawHref = (el.getAttribute('href') || '').trim();
    const safeHref = /^(https?:|mailto:|tg:)/i.test(rawHref) ? rawHref : '#';
    return `<a href="${escapeAttr(safeHref)}" class="editor-link" title="${escapeAttr(safeHref)}">${children}</a>`;
  }
  return children;
}

/**
 * Serializes a contenteditable DOM root cleanly back to canonical Telegram HTML
 * (<b>, <i>, <u>, <s>, <tg-spoiler>, <blockquote>, <blockquote expandable>, <code>, <pre>, <a>, and \n).
 */
export function serializeEditorDomToTelegramHtml(root: HTMLElement): string {
  const raw = serializeChildren(root);
  // Strip zero-width spaces used for caret placement
  const cleaned = raw.replace(/\u200B/g, '');
  // Completely empty / sentinel newline only
  if (!cleaned.replace(/\n/g, '').trim() && cleaned.length <= 1) {
    return '';
  }
  return cleaned;
}

/**
 * Sanitizes external pasted HTML (from Docs, Web, Telegram) into clean Telegram HTML.
 */
export function sanitizePastedHtmlToTelegramHtml(pastedHtml: string): string {
  if (!pastedHtml) return '';
  const doc = new DOMParser().parseFromString(`<div>${pastedHtml}</div>`, 'text/html');
  const root = doc.body.firstElementChild as HTMLElement | null;
  if (!root) return '';
  return serializeEditorDomToTelegramHtml(root).trim();
}

function isBlankLineElement(el: Element): boolean {
  const meaningful = Array.from(el.childNodes).filter((n) => {
    if (n.nodeType === Node.TEXT_NODE) {
      return (n.textContent || '').replace(/\u200B/g, '').length > 0;
    }
    return n.nodeType === Node.ELEMENT_NODE;
  });
  if (meaningful.length === 0) return true;
  if (
    meaningful.length === 1 &&
    meaningful[0].nodeType === Node.ELEMENT_NODE &&
    (meaningful[0] as Element).tagName.toLowerCase() === 'br'
  ) {
    return true;
  }
  return false;
}

function serializePreText(el: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push((node.textContent || '').replace(/\u00A0/g, ' ').replace(/\u200B/g, ''));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const childEl = node as Element;
    const tag = childEl.tagName.toLowerCase();
    if (tag === 'br') {
      parts.push('\n');
      return;
    }
    if (BLOCK_TAGS.has(tag) && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
      parts.push('\n');
    }
    Array.from(childEl.childNodes).forEach(walk);
  };
  Array.from(el.childNodes).forEach(walk);
  return parts.join('').replace(/\n$/, '');
}

function serializeChildren(parent: Node): string {
  const children = Array.from(parent.childNodes);
  let out = '';

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const isLast = i === children.length - 1;
    const isBlock =
      child.nodeType === Node.ELEMENT_NODE &&
      BLOCK_TAGS.has((child as Element).tagName.toLowerCase());

    if (isBlock) {
      if (out.length > 0 && !out.endsWith('\n')) {
        out += '\n';
      }
      const el = child as Element;
      const tag = el.tagName.toLowerCase();

      if (tag === 'blockquote') {
        const inner = serializeChildren(el).replace(/\n$/, '');
        if (inner) {
          const exp =
            el.hasAttribute('expandable') || el.getAttribute('data-expandable') === 'true';
          out += exp
            ? `<blockquote expandable>${inner}</blockquote>`
            : `<blockquote>${inner}</blockquote>`;
        }
      } else if (tag === 'pre') {
        const preText = serializePreText(el);
        if (preText) {
          out += `<pre>${escapeHtml(preText)}</pre>`;
        }
      } else if (isBlankLineElement(el)) {
        if (!isLast) {
          out += '\n';
        }
      } else {
        const inner = serializeChildren(el).replace(/\n$/, '');
        out += inner;
      }

      const next = children[i + 1];
      if (next) {
        const nextIsBlock =
          next.nodeType === Node.ELEMENT_NODE &&
          BLOCK_TAGS.has((next as Element).tagName.toLowerCase());
        if (!nextIsBlock && out.length > 0 && !out.endsWith('\n')) {
          out += '\n';
        }
      }
    } else {
      out += serializeInlineNode(child, isLast);
    }
  }

  return out;
}

function serializeInlineNode(node: Node, isLastChild: boolean): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const clean = (node.textContent || '')
      .replace(/\u00A0/g, ' ')
      .replace(/\u200B/g, '');
    return escapeHtml(clean);
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') {
    // Ignore trailing browser sentinel <br> at the end of a container
    return isLastChild ? '' : '\n';
  }
  if (tag === 'script' || tag === 'style') {
    return '';
  }

  const inner = serializeChildren(el);
  if (!inner) return '';

  if (tag === 'tg-cemoji' || tag === 'tg-emoji') {
    const emojiId = customEmojiId(el);
    return emojiId ? `<tg-emoji emoji-id="${emojiId}">${inner}</tg-emoji>` : inner;
  }
  if (tag === 'b' || tag === 'strong') return `<b>${inner}</b>`;
  if (tag === 'i' || tag === 'em') return `<i>${inner}</i>`;
  if (tag === 'u' || tag === 'ins') return `<u>${inner}</u>`;
  if (tag === 's' || tag === 'del' || tag === 'strike') return `<s>${inner}</s>`;
  if (tag === 'code') return `<code>${inner}</code>`;
  if (tag === 'tg-spoiler' || tag === 'spoiler' || el.getAttribute('data-tg-spoiler') === 'true') {
    return `<tg-spoiler>${inner}</tg-spoiler>`;
  }
  if (tag === 'a') {
    const rawHref = (el.getAttribute('href') || '').trim();
    if (/^(https?:|mailto:|tg:)/i.test(rawHref)) {
      return `<a href="${escapeAttr(rawHref)}">${inner}</a>`;
    }
    return inner;
  }

  // Handle inline CSS formatting produced by browsers/clipboard (e.g. <span style="font-weight: 700">)
  if (tag === 'span') {
    const style = (el.getAttribute('style') || '').toLowerCase();
    let wrapped = inner;
    if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style)) {
      wrapped = `<b>${wrapped}</b>`;
    }
    if (/font-style\s*:\s*italic/.test(style)) {
      wrapped = `<i>${wrapped}</i>`;
    }
    if (/text-decoration[^;]*underline/.test(style)) {
      wrapped = `<u>${wrapped}</u>`;
    }
    if (/text-decoration[^;]*line-through/.test(style)) {
      wrapped = `<s>${wrapped}</s>`;
    }
    return wrapped;
  }

  return inner;
}

/** Icon động của Telegram: thẻ mang mã icon, bên trong là icon thường để thay thế */
const customEmojiId = (el: Element): string =>
  /^\d{1,20}$/.exec(el.getAttribute('emoji-id') || '')?.[0] || '';

export const customEmojiEditorHtml = (id: string, alt: string): string =>
  `<tg-cemoji emoji-id="${escapeAttr(id)}" contenteditable="false" still>${escapeHtml(alt)}</tg-cemoji>`;

/** Số ký tự người nhận thấy, nội dung có {câu 1|câu 2} thì tính câu dài nhất */
export const sentLength = (html: string): number =>
  extractPlainText(longestSpin(html, true)).length;

export function extractPlainText(html: string): string {
  if (!html) return '';
  if (!html.includes('<') && !html.includes('&')) return html;

  const cached = plainTextCache.get(html);
  if (cached !== undefined) return cached;

  const doc = new DOMParser().parseFromString(
    `<div>${html.replace(/<br\s*\/?>/gi, '\n')}</div>`,
    'text/html'
  );
  const result = doc.body.textContent || '';
  if (plainTextCache.size >= RENDER_CACHE_MAX) {
    const firstKey = plainTextCache.keys().next().value;
    if (firstKey !== undefined) plainTextCache.delete(firstKey);
  }
  plainTextCache.set(html, result);
  return result;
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
