import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import type { ProxyConfig } from './types.js';

export interface ProxyTestResult {
  ok: true;
  ip: string;
  country: string;
  latencyMs: number;
}

const TARGET_HOST = 'ipwho.is';
const TARGET_PATH = '/?fields=ip,country,success';
const TIMEOUT_MS = 12_000;

function readOnce(socket: net.Socket, minBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const onData = (chunk: Buffer): void => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= minBytes) {
        cleanup();
        resolve(Buffer.concat(chunks));
      }
    };
    const onErr = (err: Error): void => {
      cleanup();
      reject(err);
    };
    const onClose = (): void => {
      cleanup();
      reject(new Error('Proxy đóng kết nối sớm'));
    };
    const cleanup = (): void => {
      socket.off('data', onData);
      socket.off('error', onErr);
      socket.off('close', onClose);
    };
    socket.on('data', onData);
    socket.on('error', onErr);
    socket.on('close', onClose);
  });
}

async function openSocks5Tunnel(proxy: ProxyConfig): Promise<net.Socket> {
  const socket = net.connect({ host: proxy.host, port: proxy.port });
  socket.setTimeout(TIMEOUT_MS);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('error', reject);
    socket.once('timeout', () => reject(new Error('Proxy SOCKS5 phản hồi quá lâu')));
  });

  const hasAuth = Boolean(proxy.username);
  socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
  const greeting = await readOnce(socket, 2);
  if (greeting[0] !== 0x05) throw new Error('Không phải máy chủ SOCKS5');
  const method = greeting[1];
  if (method === 0xff) throw new Error('Proxy SOCKS5 từ chối phương thức xác thực');

  if (method === 0x02) {
    const u = Buffer.from(proxy.username || '', 'utf8');
    const p = Buffer.from(proxy.password || '', 'utf8');
    if (u.length > 255 || p.length > 255) throw new Error('Tài khoản proxy quá dài');
    socket.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]));
    const authRes = await readOnce(socket, 2);
    if (authRes[1] !== 0x00) throw new Error('Sai tên đăng nhập hoặc mật khẩu proxy SOCKS5');
  }

  const hostBuf = Buffer.from(TARGET_HOST, 'utf8');
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(443, 0);
  socket.write(
    Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf])
  );
  const connRes = await readOnce(socket, 7);
  if (connRes[1] !== 0x00) throw new Error(`Proxy SOCKS5 không kết nối được (mã ${connRes[1]})`);
  return socket;
}

function openHttpConnectTunnel(proxy: ProxyConfig): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const authHeader = proxy.username
      ? `Basic ${Buffer.from(`${proxy.username}:${proxy.password || ''}`).toString('base64')}`
      : '';
    const connectSocket = (rawSocket: net.Socket): void => {
      const req = http.request({
        createConnection: () => rawSocket,
        method: 'CONNECT',
        path: `${TARGET_HOST}:443`,
        headers: {
          Host: `${TARGET_HOST}:443`,
          ...(authHeader ? { 'Proxy-Authorization': authHeader } : {}),
        },
        timeout: TIMEOUT_MS,
      });
      req.on('connect', (res, socket) => {
        if (res.statusCode !== 200) {
          socket.destroy();
          reject(
            new Error(
              res.statusCode === 407
                ? 'Sai tên đăng nhập hoặc mật khẩu proxy'
                : `Proxy trả về mã lỗi ${res.statusCode}`
            )
          );
          return;
        }
        resolve(socket);
      });
      req.on('timeout', () => {
        req.destroy(new Error('Proxy phản hồi quá lâu'));
      });
      req.on('error', reject);
      req.end();
    };

    if (proxy.type === 'https') {
      const tlsSock = tls.connect({
        host: proxy.host,
        port: proxy.port,
        servername: proxy.host,
        rejectUnauthorized: false,
      });
      tlsSock.setTimeout(TIMEOUT_MS);
      tlsSock.once('secureConnect', () => connectSocket(tlsSock));
      tlsSock.once('error', reject);
      tlsSock.once('timeout', () => {
        tlsSock.destroy();
        reject(new Error('Proxy HTTPS phản hồi quá lâu'));
      });
    } else {
      const tcp = net.connect({ host: proxy.host, port: proxy.port });
      tcp.setTimeout(TIMEOUT_MS);
      tcp.once('connect', () => connectSocket(tcp));
      tcp.once('error', reject);
      tcp.once('timeout', () => {
        tcp.destroy();
        reject(new Error('Proxy HTTP phản hồi quá lâu'));
      });
    }
  });
}

function fetchJsonOverTunnel(tunnelSocket: net.Socket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const tlsSock = tls.connect({
      socket: tunnelSocket,
      servername: TARGET_HOST,
    });
    let done = false;
    const finish = (err?: Error, data?: Record<string, unknown>): void => {
      if (done) return;
      done = true;
      tlsSock.destroy();
      tunnelSocket.destroy();
      if (err) reject(err);
      else resolve(data || {});
    };

    tlsSock.setTimeout(TIMEOUT_MS);
    tlsSock.once('timeout', () => finish(new Error('Kiểm tra IP qua proxy bị quá thời gian')));
    tlsSock.once('error', (err) => finish(err));

    let raw = '';
    tlsSock.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8');
    });
    tlsSock.on('end', () => {
      const sep = raw.indexOf('\r\n\r\n');
      if (sep < 0) return finish(new Error('Không đọc được phản hồi từ máy kiểm tra IP'));
      const body = raw.slice(sep + 4).trim();
      try {
        // Hỗ trợ cả transfer-encoding chunked nếu có
        const jsonStart = body.indexOf('{');
        const jsonEnd = body.lastIndexOf('}');
        if (jsonStart < 0 || jsonEnd < jsonStart) {
          return finish(new Error('Phản hồi kiểm tra IP không đúng định dạng'));
        }
        finish(undefined, JSON.parse(body.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>);
      } catch {
        finish(new Error('Không phân tích được kết quả IP'));
      }
    });

    tlsSock.once('secureConnect', () => {
      tlsSock.write(
        `GET ${TARGET_PATH} HTTP/1.1\r\nHost: ${TARGET_HOST}\r\nUser-Agent: Mozilla/5.0\r\nAccept: application/json\r\nConnection: close\r\n\r\n`
      );
    });
  });
}

export async function testProxyConnection(proxy: ProxyConfig): Promise<ProxyTestResult> {
  const began = Date.now();
  const socket =
    proxy.type === 'socks5'
      ? await openSocks5Tunnel(proxy)
      : await openHttpConnectTunnel(proxy);
  const data = await fetchJsonOverTunnel(socket);
  const ip = typeof data.ip === 'string' ? data.ip : '';
  if (!ip) throw new Error('Proxy kết nối được nhưng không lấy được địa chỉ IP');
  return {
    ok: true,
    ip,
    country: typeof data.country === 'string' ? data.country : '',
    latencyMs: Math.max(1, Date.now() - began),
  };
}
