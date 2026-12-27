export function formatDateTimeVN(msOrSec: number, isUnixSec = false): string {
  if (!msOrSec) return '—';
  const ms = isUnixSec ? msOrSec * 1000 : msOrSec;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

export function formatShortTime(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  if (sameDay) {
    return new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  }
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
  }).format(d);
}

export function formatRelativeTime(ms?: number | null): string {
  if (!ms) return 'Chưa có';
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 15) return 'Vừa xong';
  if (diffSec < 60) return `${diffSec} giây trước`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  return formatDateTimeVN(ms);
}

export function toLocalDateTimeInput(date = new Date(Date.now() + 30 * 60_000)): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const DAY = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit' });
const CLOCK = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
/** Mốc ngắn cho danh sách: 14:05, Hôm qua, T5, 26/12 */
export function shortDay(ms: number): string {
  const day = new Date(ms).setHours(0, 0, 0, 0);
  const ago = Math.round((new Date().setHours(0, 0, 0, 0) - day) / 86_400_000);
  if (ago === 0) return CLOCK.format(ms);
  if (ago === 1) return 'Hôm qua';
  if (ago > 1 && ago < 7) return ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(ms).getDay()]!;
  return DAY.format(ms);
}
