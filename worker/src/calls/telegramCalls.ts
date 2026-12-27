import crypto from 'node:crypto';
import bigInt from 'big-integer';
import { Api, type TelegramClient } from 'teleproto';
import { Raw } from 'teleproto/events';
import { localVault } from '../db/localStore';
import { accountManager } from '../telegram/accountManager';
import { chatTitleOf } from '../telegram/messageDoc';
import {
  addCall,
  isAccountBusy,
  pushIncomingCall,
  registerCallDriver,
  type CallEnd,
  type CallHandle,
  type CallLink,
  type LiveCall,
} from './callHub';
import { CallChannel } from './telegramCallChannel';
import { CallKey } from './telegramCallKey';

/**
 * Gọi thoại và video Telegram. Worker lo phần báo cho máy chủ Telegram và khóa mã hóa, còn tiếng và
 * hình đi thẳng từ trình duyệt đang mở SUPER SONAI tới máy bên kia, không qua điện thoại.
 */
/** Đời giao thức mà web nói được, cũng là đời Telegram Web dùng */
const VERSION = '13.0.0';
const protocol = (): Api.PhoneCallProtocol =>
  new Api.PhoneCallProtocol({
    udpP2p: true,
    udpReflector: true,
    minLayer: 65,
    maxLayer: 92,
    libraryVersions: [VERSION],
  });
const canTalk = (p: Api.TypePhoneCallProtocol): boolean => p.libraryVersions.includes(VERSION);

const REASONS: Record<CallEnd, () => Api.TypePhoneCallDiscardReason> = {
  hangup: () => new Api.PhoneCallDiscardReasonHangup(),
  missed: () => new Api.PhoneCallDiscardReasonMissed(),
  declined: () => new Api.PhoneCallDiscardReasonBusy(),
  busy: () => new Api.PhoneCallDiscardReasonBusy(),
  failed: () => new Api.PhoneCallDiscardReasonDisconnect(),
  elsewhere: () => new Api.PhoneCallDiscardReasonHangup(),
};
const OLD_APP = 'Ứng dụng Telegram bên kia đời cũ, chưa gọi được từ đây';

interface Ongoing {
  account: string;
  client: TelegramClient;
  id: bigInt.BigInteger;
  accessHash: bigInt.BigInteger;
  out: boolean;
  handle: CallHandle;
  key: CallKey | null;
  /** Mã băm khóa của người gọi đến, giữ từ lúc đổ chuông */
  promised?: Buffer;
  answered: boolean;
  channel: CallChannel | null;
  /** Tin bắt tay tới trước khi có khóa */
  early: Buffer[];
}

const ongoing = new Map<string, Ongoing>();
/** Trạng thái tới trước khi lệnh gọi đi kịp trả lời */
const ahead = new Map<string, Api.TypePhoneCall>();

const refOf = (account: string, id: { toString(): string }): string => `${account}:${id}`;
const inputOf = (c: Ongoing): Api.InputPhoneCall =>
  new Api.InputPhoneCall({ id: c.id, accessHash: c.accessHash });

/** Gọi điện chỉ được với người, trả về lý do dễ hiểu */
function explain(err: unknown): Error {
  const raw = String((err as { errorMessage?: string }).errorMessage || (err as Error).message);
  if (/USER_PRIVACY_RESTRICTED/.test(raw)) {
    return new Error('Người này không cho phép nick của bạn gọi (cài đặt quyền riêng tư của họ)');
  }
  if (/USER_IS_BLOCKED|USER_BLOCKED/.test(raw))
    return new Error('Một trong hai bên đang chặn nhau');
  if (/PARTICIPANT_VERSION_OUTDATED/.test(raw)) return new Error(OLD_APP);
  if (/CALL_ALREADY_(ACCEPTED|DECLINED)|CALL_PEER_INVALID/.test(raw)) {
    return new Error('Cuộc gọi đã kết thúc');
  }
  if (/FLOOD/.test(raw)) return new Error('Nick này gọi nhiều quá, Telegram bắt chờ một lúc');
  return new Error(raw);
}

async function makeKey(client: TelegramClient): Promise<CallKey> {
  const dh = await client.invoke(new Api.messages.GetDhConfig({ version: 0, randomLength: 256 }));
  if (!(dh instanceof Api.messages.DhConfig)) throw new Error('Telegram chưa đưa số tạo khóa');
  return new CallKey({ p: Buffer.from(dh.p), g: dh.g, random: Buffer.from(dh.random) });
}

