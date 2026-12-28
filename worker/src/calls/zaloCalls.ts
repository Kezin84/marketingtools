import { ThreadType, type API } from 'zca-js';
import { getNotificationSettings } from '../db/firebase';
import { addZaloCall, requireLive, setZaloCallHook, zaloPerson } from '../zalo/zaloChat';
import { listZaloAccounts } from '../zalo/zaloAccounts';
import { chatIdOf, parseChatId } from '../zalo/zaloMessage';
import {
  addCall,
  isAccountBusy,
  pushIncomingCall,
  registerCallDriver,
  type CallEnd,
  type CallHandle,
  type LiveCall,
} from './callHub';
import { Srtp, SRTP_MASTER } from './srtp';
import {
  extendData,
  id32,
  newCallId,
  parseJson,
  readCallPushes,
  text,
  ZaloCallApi,
  type CallPush,
  type Json,
} from './zaloCallApi';
import { ZaloMedia, type Seals } from './zaloMedia';
import { parseAddress, ZaloRelay, type RelayServer } from './zaloRelay';

/**
 * Gọi thoại và video Zalo cho từng người. Worker nói chuyện với Zalo như ứng dụng Zalo, còn micro,
 * loa và camera là của trang SUPER SONAI đang mở, nối với worker qua MediaLink.
 */
interface Ongoing {
  account: string;
  api: ZaloCallApi;
  callId: number;
  /** Mã nick của bên kia */
  other: string;
  out: boolean;
  video: boolean;
  session: string;
  /** Mã 32 bit của mình và của bên kia trong cuộc gọi này */
  me: number;
  peer: number;
  servers: RelayServer[];
  /** Bên gọi muốn mã hóa thêm một lớp */
  srtpMode: number;
  handle: CallHandle;
  media: ZaloMedia;
  relay: ZaloRelay | null;
  answered: boolean;
  /** Đã mời, máy bên kia có thể đã thấy cuộc gọi */
  invited: boolean;
  /** Bên kia nghe máy trước khi mình kịp vào máy trung chuyển */
  early: CallPush | null;
}

const ongoing = new Map<string, Ongoing>();
const refOf = (account: string, callId: number): string => `${account}:${callId}`;
const SRTP_STANDARD = 1;
/** Zalo báo bên kia đang bận */
const STATUS_BUSY = 1;
const NOT_READY = 'Zalo chưa cho nick này gọi, thử lại sau';

const nickOf = (id: string): string => {
  const a = listZaloAccounts().find((x) => x.id === id);
  return a?.note || a?.name || 'Zalo';
};
const quiet =
  (what: string) =>
  (err: Error): void =>
    console.warn(`[Call][zalo] ${what}: ${err.message}`);

/** Zalo ghi máy trung chuyển theo nhiều kiểu, tùy bên gọi hay bên nghe */
function serversOf(...sources: unknown[]): RelayServer[] {
  return sources.flatMap((source): RelayServer[] => {
    const list: unknown = typeof source === 'string' ? parseJson(source) : source;
    return (Array.isArray(list) ? list : [list]).flatMap((item: unknown): RelayServer[] => {
      const s = parseJson(item);
      const pairs = [
        [s.rtpaddr ?? s.rtp, s.rtcpaddr ?? s.rtcp],
        [s.rtpaddr2, s.rtcpaddr2],
        [s.rtpAddress ?? s.rtpIP, s.rtcpAddress ?? s.rtcpIP],
      ];
      return pairs
        .filter(([rtp]) => parseAddress(rtp))
        .map(([rtp, rtcp]) => ({ rtp: text(rtp), rtcp: text(rtcp) || text(rtp) }));
    });
  });
}

const sealsOf = (session: string): Seals | null => {
  const master = Buffer.from(session);
  return master.length < SRTP_MASTER ? null : { audio: new Srtp(master), video: new Srtp(master) };
};

function track(
  c: Omit<Ongoing, 'handle' | 'media' | 'relay' | 'answered' | 'invited' | 'early'>,
  who: { name: string; avatar: string; owner?: string }
): Ongoing {
  const media = new ZaloMedia(() => undefined);
  const call: Omit<Ongoing, 'handle'> & { handle?: CallHandle } = {
    ...c,
    media,
    relay: null,
    answered: false,
    invited: false,
    early: null,
  };
  const full = (): Ongoing => call as Ongoing;
  call.handle = addCall({
    ref: String(c.callId),
    platform: 'zalo',
    account: c.account,
    nick: nickOf(c.account),
    chat: chatIdOf(c.other, ThreadType.User),
    video: c.video,
    ...who,
    link: {
      accept: () => accept(full()),
      finish: (end, seconds) => finish(full(), end, seconds),
      ended: (end, seconds) => note(full(), end, seconds),
    },
  });
  call.handle.signal({ type: 'media', key: media.link.key });
  ongoing.set(refOf(c.account, c.callId), full());
  return full();
}

function drop(c: Ongoing): void {
  ongoing.delete(refOf(c.account, c.callId));
  c.media.close();
}

