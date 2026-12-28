import type { CallInfo, MessageDoc, VoiceInfo } from '@/types';

/** Cách nhìn của các khung chat: gộp tin, chia ngày, màu tên, giờ. */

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
const closeInTime = (a: number, b: number): boolean =>
  Math.abs(b - a) < GROUP_GAP_MS && dayKey(a) === dayKey(b);
export const sameRun = (a: MessageDoc, b: MessageDoc): boolean =>
  a.isOutgoing === b.isOutgoing &&
  (a.isOutgoing || (a.senderId || a.senderName) === (b.senderId || b.senderName)) &&
  closeInTime(a.createdAt, b.createdAt);

/** Chỗ của mỗi tin trong nhóm: đầu, cuối, có mở ngày mới không. `from` khác nhau = người khác */
export function placeInRuns(
  list: Array<{ at: number; from: string }>
): Array<{ first: boolean; last: boolean; day: string }> {
  const joined = (i: number): boolean => {
    const [a, b] = [list[i - 1], list[i]];
    return Boolean(a && b) && a.from === b.from && closeInTime(a.at, b.at);
  };
  return list.map((x, i) => ({
    first: !joined(i),
    last: !joined(i + 1),
    day: i > 0 && dayKey(list[i - 1].at) === dayKey(x.at) ? '' : dayLabel(x.at),
  }));
}

/** Một tin đã tính sẵn để ChatBubble vẽ */
export interface BubbleView {
  id: string;
  mine: boolean;
  first: boolean;
  last: boolean;
  /** Có chữ = mở đầu một ngày mới */
  day: string;
  /** Dòng báo ở giữa, có thì bỏ qua mọi phần dưới */
  notice: string;
  /** Tên người gửi trong nhóm, rỗng = không hiện */
  name: string;
  forwarded: boolean;
  /** id rỗng = tin đó không có trong khung, không bấm tới được */
  quoted: { id: string; name: string; text: string } | null;
  sticker: string;
  /** Nhãn dán là hình vẽ động, phải có trình phát riêng */
  stickerMoves?: boolean;
  visuals: Array<{
    kind: 'image' | 'video';
    url: string;
    name?: string;
    w?: number;
    h?: number;
    /** Video ngắn tự chạy, lặp lại, không tiếng */
    gif?: boolean;
  }>;
  voice: string;
  /** Chỉ biết với tin thoại vừa gửi từ đây */
  voiceInfo?: VoiceInfo;
  call?: CallInfo;
  files: Array<{ url: string; name?: string; size?: number }>;
  /** Đã khử HTML của người gửi */
  html: string;
  bigEmoji: boolean;
  /** Chữ nghiêng thay cho nội dung không có, ví dụ tin đã thu hồi */
  note: string;
  reactions: Array<{ emoji: string; count: number; title: string; mine: boolean }>;
  at: number;
  edited: boolean;
  /** Tin do AI hoặc phần tự động gửi */
  sentBy?: string;
  state: '' | 'pending' | 'failed' | 'sent' | 'read';
}

/** Bề ngang ảnh, video trong khung chat, 0 = chưa biết cỡ */
export const mediaWidth = (w?: number, h?: number): number =>
  w && h ? Math.round(Math.max(190, Math.min(330, 380 * (w / h)))) : 0;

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

/** Thời gian nói chuyện viết bằng chữ, ví dụ "2 phút 5 giây" */
export function talkTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [h && `${h} giờ`, m && `${m} phút`, !h && (s % 60 || !m) && `${s % 60} giây`]
    .filter(Boolean)
    .join(' ');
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
