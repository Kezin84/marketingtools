import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { ZaloApiError, type API } from 'zca-js';

/** Lệnh gọi điện của Zalo và tin báo có người gọi. Thư viện zca-js chưa có phần này. */
export const ZALO_CODEC = JSON.stringify([
  { name: 'opus/16000/1', payload: 112, frmPtime: 20, dynamicFptime: 0 },
]);
export const VOICE_PT = 112;

export type Json = Record<string, unknown>;

export function parseJson(v: unknown): Json {
  if (v && typeof v === 'object') return v as Json;
  if (typeof v !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(v);
    return parsed && typeof parsed === 'object' ? (parsed as Json) : {};
  } catch {
    return {};
  }
}
export const text = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
/** Mã 32 bit của người gọi, người nghe trong cuộc gọi, 0 = không có */
export function id32(v: unknown): number {
  const n = Number(text(v));
  return Number.isInteger(n) && n > 0 && n <= 0xffff_ffff ? n : 0;
}

/** Thông tin máy mình gửi cho bên kia */
export function extendData(video: boolean, rtp: string, rtcp: string, srtpMode: number): string {
  const cut = (a: string): { ip: string; port: number } => {
    const at = a.lastIndexOf(':');
    return { ip: a.slice(0, at), port: Number(a.slice(at + 1)) };
  };
  return JSON.stringify({
    callType: video ? 1 : 0,
    fecTP: 0,
    gccAudio: 0,
    gccEarlyCall: 0,
    gccMode: 0,
    gccSVLR: 0,
    maxFT: 120,
    newZrtc: 1,
    packetMode: 2,
    platform: 2,
    sP2P: 0,
    serverAddr: [{ rtcp, rtcpIPv6: `::FFFF:${rtcp}`, rtp, rtpIPv6: `::FFFF:${rtp}`, tpType: 0 }],
    spTcp: 0,
    srtcp: 0,
    srtpMode,
    supportCallBusy: 0,
    supportHevcDecode: 0,
    tpType: 0,
    video: { codec: [{ name: 'h264', payload: 97 }] },
    rtcpDiff: 0,
    rtcp: [cut(rtcp)],
    rtp: [cut(rtp)],
    status: 0,
  });
}

const TIMEOUT_MS = 15_000;
type Sender = (props: { path: string; params: Json }) => Promise<unknown>;
const senders = new WeakMap<API, Sender>();

/** Thư viện chỉ cho đặt mỗi tên lệnh một lần trên một nick */
function senderOf(api: API): Sender {
  const known = senders.get(api);
  if (known) return known;
  const name = 'superSonaiCall';
  api.custom<unknown, { path: string; params: Json }>(name, async ({ ctx, utils, props }) => {
    // Thư viện khai báo ctx.zpwServiceMap nhưng không hề điền vào, danh sách máy chủ thật nằm ở đây
    const base = ctx.loginInfo?.zpw_service_map_v3?.voice_call?.[0];
    if (!base) throw new Error('Zalo chưa cho nick này gọi trên web');
    const sealed = utils.encodeAES(JSON.stringify(props.params));
    if (!sealed) throw new Error('Không tạo được lệnh gọi Zalo');
    const url = utils.makeURL(`${base}/api/voicecall/${props.path}`, { params: sealed });
    return utils.resolve(await utils.request(url, { method: 'GET' }));
  });
  const sender = (api as unknown as Record<string, Sender>)[name];
  senders.set(api, sender);
  return sender;
}

