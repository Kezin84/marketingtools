import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';

export interface PersonalProxyConfig {
  enabled: boolean;
  type: 'http' | 'https' | 'socks5';
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export const DEFAULT_CHROME_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

export interface HttpResponseData {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  setCookies: string[];
  body: Buffer;
}

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n\0]/g, '').trim();
}

export function formatProxySummary(proxy?: PersonalProxyConfig): string {
  if (!proxy?.enabled || !proxy.host || !proxy.port) return '';
  const proto = proxy.type.toUpperCase();
  const auth = proxy.username ? ' (có auth)' : '';
  return `${proto}://${proxy.host}:${proxy.port}${auth}`;
}

/**
 * Hỗ trợ nhiều định dạng proxy phổ biến:
 * - http://user:pass@host:port | https://... | socks5://... | socks5h://...
 * - host:port:user:pass (định dạng phổ biến tại VN)
 * - user:pass@host:port
 * - host:port
 */
export function parseProxyString(
  rawInput: string,
  defaultType: 'http' | 'https' | 'socks5' = 'http'
): PersonalProxyConfig {
  const raw = sanitizeHeaderValue(rawInput);
  if (!raw) return { enabled: false, type: defaultType, host: '', port: 0 };

  let type: 'http' | 'https' | 'socks5' = defaultType;
  let rest = raw;

  const schemeMatch = rest.match(/^(https?|socks5h?):\/\/(.+)$/i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    type = scheme.startsWith('socks5') ? 'socks5' : scheme === 'https' ? 'https' : 'http';
    rest = schemeMatch[2].replace(/\/+$/, '');
  }

  let host = '';
  let portStr = '';
  let username = '';
  let password = '';

  if (rest.includes('@')) {
    const at = rest.lastIndexOf('@');
    const authPart = rest.slice(0, at);
    const hostPart = rest.slice(at + 1);
    const colonAuth = authPart.indexOf(':');
    if (colonAuth >= 0) {
      username = decodeURIComponentSafe(authPart.slice(0, colonAuth));
      password = decodeURIComponentSafe(authPart.slice(colonAuth + 1));
    } else {
      username = decodeURIComponentSafe(authPart);
    }
    const parsedHost = splitHostPort(hostPart);
    host = parsedHost.host;
    portStr = parsedHost.port;
  } else {
    // Kiểm tra host:port:user:pass hoặc host:port
    const parts = rest.split(':');
    if (parts.length === 2) {
      host = parts[0];
      portStr = parts[1];
    } else if (parts.length >= 4 && /^\d{1,5}$/.test(parts[1])) {
      host = parts[0];
      portStr = parts[1];
      username = parts[2];
      password = parts.slice(3).join(':');
    } else {
      const parsedHost = splitHostPort(rest);
      host = parsedHost.host;
      portStr = parsedHost.port;
    }
  }

  return normalizeProxyConfig({
    enabled: true,
    type,
    host,
    port: Number(portStr),
    username: username || undefined,
    password: password || undefined,
  });
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function splitHostPort(input: string): { host: string; port: string } {
  // IPv6 [::1]:8080
  const ipv6 = input.match(/^\[([^\]]+)\]:(\d{1,5})$/);
  if (ipv6) return { host: ipv6[1], port: ipv6[2] };
  const idx = input.lastIndexOf(':');
  if (idx <= 0) return { host: input, port: '' };
  return { host: input.slice(0, idx), port: input.slice(idx + 1) };
}

export function normalizeProxyConfig(input?: Partial<PersonalProxyConfig> | null): PersonalProxyConfig {
  if (!input || !input.enabled) {
    return { enabled: false, type: 'http', host: '', port: 0 };
  }
  const type =
    input.type === 'socks5' || input.type === 'https' || input.type === 'http'
      ? input.type
      : 'http';
  const host = sanitizeHeaderValue(String(input.host || ''));
  const port = Math.floor(Number(input.port || 0));
  const username = input.username ? sanitizeHeaderValue(String(input.username)).slice(0, 200) : '';
  const password = input.password ? sanitizeHeaderValue(String(input.password)).slice(0, 200) : '';

  if (!host || /\s/.test(host) || host.length > 255) {
    throw new Error('Địa chỉ máy chủ Proxy (host) không hợp lệ');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Cổng Proxy (port) phải từ 1 đến 65535');
  }

  return {
    enabled: true,
    type,
    host,
    port,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
  };
}

