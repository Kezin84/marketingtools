import type { CallPeer, PeerHooks, PeerView } from '@/utils/calls/callPeer';
import workletUrl from '@/utils/calls/callAudio.worklet.js?url&no-inline';
import { VideoReceiver, VideoSender } from '@/utils/calls/callVideo';
import { MEDIA, MediaPipe } from '@/utils/calls/mediaPipe';

/**
 * Cuộc gọi Zalo, WhatsApp: trình duyệt thu và phát tiếng, hình; worker trên điện thoại nói chuyện với
 * nền tảng đó.
 */
class StreamPeer implements CallPeer {
  private readonly context = new AudioContext({ latencyHint: 'interactive' });
  private node: AudioWorkletNode | null = null;
  private pipe: MediaPipe | null = null;
  private key = '';
  private view: PeerView = { link: 'connecting', theirMuted: false, theirVideo: null };
  private pipeOpen = false;
  private ready = false;
  private closed = false;
  private camera: MediaStreamTrack | null;
  private sender: VideoSender | null = null;
  private readonly receiver = new VideoReceiver(
    (theirVideo) => this.show({ theirVideo }),
    () => this.pipe?.send(MEDIA.askKey)
  );
  private readonly wake = (): void => void this.context.resume().catch(() => undefined);

  constructor(
    mic: MediaStreamTrack,
    camera: MediaStreamTrack | null,
    private readonly hooks: PeerHooks
  ) {
    this.camera = camera;
    void this.openAudio(mic);
  }

  private async openAudio(mic: MediaStreamTrack): Promise<void> {
    try {
      this.wake();
      // Trình duyệt chặn phát tiếng khi chưa bấm gì vào trang: chờ lần bấm tới
      window.addEventListener('pointerdown', this.wake);
      await this.context.audioWorklet.addModule(workletUrl);
      if (this.closed) return;
      const node = new AudioWorkletNode(this.context, 'call-audio', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) =>
        this.pipe?.send(MEDIA.audio, new Uint8Array(data));
      this.context.createMediaStreamSource(new MediaStream([mic])).connect(node);
      node.connect(this.context.destination);
      this.node = node;
    } catch {
      this.show({ link: 'failed' });
    }
  }

  receive(data: unknown): void {
    if (this.closed) return;
    const d = (data || {}) as { type?: string; key?: string; on?: boolean };
    if (d.type === 'media' && d.key && d.key !== this.key) {
      this.key = d.key;
      this.pipe?.close();
      this.pipe = new MediaPipe(d.key, {
        onPacket: (type, body) => this.onPacket(type, body),
        onState: (state) => {
          this.pipeOpen = state === 'open';
          if (state === 'failed') this.show({ link: 'failed' });
          else this.showLink();
        },
      });
    } else if (d.type === 'ready') {
      this.ready = true;
      this.showLink();
      void this.setCamera(this.camera).catch(() => undefined);
    } else if (d.type === 'refused') {
      this.hooks.onCameraRefused('Bên kia không nhận chuyển sang gọi video');
    } else if (d.type === 'muted') this.show({ theirMuted: d.on === true });
  }

  private onPacket(type: number, body: Uint8Array<ArrayBuffer>): void {
    if (type === MEDIA.audio) {
      if (this.hooks.onRemotePcm16k && body.byteLength >= 2) {
        const samples = body.byteLength >> 1;
        const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
        const pcm = new Float32Array(samples);
        for (let i = 0; i < samples; i++) pcm[i] = view.getInt16(i * 2, true) / 32768;
        this.hooks.onRemotePcm16k(pcm);
      }
      this.node?.port.postMessage(body.buffer, [body.buffer]);
    } else if (type === MEDIA.askKey) this.sender?.askKey();
    else if ((type === MEDIA.key || type === MEDIA.delta) && body.length > 4) {
      // Hai bit đầu là số lần xoay hình
      const at = new DataView(body.buffer).getUint32(0, true);
      this.receiver.push(type === MEDIA.key, at & 0x3fffffff, body.slice(4), at >>> 30);
    }
  }

  private showLink(): void {
    if (this.view.link === 'failed') return;
    const talked = this.view.link !== 'connecting';
    this.show({ link: this.ready && this.pipeOpen ? 'connected' : talked ? 'lost' : 'connecting' });
  }
  private show(patch: Partial<PeerView>): void {
    if (this.closed) return;
    this.view = { ...this.view, ...patch };
    this.hooks.onView(this.view);
  }

  /** Micro tắt thì trình duyệt tự gửi im lặng, chỉ cần báo cho worker biết */
  setMuted(on: boolean): void {
    this.hooks.send({ type: 'muted', on });
  }

  async setCamera(track: MediaStreamTrack | null): Promise<void> {
    this.camera = track;
    if (!this.ready || this.closed) return;
    this.hooks.send({ type: 'camera', on: Boolean(track) });
    if (!track && !this.sender) return;
    this.sender ??= new VideoSender((isKey, ms, frame) => {
      const at = new Uint8Array(4);
      new DataView(at.buffer).setUint32(0, ms, true);
      if (!this.pipe?.send(isKey ? MEDIA.key : MEDIA.delta, at, frame)) this.sender?.askKey();
    });
    await this.sender.show(track);
  }

  close(): void {
    this.closed = true;
    window.removeEventListener('pointerdown', this.wake);
    this.sender?.close();
    this.receiver.close();
    this.pipe?.close();
    void this.context.close().catch(() => undefined);
  }
}

export const createStreamPeer = (
  mic: MediaStreamTrack,
  camera: MediaStreamTrack | null,
  hooks: PeerHooks
): CallPeer => new StreamPeer(mic, camera, hooks);
