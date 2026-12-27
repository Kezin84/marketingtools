import dgram from 'node:dgram';
import net from 'node:net';

/**
 * Máy trung chuyển cuộc gọi của Zalo. Hai máy không nối thẳng với nhau: mỗi bên xin vào cùng một máy
 * trung chuyển bằng mã cuộc gọi, nhận một vé rồi gửi tiếng, hình kèm vé đó. Đi bằng UDP, mạng chặn
 * UDP thì tự đổi sang TCP.
 */
const REQUEST = 1;
const RESPONSE = 2;
const IN_AUDIO = 4;
const IN_VIDEO = 14;
const AUDIO = { rtp: 3, rtcp: 5 } as const;
const VIDEO = { rtp: 13, rtcp: 15 } as const;

const CMD_PING = 2;
const CMD_END = 3;
const CMD_PEER_PING = 5;
const CMD_JOIN = 11;
const CMD_JOIN_CALLEE = 12;
const CMD_FORWARD = 32;

const HEAD = 21;
const VERSION = 1;
const JOIN_EXTRA = Buffer.from([2, 0, 0, 0, 0]);

export const relayTiming = {
  resend: 400,
  /** UDP im chừng này thì thử thêm TCP */
  tryTcp: 1_000,
  giveUp: 7_000,
  ping: 1_000,
};

export interface RelayServer {
  rtp: string;
  rtcp: string;
}
export interface RelayCall {
  callee: boolean;
  /** Mã 32 bit riêng cho cuộc gọi, khác với mã nick */
  me: number;
  peer: number;
  callId: number;
  session: string;
  video: boolean;
  servers: RelayServer[];
}
export type MediaKind = 'audio' | 'video';

interface Address {
  host: string;
  port: number;
}
export function parseAddress(text: unknown): Address | null {
  const m = /^\[?([0-9a-fA-F:.]+?)\]?:(\d{1,5})$/.exec(typeof text === 'string' ? text.trim() : '');
  const port = Number(m?.[2]);
  return m && net.isIP(m[1]) && port > 0 && port < 65_536 ? { host: m[1], port } : null;
}

function control(
  c: { cmd: number; sub: number; at6?: number; user: number; token?: number; at2?: number },
  body: Buffer
): Buffer {
  const out = Buffer.alloc(HEAD + body.length);
  out[0] = REQUEST;
  out[1] = VERSION;
  out.writeUInt32LE((c.at2 ?? 0) >>> 0, 2);
  out.writeUInt32LE((c.at6 ?? 0) >>> 0, 6);
  out.writeUInt32LE(c.user >>> 0, 10);
  out.writeUInt32LE((c.token ?? 0) >>> 0, 14);
  out.writeUInt16LE(c.cmd, 18);
  out[20] = c.sub;
  body.copy(out, HEAD);
  return out;
}
const u16 = (n: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n, 0);
  return b;
};
const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
};
const sized = (b: Buffer): Buffer => Buffer.concat([u16(b.length), b]);

/** Một đường ra máy trung chuyển, UDP và TCP dùng như nhau */
interface Pipe {
  send: (data: Buffer, to: Address) => void;
  close: () => void;
}
type OnPacket = (data: Buffer, from: Address) => void;

function udpPipe(onPacket: OnPacket): Pipe {
  const socket = dgram.createSocket('udp4');
  let open = true;
  socket.on('message', (data, from) => onPacket(data, { host: from.address, port: from.port }));
  // Mất mạng một lúc thì UDP báo lỗi từng gói, cứ gửi tiếp
  socket.on('error', () => undefined);
  return {
    send: (data, to) => {
      if (open) socket.send(data, to.port, to.host, () => undefined);
    },
    close: () => {
      if (open) socket.close();
      open = false;
    },
  };
}

const MAX_FRAME = 64 * 1024;
const MAX_TCP_QUEUE = 100_000;
/** Mỗi gói có 4 byte đầu là độ dài, tính cả 4 byte đó */
function tcpPipe(onPacket: OnPacket): Pipe {
  const sockets = new Map<string, net.Socket>();
  const connect = (to: Address): net.Socket => {
    const socket = net.connect(to.port, to.host);
    socket.setNoDelay(true);
    let rest: Buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      while (rest.length >= 4) {
        const size = rest.readUInt32LE(0);
        if (size < 5 || size > MAX_FRAME) return void socket.destroy();
        if (rest.length < size) return;
        onPacket(Buffer.from(rest.subarray(4, size)), to);
        rest = rest.subarray(size);
      }
    });
    socket.on('error', () => undefined);
    return socket;
  };
  return {
    send: (data, to) => {
      const key = `${to.host}:${to.port}`;
      let socket = sockets.get(key);
      if (!socket) sockets.set(key, (socket = connect(to)));
      if (socket.destroyed || socket.writableLength > MAX_TCP_QUEUE) return;
      socket.write(Buffer.concat([u32(data.length + 4), data]));
    },
    close: () => {
      for (const s of sockets.values()) s.destroy();
      sockets.clear();
    },
  };
}

