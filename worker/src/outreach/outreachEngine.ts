import crypto from 'node:crypto';
import path from 'node:path';
import { readEncrypted, splitText, wait, writeEncrypted } from '../autoReply/plainSend';
import { sendingAs } from '../autoReply/sentBy';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import type { UploadedFile } from '../facebook/facebookService';
import { addCrmTags, isBlacklisted } from '../telegram/crmEngine';
import { applyVariables } from '../telegram/formatHelper';
import { expandSpin } from '../utils/spintax';
import { createReplyBook, type Replied } from './bulkReplies';
import {
  outreachChannel,
  PersonError,
  UnsureError,
  type OutreachChannel,
  type OutreachNick,
  type OutreachPlatform,
} from './outreachChannels';

/** Chào khách hàng loạt cho Zalo, nick Facebook và Trang. Mỗi nick gửi lần lượt, cách nhau ngẫu nhiên. */

type RecipientState = 'waiting' | 'sending' | 'sent' | 'skipped' | 'failed';
interface Recipient extends Replied {
  id: string;
  to: string;
  name: string;
  /** Nick đã gửi, hoặc nick bắt buộc phải dùng khi bound */
  account: string;
  bound: boolean;
  until: number;
  state: RecipientState;
  /** Mẫu tin đã gửi, -1 = chưa gửi */
  variant: number;
  note: string;
  /** Chắc chắn chưa gửi nên gửi lại không bị trùng */
  retry: boolean;
  chat: string;
  at: number;
  /** Trang: mã cuộc trò chuyện */
  ref?: string;
}
interface Variant {
  text: string;
  files: UploadedFile[];
}
interface CampaignNick {
  id: string;
  /** Số người đã gửi trong lượt này */
  round: number;
  /** Lỗi liên tiếp */
  errors: number;
  /** Vì sao nick này đã dừng, rỗng = đang chạy */
  stopped: string;
}
interface Campaign {
  id: string;
  platform: OutreachPlatform;
  name: string;
  state: 'running' | 'paused' | 'completed' | 'stopped';
  /** Vì sao tự dừng, rỗng = người dùng tự bấm */
  reason: string;
  createdAt: number;
  finishedAt: number;
  nicks: CampaignNick[];
  variants: Variant[];
  order: 'round' | 'random';
  /** Đếm để xoay vòng mẫu tin */
  turn: number;
  minSec: number;
  maxSec: number;
  /** Mỗi nick gửi chừng này người thì nghỉ, 0 = gửi tới hết */
  perNick: number;
  skipSent: boolean;
  /** Chỉ bỏ người đã nhắn trong chừng này ngày, 0 = từ trước tới giờ */
  skipDays?: number;
  skipKnown: boolean;
  /** Bỏ khách nhãn Bom hàng */
  skipBad?: boolean;
  /** Nhãn gắn cho khách khi gửi xong */
  tags?: string[];
  /** Giờ hẹn gửi, 0 = đã tới giờ hoặc gửi ngay */
  startAt?: number;
  recipients: Recipient[];
}
interface SavedState {
  campaigns: Campaign[];
  /** Người đã được chào và lúc chào */
  greeted: Record<string, number>;
  /** Giờ gửi của từng nick trong 24 giờ qua */
  sends: Record<string, number[]>;
  /** Giờ nick được gửi tiếp, chung cho mọi chiến dịch */
  nextAt: Record<string, number>;
}

const DAY = 24 * 3600_000;
const MAX_CAMPAIGNS = 30;
const MAX_RECIPIENTS = 1000;
const MAX_VARIANTS = 6;
const MAX_FILES = 10;
const MAX_TEXT = 5000;
const MAX_GAP_SEC = 3600;
const MAX_GREETED = 20_000;
/** Lỗi liên tiếp chừng này lần thì cho nick nghỉ, có thể đang bị hạn chế */
const MAX_ERRORS = 3;
const GREETED = 'Đã nhắn người này ở đợt trước';
const BAD = 'Khách có nhãn Bom hàng';
const STOPPED = 'Đợt gửi đã dừng';
const MAX_AHEAD = 60 * DAY;
/** Điện thoại tắt quá chừng này sau giờ hẹn thì hỏi lại chủ, không tự gửi muộn */
const MAX_LATE = 2 * 3600_000;

