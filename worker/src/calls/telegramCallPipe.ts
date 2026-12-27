import crypto from 'node:crypto';

/**
 * Tin bắt tay của cuộc gọi Telegram đi qua máy chủ có thể rơi hoặc lộn thứ tự. Ứng dụng Telegram bọc
 * chúng bằng giao thức SCTP (RFC 9260) để gửi lại cho đủ. Đây là phần tối thiểu của giao thức đó:
 * một luồng, mỗi tin một gói, chưa được xác nhận thì gửi lại.
 */
const PORT = 5000;
const HEADER = 12;
const PAYLOAD_TYPE = 53;
const WINDOW = 5 * 1024 * 1024;
const MAX_WAITING = 256;
/** Gói gửi lại không dài hơn mức này, trừ khi riêng một tin đã dài hơn */
const RESEND_BYTES = 1191;
const MAX_MESSAGE = 128 * 1024;
const MAX_GAP = 1024;

enum Chunk {
  Data = 0,
  Init = 1,
  InitAck = 2,
  Sack = 3,
  Ping = 4,
  Pong = 5,
  Abort = 6,
  CookieEcho = 10,
  CookieAck = 11,
}
const COOKIE_PARAM = 7;
const FIRST = 2;
const LAST = 1;

const CRC_TABLE = Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1;
  return c >>> 0;
});
/** Mã kiểm của gói, tính như thể bốn byte chứa mã kiểm đang là 0 */
function checksum(packet: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < packet.length; i++) {
    const byte = i >= 8 && i < HEADER ? 0 : packet[i];
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return ~c >>> 0;
}

const pad = (n: number): number => (n + 3) & ~3;
const randomU32 = (): number => crypto.randomBytes(4).readUInt32BE(0);
const next = (n: number): number => (n + 1) >>> 0;
/** a đứng sau b bao nhiêu, số quay vòng ở 2^32 nên hơn nửa vòng là đứng trước */
const ahead = (a: number, b: number): number => (a - b) >>> 0;

function block(type: number, body: Buffer): Buffer {
  const out = Buffer.alloc(pad(4 + body.length));
  out.writeUInt16BE(type, 0);
  out.writeUInt16BE(4 + body.length, 2);
  body.copy(out, 4);
  return out;
}
const chunk = (type: Chunk, body: Buffer, flags = 0): Buffer => block((type << 8) | flags, body);

function* blocks(raw: Buffer): Generator<{ type: number; body: Buffer }> {
  for (let at = 0; at + 4 <= raw.length;) {
    const size = raw.readUInt16BE(at + 2);
    if (size < 4 || at + size > raw.length) return;
    yield { type: raw.readUInt16BE(at), body: raw.subarray(at + 4, at + size) };
    at += pad(size);
  }
}

function initBody(tag: number, tsn: number): Buffer {
  const b = Buffer.alloc(16);
  b.writeUInt32BE(tag, 0);
  b.writeUInt32BE(WINDOW, 4);
  b.writeUInt32BE(0xffffffff, 8);
  b.writeUInt32BE(tsn, 12);
  return b;
}

export const isPipePacket = (p: Buffer): boolean =>
  p.length >= HEADER && p.readUInt16BE(0) === PORT && p.readUInt16BE(2) === PORT;

export interface PipeTiming {
  init: number;
  cookie: number;
  max: number;
}
const DEFAULT_TIMING: PipeTiming = { init: 400, cookie: 400, max: 750 };
const RESEND_MS = 500;

interface PipeOptions {
  /** Bên gọi đi là bên mở kênh */
  opens: boolean;
  send: (packet: Buffer) => void;
  onMessage: (data: Buffer) => void;
  timing?: Partial<PipeTiming>;
}

export class CallPipe {
  private phase: 'closed' | 'hello' | 'cookie' | 'open' = 'closed';
  private opens: boolean;
  private readonly timing: PipeTiming;
  private myTag = randomU32();
  private myTsn = randomU32();
  private order = 0;
  private theirTag = 0;
  private theirTsn = 0;
  /** Vé mình phát cho bên kia: họ trả lại đúng vé thì mới coi là đã mở */
  private issued: { cookie: Buffer; tag: number; tsn: number } | null = null;
  private waiting: Buffer[] = [];
  private unconfirmed: Array<{ tsn: number; data: Buffer; chunk: Buffer }> = [];
  private early = new Map<number, { flags: number; data: Buffer }>();
  private parts: Buffer[] | null = null;
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(private readonly opt: PipeOptions) {
    this.opens = opt.opens;
    this.timing = { ...DEFAULT_TIMING, ...opt.timing };
  }

