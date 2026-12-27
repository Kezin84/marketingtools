/** Đọc link t.me: link bài, link Story, link nhóm hay link mời */
export interface TelegramLink {
  ok: boolean;
  /** Nhóm kín, nick phải ở trong nhóm sẵn */
  isPrivate: boolean;
  /** Link nhóm không kèm bài, app lấy bài mới nhất */
  latest: boolean;
  label: string;
}
const HOSTS = ['t.me', 'telegram.me', 'telegram.dog'];
const isNum = (s?: string): boolean => /^\d+$/.test(s || '');

export function readTelegramLink(raw: string): TelegramLink | null {
  const text = raw.trim();
  if (!text) return null;
  const bad = (label: string): TelegramLink => ({
    ok: false,
    isPrivate: false,
    latest: false,
    label,
  });
  const good = (label: string, x: Partial<TelegramLink> = {}): TelegramLink => ({
    ok: true,
    isPrivate: false,
    latest: false,
    label,
    ...x,
  });
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return bad('Link này chưa đúng');
  }
  if (!HOSTS.includes(url.hostname.toLowerCase().replace(/^www\./, '')))
    return bad('Phải là link Telegram, bắt đầu bằng t.me');
  const [a = '', b = '', c = '', d = ''] = url.pathname.split('/').filter(Boolean);
  if (!b && a.startsWith('+') && a.length > 2)
    return good('Nhóm kín, bài mới nhất', { latest: true });
  if (a.toLowerCase() === 'joinchat' && b.length > 2)
    return good('Nhóm kín, bài mới nhất', { latest: true });
  if (a === 'c' && isNum(b)) {
    if (isNum(c) && isNum(d)) return good(`Nhóm kín, bài số ${d}`, { isPrivate: true });
    if (isNum(c)) return good(`Nhóm kín, bài số ${c}`, { isPrivate: true });
  }
  const name = a.replace(/^@/, '');
  if (!b && /^\w{3,}$/.test(name)) return good(`@${name}, bài mới nhất`, { latest: true });
  if (b === 's' && isNum(c)) return good(`Story của @${name}`);
  if (isNum(b) && isNum(c)) return good(`@${name}, bài số ${c}`);
  if (isNum(b)) return good(`@${name}, bài số ${b}`);
  return bad('Link này chưa đúng, ví dụ đúng: t.me/tenkenh/123');
}
export const openableLink = (raw: string): string =>
  /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
