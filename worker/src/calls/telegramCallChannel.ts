import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { CallPipe, isPipePacket, type PipeTiming } from './telegramCallPipe';
import { sha256 } from './telegramCallKey';

/** Mã hóa tin bắt tay bằng khóa của cuộc gọi, rồi đưa qua kênh gửi lại (nếu Telegram bật) */
const MAX_JSON = 2 * 1024 * 1024;
const MAX_PACKET = 1024 * 1024;
const REMEMBERED = 64;

interface ChannelOptions {
  key: Buffer;
  out: boolean;
  reliable: boolean;
  timing?: Partial<PipeTiming>;
  send: (packet: Buffer) => void;
  onMessage: (message: unknown) => void;
}

export class CallChannel {
  private readonly pipe: CallPipe | null;
  private sent = 0;
  private newest = 0;
  private seen = new Set<number>();

  constructor(private readonly opt: ChannelOptions) {
    this.pipe = opt.reliable
      ? new CallPipe({
          opens: opt.out,
          send: opt.send,
          timing: opt.timing,
          onMessage: (data) => this.open(data),
        })
      : null;
  }

  close(): void {
    this.pipe?.close();
  }

  send(message: unknown): void {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(++this.sent);
    const plain = Buffer.concat([head, zlib.gzipSync(JSON.stringify(message))]);
    const msgKey = this.msgKey(plain, true);
    const sealed = Buffer.concat([msgKey, this.crypt(msgKey, plain, true)]);
    if (this.pipe) this.pipe.send(sealed);
    else this.opt.send(sealed);
  }

  receive(packet: Buffer): void {
    if (packet.length > MAX_PACKET) return;
    if (this.pipe && isPipePacket(packet)) this.pipe.receive(packet);
    else this.open(packet);
  }

  private open(sealed: Buffer): void {
    if (sealed.length < 21) return;
    const msgKey = sealed.subarray(0, 16);
    const plain = this.crypt(msgKey, sealed.subarray(16), false);
    if (!crypto.timingSafeEqual(msgKey, this.msgKey(plain, false))) return;
    if (!this.isNew(plain.readUInt32BE(0))) return;
    try {
      const body = plain.subarray(4);
      const text =
        body[0] === 0x1f && body[1] === 0x8b
          ? zlib.gunzipSync(body, { maxOutputLength: MAX_JSON })
          : body;
      this.opt.onMessage(JSON.parse(text.toString('utf8')));
    } catch {
      // Tin hỏng thì bỏ, bên kia gửi lại hoặc cuộc gọi tự hết giờ
    }
  }

  /** Mỗi số thứ tự chỉ nhận một lần, chống người khác gửi lại tin cũ */
  private isNew(seq: number): boolean {
    if (!seq || seq <= this.newest - REMEMBERED || this.seen.has(seq)) return false;
    this.seen.add(seq);
    this.newest = Math.max(this.newest, seq);
    for (const s of this.seen) if (s <= this.newest - REMEMBERED) this.seen.delete(s);
    return true;
  }

  /** Hai chiều dùng hai đoạn khác nhau của khóa */
  private side(mine: boolean): number {
    return 128 + (this.opt.out === mine ? 0 : 8);
  }
  private msgKey(plain: Buffer, mine: boolean): Buffer {
    const at = 88 + this.side(mine);
    return sha256(this.opt.key.subarray(at, at + 32), plain).subarray(8, 24);
  }
  private crypt(msgKey: Buffer, data: Buffer, mine: boolean): Buffer {
    const { key } = this.opt;
    const x = this.side(mine);
    const a = sha256(msgKey, key.subarray(x, x + 36));
    const b = sha256(key.subarray(x + 40, x + 76), msgKey);
    const aesKey = Buffer.concat([a.subarray(0, 8), b.subarray(8, 24), a.subarray(24, 32)]);
    const iv = Buffer.concat([b.subarray(0, 4), a.subarray(8, 16), b.subarray(24, 28)]);
    return crypto.createCipheriv('aes-256-ctr', aesKey, iv).update(data);
  }
}
