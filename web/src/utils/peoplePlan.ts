import type { InviteQueue } from '@/utils/peopleApi';

/** Ước lượng giờ mời từng người đang chờ. Chỉ để xem trước, điện thoại mới là bên quyết định giờ thật. */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const VN = 7 * 60 * MINUTE;

type Plan = Pick<
  InviteQueue,
  'minMin' | 'maxMin' | 'from' | 'to' | 'limitNow' | 'today' | 'nextAt'
>;
const dayOf = (ts: number): number => Math.floor((ts + VN) / DAY);
const atMinute = (day: number, minute: number): number => day * DAY - VN + minute * MINUTE;

/** Giờ dự kiến của `count` người kế tiếp */
export function inviteTimes(q: Plan, count: number, now = Date.now()): number[] {
  const out: number[] = [];
  const gap = ((q.minMin + q.maxMin) / 2) * MINUTE;
  let at = Math.max(now, q.nextAt);
  let day = dayOf(now);
  let done = q.today;
  while (out.length < count) {
    if (dayOf(at) !== day) {
      day = dayOf(at);
      done = 0;
    }
    if (at < atMinute(day, q.from)) at = atMinute(day, q.from);
    if ((q.limitNow && done >= q.limitNow) || at >= atMinute(day, q.to)) {
      at = atMinute(day + 1, q.from);
      continue;
    }
    out.push(at);
    done++;
    at += gap;
  }
  return out;
}

const CLOCK = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
export const vnClock = (ts: number): string => CLOCK.format(ts);

/** "Sau 12 phút" cho người kế tiếp, còn lại "Khoảng 09:58", "Ngày mai", "Ngày 5/1" */
export function inviteWhen(at: number, first: boolean, now = Date.now()): string {
  const days = dayOf(at) - dayOf(now);
  if (days === 0) {
    const min = Math.ceil((at - now) / MINUTE);
    if (first && min <= 1) return 'Sắp mời';
    return first && min < 60 ? `Sau ${min} phút` : `Khoảng ${vnClock(at)}`;
  }
  if (days === 1) return first ? `Ngày mai, ${vnClock(at)}` : 'Ngày mai';
  const d = new Date(at + VN);
  return `Ngày ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
}

/** Mấy ngày nữa thì mời hết `count` người, 1 = trong hôm nay */
export function daysToFinish(q: Plan, count: number, now = Date.now()): number {
  const last = inviteTimes(q, count, now).pop();
  return last ? dayOf(last) - dayOf(now) + 1 : 0;
}

export const clockOf = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const minuteOf = (clock: string): number => {
  const [h, m] = clock.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
