import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { localVault } from '../db/localStore';
import { accountManager } from '../telegram/accountManager';
import { emojiKeywords, searchGifs, type FileSize, type StickerFile } from '../telegram/stickers';
import type { MediaAttachment } from '../types';
import { sendZaloContent, sendZaloSticker, zaloMessageFile } from '../zalo/zaloChat';
import { fileToSend, hashOf, inboxOf, saveCopy, sourceFile, type InboxPlatform } from './files';
import {
  findMetaStickers,
  metaPacks,
  openMetaPack,
  plain,
  whatsappPackLink,
  whatsappShop,
} from './metaPacks';
import {
  MAX_FAVED,
  MAX_RECENT,
  patchShelf,
  savedGifs,
  setSavedGifs,
  shelfOf,
  toFront,
} from './stickerStore';
import type { ItemRef, Known, Pack, PackView, Scope, Source, StickerView } from './types';
import {
  anyZaloNick,
  featuredZaloPacks,
  findZaloStickers,
  openZaloPack,
  zaloGifs,
  zaloSticker,
} from './zaloPacks';

/** Nhãn dán, GIF của khung chat Zalo, Messenger, Instagram, WhatsApp và Trang Facebook. */

const MAX_REMEMBERED = 4000;
const SEEDS = 8;

/** Trang và Messenger cùng là nhãn dán của Facebook */
const familyOf = (scope: Scope): string =>
  scope.platform === 'page' ? 'messenger' : scope.platform;
/** Zalo và WhatsApp cho chọn bộ để thêm, còn lại dùng đúng khay của nick trong app */
const canAdd = (scope: Scope): boolean =>
  scope.platform === 'zalo' || scope.platform === 'whatsapp';

const seen = new Map<string, Known>();
function remember(scope: Scope, list: Known[]): Known[] {
  for (const item of list) {
    const key = `${familyOf(scope)}|${item.id}`;
    seen.delete(key);
    seen.set(key, item);
    if (seen.size > MAX_REMEMBERED) seen.delete(seen.keys().next().value as string);
  }
  return list;
}

const toView = ({ from: _from, gif: _gif, ...view }: Known): StickerView => view;
const show = (scope: Scope, list: Known[]): StickerView[] => remember(scope, list).map(toView);

const showPack = (scope: Scope, p: Pack): PackView => ({
  set: p.set,
  name: p.set,
  title: p.title,
  count: p.count,
  kind: 'sticker',
  installed: !canAdd(scope) || Boolean(shelfOf(scope.platform).packs?.some((x) => x.set === p.set)),
  covers: show(scope, p.covers || []),
});

const openPack = (scope: Scope, set: string): Promise<{ pack: Pack; items: Known[] }> => {
  if (!set || set.length > 300) return Promise.reject(new Error('Thiếu bộ nhãn dán'));
  if (scope.platform === 'zalo') return openZaloPack(scope.id, set);
  if (scope.platform !== 'whatsapp') return openMetaPack(scope, set);
  const link = whatsappPackLink(set);
  return link
    ? openMetaPack(scope, link)
    : Promise.reject(new Error('Đường dẫn bộ nhãn dán không đúng'));
};

const featured = (scope: Scope): Promise<Pack[]> =>
  scope.platform === 'zalo' ? featuredZaloPacks(scope.id) : whatsappShop();

/** Các bộ hiện trong bảng. Zalo và WhatsApp lần đầu mở thì đặt sẵn vài bộ đang nổi bật. */
async function packsOf(scope: Scope): Promise<Pack[]> {
  if (!canAdd(scope)) return metaPacks(scope);
  const { packs } = shelfOf(scope.platform);
  if (packs) return packs;
  const seeds = (await featured(scope)).slice(0, SEEDS).map(({ covers: _covers, ...p }) => p);
  patchShelf(scope.platform, { packs: seeds });
  return seeds;
}

// ---- Xem ----

export async function library(scope: Scope) {
  const { faved, recent } = shelfOf(scope.platform);
  let packs: Pack[] = [];
  let notice = '';
  try {
    packs = await packsOf(scope);
  } catch (err) {
    notice = (err as Error).message;
  }
  return {
    premium: true,
    recent: show(scope, recent),
    faved: show(scope, faved),
    packs: packs.map((p) => showPack(scope, p)),
    emojiPacks: [],
    notice,
  };
}

export async function viewPack(scope: Scope, set: string) {
  const { pack, items } = await openPack(scope, set);
  return { pack: showPack(scope, pack), items: show(scope, items) };
}

