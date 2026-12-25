import type { FacebookPersonalProxyInput, FacebookPersonalProxyType } from '@/utils/facebookApi';

/** Chuỗi dạng user:pass@host viết ký tự đặc biệt thành %40, %3A... */
function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Tự phân tách chuỗi proxy dán nhanh (http://..., socks5://..., host:port:user:pass, host:port) */
export function parseQuickProxy(
  raw: string,
  fallbackType: FacebookPersonalProxyType
): {
  type: FacebookPersonalProxyType;
  host: string;
  port: string;
  username: string;
  password: string;
} | null {
  const s = raw.trim();
  if (!s) return null;
  let type: FacebookPersonalProxyType = fallbackType;
  let rest = s;
  const sm = rest.match(/^(https?|socks5h?):\/\/(.+)$/i);
  if (sm) {
    const sc = sm[1].toLowerCase();
    type = sc.startsWith('socks5') ? 'socks5' : sc === 'https' ? 'https' : 'http';
    rest = sm[2].replace(/\/+$/, '');
  }
  let host = '';
  let port = '';
  let username = '';
  let password = '';
  if (rest.includes('@')) {
    const at = rest.lastIndexOf('@');
    const auth = rest.slice(0, at);
    const hp = rest.slice(at + 1);
    const c = auth.indexOf(':');
    if (c >= 0) {
      username = decode(auth.slice(0, c));
      password = decode(auth.slice(c + 1));
    } else {
      username = decode(auth);
    }
    const idx = hp.lastIndexOf(':');
    if (idx > 0) {
      host = hp.slice(0, idx);
      port = hp.slice(idx + 1);
    }
  } else {
    const parts = rest.split(':');
    if (parts.length === 2 && /^\d{1,5}$/.test(parts[1])) {
      host = parts[0];
      port = parts[1];
    } else if (parts.length >= 4 && /^\d{1,5}$/.test(parts[1])) {
      host = parts[0];
      port = parts[1];
      username = parts[2];
      password = parts.slice(3).join(':');
    }
  }
  if (!host || !/^\d{1,5}$/.test(port)) return null;
  return { type, host, port, username, password };
}

/** Nội dung các ô Proxy của một nick */
export interface ProxyForm {
  enabled: boolean;
  type: FacebookPersonalProxyType;
  host: string;
  port: string;
  username: string;
  password: string;
  /** Proxy đang lưu ở dạng "HTTP://host:port (có auth)". Worker không gửi tên và mật khẩu ra web */
  saved: string;
}

export function proxyFormFrom(summary = ''): ProxyForm {
  const m = summary.match(/^(https?|socks5):\/\/(.+):(\d+)/i);
  return {
    enabled: Boolean(m),
    type: (m?.[1].toLowerCase() as FacebookPersonalProxyType) || 'http',
    host: m?.[2] || '',
    port: m?.[3] || '',
    username: '',
    password: '',
    saved: summary,
  };
}

const typed = (f: ProxyForm): boolean => Boolean(f.username.trim() || f.password);
/** Vẫn là proxy đang lưu, không sửa gì */
export function proxyUntouched(f: ProxyForm): boolean {
  if (!f.enabled) return !f.saved;
  const old = proxyFormFrom(f.saved);
  return (
    old.enabled &&
    !typed(f) &&
    f.type === old.type &&
    f.host.trim() === old.host &&
    Number(f.port) === Number(old.port)
  );
}
/** Proxy đang lưu có mật khẩu mà web không biết, nên không tự kiểm tra lại được */
export const proxyAuthHidden = (f: ProxyForm): boolean =>
  f.enabled && f.saved.includes('(') && proxyUntouched(f);

/** Lý do chưa dùng được, rỗng = đủ */
export function proxyProblem(f: ProxyForm): string {
  if (!f.enabled) return '';
  const port = Number(f.port);
  if (!f.host.trim() || !Number.isInteger(port) || port < 1 || port > 65535)
    return 'Nhập đủ Host và Port của Proxy, hoặc bỏ tick Proxy.';
  if (f.password && !f.username.trim()) return 'Nhập cả Username của Proxy.';
  // Đổi loại hoặc cổng mà bỏ trống thì worker lưu proxy không còn tài khoản
  const sameHost = f.saved.includes('(') && f.host.trim() === proxyFormFrom(f.saved).host;
  return sameHost && !typed(f) && !proxyUntouched(f)
    ? 'Đổi loại hoặc cổng thì nhập lại Username và Password.'
    : '';
}

export const proxyInput = (f: ProxyForm): FacebookPersonalProxyInput | null =>
  f.enabled
    ? {
        enabled: true,
        type: f.type,
        host: f.host.trim(),
        port: Number(f.port),
        username: f.username.trim() || undefined,
        password: f.password || undefined,
      }
    : null;
