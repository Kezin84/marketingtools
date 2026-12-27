import crypto from 'node:crypto';
import { getNotificationSettings } from '../db/firebase';
import { getAvatars, listConversations } from '../facebook/facebookService';
import { getFacebookState } from '../facebook/facebookStore';
import {
  acceptPageCall,
  askCallPermission,
  callPermission,
  canPageCall,
  connectPageCall,
  endPageCall,
  setPageCallListener,
  updatePageCall,
  type CallSession,
  type CallTrack,
  type PageCallEvent,
} from '../facebook/pageCallApi';
import type { ChatPush } from '../utils/chatPush';
import {
  addCall,
  pushCallNote,
  pushIncomingCall,
  registerCallDriver,
  type CallEnd,
  type CallHandle,
  type LiveCall,
} from './callHub';

/**
 * Gọi thoại và video với khách của Trang. Worker chỉ chuyển lời mời nối máy giữa trình duyệt và Meta,
 * còn tiếng và hình đi thẳng từ trình duyệt tới Meta.
 */
interface Ongoing {
  page: string;
  customer: string;
  /** Mã cuộc gọi của Meta, rỗng = đang gọi đi, Meta chưa trả lời */
  call: string;
  out: boolean;
  handle: CallHandle;
  /** Trình duyệt đã gửi lời mời đầu tiên */
  offered: boolean;
  /** Bên kia đã nghe, hoặc mình đã bấm nghe */
  accepted: boolean;
  connected: boolean;
  /** Mỗi lần đổi tiếng, hình thì tăng một. Meta bỏ qua lần đổi có số cũ. */
  version: number;
}
interface Person {
  name: string;
  avatar: string;
  /** Mã cuộc trò chuyện, để bấm thông báo là mở đúng khách */
  conv: string;
}

const RING_MS = 90_000;
const EARLY_MS = 30_000;
const ongoing = new Set<Ongoing>();
/** Tin báo tới trước khi biết mã cuộc gọi vừa bấm */
const early: Array<{ at: number; ev: PageCallEvent & { call: string } }> = [];
const rung = new Set<string>();

const nickOf = (page: string): string =>
  getFacebookState().pages.find((p) => p.id === page)?.name || 'Trang';
const quiet =
  (what: string) =>
  (err: Error): void =>
    console.warn(`[Call][page] ${what}: ${err.message}`);

async function personOf(page: string, customer: string): Promise<Person> {
  const [list, faces] = await Promise.all([
    listConversations(page).catch(() => null),
    getAvatars(page, [customer]).catch(() => null),
  ]);
  const c = list?.items.find((x) => x.customerId === customer);
  return {
    name: c?.customerName || 'Khách Messenger',
    avatar: faces?.urls[customer] || '',
    conv: c?.id || '',
  };
}

const placeOf = (
  customer: string,
  person: Person
): { platform: 'page'; tag: string; url: string; ref: ChatPush['ref'] } => ({
  platform: 'page',
  tag: `fb_${person.conv || customer}`,
  url: person.conv ? `/facebook?conv=${encodeURIComponent(person.conv)}` : '/facebook',
  ref: person.conv ? { c: person.conv, u: customer } : undefined,
});

function track(
  c: Pick<Ongoing, 'page' | 'customer' | 'call' | 'out'>,
  who: { name: string; avatar: string; video: boolean; owner?: string }
): Ongoing {
  const call: Ongoing = {
    ...c,
    offered: false,
    accepted: false,
    connected: false,
    version: 0,
    handle: addCall({
      ref: c.call || crypto.randomUUID(),
      platform: 'page',
      account: c.page,
      nick: nickOf(c.page),
      chat: c.customer,
      ...who,
      link: {
        // Trình duyệt gửi lời mời nối máy ngay sau đó, lúc ấy mới báo Meta
        accept: async () => void (call.accepted = true),
        finish: (end) => finish(call, end),
        receive: (data) => onSignal(call, data),
      },
    }),
  };
  ongoing.add(call);
  return call;
}

