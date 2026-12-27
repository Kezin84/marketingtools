export interface CookieHint {
  ok: boolean;
  tone: 'ok' | 'warn' | 'error';
  uid: string;
  count: number;
  format: string;
  missingDevice: string[];
  message: string;
}

/** Đọc thử đoạn cookie vừa dán: đủ chưa, của nick nào */
export function inspectCookieText(raw: string): CookieHint | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const map = new Map<string, string>();
  let format = 'Cookie header';

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { cookies?: unknown[] }).cookies)
          ? (parsed as { cookies: unknown[] }).cookies
          : null;
      if (arr) {
        format = 'JSON (Extension / AppState)';
        for (const item of arr) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const domain = typeof obj.domain === 'string' ? obj.domain.toLowerCase() : '';
          if (domain && !domain.includes('facebook.com')) continue;
          const k = String(obj.name ?? obj.key ?? '').trim();
          const v = String(obj.value ?? '').trim();
          if (k && v) map.set(k, v);
        }
      }
    } catch {
      // Thử định dạng text bên dưới
    }
  }

  if (map.size === 0 && trimmed.includes('\t')) {
    format = 'Netscape cookies.txt';
    for (const line of trimmed.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || (t.startsWith('#') && !t.startsWith('#HttpOnly_'))) continue;
      const cols = t.replace(/^#HttpOnly_/, '').split('\t');
      if (cols.length >= 7 && cols[0].toLowerCase().includes('facebook.com')) {
        map.set(cols[5].trim(), cols[6].trim());
      }
    }
  }

  if (map.size === 0) {
    let src = trimmed;
    if (src.includes('|')) {
      const seg = src
        .split('|')
        .map((s) => s.trim())
        .find((s) => /\bc_user\s*=/i.test(s) && /\bxs\s*=/i.test(s));
      if (seg) {
        src = seg;
        format = 'Chuỗi định dạng |';
      }
    }
    src = src.replace(/^cookie\s*:\s*/i, '');
    for (const part of src.split(/[;\r\n]+/)) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim();
      const v = part.slice(eq + 1).trim();
      if (k && v) map.set(k, v);
    }
  }

  const cUser = map.get('c_user') || '';
  const xs = map.get('xs') || '';
  const hasUid = /^\d{5,30}$/.test(cUser);
  const hasXs = xs.length >= 10;
  const missingDevice = ['datr', 'sb'].filter((k) => !map.has(k));

  if (hasUid && hasXs) {
    if (missingDevice.length > 0) {
      return {
        ok: true,
        tone: 'warn',
        uid: cUser,
        count: map.size,
        format,
        missingDevice,
        message: `Cookie của nick ${cUser}, thiếu ${missingDevice.join(', ')}. Vẫn vào được nhưng dễ bị Facebook bắt xác minh, nên chép đủ cookie.`,
      };
    }
    return {
      ok: true,
      tone: 'ok',
      uid: cUser,
      count: map.size,
      format,
      missingDevice: [],
      message: `Cookie đủ, của nick ${cUser}`,
    };
  }
  const missing: string[] = [];
  if (!hasUid) missing.push('c_user');
  if (!hasXs) missing.push('xs');
  return {
    ok: false,
    tone: 'error',
    uid: '',
    count: map.size,
    format,
    missingDevice,
    message: `Cookie còn thiếu ${missing.join(', ')}`,
  };
}

/** Đọc thử Access Token vừa dán */
export function inspectTokenText(raw: string): { ok: boolean; message: string } | null {
  let clean = raw.trim().replace(/^["']+|["']+$/g, '');
  if (!clean) return null;
  const m = clean.match(/(?:[?&#]|^)access_token=([A-Za-z0-9_|-]+)/i);
  if (m) clean = m[1];
  else if (clean.includes('|') && !/^\d+\|[A-Za-z0-9_-]+$/.test(clean)) {
    const seg = clean
      .split('|')
      .map((s) => s.trim())
      .find((s) => /^EA[A-Za-z0-9_-]{25,}$/.test(s));
    if (seg) clean = seg;
  }

  if (/^[A-Za-z0-9_|-]{20,2500}$/.test(clean)) {
    const prefix = clean.slice(0, 6);
    return {
      ok: true,
      message: `Token đúng dạng (${prefix}…, ${clean.length} ký tự)`,
    };
  }
  return {
    ok: false,
    message: 'Token không đúng dạng (thường bắt đầu bằng EAA..., không chứa khoảng trắng)',
  };
}