  close(): void {
    this.closed = true;
    this.stopRepeat();
    this.waiting = [];
    this.unconfirmed = [];
    this.early.clear();
  }

  send(data: Buffer): void {
    if (this.closed) return;
    if (this.phase === 'open') return this.sendData(data);
    if (this.waiting.length >= MAX_WAITING) return;
    this.waiting.push(data);
    if (this.opens && this.phase === 'closed') this.sayHello();
  }

  receive(packet: Buffer): void {
    if (this.closed || !isPipePacket(packet)) return;
    if (packet.readUInt32LE(8) !== checksum(packet)) return;
    const tag = packet.readUInt32BE(4);
    for (const { type: raw, body } of blocks(packet.subarray(HEADER))) {
      const type = raw >> 8;
      if (tag !== (type === Chunk.Init ? 0 : this.myTag)) continue;
      this.onChunk(type, raw & 0xff, body);
      if (this.closed) return;
    }
  }

  private onChunk(type: number, flags: number, body: Buffer): void {
    switch (type) {
      case Chunk.Init:
        if (body.length >= 16) this.onHello(body);
        break;
      case Chunk.InitAck:
        if (this.phase === 'hello' && body.length >= 16) this.onHelloBack(body);
        break;
      case Chunk.CookieEcho:
        this.onCookie(body);
        break;
      case Chunk.CookieAck:
        if (this.phase === 'cookie') this.open();
        break;
      case Chunk.Data:
        // Bên kia đã gửi dữ liệu nghĩa là họ nhận được vé, chỉ là câu trả lời bị rơi
        if (this.phase === 'cookie') this.open();
        if (this.phase === 'open' && body.length >= 12) this.onData(flags, body);
        break;
      case Chunk.Sack:
        if (this.phase === 'cookie') this.open();
        if (body.length >= 12) this.onConfirm(body.readUInt32BE(0));
        break;
      case Chunk.Ping:
        if (this.theirTag) this.emit(this.theirTag, chunk(Chunk.Pong, body));
        break;
      case Chunk.Abort:
        this.restart();
        break;
    }
  }

  private emit(tag: number, ...chunks: Buffer[]): Buffer {
    const packet = Buffer.concat([Buffer.alloc(HEADER), ...chunks]);
    packet.writeUInt16BE(PORT, 0);
    packet.writeUInt16BE(PORT, 2);
    packet.writeUInt32BE(tag, 4);
    packet.writeUInt32LE(checksum(packet), 8);
    this.opt.send(packet);
    return packet;
  }

