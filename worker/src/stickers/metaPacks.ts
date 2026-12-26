import { findStickers, listStickerPacks, listStickers } from '../facebook/bumpPosts';
import type { Sticker } from '../facebook/commentMedia';
import { listPersonalRecords } from '../facebook/facebookPersonalStore';
import { inboxOf, type InboxPlatform } from './files';
import type { Known, Pack, Scope } from './types';

/** Khay nhãn dán của nick Messenger, Instagram và cửa hàng nhãn dán của WhatsApp. */

const KEEP_MS = 30 * 60_000;
const memory = new Map<string, { at: number; job: Promise<unknown> }>();
function remembered<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const old = memory.get(key);
  if (old && Date.now() - old.at < KEEP_MS) return old.job as Promise<T>;
  const job = ask();
  memory.set(key, { at: Date.now(), job });
  job.catch(() => memory.delete(key));
  if (memory.size > 200) memory.delete(memory.keys().next().value as string);
  return job;
}

// ---- Đọc qua chương trình tin nhắn của nick ----

const toUrl = (uri: string): string => (uri.startsWith('https://') ? uri : '');

const nickPacks = (platform: InboxPlatform, nick: string): Promise<Pack[]> =>
  remembered(`tray:${platform}:${nick}`, async () =>
    (await inboxOf(platform).inboxStickerPacks(nick)).map((p) => ({
      set: p.url,
      title: p.title || 'Bộ nhãn dán',
      count: 0,
      ...(p.avatar
        ? {
            icon: toUrl(p.avatar)
              ? { url: p.avatar }
              : { media: { platform, nick, uri: p.avatar } },
          }
        : {}),
    }))
  );

const openNickPack = (
  platform: InboxPlatform,
  nick: string,
  set: string
): Promise<{ pack: Pack; items: Known[] }> =>
  remembered(`pack:${platform}:${nick}:${set}`, async () => {
    const res = await inboxOf(platform)
      .inboxStickerPack(nick, set)
      .catch((err: Error) => {
        if (/decode|unmarshal|no sticker pack|404|not.?found/i.test(err.message)) {
          throw new Error('Không mở được bộ này, hãy chọn bộ khác');
        }
        throw err;
      });
    const items = res.items.map((i): Known => ({
      id: i.id,
      set,
      alt: i.emoji || '',
      ...(i.label ? { label: i.label } : {}),
      format: /lottie/.test(i.mime) ? 'lottie' : 'image',
      w: i.width || 0,
      h: i.height || 0,
      thumb: false,
      premium: false,
      from: {
        media: { platform, nick, uri: i.media },
        bridged: { network: i.network, id: i.id, pack: i.pack || set, emoji: i.emoji },
      },
    }));
    if (!items.length) throw new Error('Bộ này không có nhãn dán nào');
    const { avatar, title } = res.pack;
    return {
      pack: {
        set,
        title: title || 'Bộ nhãn dán',
        count: items.length,
        ...(avatar ? { icon: { media: { platform, nick, uri: avatar } } } : {}),
      },
      items,
    };
  });

// ---- Facebook: đọc như khung bình luận trên trang web ----

const facebookItem =
  (pack: string) =>
  (s: Sticker): Known => ({
    id: s.id,
    set: pack,
    alt: '',
    ...(s.label ? { label: s.label } : {}),
    format: 'image',
    w: 0,
    h: 0,
    thumb: false,
    premium: false,
    from: {
      url: s.url,
      bridged: {
        network: 'facebook',
        id: s.id,
        pack: pack ? `facebook://sticker-pack/${pack}` : '',
      },
    },
  });

/** Trang không có khay riêng nên mượn khay của một nick cá nhân còn cookie */
let pageHelper = '';
async function withFacebookNick<T>(scope: Scope, ask: (nick: string) => Promise<T>): Promise<T> {
  if (scope.platform !== 'page') return ask(scope.id);
  const nicks = listPersonalRecords()
    .filter((r) => r.cookie)
    .map((r) => r.id)
    .sort((a, b) => Number(b === pageHelper) - Number(a === pageHelper))
    .slice(0, 3);
  let why = new Error(
    'Cần ít nhất một nick Facebook cá nhân đăng nhập bằng cookie để lấy nhãn dán cho Trang.'
  );
  for (const nick of nicks) {
    try {
      const res = await ask(nick);
      pageHelper = nick;
      return res;
    } catch (err) {
      why = err as Error;
    }
  }
  throw why;
}

const isNumber = (set: string): boolean => /^\d+$/.test(set);

