import { seqGap, type RtpPacket } from './rtp';

/**
 * Hình của cuộc gọi Zalo: H.264 dạng Annex-B, cả khung hình nằm gọn trong một gói, hoặc cắt đều ra
 * nhiều gói có hai byte đầu là 0x1C và cờ đầu/cuối. Cũng đọc được các kiểu đóng gói chuẩn.
 */
const MAX_PAYLOAD = 1000;
const FRAGMENT = 0x1c;
const FIRST = 0x80;
const LAST = 0x40;
export const VIDEO_KEY_PT = 98;
export const VIDEO_DELTA_PT = 97;
const START = Buffer.from([0, 0, 0, 1]);
const SLICE = 1;
const IDR = 5;
const SPS = 7;
const PPS = 8;
const DELIMITER = 9;

export function cutFrame(frame: Buffer): Buffer[] {
  if (frame.length <= MAX_PAYLOAD) return [frame];
  const count = Math.ceil(frame.length / MAX_PAYLOAD);
  const size = Math.ceil(frame.length / count);
  return Array.from({ length: count }, (_, i) => {
    const flags = (i === 0 ? FIRST : 0) | (i === count - 1 ? LAST : 0);
    return Buffer.concat([
      Buffer.from([FRAGMENT, flags]),
      frame.subarray(i * size, Math.min(frame.length, (i + 1) * size)),
    ]);
  });
}

function splitUnits(data: Buffer): Buffer[] {
  const units: Buffer[] = [];
  let from = -1;
  for (let i = 0; i + 3 <= data.length; i++) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
    if (from >= 0) units.push(trimZeros(data.subarray(from, i)));
    from = i + 3;
    i += 2;
  }
  units.push(from < 0 ? data : data.subarray(from));
  return units.filter((u) => u.length > 0);
}
/** Mã bắt đầu dài 4 byte thì byte 0 thừa dính vào cuối phần trước */
function trimZeros(unit: Buffer): Buffer {
  let end = unit.length;
  while (end > 0 && unit[end - 1] === 0) end--;
  return unit.subarray(0, end);
}

export interface VideoFrame {
  key: boolean;
  ts: number;
  data: Buffer;
}

export class FrameJoiner {
  private last: RtpPacket | null = null;
  private parts: Buffer[] = [];
  /** Đang ghép giữa chừng một khung hình bị cắt */
  private cut: Buffer[] | null = null;
  private broken = true;
  private sps: Buffer | null = null;
  private pps: Buffer | null = null;

  constructor(
    private readonly onFrame: (frame: VideoFrame) => void,
    /** Mất gói, chỉ hình đầy đủ mới xem tiếp được */
    private readonly onBroken: () => void
  ) {}

  push(p: RtpPacket): void {
    if (p.payload.length === 0) return;
    const { last } = this;
    if (last && last.ssrc === p.ssrc) {
      const gap = seqGap(last.seq, p.seq);
      if (gap <= 0 && gap > -500) return;
      if (gap !== 1) this.lose();
      // Khung trước thiếu gói kết thúc nhưng không mất gói nào
      else if (last.ts !== p.ts) this.flush(last.ts);
    } else if (last) this.lose();
    this.last = p;
    this.add(p.payload);
    if (p.marker) this.flush(p.ts);
  }

  private lose(): void {
    this.parts = [];
    this.cut = null;
    this.broken = true;
    this.onBroken();
  }

  private add(d: Buffer): void {
    const kind = d[0] & 0x1f;
    const annexB = d[0] === 0 && d[1] === 0 && (d[2] === 1 || (d[2] === 0 && d[3] === 1));
    if (annexB || (kind > 0 && kind < 24)) {
      this.parts.push(...splitUnits(d));
    } else if (kind === 24) {
      for (let at = 1; at + 2 <= d.length;) {
        const size = d.readUInt16BE(at);
        this.parts.push(d.subarray(at + 2, at + 2 + size));
        at += 2 + size;
      }
    } else if ((kind === 28 || kind === 29) && d.length > (kind === 29 ? 4 : 2)) {
      const body = d.subarray(kind === 29 ? 4 : 2);
      const original = d[1] & 0x1f;
      if (d[1] & FIRST) {
        // Kiểu của Zalo không ghi loại hình, phần thân đã đủ cả khung
        this.cut = original ? [Buffer.from([(d[0] & 0xe0) | original]), body] : [body];
      } else this.cut?.push(body);
      if (d[1] & LAST && this.cut) {
        this.parts.push(...splitUnits(Buffer.concat(this.cut)));
        this.cut = null;
      }
    }
  }

  private flush(ts: number): void {
    if (this.cut) {
      this.parts.push(...splitUnits(Buffer.concat(this.cut)));
      this.cut = null;
    }
    const units = this.parts.filter((u) => u.length > 0 && (u[0] & 0x1f) !== DELIMITER);
    this.parts = [];
    const kinds = units.map((u) => u[0] & 0x1f);
    const find = (kind: number): Buffer | null => units[kinds.indexOf(kind)] || null;
    this.sps = find(SPS) || this.sps;
    this.pps = find(PPS) || this.pps;
    const key = kinds.includes(IDR);
    if (!key && !kinds.includes(SLICE)) return;
    if (key) {
      if (!this.sps || !this.pps) return this.onBroken();
      if (!kinds.includes(PPS)) units.unshift(this.pps);
      if (!kinds.includes(SPS)) units.unshift(this.sps);
      this.broken = false;
    }
    if (this.broken) return this.onBroken();
    this.onFrame({ key, ts, data: Buffer.concat(units.flatMap((u) => [START, u])) });
  }
}