export const outreachTiming = {
  tick: 2_000,
  second: 1_000,
  typingMin: 1_500,
  typingMax: 6_000,
  typingPerChar: 40,
  betweenParts: 1_200,
};

const filePath = path.join(env.dataDir, 'outreach.enc');
let state: SavedState | null = null;
let timer: NodeJS.Timeout | null = null;
/** Nick đang gửi dở */
const busy = new Set<string>();

const load = (): SavedState =>
  (state ??= readEncrypted<SavedState>(filePath) || { campaigns: [], greeted: {}, sends: {}, nextAt: {} });

function save(): void {
  const s = load();
  const greeted = Object.entries(s.greeted);
  if (greeted.length > MAX_GREETED) {
    s.greeted = Object.fromEntries(greeted.sort((a, b) => b[1] - a[1]).slice(0, MAX_GREETED));
  }
  writeEncrypted(filePath, s);
}

const nickKey = (platform: string, account: string): string => `${platform}:${account}`;
/** UID chọn từ danh bạ chỉ đúng với nick đó, còn số điện thoại và link thì chung cho mọi nick */
const personKey = (platform: string, r: Pick<Recipient, 'to' | 'bound' | 'account'>): string =>
  r.bound ? `${platform}:${r.account}:${r.to}` : `${platform}:${r.to}`;
const chatKey = (platform: string, account: string, chat: string): string =>
  `${platform}:${account}:${chat}`;

/** Mã khách trong hồ sơ khách hàng */
const crmIdOf = (platform: string, r: Pick<Recipient, 'account' | 'chat' | 'ref'>): string =>
  `${platform}:${r.account}__${r.ref ? `${r.ref}:` : ''}${r.chat}`;
/** Khách chọn từ danh sách thì biết ngay cuộc trò chuyện, khỏi hỏi nền tảng */
const chatIn = (to: string): string => (to.startsWith('person:') ? '' : to.replace(/^chat:/, ''));

const isFull = (c: Campaign, n: CampaignNick): boolean => c.perNick > 0 && n.round >= c.perNick;
const canUse = (c: Campaign, n: CampaignNick): boolean => !n.stopped && !isFull(c, n);
const canTake = (n: CampaignNick, r: Recipient): boolean =>
  r.state === 'waiting' && (!r.bound || r.account === n.id);

function sentToday(key: string): number {
  const s = load();
  const list = (s.sends[key] || []).filter((t) => Date.now() - t < DAY);
  if (list.length) s.sends[key] = list;
  else delete s.sends[key];
  return list.length;
}

/** Lần nhắn gần nhất với người này, 0 = chưa nhắn */
function sentBefore(platform: string, r: Pick<Recipient, 'to' | 'bound' | 'account'>): number {
  const { greeted } = load();
  return Math.max(
    greeted[personKey(platform, r)] || 0,
    (r.bound && greeted[chatKey(platform, r.account, chatIn(r.to))]) || 0
  );
}
const tooSoon = (c: Campaign, at: number): boolean =>
  c.skipSent && at > 0 && (!c.skipDays || Date.now() - at < c.skipDays * DAY);

const replies = createReplyBook(
  (add) => {
    for (const c of load().campaigns) {
      for (const r of c.recipients) if (r.state === 'sent') add(c.platform, r.account, r.chat, r.at, r);
    }
  },
  () => save()
);

const gapMs = (c: Campaign): number =>
  Math.round((c.minSec + Math.random() * (c.maxSec - c.minSec)) * outreachTiming.second);

/** Tên gọi thân mật của người Việt là chữ cuối */
const shortName = (name: string): string => name.split(/\s+/).at(-1) || name;

export function personalize(text: string, rawName: string): string {
  const name = rawName.replace(/[{}|]/g, '').trim();
  return applyVariables(expandSpin(text))
    .replace(/\{(ten|ho_ten)\}/gi, () => name || 'bạn')
    .replace(/\{ten_ngan\}/gi, () => shortName(name) || 'bạn')
    .trim();
}

// ---- Cho web ----

