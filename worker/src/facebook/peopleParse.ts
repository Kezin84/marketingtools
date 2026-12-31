/**
 * Đọc người từ dữ liệu mà trang web Facebook tự dùng. Trạm trình duyệt ảo trên máy tính cũng dùng tệp này,
 * nên không được nhập tệp nào khác vào đây.
 */

type Obj = Record<string, unknown>;

export type PersonFrom = 'comment' | 'reaction' | 'share' | 'member';
/** friends = đã là bạn, sent = đã gửi lời mời, incoming = họ mời mình, no = không cho mời */
export type Relation = '' | 'can' | 'friends' | 'sent' | 'incoming' | 'no';

export interface FoundPerson {
  uid: string;
  name: string;
  url: string;
  avatar: string;
  from: PersonFrom[];
  /** LIKE, LOVE... */
  reaction: string;
  /** Câu bình luận đầu tiên */
  text: string;
  /** Giờ bình luận hoặc chia sẻ, 0 = Facebook không cho biết */
  at: number;
  relation: Relation;
  admin: boolean;
}

export interface PageMark {
  cursor: string;
  more: boolean;
}

/** Một danh sách lật trang trong dữ liệu: danh sách thành viên, người thả cảm xúc... */
export interface PeopleList {
  key: string;
  people: FoundPerson[];
  page: PageMark | null;
}

const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
const get = (v: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Obj)[k] : undefined), v);

/** Duyệt mọi object, cha trước con, đúng thứ tự trên trang. visit trả về false thì không vào sâu hơn. */
function each(root: unknown, visit: (o: Obj, key: string) => boolean | void): void {
  const stack: Array<[unknown, string]> = [[root, '']];
  while (stack.length > 0) {
    const [v, key] = stack.pop()!;
    if (!v || typeof v !== 'object') continue;
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) stack.push([v[i], key]);
      continue;
    }
    if (visit(v as Obj, key) === false) continue;
    const entries = Object.entries(v);
    for (let i = entries.length - 1; i >= 0; i--) stack.push([entries[i]![1], entries[i]![0]]);
  }
}

/** Dữ liệu nhúng sẵn trong trang */
export function embeddedData(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(
    /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g
  )) {
    try {
      out.push(JSON.parse(m[1]!));
    } catch {
      // Khối không phải dữ liệu
    }
  }
  return out;
}

const RELATIONS: Record<string, Relation> = {
  CAN_REQUEST: 'can',
  ARE_FRIENDS: 'friends',
  OUTGOING_REQUEST: 'sent',
  INCOMING_REQUEST: 'incoming',
  CANNOT_REQUEST: 'no',
};
export const relationOf = (v: unknown): Relation => RELATIONS[str(v)] || '';

/** Đường dẫn trang cá nhân gọn: bỏ tham số theo dõi, đường dẫn trong nhóm đổi về trang cá nhân */
export function profileUrl(uid: string, raw = ''): string {
  const m = /^https:\/\/(?:[\w-]+\.)?facebook\.com\/([A-Za-z0-9.]{3,80})\/?(?:\?|$)/.exec(raw);
  if (m && !/^(profile\.php|groups|people|pages|watch|permalink\.php|story\.php)$/i.test(m[1]!)) {
    return `https://www.facebook.com/${m[1]}`;
  }
  return `https://www.facebook.com/profile.php?id=${uid}`;
}

const pictureOf = (o: Obj): string => {
  for (const key of ['profile_picture', 'profile_picture_depth_0', 'profilePicture', 'image']) {
    const uri = str(get(o[key], 'uri'));
    if (uri.startsWith('https://')) return uri;
  }
  return '';
};

function toPerson(o: Obj, from: PersonFrom): FoundPerson | null {
  if (o.__typename !== undefined && o.__typename !== 'User') return null;
  const uid = str(o.id);
  const name = str(o.name).trim();
  if (!/^\d{5,20}$/.test(uid) || !name) return null;
  return {
    uid,
    name,
    url: profileUrl(uid, str(o.url) || str(o.profile_url)),
    avatar: pictureOf(o),
    from: [from],
    reaction: '',
    text: '',
    at: 0,
    relation: relationOf(o.friendship_status),
    admin: false,
  };
}