export async function searchPacks(scope: Scope, words: string): Promise<PackView[]> {
  const q = words.trim().slice(0, 200);
  let packs: Pack[];
  const link = scope.platform === 'whatsapp' ? whatsappPackLink(q) : '';
  if (link) {
    const { pack, items } = await openPack(scope, link);
    packs = [{ ...pack, covers: items.slice(0, 5) }];
  } else if (scope.platform === 'zalo' && q) {
    packs = (await findZaloStickers(scope.id, q)).packs;
  } else {
    const all = canAdd(scope) ? await featured(scope) : await metaPacks(scope);
    packs = q ? all.filter((p) => plain(p.title).includes(plain(q))) : all;
  }
  return packs.map((p) => showPack(scope, p));
}

export async function findStickers(scope: Scope, words: string): Promise<StickerView[]> {
  const q = words.trim().slice(0, 60);
  if (!q) return [];
  if (scope.platform === 'zalo') return show(scope, (await findZaloStickers(scope.id, q)).items);
  if (scope.platform !== 'whatsapp' && scope.platform !== 'instagram') {
    return show(scope, await findMetaStickers(scope, q, []));
  }
  const mine = await packsOf(scope);
  const more =
    scope.platform === 'whatsapp'
      ? (await whatsappShop().catch(() => [])).filter((p) => plain(p.title).includes(plain(q)))
      : [];
  const packs = new Map([...more.slice(0, 4), ...mine].map((p) => [p.set, p]));
  return show(scope, await findMetaStickers(scope, q, [...packs.values()]));
}

/** Hình đại diện của bộ, không có thì lấy hình đầu tiên */
export async function packIcon(scope: Scope, set: string): Promise<StickerFile> {
  const known = [
    ...(shelfOf(scope.platform).packs || []),
    ...(await (canAdd(scope) ? featured(scope) : metaPacks(scope)).catch(() => [])),
  ].find((p) => p.set === set && p.icon);
  if (known?.icon) {
    const file = await sourceFile(known.icon, 'thumb').catch(() => null);
    if (file) return file;
  }
  const { pack, items } = await openPack(scope, set);
  if (pack.icon) {
    const file = await sourceFile(pack.icon, 'thumb').catch(() => null);
    if (file) return file;
  }
  return sourceFile(items[0].from, 'thumb');
}

// ---- Tìm lại một hình ----

const isInbox = (scope: Scope): scope is Scope & { platform: InboxPlatform } =>
  ['messenger', 'instagram', 'whatsapp'].includes(scope.platform);

const plainItem = (id: string, from: Source, extra: Partial<Known> = {}): Known => ({
  id,
  set: '',
  alt: '',
  format: 'image',
  w: 0,
  h: 0,
  thumb: false,
  premium: false,
  ...extra,
  from,
});

/** Nhãn dán hoặc GIF nằm trong một tin nhắn */
async function fromMessage(scope: Scope, ref: ItemRef): Promise<Known> {
  if (scope.platform === 'zalo') {
    const m = zaloMessageFile(scope.id, ref.chat, ref.msg);
    if (m.deleted) throw new Error('Tin này đã bị thu hồi');
    if (m.stickerId) {
      const item = await zaloSticker(scope.id, m.stickerId);
      if (item) return item;
    }
    if (!m.media) throw new Error('Tin này không có hình để lưu');
    return plainItem(
      `m${hashOf(m.media)}`,
      { url: m.media },
      {
        w: m.width || 0,
        h: m.height || 0,
        gif: m.kind !== 'sticker',
      }
    );
  }
  if (isInbox(scope)) {
    const m = await inboxOf(scope.platform).inboxMessage(scope.id, ref.msg);
    if (!m?.media) throw new Error('Tin này không có hình để lưu');
    const { sticker } = m;
    return plainItem(
      sticker?.id || `m${hashOf(m.media)}`,
      {
        media: { platform: scope.platform, nick: scope.id, uri: m.media },
        ...(sticker ? { bridged: sticker } : {}),
      },
      {
        w: m.width || 0,
        h: m.height || 0,
        gif: m.kind !== 'sticker',
        ...(sticker ? { set: sticker.pack, alt: sticker.emoji || '' } : {}),
        ...(m.mime === 'video/mp4' ? { format: 'mp4' as const } : {}),
        ...(/lottie/.test(m.mime || '') ? { format: 'lottie' as const } : {}),
      }
    );
  }
  const url = URL.canParse(ref.url) ? new URL(ref.url) : null;
  if (
    url?.protocol !== 'https:' ||
    !/\.(fbcdn\.net|facebook\.com|fbsbx\.com)$/.test(url.hostname)
  ) {
    throw new Error('Tin này không có hình để lưu');
  }
  return plainItem(
    `m${hashOf(url.pathname)}`,
    { url: ref.url },
    { gif: /\.gif$/i.test(url.pathname) }
  );
}

