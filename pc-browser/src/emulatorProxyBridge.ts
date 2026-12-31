import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import type { ProxyConfig } from './types.js';

/**
 * Cầu nối Proxy cục bộ cho giả lập Android (LDPlayer).
 * Android `settings put global http_proxy` không hỗ trợ mật khẩu và SOCKS5;
 * cầu nối này mở 1 cổng HTTP cục bộ không cần mật khẩu (chỉ chấp nhận kết nối từ mạng nội bộ/VirtualBox)
 * rồi chuyển tiếp mọi kết nối HTTP và HTTPS CONNECT qua proxy gốc (HTTP / HTTPS / SOCKS5 có hoặc không có user/pass).
 */

interface ActiveBridge {
  server: http.Server;
  port: number;
  proxyKey: string;
  sockets: Set<net.Socket>;
}

const bridges = new Map<string, ActiveBridge>();
/** Các lệnh mở/đóng cùng một cầu nối phải chạy lần lượt để không mở thừa cổng */
const bridgeChains = new Map<string, Promise<unknown>>();
const CONNECT_TIMEOUT_MS = 18_000;

/** Chỉ cho phép kết nối từ chính máy tính hoặc dải mạng riêng của VirtualBox / LAN */
export function isLocalOrPrivateAddress(rawAddr?: string): boolean {
  if (!rawAddr) return false;
  const addr = rawAddr.replace(/^::ffff:/i, '');
  if (addr === '127.0.0.1' || addr === '::1') return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(addr);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10) return true; // 10.0.0.0/8 (gồm cả 10.0.2.x của LDPlayer NAT)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  return false;
}

function proxySignature(p: ProxyConfig): string {
  return `${p.type}|${p.host}|${p.port}|${p.username || ''}|${p.password || ''}`;
}

/** Đọc đúng số byte cần, phần dư trả lại luồng để bước sau đọc tiếp */
function readExactBytes(socket: net.Socket, minBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (socket.destroyed) {
      reject(new Error('Proxy đóng kết nối sớm'));
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const onData = (chunk: Buffer): void => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= minBytes) {
        cleanup();
        const all = Buffer.concat(chunks);
        socket.pause();
        if (all.length > minBytes) socket.unshift(all.subarray(minBytes));
        resolve(all.subarray(0, minBytes));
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
    socket.resume();
  });
}

async function openSocks5Target(
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number
): Promise<net.Socket> {
  const socket = net.connect({ host: proxy.host, port: proxy.port });
  // Luôn có người nghe lỗi, nếu không một lần rớt mạng sẽ làm tắt cả Trạm PC
  socket.on('error', () => undefined);
  const onTimeout = (): void => {
    socket.destroy(new Error('Proxy SOCKS5 phản hồi quá lâu'));
  };
  socket.setTimeout(CONNECT_TIMEOUT_MS);
  socket.on('timeout', onTimeout);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('error', reject);
    });
    await socks5Handshake(socket, proxy, targetHost, targetPort);
  } catch (err) {
    socket.destroy();
    throw err;
  }
  socket.setTimeout(0);
  socket.off('timeout', onTimeout);
  if (socket.readableLength === 0) socket.resume();
  return socket;
}

