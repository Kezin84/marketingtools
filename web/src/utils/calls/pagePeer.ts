import { Speaker, type CallPeer, type PeerHooks, type PeerView } from '@/utils/calls/callPeer';

const GATHER_MS = 1_500;
const RETRY_MS = 1_200;
const MAX_TRIES = 4;
interface PageSignal {
  type?: string;
  sdp?: string;
  next?: string;
  note?: string;
}

/**
 * Gọi với khách của Trang: trình duyệt nối thẳng tới Meta, worker chỉ chuyển lời mời qua lại.
 * Cuộc gọi luôn bắt đầu bằng tiếng, camera bật sau khi đã nối.
 */
class PagePeer implements CallPeer {
  private readonly pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
  private readonly speaker: Speaker;
  private readonly stream = new MediaStream();
  private view: PeerView = { link: 'connecting', theirMuted: false, theirVideo: null };
  private jobs: Promise<void> = Promise.resolve();
  private camera: MediaStreamTrack | null;
  private video: RTCRtpTransceiver | null = null;
  /** Meta đã trả lời lời mời đầu tiên */
  private opened = false;
  /** Lời mời của Meta tới trước câu trả lời đầu tiên */
  private waiting: string[] = [];
  private connected = false;
  /** Đang chờ Meta trả lời lần đổi hình */
  private tries = 0;
  private closed = false;

  constructor(
    mic: MediaStreamTrack,
    camera: MediaStreamTrack | null,
    private readonly hooks: PeerHooks
  ) {
    this.speaker = new Speaker(hooks.onRemoteAudioTrack);
    this.camera = camera;
    const { pc } = this;
    pc.addTrack(mic, this.stream);
    pc.ontrack = ({ track }) => {
      if (track.kind === 'audio') return this.speaker.play(track);
      const show = (): void => this.showVideo(track);
      track.onunmute = show;
      track.onmute = show;
      show();
    };
    pc.onconnectionstatechange = () => this.onState();
    this.run(async () => this.hooks.send({ type: 'offer', sdp: await this.offer() }));
  }

  private onState(): void {
    const state = this.pc.connectionState;
    if (state === 'connected') {
      if (!this.connected) {
        this.connected = true;
        this.hooks.send({ type: 'connected' });
        if (this.camera) void this.setCamera(this.camera);
      }
      this.show({ link: 'connected' });
    } else if (state === 'disconnected') this.show({ link: 'lost' });
    else if (state === 'failed') this.show({ link: 'failed' });
  }

  /** Các bước nối phải làm lần lượt */
  private run(job: () => Promise<void>): void {
    this.jobs = this.jobs
      .then(() => (this.closed ? undefined : job()))
      .catch((err: Error) => {
        console.warn('Cuộc gọi của Trang:', err.message);
        if (!this.opened) this.show({ link: 'failed' });
      });
  }