async function join(c: Ongoing): Promise<ZaloRelay> {
  const relay = new ZaloRelay({
    callee: !c.out,
    me: c.me,
    peer: c.peer,
    callId: c.callId,
    session: c.session,
    video: c.video,
    servers: c.servers,
  });
  c.media.connect(relay, {
    me: c.me,
    video: c.video,
    seals: sealsOf(c.session),
    sealed: c.srtpMode === SRTP_STANDARD,
  });
  await relay.connect();
  if (c.handle.view.phase === 'ended') {
    relay.close();
    throw new Error('Cuộc gọi đã kết thúc');
  }
  c.relay = relay;
  return relay;
}
const offerOf = (c: Ongoing, relay: ZaloRelay) => ({
  callId: c.callId,
  other: c.other,
  session: c.session,
  rtpAddress: relay.rtpAddress,
  rtcpAddress: relay.rtcpAddress,
  extendData: extendData(c.video, relay.rtpAddress, relay.rtcpAddress, c.srtpMode),
});

function talk(c: Ongoing): void {
  c.media.talk();
  c.handle.update({ phase: 'talking' });
  c.handle.signal({ type: 'ready' });
}

// ---- Gọi đi ----

async function start(input: {
  account: string;
  chat: string;
  video: boolean;
  owner: string;
}): Promise<LiveCall> {
  const { account, chat, video, owner } = input;
  const live = requireLive(account);
  const { threadId: other, type } = parseChatId(chat);
  if (type !== ThreadType.User) throw new Error('Chỉ gọi được cho từng người');
  const api = new ZaloCallApi(live.api);
  const callId = newCallId();
  const config = await api.open(other, callId, video);
  const session = text(config.sessId);
  const me = id32(config.fromId);
  const servers = serversOf({ rtpIP: config.rtpIP, rtcpIP: config.rtcpIP }, config.servers);
  if (!session || !me || !servers.length) {
    console.warn(`[Call][zalo] Zalo trả lời thiếu: ${Object.keys(config).join(', ') || 'rỗng'}`);
    throw new Error(NOT_READY);
  }
  const person = await zaloPerson(account, chat).catch(() => ({ name: '', avatar: '' }));
  const c = track(
    {
      account,
      api,
      callId,
      other,
      out: true,
      video,
      session,
      me,
      peer: id32(config.toId),
      servers,
      srtpMode: Number(config.srtpMode) === SRTP_STANDARD ? SRTP_STANDARD : 0,
    },
    { name: person.name || 'Người dùng Zalo', avatar: person.avatar, owner }
  );
  invite(c).catch((err: Error) => fail(c, err));
  return c.handle.view;
}

async function invite(c: Ongoing): Promise<void> {
  const relay = await join(c);
  c.invited = true;
  await c.api.invite(offerOf(c, relay));
  if (c.early) onAnswer(c, c.early);
}

function onAnswer(c: Ongoing, push: CallPush): void {
  if (c.answered) return;
  const status = Number(push.data.status ?? 0);
  if (status !== 0) {
    drop(c);
    c.handle.end(status === STATUS_BUSY ? 'busy' : 'declined');
    return;
  }
  if (!c.relay) {
    c.early = push;
    return;
  }
  c.answered = true;
  const extra = extraOf(push);
  if (Number(extra.srtpMode) === SRTP_STANDARD) c.media.seal(true);
  c.relay.follow(push.data.rtpAddress ?? push.params.rtpAddress);
  c.api.confirm(c.other, c.callId).catch(quiet('Báo đã nối máy lỗi'));
  talk(c);
}
const extraOf = (p: CallPush): Json => parseJson(p.params.extendData ?? p.data.extendData);

// ---- Gọi đến ----

async function ring(account: string, api: API, push: CallPush): Promise<void> {
  const { data, params } = push;
  const callId = id32(data.callId);
  const other = text(data.uidN) || text(data.uidFrom) || text(data.fromId);
  const session = text(data.session) || text(params.sessId);
  if (!callId || !/^\d{1,30}$/.test(other) || other === api.getOwnId()) return;
  // Đang nghe cuộc khác: để điện thoại của người dùng tự đổ chuông, không từ chối thay
  if (isAccountBusy('zalo', account) || ongoing.has(refOf(account, callId))) return;
  const extra = extraOf(push);
  const { video: offer } = params as { video?: { enable?: unknown } };
  const video =
    Number(extra.callType ?? data.callType) === 1 ||
    (extra.callType === undefined && Number(offer?.enable) === 1);
  // Vào đúng máy trung chuyển bên gọi đang chờ, không có mới dùng danh sách phụ
  const chosen = serversOf(data, params);
  const servers = chosen.length ? chosen : serversOf(extra.serverResult, extra.serverAddr);
  if (!session || !servers.length) {
    console.warn(`[Call][zalo] Cuộc gọi đến thiếu thông tin: ${Object.keys(data).join(', ')}`);
    return;
  }
  const calls = new ZaloCallApi(api);
  const c = track(
    {
      account,
      api: calls,
      callId,
      other,
      out: false,
      video,
      session,
      me: id32(data.uidTo),
      peer: id32(data.uidFrom),
      servers,
      srtpMode: Number(extra.srtpMode) === SRTP_STANDARD ? SRTP_STANDARD : 0,
    },
    { name: 'Người dùng Zalo', avatar: '' }
  );
  calls.ringing(other, callId).catch(quiet('Báo đổ chuông lỗi'));
  const chat = chatIdOf(other, ThreadType.User);
  const person = await zaloPerson(account, chat).catch(() => null);
  if (c.handle.view.phase !== 'ringing') return;
  if (person?.name) c.handle.update(person);
  if (!getNotificationSettings().notifyDm) return;
  pushIncomingCall(c.handle.view, {
    platform: 'zalo',
    tag: `zalo_${account}_${chat}`,
    url: `/zalo/chat?acc=${encodeURIComponent(account)}&chat=${chat}`,
    ref: { c: chat },
  });
}