async function socks5Handshake(
  socket: net.Socket,
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number
): Promise<void> {
  const hasAuth = Boolean(proxy.username);
  socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
  const greeting = await readExactBytes(socket, 2);
  if (greeting[0] !== 0x05) {
    throw new Error('Không phải máy chủ SOCKS5');
  }
  const method = greeting[1];
  if (method === 0xff) {
    throw new Error('Proxy SOCKS5 từ chối phương thức xác thực');
  }
  if (method === 0x02) {
    const u = Buffer.from(proxy.username || '', 'utf8');
    const p = Buffer.from(proxy.password || '', 'utf8');
    if (u.length > 255 || p.length > 255) throw new Error('Tài khoản proxy quá dài');
    socket.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]));
    const authRes = await readExactBytes(socket, 2);
    if (authRes[1] !== 0x00) {
      throw new Error('Sai tài khoản/mật khẩu proxy SOCKS5');
    }
  }

  const hostBuf = Buffer.from(targetHost, 'utf8');
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(targetPort, 0);
  socket.write(
    Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf])
  );
  const resp = await readExactBytes(socket, 4);
  if (resp[1] !== 0x00) {
    throw new Error(`Proxy SOCKS5 không nối được đích (mã ${resp[1]})`);
  }
  // Đọc nốt địa chỉ bind còn lại của gói phản hồi SOCKS5 (tránh lẫn byte vào luồng TLS)
  let tail = 4 + 2;
  if (resp[3] === 0x04) tail = 16 + 2;
  else if (resp[3] === 0x03) tail = (await readExactBytes(socket, 1))[0]! + 2;
  await readExactBytes(socket, tail);
}

function openHttpConnectTarget(
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const authHeader = proxy.username
      ? `Basic ${Buffer.from(`${proxy.username}:${proxy.password || ''}`).toString('base64')}`
      : '';
    const attachConnect = (rawSocket: net.Socket): void => {
      const req = http.request({
        createConnection: () => rawSocket,
        method: 'CONNECT',
        path: `${targetHost}:${targetPort}`,
        headers: {
          Host: `${targetHost}:${targetPort}`,
          ...(authHeader ? { 'Proxy-Authorization': authHeader } : {}),
        },
        timeout: CONNECT_TIMEOUT_MS,
      });
      req.on('connect', (res, upstreamSocket) => {
        if (res.statusCode !== 200) {
          upstreamSocket.destroy();
          reject(new Error(`Proxy trả lỗi ${res.statusCode}`));
          return;
        }
        upstreamSocket.setTimeout(0);
        resolve(upstreamSocket);
      });
      req.on('timeout', () => req.destroy(new Error('Proxy phản hồi quá lâu')));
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
      tlsSock.setTimeout(CONNECT_TIMEOUT_MS);
      tlsSock.once('secureConnect', () => attachConnect(tlsSock));
      tlsSock.once('error', reject);
      tlsSock.once('timeout', () => {
        tlsSock.destroy();
        reject(new Error('Proxy HTTPS phản hồi quá lâu'));
      });
    } else {
      const tcp = net.connect({ host: proxy.host, port: proxy.port });
      tcp.setTimeout(CONNECT_TIMEOUT_MS);
      tcp.once('connect', () => attachConnect(tcp));
      tcp.once('error', reject);
      tcp.once('timeout', () => {
        tcp.destroy();
        reject(new Error('Proxy HTTP phản hồi quá lâu'));
      });
    }
  });
}

function openUpstreamTunnel(
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number
): Promise<net.Socket> {
  return proxy.type === 'socks5'
    ? openSocks5Target(proxy, targetHost, targetPort)
    : openHttpConnectTarget(proxy, targetHost, targetPort);
}

function parseAuthority(raw: string): { host: string; port: number } | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.startsWith('[')) {
    const end = s.indexOf(']');
    if (end < 0) return null;
    const host = s.slice(1, end);
    const port = Number(s.slice(end + 2)) || 443;
    return { host, port };
  }
  const idx = s.lastIndexOf(':');
  if (idx <= 0) return { host: s, port: 443 };
  const host = s.slice(0, idx);
  const port = Number(s.slice(idx + 1)) || 443;
  return host ? { host, port } : null;
}

function runInChain<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const next = (bridgeChains.get(id) || Promise.resolve()).then(fn, fn);
  bridgeChains.set(
    id,
    next.catch(() => undefined)
  );
  return next;
}

const emulatorKey = (index: number): string => `emu:${index}`;
const browserKey = (profileId: string): string => `web:${profileId}`;

