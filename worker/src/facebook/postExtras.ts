import { FacebookError, graph } from './graphClient';
import { getFacebookState } from './facebookStore';
import { guarded } from './facebookService';

/** Phần gắn thêm vào bài đăng: gắn thẻ, vị trí, cảm xúc. */
export interface TaggedItem {
  id: string;
  name: string;
}
export interface PostExtras {
  tags: TaggedItem[];
  place: TaggedItem | null;
  /** Mã cảm xúc của Facebook, rỗng = không có */
  feeling: string;
}

const MAX_TAGS = 20;
const OWN_TTL_MS = 10 * 60_000;

const readItem = (v: unknown): TaggedItem | null => {
  const o = (v || {}) as Record<string, unknown>;
  const id = String(o.id ?? '');
  return /^\d{1,25}$/.test(id) ? { id, name: String(o.name ?? '').slice(0, 200) } : null;
};

export function readExtras(body: Record<string, unknown> | undefined): PostExtras {
  const tags = (Array.isArray(body?.tags) ? body.tags : []).map(readItem);
  if (tags.includes(null)) throw new Error('Người hoặc Trang được gắn thẻ không hợp lệ');
  if (tags.length > MAX_TAGS) throw new Error(`Chỉ gắn thẻ tối đa ${MAX_TAGS}`);
  const place = body?.place ? readItem(body.place) : null;
  if (body?.place && !place) throw new Error('Vị trí không hợp lệ');
  const feeling = String(body?.feeling ?? '');
  if (feeling && !/^\d{1,25}$/.test(feeling)) throw new Error('Cảm xúc không hợp lệ');
  return { tags: tags as TaggedItem[], place, feeling };
}

export interface FoundPage extends TaggedItem {
  address: string;
}
interface RawPage {
  id: string;
  name?: string;
  location?: { street?: string; city?: string; country?: string; latitude?: number };
}

const toFound = (p: RawPage): FoundPage => ({
  id: p.id,
  name: p.name || `Trang ${p.id}`,
  address: [p.location?.street, p.location?.city, p.location?.country].filter(Boolean).join(', '),
});
const hasAddress = (p: RawPage): boolean =>
  Boolean(p.location && (p.location.city || p.location.latitude !== undefined));
const plain = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

let own: { at: number; token: string; pages: RawPage[] } | null = null;

/** Trang của chính mình kèm địa chỉ, Trang có địa chỉ thì dùng làm vị trí được */
async function ownPages(token: string, appSecret: string): Promise<RawPage[]> {
  if (own && own.token === token && Date.now() - own.at < OWN_TTL_MS) return own.pages;
  const res = await guarded(() =>
    graph<{ data: RawPage[] }>('me/accounts', {
      token,
      appSecret,
      params: { fields: 'id,name,location', limit: '100' },
    })
  );
  own = { at: Date.now(), token, pages: res.data };
  return res.data;
}

/** Mã số hoặc tên người dùng nằm trong link Trang, rỗng = không phải link */
export function pageRefOf(text: string): string {
  if (/^\d{5,25}$/.test(text)) return text;
  let url: URL;
  try {
    url = new URL(/^https?:/i.test(text) ? text : `https://${text}`);
  } catch {
    return '';
  }
  if (!/(^|\.)(facebook|fb)\.com$/i.test(url.hostname)) return '';
  const byQuery = url.searchParams.get('id') || '';
  if (/^\d{5,25}$/.test(byQuery)) return byQuery;
  const parts = url.pathname.split('/').filter(Boolean);
  const number = parts.map((p) => p.match(/(?:^|-)(\d{8,25})$/)?.[1]).find(Boolean);
  return number || (/^[\w.-]{3,80}$/.test(parts[0] || '') ? parts[0] : '');
}

/** Tìm Trang để gắn thẻ, hoặc (places) Trang có địa chỉ để làm vị trí. */
export async function findPages(
  query: string,
  places: boolean
): Promise<{ items: FoundPage[]; note: string }> {
  const q = query.trim().slice(0, 300);
  const { userToken, appSecret } = getFacebookState();
  const ref = pageRefOf(q);
  if (!userToken) {
    if (/^\d+$/.test(ref)) return { items: [{ id: ref, name: `Trang ${ref}`, address: '' }], note: '' };
    return { items: [], note: 'Chưa kết nối Facebook nên chỉ dùng được mã số của Trang.' };
  }
  const usable = (p: RawPage) => !places || hasAddress(p);

  if (ref) {
    try {
      const page = await graph<RawPage>(encodeURIComponent(ref), {
        token: userToken,
        appSecret,
        params: { fields: 'id,name,location' },
      });
      return {
        items: [toFound(page)],
        note: usable(page) ? '' : 'Trang này không có địa chỉ, Facebook có thể không nhận làm vị trí.',
      };
    } catch (err) {
      if (!(err instanceof FacebookError)) throw err;
      return /^\d+$/.test(ref)
        ? {
            items: [{ id: ref, name: `Trang ${ref}`, address: '' }],
            note: 'Facebook không cho xem tên Trang này, kiểm tra kỹ mã số trước khi đăng.',
          }
        : { items: [], note: 'Không mở được Trang này. Thử dán link có mã số.' };
    }
  }

  const mine = (await ownPages(userToken, appSecret)).filter(
    (p) => usable(p) && plain(p.name || '').includes(plain(q))
  );
  if (q.length < 2) return { items: mine.map(toFound), note: '' };
  try {
    const res = await graph<{ data: RawPage[] }>('pages/search', {
      token: userToken,
      appSecret,
      params: { q, fields: 'id,name,location', limit: '25' },
    });
    const known = new Set(mine.map((p) => p.id));
    return { items: [...mine, ...res.data.filter((p) => usable(p) && !known.has(p.id))].map(toFound), note: '' };
  } catch {
    return {
      items: mine.map(toFound),
      note: 'Facebook chưa cho app này tìm theo tên. Dán link hoặc mã số của Trang vào ô trên.',
    };
  }
}

const mention = (id: string): string => `@[${id}]`;

/** Đổi "@Tên Trang" trong bài thành mã gắn thẻ của Facebook, tên dài đổi trước */
export function withMentions(message: string, tags: TaggedItem[]): string {
  return [...tags]
    .filter((t) => t.name)
    .sort((a, b) => b.name.length - a.name.length)
    .reduce((text, t) => text.replaceAll(`@${t.name}`, mention(t.id)), message);
}

/** Facebook không nhận gắn thẻ thì để nguyên mã trong bài, phải trả lại tên cho dễ đọc */
export const withoutMentions = (message: string, tags: TaggedItem[]): string =>
  tags.reduce((text, t) => text.replaceAll(mention(t.id), t.name), message);
