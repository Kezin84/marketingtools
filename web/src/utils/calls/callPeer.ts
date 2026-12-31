/** Phần nối tiếng và hình của một cuộc gọi trong trình duyệt. Mỗi nền tảng nối một kiểu nhưng dùng như nhau. */
export type PeerLink = 'connecting' | 'connected' | 'lost' | 'failed';

export interface PeerView {
  link: PeerLink;
  /** Bên kia đang tắt micro */
  theirMuted: boolean;
  /** Hình của bên kia, null = họ không bật camera */
  theirVideo: MediaStream | null;
}

export interface PeerHooks {
  /** Gửi về worker, đúng thứ tự */
  send: (data: unknown) => void;
  onView: (view: PeerView) => void;
  /** Không gửi được hình: bên kia không nhận gọi video, hoặc nền tảng báo lỗi */
  onCameraRefused: (note: string) => void;
  /** Đường tiếng của bên kia (Telegram, Trang Facebook) để bật phụ đề trực tiếp */
  onRemoteAudioTrack?: (track: MediaStreamTrack) => void;
  /** Tiếng bên kia dạng PCM 16 kHz một kênh (Zalo, WhatsApp) để bật phụ đề trực tiếp */
  onRemotePcm16k?: (pcm: Float32Array) => void;
}

export interface CallPeer {
  /** Tin từ worker */
  receive: (data: unknown) => void;
  setMuted: (muted: boolean) => void;
  /** null = tắt camera */
  setCamera: (track: MediaStreamTrack | null) => Promise<void>;
  close: () => void;
}

/** Tiếng của bên kia, phải có thẻ audio thì trình duyệt mới phát */
export class Speaker {
  private readonly el = new Audio();
  private readonly retry = (): void => void this.el.play().catch(() => undefined);

  constructor(private readonly onTrack?: (track: MediaStreamTrack) => void) {}

  play(track: MediaStreamTrack): void {
    this.el.srcObject = new MediaStream([track]);
    this.onTrack?.(track);
    // Trình duyệt chặn phát tiếng khi chưa bấm gì vào trang: chờ lần bấm tới
    this.el.play().catch(() => window.addEventListener('pointerdown', this.retry, { once: true }));
  }
  close(): void {
    window.removeEventListener('pointerdown', this.retry);
    this.el.pause();
    this.el.srcObject = null;
  }
}

const explain = (err: unknown, what: string): Error => {
  const { name } = err as Error;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new Error(
      `Trình duyệt chưa cho dùng ${what}. Bấm vào ổ khóa cạnh địa chỉ web để cho phép.`
    );
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new Error(`Máy này không có ${what}`);
  }
  if (name === 'NotReadableError') return new Error(`Ứng dụng khác đang dùng ${what}`);
  return new Error(`Chưa mở được ${what}`);
};

export async function openMic(): Promise<MediaStreamTrack> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return stream.getAudioTracks()[0];
  } catch (err) {
    throw explain(err, 'micro');
  }
}

export async function openCamera(facing: 'user' | 'environment'): Promise<MediaStreamTrack> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    return stream.getVideoTracks()[0];
  } catch (err) {
    throw explain(err, 'camera');
  }
}