/**
 * Mở (hoặc dùng lại) cầu nối Proxy cục bộ cho máy ảo chỉ số `index`.
 * Trả về cổng cục bộ trên Windows mà giả lập Android có thể gọi qua `10.0.2.2:<port>`.
 */
export async function ensureEmulatorProxyBridge(
  index: number,
  proxy: ProxyConfig
): Promise<{ port: number; androidHost: string }> {
  const port = await ensureBridge(emulatorKey(index), proxy, '0.0.0.0');
  return { port, androidHost: '10.0.2.2' };
}

/**
 * Cầu nối cho trình duyệt ảo: Firefox không nhận SOCKS5 có mật khẩu,
 * nên trình duyệt gọi vào cổng HTTP trên chính máy này rồi cầu nối lo phần mật khẩu.
 */
export function ensureBrowserProxyBridge(profileId: string, proxy: ProxyConfig): Promise<number> {
  return ensureBridge(browserKey(profileId), proxy, '127.0.0.1');
}

export function stopBrowserProxyBridge(profileId: string): Promise<void> {
  return stopBridge(browserKey(profileId));
}

function ensureBridge(id: string, proxy: ProxyConfig, bindHost: string): Promise<number> {
  return runInChain(id, () => openBridge(id, proxy, bindHost));
}

