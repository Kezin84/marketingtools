import crypto from 'node:crypto';

/** Gói tiếng, hình RTP và gói báo tình trạng RTCP (RFC 3550, RFC 4585) */
export interface RtpPacket {
  marker: boolean;
  payloadType: number;
  seq: number;
  ts: number;
  ssrc: number;
  payload: Buffer;
}

/** Phần đầu gói tính cả phần mở rộng, 0 = không phải gói RTP */
export function rtpHeaderSize(p: Buffer): number {
  if (p.length < 12 || p[0] >> 6 !== 2) return 0;
  let size = 12 + (p[0] & 0x0f) * 4;
  if (p[0] & 0x10) {
    if (p.length < size + 4) return 0;
    size += 4 + p.readUInt16BE(size + 2) * 4;
  }
  return size <= p.length ? size : 0;
}

export function readRtp(p: Buffer): RtpPacket | null {
  const head = rtpHeaderSize(p);
  if (!head) return null;
  const pad = p[0] & 0x20 ? p[p.length - 1] : 0;
  if (head + pad > p.length) return null;
  return {
    marker: (p[1] & 0x80) !== 0,
    payloadType: p[1] & 0x7f,
    seq: p.readUInt16BE(2),
    ts: p.readUInt32BE(4),
    ssrc: p.readUInt32BE(8),
    payload: p.subarray(head, p.length - pad),
  };
}

export function writeRtp(p: RtpPacket): Buffer {
  const out = Buffer.allocUnsafe(12 + p.payload.length);
  out[0] = 0x80;
  out[1] = (p.marker ? 0x80 : 0) | p.payloadType;
  out.writeUInt16BE(p.seq & 0xffff, 2);
  out.writeUInt32BE(p.ts >>> 0, 4);
  out.writeUInt32BE(p.ssrc >>> 0, 8);
  out.set(p.payload, 12);
  return out;
}

/** Số thứ tự 16 bit quay vòng: b đi sau a bao nhiêu, âm = đi trước */
export const seqGap = (a: number, b: number): number => ((b - a + 0x18000) & 0xffff) - 0x8000;

const RR = 201;
const SR = 200;
const SDES = 202;
const FEEDBACK = 206;
const PLI = 1;
const FIR = 4;

/** Đếm gói đang nhận, để báo lại cho bên gửi */
export class Received {
  ssrc = 0;
  private first = -1;
  private highest = 0;
  private count = 0;
  private lastExpected = 0;
  private lastCount = 0;
  private jitter = 0;
  private lastTransit = 0;
  private sr = { mid: 0, at: 0 };

  constructor(private readonly clock: number) {}

  add(p: RtpPacket): void {
    if (this.first < 0 || p.ssrc !== this.ssrc) {
      Object.assign(this, { ssrc: p.ssrc, first: p.seq, highest: p.seq, count: 0 });
      Object.assign(this, { lastExpected: 0, lastCount: 0, jitter: 0, lastTransit: 0 });
    }
    this.count++;
    const gap = seqGap(this.highest & 0xffff, p.seq);
    if (gap > 0) this.highest += gap;
    const transit = ((Date.now() * this.clock) / 1000 - p.ts) | 0;
    if (this.lastTransit) {
      this.jitter += (Math.abs((transit - this.lastTransit) | 0) - this.jitter) / 16;
    }
    this.lastTransit = transit;
  }
  /** Giờ của bên gửi, để họ tính được độ trễ */
  readReport(rtcp: Buffer): void {
    for (const p of eachRtcp(rtcp)) {
      if (p.type === SR && p.data.length >= 16) {
        this.sr = { mid: p.data.readUInt32BE(6), at: Date.now() };
      }
    }
  }
  block(): Buffer {
    const out = Buffer.alloc(24);
    const expected = this.highest - this.first + 1;
    const lost = Math.max(0, expected - this.count);
    const span = expected - this.lastExpected;
    const missed = span - (this.count - this.lastCount);
    this.lastExpected = expected;
    this.lastCount = this.count;
    out.writeUInt32BE(this.ssrc, 0);
    out[4] = span > 0 && missed > 0 ? Math.min(255, Math.floor((missed * 256) / span)) : 0;
    out.writeUIntBE(Math.min(lost, 0x7fffff), 5, 3);
    out.writeUInt32BE(this.highest >>> 0, 8);
    out.writeUInt32BE(Math.floor(this.jitter) >>> 0, 12);
    if (this.sr.at) {
      out.writeUInt32BE(this.sr.mid, 16);
      out.writeUInt32BE(Math.floor(((Date.now() - this.sr.at) * 65_536) / 1000) >>> 0, 20);
    }
    return out;
  }
  get active(): boolean {
    return this.first >= 0;
  }
}

