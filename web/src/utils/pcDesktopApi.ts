import { normalizePcBrowserUrl, type PcBrowserConnectionConfig } from '@/utils/pcBrowserApi';
import { req } from '@/utils/pcWorkflowApi';

/** Điều khiển cả máy tính, xem pc-browser/src/desktop.ts. */
export interface DesktopInfo {
  supported: boolean;
  allowed: boolean;
  /** Đang ngồi ngay ở máy tính đó */
  here: boolean;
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
const raw = (c: Conn, path: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`${normalizePcBrowserUrl(c.url)}/api/desktop/${path}`, {
    ...init,
    headers: { 'X-PC-Token': c.token.trim() },
  }).catch(() => {
    throw new Error('Mất nối với máy tính');
  });
const failed = async (res: Response): Promise<Error> => {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return new Error(data.error || 'Máy tính không làm được việc này');
};

export const pcDesktopApi = {
  liveUrl: (c: Conn): string =>
    `${normalizePcBrowserUrl(c.url).replace(/^http/, 'ws')}/api/desktop/live`,
  info: (c: Conn) => req<DesktopInfo>(c, '/api/desktop'),
  allow: (c: Conn, on: boolean) =>
    req<DesktopInfo>(c, '/api/desktop/allow', { method: 'POST', body: { on }, timeoutMs: 70_000 }),
  files: (c: Conn) => req<{ files: DesktopFile[] }>(c, '/api/desktop/files'),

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
