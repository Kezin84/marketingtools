import type { PcBrowserProfile, PcProfileScript, PcSchedule } from '@/utils/pcBrowserApi';
import { formatShortTime } from '@/utils/time';

const two = (n: number): string => String(n).padStart(2, '0');
export const hourText = (h: number): string => `${two(h)}:00`;
export const everyText = (hours: number): string =>
  hours < 1 ? `${Math.round(hours * 60)} phút` : `${String(hours).replace('.', ',')} tiếng`;

export function scheduleText(s: PcSchedule): string {
  if (s.kind === 'every') return `Mỗi ${everyText(s.hours)}`;
  if (s.kind === 'times') {
    const shown = s.times.slice(0, 2).join(', ');
    return `${shown}${s.times.length > 2 ? ` và ${s.times.length - 2} giờ nữa` : ''} mỗi ngày`;
  }
  return 'Bấm mới chạy';
}

/** Dòng chữ nhỏ dưới tên kịch bản của một hồ sơ */
export function scriptNote(p: PcBrowserProfile, s: PcProfileScript): string {
  if (p.live?.workflowId === s.workflowId) return 'Đang chạy';
  if (!s.enabled) return 'Đang tắt';
  if (s.held) return 'Đang tạm ngưng';
  if (s.schedule.kind !== 'manual' && s.nextAt > Date.now() && s.schedule.kind === 'every') {
    return `${scheduleText(s.schedule)}, tới lượt ${formatShortTime(s.nextAt)}`;
  }
  return scheduleText(s.schedule);
}

/** Hồ sơ gắn nhiều kịch bản thì hiện cái đang chạy, rồi tới cái đang bật đầu tiên */
export function mainScriptOf(p: PcBrowserProfile): PcProfileScript | null {
  return (
    p.scripts.find((s) => s.workflowId === p.live?.workflowId) ||
    p.scripts.find((s) => s.enabled) ||
    p.scripts[0] ||
    null
  );
}

export function scriptsLine(p: PcBrowserProfile): { name: string; note: string; empty: boolean } {
  const main = mainScriptOf(p);
  if (!main) return { name: 'Chưa chọn', note: 'Chỉ mở tay', empty: true };
  const more = p.scripts.length - 1;
  const note = more > 0 ? `${scheduleText(main.schedule)}, còn ${more} nữa` : scriptNote(p, main);
  return { name: main.name, note, empty: false };
}

/** Lượt tự chạy gần nhất sắp tới của hồ sơ, 0 là không có */
export const nextRunOf = (p: PcBrowserProfile): number =>
  Math.min(...p.scripts.map((s) => s.nextAt || Infinity), Infinity);