function summary(c: Campaign, nicks: Map<string, OutreachNick>) {
  const { recipients, nicks: used, ...rest } = c;
  const count: Record<RecipientState, number> = { waiting: 0, sending: 0, sent: 0, skipped: 0, failed: 0 };
  for (const r of recipients) count[r.state]++;
  return {
    ...rest,
    total: recipients.length,
    count,
    replied: recipients.filter((r) => r.replyAt).length,
    /** Khách nhắn lại mà chưa ai trả lời */
    open: recipients.filter((r) => r.replyAt && r.answered !== 'me').length,
    retry: recipients.filter((r) => r.state === 'failed' && r.retry).length,
    nicks: used.map((n) => {
      const key = nickKey(c.platform, n.id);
      const known = nicks.get(n.id);
      return {
        id: n.id,
        name: known?.name || 'Nick đã gỡ',
        round: n.round,
        stopped: n.stopped,
        offline: known ? known.offline : 'Nick này không còn trong SUPER SONAI',
        dayFull: sentToday(key) >= outreachChannel(c.platform).dayMax,
        nextAt: load().nextAt[key] || 0,
      };
    }),
  };
}

export function outreachState(platforms: OutreachPlatform[]) {
  return {
    /** Bản 2: chọn khách từ hồ sơ và cuộc trò chuyện, hẹn giờ, gửi thử, đếm khách trả lời */
    version: 2,
    platforms: platforms.map((platform) => {
      const channel = outreachChannel(platform);
      const nicks = channel.nicks();
      const byId = new Map(nicks.map((n) => [n.id, n]));
      return {
        platform,
        minGapSec: channel.minGapSec,
        dayMax: channel.dayMax,
        nicks: nicks.map((n) => ({ ...n, today: sentToday(nickKey(platform, n.id)) })),
        campaigns: load()
          .campaigns.filter((c) => c.platform === platform)
          .map((c) => summary(c, byId)),
      };
    }),
  };
}

const findCampaign = (id: string): Campaign => {
  const c = load().campaigns.find((x) => x.id === id);
  if (!c) throw new Error('Không tìm thấy chiến dịch này');
  return c;
};

export function outreachRecipients(id: string) {
  const c = findCampaign(id);
  const names = new Map(outreachChannel(c.platform).nicks().map((n) => [n.id, n.name]));
  return c.recipients.map((r) => ({
    id: r.id,
    to: r.to,
    name: r.name,
    account: r.account,
    nick: names.get(r.account) || '',
    state: r.state,
    variant: r.variant,
    note: r.note,
    chat: r.chat,
    at: r.at,
    ref: r.ref || '',
    reply: r.reply || '',
    replyAt: r.replyAt || 0,
    answered: r.answered || '',
  }));
}

export async function outreachPeople(platform: string, account: string) {
  const channel = outreachChannel(platform);
  if (!channel.people) return [];
  return (await channel.people(account)).map((p) => ({
    ...p,
    greetedAt: sentBefore(platform, { to: p.to, bound: true, account }),
  }));
}

/** Lần nhắn hàng loạt gần nhất của từng người, theo đúng thứ tự danh sách */
export function outreachSentTo(platform: string, people: Array<{ to: string; account: string }>): number[] {
  const channel = outreachChannel(platform);
  return people.map(({ to, account }) => {
    try {
      const known = channel.normalize(to.trim());
      return sentBefore(platform, { to: known, bound: channel.isBound(known), account });
    } catch {
      return 0;
    }
  });
}

export interface NewCampaign {
  platform: OutreachPlatform;
  name: string;
  nicks: string[];
  recipients: Array<{ to: string; name: string; account: string; until: number; ref: string }>;
  variants: Variant[];
  order: 'round' | 'random';
  minSec: number;
  maxSec: number;
  perNick: number;
  skipSent: boolean;
  skipDays: number;
  skipKnown: boolean;
  skipBad: boolean;
  tags: string[];
  startAt: number;
}