async function send(api: API, path: string, params: Json): Promise<unknown> {
  const call = senderOf(api);
  let late: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      call({ path, params }),
      new Promise((_, reject) => {
        late = setTimeout(() => reject(new Error('Zalo không trả lời lệnh gọi')), TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(late);
  }
}

export interface MediaOffer {
  callId: number;
  /** Mã nick của bên kia */
  other: string;
  session: string;
  rtpAddress: string;
  rtcpAddress: string;
  extendData: string;
}

/** Trả lời một cuộc gọi đến. Zalo hiểu 0 là nghe máy, 3 là từ chối. */
const ANSWER_ACCEPT = 0;
const ANSWER_DECLINE = 3;
const ENDED = 3;
/** Zalo chưa ghi xong cuộc gọi, báo lại sau */
const NOT_YET = 112;
const REPORT_AGAIN_MS = [1_000, 2_000, 5_000];

export class ZaloCallApi {
  constructor(private readonly api: API) {}

  private get imei(): string {
    return this.api.getContext().imei;
  }
  async open(other: string, callId: number, video: boolean): Promise<Json> {
    const answer = await send(this.api, 'requestcall', {
      calleeId: other,
      callId,
      codec: ZALO_CODEC,
      typeRequest: video ? 3 : 1,
      imei: this.imei,
    });
    const config = parseJson(answer);
    const inner = parseJson(config.data);
    return text(inner.sessId) ? inner : config;
  }
  invite(o: MediaOffer): Promise<unknown> {
    return send(this.api, 'request', {
      calleeId: o.other,
      rtcpAddress: o.rtcpAddress,
      rtpAddress: o.rtpAddress,
      codec: ZALO_CODEC,
      session: o.session,
      callId: o.callId,
      imei: this.imei,
      extendData: o.extendData,
      subCommand: 3,
    });
  }
  ringing(other: string, callId: number): Promise<unknown> {
    return send(this.api, 'ringring', { callerId: other, callId, status: 0, imei: this.imei });
  }
  answer(o: MediaOffer): Promise<unknown> {
    return this.reply(o, ANSWER_ACCEPT, ZALO_CODEC);
  }
  /** Các ô trống phải là chữ rỗng thì Zalo mới nhận */
  decline(other: string, callId: number, session: string): Promise<unknown> {
    const none = { rtpAddress: '', rtcpAddress: '', extendData: '' };
    return this.reply({ other, callId, session, ...none }, ANSWER_DECLINE, '');
  }
  private reply(o: MediaOffer, status: number, codec: string): Promise<unknown> {
    return send(this.api, 'answer', {
      callerId: o.other,
      callId: o.callId,
      status,
      codec,
      rtcpAddress: o.rtcpAddress,
      rtpAddress: o.rtpAddress,
      session_id: o.session,
      extendData: o.extendData,
      subCommand: 3,
      imei: this.imei,
    });
  }
  /** Báo đã nhận được tin bên kia nghe máy */
  confirm(other: string, callId: number): Promise<unknown> {
    return send(this.api, 'answerack', { calleeId: other, callId, status: 0, imei: this.imei });
  }
  cancel(other: string, callId: number, video: boolean): Promise<unknown> {
    return send(this.api, 'cancel', {
      callerId: other,
      callId,
      callType: video ? 1 : 0,
      status: 0,
      imei: this.imei,
    });
  }
  end(other: string, callId: number): Promise<unknown> {
    return send(this.api, 'endcall', { uidTo: other, callId, status: ENDED, imei: this.imei });
  }
  /** Báo cuộc gọi đã nói bao lâu, ứng dụng Zalo cũng gửi sau khi tắt máy */
  async report(other: string, callId: number, out: boolean, seconds: number): Promise<void> {
    const log = {
      call_id: callId,
      partner_id: other,
      status: 0,
      logdata: '{}',
      duration: seconds,
      role: out ? 1 : 0,
      imei: this.imei,
    };
    for (const pause of [...REPORT_AGAIN_MS, 0]) {
      try {
        await send(this.api, 'logendcall', log);
        return;
      } catch (err) {
        const refused = err instanceof ZaloApiError && err.code !== null && err.code !== NOT_YET;
        if (refused || !pause) throw err;
        await new Promise((next) => setTimeout(next, pause));
      }
    }
  }
}

export const newCallId = (): number => crypto.randomInt(1, 0x7fff_ffff);

// ---- Tin báo cuộc gọi trên đường nhận tin ----

export interface CallPush {
  act: string;
  data: Json;
  params: Json;
}
const CMD_CONTROL = 601;
/** Tin báo cũ hơn mức này là của cuộc gọi đã xong */
const MAX_AGE_MS = 60_000;

function open(sealed: string, encrypt: number, key: string): Buffer {
  if (encrypt === 1) return zlib.inflateSync(Buffer.from(sealed, 'base64'));
  const raw = Buffer.from(decodeURIComponent(sealed), 'base64');
  const secret = Buffer.from(key, 'base64');
  const kind = `aes-${secret.length * 8}-gcm` as crypto.CipherGCMTypes;
  const box = crypto.createDecipheriv(kind, secret, raw.subarray(0, 16));
  box.setAAD(raw.subarray(16, 32));
  box.setAuthTag(raw.subarray(raw.length - 16));
  const plain = Buffer.concat([box.update(raw.subarray(32, raw.length - 16)), box.final()]);
  return encrypt === 3 ? plain : zlib.inflateSync(plain);
}

/** Mã nick dài hơn 16 chữ số, phải để dạng chữ thì mới không bị làm tròn */
const keepLongIds = (json: string): string =>
  json.replace(/([:[,]\s*)(\d{16,})(?=\s*[,}\]])/g, '$1"$2"');

/** Thư viện bỏ qua tin báo cuộc gọi nên phải tự đọc từ dữ liệu gốc của kết nối */
export function readCallPushes(frame: Buffer, key: string): CallPush[] {
  if (frame.length < 5 || frame[0] !== 1 || frame.readUInt16LE(1) !== CMD_CONTROL) return [];
  const outer = parseJson(frame.toString('utf8', 4));
  const { data, encrypt } = outer;
  if (typeof data !== 'string' || typeof encrypt !== 'number') return [];
  const plain = encrypt === 0 ? data : open(data, encrypt, key).toString('utf8');
  const inner = parseJson(parseJson(plain).data);
  if (!Array.isArray(inner.controls)) return [];
  return inner.controls.flatMap((c: unknown): CallPush[] => {
    const content = parseJson(parseJson(c).content);
    if (content.act_type !== 'voip') return [];
    const body = content.data;
    const data = parseJson(typeof body === 'string' ? keepLongIds(body) : body);
    const ts = Number(data.ts ?? content.ts) || 0;
    if (ts && Date.now() - ts > MAX_AGE_MS) return [];
    return [{ act: text(content.act), data, params: parseJson(data.params) }];
  });
}
