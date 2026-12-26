import type { API, StickerDetail } from 'zca-js';
import { listZaloAccounts } from '../zalo/zaloAccounts';
import { askZalo, requireLive } from '../zalo/zaloChat';
import type { Known, Pack } from './types';

/** Kho nhãn dán và GIF của Zalo, đọc qua một nick đang kết nối. */

const DAY = 24 * 3600_000;
const MAX_FOUND = 50;
const MAX_PACKS_FOUND = 10;
const MAX_KEYWORDS = 6;
const MAX_FEATURED = 60;

const memory = new Map<string, { at: number; job: Promise<unknown> }>();
/** Kho của Zalo ít đổi nên cả ngày mới hỏi lại một lần */
function remembered<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const old = memory.get(key);
  if (old && Date.now() - old.at < DAY) return old.job as Promise<T>;
  const job = ask();
  memory.set(key, { at: Date.now(), job });
  job.catch(() => memory.delete(key));
  if (memory.size > 500) memory.delete(memory.keys().next().value as string);
  return job;
}

const apiOf = (nick: string): API => requireLive(nick).api;
const secure = (url: unknown): string =>
  typeof url === 'string' ? url.replace(/^http:/, 'https:') : '';

export function zaloItem(d: StickerDetail): Known {
  const still = secure(d.stickerUrl);
  const moving = secure(d.stickerWebpUrl);
  return {
    id: String(d.id),
    set: d.cateId ? String(d.cateId) : '',
    alt: '',
    ...(d.text ? { label: d.text } : {}),
    format: 'image',
    w: 0,
    h: 0,
    thumb: Boolean(moving && still),
    premium: false,
    from: {
      url: moving || still,
      preview: still,
      zalo: { id: d.id, cateId: d.cateId, type: d.type },
    },
  };
}

const cateOf = (set: string): number => {
  if (!/^\d{1,12}$/.test(set)) throw new Error('Không đọc được bộ nhãn dán này');
  return Number(set);
};

const itemsOf = (nick: string, cate: number): Promise<Known[]> =>
  remembered(`items:${cate}`, async () => {
    const list = (await askZalo(apiOf(nick).getStickerCategoryDetail(cate))) || [];
    if (!list.length) throw new Error('Zalo không còn bộ nhãn dán này');
    return list.map(zaloItem);
  });

const packOf = (nick: string, cate: number): Promise<Pack> =>
  remembered(`pack:${cate}`, async () => {
    const info = await askZalo(apiOf(nick).getStickerCategoryInfo(cate));
    const icon = secure(info?.iconUrl || info?.thumbUrl);
    return {
      set: String(cate),
      title: info?.name || 'Bộ nhãn dán Zalo',
      count: Number(info?.totalImage) || 0,
      ...(icon ? { icon: { url: icon } } : {}),
    };
  });

export async function openZaloPack(
  nick: string,
  set: string
): Promise<{ pack: Pack; items: Known[] }> {
  const cate = cateOf(set);
  const [pack, items] = await Promise.all([packOf(nick, cate), itemsOf(nick, cate)]);
  return { pack: { ...pack, count: items.length }, items };
}

export const zaloSticker = async (nick: string, id: number): Promise<Known | null> => {
  const [detail] = await askZalo(apiOf(nick).getStickersDetail(id));
  return detail ? zaloItem(detail) : null;
};

const unique = (list: number[]): number[] => [...new Set(list.filter((x) => x > 0))];
const settled = async <T>(jobs: Array<Promise<T>>): Promise<T[]> =>
  (await Promise.allSettled(jobs)).flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));

/** Zalo chỉ tìm ra từng nhãn dán, nên mở các bộ chứa chúng để có cả hình lẫn tên bộ */
export const findZaloStickers = (
  nick: string,
  words: string
): Promise<{ items: Known[]; packs: Pack[] }> =>
  remembered(`find:${words.toLowerCase()}`, async () => {
    const hits = (await askZalo(apiOf(nick).searchSticker(words, MAX_FOUND))) || [];
    const cates = unique(hits.map((h) => h.cate_id)).slice(0, MAX_PACKS_FOUND);
    const [groups, packs] = await Promise.all([
      settled(cates.map((c) => itemsOf(nick, c))),
      settled(cates.map((c) => packOf(nick, c))),
    ]);
    const known = new Map(groups.flat().map((i) => [i.id, i]));
    const withCovers = packs.map((p) => ({
      ...p,
      covers: groups
        .flat()
        .filter((i) => i.set === p.set)
        .slice(0, 5),
    }));
    const items = hits.flatMap((h) => known.get(String(h.sticker_id)) || []);
    if (hits.length && !items.length) throw new Error('Zalo chưa trả về nhãn dán, hãy thử lại');
    return { items, packs: withCovers };
  });

