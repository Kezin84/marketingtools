import { MEDIA, MediaLink } from './mediaLink';
import { asksForKey, readRtp, Received, Sent } from './rtp';
import type { Srtp } from './srtp';
import { VOICE_RATE, VoiceDecoder, VoiceEncoder } from './voice';
import { VOICE_PT } from './zaloCallApi';
import type { MediaKind, ZaloRelay } from './zaloRelay';
import { cutFrame, FrameJoiner, VIDEO_DELTA_PT, VIDEO_KEY_PT } from './zaloVideo';

const VIDEO_RATE = 90_000;
const REPORT_MS = 2_000;
/** Xin hình đầy đủ liên tục chỉ làm nghẽn thêm */
const ASK_KEY_MS = 700;
const COMFORT_NOISE_PT = 13;

export interface Seals {
  audio: Srtp;
  video: Srtp;
}

/** Nối tiếng và hình giữa trình duyệt với máy trung chuyển của Zalo */
export class ZaloMedia {
  readonly link = new MediaLink((type, body) => this.fromPage(type, body));
  private relay: ZaloRelay | null = null;
  private seals: Seals | null = null;
  /** Bên kia đang mã hóa thêm một lớp thì mình gửi đi cũng vậy */
  private sealed = false;
  private video = false;
  private talking = false;
  private heard = false;
  private readonly voiceIn = new VoiceDecoder((pcm) => this.link.sendAudio(pcm));
  private readonly voiceOut = new VoiceEncoder((opus, ts, resumed) =>
    this.toRelay('audio', this.sent!.audio.pack(VOICE_PT, ts, resumed, opus))
  );
  private readonly frames = new FrameJoiner(
    (f) => {
      if (!this.link.sendVideo(f.key, f.ts / 90, f.data)) this.askTheirKey();
    },
    () => this.askTheirKey()
  );
  private sent: Record<MediaKind, Sent> | null = null;
  private readonly received: Record<MediaKind, Received> = {
    audio: new Received(VOICE_RATE),
    video: new Received(VIDEO_RATE),
  };
  private askedTheirs = 0;
  private askedMine = 0;
  private reports: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(private readonly onHeard: () => void) {}

  connect(
    relay: ZaloRelay,
    call: { me: number; video: boolean; seals: Seals | null; sealed: boolean }
  ): void {
    this.relay = relay;
    this.video = call.video;
    this.seals = call.seals;
    this.sealed = call.sealed;
    this.sent = { audio: new Sent(call.me), video: new Sent(call.me) };
    relay.onRtp = (kind, packet) => this.fromRelay(kind, packet);
    relay.onRtcp = (kind, packet) => {
      this.received[kind].readReport(packet);
      if (kind === 'video' && asksForKey(packet)) this.askMyKey();
    };
  }
  seal(on: boolean): void {
    this.sealed = on;
  }

  /** Hai bên đã nghe máy, từ giờ mới gửi tiếng và hình */
  talk(): void {
    if (this.talking) return;
    this.talking = true;
    this.link.askKey();
    this.reports = setInterval(() => {
      if (!this.relay || !this.sent) return;
      this.relay.sendRtcp('audio', this.sent.audio.report(this.received.audio));
      if (this.video) this.relay.sendRtcp('video', this.sent.video.report(this.received.video));
    }, REPORT_MS);
  }

  private fromPage(type: number, body: Buffer): void {
    if (type === MEDIA.askKey) return this.askTheirKey();
    if (!this.talking) return;
    if (type === MEDIA.audio) return this.voiceOut.push(Buffer.from(body));
    if ((type !== MEDIA.key && type !== MEDIA.delta) || !this.video || body.length < 5) return;
    const ts = body.readUInt32LE(0) * 90;
    const payloadType = type === MEDIA.key ? VIDEO_KEY_PT : VIDEO_DELTA_PT;
    const parts = cutFrame(body.subarray(4));
    parts.forEach((part, i) =>
      this.toRelay('video', this.sent!.video.pack(payloadType, ts, i === parts.length - 1, part))
    );
  }
  private toRelay(kind: MediaKind, packet: Buffer): void {
    const seal = this.sealed ? this.seals?.[kind] : null;
    this.relay?.sendRtp(kind, seal ? seal.protect(packet) : packet);
  }

  private fromRelay(kind: MediaKind, packet: Buffer): void {
    const opened = this.seals?.[kind].open(packet) || null;
    if (opened) this.sealed = true;
    const p = readRtp(opened || packet);
    if (!p) return;
    this.received[kind].add(p);
    if (!this.heard) {
      this.heard = true;
      this.onHeard();
    }
    if (kind === 'video') this.frames.push(p);
    else if (p.payloadType !== COMFORT_NOISE_PT) this.voiceIn.push(p);
  }

  private askTheirKey(): void {
    if (!this.relay || !this.sent || Date.now() - this.askedTheirs < ASK_KEY_MS) return;
    this.askedTheirs = Date.now();
    this.relay.sendRtcp('video', this.sent.video.askKey(this.received.video.ssrc));
  }
  private askMyKey(): void {
    if (Date.now() - this.askedMine < ASK_KEY_MS) return;
    this.askedMine = Date.now();
    this.link.askKey();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.reports) clearInterval(this.reports);
    this.reports = null;
    this.talking = false;
    this.relay?.close();
    this.relay = null;
    this.voiceIn.close();
    this.voiceOut.close();
    this.link.close();
  }
}
