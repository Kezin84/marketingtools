import { ORDER_OPEN, type OrderDoc } from '@/stores/orders';

/** Tính ngày giờ cho lịch giao hàng. Tuần bắt đầu từ thứ Hai. */

export const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
export type CalendarSpan = 'month' | 'week' | 'day';

const two = (n: number): string => String(n).padStart(2, '0');
export const clockOf = (ms: number): string => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
/** 0 giờ của ngày đó, cộng thêm vài ngày */
export function dayStart(ms: number, plus = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus).getTime();
}
const weekStart = (ms: number): number => dayStart(ms, -((new Date(ms).getDay() + 6) % 7));

/** Các ngày hiện trên lịch: một ngày, một tuần, hoặc đủ các tuần có ngày trong tháng */
export function calendarDays(day: number, span: CalendarSpan): number[] {
  if (span === 'day') return [dayStart(day)];
  const d = new Date(day);
  const from = weekStart(
    span === 'week' ? day : new Date(d.getFullYear(), d.getMonth(), 1).getTime()
  );
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getTime();
  const days: number[] = [];
  for (let i = 0; i < 42; i += 1) {
    const at = dayStart(from, i);
    if (i % 7 === 0 && i > 0 && (span === 'week' || at > last)) break;
    days.push(at);
  }
  return days;
}
/** Sang tháng, tuần hoặc ngày trước, sau. Ngày 31 sang tháng ngắn thì dừng ở ngày cuối tháng */
export function stepDay(day: number, span: CalendarSpan, by: -1 | 1): number {
  if (span !== 'month') return dayStart(day, span === 'week' ? by * 7 : by);
  const d = new Date(day);
  const last = new Date(d.getFullYear(), d.getMonth() + by + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + by, Math.min(d.getDate(), last)).getTime();
}

/** Hôm nay, Ngày mai, T5 31/12 */
export function dayName(ms: number, now = Date.now()): string {
  const away = Math.round((dayStart(ms) - dayStart(now)) / 86_400_000);
  if (away >= -1 && away <= 1) return ['Hôm qua', 'Hôm nay', 'Ngày mai'][away + 1]!;
  const d = new Date(ms);
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : `/${d.getFullYear()}`;
  return `${WEEKDAYS[(d.getDay() + 6) % 7]} ${two(d.getDate())}/${two(d.getMonth() + 1)}${year}`;
}
/** Ngày viết giữa câu: hôm nay, ngày mai, T5 31/12 */
export const dayInText = (ms: number): string =>
  dayName(ms).replace(/^[HN]/, (c) => c.toLowerCase());
export const whenText = (ms: number): string => `${clockOf(ms)} ${dayInText(ms)}`;

/** Đơn còn phải giao */
export const isRunning = (o: OrderDoc): boolean =>
  ORDER_OPEN.includes(o.status) || o.status === 'confirmed';
export const isLate = (o: OrderDoc, now: number): boolean =>
  isRunning(o) && Boolean(o.deliverAt) && o.deliverAt! < now;
export const orderTitle = (o: OrderDoc): string =>
  [o.item, o.quantity].filter(Boolean).join(', ') || 'Chưa rõ món';

/** Giờ giao khi xếp đơn sang ngày khác: giữ giờ cũ, chưa có thì 9 giờ sáng, đã qua thì giờ tròn tới */
export function timeOnDay(day: number, old = 0, now = Date.now()): number {
  const d = new Date(day);
  const o = new Date(old);
  const at = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    old ? o.getHours() : 9,
    old ? o.getMinutes() : 0
  ).getTime();
  if (old || at > now || dayStart(now) !== dayStart(day)) return at;
  const next = new Date(now);
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    Math.min(23, next.getHours() + 1)
  ).getTime();
}
/** Giờ giao khi thả đơn vào ô giờ: cùng giờ thì giữ số phút, giờ hiện tại thì lấy mốc 15 phút sắp tới. 0 là đã qua */
export function timeAtHour(day: number, hour: number, old = 0, now = Date.now()): number {
  const d = new Date(day);
  const o = new Date(old);
  const make = (minute: number): number =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute).getTime();
  const at = make(old && o.getHours() === hour ? o.getMinutes() : 0);
  if (at > now) return at;
  const n = new Date(now);
  if (dayStart(now) !== dayStart(day) || n.getHours() !== hour) return 0;
  return make((Math.floor(n.getMinutes() / 15) + 1) * 15);
}