/** Gộp người trùng, giữ phần có thông tin */
export function mergePeople(book: Map<string, FoundPerson>, list: FoundPerson[]): number {
  let fresh = 0;
  for (const p of list) {
    const old = book.get(p.uid);
    if (!old) {
      book.set(p.uid, { ...p, from: [...p.from] });
      fresh++;
      continue;
    }
    for (const f of p.from) if (!old.from.includes(f)) old.from.push(f);
    old.avatar ||= p.avatar;
    old.reaction ||= p.reaction;
    old.text ||= p.text;
    old.at ||= p.at;
    old.relation = p.relation || old.relation;
    old.admin ||= p.admin;
  }
  return fresh;
}

const markOf = (v: unknown): PageMark | null => {
  const more = get(v, 'has_next_page');
  return typeof more === 'boolean' ? { more, cursor: str(get(v, 'end_cursor')) } : null;
};

/** Mọi danh sách người trong dữ liệu, gộp theo tên danh sách */
export function readLists(root: unknown, from: PersonFrom): PeopleList[] {
  const lists = new Map<string, { people: Map<string, FoundPerson>; page: PageMark | null }>();
  const list = (key: string) => {
    if (!lists.has(key)) lists.set(key, { people: new Map(), page: null });
    return lists.get(key)!;
  };
  each(root, (o, key) => {
    if (Array.isArray(o.edges) && key) {
      const admin = /admin|moderator/i.test(key);
      const people: FoundPerson[] = [];
      for (const e of o.edges) {
        const node = get(e, 'node');
        const p = isObj(node) ? toPerson(node, from) : null;
        if (!p) continue;
        p.admin = admin;
        p.reaction = str(get(e, 'feedback_reaction_info', 'reaction_type'));
        people.push(p);
      }
      const page = markOf(o.page_info);
      if (people.length || page) {
        const l = list(key);
        mergePeople(l.people, people);
        l.page = page || l.page;
      }
    }
    // Vị trí trang kế có khi được gửi riêng thành một mẩu sau đó
    if (Array.isArray(o.path)) {
      const page = markOf(get(o.data, 'page_info'));
      const at = o.path.filter((x): x is string => typeof x === 'string').pop();
      if (page && at) list(at).page = page;
    }
  });
  return [...lists].map(([key, l]) => ({ key, people: [...l.people.values()], page: l.page }));
}

export interface CommentPeople {
  people: FoundPerson[];
  /** Mã của người dùng tên ẩn danh trong nhóm, không kết bạn được */
  hidden: string[];
  page: PageMark | null;
  count: number;
}

export function readCommenters(root: unknown): CommentPeople {
  const book = new Map<string, FoundPerson>();
  const hidden = new Set<string>();
  const seen = new Set<string>();
  let page: PageMark | null = null;
  each(root, (o, key) => {
    if (key === 'comments' && Array.isArray(o.edges)) page = markOf(o.page_info) || page;
    if (
      Array.isArray(o.path) &&
      o.path.includes('comments') &&
      !o.path.includes('replies_connection')
    ) {
      page = markOf(get(o.data, 'page_info')) || page;
    }
    const at = Number(o.created_time) * 1000;
    if (!isObj(o.author) || !at || !str(o.id)) return;
    seen.add(str(o.id));
    const type = o.author.__typename;
    if (type !== undefined && type !== 'User') {
      if (/Anon|Nickname/i.test(str(type)) && o.author.id) hidden.add(str(o.author.id));
      return;
    }
    const p = toPerson(o.author, 'comment');
    if (!p) return;
    p.text = (str(get(o.body, 'text')) || str(get(o.preferred_body, 'text')))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300);
    p.at = at;
    mergePeople(book, [p]);
  });
  return { people: [...book.values()], hidden: [...hidden], page, count: seen.size };
}

/** Người chia sẻ: chỉ lấy chủ của bài chia sẻ, không lấy chủ bài gốc nằm bên trong */
export function readSharers(root: unknown): { people: FoundPerson[]; page: PageMark | null } {
  const book = new Map<string, FoundPerson>();
  let page: PageMark | null = null;
  each(root, (o, key) => {
    if (Array.isArray(o.path) && o.path.includes('reshares')) {
      page = markOf(get(o.data, 'page_info')) || page;
    }
    if (key !== 'reshares' || !Array.isArray(o.edges)) return;
    page = markOf(o.page_info) || page;
    for (const e of o.edges) {
      const node = get(e, 'node');
      if (!isObj(node)) continue;
      let who: FoundPerson | null = null;
      let at = Number(node.creation_time) * 1000 || 0;
      each(node, (x, k) => {
        if (/^(attached_story|attachments|feedback|to|via)$/.test(k)) return false;
        at ||= Number(x.creation_time) * 1000 || 0;
        const first = Array.isArray(x.actors) ? x.actors.find(isObj) : undefined;
        if (!who && first) who = toPerson(first, 'share');
        return !(who && at);
      });
      if (who) mergePeople(book, [{ ...(who as FoundPerson), at }]);
    }
    return false;
  });
  return { people: [...book.values()], page };
}

