/** Đọc phiên đăng nhập Zalo Web từ những gì người dùng dán vào. */
export interface ZaloCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
}
export interface ZaloSession {
  cookies: ZaloCookie[];
  /** Rỗng = không có trong phần đã dán */
  userAgent: string;
  imei: string;
}

/** Thiếu cả hai thì chắc chắn không phải phiên đã đăng nhập */
const LOGIN_COOKIES = ['zpw_sek', 'zpsid'];
const MAX_VALUE = 8_000;

const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const clean = (v: string): string => v.replace(/[\r\n\0]/g, '').trim();

function toCookie(name: string, value: string, domain = 'zalo.me', path = '/'): ZaloCookie | null {
  const host = domain.replace(/^\./, '').toLowerCase();
  // Dán nhầm cookie của cả trình duyệt thì chỉ giữ phần của Zalo
  if (host !== 'zalo.me' && !host.endsWith('.zalo.me')) return null;
  if (!/^[\w.-]{1,100}$/.test(name) || !value || value.length > MAX_VALUE || /[;\r\n\0]/.test(value))
    return null;
  return { name, value, domain: host, path: path.startsWith('/') ? path : '/' };
}

function fromHeader(header: string): ZaloCookie[] {
  return header.split(/;\s*/).flatMap((part) => {
    const eq = part.indexOf('=');
    if (eq <= 0) return [];
    const name = clean(part.slice(0, eq));
    // Zalo đặt zpw_sek ở chat.zalo.me; để đúng chỗ thì cookie mới cấp sẽ thay được cookie cũ
    return toCookie(name, clean(part.slice(eq + 1)), name === 'zpw_sek' ? 'chat.zalo.me' : 'zalo.me') || [];
  });
}

function fromList(list: unknown[]): ZaloCookie[] {
  return list.flatMap((c) =>
    isObj(c)
      ? toCookie(
          str(c.name) || str(c.key),
          str(c.value),
          str(c.domain) || undefined,
          str(c.path) || undefined
        ) || []
      : []
  );
}

/** Lệnh "Copy as cURL" của trình duyệt, cả kiểu bash lẫn cmd */
function fromCurl(raw: string): ZaloSession {
  const text = raw.includes('^"') ? raw.replace(/\^(\r?\n|.)/g, '$1') : raw.replace(/\\\r?\n/g, ' ');
  const quoted = (flag: string, prefix = ''): string => {
    const m = text.match(
      new RegExp(`${flag}\\s+(?:\\$?'${prefix}([^']*)'|"${prefix}((?:\\\\.|[^"\\\\])*)")`, 'i')
    );
    // Chrome viết dấu ! thành \u0021
    return (m?.[1] ?? m?.[2] ?? '')
      .replace(/\\u([\da-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\(.)/g, '$1');
  };
  const target = text.match(/https?:\/\/[^\s'"]+/)?.[0] || '';
  return {
    cookies: fromHeader(quoted('(?:-b|--cookie)') || quoted('-H', 'cookie:\\s*')),
    userAgent: clean(quoted('-H', 'user-agent:\\s*') || quoted('(?:-A|--user-agent)')),
    imei: decodeURIComponent(target.match(/[?&]imei=([\w.%-]+)/)?.[1] || ''),
  };
}

function fromJson(value: unknown): ZaloSession {
  if (Array.isArray(value)) return { cookies: fromList(value), userAgent: '', imei: '' };
  if (!isObj(value)) return { cookies: [], userAgent: '', imei: '' };
  // { cookies: [...] } hoặc { cookie, imei, userAgent }, cookie có thể là chuỗi hoặc danh sách
  const inner = value.cookies ?? value.cookie;
  const cookies = Array.isArray(inner)
    ? fromList(inner)
    : typeof inner === 'string'
      ? fromHeader(inner)
      : isObj(inner) && Array.isArray(inner.cookies)
        ? fromList(inner.cookies)
        : [];
  return {
    cookies,
    userAgent: clean(str(value.userAgent)),
    imei: clean(str(value.imei)),
  };
}

export function parseZaloSession(raw: string): ZaloSession {
  const text = raw.trim();
  if (!text) throw new Error('Chưa dán cookie Zalo');
  let session: ZaloSession;
  if (/^curl(\.exe)?\s/i.test(text)) session = fromCurl(text);
  else if (/^[[{]/.test(text)) {
    try {
      session = fromJson(JSON.parse(text));
    } catch {
      throw new Error('Đoạn JSON bị thiếu hoặc sai, hãy copy lại đầy đủ');
    }
  } else
    session = {
      cookies: fromHeader(text.replace(/^cookie:\s*/i, '')),
      userAgent: '',
      imei: '',
    };

  // Trùng cả tên lẫn tên miền thì lấy cái sau
  session.cookies = [...new Map(session.cookies.map((c) => [`${c.domain}|${c.path}|${c.name}`, c])).values()];
  if (session.cookies.length === 0) throw new Error('Không thấy cookie nào của Zalo trong đoạn vừa dán');
  if (!session.cookies.some((c) => LOGIN_COOKIES.includes(c.name))) {
    throw new Error(
      'Cookie thiếu zpw_sek và zpsid nên chưa đăng nhập được. Hai mục này bị ẩn với lệnh document.cookie, hãy lấy theo hướng dẫn trên trang.'
    );
  }
  if (session.imei && !/^[\w-]{10,100}$/.test(session.imei)) session.imei = '';
  session.userAgent = session.userAgent.slice(0, 400);
  return session;
}
