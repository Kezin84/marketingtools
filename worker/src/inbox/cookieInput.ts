import { sanitizeHeaderValue } from '../facebook/facebookHttp';

/**
 * Đọc cookie của một trang từ những gì người dùng dán vào: JSON của Cookie-Editor hoặc J2TEAM,
 * file cookies.txt, lệnh cURL, hay chuỗi cookie thường. Dán nhầm của cả trình duyệt thì chỉ giữ phần của trang đó.
 */
export function readCookieInput(input: string, hosts: string[]): Map<string, string> {
  const raw = input.trim();
  const site = hosts[0];
  if (!raw) throw new Error(`Chưa dán cookie ${site}`);
  if (raw.length > 200_000) throw new Error('Cookie quá dài');
  const pairs = new Map<string, string>();
  const ours = (domain: string): boolean => {
    const host = domain.replace(/^\./, '').toLowerCase();
    return hosts.some((h) => host === h || host.endsWith(`.${h}`));
  };
  const add = (name: unknown, value: unknown): void => {
    const key = sanitizeHeaderValue(String(name ?? ''));
    const val = sanitizeHeaderValue(String(value ?? '')).replace(/^"(.*)"$/, '$1');
    if (/^[\w.-]{1,100}$/.test(key) && val && val.length < 8_000 && !val.includes(';')) {
      pairs.set(key, val);
    }
  };
  const addHeader = (header: string): void => {
    for (const part of header.replace(/^cookie\s*:\s*/i, '').split(/[;\r\n]+/)) {
      const eq = part.indexOf('=');
      if (eq > 0) add(part.slice(0, eq), part.slice(eq + 1));
    }
  };

  if (/^[[{]/.test(raw)) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new Error('Đoạn JSON bị thiếu hoặc sai, hãy copy lại đầy đủ');
    }
    const inner = Array.isArray(json) ? json : (json as { cookies?: unknown }).cookies;
    if (Array.isArray(inner)) {
      for (const c of inner as Array<Record<string, unknown> | null>) {
        if (!c || typeof c !== 'object') continue;
        if (typeof c.domain === 'string' && c.domain && !ours(c.domain)) continue;
        add(c.name ?? c.key, c.value);
      }
    } else if (typeof inner === 'string') addHeader(inner);
  } else if (/^curl(\.exe)?\s/i.test(raw)) {
    const text = raw.includes('^"') ? raw.replace(/\^(\r?\n|.)/g, '$1') : raw;
    const m = text.match(
      /(?:(?:-b|--cookie)\s+\$?|-H\s+\$?(?=['"]cookie:))(?:'([^']*)'|"((?:\\.|[^"\\])*)")/i
    );
    addHeader((m?.[1] ?? m?.[2] ?? '').replace(/\\(.)/g, '$1'));
  } else if (raw.includes('\t')) {
    for (const line of raw.split(/\r?\n/)) {
      const cols = line
        .trim()
        .replace(/^#HttpOnly_/, '')
        .split('\t');
      if (cols.length >= 7 && ours(cols[0])) add(cols[5], cols[6]);
    }
  } else addHeader(raw);

  if (pairs.size === 0) throw new Error(`Không thấy cookie nào của ${site} trong đoạn vừa dán`);
  return pairs;
}

export const cookieHeader = (pairs: Map<string, string>): string =>
  [...pairs].map(([k, v]) => `${k}=${v}`).join('; ');