interface Seat {
  pipe: Pipe;
  server: { rtp: Address; rtcp: Address };
  token: number;
}

export class ZaloRelay {
  onRtp: (kind: MediaKind, packet: Buffer) => void = () => undefined;
  onRtcp: (kind: MediaKind, packet: Buffer) => void = () => undefined;

  private seat: Seat | null = null;
  /** Những máy trung chuyển khác cũng đã cho vào, phòng khi bên kia chọn máy khác */
  private readonly seats = new Map<string, Seat>();
  private readonly servers: Array<{ rtp: Address; rtcp: Address }>;
  private readonly pipes: Pipe[] = [];
  private readonly timers: NodeJS.Timeout[] = [];
  private seq = 1;
  private pings = 0;
  private forwards = 0;
  private startedAt = 0;
  private closed = false;
  private onSeat: (() => void) | null = null;

  constructor(private readonly call: RelayCall) {
    const seen = new Set<string>();
    this.servers = call.servers.flatMap((s) => {
      const rtp = parseAddress(s.rtp);
      const rtcp = parseAddress(s.rtcp) || rtp;
      if (!rtp || !rtcp || seen.has(s.rtp)) return [];
      seen.add(s.rtp);
      return [{ rtp, rtcp }];
    });
  }

  /** Xin vào các máy trung chuyển, máy nào trả lời trước thì dùng */
  async connect(): Promise<void> {
    if (!this.servers.length) throw new Error('Zalo không đưa máy trung chuyển cuộc gọi');
    const open = (make: (on: OnPacket) => Pipe): Pipe => {
      const pipe: Pipe = make((data, from) => this.receive(pipe, data, from));
      this.pipes.push(pipe);
      return pipe;
    };
    const udp = open(udpPipe);
    await new Promise<void>((resolve, reject) => {
      const stop = (): void => {
        clearInterval(again);
        clearTimeout(tcp);
        clearTimeout(late);
        this.onSeat = null;
      };
      this.join(udp);
      const again = setInterval(() => this.join(udp), relayTiming.resend);
      const tcp = setTimeout(() => this.join(open(tcpPipe)), relayTiming.tryTcp);
      const late = setTimeout(() => {
        stop();
        this.close();
        reject(new Error('Mạng của điện thoại không vào được máy chủ gọi của Zalo'));
      }, relayTiming.giveUp);
      this.onSeat = () => {
        stop();
        if (this.closed) reject(new Error('Cuộc gọi đã kết thúc'));
        else resolve();
      };
    });
    this.keepAlive();
  }

  get rtpAddress(): string {
    return this.seat ? addressOf(this.seat.server.rtp) : '';
  }
  get rtcpAddress(): string {
    return this.seat ? addressOf(this.seat.server.rtcp) : '';
  }

  /** Bên kia nghe máy bằng máy trung chuyển khác thì chuyển sang máy đó */
  follow(rtp: unknown): void {
    const to = parseAddress(rtp);
    if (!to || !this.seat || addressOf(to) === this.rtpAddress) return;
    const known = this.seats.get(addressOf(to));
    if (known) this.seat = known;
  }

  private join(pipe: Pipe): void {
    const { call } = this;
    const packet = control(
      {
        cmd: call.callee ? CMD_JOIN_CALLEE : CMD_JOIN,
        sub: call.video ? 2 : 1,
        at6: ++this.seq,
        user: call.me,
      },
      Buffer.concat([
        u32(call.callId),
        u32(call.peer),
        sized(Buffer.from(call.session)),
        sized(JOIN_EXTRA),
      ])
    );
    for (const s of this.servers) pipe.send(packet, s.rtp);
  }