/** Zalo không công bố dạng của danh sách bộ, nên tìm mọi mục vừa có mã vừa có tên */
export function readCategories(value: unknown, depth = 0): Pack[] {
  if (!value || typeof value !== 'object' || depth > 6) return [];
  if (Array.isArray(value)) return value.flatMap((v) => readCategories(v, depth + 1));
  const o = value as Record<string, unknown>;
  const id = Number(o.id ?? o.cid ?? o.cateId);
  const title = o.name ?? o.title;
  if (Number.isInteger(id) && id > 0 && typeof title === 'string' && title.trim()) {
    const icon = secure(o.iconUrl || o.thumbUrl || o.icon || o.thumb);
    return [
      {
        set: String(id),
        title: title.trim().slice(0, 80),
        count: Number(o.totalImage ?? o.total) || 0,
        ...(icon.startsWith('https://') ? { icon: { url: icon } } : {}),
      },
    ];
  }
  return Object.values(o).flatMap((v) => readCategories(v, depth + 1));
}

async function readShop(nick: string): Promise<Pack[]> {
  const shop = await askZalo(apiOf(nick).getStickerCategories());
  const hidden = new Set((shop?.exCateIds || []).map(String));
  let packs = readCategories(shop?.data);
  const url = secure(shop?.dataUrl);
  if (!packs.length && url.startsWith('https://')) {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (res.ok) packs = readCategories(await res.json());
  }
  const seen = new Set<string>();
  return packs.filter((p) => !hidden.has(p.set) && !seen.has(p.set) && seen.add(p.set));
}

/** Không đọc được danh sách bộ thì lấy các bộ của những từ khóa Zalo đang gợi ý */
async function readByKeywords(nick: string): Promise<Pack[]> {
  const res = await askZalo(apiOf(nick).getStickerSuggestedKeywords());
  const words = (res?.keywords || []).slice(0, MAX_KEYWORDS);
  const found = await settled(words.map((w) => findZaloStickers(nick, w)));
  const packs = new Map(found.flatMap((f) => f.packs).map((p) => [p.set, p]));
  return [...packs.values()];
}

export const featuredZaloPacks = (nick: string): Promise<Pack[]> =>
  remembered('featured', async () => {
    const shop = await readShop(nick).catch(() => []);
    const packs = shop.length ? shop : await readByKeywords(nick);
    if (!packs.length) throw new Error('Zalo chưa trả về bộ nhãn dán nào, hãy thử lại');
    return packs.slice(0, MAX_FEATURED);
  });

// ---- GIF ----

/** Nick Zalo bất kỳ đang kết nối, ưu tiên nick đang chat */
export function anyZaloNick(first = ''): string {
  const ids = [first, ...listZaloAccounts().map((a) => a.id)].filter(Boolean);
  return (
    ids.find((id) => {
      try {
        return Boolean(requireLive(id));
      } catch {
        return false;
      }
    }) || ''
  );
}

const GIF_PAGE = 24;
/** Giphy có sẵn bản video của mọi GIF */
function giphyVideo(url: string): string {
  const id =
    /^https:\/\/(?:media\d*|i)\.giphy\.com\/(?:media\/)?(?:v1\.[\w-]+\/)?(\w{8,40})[/.]/.exec(
      url
    )?.[1];
  return id ? `https://media.giphy.com/media/${id}/giphy.mp4` : '';
}

export async function zaloGifs(
  nick: string,
  words: string,
  offset: number
): Promise<{ items: Known[]; next: string }> {
  const api = apiOf(nick);
  const res = await askZalo(
    words ? api.searchGiphyGif(words, offset, GIF_PAGE) : api.getGiphyGifTrending(offset, GIF_PAGE)
  );
  const list = res?.data_list || [];
  const items = list.flatMap((g): Known[] => {
    const best = [g.hd, g.original, g.normal].find((m) => m?.url);
    if (!best) return [];
    const url = secure(best.url);
    const mp4 = giphyVideo(url);
    return [
      {
        id: `g${g.id}`,
        set: '',
        alt: '',
        format: 'image',
        w: Number(best.width) || 0,
        h: Number(best.height) || 0,
        thumb: false,
        premium: false,
        gif: true,
        from: {
          url,
          preview: secure(g.normal?.url || g.preview?.url) || url,
          ...(mp4 ? { mp4 } : {}),
        },
      },
    ];
  });
  return { items, next: res?.has_more && list.length ? String(offset + list.length) : '' };
}