function checkVariants(input: Variant[]): Variant[] {
  const list = input
    .map((v) => ({ text: v.text.replace(/\r\n/g, '\n').trim(), files: v.files }))
    .filter((v) => v.text || v.files.length);
  if (list.length === 0) throw new Error('Chưa soạn lời nhắn');
  if (list.length > MAX_VARIANTS) throw new Error(`Tối đa ${MAX_VARIANTS} mẫu tin`);
  if (list.some((v) => v.text.length > MAX_TEXT)) throw new Error(`Mỗi mẫu tối đa ${MAX_TEXT} ký tự`);
  if (list.some((v) => v.files.length > MAX_FILES)) throw new Error(`Mỗi mẫu tối đa ${MAX_FILES} tệp`);
  return list;
}

export function createCampaign(input: NewCampaign): { id: string; ignored: number } {
  const channel = outreachChannel(input.platform);
  const known = new Set(channel.nicks().map((n) => n.id));
  const nicks = [...new Set(input.nicks)].filter((id) => known.has(id));
  if (nicks.length === 0) throw new Error('Chưa chọn nick nào để gửi');
  const { minSec, maxSec, perNick } = input;
  if (!(minSec >= channel.minGapSec && maxSec >= minSec && maxSec <= MAX_GAP_SEC)) {
    throw new Error(
      `Khoảng cách phải từ ${channel.minGapSec} tới ${MAX_GAP_SEC} giây, số sau không nhỏ hơn số trước`
    );
  }
  const startAt = input.startAt > Date.now() + 5_000 ? input.startAt : 0;
  if (startAt > Date.now() + MAX_AHEAD) throw new Error('Chỉ hẹn được trong 60 ngày tới');
  if (!(Number.isInteger(perNick) && perNick >= 0 && perNick <= channel.dayMax)) {
    throw new Error(`Mỗi nick gửi từ 1 tới ${channel.dayMax} người`);
  }
  const variants = checkVariants(input.variants);

  const taken = new Set<string>();
  const recipients: Recipient[] = [];
  let ignored = 0;
  for (const raw of input.recipients) {
    let to = '';
    try {
      to = channel.normalize(raw.to.trim());
    } catch {
      ignored++;
      continue;
    }
    const bound = channel.isBound(to);
    const account = bound ? raw.account : '';
    const key = personKey(input.platform, { to, bound, account });
    if ((bound && !nicks.includes(account)) || taken.has(key)) {
      ignored++;
      continue;
    }
    taken.add(key);
    recipients.push({
      id: crypto.randomUUID(),
      to,
      name: raw.name.trim().slice(0, 100),
      account,
      bound,
      until: raw.until > 0 ? raw.until : 0,
      state: 'waiting',
      variant: -1,
      note: '',
      retry: false,
      chat: '',
      at: 0,
      ...(raw.ref ? { ref: raw.ref.slice(0, 200) } : {}),
    });
  }
  if (recipients.length === 0) throw new Error('Danh sách không có người nhận nào hợp lệ');
  if (recipients.length > MAX_RECIPIENTS) throw new Error(`Mỗi đợt tối đa ${MAX_RECIPIENTS} người`);

  const s = load();
  const done = s.campaigns.filter((c) => c.state === 'completed' || c.state === 'stopped');
  if (s.campaigns.length >= MAX_CAMPAIGNS) {
    if (done.length === 0) throw new Error('Có quá nhiều đợt chưa xong, hãy xoá bớt');
    s.campaigns.splice(s.campaigns.indexOf(done.at(-1)!), 1);
  }
  const now = Date.now();
  const c: Campaign = {
    id: crypto.randomUUID(),
    platform: input.platform,
    name: input.name.trim().slice(0, 80) || `Đợt gửi ${applyVariables('{date} {time}')}`,
    state: 'running',
    reason: '',
    createdAt: now,
    finishedAt: 0,
    nicks: nicks.map((id) => ({ id, round: 0, errors: 0, stopped: '' })),
    variants,
    order: input.order,
    turn: 0,
    minSec,
    maxSec,
    perNick,
    skipSent: input.skipSent,
    skipDays: Math.max(0, Math.round(input.skipDays) || 0),
    skipKnown: input.skipKnown,
    skipBad: input.skipBad,
    tags: input.tags,
    startAt,
    recipients,
  };
  if (!startAt) spread(c);
  s.campaigns.unshift(c);
  save();
  tick();
  return { id: c.id, ignored };
}

