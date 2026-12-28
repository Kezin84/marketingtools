import crypto from 'node:crypto';
import { pushChat, type ChatPush } from '../utils/chatPush';

/**
 * Các cuộc gọi đang diễn ra của mọi nền tảng. Mỗi nền tảng tự lo phần bắt máy, tắt máy, đường truyền;
 * ở đây giữ trạng thái chung, báo cho web và bảo đảm mỗi cuộc gọi chỉ một trang web cầm.
 */
export type CallPlatform = 'telegram' | 'zalo' | 'whatsapp' | 'page';
/** calling: đang gọi đi, máy bên kia chưa đổ chuông */
export type CallPhase = 'calling' | 'ringing' | 'connecting' | 'talking' | 'ended';
export type CallEnd = 'hangup' | 'missed' | 'declined' | 'busy' | 'failed' | 'elsewhere';

export interface LiveCall {
  id: string;
  platform: CallPlatform;
  account: string;
  nick: string;
  chat: string;
  name: string;
  /** Tệp ảnh theo cách của từng nền tảng, Telegram dùng mã người nên không cần */
  avatar?: string;
  video: boolean;
  out: boolean;
  phase: CallPhase;
  at: number;
  talkAt?: number;
  end?: CallEnd;
  /** Câu giải thích khi không gọi được */
  note?: string;
  /** Trang web đang cầm cuộc gọi, rỗng = đang đổ chuông, chưa ai nghe */
  owner: string;
  /** Khách của Trang chưa cho gọi, gửi lời xin phép được */
  needsConsent?: boolean;
}

export interface CallLink {
  accept: () => Promise<void>;
  /** Báo cho nền tảng là cuộc gọi đã hết. Gọi đúng một lần, không được ném lỗi ra ngoài. */
  finish: (end: CallEnd, seconds: number) => Promise<void> | void;
  /** Cuộc gọi vừa hết, dù bên nào tắt. Để ghi vào khung chat với nền tảng không tự ghi. */
  ended?: (end: CallEnd, seconds: number) => void;
  /** Tin từ trang web đang cầm cuộc gọi */
  receive?: (data: unknown) => void;
}

export interface CallHandle {
  readonly view: LiveCall;
  update: (
    patch: Partial<Pick<LiveCall, 'phase' | 'video' | 'name' | 'avatar' | 'needsConsent'>>
  ) => void;
  /** Gửi cho trang web đang cầm cuộc gọi */
  signal: (data: unknown) => void;
  /** Bên kia tắt máy hoặc gặp lỗi. Mình tắt máy thì đi qua hangup. */
  end: (end: CallEnd, note?: string) => void;
}

export interface CallDriver {
  start: (input: {
    account: string;
    chat: string;
    video: boolean;
    owner: string;
  }) => Promise<LiveCall>;
  /** Gửi lời xin phép gọi cho khách */
  askConsent?: (account: string, chat: string) => Promise<void>;
}

export const callTiming = {
  hold: 20_000,
  /** Trang web cầm cuộc gọi mà im lâu hơn mức này là đã đóng */
  lostPage: 45_000,
  keepEnded: 15_000,
  /** Gọi đi không ai nghe, hoặc gọi đến mà nền tảng không báo hết */
  ring: 90_000,
  connect: 45_000,
  sweep: 5_000,
};

interface Entry {
  view: LiveCall;
  link: CallLink;
  phaseAt: number;
  endedAt: number;
  signals: Array<{ seq: number; data: unknown }>;
}

const boot = crypto.randomBytes(6).toString('hex');
let seq = 1;
const entries = new Map<string, Entry>();
const pages = new Map<string, { open: number; seenAt: number }>();
const waiters = new Set<() => void>();
const drivers = new Map<CallPlatform, CallDriver>();
let sweeper: NodeJS.Timeout | null = null;

export const registerCallDriver = (platform: CallPlatform, driver: CallDriver): void => {
  drivers.set(platform, driver);
};

const isLive = (e: Entry): boolean => e.view.phase !== 'ended';

function changed(): void {
  seq++;
  for (const wake of [...waiters]) wake();
}

