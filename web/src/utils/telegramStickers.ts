import { fetchWithAuth, getWorkerBaseUrl } from '@/config/firebase';
import type { MessageDoc } from '@/types';
import { callWorker, qs } from '@/utils/facebookApi';

/** Nhãn dán, icon động và GIF của từng nick Telegram, worker trên điện thoại lấy từ Telegram. */

export type PackKind = 'sticker' | 'emoji';

export interface StickerItem {
  id: string;
  set: string;
  alt: string;
  format: 'image' | 'tgs' | 'webm' | 'mp4';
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
  msg?: number;
}

const call = <T>(path: string, body?: unknown, timeoutMs?: number): Promise<T> =>
  callWorker<T>(`telegram/stickers/${path}`, body, timeoutMs);

export const stickerApi = {
  library: (account: string) => call<StickerLibrary>(`library?${qs({ account })}`),
  pack: (account: string, set: string) =>
    call<{ pack: StickerPack; items: StickerItem[] }>(`pack?${qs({ account, set })}`),
  /** q rỗng = các bộ đang nổi bật, q là đường dẫn t.me thì mở đúng bộ đó */
  search: (account: string, kind: PackKind, q: string) =>
    call<StickerPack[]>(`search?${qs({ account, kind, q })}`),
  /** Mã bộ chứa một icon động */
  packOfEmoji: (account: string, id: string) => call<string>(`emoji-set?${qs({ account, id })}`),
  keywords: (account: string) => call<Record<string, string[]>>(`keywords?${qs({ account })}`),
  gifs: (account: string) => call<StickerItem[]>(`gifs?${qs({ account })}`),
  searchGifs: (account: string, q: string, offset = '') =>
    call<{ items: StickerItem[]; next: string }>(`gifs/search?${qs({ account, q, offset })}`),
  add: (account: string, name: string, others: string[] = []) =>
    call<PackResult[]>('add', { account, name, others }, 60_000 + others.length * 15_000),
  remove: (account: string, name: string) => call<null>('remove', { account, name }),
  fave: (account: string, item: StickerRef, on: boolean) =>
    call<unknown>('fave', { account, item, on }),
  saveGif: (account: string, item: StickerRef, on: boolean) =>
    call<unknown>('gifs/save', { account, item, on }),
  send: (input: {
    account: string;
    chat: string;
    item: StickerRef;
    replyToMsgId: number | null;
    replyPreview: string | null;
  }) => call<{ sentMessages: MessageDoc[] }>('send', input),
};

/* ---------- Tải tệp, giữ trong bộ nhớ để cuộn lại là có ngay ---------- */

export type StickerFileSize = 'thumb' | 'small' | 'full';
export interface StickerFile {
  kind: 'image' | 'tgs' | 'video';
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

const kindOf = (type: string): StickerFile['kind'] =>
  type.startsWith('video/') ? 'video' : type.includes('tgsticker') ? 'tgs' : 'image';

/** Worker bản cũ chưa có phần này thì thôi hỏi một lúc, khỏi gọi hụt hàng loạt */
let missingUntil = 0;

function load(path: string): Promise<StickerFile> {
  const known = files.get(path);
  if (known) return known;
  const job = inTurn(async () => {
    if (Date.now() < missingUntil) throw new Error('Worker chưa có phần nhãn dán');
    const res = await fetchWithAuth(`${getWorkerBaseUrl()}/api/telegram/stickers/${path}`);
    if (res.status === 404) missingUntil = Date.now() + 60_000;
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
    `file?${qs({
      account,
      id: ref.id,
      size,
      ...(ref.set ? { set: ref.set } : {}),
      ...(ref.chat && ref.msg ? { chat: ref.chat, msg: String(ref.msg) } : {}),
    })}`
  );

export const loadPackIcon = (account: string, set: string): Promise<StickerFile> =>
  load(`icon?${qs({ account, set })}`);
