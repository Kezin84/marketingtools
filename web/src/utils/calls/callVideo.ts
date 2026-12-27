/** Nén hình từ camera thành H.264 và ngược lại, cho nền tảng mà hình đi qua worker */
const FPS = 15;
const LONG_SIDE = 640;
const BITRATE = 600_000;
/** Mạng yếu thì giảm dần tới mức này, hết yếu lại tăng lên */
const MIN_BITRATE = 150_000;
const STRAIN_MS = 10_000;
const STRAIN_ASKS = 3;
const CALM_MS = 20_000;
const KEY_EVERY_MS = 5_000;
/** Tắt camera thì vẫn gửi hình đen thưa, để bên kia không thấy hình cũ đứng yên */
const BLACK_MS = 500;
/** Im lâu hơn mức này là bên kia đã tắt camera */
const NO_PICTURE_MS = 3_000;
const CODECS = ['avc1.42E01F', 'avc1.42001F', 'avc1.4D401F'];

const settings = (
  codec: string,
  width: number,
  height: number,
  bitrate = BITRATE
): VideoEncoderConfig => ({
  codec,
  width,
  height,
  bitrate,
  framerate: FPS,
  latencyMode: 'realtime',
  avc: { format: 'annexb' },
});

let supported: Promise<string> | null = null;
/** Kiểu nén trình duyệt này làm được, rỗng = không gửi được hình */
function videoCodec(): Promise<string> {
  supported ??= (async () => {
    if (!('VideoEncoder' in window) || !('VideoDecoder' in window)) return '';
    for (const codec of CODECS) {
      const ok = await VideoEncoder.isConfigSupported(settings(codec, 640, 480)).catch(() => null);
      if (ok?.supported) return codec;
    }
    return '';
  })();
  return supported;
}
export const canSendVideo = async (): Promise<boolean> => Boolean(await videoCodec());

export type OnFrame = (isKey: boolean, ms: number, frame: Uint8Array<ArrayBuffer>) => void;

export class VideoSender {
  private readonly el = document.createElement('video');
  private readonly canvas = document.createElement('canvas');
  private readonly paint = this.canvas.getContext('2d', { alpha: false });
  private readonly startedAt = performance.now();
  private encoder: VideoEncoder | null = null;
  private codec = '';
  private timer = 0;
  private black = true;
  private blackAt = 0;
  private keyAt = 0;
  private wantKey = true;
  private closed = false;
  private bitrate = BITRATE;
  /** Các lần phải gửi lại hình đầy đủ gần đây */
  private asks: number[] = [];
  private changedAt = 0;

  constructor(private readonly onFrame: OnFrame) {
    this.el.muted = true;
    this.el.playsInline = true;
  }

  async show(track: MediaStreamTrack | null): Promise<void> {
    this.codec = await videoCodec();
    if (this.closed) return;
    if (!this.codec) throw new Error('Trình duyệt này không gửi được hình, dùng Chrome nhé');
    this.black = !track;
    this.wantKey = true;
    this.el.srcObject = track ? new MediaStream([track]) : null;
    if (track) void this.el.play().catch(() => undefined);
    if (!this.timer) this.timer = window.setInterval(() => this.tick(), 1000 / FPS);
  }
  askKey(): void {
    if (!this.wantKey) this.asks.push(performance.now());
    this.wantKey = true;
  }

  /** Bên kia xin lại hình liên tục là đường truyền không chở nổi */
  private adapt(now: number): void {
    this.asks = this.asks.filter((at) => now - at < STRAIN_MS);
    let next = this.bitrate;
    if (this.asks.length >= STRAIN_ASKS) next = Math.max(MIN_BITRATE, next * 0.6);
    else if (now - this.changedAt > CALM_MS) next = Math.min(BITRATE, next * 1.25);
    if (next === this.bitrate) return;
    this.bitrate = Math.round(next);
    this.changedAt = now;
    this.asks = [];
    const { canvas, encoder } = this;
    if (encoder?.state === 'configured') {
      encoder.configure(settings(this.codec, canvas.width, canvas.height, this.bitrate));
      this.wantKey = true;
    }
  }