/**
 * Tạo bộ header trình duyệt đồng bộ Client Hints (Sec-Ch-Ua*) theo đúng User-Agent
 * để tránh dấu hiệu lệch fingerprint giữa UA và header.
 */
export function buildBrowserDocumentHeaders(
  userAgentInput = '',
  extra: Record<string, string> = {}
): Record<string, string> {
  const ua = sanitizeHeaderValue(userAgentInput) || DEFAULT_CHROME_USER_AGENT;
  const headers: Record<string, string> = {
    'User-Agent': ua,
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept-Encoding': 'gzip, deflate, br',
    'Cache-Control': 'max-age=0',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
    ...extra,
  };

  // Chỉ Chrome / Edge / Chromium mới gửi Sec-Ch-Ua* (Firefox / Safari thì không)
  const edgeMatch = ua.match(/Edg\/(\d+)/);
  const chromeMatch = ua.match(/Chrome\/(\d+)/);
  const isFirefox = /Firefox\//i.test(ua);
  const isSafariOnly = /Safari\//i.test(ua) && !chromeMatch && !edgeMatch;

  if (!isFirefox && !isSafariOnly && (chromeMatch || edgeMatch)) {
    const major = edgeMatch ? edgeMatch[1] : chromeMatch![1];
    const brand = edgeMatch ? 'Microsoft Edge' : 'Google Chrome';
    const isMobile = /Mobile|Android|iPhone|iPad/i.test(ua);
    let platform = 'Windows';
    if (/Android/i.test(ua)) platform = 'Android';
    else if (/iPhone|iPad|iOS/i.test(ua)) platform = 'iOS';
    else if (/Macintosh|Mac OS X/i.test(ua)) platform = 'macOS';
    else if (/Linux/i.test(ua)) platform = 'Linux';

    headers['Sec-Ch-Ua'] = `"Not(A:Brand";v="99", "${brand}";v="${major}", "Chromium";v="${major}"`;
    headers['Sec-Ch-Ua-Mobile'] = isMobile ? '?1' : '?0';
    headers['Sec-Ch-Ua-Platform'] = `"${platform}"`;
    headers.Dpr = isMobile ? '2' : '1';
  }

  return headers;
}

function connectRawSocket(
  host: string,
  port: number,
  useTls: boolean,
  timeoutMs: number
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err?: Error, sock?: net.Socket) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        sock?.destroy();
        reject(err);
      } else {
        resolve(sock!);
      }
    };

    const sock = useTls
      ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host })
      : net.connect({ host, port });

    const timer = setTimeout(() => {
      done(new Error(`Kết nối tới Proxy (${host}:${port}) quá thời gian chờ`), sock);
    }, timeoutMs);

    sock.once(useTls ? 'secureConnect' : 'connect', () => done(undefined, sock));
    sock.once('error', (err) =>
      done(new Error(`Không kết nối được Proxy (${host}:${port}): ${err.message}`), sock)
    );
  });
}

function readExactBytes(socket: net.Socket, count: number, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('end', onClose);
      socket.off('close', onClose);
    };

    const fail = (err: Error) => {
      cleanup();
      reject(err);
    };

    const onError = (err: Error) => fail(err);
    const onClose = () => fail(new Error('Proxy đóng kết nối đột ngột'));
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= count) {
        cleanup();
        socket.pause();
        const combined = Buffer.concat(chunks, total);
        if (total > count) {
          socket.unshift(combined.subarray(count));
        }
        resolve(combined.subarray(0, count));
      }
    };

    const timer = setTimeout(() => fail(new Error('Proxy phản hồi quá chậm')), timeoutMs);
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('end', onClose);
    socket.once('close', onClose);
    socket.resume();
  });
}