async function accept(c: Ongoing): Promise<void> {
  try {
    const relay = await join(c);
    c.answered = true;
    await c.api.answer(offerOf(c, relay));
    talk(c);
  } catch (err) {
    drop(c);
    throw err;
  }
}

// ---- Hết cuộc gọi ----

function fail(c: Ongoing, err: Error): void {
  if (c.handle.view.phase === 'ended') return;
  console.warn(`[Call][zalo] ${c.handle.view.nick}: ${err.message}`);
  c.handle.end('failed', err.message);
  void finish(c, 'failed', talked(c)).catch(quiet('Báo tắt máy lỗi'));
}
const talked = ({ handle: { view } }: Ongoing): number =>
  view.talkAt ? Math.round((Date.now() - view.talkAt) / 1000) : 0;

function report(c: Ongoing, seconds: number): void {
  c.api.report(c.other, c.callId, c.out, seconds).catch(quiet('Báo thời lượng cuộc gọi lỗi'));
}

/** Zalo để ứng dụng đang gọi tự ghi cuộc gọi vào khung chat */
function note(c: Ongoing, end: CallEnd, seconds: number): void {
  // Chưa mời được thì bên kia chưa hề thấy cuộc gọi
  if (c.out && !c.invited) return;
  const talking = Boolean(c.handle.view.talkAt);
  const refused = end === 'declined' || end === 'busy';
  addZaloCall(c.account, chatIdOf(c.other, ThreadType.User), {
    ref: c.callId,
    at: c.handle.view.at,
    mine: c.out,
    video: c.video,
    result: talking
      ? 'answered'
      : refused
        ? 'declined'
        : end === 'elsewhere'
          ? undefined
          : 'missed',
    seconds,
  });
}

async function finish(c: Ongoing, end: CallEnd, seconds: number): Promise<void> {
  drop(c);
  const { api, other, callId, session, video } = c;
  if (c.answered) {
    await api.end(other, callId).catch(quiet('Báo tắt máy lỗi'));
    report(c, seconds);
  } else if (c.out) await api.cancel(other, callId, video);
  // Đổ chuông mãi không ai nghe thì bên gọi tự tắt
  else if (end !== 'missed') {
    await api.decline(other, callId, session).catch(() => api.cancel(other, callId, video));
  }
}

const ENDS = new Set([
  'end_call',
  'endcall',
  'end',
  'finish',
  'cancel',
  'reject',
  'timeout',
  'busy',
]);

function onPush(account: string, api: API, push: CallPush): void {
  const { act, data, params } = push;
  if (act === 'request') {
    ring(account, api, push).catch(quiet('Cuộc gọi đến lỗi'));
    return;
  }
  const c = ongoing.get(refOf(account, id32(data.callId ?? params.callId)));
  if (!c) return;
  if (act === 'ring_ring') {
    if (c.out && c.handle.view.phase === 'calling') c.handle.update({ phase: 'ringing' });
  } else if (act === 'answer') {
    if (c.out) onAnswer(c, push);
    else if (!c.answered) {
      // Đã nghe hoặc từ chối bằng ứng dụng Zalo ở máy khác
      drop(c);
      c.handle.end(Number(data.status ?? 0) === 0 ? 'elsewhere' : 'declined');
    }
  } else if (act === 'mute_audio') {
    const muted = Number(params.type ?? data.type);
    if (muted === 0 || muted === 1) c.handle.signal({ type: 'muted', on: muted === 1 });
  } else if (ENDS.has(act)) {
    drop(c);
    if (c.answered) {
      report(c, talked(c));
      c.handle.end('hangup');
    } else if (c.out) c.handle.end(act === 'busy' ? 'busy' : 'declined');
    else c.handle.end('missed');
  }
}

export function registerZaloCalls(): void {
  registerCallDriver('zalo', { start });
  setZaloCallHook((account, api, frame, key) => {
    try {
      for (const push of readCallPushes(frame, key)) onPush(account, api, push);
    } catch (err) {
      console.warn(`[Call][zalo] Không đọc được tin báo cuộc gọi: ${(err as Error).message}`);
    }
  });
}
