import { expandSpin } from '@/utils/spintax';
import type { MediaAttachment } from '@/types';
import { callWorker } from '@/utils/facebookApi';
import { SOCIALS, type SocialId } from '@/utils/socialApi';

/** Chào khách hàng loạt trên Zalo, nick Facebook (messenger), Trang (page), Instagram, Threads và WhatsApp. */
export type OutreachPlatform = 'zalo' | 'messenger' | 'page' | SocialId;
export type OutreachGroup = 'facebook' | 'zalo' | SocialId;
export const OUTREACH_PLATFORMS: Record<OutreachGroup, OutreachPlatform[]> = {
  facebook: ['messenger', 'page'],
  zalo: ['zalo'],
  instagram: ['instagram'],
  threads: ['threads'],
  whatsapp: ['whatsapp'],
};

export type RecipientState = 'waiting' | 'sending' | 'sent' | 'skipped' | 'failed';
export interface OutreachNick {
  id: string;
  name: string;
  /** Rỗng = gửi được ngay */
  offline: string;
  /** Số người đã nhắn trong 24 giờ */
  today: number;
}
export interface OutreachCampaign {
  id: string;
  platform: OutreachPlatform;
  name: string;
  state: 'running' | 'paused' | 'completed' | 'stopped';
  reason: string;
  /** Giờ hẹn gửi, 0 hoặc không có là gửi luôn */
  startAt?: number;
  /** Bao nhiêu khách đã nhắn lại, trong đó còn bao nhiêu chưa được trả lời */
  replied?: number;
  open?: number;
  createdAt: number;
  finishedAt: number;
  variants: Array<{ text: string; files: OutreachFile[] }>;
  minSec: number;
  maxSec: number;
  perNick: number;
  total: number;
  count: Record<RecipientState, number>;
  /** Số người lỗi mà gửi lại được */
  retry: number;
  nicks: Array<{
    id: string;
    name: string;
    round: number;
    stopped: string;
    offline: string;
    dayFull: boolean;
    nextAt: number;
  }>;
}
export interface OutreachPlatformState {
  platform: OutreachPlatform;
  minGapSec: number;
  dayMax: number;
  nicks: OutreachNick[];
  campaigns: OutreachCampaign[];
}
export interface OutreachRecipient {
  id: string;
  to: string;
  name: string;
  account: string;
  nick: string;
  state: RecipientState;
  variant: number;
  note: string;
  chat: string;
  at: number;
  /** Trang: mã cuộc trò chuyện */
  ref?: string;
  reply?: string;
  replyAt?: number;
  answered?: '' | 'auto' | 'me';
}
export interface OutreachPerson {
  to: string;
  name: string;
  avatar: string;
  account: string;
  until: number;
  unanswered: boolean;
  greetedAt: number;
  /** Giờ tin cuối, gói cũ trên điện thoại không gửi */
  at?: number;
  ref?: string;
}
export interface OutreachFile {
  filename: string;
  mimeType: string;
  name: string;
}
export interface NewOutreach {
  platform: OutreachPlatform;
  name: string;
  nicks: string[];
  recipients: Array<{ to: string; name: string; account: string; until: number; ref?: string }>;
  variants: Array<{ text: string; files: OutreachFile[] }>;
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
export type OutreachAction = 'pause' | 'resume' | 'now' | 'stop' | 'retry' | 'delete';

const call = <T>(path: string, body: unknown, timeoutMs?: number): Promise<T> =>
  callWorker<T>(`outreach/${path}`, body, timeoutMs);

export const outreachApi = {
  state: (platforms: OutreachPlatform[]) =>
    call<{ platforms: OutreachPlatformState[]; version?: number }>('state', { platforms }),
  recipients: (id: string) => call<OutreachRecipient[]>('recipients', { id }),
  people: (platform: OutreachPlatform, account: string) =>
    call<OutreachPerson[]>('people', { platform, account }, 120_000),
  /** Lần nhắn hàng loạt gần nhất của từng người, 0 = chưa nhắn */
  sentTo: (platform: OutreachPlatform, people: Array<{ to: string; account: string }>) =>
    call<number[]>('sent', { platform, people }),
  test: (input: {
    platform: OutreachPlatform;
    account: string;
    to: string;
    name: string;
    variant: { text: string; files: OutreachFile[] };
  }) => call<{ name: string }>('test', input, 120_000),
  create: (input: NewOutreach) => call<{ id: string; ignored: number }>('create', input),
  control: (id: string, action: OutreachAction) => call<null>('control', { id, action }),
};

export const toOutreachFile = (a: MediaAttachment): OutreachFile => ({
  filename: a.filename,
  mimeType: a.mimeType,
  name: a.originalName || a.filename,
});

// ---- Đọc danh sách dán vào ----

export interface PastedPerson {
  to: string;
  name: string;
}
const PHONE = /\+?\d[\d\s.()-]{6,}\d/;
const FB_LINK =
  /(?:https?:\/\/)?(?:[a-z-]+\.)*(?:facebook\.com|fb\.com|messenger\.com|m\.me)\/[^\s,;|"']+/i;
/** Chữ trơn thì phải có số hoặc dấu chấm mới coi là tên người dùng, để không nhầm với tên khách */
const FB_WORD = /^(?:@[a-z0-9.]{3,60}|[1-9]\d{4,19}|(?=[a-z0-9.]*[\d.])[a-z][a-z0-9.]{4,59})$/i;

function takeZalo(cell: string): { found: string[]; rest: string } {
  const whole = cell.match(PHONE)?.[0] || '';
  // Nhiều số viết liền một dòng, cách nhau bằng dấu cách
  if (whole.replace(/\D/g, '').length > 15) {
    return { found: cell.split(/\s+/).flatMap((w) => w.match(PHONE)?.[0] || []), rest: '' };
  }
  return { found: whole ? [whole] : [], rest: cell.replace(whole, ' ') };
}
function takeWhatsApp(cell: string): { found: string[]; rest: string } {
  const link =
    /(?:https?:\/\/)?(?:wa\.me\/|(?:[a-z]+\.)?whatsapp\.com\/send\/?\?phone=)(?:\+|%2B)?(\d{8,15})\S*/gi;
  return takeZalo(cell.replace(link, '+$1'));
}
function takeFacebook(cell: string): { found: string[]; rest: string } {
  const link = cell.match(FB_LINK)?.[0];
  if (link) return { found: [link], rest: cell.replace(link, ' ') };
  const words = cell.split(/\s+/);
  const found = words.filter((w) => FB_WORD.test(w));
  return { found, rest: words.filter((w) => !FB_WORD.test(w)).join(' ') };
}
/** Dòng nào không có link hay dấu @ thì chữ đầu tiên là tên người dùng, phần sau là tên khách */
function takeSocial(site: string) {
  const link = new RegExp(
    // Link Threads cũ còn dùng đuôi .net
    `(?:https?:\\/\\/)?(?:[a-z-]+\\.)*${site.replace('.com', '\\.(?:com|net)')}\\/[^\\s,;|"']+`,
    'i'
  );
  return (cell: string, i: number): { found: string[]; rest: string } => {
    const hit = cell.match(link)?.[0] || cell.match(/@[a-z0-9._]{1,30}/i)?.[0];
    if (hit) return { found: [hit], rest: cell.replace(hit, ' ') };
    const word = cell.trim();
    return i === 0 && /^[a-z0-9._]{1,30}$/i.test(word)
      ? { found: [word], rest: '' }
      : { found: [], rest: cell };
  };
}
const keyOf = (platform: OutreachPlatform, to: string): string =>
  platform === 'zalo' || platform === 'whatsapp'
    ? to.replace(/\D/g, '').replace(/^(0084|840|84|0)/, '')
    : to
        .toLowerCase()
        .replace(/^@|^(https?:\/\/)?[^/]*\/(t\/|@|profile\.php\?id=)?/g, '')
        .replace(/[/?&#].*$/, '');

/** Mỗi dòng một người, có kèm tên cũng được. bad = dòng không thấy người nhận nào. */
export function readPeople(
  platform: OutreachPlatform,
  text: string
): { people: PastedPerson[]; bad: string[]; repeated: number } {
  const people = new Map<string, PastedPerson>();
  const bad: string[] = [];
  let repeated = 0;
  const take =
    platform === 'zalo'
      ? takeZalo
      : platform === 'whatsapp'
        ? takeWhatsApp
        : platform === 'messenger' || platform === 'page'
          ? takeFacebook
          : takeSocial(SOCIALS[platform].site);
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/"/g, '').trim();
    if (!line) return;
    const cells = line.split(/[,;|\t]+/).map(take);
    const found = cells.flatMap((c) => c.found);
    if (found.length === 0) {
      // Dòng đầu thường là tiêu đề cột
      if (i > 0 || /\d/.test(line)) bad.push(line);
      return;
    }
    const name =
      found.length === 1
        ? cells
            .map((c) => c.rest.replace(/^[\s:–-]+|[\s:–-]+$/g, '').replace(/\s+/g, ' '))
            .find((c) => /\p{L}/u.test(c)) || ''
        : '';
    for (const to of found) {
      const key = keyOf(platform, to);
      if (people.has(key)) repeated++;
      else people.set(key, { to: to.trim(), name });
    }
  });
  return { people: [...people.values()], bad, repeated };
}

/** Xem trước tin như khách nhận. Worker làm y như vậy lúc gửi. */
export function previewGreeting(text: string, rawName: string, pick: number): string {
  const name = rawName.replace(/[{}|]/g, '').trim();
  const now = new Date();
  const date = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...options }).format(now);
  return expandSpin(text, { pick: (options) => pick % options.length })
    .replace(/\{date\}/gi, date({ day: '2-digit', month: '2-digit', year: 'numeric' }))
    .replace(/\{time\}/gi, date({ hour: '2-digit', minute: '2-digit', hour12: false }))
    .replace(/\{(ten|ho_ten)\}/gi, () => name || 'bạn')
    .replace(/\{ten_ngan\}/gi, () => name.split(/\s+/).at(-1) || 'bạn')
    .trim();
}

export function formatDuration(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(m / 60);
  return h ? `${h} giờ${m % 60 ? ` ${m % 60} phút` : ''}` : `${m} phút`;
}