function readHttpConnectHeaders(socket: net.Socket, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('end', onClose);
      socket.off('close', onClose);
    };

    const fail = (err: Error) => {
      cleanup();
      reject(err);
    };

    const onError = (err: Error) => fail(err);
    const onClose = () => fail(new Error('HTTP Proxy đóng kết nối trước khi thiết lập tunnel'));
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total > 16_384) {
        fail(new Error('HTTP Proxy trả header quá lớn'));
        return;
      }
      const combined = Buffer.concat(chunks, total);
      const sep = combined.indexOf('\r\n\r\n');
      if (sep >= 0) {
        cleanup();
        socket.pause();
        const extra = combined.subarray(sep + 4);
        if (extra.length > 0) socket.unshift(extra);
        resolve(combined.subarray(0, sep).toString('utf8'));
      }
    };

    const timer = setTimeout(() => fail(new Error('HTTP Proxy quá thời gian phản hồi')), timeoutMs);
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('end', onClose);
    socket.once('close', onClose);
    socket.resume();
  });
}

async function openHttpProxyTunnel(
  proxy: PersonalProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs: number
): Promise<net.Socket> {
  const socket = await connectRawSocket(proxy.host, proxy.port, proxy.type === 'https', timeoutMs);
  try {
    const lines = [
      `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
      `Host: ${targetHost}:${targetPort}`,
      'Proxy-Connection: Keep-Alive',
    ];
    if (proxy.username) {
      const cred = Buffer.from(`${proxy.username}:${proxy.password || ''}`).toString('base64');
      lines.push(`Proxy-Authorization: Basic ${cred}`);
    }
    lines.push('', '');
    socket.write(lines.join('\r\n'));

    const headerText = await readHttpConnectHeaders(socket, timeoutMs);
    const statusLine = headerText.split('\r\n')[0] || '';
    const match = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/i);
    const code = match ? Number(match[1]) : 0;
    if (code === 407) {
      throw new Error('Proxy yêu cầu tài khoản/mật khẩu hoặc sai thông tin đăng nhập (HTTP 407)');
    }
    if (code < 200 || code >= 300) {
      throw new Error(`HTTP Proxy từ chối kết nối (${statusLine || 'không rõ lý do'})`);
    }
    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

async function openSocks5Tunnel(
  proxy: PersonalProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs: number
): Promise<net.Socket> {
  const socket = await connectRawSocket(proxy.host, proxy.port, false, timeoutMs);
  try {
    const hasAuth = Boolean(proxy.username);
    // 1. Greeting
    socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
    const greet = await readExactBytes(socket, 2, timeoutMs);
    if (greet[0] !== 0x05) throw new Error('Máy chủ không phải SOCKS5 hợp lệ');
    const method = greet[1];
    if (method === 0xff) {
      throw new Error('SOCKS5 Proxy từ chối phương thức xác thực (kiểm tra lại user/pass)');
    }

    // 2. Username/Password auth (RFC 1929)
    if (method === 0x02) {
      if (!proxy.username) throw new Error('SOCKS5 Proxy yêu cầu username & password');
      const uBuf = Buffer.from(proxy.username, 'utf8');
      const pBuf = Buffer.from(proxy.password || '', 'utf8');
      if (uBuf.length > 255 || pBuf.length > 255) {
        throw new Error('Username/password SOCKS5 quá dài');
      }
      socket.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
      const authReply = await readExactBytes(socket, 2, timeoutMs);
      if (authReply[1] !== 0x00) {
        throw new Error('Sai username hoặc password SOCKS5 Proxy');
      }
    } else if (method !== 0x00) {
      throw new Error(`SOCKS5 Proxy yêu cầu phương thức xác thực không hỗ trợ (${method})`);
    }

    // 3. CONNECT bằng DOMAINNAME (ATYP=0x03) để phân giải DNS ngay trên Proxy (không lộ DNS máy chủ)
    const hostBuf = Buffer.from(targetHost, 'utf8');
    if (hostBuf.length > 255) throw new Error('Tên miền đích quá dài');
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    socket.write(
      Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf])
    );

    const head = await readExactBytes(socket, 4, timeoutMs);
    if (head[0] !== 0x05) throw new Error('Phản hồi SOCKS5 không hợp lệ');
    if (head[1] !== 0x00) {
      throw new Error(`SOCKS5 Proxy không kết nối được tới đích (mã lỗi 0x${head[1].toString(16)})`);
    }

    // Đọc nốt BND.ADDR + BND.PORT
    const atyp = head[3];
    if (atyp === 0x01) {
      await readExactBytes(socket, 6, timeoutMs);
    } else if (atyp === 0x04) {
      await readExactBytes(socket, 18, timeoutMs);
    } else if (atyp === 0x03) {
      const lenBuf = await readExactBytes(socket, 1, timeoutMs);
      await readExactBytes(socket, lenBuf[0] + 2, timeoutMs);
    } else {
      throw new Error('SOCKS5 trả về kiểu địa chỉ không hợp lệ');
    }

    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

async function openProxiedSocket(
  proxy: PersonalProxyConfig,
  targetUrl: URL,
  timeoutMs: number
): Promise<net.Socket> {
  const isHttps = targetUrl.protocol === 'https:';
  const targetHost = targetUrl.hostname;
  const targetPort = Number(targetUrl.port || (isHttps ? 443 : 80));

  const tunnel =
    proxy.type === 'socks5'
      ? await openSocks5Tunnel(proxy, targetHost, targetPort, timeoutMs)
      : await openHttpProxyTunnel(proxy, targetHost, targetPort, timeoutMs);

  if (!isHttps) return tunnel;

  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      tlsSock.destroy();
      reject(new Error('Bắt tay TLS qua Proxy quá thời gian chờ'));
    }, timeoutMs);

    const tlsSock = tls.connect(
      {
        socket: tunnel,
        servername: net.isIP(targetHost) ? undefined : targetHost,
        minVersion: 'TLSv1.2',
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(tlsSock);
      }
    );

    tlsSock.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      tlsSock.destroy();
      reject(new Error(`Lỗi TLS qua Proxy: ${err.message}`));
    });
  });
}

function decodeBody(raw: Buffer, encodingHeader: string): Promise<Buffer> {
  const enc = encodingHeader.toLowerCase().trim();
  if (!enc || enc === 'identity' || raw.length === 0) return Promise.resolve(raw);
  return new Promise((resolve, reject) => {
    const cb = (err: Error | null, out: Buffer) => (err ? reject(err) : resolve(out));
    if (enc === 'gzip' || enc === 'x-gzip') zlib.gunzip(raw, cb);
    else if (enc === 'deflate') zlib.inflate(raw, cb);
    else if (enc === 'br') zlib.brotliDecompress(raw, cb);
    else resolve(raw);
  });
}

/**
 * Gửi HTTP/HTTPS request qua trực tiếp hoặc qua Proxy riêng (HTTP / HTTPS / SOCKS5).
 * Không tự động follow redirect để kiểm soát Cookie và phát hiện checkpoint/login an toàn.
 */
export async function personalHttpRequest(
  urlStr: string,
  opts: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string | Buffer;
    proxy?: PersonalProxyConfig;
    timeoutMs?: number;
    maxBytes?: number;
  } = {}
): Promise<HttpResponseData> {
  const url = new URL(urlStr);
  const isHttps = url.protocol === 'https:';
  if (!isHttps && url.protocol !== 'http:') {
    throw new Error('Giao thức URL không được hỗ trợ');
  }

  const timeoutMs = opts.timeoutMs ?? 18_000;
  const maxBytes = opts.maxBytes ?? MAX_RESPONSE_BYTES;
  const useProxy = Boolean(opts.proxy?.enabled && opts.proxy.host && opts.proxy.port);

  let preopenedSocket: net.Socket | undefined;
  if (useProxy) {
    preopenedSocket = await openProxiedSocket(opts.proxy!, url, timeoutMs);
  }

  return new Promise<HttpResponseData>((resolve, reject) => {
    let finished = false;
    const fail = (err: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      req.destroy();
      preopenedSocket?.destroy();
      reject(err);
    };

    const reqOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: opts.method || 'GET',
      headers: {
        Host: url.host,
        Connection: 'close',
        ...(opts.headers || {}),
      },
      agent: false,
      ...(preopenedSocket
        ? {
            createConnection: () => preopenedSocket!,
          }
        : {}),
    };

    const mod = isHttps ? https : http;
    const req = mod.request(reqOptions, (res) => {
      const chunks: Buffer[] = [];
      let total = 0;

      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          fail(new Error('Phản hồi từ máy chủ quá lớn'));
          return;
        }
        chunks.push(chunk);
      });

      res.on('end', () => {
        if (finished) return;
        const rawBuf = Buffer.concat(chunks, total);
        const enc = typeof res.headers['content-encoding'] === 'string' ? res.headers['content-encoding'] : '';
        decodeBody(rawBuf, enc)
          .then((body) => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            const setCookies = Array.isArray(res.headers['set-cookie'])
              ? res.headers['set-cookie']
              : res.headers['set-cookie']
                ? [res.headers['set-cookie']]
                : [];
            resolve({
              status: res.statusCode || 0,
              headers: res.headers,
              setCookies,
              body,
            });
          })
          .catch((err) => fail(err as Error));
      });

      res.on('error', (err) => fail(err));
    });

    const timer = setTimeout(() => {
      fail(new Error(useProxy ? 'Request qua Proxy quá thời gian chờ' : 'Không nhận được phản hồi kịp thời'));
    }, timeoutMs);

    req.on('error', (err) => {
      fail(
        new Error(
          useProxy ? `Lỗi gửi yêu cầu qua Proxy: ${err.message}` : `Không gọi được máy chủ: ${err.message}`
        )
      );
    });

    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

/** Kiểm tra Proxy có thông mạng không và trả về IP + quốc gia + độ trễ. */
export async function testProxyConnection(proxy: PersonalProxyConfig): Promise<{
  ip: string;
  country: string;
  isp: string;
  latencyMs: number;
}> {
  const clean = normalizeProxyConfig(proxy);
  if (!clean.enabled) throw new Error('Chưa bật hoặc chưa nhập thông tin Proxy');
  const started = Date.now();

  // Thử ipwho.is trước (có cả IP + quốc gia + nhà mạng), lỗi thì fallback ipify
  try {
    const res = await personalHttpRequest('https://ipwho.is/', {
      proxy: clean,
      timeoutMs: 12_000,
      headers: { Accept: 'application/json', 'User-Agent': DEFAULT_CHROME_USER_AGENT },
    });
    if (res.status >= 200 && res.status < 300) {
      const data = JSON.parse(res.body.toString('utf8')) as {
        success?: boolean;
        ip?: string;
        country?: string;
        country_code?: string;
        connection?: { isp?: string };
      };
      if (data.ip) {
        return {
          ip: data.ip,
          country: data.country_code ? `${data.country || ''} (${data.country_code})`.trim() : data.country || '',
          isp: data.connection?.isp || '',
          latencyMs: Date.now() - started,
        };
      }
    }
  } catch {
    // Fallback ipify
  }

  const fallback = await personalHttpRequest('https://api.ipify.org?format=json', {
    proxy: clean,
    timeoutMs: 12_000,
    headers: { Accept: 'application/json', 'User-Agent': DEFAULT_CHROME_USER_AGENT },
  });
  if (fallback.status < 200 || fallback.status >= 300) {
    throw new Error(`Proxy phản hồi lỗi HTTP ${fallback.status}`);
  }
  const data = JSON.parse(fallback.body.toString('utf8')) as { ip?: string };
  if (!data.ip) throw new Error('Không đọc được IP đầu ra của Proxy');
  return {
    ip: data.ip,
    country: '',
    isp: '',
    latencyMs: Date.now() - started,
  };
}