/** Nhiều nick thì không bắt đầu cùng một lúc */
function spread(c: Campaign): void {
  const { nextAt } = load();
  c.nicks.slice(1).forEach(({ id }, i) => {
    const key = nickKey(c.platform, id);
    const start = Date.now() + ((i + 1) * gapMs(c)) / c.nicks.length;
    nextAt[key] = Math.max(nextAt[key] || 0, start);
  });
}

export interface TestSend {
  platform: OutreachPlatform;
  account: string;
  to: string;
  /** Tên khách đang xem thử */
  name: string;
  variant: Variant;
}
/** Gửi một tin cho nick khác của mình xem trước, không tính vào đợt nào */
export async function testOutreach(input: TestSend): Promise<{ name: string }> {
  const channel = outreachChannel(input.platform);
  const nick = channel.nicks().find((n) => n.id === input.account);
  if (!nick) throw new Error('Chưa chọn nick nào để gửi');
  if (nick.offline) throw new Error(nick.offline);
  const [variant] = checkVariants([input.variant]);
  const target = await channel.find(nick.id, channel.normalize(input.to.trim()));
  await sendParts(channel, nick.id, target.chat, variant, input.name);
  return { name: target.name };
}

export type CampaignAction = 'pause' | 'resume' | 'now' | 'stop' | 'retry' | 'delete';

export function controlCampaign(id: string, action: CampaignAction): void {
  const s = load();
  const c = findCampaign(id);
  const done = c.state === 'completed' || c.state === 'stopped';
  if (action === 'delete') s.campaigns = s.campaigns.filter((x) => x !== c);
  if (action === 'pause' && c.state === 'running') Object.assign(c, { state: 'paused', reason: '' });
  if (action === 'stop' && !done) {
    for (const r of c.recipients) {
      if (r.state === 'waiting') Object.assign(r, { state: 'skipped', note: STOPPED });
    }
    Object.assign(c, { state: 'stopped', reason: '', finishedAt: Date.now() });
  }
  if (action === 'retry') {
    for (const r of c.recipients) {
      if (r.state === 'failed' && r.retry) Object.assign(r, { state: 'waiting', note: '', retry: false, at: 0 });
    }
  }
  // Tạm dừng qua giờ hẹn rồi bấm gửi tiếp thì gửi luôn
  if (c.startAt && (action === 'now' || (action !== 'pause' && c.startAt < Date.now()))) {
    c.startAt = 0;
    spread(c);
  }
  if ((['resume', 'now'].includes(action) && c.state === 'paused') || action === 'retry') {
    Object.assign(c, { state: 'running', reason: '', finishedAt: 0 });
    for (const n of c.nicks) {
      Object.assign(n, { stopped: '', errors: 0, round: isFull(c, n) ? 0 : n.round });
    }
  }
  settle(c);
  replies.stale();
  save();
  tick();
}

// ---- Gửi ----

function notify(c: Campaign, title: string, body: string): void {
  const nick = outreachChannel(c.platform)
    .nicks()
    .find((n) => n.id === c.nicks[0].id);
  void dispatchPushNotification({
    title,
    body,
    fcmTag: `outreach_${c.id}`,
    conversationId: '',
    accountId: c.nicks[0].id,
    accountNick: nick?.name || c.name,
    url: outreachChannel(c.platform).url(c.nicks[0].id),
  }).catch((err) => console.warn('[Nhắn hàng loạt] Lỗi gửi thông báo:', (err as Error).message));
}

/** Hết người thì xong, không còn nick nào gửi được thì tạm dừng và báo chủ */
function settle(c: Campaign): void {
  if (c.state !== 'running' || c.recipients.some((r) => r.state === 'sending')) return;
  const waiting = c.recipients.filter((r) => r.state === 'waiting');
  if (waiting.length === 0) {
    Object.assign(c, { state: 'completed', finishedAt: Date.now() });
    const sent = c.recipients.filter((r) => r.state === 'sent').length;
    notify(c, 'Đã nhắn hàng loạt xong', `${c.name}: đã gửi ${sent}/${c.recipients.length} người`);
    return;
  }
  const usable = c.nicks.filter((n) => canUse(c, n));
  if (waiting.some((r) => usable.some((n) => canTake(n, r)))) return;
  const broken = c.nicks.find((n) => n.stopped);
  c.state = 'paused';
  c.reason = broken
    ? broken.stopped
    : `Mỗi nick đã gửi đủ ${c.perNick} người. Bấm Gửi tiếp để gửi thêm một lượt.`;
  notify(c, 'Đợt nhắn đang tạm dừng', `${c.name}: ${c.reason}`);
}