function sweep(): void {
  const now = Date.now();
  for (const [id, e] of entries) {
    if (!isLive(e)) {
      if (now - e.endedAt > callTiming.keepEnded) entries.delete(id);
      continue;
    }
    const { phase, owner } = e.view;
    const waited = now - e.phaseAt;
    const page = owner ? pages.get(owner) : undefined;
    if (owner && !page?.open && now - (page?.seenAt || e.phaseAt) > callTiming.lostPage) {
      void close(e, 'failed', 'Trang SUPER SONAI đang gọi đã đóng');
    } else if ((phase === 'calling' || phase === 'ringing') && waited > callTiming.ring) {
      void close(e, 'missed');
    } else if (phase === 'connecting' && waited > callTiming.connect) {
      void close(e, 'failed', 'Không nối được tiếng với máy bên kia');
    }
  }
  for (const [id, p] of pages) if (!p.open && now - p.seenAt > 10 * 60_000) pages.delete(id);
  if (entries.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
}

/** tell = false khi chính nền tảng vừa báo cuộc gọi hết, không cần báo ngược lại */
async function close(e: Entry, end: CallEnd, note = '', tell = true): Promise<void> {
  if (!isLive(e)) return;
  const { view } = e;
  const seconds = view.talkAt ? Math.round((Date.now() - view.talkAt) / 1000) : 0;
  view.phase = 'ended';
  view.end = end;
  if (note) view.note = note;
  e.endedAt = Date.now();
  e.signals = [];
  changed();
  console.log(
    `[Call][${view.platform}] ${view.nick}: hết cuộc gọi (${end}, ${seconds} giây)${note ? ` ${note}` : ''}`
  );
  try {
    e.link.ended?.(end, seconds);
  } catch (err) {
    console.warn(`[Call][${view.platform}] Lỗi khi ghi cuộc gọi:`, (err as Error).message);
  }
  if (!tell) return;
  try {
    await e.link.finish(end, seconds);
  } catch (err) {
    console.warn(`[Call][${view.platform}] Lỗi khi tắt máy:`, (err as Error).message);
  }
}

export interface NewCall {
  /** Mã của cuộc gọi bên nền tảng */
  ref: string;
  platform: CallPlatform;
  account: string;
  nick: string;
  chat: string;
  name: string;
  avatar?: string;
  video: boolean;
  /** Có = gọi đi, là trang web vừa bấm gọi */
  owner?: string;
  link: CallLink;
}

export function addCall(c: NewCall): CallHandle {
  const id = `${c.platform}_${c.account}_${c.ref}`;
  const now = Date.now();
  const entry: Entry = {
    view: {
      id,
      platform: c.platform,
      account: c.account,
      nick: c.nick,
      chat: c.chat,
      name: c.name,
      ...(c.avatar ? { avatar: c.avatar } : {}),
      video: c.video,
      out: Boolean(c.owner),
      phase: c.owner ? 'calling' : 'ringing',
      at: now,
      owner: c.owner || '',
    },
    link: c.link,
    phaseAt: now,
    endedAt: 0,
    signals: [],
  };
  entries.set(id, entry);
  sweeper ??= setInterval(sweep, callTiming.sweep);
  changed();
  console.log(
    `[Call][${c.platform}] ${c.nick}: ${c.owner ? 'gọi đi' : 'có cuộc gọi đến'}${c.video ? ' (video)' : ''}`
  );
  return {
    view: entry.view,
    update: (patch) => {
      if (!isLive(entry)) return;
      const { view } = entry;
      if (patch.phase && patch.phase !== view.phase) {
        entry.phaseAt = Date.now();
        if (patch.phase === 'talking') view.talkAt ??= Date.now();
      }
      Object.assign(view, patch);
      changed();
    },
    signal: (data) => {
      if (!isLive(entry)) return;
      entry.signals.push({ seq: seq + 1, data });
      if (entry.signals.length > 500) entry.signals.shift();
      changed();
    },
    end: (end, note) => void close(entry, end, note, false),
  };
}

export const findCall = (id: string): LiveCall | undefined => entries.get(id)?.view;

/** Một nick chỉ nghe được một cuộc gọi một lúc */
export const isAccountBusy = (platform: CallPlatform, account: string): boolean =>
  [...entries.values()].some(
    (e) =>
      isLive(e) &&
      e.view.platform === platform &&
      e.view.account === account &&
      (e.view.out || e.view.phase !== 'ringing')
  );

function requireCall(id: string, page: string): Entry {
  const e = entries.get(id);
  if (!e || !isLive(e)) throw new Error('Cuộc gọi đã kết thúc');
  if (e.view.owner && e.view.owner !== page) throw new Error('Cuộc gọi đang được nghe ở máy khác');
  return e;
}

/** Mỗi trang chỉ nói một cuộc gọi, bấm nghe cuộc mới thì cuộc cũ tắt */
async function hangUpOthers(page: string, keep: string): Promise<void> {
  const mine = [...entries.values()].filter(
    (e) => isLive(e) && e.view.owner === page && e.view.id !== keep
  );
  await Promise.all(mine.map((e) => close(e, 'hangup')));
}

export async function startCall(input: {
  platform: CallPlatform;
  account: string;
  chat: string;
  video: boolean;
  page: string;
}): Promise<LiveCall> {
  const driver = drivers.get(input.platform);
  if (!driver) throw new Error('Nền tảng này chưa gọi được');
  if (!input.account || !input.chat || !input.page) throw new Error('Thiếu người cần gọi');
  if (isAccountBusy(input.platform, input.account))
    throw new Error('Nick này đang có cuộc gọi khác');
  await hangUpOthers(input.page, '');
  return driver.start({
    account: input.account,
    chat: input.chat,
    video: input.video,
    owner: input.page,
  });
}

export async function askConsent(
  platform: CallPlatform,
  account: string,
  chat: string
): Promise<void> {
  const ask = drivers.get(platform)?.askConsent;
  if (!ask) throw new Error('Nền tảng này không cần xin phép gọi');
  await ask(account, chat);
}

export async function acceptCall(id: string, page: string): Promise<LiveCall> {
  const e = requireCall(id, page);
  if (e.view.out || e.view.phase !== 'ringing') return e.view;
  if (!page) throw new Error('Thiếu trang nghe máy');
  // Giữ chỗ trước, để máy khác bấm nghe cùng lúc thì bị từ chối
  e.view.owner = page;
  e.view.phase = 'connecting';
  e.phaseAt = Date.now();
  // Tin gửi từ lúc đổ chuông chưa trang nào nhận, giờ mới có người cầm máy
  for (const s of e.signals) s.seq = seq + 1;
  changed();
  await hangUpOthers(page, id);
  try {
    await e.link.accept();
  } catch (err) {
    await close(e, 'failed', (err as Error).message);
    throw err;
  }
  return e.view;
}

export async function hangUp(id: string, page: string, failed = ''): Promise<void> {
  const e = entries.get(id);
  if (!e || !isLive(e)) return;
  requireCall(id, page);
  const { phase, out } = e.view;
  const end: CallEnd = failed ? 'failed' : phase === 'ringing' && !out ? 'declined' : 'hangup';
  await close(e, end, failed);
}

export function sendToCall(id: string, page: string, items: unknown[]): void {
  const e = requireCall(id, page);
  if (e.view.owner !== page) throw new Error('Cuộc gọi chưa được nghe');
  for (const item of items) e.link.receive?.(item);
}

export interface CallEvents {
  boot: string;
  seq: number;
  platforms: CallPlatform[];
  calls: LiveCall[];
  signals: Array<{ call: string; data: unknown }>;
}

function collect(since: number, page: string): CallEvents {
  return {
    boot,
    seq,
    platforms: [...drivers.keys()],
    calls: [...entries.values()].map((e) => e.view),
    signals: [...entries.values()]
      .filter((e) => e.view.owner === page)
      .flatMap((e) =>
        e.signals.filter((s) => s.seq > since).map((s) => ({ call: e.view.id, data: s.data }))
      ),
  };
}

/** Web hỏi và chờ: có thay đổi thì trả lời ngay, không thì trả lời sau ít giây */
export async function waitForCallEvents(
  since: number,
  clientBoot: string,
  page: string,
  onClose: (fn: () => void) => void
): Promise<CallEvents> {
  const p = pages.get(page) || { open: 0, seenAt: 0 };
  pages.set(page, p);
  p.open++;
  p.seenAt = Date.now();
  try {
    if (clientBoot !== boot) return collect(0, page);
    if (seq <= since) {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(hold);
          waiters.delete(done);
          resolve();
        };
        const hold = setTimeout(done, callTiming.hold);
        waiters.add(done);
        onClose(done);
      });
    }
    return collect(since, page);
  } finally {
    p.open--;
    p.seenAt = Date.now();
  }
}