function fail(c: Ongoing, err: Error): void {
  if (!ongoing.has(c)) return;
  c.handle.end('failed', err.message);
  void finish(c, 'failed').catch(quiet('Tắt máy lỗi'));
}

function talk(c: Ongoing): void {
  if (!c.accepted) return;
  if (c.connected) c.handle.update({ phase: 'talking' });
  else if (c.handle.view.phase !== 'talking') c.handle.update({ phase: 'connecting' });
}

// ---- Tin từ trang web đang gọi ----

const tell = (c: Ongoing, s: CallSession): void =>
  c.handle.signal({ type: 'answer', sdp: s.answer, next: s.next });

async function open(c: Ongoing, sdp: string): Promise<void> {
  if (!c.out) return tell(c, await acceptPageCall(c.page, c.call, sdp));
  const res = await connectPageCall(c.page, c.customer, sdp);
  c.call = res.call;
  if (!ongoing.has(c)) {
    // Đã tắt máy trong lúc chờ Meta
    await endPageCall(c.page, c.call, 'terminate');
    return;
  }
  tell(c, res);
  for (const { ev } of early.splice(0).filter((e) => e.ev.call === c.call)) onCallEvent(c, ev);
}

async function change(c: Ongoing, tracks: CallTrack[], sdp?: string): Promise<void> {
  const { version } = c;
  let res: CallSession = { answer: '', next: '' };
  try {
    res = await updatePageCall(c.page, c.call, { version, tracks, sdp });
  } catch (err) {
    // Hai bên cùng đổi một lúc: trình duyệt nhận lời mời của Meta rồi gửi lại
    if (c.version === version) throw err;
  }
  if (!sdp || res.answer) c.version = Math.max(c.version, version + 1);
  if (sdp) tell(c, res);
}

function onSignal(c: Ongoing, data: unknown): void {
  const d = (data || {}) as { type?: string; sdp?: string; tracks?: CallTrack[] };
  if (d.type === 'connected') {
    c.connected = true;
    talk(c);
  } else if (d.type === 'offer' && d.sdp && !c.offered) {
    c.offered = true;
    open(c, d.sdp).catch((err: Error) => fail(c, err));
  } else if (d.type === 'update' && d.sdp && c.call) {
    change(c, d.tracks || [], d.sdp).catch((err: Error) => {
      quiet('Bật camera lỗi')(err);
      c.handle.signal({ type: 'refused', note: err.message });
    });
  } else if (d.type === 'tracks' && c.call) {
    change(c, d.tracks || []).catch(quiet('Báo tắt, bật camera lỗi'));
  }
}

// ---- Gọi đi ----

async function start(input: {
  account: string;
  chat: string;
  video: boolean;
  owner: string;
}): Promise<LiveCall> {
  const { account: page, chat: customer, video, owner } = input;
  if (!canPageCall(page)) {
    throw new Error('Trang này chưa bật gọi điện. Vào Trang & kết nối Facebook để bật.');
  }
  if (!/^\d{1,30}$/.test(customer)) throw new Error('Khách này không gọi được');
  const [may, person] = await Promise.all([
    callPermission(page, customer),
    personOf(page, customer),
  ]);
  const c = track({ page, customer, call: '', out: true }, { ...pick(person), video, owner });
  if (!may.canCall) {
    ongoing.delete(c);
    if (may.granted) {
      c.handle.end('failed', 'Meta đang giới hạn số cuộc gọi tới khách này, thử lại sau');
    } else if (may.canAsk) {
      c.handle.update({ needsConsent: true });
      c.handle.end('failed', 'Khách chưa cho Trang gọi. Gửi lời xin phép trước nhé.');
    } else {
      c.handle.end('failed', 'Khách chưa cho Trang gọi, và hôm nay đã xin phép đủ số lần');
    }
  }
  return c.handle.view;
}
const pick = ({ name, avatar }: Person): Pick<Person, 'name' | 'avatar'> => ({ name, avatar });

// ---- Gọi đến ----

