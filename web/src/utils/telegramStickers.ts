import { fetchWithAuth, getWorkerBaseUrl } from '@/config/firebase';
import type { MediaAttachment, MessageDoc } from '@/types';
import { callWorker, qs } from '@/utils/facebookApi';
import type { MessengerMessage } from '@/utils/messengerApi';
import { zaloHiddenKey } from '@/utils/zaloApi';

/**
 * Nhãn dán, icon động và GIF, worker trên điện thoại lấy từ chính nền tảng của nick đang chat.
 * account là mã nick Telegram, hoặc "zalo:mã nick" với các nền tảng khác.
 */

export type StickerPlatform =
  'telegram' | 'zalo' | 'messenger' | 'instagram' | 'whatsapp' | 'page' | 'threads';

export interface StickerPlatformInfo {
  name: string;
  /** Chọn thêm bộ ngay trong SUPER SONAI, không thì bảng hiện đúng kho của nick trong app */
  canAdd: boolean;
  /** Gửi được nhãn dán và GIF, không thì chỉ có icon */
  media: boolean;
}
const PLATFORMS: Record<StickerPlatform, StickerPlatformInfo> = {
  telegram: { name: 'Telegram', canAdd: true, media: true },
  zalo: { name: 'Zalo', canAdd: true, media: true },
  messenger: { name: 'Messenger', canAdd: false, media: true },
  instagram: { name: 'Instagram', canAdd: false, media: true },
  whatsapp: { name: 'WhatsApp', canAdd: true, media: true },
  page: { name: 'Facebook', canAdd: false, media: true },
  threads: { name: 'Threads', canAdd: false, media: false },
};
export function stickerPlatform(account: string): StickerPlatform {
  const [head, id] = account.split(':');
  return id ? (head as StickerPlatform) : 'telegram';
}
export const stickerPlatformInfo = (account: string): StickerPlatformInfo =>
  PLATFORMS[stickerPlatform(account)];

export type PackKind = 'sticker' | 'emoji';

export interface StickerItem {
  id: string;
  set: string;
  alt: string;
  /** Chữ mô tả hình, Telegram không có */
  label?: string;
  format: 'image' | 'tgs' | 'webm' | 'mp4' | 'lottie';
  w: number;
  h: number;
  thumb: boolean;
  /** Nick phải có Premium mới gửi được */
  premium: boolean;
}

export interface StickerPack {
  set: string;
  name: string;
  title: string;
  count: number;
  kind: PackKind;
  installed: boolean;
  covers: StickerItem[];
}

export interface StickerLibrary {
  premium: boolean;
  recent: StickerItem[];
  faved: StickerItem[];
  packs: StickerPack[];
  emojiPacks: StickerPack[];
  /** Vì sao chưa lấy được các bộ, Telegram không có */
  notice?: string;
}

export interface PackResult {
  account: string;
  nick: string;
  ok: boolean;
  error: string;
}

/** Tệp cần lấy, kèm nơi tìm lại nó khi Telegram đổi khóa tải */
export interface StickerRef {
  id: string;
  set?: string;
  chat?: string;
  msg?: number | string;
  /** Ảnh trong tin của Trang */
  url?: string;
}

const baseOf = (account: string): string =>
  stickerPlatform(account) === 'telegram' ? 'telegram/stickers' : 'chat-stickers';
/** Cuộc trò chuyện Zalo đang ẩn thì phải kèm chìa khóa */
const scopeOf = (account: string): { account: string; key?: string } => ({
  account,
  ...(stickerPlatform(account) === 'zalo' ? zaloHiddenKey(account.slice('zalo:'.length)) : {}),
});
const get = <T>(account: string, path: string, query: Record<string, string> = {}): Promise<T> =>
  callWorker<T>(`${baseOf(account)}/${path}?${qs({ ...scopeOf(account), ...query })}`);
const post = <T>(account: string, path: string, body: object, timeoutMs?: number): Promise<T> =>
  callWorker<T>(`${baseOf(account)}/${path}`, { ...scopeOf(account), ...body }, timeoutMs);
const SEND_MS = 100_000;