export function metaPacks(scope: Scope): Promise<Pack[]> {
  if (scope.platform === 'instagram') return nickPacks('instagram', scope.id);
  return withFacebookNick(scope, async (nick) => {
    try {
      const packs = await listStickerPacks(nick);
      if (!packs.length) throw new Error('Facebook chưa trả về bộ nhãn dán nào');
      return packs.map((p) => ({
        set: p.id,
        title: p.name || 'Bộ nhãn dán',
        count: 0,
        icon: { url: p.icon },
      }));
    } catch (err) {
      const packs = await nickPacks('messenger', nick).catch(() => []);
      if (packs.length) return packs;
      throw err;
    }
  });
}

export async function openMetaPack(
  scope: Scope,
  set: string
): Promise<{ pack: Pack; items: Known[] }> {
  if (scope.platform === 'instagram' || scope.platform === 'whatsapp') {
    return openNickPack(scope.platform, scope.id, set);
  }
  return withFacebookNick(scope, async (nick) => {
    if (!isNumber(set)) return openNickPack('messenger', nick, set);
    const items = (await listStickers(nick, set)).map(facebookItem(set));
    if (!items.length) throw new Error('Facebook chưa trả về nhãn dán của bộ này');
    const known = (await metaPacks(scope).catch(() => [])).find((p) => p.set === set);
    return { pack: { set, title: 'Bộ nhãn dán', ...known, count: items.length }, items };
  });
}

const MAX_SEARCH_PACKS = 12;
/** Bỏ dấu để gõ kiểu nào cũng tìm được */
export const plain = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');

/** Messenger có ô tìm riêng, còn lại tìm theo chữ mô tả trong các bộ đang có */
export async function findMetaStickers(
  scope: Scope,
  words: string,
  packs: Pack[]
): Promise<Known[]> {
  if (scope.platform === 'messenger' || scope.platform === 'page') {
    return withFacebookNick(scope, async (nick) =>
      (await findStickers(nick, words)).map(facebookItem(''))
    );
  }
  const q = plain(words);
  const opened = await Promise.allSettled(
    packs.slice(0, MAX_SEARCH_PACKS).map((p) => openMetaPack(scope, p.set))
  );
  const found = opened
    .flatMap((r) => (r.status === 'fulfilled' ? r.value.items : []))
    .filter((i) => i.alt === words || plain(i.label || '').includes(q));
  return [...new Map(found.map((i) => [i.id, i])).values()];
}

// ---- Cửa hàng nhãn dán của WhatsApp, ai cũng đọc được nên không cần nick ----

const WHATSAPP_SHOP = 'https://static.whatsapp.net/sticker';
const shopImage = (id: unknown): string =>
  typeof id === 'string' && /^\w{8,80}$/.test(id) ? `${WHATSAPP_SHOP}?img=${id}` : '';

const shopCover = (id: unknown): Known[] => {
  const url = shopImage(id);
  if (!url) return [];
  return [
    {
      id: `w${id}`,
      set: '',
      alt: '',
      format: 'image',
      w: 0,
      h: 0,
      thumb: false,
      premium: false,
      from: { url },
    },
  ];
};

export const whatsappShop = (): Promise<Pack[]> =>
  remembered('whatsapp-shop', async () => {
    const res = await fetch(`${WHATSAPP_SHOP}?lottie=1&cat=all&lg=vi`, {
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const list: unknown = res?.ok ? await res.json().catch(() => null) : null;
    const packs = (Array.isArray(list) ? (list as Array<Record<string, unknown>>) : []).flatMap(
      (p): Pack[] => {
        const id = String(p['sticker-pack-id'] || '');
        const previews = Array.isArray(p['preview-image-ids']) ? p['preview-image-ids'] : [];
        const icon = shopImage(p['tray-image-preview']) || shopImage(p['tray-image-id']);
        if (!/^[\w.-]{1,80}$/.test(id)) return [];
        return [
          {
            set: whatsappPackLink(`wa.me/stickerpack/${id}`),
            title: String(p.name || id).slice(0, 80),
            count: previews.length,
            ...(icon ? { icon: { url: icon } } : {}),
            covers: previews.slice(0, 5).flatMap(shopCover),
          },
        ];
      }
    );
    if (!packs.length) throw new Error('WhatsApp chưa trả về danh sách bộ nhãn dán, hãy thử lại');
    return packs;
  });

/** wa.me/stickerpack/... hoặc api.whatsapp.com/stickerpack/..., người dùng chép từ app */
export function whatsappPackLink(text: string): string {
  const id = /(?:wa\.me|(?:api\.)?whatsapp\.com)\/stickerpack\/([\w.~%-]{1,200})/i.exec(text)?.[1];
  return id ? `https://wa.me/stickerpack/${id}` : '';
}