  /** Chờ đủ địa chỉ mạng rồi mới gửi, vì Meta chỉ nhận một lần */
  private async offer(): Promise<string> {
    const { pc } = this;
    await pc.setLocalDescription(await pc.createOffer());
    if (pc.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          window.clearTimeout(late);
          pc.removeEventListener('icegatheringstatechange', check);
          resolve();
        };
        const check = (): void => void (pc.iceGatheringState === 'complete' && done());
        const late = window.setTimeout(done, GATHER_MS);
        pc.addEventListener('icegatheringstatechange', check);
      });
    }
    return pc.localDescription?.sdp || '';
  }

  receive(data: unknown): void {
    const d = (data || {}) as PageSignal;
    if (d.type === 'answer') this.run(() => this.onAnswer(d));
    else if (d.type === 'offer' && d.sdp) {
      const { sdp } = d;
      this.run(async () => {
        if (this.opened) await this.onOffer(sdp);
        else this.waiting.push(sdp);
      });
    } else if (d.type === 'refused') {
      this.run(async () => {
        if (this.pc.signalingState === 'have-local-offer') {
          await this.pc.setLocalDescription({ type: 'rollback' });
        }
        this.tries = 0;
        this.hooks.onCameraRefused(`Chưa bật được camera. ${d.note || ''}`.trim());
      });
    }
  }

  private async onAnswer({ sdp, next }: PageSignal): Promise<void> {
    const { pc } = this;
    if (pc.signalingState === 'have-local-offer') {
      if (sdp) {
        await pc.setRemoteDescription({ type: 'answer', sdp });
        this.tries = 0;
        // Vừa tắt camera trong lúc chờ
        if (this.video && !this.camera) this.tellTracks();
      } else if (this.opened) {
        await pc.setLocalDescription({ type: 'rollback' });
        this.retry();
      } else throw new Error('Meta chưa trả lời lời mời nối máy');
    }
    this.opened = true;
    if (next) await this.onOffer(next);
    for (const offer of this.waiting.splice(0)) await this.onOffer(offer);
    this.look();
  }

  /** Hai bên đổi cùng lúc thì trình duyệt tự bỏ lời mời của mình để nhận của Meta, rồi gửi lại */
  private async onOffer(sdp: string): Promise<void> {
    const { pc } = this;
    const mine = pc.signalingState === 'have-local-offer';
    await pc.setRemoteDescription({ type: 'offer', sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    if (mine) this.retry();
    this.look();
  }

  private retry(): void {
    if (this.tries >= MAX_TRIES) {
      this.tries = 0;
      this.hooks.onCameraRefused('Chưa bật được camera, thử lại nhé');
      return;
    }
    window.setTimeout(() => this.update(), RETRY_MS);
  }

  /** Bên kia tắt micro hoặc camera thì Meta đổi hướng của tiếng, hình */
  private look(): void {
    for (const t of this.pc.getTransceivers()) {
      const hears = /recv/.test(t.currentDirection || '');
      const { track } = t.receiver;
      if (track.kind === 'audio') this.show({ theirMuted: this.connected && !hears });
      else this.showVideo(track);
    }
  }
  private showVideo(track: MediaStreamTrack): void {
    const t = this.pc.getTransceivers().find((x) => x.receiver.track === track);
    const on =
      !track.muted && track.readyState === 'live' && /recv/.test(t?.currentDirection || '');
    if (on === Boolean(this.view.theirVideo)) return;
    this.show({ theirVideo: on ? new MediaStream([track]) : null });
  }
  private show(patch: Partial<PeerView>): void {
    if (this.closed) return;
    this.view = { ...this.view, ...patch };
    this.hooks.onView(this.view);
  }

  /** Tên từng luồng đúng như trong lời mời, Meta dựa vào đó để biết cái nào là hình */
  private tracks(sdp: string): Array<{ msid: string; kind: 'audio' | 'video'; on: boolean }> {
    return sdp.split(/\r?\n(?=m=)/).flatMap((part) => {
      const kind = /^m=(audio|video)/.exec(part)?.[1] as 'audio' | 'video' | undefined;
      const msid = /^a=msid:\S+ (\S+)/m.exec(part)?.[1];
      return kind && msid ? [{ msid, kind, on: kind === 'audio' || Boolean(this.camera) }] : [];
    });
  }

  private tellTracks(): void {
    const sdp = this.pc.localDescription?.sdp || '';
    this.hooks.send({ type: 'tracks', tracks: this.tracks(sdp) });
  }

  private update(): void {
    this.run(async () => {
      if (!this.camera || this.pc.signalingState !== 'stable') return;
      this.tries++;
      const sdp = await this.offer();
      this.hooks.send({ type: 'update', sdp, tracks: this.tracks(sdp) });
    });
  }

  setMuted(): void {
    // Micro tắt thì trình duyệt tự gửi im lặng
  }

  async setCamera(track: MediaStreamTrack | null): Promise<void> {
    this.camera = track;
    if (!this.connected || this.closed) return;
    const sending = this.video && /send/.test(this.video.currentDirection || '');
    if (this.video) await this.video.sender.replaceTrack(track);
    if (sending) {
      // Đã có đường gửi hình rồi, chỉ báo bật hay tắt
      this.tellTracks();
      return;
    }
    if (!track) return;
    // Khách bật camera trước thì đã có sẵn chỗ cho hình, dùng luôn chỗ đó
    this.video ??= this.pc.getTransceivers().find((t) => t.receiver.track.kind === 'video') || null;
    if (this.video) {
      await this.video.sender.replaceTrack(track);
      this.video.sender.setStreams?.(this.stream);
      this.video.direction = 'sendrecv';
    } else this.video = this.pc.addTransceiver(track, { streams: [this.stream] });
    this.tries = 0;
    this.update();
  }

  close(): void {
    this.closed = true;
    this.speaker.close();
    this.pc.close();
  }
}

export const createPagePeer = (
  mic: MediaStreamTrack,
  camera: MediaStreamTrack | null,
  hooks: PeerHooks
): CallPeer => new PagePeer(mic, camera, hooks);
