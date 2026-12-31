import type { NewInvite } from '@/utils/peopleApi';

/** Đọc danh sách người dùng đưa vào: link trang cá nhân, UID, tên người dùng, hoặc bảng Excel. */

export interface ReadPeople {
  people: NewInvite[];
  dup: number;
  bad: string[];
}

/** Đường dẫn của Facebook, không phải tên người */
const NOT_NAMES = new Set(
  `ads bookmarks business campaign checkpoint dialog events friends gaming groups hashtag help home.php
   latest legal live login login.php marketplace me media messages notifications page pages people permalink.php
   photo photo.php photos plugins policies posts privacy profile.php reel reels saved search settings share
   sharer sharer.php stories story.php video videos watch`.split(/\s+/)
);
const HOSTS = /^(?:[\w-]+\.)*(?:facebook\.com|fb\.com|fb\.me|m\.me)$/i;

/** Dãy số có phải UID không. Số điện thoại thì không nhận. */
function uidOf(raw: string): string {
  let s = raw;
  const sci = /^(\d)\.(\d+)E\+?(\d+)$/i.exec(raw);
  // Excel hay rút gọn thành 1.00084E+14, thiếu số cuối thì ra nhầm người nên không nhận
  if (sci) s = sci[2]!.length >= Number(sci[3]) - 2 ? String(Math.round(Number(raw))) : '';
  return /^[1-9]\d{4,19}$/.test(s) && !/^84\d{9}$/.test(s) ? s : '';
}
const byUid = (uid: string): NewInvite => ({
  uid,
  url: `https://www.facebook.com/profile.php?id=${uid}`,
  name: '',
  avatar: '',
});
function bySlug(slug: string): NewInvite | null {
  if (uidOf(slug)) return byUid(slug);
  if (!/^[a-z0-9.]{5,80}$/i.test(slug) || /^\d+$/.test(slug)) return null;
  if (NOT_NAMES.has(slug.toLowerCase())) return null;
  return { uid: '', url: `https://www.facebook.com/${slug}`, name: '', avatar: '' };
}

/** Link trang cá nhân. Không phải link Facebook thì trả undefined, là link nhưng không phải của một người thì null */
function fromLink(raw: string): NewInvite | null | undefined {
  if (
    !/^(?:https?:\/\/)?(?:[\w-]+\.)*(?:facebook\.com|fb\.com|fb\.me|m\.me)(?:[/?#]|$)/i.test(raw)
  ) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!HOSTS.test(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'profile.php') {
    const uid = uidOf(url.searchParams.get('id') || '');
    return uid ? byUid(uid) : null;
  }
  // facebook.com/people/Ten-Nguoi/1000... và facebook.com/groups/abc/user/1000...
  const uid =
    (parts[0] === 'people' && uidOf(parts[2] || '')) ||
    (parts[0] === 'groups' && parts[2] === 'user' && uidOf(parts[3] || '')) ||
    '';
  if (uid) return byUid(uid);
  return parts[0] ? bySlug(parts[0]) : null;
}

const readOne = (raw: string): NewInvite | null => {
  const s = raw.trim().replace(/^@/, '');
  const link = fromLink(s);
  if (link !== undefined) return link;
  const uid = uidOf(s);
  return uid ? byUid(uid) : bySlug(s);
};

const keyOf = (p: NewInvite): string => p.uid || p.url.toLowerCase();
function collect(found: Array<{ raw: string; person: NewInvite | null }>): ReadPeople {
  const seen = new Map<string, NewInvite>();
  const out: ReadPeople = { people: [], dup: 0, bad: [] };
  for (const { raw, person } of found) {
    if (!person) out.bad.push(raw.slice(0, 120));
    else if (seen.has(keyOf(person))) out.dup++;
    else {
      seen.set(keyOf(person), person);
      out.people.push(person);
    }
  }
  return out;
}

/** Mỗi dòng một người, dán nhiều cột từ Excel cũng được */
export const readPeopleText = (text: string): ReadPeople =>
  readPeopleRows(
    text.split(/\r?\n/).flatMap((line) => {
      const cells = line.split(/[\t,;|]/);
      // Nhiều người viết liền trên một dòng, cách nhau dấu phẩy
      const many = !line.includes('\t') && cells.length > 1 && cells.every((c) => sure(c.trim()));
      return many ? cells.map((c) => [c]) : [cells];
    })
  );

/** Số trong bảng còn có thể là số thứ tự, giá tiền... nên phải đủ dài mới coi là UID */
const longUid = (c: string): string => (uidOf(c).length >= 8 ? uidOf(c) : '');
const sure = (c: string): NewInvite | null =>
  fromLink(c) || (longUid(c) ? byUid(longUid(c)) : null);

/** Bảng nhiều cột: tìm ô có link hoặc UID, ô chữ còn lại là tên */
export function readPeopleRows(rows: string[][]): ReadPeople {
  const found: Array<{ raw: string; person: NewInvite | null }> = [];
  rows.forEach((row, index) => {
    const cells = row.map((c) => c.trim()).filter(Boolean);
    if (!cells.length) return;
    const raw = cells.join(', ');
    if (cells.length === 1) {
      const person = readOne(raw);
      // Dòng tiêu đề của cột
      if (!(index === 0 && HEADER.test(raw))) found.push({ raw, person });
      return;
    }
    // Ô chỉ có một chữ thì không nhận, vì chữ đó có thể là tên
    const link = cells.map((c) => fromLink(c)).find(Boolean);
    const uid = cells.map(longUid).find(Boolean) || '';
    const person = link ? { ...link, uid: link.uid || uid } : uid ? byUid(uid) : null;
    if (!person) {
      if (index > 0 || !cells.some((c) => HEADER.test(c))) found.push({ raw, person: null });
      return;
    }
    const name = cells.find(
      (c) => /\p{L}/u.test(c) && fromLink(c) === undefined && !uidOf(c) && c.length <= 60
    );
    found.push({ raw, person: { ...person, name: name || '' } });
  });
  return collect(found);
}
const HEADER =
  /^(?:uid|id|stt|link|url|username|facebook|name|tên|họ tên|họ và tên|tên người dùng|link facebook|trang cá nhân)$/i;