/** Dòng tiếng hoặc hình mình gửi đi */
export class Sent {
  readonly ssrc: number;
  private seq = crypto.randomInt(0x7fff);
  private packets = 0;
  private bytes = 0;
  private lastTs = 0;

  constructor(ssrc: number) {
    this.ssrc = ssrc >>> 0;
  }
  pack(payloadType: number, ts: number, marker: boolean, payload: Buffer): Buffer {
    this.seq = (this.seq + 1) & 0xffff;
    this.packets++;
    this.bytes += payload.length;
    this.lastTs = ts >>> 0;
    return writeRtp({ payloadType, ts, marker, payload, seq: this.seq, ssrc: this.ssrc });
  }
  /** Báo cáo định kỳ: đã gửi bao nhiêu, đang nhận ra sao */
  report(received: Received): Buffer {
    const blocks = received.active ? [received.block()] : [];
    const own = Buffer.alloc(4);
    own.writeUInt32BE(this.ssrc, 0);
    if (!this.packets) return Buffer.concat([rtcp(RR, blocks.length, own, ...blocks), this.name()]);
    const now = Date.now();
    const info = Buffer.alloc(20);
    info.writeUInt32BE((Math.floor(now / 1000) + 2_208_988_800) >>> 0, 0);
    info.writeUInt32BE(Math.floor(((now % 1000) / 1000) * 2 ** 32) >>> 0, 4);
    info.writeUInt32BE(this.lastTs, 8);
    info.writeUInt32BE(this.packets >>> 0, 12);
    info.writeUInt32BE(this.bytes >>> 0, 16);
    return Buffer.concat([rtcp(SR, blocks.length, own, info, ...blocks), this.name()]);
  }
  private name(): Buffer {
    // Một mục CNAME dài 4 chữ, chữ kết thúc và phần đệm cho tròn
    const body = Buffer.alloc(12);
    body.writeUInt32BE(this.ssrc, 0);
    body[4] = 1;
    body[5] = 4;
    body.write('call', 6, 'latin1');
    return rtcp(SDES, 1, body);
  }
  /** Xin bên kia gửi lại hình đầy đủ */
  askKey(mediaSsrc: number): Buffer {
    const body = Buffer.alloc(8);
    body.writeUInt32BE(this.ssrc, 0);
    body.writeUInt32BE(mediaSsrc >>> 0, 4);
    return rtcp(FEEDBACK, PLI, body);
  }
}

function rtcp(type: number, count: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(4);
  head[0] = 0x80 | count;
  head[1] = type;
  head.writeUInt16BE(body.length / 4, 2);
  return Buffer.concat([head, body]);
}

function* eachRtcp(p: Buffer): Generator<{ type: number; count: number; data: Buffer }> {
  let at = 0;
  while (at + 4 <= p.length && p[at] >> 6 === 2) {
    const size = 4 + p.readUInt16BE(at + 2) * 4;
    if (at + size > p.length) return;
    yield { type: p[at + 1], count: p[at] & 0x1f, data: p.subarray(at + 4, at + size) };
    at += size;
  }
}

export function asksForKey(p: Buffer): boolean {
  for (const { type, count } of eachRtcp(p)) {
    if (type === FEEDBACK && (count === PLI || count === FIR)) return true;
  }
  return false;
}
