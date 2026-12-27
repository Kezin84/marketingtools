import OpusScript from 'opusscript';
import { seqGap, type RtpPacket } from './rtp';

/** Tiếng nói hai chiều: 16 kHz, một kênh, mỗi gói 20 ms */
export const VOICE_RATE = 16_000;
const FRAME = VOICE_RATE / 50;
export const FRAME_BYTES = FRAME * 2;
const FRAME_MS = 20;
const BITRATE = 24_000;
/** Gói tới sau từ chừng này thì coi như gói trước đã mất, không chờ nữa */
const WAIT_PACKETS = 3;
const MAX_JUMP = 100;
const MAX_HIDDEN_LOSS = 3;
const MAX_QUEUE = 15;
/** Đang dồn hơn chừng này gói thì gửi nhanh hơn một chút cho hết trễ */
const LONG_QUEUE = 5;
const FAST_MS = 14;

export class VoiceDecoder {
  private readonly opus = new OpusScript(VOICE_RATE, 1, OpusScript.Application.VOIP);
  private readonly held = new Map<number, Buffer>();
  private next = -1;
  private ssrc = 0;
  private last: Buffer = Buffer.alloc(FRAME_BYTES);
  private closed = false;

  constructor(private readonly onPcm: (pcm: Buffer) => void) {}

  push(p: RtpPacket): void {
    if (this.closed || p.payload.length === 0) return;
    if (this.next < 0 || p.ssrc !== this.ssrc || Math.abs(seqGap(this.next, p.seq)) > MAX_JUMP) {
      this.held.clear();
      this.next = p.seq;
      this.ssrc = p.ssrc;
    }
    // Tới quá muộn, đã phát qua đoạn đó rồi
    if (seqGap(this.next, p.seq) < 0) return;
    this.held.set(p.seq, p.payload);
    while (this.held.size > 0) {
      const ready = this.held.get(this.next);
      if (ready) {
        this.held.delete(this.next);
        this.play(ready);
      } else {
        if (this.held.size < WAIT_PACKETS) return;
        this.hideLoss();
      }
      this.next = (this.next + 1) & 0xffff;
    }
  }

  private lost = 0;
  private play(data: Buffer): void {
    this.lost = 0;
    try {
      const pcm = this.opus.decode(data);
      if (pcm.length === 0) return;
      this.last = pcm;
      this.onPcm(pcm);
    } catch {
      this.hideLoss();
    }
  }
  /** Mất gói thì phát lại đoạn vừa rồi nhỏ dần, đỡ nghe tiếng lụp bụp */
  private hideLoss(): void {
    this.lost++;
    const faded = Buffer.alloc(this.last.length);
    if (this.lost <= MAX_HIDDEN_LOSS) {
      for (let i = 0; i + 1 < faded.length; i += 2) {
        faded.writeInt16LE(this.last.readInt16LE(i) >> 1, i);
      }
    }
    this.last = faded;
    this.onPcm(faded);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.opus.delete();
  }
}

/** Nén tiếng rồi gửi đều mỗi 20 ms, dù trình duyệt gửi tới từng đợt */
export class VoiceEncoder {
  private readonly opus = new OpusScript(VOICE_RATE, 1, OpusScript.Application.VOIP);
  private rest: Buffer = Buffer.alloc(0);
  private queue: Buffer[] = [];
  private timer: NodeJS.Timeout | null = null;
  private nextAt = 0;
  private readonly startedAt = Date.now();
  private lastTs = -FRAME;

  constructor(private readonly onPacket: (opus: Buffer, ts: number, resumed: boolean) => void) {
    this.opus.setBitrate(BITRATE);
  }

  push(pcm: Buffer): void {
    let data = this.rest.length ? Buffer.concat([this.rest, pcm]) : pcm;
    while (data.length >= FRAME_BYTES) {
      this.queue.push(data.subarray(0, FRAME_BYTES));
      data = data.subarray(FRAME_BYTES);
    }
    this.rest = Buffer.from(data);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    if (!this.timer) this.pump();
  }

  private readonly pump = (): void => {
    this.timer = null;
    const now = Date.now();
    // Vừa im một lúc hoặc máy chậm: tính lại nhịp từ bây giờ, không gửi dồn để đuổi theo
    if (now - this.nextAt > FRAME_MS * 5) this.nextAt = now;
    while (this.queue.length > 0 && this.nextAt <= now) {
      this.send(this.queue.shift()!);
      this.nextAt += this.queue.length > LONG_QUEUE ? FAST_MS : FRAME_MS;
    }
    if (this.queue.length > 0) this.timer = setTimeout(this.pump, Math.max(1, this.nextAt - now));
  };
  private send(pcm: Buffer): void {
    const clock = Math.round(((Date.now() - this.startedAt) * VOICE_RATE) / 1000);
    const follow = this.lastTs + FRAME;
    const resumed = clock - follow > FRAME * 10;
    this.lastTs = resumed ? Math.floor(clock / FRAME) * FRAME : follow;
    this.onPacket(this.opus.encode(pcm, FRAME), this.lastTs, resumed);
  }
  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
    this.push = () => undefined;
    this.opus.delete();
  }
}