async function openBridge(id: string, proxy: ProxyConfig, bindHost: string): Promise<number> {
  const key = proxySignature(proxy);
  const existing = bridges.get(id);
  if (existing && existing.proxyKey === key) return existing.port;
  if (existing) await closeBridge(id);

  const sockets = new Set<net.Socket>();
  const authHeader = proxy.username
    ? `Basic ${Buffer.from(`${proxy.username}:${proxy.password || ''}`).toString('base64')}`
    : '';

  const server = http.createServer((clientReq, clientRes) => {
    if (!isLocalOrPrivateAddress(clientReq.socket.remoteAddress)) {
      clientRes.writeHead(403);
      clientRes.end('Forbidden');
      return;
    }

    const rawUrl = clientReq.url || '';
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl.startsWith('http') ? rawUrl : `http://${clientReq.headers.host || ''}${rawUrl}`);
    } catch {
      clientRes.writeHead(400);
      clientRes.end('Bad Request');
      return;
    }

    const headers: http.OutgoingHttpHeaders = { ...clientReq.headers };
    delete headers['proxy-connection'];
    delete headers['proxy-authorization'];

    // Nếu upstream là HTTP/HTTPS proxy thì chuyển thẳng request HTTP qua upstream
    if (proxy.type === 'http' || proxy.type === 'https') {
      if (authHeader) headers['proxy-authorization'] = authHeader;
      const makeReq = (rawSocket: net.Socket): void => {
        const upReq = http.request(
          {
            createConnection: () => rawSocket,
            method: clientReq.method,
            path: parsedUrl.href,
            headers,
            timeout: CONNECT_TIMEOUT_MS,
          },
          (upRes) => {
            clientRes.writeHead(upRes.statusCode || 502, upRes.headers);
            upRes.pipe(clientRes);
          }
        );
        upReq.on('error', () => {
          if (!clientRes.headersSent) clientRes.writeHead(502);
          clientRes.end('Bad Gateway');
        });
        clientReq.pipe(upReq);
      };

      if (proxy.type === 'https') {
        const tlsSock = tls.connect({
          host: proxy.host,
          port: proxy.port,
          servername: proxy.host,
          rejectUnauthorized: false,
        });
        tlsSock.once('secureConnect', () => makeReq(tlsSock));
        tlsSock.once('error', () => {
          if (!clientRes.headersSent) clientRes.writeHead(502);
          clientRes.end('Bad Gateway');
        });
      } else {
        const tcp = net.connect({ host: proxy.host, port: proxy.port });
        tcp.once('connect', () => makeReq(tcp));
        tcp.once('error', () => {
          if (!clientRes.headersSent) clientRes.writeHead(502);
          clientRes.end('Bad Gateway');
        });
      }
      return;
    }

    // Nếu upstream là SOCKS5: mở đường hầm SOCKS5 tới host:port đích rồi gửi HTTP request qua đó
    const targetPort = Number(parsedUrl.port) || 80;
    void openSocks5Target(proxy, parsedUrl.hostname, targetPort)
      .then((tunnel) => {
        const upReq = http.request(
          {
            createConnection: () => tunnel,
            method: clientReq.method,
            path: `${parsedUrl.pathname}${parsedUrl.search}`,
            headers: { ...headers, host: parsedUrl.host },
            timeout: CONNECT_TIMEOUT_MS,
          },
          (upRes) => {
            clientRes.writeHead(upRes.statusCode || 502, upRes.headers);
            upRes.pipe(clientRes);
          }
        );
        upReq.on('error', () => {
          if (!clientRes.headersSent) clientRes.writeHead(502);
          clientRes.end('Bad Gateway');
        });
        clientReq.pipe(upReq);
      })
      .catch(() => {
        if (!clientRes.headersSent) clientRes.writeHead(502);
        clientRes.end('Bad Gateway');
      });
  });

  server.on('connection', (sock) => {
    if (!isLocalOrPrivateAddress(sock.remoteAddress)) {
      sock.destroy();
      return;
    }
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
  });

  server.on('clientError', (_err, sock) => sock.destroy());

  server.on('connect', (req, clientSocket, head) => {
    const sock = clientSocket as net.Socket;
    // App trong máy ảo có thể ngắt bất cứ lúc nào, kể cả khi đang chờ proxy trả lời
    sock.on('error', () => sock.destroy());
    if (!isLocalOrPrivateAddress(sock.remoteAddress)) {
      sock.destroy();
      return;
    }
    const target = parseAuthority(req.url || '');
    if (!target) {
      sock.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      sock.destroy();
      return;
    }

    void openUpstreamTunnel(proxy, target.host, target.port)
      .then((upstream) => {
        upstream.on('error', () => upstream.destroy());
        if (sock.destroyed) {
          upstream.destroy();
          return;
        }
        sockets.add(upstream);
        upstream.on('close', () => {
          sockets.delete(upstream);
          // Đóng bình thường thì pipe đã gọi end(), để nó gửi nốt phần còn lại
          if (!sock.writableEnded) sock.destroy();
        });
        sock.on('close', () => upstream.destroy());
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length > 0) upstream.write(head);
        upstream.pipe(sock);
        sock.pipe(upstream);
      })
      .catch(() => {
        try {
          sock.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        } catch {
          // ignore
        }
        sock.destroy();
      });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, bindHost, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) {
    server.close();
    throw new Error('Không mở được cổng cầu nối proxy cục bộ');
  }

  server.on('error', () => undefined);
  bridges.set(id, { server, port, proxyKey: key, sockets });
  return port;
}

export function getEmulatorProxyBridgePort(index: number): number {
  return bridges.get(emulatorKey(index))?.port || 0;
}

export function stopEmulatorProxyBridge(index: number): Promise<void> {
  return stopBridge(emulatorKey(index));
}

function stopBridge(id: string): Promise<void> {
  return runInChain(id, () => closeBridge(id));
}

async function closeBridge(id: string): Promise<void> {
  const b = bridges.get(id);
  if (!b) return;
  bridges.delete(id);
  for (const s of b.sockets) {
    try {
      s.destroy();
    } catch {
      // ignore
    }
  }
  await new Promise<void>((resolve) => {
    b.server.close(() => resolve());
  });
}

export async function stopAllEmulatorProxyBridges(): Promise<void> {
  const ids = [...bridges.keys()].filter((id) => id.startsWith('emu:'));
  await Promise.allSettled(ids.map((id) => stopBridge(id)));
}
