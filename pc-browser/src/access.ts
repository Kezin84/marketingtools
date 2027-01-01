import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Địa chỉ để thiết bị khác vào được máy này, đọc thẳng từ Tailscale đang cài trên máy. */
export interface RemoteAccess {
  name: string;
  /** https://tên-máy.ts.net:8443, rỗng = chưa mở đường cho thiết bị khác */
  url: string;
  /** Tài khoản Tailscale mà thiết bị khác phải đăng nhập */
  account: string;
  /** missing = chưa cài, off = chưa bật hoặc chưa đăng nhập, closed = chưa chạy tệp mở đường */
  state: 'ready' | 'missing' | 'off' | 'closed';
}

interface ServeStatus {
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
}
interface NetStatus {
  BackendState?: string;
  Self?: { UserID?: number };
  User?: Record<string, { LoginName?: string }>;
}

const INSTALLED = path.join(
  process.env.ProgramFiles || 'C:\\Program Files',
  'Tailscale',
  'tailscale.exe'
);

const ask = <T>(args: string[]): Promise<T> =>
  new Promise((resolve, reject) => {
    const exe = fs.existsSync(INSTALLED) ? INSTALLED : 'tailscale';
    execFile(exe, args, { windowsHide: true, timeout: 8_000 }, (err, out) => {
      if (err) return reject(err);
      try {
        resolve(JSON.parse(out) as T);
      } catch (e) {
        reject(e as Error);
      }
    });
  });

/** Chỉ nhận đường trỏ đúng vào cổng của chương trình này */
export function servedUrl(serve: ServeStatus, port: number): string {
  const target = new RegExp(`^https?://(127\\.0\\.0\\.1|localhost):${port}/?$`);
  for (const [host, web] of Object.entries(serve.Web || {})) {
    if (target.test(web.Handlers?.['/']?.Proxy || ''))
      return `https://${host.replace(/:443$/, '')}`;
  }
  return '';
}

export async function remoteAccess(port: number): Promise<RemoteAccess> {
  const none = { name: os.hostname(), url: '', account: '' };
  let net: NetStatus;
  try {
    net = await ask<NetStatus>(['status', '--json']);
  } catch (err) {
    const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
    return { ...none, state: missing ? 'missing' : 'off' };
  }
  const account = net.User?.[String(net.Self?.UserID)]?.LoginName || '';
  if (net.BackendState !== 'Running') return { ...none, account, state: 'off' };
  const serve = await ask<ServeStatus>(['serve', 'status', '--json']).catch(() => ({}));
  const url = servedUrl(serve, port);
  return { ...none, url, account, state: url ? 'ready' : 'closed' };
}
