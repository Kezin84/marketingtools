/** Giờ phút, khác ngày thì ghi thêm ngày */
export function shortClock(ts: number): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${time} ngày ${d.getDate()}/${d.getMonth() + 1}`;
}

/** 7 giờ sáng gần nhất sắp tới, sát quá thì tính sang hôm sau */
export function nextMorning(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(7, 0, 0, 0);
  if (d.getTime() - now < 3600_000) d.setDate(d.getDate() + 1);
  return d.getTime();
}