function pickVariant(c: Campaign): number {
  if (c.order === 'random') return Math.floor(Math.random() * c.variants.length);
  return c.turn++ % c.variants.length;
}

/** Gửi tệp trước, chữ sau. Mới gửi được một phần thì coi như đã nhắn cho người này. */
async function deliver(c: Campaign, n: CampaignNick, r: Recipient, chat: string): Promise<void> {
  r.variant = pickVariant(c);
  const channel = outreachChannel(c.platform);
  await sendingAs('greet', () => sendParts(channel, n.id, chat, c.variants[r.variant], r.name));
}
async function sendParts(
  channel: OutreachChannel,
  account: string,
  chat: string,
  { text, files }: Variant,
  name: string
): Promise<void> {
  const parts: Array<{ text: string; file?: UploadedFile }> = [
    ...files.map((file) => ({ text: '', file })),
    ...splitText(personalize(text, name)).map((t) => ({ text: t })),
  ];
  if (channel.typing) {
    await channel.typing(account, chat).catch(() => undefined);
    const { typingMin, typingMax, typingPerChar } = outreachTiming;
    await wait(Math.min(typingMax, typingMin + text.length * typingPerChar));
  }
  for (const [i, part] of parts.entries()) {
    if (i > 0) await wait(outreachTiming.betweenParts);
    try {
      await channel.send(account, chat, part.text, part.file);
    } catch (err) {
      if (i === 0) throw err;
      throw new UnsureError(`Mới gửi được ${i}/${parts.length} phần. ${(err as Error).message}`);
    }
  }
}

function tagPerson(c: Campaign, r: Recipient): void {
  if (!c.tags?.length) return;
  const convId = crmIdOf(c.platform, r);
  const chatId = convId.slice(convId.indexOf('__') + 2);
  const chatTitle = r.name || r.to.replace(/^(chat|person):.*/, '') || 'Khách';
  try {
    addCrmTags({ convId, accountId: r.account, chatId, chatTitle, chatUsername: null }, c.tags);
  } catch (err) {
    console.warn('[Nhắn hàng loạt] Chưa gắn được nhãn:', (err as Error).message);
  }
}

async function greet(c: Campaign, n: CampaignNick, r: Recipient): Promise<void> {
  const s = load();
  const key = nickKey(c.platform, n.id);
  const channel = outreachChannel(c.platform);
  const skip = (note: string): void => {
    Object.assign(r, { state: 'skipped', note, at: Date.now() });
  };
  Object.assign(r, { state: 'sending', account: n.id, at: Date.now() });
  save();
  let attempted = false;
  const markGreeted = (): void => {
    s.greeted[personKey(c.platform, r)] = Date.now();
    s.greeted[chatKey(c.platform, n.id, r.chat)] = Date.now();
  };
  try {
    const target = await channel.find(n.id, r.to);
    r.chat = target.chat;
    r.name ||= target.name;
    if (tooSoon(c, s.greeted[chatKey(c.platform, n.id, target.chat)])) return skip(GREETED);
    if (c.skipBad && isBlacklisted(crmIdOf(c.platform, r))) return skip(BAD);
    if (c.skipKnown && target.known) return skip('Đã từng trò chuyện với nick này');
    // Trong lúc tìm người, chủ có thể đã bấm dừng
    if (c.state !== 'running') {
      if (c.state !== 'paused') return skip(STOPPED);
      Object.assign(r, { state: 'waiting', account: r.bound ? r.account : '', at: 0 });
      return;
    }
    attempted = true;
    (s.sends[key] ??= []).push(Date.now());
    await deliver(c, n, r, target.chat);
    Object.assign(r, { state: 'sent', note: '', at: Date.now() });
    replies.stale();
    tagPerson(c, r);
    markGreeted();
    n.round++;
    n.errors = 0;
  } catch (err) {
    const { message } = err as Error;
    const personal = err instanceof PersonError;
    const unsure = err instanceof UnsureError && attempted;
    if (unsure) {
      markGreeted();
      n.round++;
    }
    Object.assign(r, {
      state: 'failed',
      note: unsure ? `${message}. Có thể đã gửi rồi, xem lại cuộc trò chuyện.` : message,
      retry: !personal && !unsure,
      at: Date.now(),
    });
    n.errors = personal ? 0 : n.errors + 1;
    if (n.errors >= MAX_ERRORS) n.stopped = `Lỗi ${n.errors} lần liên tiếp nên đã dừng. Lỗi cuối: ${message}`;
  } finally {
    // Bỏ qua thì chưa gửi gì, nhưng đã hỏi nền tảng nên vẫn chờ một chút
    s.nextAt[key] = Date.now() + (r.state === 'skipped' ? gapMs(c) / 4 : gapMs(c));
  }
}

