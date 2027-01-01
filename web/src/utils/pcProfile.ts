import type { PcBrowserProfile, PcProfileStatus } from '@/utils/pcBrowserApi';
import type { PlatformTab } from '@/utils/platform';
import { nextRunOf } from '@/utils/pcSchedule';
import { formatRelativeTime, formatShortTime } from '@/utils/time';

export type StatusTone = 'run' | 'good' | 'wait' | 'bad' | 'mute';

const STATUS: Record<PcProfileStatus, { label: string; tone: StatusTone; action: string }> = {
  new: { label: 'Mới tạo', tone: 'mute', action: 'Mở' },
  ready: { label: 'Sẵn sàng', tone: 'mute', action: 'Mở' },
  queued: { label: 'Chờ lượt', tone: 'mute', action: 'Bỏ chờ' },
  surfing: { label: 'Đang chạy', tone: 'run', action: 'Dừng' },
  manual: { label: 'Đang mở tay', tone: 'good', action: 'Đóng' },
  login_required: { label: 'Cần đăng nhập', tone: 'wait', action: 'Đăng nhập' },
  checkpoint: { label: 'Bị xác minh', tone: 'bad', action: 'Xử lý' },
  error: { label: 'Gặp lỗi', tone: 'bad', action: 'Mở' },
};
export const TONE_TEXT: Record<StatusTone, string> = {
  run: 'text-[#8fd0ff]',
  good: 'text-[#5fd98a]',
  wait: 'text-[#ffc857]',
  bad: 'text-[#ff9d8f]',
  mute: 'text-[#93a3b4]',
};
export const TONE_PILL: Record<StatusTone, string> = {
  run: 'bg-[#2a517a] text-[#a9dcff]',
  good: 'bg-[#1d4a35] text-[#7ee0a0]',
  wait: 'bg-[#4a3d1c] text-[#ffc857]',
  bad: 'bg-[#4d2828] text-[#ffb4a8]',
  mute: 'bg-white/8 text-[#c3ced9]',
};

const WAIT_CODE = { label: 'Chờ nhập mã', tone: 'wait' as StatusTone, action: 'Dừng' };
const HELD = { label: 'Đang tạm dừng', tone: 'wait' as StatusTone, action: 'Dừng' };
const HIDDEN = { label: 'Đang mở ẩn', tone: 'good' as StatusTone, action: 'Đóng' };
export const statusOf = (p: PcBrowserProfile) =>
  p.live?.hold === 'code'
    ? WAIT_CODE
    : p.live?.hold === 'held'
      ? HELD
      : p.status === 'manual' && p.live?.hidden
        ? HIDDEN
        : STATUS[p.status];

/** Đang có cửa sổ hoặc đang chờ tới lượt, nút chính sẽ là dừng lại */
export const isActive = (p: PcBrowserProfile): boolean =>
  p.status === 'surfing' || p.status === 'manual' || p.status === 'queued';
export const needsHand = (p: PcBrowserProfile): boolean =>
  p.status === 'checkpoint' ||
  p.status === 'login_required' ||
  p.status === 'error' ||
  p.live?.hold === 'code';

/** Một câu ngắn nói hồ sơ đang làm gì */
export function doingText(p: PcBrowserProfile): string {
  if (p.live?.hold === 'code') return 'Trang hỏi mã xác minh, bấm Điều khiển để nhập';
  if (p.status === 'surfing') return p.live?.currentAction || 'Đang mở trình duyệt';
  if (p.status === 'manual') {
    return p.live ? `Bạn mở lúc ${formatShortTime(p.live.startedAt)}` : 'Bạn đang mở';
  }
  if (p.status === 'queued') return 'Đang xếp hàng chờ chạy';
  if (needsHand(p)) return p.lastError || statusOf(p).label;
  const next = nextRunOf(p);
  if (Number.isFinite(next)) {
    return next <= Date.now() ? 'Sắp tới lượt chạy' : `Tới lượt lúc ${formatShortTime(next)}`;
  }
  if (p.lastSurfedAt) return `Chạy lần cuối ${formatRelativeTime(p.lastSurfedAt).toLowerCase()}`;
  return p.scripts.length ? 'Chưa chạy lần nào' : 'Chỉ mở tay';
}

const SITES: Array<[RegExp, PlatformTab]> = [
  [/facebook\.com|fb\.com/i, 'facebook'],
  [/instagram\.com/i, 'instagram'],
  [/threads\.(net|com)/i, 'threads'],
  [/zalo\.me/i, 'zalo'],
  [/telegram\.org|t\.me/i, 'telegram'],
  [/whatsapp\.com/i, 'whatsapp'],
];
/** Hồ sơ không mở sẵn trang nào */
export const NO_START_URL = 'about:blank';
export const isNoStart = (url: string): boolean => /^(https?:\/\/)?about:blank/i.test(url);

export const siteOf = (url: string): PlatformTab | null =>
  SITES.find(([re]) => re.test(url))?.[1] || null;

export const deviceLine = (p: PcBrowserProfile): string =>
  p.device ? `${p.device.os}, ${p.device.screen}` : 'Tạo khi mở lần đầu';
export const deviceMore = (p: PcBrowserProfile): string =>
  p.device ? `${p.device.gpu}, ${p.device.cpu} nhân` : '';

const vnDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
export const isToday = (ms: number): boolean => vnDay.format(ms) === vnDay.format(Date.now());
