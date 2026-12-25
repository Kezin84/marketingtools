import { ref } from 'vue';

const TICK_MS = 30_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const now = ref(Date.now());
const tick = (): void => {
  now.value = Date.now();
};
window.setInterval(tick, TICK_MS);
// Tab bị ẩn thì đồng hồ chạy chậm, mở lại là tính lại ngay
document.addEventListener('visibilitychange', tick);

/** "2 phút trước". Dùng trong giao diện thì tự đổi theo thời gian. */
export function timeAgo(ms?: number | null): string {
  if (!ms) return '';
  // Tin mới về giữa hai nhịp thì mốc của nó muộn hơn now
  const diff = Math.max(now.value, Date.now()) - ms;
  if (diff < MINUTE) return 'Vừa xong';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} phút trước`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} giờ trước`;
  const days = Math.floor(diff / DAY);
  if (days < 7) return `${days} ngày trước`;
  if (days < 30) return `${Math.floor(days / 7)} tuần trước`;
  if (days < 365) return `${Math.floor(days / 30)} tháng trước`;
  return `${Math.floor(days / 365)} năm trước`;
}