async function findItem(scope: Scope, ref: ItemRef): Promise<Known> {
  if (ref.msg || ref.url) return fromMessage(scope, ref);
  const key = `${familyOf(scope)}|${ref.id}`;
  const shelf = shelfOf(scope.platform);
  const known =
    [...shelf.faved, ...shelf.recent, ...savedGifs()].find((i) => i.id === ref.id) || seen.get(key);
  if (known) return known;
  if (ref.set) {
    const { items } = await openPack(scope, ref.set);
    const item = items.find((i) => i.id === ref.id);
    remember(scope, items);
    if (item) return item;
  }
  if (scope.platform === 'zalo' && /^\d+$/.test(ref.id)) {
    const item = await zaloSticker(scope.id, Number(ref.id));
    if (item) return remember(scope, [item])[0];
  }
  throw new Error('Không tìm lại được hình này, hãy mở lại bảng rồi thử lần nữa.');
}

export const itemFile = async (scope: Scope, ref: ItemRef, size: FileSize): Promise<StickerFile> =>
  sourceFile((await findItem(scope, ref)).from, size);

/** Mã bộ của nhãn dán khách gửi, để bấm vào là xem được cả bộ */
export async function packOfMessage(
  scope: Scope,
  ref: ItemRef
): Promise<{ set: string; id: string }> {
  const { set, id } = await fromMessage(scope, ref);
  return { set, id };
}

// ---- Sửa kho ----

export async function addPack(scope: Scope, set: string) {
  if (!canAdd(scope)) throw new Error('Nền tảng này chỉ thêm bộ được trong app của nó');
  const [{ pack }, mine] = await Promise.all([openPack(scope, set), packsOf(scope)]);
  const { covers: _covers, ...entry } = pack;
  const icon =
    pack.icon || (await featured(scope).catch(() => [])).find((p) => p.set === set)?.icon;
  patchShelf(scope.platform, {
    packs: [{ ...entry, ...(icon ? { icon } : {}) }, ...mine.filter((p) => p.set !== pack.set)],
  });
  return [{ account: scope.id, nick: '', ok: true, error: '' }];
}

export async function removePack(scope: Scope, set: string): Promise<void> {
  if (!canAdd(scope)) throw new Error('Nền tảng này chỉ bỏ bộ được trong app của nó');
  const mine = await packsOf(scope);
  patchShelf(scope.platform, { packs: mine.filter((p) => p.set !== set) });
}

export async function fave(scope: Scope, ref: ItemRef, on: boolean): Promise<StickerView | null> {
  if (!on) {
    const { faved } = shelfOf(scope.platform);
    patchShelf(scope.platform, { faved: faved.filter((i) => i.id !== ref.id) });
    return null;
  }
  const item = await saveCopy({ ...(await findItem(scope, ref)), gif: false });
  patchShelf(scope.platform, { faved: toFront(shelfOf(scope.platform).faved, item, MAX_FAVED) });
  return toView(item);
}

export async function saveGif(scope: Scope, ref: ItemRef, on: boolean): Promise<void> {
  if (!on) return setSavedGifs(savedGifs().filter((i) => i.id !== ref.id));
  const item = await saveCopy({ ...(await findItem(scope, ref)), gif: true });
  setSavedGifs([item, ...savedGifs().filter((i) => i.id !== item.id)]);
}

// ---- GIF và từ khóa ----

export const gifs = (scope: Scope): StickerView[] => show(scope, savedGifs());

/** Nick Telegram bất kỳ đang kết nối */
const anyTelegramNick = (): string =>
  localVault.getAll().find((a) => accountManager.getClient(a.id)?.connected)?.id || '';

async function telegramGifs(
  nick: string,
  words: string,
  offset: string
): Promise<{ items: Known[]; next: string }> {
  const res = await searchGifs(nick, words, offset);
  return {
    items: res.items.map((i) => ({
      ...plainItem(`t${i.id}`, { telegram: { account: nick, doc: i.id } }, { gif: true }),
      format: 'mp4',
      w: i.w,
      h: i.h,
      thumb: i.thumb,
    })),
    next: res.next,
  };
}