  /** Lặp lại một việc, mỗi lần chờ lâu gấp đôi nhưng không quá mức cho phép */
  private repeat(first: number, again: () => void): void {
    this.stopRepeat();
    let wait = Math.min(first, this.timing.max);
    const tick = (): void => {
      wait = Math.min(wait * 2, this.timing.max);
      this.timer = setTimeout(tick, wait);
      again();
    };
    this.timer = setTimeout(tick, wait);
  }
  private stopRepeat(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private sayHello(): void {
    this.phase = 'hello';
    const packet = this.emit(0, chunk(Chunk.Init, initBody(this.myTag, this.myTsn)));
    this.repeat(this.timing.init, () => this.opt.send(packet));
  }

  private onHello(body: Buffer): void {
    const tag = body.readUInt32BE(0);
    if (this.issued?.tag !== tag) {
      this.issued = { cookie: crypto.randomBytes(16), tag, tsn: body.readUInt32BE(12) };
    }
    this.emit(
      tag,
      chunk(
        Chunk.InitAck,
        Buffer.concat([initBody(this.myTag, this.myTsn), block(COOKIE_PARAM, this.issued.cookie)])
      )
    );
  }

  private onHelloBack(body: Buffer): void {
    const cookie = [...blocks(body.subarray(16))].find((b) => b.type === COOKIE_PARAM)?.body;
    if (!cookie) return;
    this.theirTag = body.readUInt32BE(0);
    this.theirTsn = body.readUInt32BE(12);
    this.phase = 'cookie';
    const packet = this.emit(this.theirTag, chunk(Chunk.CookieEcho, Buffer.from(cookie)));
    this.repeat(this.timing.cookie, () => this.opt.send(packet));
  }

  private onCookie(cookie: Buffer): void {
    const { issued } = this;
    if (!issued?.cookie.equals(cookie)) return;
    const again = this.phase === 'open' && this.theirTag === issued.tag;
    if (!again) {
      // Bên kia mở kênh mới: những gì họ chưa xác nhận phải gửi lại từ đầu
      this.requeue();
      this.theirTag = issued.tag;
      this.theirTsn = issued.tsn;
      this.order = 0;
      this.forgetIncoming();
    }
    this.emit(this.theirTag, chunk(Chunk.CookieAck, Buffer.alloc(0)));
    if (!again) this.open();
  }

  private open(): void {
    this.phase = 'open';
    this.stopRepeat();
    for (const data of this.waiting.splice(0)) this.sendData(data);
  }

  private requeue(): void {
    this.stopRepeat();
    this.waiting.unshift(...this.unconfirmed.splice(0).map((u) => u.data));
  }
  private forgetIncoming(): void {
    this.early.clear();
    this.parts = null;
  }

  private restart(): void {
    this.requeue();
    this.forgetIncoming();
    this.phase = 'closed';
    this.myTag = randomU32();
    this.myTsn = randomU32();
    this.order = 0;
    this.theirTag = 0;
    this.issued = null;
    // Bên kia đã bỏ kênh cũ nên sẽ không tự mở lại
    this.opens = true;
    if (this.waiting.length) this.sayHello();
  }

  private sendData(data: Buffer): void {
    const head = Buffer.alloc(12);
    head.writeUInt32BE(this.myTsn, 0);
    head.writeUInt16BE(this.order, 6);
    head.writeUInt32BE(PAYLOAD_TYPE, 8);
    const part = chunk(Chunk.Data, Buffer.concat([head, data]), FIRST | LAST);
    this.unconfirmed.push({ tsn: this.myTsn, data, chunk: part });
    this.myTsn = next(this.myTsn);
    this.order = (this.order + 1) & 0xffff;
    this.emit(this.theirTag, part);
    if (!this.timer) this.repeat(RESEND_MS, () => this.resend());
  }

  private resend(): void {
    const parts: Buffer[] = [];
    let size = HEADER;
    for (const u of this.unconfirmed) {
      size += u.chunk.length;
      if (parts.length && size > RESEND_BYTES) break;
      parts.push(u.chunk);
    }
    if (parts.length) this.emit(this.theirTag, ...parts);
  }

  private onConfirm(tsn: number): void {
    const first = this.unconfirmed[0];
    if (!first) return;
    const count = ahead(tsn, first.tsn) + 1;
    if (count > this.unconfirmed.length) return;
    this.unconfirmed.splice(0, count);
    this.stopRepeat();
    if (this.unconfirmed.length) this.repeat(RESEND_MS, () => this.resend());
  }

  private onData(flags: number, body: Buffer): void {
    const tsn = body.readUInt32BE(0);
    const gap = ahead(tsn, this.theirTsn);
    if (gap < MAX_GAP && this.early.size < MAX_WAITING && !this.early.has(tsn)) {
      this.early.set(tsn, { flags, data: Buffer.from(body.subarray(12)) });
    }
    const ready: Buffer[] = [];
    for (let got = this.early.get(this.theirTsn); got; got = this.early.get(this.theirTsn)) {
      this.early.delete(this.theirTsn);
      this.theirTsn = next(this.theirTsn);
      const whole = this.join(got.flags, got.data);
      if (whole) ready.push(whole);
    }
    const sack = Buffer.alloc(12);
    sack.writeUInt32BE((this.theirTsn - 1) >>> 0, 0);
    sack.writeUInt32BE(WINDOW, 4);
    this.emit(this.theirTag, chunk(Chunk.Sack, sack));
    for (const data of ready) this.opt.onMessage(data);
  }

  /** Tin dài bị cắt thành nhiều mảnh thì ghép lại */
  private join(flags: number, data: Buffer): Buffer | null {
    if (flags & FIRST) this.parts = [];
    if (!this.parts) return null;
    this.parts.push(data);
    if (this.parts.reduce((n, p) => n + p.length, 0) > MAX_MESSAGE) this.parts = null;
    if (!this.parts || !(flags & LAST)) return null;
    const whole = Buffer.concat(this.parts);
    this.parts = null;
    return whole;
  }
}
