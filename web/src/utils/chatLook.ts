import type { MessageDoc } from '@/types';

/** Cách nhìn của khung chat Telegram: gộp tin, chia ngày, màu tên, giờ. */

const VN = 'Asia/Ho_Chi_Minh';
const timeFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: VN });
const DAY_MS = 86_400_000;

export const clockTime = (ms: number): string => (ms ? timeFormat.format(ms) : '');
export const dayKey = (ms: number): string => dayFormat.format(ms || 0);

export function dayLabel(ms: number, now = Date.now()): string {
  const key = dayKey(ms);
  if (key === dayKey(now)) return 'Hôm nay';
  if (key === dayKey(now - DAY_MS)) return 'Hôm qua';
  const [year, month, day] = key.split('-').map(Number);
  const sameYear = key.slice(0, 4) === dayKey(now).slice(0, 4);
  return `${day} tháng ${month}${sameYear ? '' : `, ${year}`}`;
}

/** Cách nhau quá 15 phút thì tách nhóm, giống app Telegram */
const GROUP_GAP_MS = 15 * 60_000;
export const sameRun = (a: MessageDoc, b: MessageDoc): boolean =>
  a.isOutgoing === b.isOutgoing &&
  (a.isOutgoing || (a.senderId || a.senderName) === (b.senderId || b.senderName)) &&
  Math.abs(b.createdAt - a.createdAt) < GROUP_GAP_MS &&
  dayKey(a.createdAt) === dayKey(b.createdAt);

const NAME_COLORS = ['#f28b82', '#f6ad6b', '#b39ddb', '#8fce7e', '#6fcfcf', '#7ab8ea', '#f08fb8'];
export function nameColor(id: string): string {
  let sum = 0;
  for (const ch of id) sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  return NAME_COLORS[sum % NAME_COLORS.length];
}

export function durationText(seconds = 0): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const tail = `${String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
  return h ? `${h}:${tail}` : tail;
}

const EMOJI_ONLY =
  /^(?:\p{Extended_Pictographic}(?:\ufe0f|[\u{1f3fb}-\u{1f3ff}])?(?:\u200d\p{Extended_Pictographic}(?:\ufe0f|[\u{1f3fb}-\u{1f3ff}])?)*|\p{Regional_Indicator}{2}|\s)+$/u;
/** Tin chỉ có 1 tới 3 icon thì hiện to, không khung */
export function isBigEmoji(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 40 || !EMOJI_ONLY.test(t)) return false;
  const count = [...new Intl.Segmenter().segment(t.replace(/\s+/g, ''))].length;
  return count <= 3;
}