/** Zalo và Telegram đều cho tìm GIF, chỗ này không được thì hỏi chỗ kia. WhatsApp cần GIF dạng video. */
export async function findGifs(
  scope: Scope,
  words: string,
  offset: string
): Promise<{ items: StickerView[]; next: string }> {
  const q = words.trim().slice(0, 100);
  const [, from, at] = /^([zt]):(.{0,200})$/.exec(offset) || [];
  const zalo = anyZaloNick(scope.platform === 'zalo' ? scope.id : '');
  const telegram = anyTelegramNick();
  const sources = [
    ...(zalo ? [{ id: 'z', ask: (o: string) => zaloGifs(zalo, q, Number(o) || 0) }] : []),
    ...(telegram ? [{ id: 't', ask: (o: string) => telegramGifs(telegram, q, o) }] : []),
  ];
  if (scope.platform === 'whatsapp') sources.reverse();
  if (!sources.length) {
    throw new Error('Cần một nick Zalo hoặc Telegram đang kết nối để tìm GIF.');
  }
  let why: Error | null = null;
  for (const s of from ? sources.filter((x) => x.id === from) : sources) {
    try {
      const res = await s.ask(at || '');
      const items =
        scope.platform === 'whatsapp'
          ? res.items.filter((i) => i.format === 'mp4' || i.from.mp4)
          : res.items;
      if (items.length || from) {
        return { items: show(scope, items), next: res.next ? `${s.id}:${res.next}` : '' };
      }
    } catch (err) {
      why = err as Error;
    }
  }
  if (why) throw why;
  return { items: [], next: '' };
}

/** Từ khóa của icon ít đổi nên giữ lại, lúc không có nick Telegram nào vẫn tìm được */
export async function keywords(): Promise<Record<string, string[]>> {
  const file = path.join(env.dataDir, 'emoji-keywords.json');
  const nick = anyTelegramNick();
  try {
    if (!nick) throw new Error('Cần một nick Telegram đang kết nối để tìm icon bằng chữ.');
    const map = await emojiKeywords(nick);
    await fs.promises.writeFile(file, JSON.stringify(map), 'utf8').catch(() => undefined);
    return map;
  } catch (err) {
    try {
      return JSON.parse(await fs.promises.readFile(file, 'utf8')) as Record<string, string[]>;
    } catch {
      throw err;
    }
  }
}

// ---- Gửi ----

const EXTENSIONS: Record<string, string> = {
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/lottie+json': 'json',
};
const fileName = (item: Known, mime: string): string =>
  `${item.gif ? 'gif' : 'nhan-dan'}.${EXTENSIONS[mime] || 'bin'}`;

function noteRecent(scope: Scope, item: Known): void {
  if (item.gif) return;
  void saveCopy(item)
    .then((copy) => {
      const { recent } = shelfOf(scope.platform);
      patchShelf(scope.platform, { recent: toFront(recent, copy, MAX_RECENT) });
    })
    .catch((err) => console.warn('[Nhãn dán] Chưa nhớ được hình vừa gửi:', (err as Error).message));
}

export async function sendItem(
  scope: Scope,
  input: { chat: string; replyTo: string; ref: ItemRef }
): Promise<unknown> {
  const { chat, replyTo } = input;
  const item = await findItem(scope, input.ref);
  if (scope.platform === 'zalo') {
    if (item.from.zalo) {
      const sent = await sendZaloSticker(scope.id, chat, item.from.zalo, item.from.url || '');
      noteRecent(scope, item);
      return sent;
    }
    const file = await fileToSend(item, scope.platform);
    return sendZaloContent(
      scope.id,
      { chat, text: '', replyTo },
      {
        data: await fs.promises.readFile(file.path),
        name: fileName(item, file.mime),
        mime: file.mime,
      }
    );
  }
  if (!isInbox(scope)) throw new Error('Nền tảng này chưa gửi được nhãn dán');
  const file = await fileToSend(item, scope.platform);
  const sent = await inboxOf(scope.platform).inboxSendMedia(scope.id, {
    chat,
    replyTo,
    file: file.path,
    name: fileName(item, file.mime),
    mime: file.mime,
    width: item.w,
    height: item.h,
    ...(item.gif
      ? { gif: true }
      : { sticker: item.from.bridged || { network: '', id: '', pack: '' } }),
  });
  noteRecent(scope, item);
  return sent;
}

/** Trang gửi nhãn dán như một ảnh: đặt tệp vào chỗ tệp tải lên rồi web gửi như tệp thường */
export async function toUpload(scope: Scope, ref: ItemRef): Promise<MediaAttachment> {
  const item = await findItem(scope, ref);
  const file = await fileToSend(item, scope.platform);
  const id = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const filename = `${id}.${EXTENSIONS[file.mime] || 'bin'}`;
  await fs.promises.copyFile(file.path, path.join(env.uploadsDir, filename));
  noteRecent(scope, item);
  return {
    id,
    filename,
    originalName: fileName(item, file.mime),
    mimeType: file.mime,
    size: (await fs.promises.stat(file.path)).size,
    kind: file.mime.startsWith('video/') ? 'video' : 'photo',
  };
}