export const stickerApi = {
  library: (account: string) => get<StickerLibrary>(account, 'library'),
  pack: (account: string, set: string) =>
    get<{ pack: StickerPack; items: StickerItem[] }>(account, 'pack', { set }),
  /** q rỗng = các bộ đang nổi bật, q là đường dẫn của một bộ thì mở đúng bộ đó */
  search: (account: string, kind: PackKind, q: string) =>
    get<StickerPack[]>(account, 'search', { kind, q }),
  /** Tìm từng nhãn dán bằng chữ, Telegram không có */
  find: (account: string, q: string) => get<StickerItem[]>(account, 'find', { q }),
  /** Bộ của nhãn dán trong một tin, Telegram không có */
  packOfMessage: (account: string, chat: string, msg: string) =>
    get<{ set: string; id: string }>(account, 'of-message', { chat, msg }),
  /** Mã bộ chứa một icon động */
  packOfEmoji: (account: string, id: string) => get<string>(account, 'emoji-set', { id }),
  keywords: (account: string) => get<Record<string, string[]>>(account, 'keywords'),
  gifs: (account: string) => get<StickerItem[]>(account, 'gifs'),
  searchGifs: (account: string, q: string, offset = '') =>
    get<{ items: StickerItem[]; next: string }>(account, 'gifs/search', { q, offset }),
  add: (account: string, name: string, others: string[] = []) =>
    post<PackResult[]>(account, 'add', { name, others }, 60_000 + others.length * 15_000),
  remove: (account: string, name: string) => post<null>(account, 'remove', { name }),
  fave: (account: string, item: StickerRef, on: boolean) =>
    post<StickerItem | null>(account, 'fave', { item, on }),
  saveGif: (account: string, item: StickerRef, on: boolean) =>
    post<unknown>(account, 'gifs/save', { item, on }),
  send: (input: {
    account: string;
    chat: string;
    item: StickerRef;
    replyToMsgId: number | null;
    replyPreview: string | null;
  }) => post<{ sentMessages: MessageDoc[] }>(input.account, 'send', input),
  /** Gửi ở Zalo, Messenger, Instagram, WhatsApp */
  sendTo: (account: string, input: { chat: string; item: StickerRef; replyTo?: string }) =>
    post<MessengerMessage>(account, 'send', input, SEND_MS),
  /** Trang gửi nhãn dán như một tệp đã tải lên */
  upload: (account: string, item: StickerRef) =>
    post<MediaAttachment>(account, 'upload', { item }, SEND_MS),
};

/* ---------- Tải tệp, giữ trong bộ nhớ để cuộn lại là có ngay ---------- */

export type StickerFileSize = 'thumb' | 'small' | 'full';
export interface StickerFile {
  kind: 'image' | 'tgs' | 'lottie' | 'video';
  url: string;
  blob: Blob;
}

const MAX_FILES = 500;
const MAX_PARALLEL = 6;
const files = new Map<string, Promise<StickerFile>>();
let running = 0;
const queue: Array<() => void> = [];

/** Cái vừa cuộn tới được tải trước cái đã cuộn qua */
async function inTurn<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
  else running++;
  try {
    return await job();
  } finally {
    const next = queue.pop();
    if (next) next();
    else running--;
  }
}

const kindOf = (type: string): StickerFile['kind'] => {
  if (type.includes('lottie')) return 'lottie';
  if (type.startsWith('video/')) return 'video';
  return type.includes('tgsticker') ? 'tgs' : 'image';
};

/** Worker bản cũ chưa có phần này thì thôi hỏi một lúc, khỏi gọi hụt hàng loạt */
const missingUntil: Record<string, number> = {};

function load(account: string, name: string): Promise<StickerFile> {
  const base = baseOf(account);
  const path = `${base}/${name}`;
  const known = files.get(path);
  if (known) return known;
  const job = inTurn(async () => {
    if (Date.now() < (missingUntil[base] || 0)) throw new Error('Worker chưa có phần nhãn dán');
    const res = await fetchWithAuth(`${getWorkerBaseUrl()}/api/${path}`);
    if (res.status === 404) missingUntil[base] = Date.now() + 60_000;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    return { kind: kindOf(blob.type), url: URL.createObjectURL(blob), blob };
  });
  files.set(path, job);
  job.catch(() => files.delete(path));
  if (files.size > MAX_FILES) {
    const [oldest, file] = files.entries().next().value as [string, Promise<StickerFile>];
    files.delete(oldest);
    // Video còn đang lặp cần giữ địa chỉ, ảnh đã vẽ xong thì không
    void file.then((f) => f.kind !== 'video' && URL.revokeObjectURL(f.url)).catch(() => undefined);
  }
  return job;
}

export const loadSticker = (
  account: string,
  ref: StickerRef,
  size: StickerFileSize
): Promise<StickerFile> =>
  load(
    account,
    `file?${qs({
      account,
      id: ref.id,
      size,
      ...(ref.set ? { set: ref.set } : {}),
      ...(ref.chat && ref.msg ? { chat: ref.chat, msg: String(ref.msg) } : {}),
    })}`
  );

export const loadPackIcon = (account: string, set: string): Promise<StickerFile> =>
  load(account, `icon?${qs({ account, set })}`);

/** Nhãn dán động khách gửi, mở thẳng từ tin nhắn */
export async function loadStickerUrl(url: string): Promise<StickerFile> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  return { kind: kindOf(blob.type), url, blob };
}