  private tick(): void {
    const { el, canvas, paint } = this;
    if (!paint) return;
    const now = performance.now();
    if (this.black) {
      if (!canvas.width || now - this.blackAt < BLACK_MS || !this.encoder) return;
      this.blackAt = now;
      paint.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      if (el.readyState < 2 || !el.videoWidth) return;
      const scale = Math.min(1, LONG_SIDE / Math.max(el.videoWidth, el.videoHeight));
      // Bộ nén chia hình thành ô 16 điểm
      const width = Math.max(16, Math.round((el.videoWidth * scale) / 16) * 16);
      const height = Math.max(16, Math.round((el.videoHeight * scale) / 16) * 16);
      if (canvas.width !== width || canvas.height !== height || !this.encoder) {
        canvas.width = width;
        canvas.height = height;
        this.start(width, height);
      }
      // Cắt bớt mép cho vừa ô, không kéo méo hình
      const zoom = Math.max(width / el.videoWidth, height / el.videoHeight);
      const w = width / zoom;
      const h = height / zoom;
      const x = (el.videoWidth - w) / 2;
      const y = (el.videoHeight - h) / 2;
      paint.drawImage(el, x, y, w, h, 0, 0, width, height);
    }
    const { encoder } = this;
    if (encoder?.state !== 'configured' || encoder.encodeQueueSize > 2) return;
    this.adapt(now);
    const keyFrame = this.wantKey || now - this.keyAt > KEY_EVERY_MS;
    if (keyFrame) {
      this.wantKey = false;
      this.keyAt = now;
    }
    const frame = new VideoFrame(canvas, { timestamp: Math.round((now - this.startedAt) * 1000) });
    encoder.encode(frame, { keyFrame });
    frame.close();
  }

  private start(width: number, height: number): void {
    if (this.encoder && this.encoder.state !== 'closed') this.encoder.close();
    this.encoder = new VideoEncoder({
      output: (chunk) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.onFrame(chunk.type === 'key', Math.round(chunk.timestamp / 1000), data);
      },
      // Bộ nén hỏng giữa chừng thì lần vẽ sau tạo cái mới
      error: () => (this.encoder = null),
    });
    this.encoder.configure(settings(this.codec, width, height, this.bitrate));
    this.wantKey = true;
  }

  close(): void {
    this.closed = true;
    window.clearInterval(this.timer);
    this.el.srcObject = null;
    if (this.encoder && this.encoder.state !== 'closed') this.encoder.close();
    this.encoder = null;
  }
}

/** Đọc đúng kiểu nén bên kia đang dùng từ phần mô tả đứng đầu hình đầy đủ */
function codecOf(frame: Uint8Array): string {
  for (let i = 0; i + 7 < frame.length; i++) {
    if (frame[i] || frame[i + 1] || frame[i + 2] !== 1 || (frame[i + 3] & 0x1f) !== 7) continue;
    return `avc1.${[...frame.subarray(i + 4, i + 7)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  return CODECS[0];
}

export class VideoReceiver {
  private readonly canvas = document.createElement('canvas');
  private readonly paint = this.canvas.getContext('2d', { alpha: false });
  private stream: MediaStream | null = null;
  private decoder: VideoDecoder | null = null;
  private codec = '';
  private quiet = 0;
  private turn = 0;

  constructor(
    private readonly onStream: (stream: MediaStream | null) => void,
    private readonly askKey: () => void
  ) {}

  /** turn: số lần xoay 90 độ theo chiều kim đồng hồ để hình đứng thẳng */
  push(isKey: boolean, ms: number, frame: Uint8Array<ArrayBuffer>, turn = 0): void {
    if (!('VideoDecoder' in window)) return;
    this.turn = turn;
    if (isKey) {
      const codec = codecOf(frame);
      if (this.decoder?.state !== 'configured' || codec !== this.codec) this.start(codec);
    }
    if (this.decoder?.state !== 'configured') return this.askKey();
    try {
      this.decoder.decode(
        new EncodedVideoChunk({ type: isKey ? 'key' : 'delta', timestamp: ms * 1000, data: frame })
      );
    } catch {
      this.reset();
    }
  }

  private start(codec: string): void {
    this.reset(false);
    this.codec = codec;
    const decoder = new VideoDecoder({
      output: (picture) => {
        this.draw(picture);
        picture.close();
      },
      error: () => {
        if (this.decoder === decoder) this.reset();
      },
    });
    try {
      decoder.configure({ codec, optimizeForLatency: true });
      this.decoder = decoder;
    } catch {
      this.decoder = null;
    }
  }
  private reset(ask = true): void {
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.decoder = null;
    if (ask) this.askKey();
  }

  private draw(picture: VideoFrame): void {
    const { canvas, paint, turn } = this;
    const { displayWidth: w, displayHeight: h } = picture;
    const [width, height] = turn % 2 ? [h, w] : [w, h];
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (paint) {
      paint.setTransform(1, 0, 0, 1, width / 2, height / 2);
      paint.rotate((turn * Math.PI) / 2);
      paint.drawImage(picture, -w / 2, -h / 2);
    }
    if (!this.stream) {
      this.stream = canvas.captureStream();
      this.onStream(this.stream);
    }
    window.clearTimeout(this.quiet);
    this.quiet = window.setTimeout(() => this.hide(), NO_PICTURE_MS);
  }
  private hide(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.onStream(null);
  }

  close(): void {
    window.clearTimeout(this.quiet);
    this.reset(false);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}
