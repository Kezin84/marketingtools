import type { Cookie } from 'playwright-core';

const IMPORTANT_KEYS = new Set(['c_user', 'xs']);

/**
 * Đọc chuỗi cookie Facebook (dạng `c_user=...; xs=...;` hoặc mảng JSON từ Cookie-Editor / J2Team)
 * rồi chuyển thành danh sách Cookie chuẩn cho Playwright nạp vào `.facebook.com`.
 */
export function parseFacebookCookies(raw: string): { cookies: Cookie[]; uid: string } {
  const text = raw.trim();
  if (!text) throw new Error('Chưa dán cookie');

  const out: Cookie[] = [];
  const seen = new Set<string>();

  const pushCookie = (
    name: string,
    value: string,
    opts?: Partial<{
      domain: string;
      path: string;
      expires: number;
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'Strict' | 'Lax' | 'None';
    }>
  ): void => {
    const k = name.trim();
    const v = value.trim();
    if (!k || !v || seen.has(k)) return;
    seen.add(k);
    const domain = opts?.domain && opts.domain.includes('facebook.com')
      ? opts.domain
      : '.facebook.com';
    const expires =
      typeof opts?.expires === 'number' && Number.isFinite(opts.expires) && opts.expires > 0
        ? opts.expires
        : Math.floor(Date.now() / 1000) + 180 * 86400;
    out.push({
      name: k,
      value: v,
      domain,
      path: opts?.path || '/',
      expires,
      httpOnly: Boolean(opts?.httpOnly ?? (k === 'xs' || k === 'datr' || k === 'sb' || k === 'fr')),
      secure: opts?.secure ?? true,
      sameSite: opts?.sameSite || 'None',
    });
  };

  // Thử dạng JSON mảng từ tiện ích xuất cookie
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      const items = Array.isArray(parsed)
        ? parsed
        : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { cookies?: unknown }).cookies)
          ? (parsed as { cookies: unknown[] }).cookies
          : null;
      if (items) {
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const name = String(rec.name || rec.key || '');
          const value = String(rec.value || '');
          const sameRaw = String(rec.sameSite || '').toLowerCase();
          const sameSite: 'Strict' | 'Lax' | 'None' =
            sameRaw === 'strict' ? 'Strict' : sameRaw === 'lax' ? 'Lax' : 'None';
          const expRaw = Number(rec.expirationDate ?? rec.expires ?? 0);
          pushCookie(name, value, {
            domain: typeof rec.domain === 'string' ? rec.domain : '.facebook.com',
            path: typeof rec.path === 'string' ? rec.path : '/',
            expires: Number.isFinite(expRaw) && expRaw > 0 ? expRaw : undefined,
            httpOnly: typeof rec.httpOnly === 'boolean' ? rec.httpOnly : undefined,
            secure: typeof rec.secure === 'boolean' ? rec.secure : true,
            sameSite,
          });
        }
      }
    } catch {
      // Không phải JSON thì rơi xuống phân tích chuỗi header bên dưới
    }
  }

  // Dạng chuỗi header chuẩn: c_user=...; xs=...; datr=...;
  if (out.length === 0) {
    // Gỡ tiền tố "cookie:" nếu người dùng copy cả dòng header
    const cleaned = text.replace(/^cookie\s*:\s*/i, '');
    for (const part of cleaned.split(/[;\r\n]+/)) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      // Bỏ qua các thuộc tính cookie không phải tên giá trị
      if (/^(path|domain|expires|max-age|samesite|secure|httponly)$/i.test(key)) continue;
      pushCookie(key, val);
    }
  }

  if (out.length === 0) {
    throw new Error('Không đọc được cookie. Hãy dán dạng "c_user=...; xs=...;" hoặc JSON cookie.');
  }

  const missing = [...IMPORTANT_KEYS].filter((k) => !seen.has(k));
  if (missing.length > 0) {
    throw new Error(`Cookie thiếu phần bắt buộc: ${missing.join(', ')}`);
  }

  const uid = out.find((c) => c.name === 'c_user')?.value || '';
  return { cookies: out, uid };
}

const PREFERRED_ORDER = ['c_user', 'xs', 'datr', 'sb', 'fr', 'wd', 'dpr', 'presence', 'locale'];

/**
 * Chuyển danh sách Cookie từ Playwright Context thành chuỗi header `c_user=...; xs=...;`
 * để đồng bộ ngược sang mục Nick Facebook trên Worker.
 */
export function formatFacebookCookieHeader(
  cookies: Cookie[]
): { cookie: string; uid: string; keys: string[]; missingDeviceCookies: string[] } {
  const byName = new Map<string, string>();
  for (const c of cookies) {
    const domain = (c.domain || '').toLowerCase();
    if (domain && !domain.includes('facebook.com')) continue;
    const name = (c.name || '').trim();
    const value = (c.value || '').trim();
    if (!name || !value) continue;
    // Ưu tiên cookie gốc trên .facebook.com
    if (!byName.has(name) || domain === '.facebook.com' || domain === 'www.facebook.com') {
      byName.set(name, value);
    }
  }

  const uid = byName.get('c_user') || '';
  const xs = byName.get('xs') || '';
  if (!/^\d{5,30}$/.test(uid) || xs.length < 10) {
    throw new Error('Hồ sơ này chưa đăng nhập Facebook hoặc phiên đã hết hạn.');
  }

  const orderedKeys = [
    ...PREFERRED_ORDER.filter((k) => byName.has(k)),
    ...[...byName.keys()].filter((k) => !PREFERRED_ORDER.includes(k)),
  ];
  const cookie = orderedKeys.map((k) => `${k}=${byName.get(k)!}`).join('; ');
  const missingDeviceCookies = ['datr', 'sb'].filter((k) => !byName.has(k));
  return { cookie, uid, keys: orderedKeys, missingDeviceCookies };
}
