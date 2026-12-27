import crypto from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import express, { Router, type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';

/**
 * Đường đưa tiếng và hình giữa trình duyệt và worker, cho nền tảng mà trình duyệt không nói chuyện
 * thẳng được (Zalo, WhatsApp). Tiếng là PCM 16 bit, 16 kHz, một kênh. Hình là H.264 Annex-B.
 * Ưu tiên WebSocket. Đường mạng không cho thì dùng một luồng tải xuống và các gói gửi lên.
 */
export const MEDIA = {
  /** Báo đường đã thông */
  hello: 0,
  audio: 1,
  /**
   * Hình đầy đủ, xem được ngay: [mốc giờ ms u32LE][hình]. Hai bit đầu của mốc giờ là số lần xoay 90 độ
   * theo chiều kim đồng hồ để hình đứng thẳng.
   */
  key: 2,
  /** Hình chỉ chứa phần thay đổi so với hình trước */
  delta: 3,
  /** Xin gửi lại hình đầy đủ */
  askKey: 4,
} as const;
export type MediaType = (typeof MEDIA)[keyof typeof MEDIA];

const KEY_WAIT_MS = 5_000;
const HELLO_EVERY_MS = 5_000;
const MAX_WAITING_SOCKETS = 8;
const MAX_PACKET = 1024 * 1024;
/** Mạng nghẽn quá mức này thì bỏ bớt, vì tiếng tới muộn cũng không nghe được nữa */
const MAX_AUDIO_QUEUE = 32_000;
const MAX_VIDEO_QUEUE = 160_000;

/** Mỗi gói: [dài u32LE, tính cả byte loại][loại][nội dung]. Nhiều gói nối liền nhau được. */
export function packMedia(type: MediaType, body: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(5 + body.length);
  out.writeUInt32LE(body.length + 1, 0);
  out[4] = type;
  out.set(body, 5);
  return out;
}

export function* unpackMedia(data: Buffer): Generator<{ type: number; body: Buffer }> {
  let at = 0;
  while (at + 5 <= data.length) {
    const size = data.readUInt32LE(at);
    if (size < 1 || at + 4 + size > data.length) return;
    yield { type: data[at + 4], body: data.subarray(at + 5, at + 4 + size) };
    at += 4 + size;
  }
}

interface Outlet {
  write: (data: Buffer) => void;
  /** Số byte còn kẹt chưa gửi đi được */
  waiting: () => number;
  close: () => void;
}

const links = new Map<string, MediaLink>();

export class MediaLink {
  /** Chỉ trang web đang cầm cuộc gọi được biết */
  readonly key = crypto.randomBytes(24).toString('base64url');
  private outlet: Outlet | null = null;
  private skipping = false;
  private hasVideo = false;
  private readonly beat: NodeJS.Timeout;

  constructor(private readonly onPacket: (type: number, body: Buffer) => void) {
    links.set(this.key, this);
    this.beat = setInterval(() => this.write(MEDIA.hello, Buffer.alloc(0)), HELLO_EVERY_MS);
  }

  /** Trang web nối lại thì đường mới thay đường cũ */
  attach(outlet: Outlet): void {
    this.outlet?.close();
    this.outlet = outlet;
    this.skipping = true;
    this.write(MEDIA.hello, Buffer.alloc(0));
  }
  detach(outlet: Outlet): void {
    if (this.outlet === outlet) this.outlet = null;
  }
  receive(data: Buffer): void {
    for (const { type, body } of unpackMedia(data)) this.onPacket(type, body);
  }

  sendAudio(pcm: Uint8Array): void {
    const room = MAX_AUDIO_QUEUE + (this.hasVideo ? MAX_VIDEO_QUEUE : 0);
    if (this.outlet && this.outlet.waiting() < room) this.write(MEDIA.audio, pcm);
  }
  /** false = vừa bỏ hình, cần xin bên kia gửi lại hình đầy đủ */
  sendVideo(isKey: boolean, ms: number, frame: Uint8Array, turn = 0): boolean {
    if (!this.outlet) return true;
    this.hasVideo = true;
    if (this.outlet.waiting() > MAX_VIDEO_QUEUE) this.skipping = true;
    else if (isKey) this.skipping = false;
    if (this.skipping) return false;
    const body = Buffer.allocUnsafe(4 + frame.length);
    body.writeUInt32LE(((ms & 0x3fffffff) | (turn << 30)) >>> 0, 0);
    body.set(frame, 4);
    this.write(isKey ? MEDIA.key : MEDIA.delta, body);
    return true;
  }
  askKey(): void {
    this.write(MEDIA.askKey, Buffer.alloc(0));
  }

  private write(type: MediaType, body: Uint8Array): void {
    this.outlet?.write(packMedia(type, body));
  }
  close(): void {
    clearInterval(this.beat);
    links.delete(this.key);
    this.outlet?.close();
    this.outlet = null;
  }
}

export const MEDIA_PATH = '/api/calls/media';

/** Trình duyệt không gửi được mã đăng nhập khi mở WebSocket, nên chìa khóa nằm trong tin đầu tiên */
function serveSocket(ws: WebSocket): void {
  let link: MediaLink | null = null;
  const outlet: Outlet = {
    write: (data) => ws.readyState === ws.OPEN && ws.send(data),
    waiting: () => ws.bufferedAmount,
    close: () => ws.close(),
  };
  const late = setTimeout(() => ws.terminate(), KEY_WAIT_MS);
  ws.on('message', (data: Buffer, isBinary: boolean) => {
    if (link) {
      if (isBinary) link.receive(data);
      return;
    }
    clearTimeout(late);
    link = links.get(isBinary ? '' : data.toString('utf8')) || null;
    if (link) link.attach(outlet);
    else ws.close(4001, 'Cuộc gọi đã kết thúc');
  });
  ws.on('close', () => {
    clearTimeout(late);
    link?.detach(outlet);
  });
  ws.on('error', () => ws.terminate());
}

export function serveMediaSockets(server: Server): void {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PACKET,
    perMessageDeflate: false,
  });
  wss.on('connection', serveSocket);
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url || '').split('?')[0];
    if (path !== MEDIA_PATH || wss.clients.size >= MAX_WAITING_SOCKETS + links.size) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
}

function linkOf(req: Request, res: Response): MediaLink | null {
  const link = links.get(String(req.headers['x-call-key'] || '')) || null;
  if (!link) res.status(410).json({ error: 'Cuộc gọi đã kết thúc' });
  return link;
}

/** Đường dự phòng khi không mở được WebSocket */
export function createMediaRouter(): Router {
  const router = Router();
  router.get('/', (req, res) => {
    const link = linkOf(req, res);
    if (!link) return;
    // Kiểu nội dung này được Cloudflare Tunnel chuyển đi ngay, không gom lại
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.socket?.setNoDelay(true);
    const outlet: Outlet = {
      write: (data) => void res.write(data),
      waiting: () => res.writableLength,
      close: () => res.end(),
    };
    res.on('close', () => link.detach(outlet));
    link.attach(outlet);
  });
  router.post('/', express.raw({ type: '*/*', limit: MAX_PACKET }), (req, res) => {
    const link = linkOf(req, res);
    if (!link) return;
    if (Buffer.isBuffer(req.body)) link.receive(req.body);
    res.status(204).end();
  });
  return router;
}