function parseConfig(json: Api.TypeDataJSON | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(json?.data || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

interface IceServer {
  urls: string[];
  username: string;
  credential: string;
}
function serversOf(list: Api.TypePhoneConnection[], direct: boolean): IceServer[] {
  return list.flatMap((c) => {
    if (!(c instanceof Api.PhoneConnectionWebrtc)) return [];
    const hosts = [c.ip, c.ipv6 && `[${c.ipv6.replace(/^\[|\]$/g, '')}]`].filter(Boolean);
    const urls = hosts.flatMap((h) => [
      ...(c.turn ? [`turn:${h}:${c.port}`] : []),
      ...(c.stun && direct ? [`stun:${h}:${c.port}`] : []),
    ]);
    return urls.length ? [{ urls, username: c.username, credential: c.password }] : [];
  });
}

function drop(c: Ongoing): void {
  c.channel?.close();
  c.channel = null;
  c.early = [];
  ongoing.delete(refOf(c.account, c.id));
}

/** Hai bên đã có khóa: mở kênh bắt tay rồi giao cho trình duyệt nối tiếng */
async function connect(c: Ongoing, call: Api.PhoneCall): Promise<void> {
  if (c.channel || !c.key) return;
  if (!canTalk(call.protocol)) throw new Error(OLD_APP);
  if (!c.out) c.key.combine(Buffer.from(call.gAOrB), c.promised);
  if (c.key.fingerprint.toString() !== call.keyFingerprint.toString()) {
    throw new Error('Khóa cuộc gọi không khớp');
  }
  const own = parseConfig(call.customParameters);
  const common =
    'network_signaling_nosctp' in own
      ? {}
      : parseConfig(await c.client.invoke(new Api.phone.GetCallConfig()).catch(() => undefined));
  if (c.handle.view.phase === 'ended') return;
  const config = { ...common, ...own };
  const ms = (name: string): number | undefined => {
    const v = Number(config[name]);
    return v >= 1 && v <= 60_000 ? v : undefined;
  };
  const timing = {
    init: ms('network_sctp_t1_init_ms') ?? 400,
    cookie: ms('network_sctp_t1_cookie_ms') ?? 400,
    max: ms('network_sctp_max_backoff_ms') ?? 750,
  };
  // Nick đi qua proxy thì không để máy bên kia thấy địa chỉ mạng thật của trình duyệt
  const direct = Boolean(call.p2pAllowed) && !localVault.getById(c.account)?.proxy?.enabled;
  c.handle.update({ phase: 'connecting' });
  c.handle.signal({
    type: 'start',
    out: c.out,
    relayOnly: !direct,
    servers: serversOf(call.connections, direct),
  });
  let pending = 0;
  c.channel = new CallChannel({
    key: c.key.key,
    out: c.out,
    reliable: config.network_signaling_nosctp !== true,
    timing,
    onMessage: (message) => c.handle.signal({ type: 'peer', message }),
    send: (packet) => {
      // Mất mạng thì kênh tự gửi lại, đừng để các gói lặp dồn thành hàng dài
      if (pending >= 64) return;
      pending++;
      c.client
        .invoke(new Api.phone.SendSignalingData({ peer: inputOf(c), data: packet }))
        .catch((err: Error) => console.warn(`[Call][telegram] Gửi tin bắt tay lỗi: ${err.message}`))
        .finally(() => pending--);
    },
  });
  for (const data of c.early.splice(0)) c.channel.receive(data);
}

function fail(c: Ongoing, err: unknown): void {
  if (c.handle.view.phase === 'ended') return;
  const { message } = explain(err);
  console.warn(`[Call][telegram] ${c.handle.view.nick}: ${message}`);
  c.handle.end('failed', message);
  void finish(c, 'failed', 0);
}

async function finish(c: Ongoing, end: CallEnd, seconds: number): Promise<void> {
  drop(c);
  // Gọi đi mà tắt trước khi bên kia nghe thì với họ là cuộc gọi nhỡ
  const how = end === 'hangup' && c.out && !c.answered ? 'missed' : end;
  await c.client.invoke(
    new Api.phone.DiscardCall({
      peer: inputOf(c),
      duration: seconds,
      reason: REASONS[how](),
      connectionId: bigInt.zero,
    })
  );
}

const linkOf = (get: () => Ongoing): CallLink => ({
  accept: () => accept(get()),
  finish: (end, seconds) => finish(get(), end, seconds),
  receive: (data) => fromPage(get(), data),
});

function fromPage(c: Ongoing, data: unknown): void {
  const { type, message } = (data || {}) as { type?: string; message?: unknown };
  if (type === 'peer' && message && typeof message === 'object') c.channel?.send(message);
  else if (type === 'connected') c.handle.update({ phase: 'talking' });
}

async function accept(c: Ongoing): Promise<void> {
  try {
    c.key = await makeKey(c.client);
    c.answered = true;
    await c.client.invoke(
      new Api.phone.AcceptCall({ peer: inputOf(c), gB: c.key.mine, protocol: protocol() })
    );
  } catch (err) {
    drop(c);
    throw explain(err);
  }
}

async function start(input: {
  account: string;
  chat: string;
  video: boolean;
  owner: string;
}): Promise<LiveCall> {
  const { account, chat, video, owner } = input;
  const client = accountManager.requireOnlineClient(account);
  const peer = await accountManager.resolveInputPeer(client, chat);
  if (!(peer instanceof Api.InputPeerUser)) throw new Error('Chỉ gọi được cho từng người');
  const person = await client.getEntity(peer).catch(() => null);
  try {
    const key = await makeKey(client);
    const { phoneCall } = await client.invoke(
      new Api.phone.RequestCall({
        userId: new Api.InputUser({ userId: peer.userId, accessHash: peer.accessHash }),
        randomId: crypto.randomBytes(4).readInt32LE(0),
        gAHash: key.commitment,
        protocol: protocol(),
        ...(video ? { video: true } : {}),
      })
    );
    if (!(phoneCall instanceof Api.PhoneCallWaiting))
      throw new Error('Telegram không nhận cuộc gọi');
    const c = track(account, client, phoneCall, true, {
      chat,
      name: chatTitleOf(person, chat),
      video,
      owner,
    });
    c.key = key;
    const early = ahead.get(refOf(account, c.id));
    ahead.clear();
    if (early) onCall(account, client, early);
    return c.handle.view;
  } catch (err) {
    throw explain(err);
  }
}

function track(
  account: string,
  client: TelegramClient,
  call: Api.PhoneCallWaiting | Api.PhoneCallRequested,
  out: boolean,
  who: { chat: string; name: string; video: boolean; owner?: string }
): Ongoing {
  // Phần nối với hub cần chính cuộc gọi, nên tạo sau một bước
  const c: Omit<Ongoing, 'handle'> & { handle?: CallHandle } = {
    account,
    client,
    id: call.id,
    accessHash: call.accessHash,
    out,
    key: null,
    answered: false,
    channel: null,
    early: [],
  };
  c.handle = addCall({
    ref: call.id.toString(),
    platform: 'telegram',
    account,
    nick: localVault.getById(account)?.nick || account,
    ...who,
    link: linkOf(() => c as Ongoing),
  });
  ongoing.set(refOf(account, call.id), c as Ongoing);
  return c as Ongoing;
}

async function ring(
  account: string,
  client: TelegramClient,
  call: Api.PhoneCallRequested
): Promise<void> {
  const peer = new Api.InputPhoneCall({ id: call.id, accessHash: call.accessHash });
  const chat = call.adminId.toString();
  if (isAccountBusy('telegram', account)) {
    await client.invoke(
      new Api.phone.DiscardCall({
        peer,
        duration: 0,
        reason: new Api.PhoneCallDiscardReasonBusy(),
        connectionId: bigInt.zero,
      })
    );
    return;
  }
  const c = track(account, client, call, false, {
    chat,
    name: chat,
    video: Boolean(call.video),
  });
  c.promised = Buffer.from(call.gAHash);
  client
    .invoke(new Api.phone.ReceivedCall({ peer }))
    .catch((err: Error) => console.warn(`[Call][telegram] Báo đổ chuông lỗi: ${err.message}`));
  const name = await client
    .getEntity(call.adminId)
    .then((e) => chatTitleOf(e, chat))
    .catch(() => chat);
  if (c.handle.view.phase !== 'ringing') return;
  c.handle.update({ name });
  const convId = `${account}__${chat}`;
  pushIncomingCall(c.handle.view, {
    platform: 'telegram',
    tag: convId,
    url: `/inbox?conv=${encodeURIComponent(convId)}`,
    ref: { c: chat },
  });
}

/** Bên kia vừa nghe máy: chốt khóa rồi báo cho máy chủ */
async function confirm(c: Ongoing, call: Api.PhoneCallAccepted): Promise<void> {
  if (c.answered || !c.key) return;
  c.answered = true;
  if (!canTalk(call.protocol)) throw new Error(OLD_APP);
  c.handle.update({ phase: 'connecting' });
  c.key.combine(Buffer.from(call.gB));
  const { phoneCall } = await c.client.invoke(
    new Api.phone.ConfirmCall({
      peer: inputOf(c),
      gA: c.key.mine,
      keyFingerprint: bigInt(c.key.fingerprint.toString()),
      protocol: protocol(),
    })
  );
  if (phoneCall instanceof Api.PhoneCall) await connect(c, phoneCall);
}

function onCall(account: string, client: TelegramClient, call: Api.TypePhoneCall): void {
  const key = refOf(account, call.id);
  const c = ongoing.get(key);
  if (call instanceof Api.PhoneCallRequested) {
    if (!c) {
      ring(account, client, call).catch((err) =>
        console.warn(`[Call][telegram] Cuộc gọi đến lỗi: ${explain(err).message}`)
      );
    }
    return;
  }
  if (!c) {
    ahead.set(key, call);
    if (ahead.size > 20) ahead.clear();
    return;
  }
  if (call instanceof Api.PhoneCallWaiting) {
    if (c.out && call.receiveDate && c.handle.view.phase === 'calling') {
      c.handle.update({ phase: 'ringing' });
    }
  } else if (call instanceof Api.PhoneCallDiscarded) {
    drop(c);
    const { reason } = call;
    const declined = reason instanceof Api.PhoneCallDiscardReasonBusy;
    if (reason instanceof Api.PhoneCallDiscardReasonMissed) c.handle.end('missed');
    else if (declined) c.handle.end(c.out ? 'busy' : 'elsewhere');
    else if (reason instanceof Api.PhoneCallDiscardReasonDisconnect && !c.handle.view.talkAt)
      c.handle.end('failed', 'Hai máy không nối được với nhau');
    else c.handle.end('hangup');
  } else if (!c.out && !c.answered) {
    // Đã nghe bằng ứng dụng Telegram ở máy khác
    drop(c);
    c.handle.end('elsewhere');
  } else if (call instanceof Api.PhoneCallAccepted) {
    confirm(c, call).catch((err) => fail(c, err));
  } else if (call instanceof Api.PhoneCall) {
    connect(c, call).catch((err) => fail(c, err));
  }
}

/** Telegram cho tắt nhận cuộc gọi theo từng thiết bị. Worker cũng là một thiết bị nên phải bật. */
async function allowCalls(client: TelegramClient): Promise<void> {
  const { authorizations } = await client.invoke(new Api.account.GetAuthorizations());
  if (!authorizations.find((a) => a.current)?.callRequestsDisabled) return;
  await client.invoke(
    new Api.account.ChangeAuthorizationSettings({ hash: bigInt.zero, callRequestsDisabled: false })
  );
}

export const ALLOW_CALLS_AFTER_MS = 20_000;

export function attachCallListener(account: string, client: TelegramClient): void {
  client.addEventHandler(
    (update: Api.TypeUpdate) => {
      if (update instanceof Api.UpdatePhoneCall) onCall(account, client, update.phoneCall);
      else if (update instanceof Api.UpdatePhoneCallSignalingData) {
        const c = ongoing.get(refOf(account, update.phoneCallId));
        if (!c) return;
        const data = Buffer.from(update.data);
        if (c.channel) c.channel.receive(data);
        else if (c.early.length < 100) c.early.push(data);
      }
    },
    new Raw({ types: [Api.UpdatePhoneCall, Api.UpdatePhoneCallSignalingData] })
  );
  setTimeout(() => {
    if (!client.connected) return;
    allowCalls(client).catch((err: Error) =>
      console.warn(`[Call][${account}] Chưa bật được nhận cuộc gọi: ${err.message}`)
    );
  }, ALLOW_CALLS_AFTER_MS);
}

export const registerTelegramCalls = (): void => registerCallDriver('telegram', { start });
