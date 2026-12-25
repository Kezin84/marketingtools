import { TextStyle, type Style } from 'zca-js';
import { decodeHtml } from '../autoReply/plainSend';

/** Đổi nội dung từ ô soạn (HTML) sang chữ kèm định dạng của Zalo: đậm, nghiêng, gạch chân, gạch ngang. */

const STYLES: Record<string, TextStyle> = {
  b: TextStyle.Bold,
  strong: TextStyle.Bold,
  i: TextStyle.Italic,
  em: TextStyle.Italic,
  u: TextStyle.Underline,
  ins: TextStyle.Underline,
  s: TextStyle.StrikeThrough,
  del: TextStyle.StrikeThrough,
  strike: TextStyle.StrikeThrough,
};

export function htmlToZalo(html: string): { text: string; styles: Style[] } {
  let out = '';
  const styles: Style[] = [];
  const open: Array<{ name: string; at: number }> = [];
  const links: Array<{ url: string; at: number }> = [];
  for (const part of html.replace(/\r\n/g, '\n').split(/(<[^>]+>)/)) {
    const tag = /^<(\/?)([a-z][a-z-]*)/i.exec(part);
    if (!tag) {
      out += part.startsWith('<') && part.endsWith('>') ? '' : decodeHtml(part);
      continue;
    }
    const name = tag[2].toLowerCase();
    if (name === 'br') out += '\n';
    else if (name === 'a' && !tag[1]) {
      links.push({ url: decodeHtml(/href="([^"]*)"/i.exec(part)?.[1] || ''), at: out.length });
    } else if (name === 'a') {
      const a = links.pop();
      const label = a ? out.slice(a.at).trim() : '';
      // Zalo không có chữ gắn link, nên ghi link ra cạnh chữ
      if (a?.url && label !== a.url) out += label ? ` (${a.url})` : a.url;
    } else if (STYLES[name] && !tag[1]) open.push({ name, at: out.length });
    else if (STYLES[name]) {
      const i = open.map((o) => o.name).lastIndexOf(name);
      if (i < 0) continue;
      const [{ at }] = open.splice(i, 1);
      if (out.length > at) styles.push({ start: at, len: out.length - at, st: STYLES[name] } as Style);
    }
  }
  const lead = out.length - out.trimStart().length;
  const text = out.trim();
  return {
    text,
    styles: styles
      .map((s) => {
        const start = Math.max(0, s.start - lead);
        const end = Math.min(text.length, s.start - lead + s.len);
        return { ...s, start, len: end - start };
      })
      .filter((s) => s.len > 0),
  };
}