/** Trang web có đang mở không: có thì để trang tự đổ chuông, vẫn gửi thông báo cho máy đang tắt màn hình */
export const isAnyPageOpen = (): boolean => [...pages.values()].some((p) => p.open > 0);

export async function stopCalls(): Promise<void> {
  await Promise.all([...entries.values()].map((e) => close(e, 'hangup')));
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
}

/** Chỗ mở ra khi bấm thông báo */
type PushPlace = Pick<ChatPush, 'platform' | 'tag' | 'url' | 'ref'>;

/** Thông báo về cuộc gọi, cùng thẻ với tin nhắn của khách nên cái mới thay cái cũ */
export function pushCallNote(
  who: Pick<LiveCall, 'account' | 'nick' | 'name'>,
  text: string,
  place: PushPlace,
  call = false
): void {
  pushChat({
    ...place,
    account: who.account,
    nick: who.nick,
    dm: true,
    sender: who.name,
    chatTitle: who.name,
    text,
    botTitle: `[${who.nick}] ${who.name}`,
    ...(call ? { call } : {}),
  });
}

/** Thông báo có người gọi, hết hạn sau một phút vì lúc đó cuộc gọi đã xong */
export const pushIncomingCall = (view: LiveCall, place: PushPlace): void =>
  pushCallNote(view, `${view.video ? '📹 Đang gọi video' : '📞 Đang gọi'} cho bạn`, place, true);