  private receive(pipe: Pipe, d: Buffer, from: Address): void {
    if (this.closed || d.length < 2) return;
    switch (d[0]) {
      case IN_AUDIO:
      case IN_VIDEO:
        this.moveTo(from);
        return this.onRtp(d[0] === IN_AUDIO ? 'audio' : 'video', d.subarray(1));
      case AUDIO.rtcp:
      case VIDEO.rtcp:
        return this.onRtcp(d[0] === AUDIO.rtcp ? 'audio' : 'video', d.subarray(5));
      case RESPONSE:
        return this.welcomed(pipe, d, from);
    }
  }
  private moveTo(from: Address): void {
    const seat = this.seats.get(addressOf(from));
    if (seat && this.seat && seat !== this.seat) this.seat = seat;
  }
  private welcomed(pipe: Pipe, d: Buffer, from: Address): void {
    if (d.length < 33) return;
    const cmd = d.readUInt16LE(18);
    if (cmd !== (this.call.callee ? CMD_JOIN_CALLEE : CMD_JOIN)) return;
    if (d.readInt32LE(21) !== 0 || d.readUInt32LE(25) !== this.call.callId >>> 0) return;
    const server = this.servers.find((s) => s.rtp.host === from.host && s.rtp.port === from.port);
    if (!server || this.seats.has(addressOf(from))) return;
    const seat: Seat = { pipe, server, token: d.readUInt32LE(29) };
    this.seats.set(addressOf(from), seat);
    if (this.seat) return;
    this.seat = seat;
    this.onSeat?.();
  }

  private keepAlive(): void {
    const { me, peer, callId, session, video } = this.call;
    this.startedAt = Date.now();
    const beat = (): void => {
      const { seat } = this;
      if (!seat) return;
      const elapsed = Buffer.from(String(Math.max(1, Date.now() - this.startedAt)));
      const ping = control(
        { cmd: CMD_PING, sub: 1, user: me, token: seat.token },
        sized(Buffer.from(session))
      );
      seat.pipe.send(ping, seat.server.rtp);
      if (addressOf(seat.server.rtcp) !== addressOf(seat.server.rtp)) {
        seat.pipe.send(ping, seat.server.rtcp);
      }
      const hello = control(
        { cmd: CMD_PEER_PING, sub: 1, at2: ++this.pings, at6: callId, user: me, token: peer },
        sized(elapsed)
      );
      const padding = Buffer.alloc(Math.max(0, 40 - hello.length));
      seat.pipe.send(Buffer.concat([hello, padding]), seat.server.rtp);
      this.forward(11, elapsed);
      this.forward(10, Buffer.concat([video ? 15 : 0, 0, 0, 50, video ? 30 : 0].map(u32)));
    };
    /** Báo micro (5) và camera (7) đang bật, nhắc lại vài lần phòng khi mất gói */
    const state = (): void => {
      this.forward(5, u32(0));
      if (video) this.forward(7, u32(0));
    };
    state();
    this.timers.push(setTimeout(state, 60), setTimeout(state, 150));
    beat();
    this.timers.push(setInterval(beat, relayTiming.ping));
  }

  private forward(sub: number, body: Buffer): void {
    const { seat } = this;
    if (!seat || this.closed) return;
    const packet = control(
      { cmd: CMD_FORWARD, sub, at6: ++this.forwards, user: this.call.me, token: seat.token },
      Buffer.concat([u32(body.length), body])
    );
    seat.pipe.send(packet, seat.server.rtp);
  }

  sendRtp(kind: MediaKind, packet: Buffer): void {
    const { seat } = this;
    if (!seat || this.closed) return;
    const { rtp } = kind === 'audio' ? AUDIO : VIDEO;
    seat.pipe.send(Buffer.concat([Buffer.from([rtp]), u32(seat.token), packet]), seat.server.rtp);
  }
  sendRtcp(kind: MediaKind, packet: Buffer): void {
    const { seat } = this;
    if (!seat || this.closed) return;
    const { rtcp } = kind === 'audio' ? AUDIO : VIDEO;
    seat.pipe.send(Buffer.concat([Buffer.from([rtcp]), u32(seat.token), packet]), seat.server.rtcp);
  }

  close(): void {
    if (this.closed) return;
    for (const seat of this.seats.values()) {
      const end = { cmd: CMD_END, sub: 0, at6: ++this.seq, user: this.call.me, token: seat.token };
      seat.pipe.send(control(end, u32(this.call.callId)), seat.server.rtp);
    }
    this.closed = true;
    for (const t of this.timers) clearTimeout(t);
    this.onSeat?.();
    // Để gói báo kết thúc kịp đi
    setTimeout(() => this.pipes.forEach((p) => p.close()), 200);
  }
}
const addressOf = (a: Address): string => `${a.host}:${a.port}`;
