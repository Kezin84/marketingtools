import { normalizePcBrowserUrl, type PcBrowserConnectionConfig } from '@/utils/pcBrowserApi';
import { req } from '@/utils/pcWorkflowApi';

/** Điều khiển cả máy tính, xem pc-browser/src/desktop.ts. */
export interface DesktopInfo {
  supported: boolean;
  /** Chỉ có ở bản chưa có mã PIN */
  allowed?: boolean;
  /** Đã đặt mã PIN chưa */
  pin?: boolean;
  /** Thiết bị này được đặt, đổi mã PIN */
  canSet?: boolean;
  /** Nhập sai nhiều lần, còn phải chờ bao nhiêu giây */
  wait?: number;
  /** Đang ngồi ngay ở máy tính đó */
  here: boolean;
  /** Thiết bị này đã nhập đúng mã PIN trong 10 phút gần đây */
  open?: boolean;
  active: { who: string; since: number } | null;
  last: { who: string; at: number; seconds: number } | null;
}
export interface DesktopFile {
  place: 'downloads' | 'desktop';
  name: string;
  size: number;
  at: number;
}

type Conn = PcBrowserConnectionConfig;
export function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  return /Android/.test(ua) ? 'Điện thoại Android' : 'Máy tính khác';
}
/** Máy tính đưa khi nhập đúng mã PIN, thiếu thì không xem hình, gửi hay lấy tệp được */
let pass = '';
const raw = (c: Conn, path: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`${normalizePcBrowserUrl(c.url)}/api/desktop${path && '/'}${path}`, {
    ...init,
    headers: { 'X-PC-Token': c.token.trim(), ...(pass ? { 'X-Desk-Pass': pass } : {}) },
  }).catch(() => {
    throw new Error('Mất nối với máy tính');
  });
async function ask<T>(c: Conn, path: string, init: RequestInit = {}): Promise<T> {
  const res = await raw(c, path, { signal: AbortSignal.timeout(20_000), ...init });
  if (!res.ok) throw await failed(res);
  return (await res.json()) as T;
}
const failed = async (res: Response): Promise<Error> => {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return new Error(data.error || 'Máy tính không làm được việc này');
};

export const pcDesktopApi = {
  liveUrl: (c: Conn): string =>
    `${normalizePcBrowserUrl(c.url).replace(/^http/, 'ws')}/api/desktop/live`,
  info: (c: Conn) => ask<DesktopInfo>(c, ''),
  /** Nhập mã PIN ngay trên trang, không vào điều khiển */
  async unlock(c: Conn, pin: string): Promise<void> {
    const body = { pin, who: deviceName() };
    pass = (await req<{ pass: string }>(c, '/api/desktop/unlock', { method: 'POST', body })).pass;
  },
  /** full: đúng cỡ màn hình, để lưu. Không thì hình nhỏ cho trang */
  picture: (c: Conn, screen = 0, full = false) =>
    ask<{ image: string; screens: number }>(c, `picture?screen=${screen}&full=${full ? 1 : 0}`),
  /** Đặt, đổi mã PIN. Mã mới để trống là tắt điều khiển từ xa */
  setPin: (c: Conn, pin: string, old = '') =>
    req<DesktopInfo>(c, '/api/desktop/pin', {
      method: 'POST',
      body: { pin, old },
      timeoutMs: 70_000,
    }),
  /** Mã đang dùng có đúng không, sai thì báo lỗi */
  checkPin: (c: Conn, old: string) =>
    req<DesktopInfo>(c, '/api/desktop/pin', { method: 'POST', body: { old, check: true } }),
  usePass(now: string): void {
    pass = now;
  },
  pass: (): string => pass,
  files: (c: Conn) => ask<{ files: DesktopFile[] }>(c, 'files'),

  async upload(c: Conn, file: File): Promise<string> {
    const res = await raw(c, `upload?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      body: file,
    });
    if (!res.ok) throw await failed(res);
    return ((await res.json()) as { name: string }).name;
  },
  async download(c: Conn, f: DesktopFile, on: (share: number) => void): Promise<File> {
    const res = await raw(c, `file?place=${f.place}&name=${encodeURIComponent(f.name)}`);
    if (!res.ok || !res.body) throw await failed(res);
    const reader = res.body.getReader();
    const parts: BlobPart[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new Error('Đang lấy thì mất nối với máy tính');
      });
      if (done) break;
      parts.push(value);
      got += value.length;
      on(f.size ? got / f.size : 1);
    }
    return new File(parts, f.name, { type: res.headers.get('content-type') || '' });
  },
};