/** Các tham số trang đã dùng, trong đó có những cờ mà lệnh lật trang cũng cần */
export function pageVariables(root: unknown): { flags: Obj; groupId: string; userId: string } {
  const out = { flags: {} as Obj, groupId: '', userId: '' };
  each(root, (o) => {
    if (!o.queryID || !isObj(o.variables)) return;
    for (const [k, v] of Object.entries(o.variables)) {
      if (k.startsWith('__relay_internal__pv__')) out.flags[k] = v;
    }
    out.groupId ||= str(o.variables.groupID);
    out.userId ||= str(o.variables.userID);
  });
  return out;
}

export interface ProfileInfo {
  uid: string;
  name: string;
  avatar: string;
  relation: Relation;
}

/** Trang cá nhân đang mở là của ai, đã là bạn chưa. viewer = nick đang xem. */
export function readProfile(root: unknown, viewer: string, want = ''): ProfileInfo | null {
  const uid = want || pageVariables(root).userId;
  if (!/^\d+$/.test(uid) || uid === viewer) return null;
  const out: ProfileInfo = { uid, name: '', avatar: '', relation: '' };
  let seen = false;
  each(root, (o) => {
    if (str(o.id) !== uid) return;
    seen = true;
    if (o.__typename === undefined || o.__typename === 'User') out.name ||= str(o.name).trim();
    out.avatar ||= pictureOf(o);
    out.relation ||= relationOf(o.friendship_status);
  });
  return seen ? out : null;
}

/** Trong số những người đã mời, ai đang nằm trong danh sách bạn bè của nick */
export function findNewFriends(root: unknown, invited: string[]): string[] {
  const want = new Set(invited);
  const yes = new Set<string>();
  const no = new Set<string>();
  each(root, (o) => {
    const id = str(o.id);
    if (!want.has(id)) return;
    const r = relationOf(o.friendship_status);
    if (r === 'friends') yes.add(id);
    else if (r) no.add(id);
  });
  return [...yes].filter((id) => !no.has(id));
}

export function readGroupName(root: unknown, groupId: string): string {
  let name = '';
  each(root, (o) => {
    if (!name && str(o.id) === groupId && (o.__typename === 'Group' || o.__isGroup))
      name = str(o.name).trim();
    return !name;
  });
  return name;
}

const PLAIN = (v: unknown, max: number): string => str(v).replace(/\s+/g, ' ').trim().slice(0, max);
const FROM: PersonFrom[] = ['comment', 'reaction', 'share', 'member'];

/** Người do máy tính gửi về, chỉ giữ đúng những ô cần */
export function cleanPerson(raw: unknown): FoundPerson | null {
  if (!isObj(raw)) return null;
  const uid = str(raw.uid);
  const name = PLAIN(raw.name, 100);
  if (!/^\d{5,20}$/.test(uid) || !name) return null;
  const avatar = str(raw.avatar);
  return {
    uid,
    name,
    url: profileUrl(uid, str(raw.url)),
    avatar: avatar.startsWith('https://') ? avatar.slice(0, 1000) : '',
    from: FROM.filter((f) => Array.isArray(raw.from) && raw.from.includes(f)),
    reaction: PLAIN(raw.reaction, 20),
    text: PLAIN(raw.text, 300),
    at: Number(raw.at) || 0,
    relation: Object.values(RELATIONS).find((r) => r === raw.relation) || '',
    admin: raw.admin === true,
  };
}

/** Có mời được không. already = khỏi mời, person = người này không cho mời, error = không đọc được trang */
export function judgeInvite(r: Relation): { already?: string; person?: string; error?: string } {
  if (r === 'can') return {};
  if (r === 'friends') return { already: 'Đã là bạn bè' };
  if (r === 'sent') return { already: 'Đã gửi lời mời từ trước' };
  if (r === 'incoming') return { already: 'Người này đã mời bạn, vào Facebook để đồng ý' };
  if (r === 'no') return { person: 'Người này không nhận lời mời kết bạn' };
  return { error: 'Không đọc được nút kết bạn, Facebook có thể vừa đổi trang web.' };
}
export const NO_PROFILE =
  'Không mở được trang cá nhân này. Có thể đã khoá, đã xoá hoặc sai đường dẫn.';
