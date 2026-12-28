import type { CampaignTarget, NativeScheduledItem, ScheduledCampaignDoc } from '@/types';

/** Một ô trên lịch đăng bài: bài hẹn, một lượt của lịch lặp, hoặc bài đã đăng. */
export interface CalendarCard {
  key: string;
  at: number;
  title: string;
  sub: string;
  tone: 'once' | 'repeat' | 'paused' | 'done';
  /** Dòng trạng thái ở cuối ô */
  state: string;
  mood: 'dim' | 'good' | 'bad' | 'wait' | 'main';
  /** Kéo được sang ngày khác */
  movable?: boolean;
  /** Số lượt đăng gộp trong ô này */
  runs: number;
  /** Mã bài của Zalo, Facebook, hoặc mã đợt đã đăng */
  ref?: string;
  items?: NativeScheduledItem[];
  campaign?: ScheduledCampaignDoc;
}

export const DAY_MS = 86_400_000;
const NEAR_MS = 10 * 60_000;
const MEDIA: Record<string, string> = { photo: 'Ảnh', video: 'Video', document: 'Tệp' };
const WEEKDAY = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const SHORT_DAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const two = (n: number): string => String(n).padStart(2, '0');

export const clockOf = (ms: number): string => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
export const dateOf = (ms: number): string => {
  const d = new Date(ms);
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}`;
};
export const shortWeekday = (ms: number): string => SHORT_DAY[new Date(ms).getDay()]!;
/** 0 giờ của ngày cách hôm nay n ngày */
export function dayStart(n = 0, from = Date.now()): number {
  const d = new Date(from);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}
export function dayName(ms: number): string {
  if (ms === dayStart()) return 'Hôm nay';
  const d = new Date(ms);
  return `${WEEKDAY[d.getDay()]} ${d.getDate()}`;
}
/** "20:00 hôm nay", "09:00 Thứ hai 28/12" */
export function sayMoment(ms: number): string {
  const day = dayStart(0, ms);
  if (day === dayStart()) return `${clockOf(ms)} hôm nay`;
  if (day === dayStart(1)) return `${clockOf(ms)} ngày mai`;
  return `${clockOf(ms)} ${WEEKDAY[new Date(ms).getDay()]} ${dateOf(ms)}`;
}
export function timeLeft(ms: number, now = Date.now()): string {
  const min = Math.floor((ms - now) / 60_000);
  if (min <= 0) return 'Sắp đăng';
  if (min < 60) return `Còn ${min} phút`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `Còn ${h} giờ ${min % 60} phút` : `Còn ${h} giờ`;
  return h % 24 ? `Còn ${Math.floor(h / 24)} ngày ${h % 24} giờ` : `Còn ${h / 24} ngày`;
}

export function firstLine(html: string): string {
  const text = html
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
  return (text.split('\n').find((l) => l.trim()) || '').trim();
}
function itemTitle(i: NativeScheduledItem): string {
  return (
    firstLine(i.html || '') ||
    i.snippet?.trim() ||
    MEDIA[i.mediaKind || ''] ||
    (i.mediaKind ? 'Bài có tệp' : 'Bài hẹn giờ')
  );
}
/** Một nhóm mà hai nick cùng đăng thì tính là hai nơi */
const countGroups = (
  list: Array<Pick<CampaignTarget, 'accountId' | 'chatId' | 'chatTitle'>>
): string => {
  const ids = new Set(list.map((t) => `${t.accountId}|${t.chatId}`));
  return ids.size === 1 ? list[0]!.chatTitle || '1 nhóm' : `${ids.size} nơi`;
};

/** Cùng một bài hẹn vào nhiều nhóm sát giờ nhau thì gộp một ô, album nhiều ảnh cũng vậy. */
export function nativeCards(items: NativeScheduledItem[], now = Date.now()): CalendarCard[] {
  const out: CalendarCard[] = [];
  const last = new Map<string, CalendarCard>();
  const album = new Map<string, CalendarCard>();
  const sorted = [...items].sort(
    (a, b) => a.scheduleDate - b.scheduleDate || a.telegramMsgId - b.telegramMsgId
  );
  for (const i of sorted) {
    const at = i.scheduleDate * 1000;
    // Ảnh thứ hai trở đi của album không có chữ, cùng nhóm và cùng giờ với ảnh đầu
    const spot = `${i.accountId}|${i.chatId}|${i.scheduleDate}`;
    const lead = i.mediaKind && !i.html ? album.get(spot) : undefined;
    if (lead) {
      lead.items!.push(i);
      continue;
    }
    const same = `${i.mediaKind || ''}|${i.html || i.snippet}`;
    const near = last.get(same);
    if (
      near &&
      at - near.items![near.items!.length - 1]!.scheduleDate * 1000 <= NEAR_MS &&
      dayStart(0, at) === dayStart(0, near.at) &&
      !near.items!.some((x) => x.accountId === i.accountId && x.chatId === i.chatId)
    ) {
      near.items!.push(i);
      near.runs++;
      near.sub = countGroups(near.items!);
      if (i.mediaKind) album.set(spot, near);
      continue;
    }
    const card: CalendarCard = {
      key: `n:${i.accountId}:${i.id}`,
      at,
      title: itemTitle(i),
      sub: countGroups([i]),
      tone: 'once',
      state: 'Đã hẹn',
      mood: 'dim',
      movable: true,
      runs: 1,
      items: [i],
    };
    last.set(same, card);
    if (i.mediaKind) album.set(spot, card);
    out.push(card);
  }
  for (const c of out) {
    if (c.at >= now - 60_000) continue;
    c.tone = 'done';
    c.state = 'Đã tới giờ đăng';
    c.mood = 'good';
    c.movable = false;
    c.runs = 0;
  }
  return out;
}

const ymdTime = (v: string | null | undefined, endOfDay: boolean): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
  if (!m) return null;
  return new Date(+m[1]!, +m[2]! - 1, +m[3]! + (endOfDay ? 1 : 0)).getTime() - (endOfDay ? 1 : 0);
};

export const campaignTitle = (c: ScheduledCampaignDoc): string =>
  c.name?.trim() || firstLine(c.html || '') || 'Lịch đăng';

const sayLoop = (c: ScheduledCampaignDoc): string =>
  c.mode === 'daily'
    ? 'Lặp mỗi ngày'
    : c.mode === 'weekly'
      ? 'Lặp theo thứ'
      : `Lặp mỗi ${(c.intervalMinutes || 60) % 60 ? `${c.intervalMinutes} phút` : `${(c.intervalMinutes || 60) / 60} giờ`}`;
/** "Hoàn tất: 12/14 thành công, 2 lỗi" của điện thoại thành một chữ ngắn */
export function doneMood(failed: number, sent = 1): Pick<CalendarCard, 'state' | 'mood'> {
  if (!failed) return { state: 'Đã đăng', mood: 'good' };
  return { state: sent ? `Lỗi ${failed} nơi` : 'Chưa đăng được', mood: 'bad' };
}

/** Các lượt của một lịch trong khoảng [from, to). Lịch cách nhau vài phút thì gộp theo ngày. */
export function campaignCards(
  c: ScheduledCampaignDoc,
  from: number,
  to: number,
  now = Date.now()
): CalendarCard[] {
  const out: CalendarCard[] = [];
  const groups = countGroups(c.targets);
  const add = (at: number, over: Partial<CalendarCard> = {}): void => {
    out.push({
      key: `c:${c.id}:${at}`,
      at,
      title: campaignTitle(c),
      sub: groups,
      state: !c.enabled ? 'Tạm dừng' : c.mode === 'once_multi' ? 'Đã hẹn' : sayLoop(c),
      mood: !c.enabled || c.mode === 'once_multi' ? 'dim' : 'wait',
      movable: c.enabled && c.mode === 'once_multi',
      tone: c.enabled ? (c.mode === 'once_multi' ? 'once' : 'repeat') : 'paused',
      runs: 1,
      campaign: c,
      ...over,
    });
  };
  if (c.lastRunAt && c.lastRunAt >= from && c.lastRunAt < to) {
    const text = c.lastRunSummary || '';
    add(c.lastRunAt, {
      tone: 'done',
      runs: 0,
      movable: false,
      ...(/Đang gửi/.test(text)
        ? { state: 'Đang đăng', mood: 'main' as const }
        : doneMood(
            Number(/(\d+) lỗi/.exec(text)?.[1] || 0),
            Number(/(\d+)\/\d+/.exec(text)?.[1] ?? 1)
          )),
    });
  }
  if (c.mode === 'once_multi') {
    if (c.nextRunAt && c.nextRunAt >= from && c.nextRunAt < to) add(c.nextRunAt);
    return out;
  }
  // Đang bật mà không còn lượt nào thì lịch đã chạy xong
  if (c.enabled && !c.nextRunAt) return out;
  const start = Math.max(c.enabled ? c.nextRunAt! : now, ymdTime(c.startDate, false) ?? 0);
  const end = Math.min(to, (ymdTime(c.endDate, true) ?? Infinity) + 1);

  if (c.mode === 'interval') {
    const step = Math.max(5, Number(c.intervalMinutes || 60)) * 60_000;
    let at = start;
    if (at < from) at += Math.ceil((from - at) / step) * step;
    while (at < end) {
      const stop = Math.min(end, dayStart(1, at));
      const runs = Math.ceil((stop - at) / step);
      add(at, {
        runs: c.enabled ? runs : 0,
        ...(c.enabled && runs > 1 ? { state: `${sayLoop(c)}, ${runs} lượt` } : {}),
      });
      at += runs * step;
    }
    return out;
  }

  const slots = c.timeSlots?.length ? c.timeSlots : [c.timeOfDay || '09:00'];
  for (let day = dayStart(0, from); day < end; day = dayStart(1, day)) {
    const d = new Date(day);
    if (c.mode === 'weekly' && !(c.daysOfWeek || []).includes(d.getDay())) continue;
    for (const s of slots) {
      const [h, m] = s.split(':').map(Number);
      const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h || 0, m || 0).getTime();
      if (at >= from && at < end && at >= start - 59_999) add(at, { runs: c.enabled ? 1 : 0 });
    }
  }
  return out;
}

const vnDate = (v: string): string => v.split('-').reverse().join('/');
/** "Hằng ngày lúc 09:00", "T2, T4 lúc 20:00", "Cách 2 giờ" */
export function sayRepeat(c: ScheduledCampaignDoc): string {
  const slots = c.timeSlots?.length ? c.timeSlots : [c.timeOfDay || '09:00'];
  const at =
    slots.length > 3
      ? `${slots.length} lượt, từ ${slots[0]} tới ${slots[slots.length - 1]}`
      : `lúc ${slots.join(', ')}`;
  let text: string;
  if (c.mode === 'once_multi') text = 'Một lần';
  else if (c.mode === 'daily') text = `Hằng ngày ${at}`;
  else if (c.mode === 'weekly') {
    text = `${(c.daysOfWeek || []).map((d) => SHORT_DAY[d]).join(', ')} ${at}`;
  } else {
    const m = c.intervalMinutes || 60;
    text = `Cách ${m % 60 ? `${m} phút` : `${m / 60} giờ`}`;
  }
  if (c.startDate && ymdTime(c.startDate, false)! > Date.now())
    text += `, từ ${vnDate(c.startDate)}`;
  return c.endDate ? `${text}, tới ${vnDate(c.endDate)}` : text;
}
/** Dòng trạng thái của một lịch trong danh sách */
export function campaignState(c: ScheduledCampaignDoc): string {
  if (!c.enabled) return 'Tạm dừng';
  return c.nextRunAt ? `Lần tới ${sayMoment(c.nextRunAt)}` : 'Đã xong';
}
