import { fetchWithAuth, getWorkerBaseUrl } from '@/config/firebase';

/** Khớp với worker/src/calls/mediaLink.ts */
export const MEDIA = { hello: 0, audio: 1, key: 2, delta: 3, askKey: 4 } as const;
export type MediaType = (typeof MEDIA)[keyof typeof MEDIA];

type Bytes = Uint8Array<ArrayBuffer>;
const NOTHING: Bytes = new Uint8Array(0);

const PATH = '/api/calls/media';
const OPEN_MS = 4_000;
const RETRY_MS = 500;
/** Mất đường truyền lâu hơn mức này thì coi như hỏng */
const GIVE_UP_MS = 20_000;
/** Worker cứ 5 giây chào một lần, im lâu hơn là đường đã chết */
const SILENT_MS = 12_000;
/** Đường dự phòng: gom lại rồi gửi, để không tốn quá nhiều lượt gọi */
const BATCH_MS = 120;
const MAX_AUDIO_QUEUE = 24_000;
const MAX_VIDEO_QUEUE = 150_000;

/** Đường mạng tới worker không cho WebSocket thì lần gọi sau dùng luôn đường dự phòng */
let socketBlocked = false;

export interface PipeHooks {
  onPacket: (type: number, body: Bytes) => void;
  onState: (state: 'open' | 'lost' | 'failed') => void;
}

function concat(parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Đường đưa tiếng và hình tới worker, đứt thì tự nối lại */
export class MediaPipe {
  private closed = false;
  private open = false;
  private lostAt = Date.now();
  private heardAt = 0;
  private skipping = false;
  private hasVideo = false;
  private socket: WebSocket | null = null;
  private stream: AbortController | null = null;
  private queue: Bytes[] = [];
  private queued = 0;
  private posting = false;
  private rest: Bytes = NOTHING;

  constructor(
    private readonly key: string,
    private readonly hooks: PipeHooks
  ) {
    void this.run();
  }

  private async run(): Promise<void> {
    while (!this.closed) {
      if (socketBlocked) await this.useStream();
      else if (!(await this.useSocket())) socketBlocked = true;
      if (this.closed) return;
      if (this.open) {
        this.open = false;
        this.lostAt = Date.now();
        this.hooks.onState('lost');
      }
      if (Date.now() - this.lostAt > GIVE_UP_MS) {
        this.hooks.onState('failed');
        return;
      }
      await new Promise((r) => window.setTimeout(r, RETRY_MS));
    }
  }

  private receive(chunk: Bytes): void {
    this.heardAt = Date.now();
    const data = this.rest.length ? concat([this.rest, chunk]) : chunk;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let at = 0;
    while (at + 5 <= data.length) {
      const size = view.getUint32(at, true);
      if (size < 1 || at + 4 + size > data.length) break;
      const body = data.slice(at + 5, at + 4 + size);
      const type = data[at + 4];
      at += 4 + size;
      if (type === MEDIA.hello) {
        if (this.open) continue;
        this.open = true;
        this.skipping = true;
        this.hooks.onState('open');
      } else this.hooks.onPacket(type, body);
    }
    this.rest = at < data.length ? data.slice(at) : NOTHING;
  }

  /** Dùng tới khi đứt. false = mạng này không cho mở WebSocket */
  private useSocket(): Promise<boolean> {
    return new Promise((resolve) => {
      const ws = new WebSocket(getWorkerBaseUrl().replace(/^http/, 'ws') + PATH);
      ws.binaryType = 'arraybuffer';
      this.socket = ws;
      this.rest = NOTHING;
      let worked = false;
      const late = window.setTimeout(() => ws.close(), OPEN_MS);
      const watch = window.setInterval(() => {
        if (worked && Date.now() - this.heardAt > SILENT_MS) ws.close();
      }, 2_000);
      let ended = false;
      const end = (gone = false): void => {
        if (ended) return;
        ended = true;
        window.clearTimeout(late);
        window.clearInterval(watch);
        if (this.socket === ws) this.socket = null;
        resolve(worked || gone);
      };
      ws.onopen = () => ws.send(this.key);
      ws.onmessage = ({ data }) => {
        if (!(data instanceof ArrayBuffer)) return;
        worked = true;
        window.clearTimeout(late);
        this.receive(new Uint8Array(data));
      };
      // 4001 = worker trả lời được nhưng cuộc gọi đã hết
      ws.onclose = ({ code }) => end(code === 4001);
      ws.onerror = () => {
        ws.close();
        end();
      };
    });
  }

  private async useStream(): Promise<void> {
    const abort = new AbortController();
    this.stream = abort;
    this.rest = NOTHING;
    const watch = window.setInterval(() => {
      if (this.open && Date.now() - this.heardAt > SILENT_MS) abort.abort();
    }, 2_000);
    try {
      const res = await fetchWithAuth(getWorkerBaseUrl() + PATH, {
        headers: { 'X-Call-Key': this.key },
        cache: 'no-store',
        signal: abort.signal,
      });
      const reader = res.ok ? res.body?.getReader() : undefined;
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        this.receive(value);
      }
    } catch {
      // Đứt đường, vòng ngoài nối lại
    } finally {
      window.clearInterval(watch);
      if (this.stream === abort) this.stream = null;
    }
  }

  private async post(): Promise<void> {
    if (this.posting) return;
    this.posting = true;
    while (this.stream && this.queue.length > 0 && !this.closed) {
      const body = concat(this.queue);
      this.queue = [];
      this.queued = 0;
      await Promise.all([
        fetchWithAuth(getWorkerBaseUrl() + PATH, {
          method: 'POST',
          headers: { 'X-Call-Key': this.key, 'Content-Type': 'application/octet-stream' },
          body,
          signal: AbortSignal.timeout(5_000),
        }).catch(() => undefined),
        new Promise((r) => window.setTimeout(r, BATCH_MS)),
      ]);
    }
    this.posting = false;
  }

  /** false = mạng đang nghẽn nên bỏ gói này */
  send(type: MediaType, ...parts: Bytes[]): boolean {
    if (!this.open) return false;
    const waiting = this.socket ? this.socket.bufferedAmount : this.queued;
    const isVideo = type === MEDIA.key || type === MEDIA.delta;
    if (isVideo) {
      this.hasVideo = true;
      if (waiting > MAX_VIDEO_QUEUE) this.skipping = true;
      else if (type === MEDIA.key) this.skipping = false;
      if (this.skipping) return false;
    } else if (waiting > MAX_AUDIO_QUEUE + (this.hasVideo ? MAX_VIDEO_QUEUE : 0)) return false;
    const head = new Uint8Array(5);
    const size = parts.reduce((n, p) => n + p.length, 1);
    new DataView(head.buffer).setUint32(0, size, true);
    head[4] = type;
    const packet = concat([head, ...parts]);
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(packet);
    else {
      this.queue.push(packet);
      this.queued += packet.length;
      void this.post();
    }
    return true;
  }

  close(): void {
    this.closed = true;
    this.socket?.close();
    this.stream?.abort();
    this.queue = [];
  }
}
