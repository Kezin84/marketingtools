import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

/** Đường nối hai chiều với trình duyệt (WebSocket), chỉ đủ dùng cho Điều khiển máy tính. */
export interface WsLink {
  send: (data: string | Buffer) => void;
  close: () => void;
  /** Còn bao nhiêu byte chưa gửi đi được */
  waiting: () => number;
  onText: (text: string) => void;
  onClose: () => void;
}

const MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_IN = 512 * 1024;
const TEXT = 1;
const BINARY = 2;
const CLOSE = 8;
const PING = 9;
const PONG = 10;

function pack(op: number, body: Buffer): Buffer {
  const n = body.length;
  const head = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10);
  head[0] = 0x80 | op;
  if (n < 126) head[1] = n;
  else if (n < 65536) {
    head[1] = 126;
    head.writeUInt16BE(n, 2);
  } else {
    head[1] = 127;
    head.writeUInt32BE(n, 6);
  }
  return Buffer.concat([head, body]);
}

/** Trả về null nếu không phải lời mời nối hợp lệ */
export function acceptWs(req: IncomingMessage, socket: Duplex, head: Buffer): WsLink | null {
  const key = req.headers['sec-websocket-key'];
  if (
    typeof key !== 'string' ||
    req.headers['sec-websocket-version'] !== '13' ||
    !/websocket/i.test(String(req.headers.upgrade))
  ) {
    socket.destroy();
    return null;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + MAGIC)
    .digest('base64');
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  (socket as Duplex & { setNoDelay?: (on: boolean) => void }).setNoDelay?.(true);

  let open = true;
  let heard = Date.now();
  let rest = head;
  let parts: Buffer[] = [];

  const link: WsLink = {
    send(data) {
      if (!open) return;
      const text = typeof data === 'string';
      socket.write(pack(text ? TEXT : BINARY, text ? Buffer.from(data) : data));
    },
    close() {
      if (!open) return;
      socket.write(pack(CLOSE, Buffer.alloc(0)));
      end();
    },
    waiting: () => socket.writableLength,
    onText: () => undefined,
    onClose: () => undefined,
  };
  function end(): void {
    if (!open) return;
    open = false;
    clearInterval(beat);
    socket.end();
    setTimeout(() => socket.destroy(), 1_000).unref();
    link.onClose();
  }
  // Mất mạng đột ngột thì không có báo đóng, nên hỏi thăm đều đặn
  const beat = setInterval(() => {
    if (Date.now() - heard > 15_000) return end();
    socket.write(pack(PING, Buffer.alloc(0)));
  }, 5_000);

  function read(chunk: Buffer): void {
    heard = Date.now();
    rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    while (open && rest.length >= 2) {
      const op = rest[0]! & 15;
      const last = Boolean(rest[0]! & 0x80);
      let n = rest[1]! & 127;
      let at = 2;
      if (n === 126) {
        if (rest.length < 4) return;
        n = rest.readUInt16BE(2);
        at = 4;
      } else if (n === 127) {
        if (rest.length < 10) return;
        if (rest.readUInt32BE(2)) return end();
        n = rest.readUInt32BE(6);
        at = 10;
      }
      if (n > MAX_IN) return end();
      // Trình duyệt luôn che nội dung, gói không che là sai chuẩn
      if (!(rest[1]! & 0x80)) return end();
      if (rest.length < at + 4 + n) return;
      const mask = rest.subarray(at, at + 4);
      const body = Buffer.from(rest.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) body[i]! ^= mask[i & 3]!;
      rest = rest.subarray(at + 4 + n);
      if (op === CLOSE) return link.close();
      if (op === PING) socket.write(pack(PONG, body));
      if (op > 2) continue;
      parts.push(body);
      if (parts.reduce((all, p) => all + p.length, 0) > MAX_IN) return end();
      if (!last) continue;
      const text = Buffer.concat(parts).toString('utf8');
      parts = [];
      link.onText(text);
    }
  }
  socket.on('data', read);
  socket.on('error', end);
  socket.on('close', end);
  if (head.length) {
    rest = Buffer.alloc(0);
    queueMicrotask(() => read(head));
  }
  return link;
}