async function ring(ev: PageCallEvent & { kind: 'connect' }): Promise<void> {
  // Meta gửi lại tin cũ khi worker vừa mất mạng, lúc đó cuộc gọi đã hết
  if (!ev.customer || rung.has(ev.call) || Date.now() - ev.at > RING_MS) return;
  rung.add(ev.call);
  const c = track(
    { page: ev.page, customer: ev.customer, call: ev.call, out: false },
    { name: 'Khách Messenger', avatar: '', video: false }
  );
  const person = await personOf(ev.page, ev.customer);
  if (c.handle.view.phase !== 'ringing') return;
  c.handle.update(pick(person));
  if (!getNotificationSettings().notifyDm) return;
  pushIncomingCall(c.handle.view, placeOf(ev.customer, person));
}

async function tellMissed(c: Ongoing): Promise<void> {
  if (!getNotificationSettings().notifyDm) return;
  const place = placeOf(c.customer, await personOf(c.page, c.customer));
  pushCallNote(c.handle.view, '📞 Cuộc gọi thoại nhỡ', place);
}

// ---- Hết cuộc gọi ----

async function finish(c: Ongoing, end: CallEnd): Promise<void> {
  ongoing.delete(c);
  if (!c.out && end === 'missed') void tellMissed(c).catch(quiet('Báo cuộc gọi nhỡ lỗi'));
  // Chưa có mã thì lúc Meta trả lời sẽ tắt
  if (!c.call) return;
  // Khách gọi mà không ai nghe thì Meta tự tắt sau 60 giây
  if (!c.out && end === 'missed') return;
  await endPageCall(c.page, c.call, c.out || c.offered ? 'terminate' : 'reject');
}

function onCallEvent(c: Ongoing, ev: PageCallEvent): void {
  const { handle } = c;
  if (ev.kind === 'status') {
    if (ev.status === 'ringing' && handle.view.phase === 'calling') {
      handle.update({ phase: 'ringing' });
    } else if (ev.status === 'accepted') {
      c.accepted = true;
      talk(c);
    }
  } else if (ev.kind === 'update') {
    // Khách nghe máy cũng được báo bằng tin này
    if (c.out && !c.accepted) {
      c.accepted = true;
      talk(c);
    }
    if (ev.version && ev.version <= c.version) return;
    c.version = ev.version || c.version + 1;
    if (ev.sdp) handle.signal({ type: 'offer', sdp: ev.sdp });
  } else if (ev.kind === 'end') {
    ongoing.delete(c);
    handle.end(c.accepted ? 'hangup' : 'missed');
    if (!c.out && !c.accepted) void tellMissed(c).catch(quiet('Báo cuộc gọi nhỡ lỗi'));
  }
}

async function tellConsent(ev: PageCallEvent & { kind: 'permission' }): Promise<void> {
  if (!ev.customer) return;
  const person = await personOf(ev.page, ev.customer);
  pushCallNote(
    { account: ev.page, nick: nickOf(ev.page), name: person.name },
    ev.approved
      ? '📞 Đã đồng ý cho Trang gọi, gọi được trong 7 ngày'
      : '📞 Không đồng ý cho Trang gọi',
    placeOf(ev.customer, person)
  );
}

function onEvent(ev: PageCallEvent): void {
  if (ev.kind === 'permission') {
    void tellConsent(ev).catch(quiet('Báo khách trả lời lỗi'));
    return;
  }
  const c = [...ongoing].find((x) => x.call === ev.call);
  if (c) onCallEvent(c, ev);
  else if (ev.kind === 'connect') {
    if (!ev.out) void ring(ev).catch(quiet('Cuộc gọi đến lỗi'));
  } else if ([...ongoing].some((x) => x.out && !x.call && x.page === ev.page)) {
    const now = Date.now();
    early.push({ at: now, ev });
    while (early.length && now - early[0].at > EARLY_MS) early.shift();
  }
}

async function askConsent(page: string, customer: string): Promise<void> {
  if (!canPageCall(page)) throw new Error('Trang này chưa bật gọi điện');
  if (!/^\d{1,30}$/.test(customer)) throw new Error('Khách này không gọi được');
  await askCallPermission(page, customer);
}

export function registerPageCalls(): void {
  registerCallDriver('page', { start, askConsent });
  setPageCallListener(onEvent);
}