/** Những người bỏ qua được ngay mà không cần hỏi nền tảng */
function dropUnneeded(c: Campaign): boolean {
  const now = Date.now();
  let changed = false;
  for (const r of c.recipients) {
    if (r.state !== 'waiting') continue;
    let note = '';
    if (r.until && now > r.until) note = 'Khách nhắn đã quá 24 giờ, Facebook không cho gửi';
    else if (tooSoon(c, sentBefore(c.platform, r))) note = GREETED;
    else if (c.skipBad && r.bound && isBlacklisted(crmIdOf(c.platform, { ...r, chat: chatIn(r.to) }))) {
      note = BAD;
    }
    if (!note) continue;
    Object.assign(r, { state: 'skipped', note, at: now });
    changed = true;
  }
  return changed;
}

function tick(): void {
  if (!timer) return;
  const s = load();
  for (const c of s.campaigns) {
    if (c.state !== 'running' || (c.startAt || 0) > Date.now()) continue;
    if (c.startAt) {
      const late = Date.now() - c.startAt > MAX_LATE;
      c.startAt = 0;
      spread(c);
      if (late) {
        c.state = 'paused';
        c.reason = 'Tới giờ hẹn thì điện thoại đang tắt. Bấm Gửi tiếp để gửi luôn.';
        notify(c, 'Đợt nhắn chưa gửi đúng giờ', `${c.name}: ${c.reason}`);
      }
      save();
      if (late) continue;
    }
    let changed = dropUnneeded(c);
    const channel = outreachChannel(c.platform);
    const nicks = new Map(channel.nicks().map((n) => [n.id, n]));
    for (const n of c.nicks) {
      const nick = nicks.get(n.id);
      if (!nick && !n.stopped) n.stopped = 'Nick này không còn trong SUPER SONAI';
      const key = nickKey(c.platform, n.id);
      if (!nick || nick.offline || !canUse(c, n) || busy.has(key)) continue;
      if ((s.nextAt[key] || 0) > Date.now() || sentToday(key) >= channel.dayMax) continue;
      const r = c.recipients.find((x) => canTake(n, x));
      if (!r) continue;
      busy.add(key);
      void greet(c, n, r)
        .catch((err) => console.warn('[Nhắn hàng loạt] Lỗi khi gửi:', (err as Error).message))
        .finally(() => {
          busy.delete(key);
          settle(c);
          save();
        });
    }
    settle(c);
    changed ||= (c.state as Campaign['state']) !== 'running';
    if (changed) save();
  }
}

export function startOutreach(): void {
  if (timer) return;
  let cut = false;
  for (const c of load().campaigns) {
    for (const r of c.recipients) {
      if (r.state !== 'sending') continue;
      Object.assign(r, { state: 'failed', note: 'Điện thoại tắt lúc đang gửi. Có thể đã gửi rồi, xem lại cuộc trò chuyện.' });
      load().nextAt[nickKey(c.platform, r.account)] = Date.now() + gapMs(c);
      cut = true;
    }
  }
  if (cut) save();
  timer = setInterval(tick, outreachTiming.tick);
}

export function stopOutreach(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
