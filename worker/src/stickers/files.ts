import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { messengerInbox } from '../facebook/personalInbox';
import type { NickInbox } from '../inbox/nickInbox';
import { instagramNicks } from '../instagram/instagram';
import { sniffExtension, stickerFile, type FileSize, type StickerFile } from '../telegram/stickers';
import { whatsappNicks } from '../whatsapp/whatsapp';
import type { Known, Platform, Source } from './types';

export type InboxPlatform = 'messenger' | 'instagram' | 'whatsapp';
/** Tệp nằm trong kho của một nick */
export interface InboxNickSource {
  platform: InboxPlatform;
  nick: string;
  uri: string;
}

const SAVED_DIR = path.join(env.dataDir, 'stickers');
const MAX_BYTES = 15 * 1024 * 1024;
const FETCH_MS = 30_000;
/** Vừa chép xong mà chưa kịp ghi vào danh sách thì chưa được dọn */
const KEEP_FRESH_MS = 10 * 60_000;

const MIMES: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  json: 'video/lottie+json',
};
const mimeOfPath = (file: string): string => MIMES[path.extname(file).slice(1)] || '';

export function inboxOf(platform: Platform): NickInbox {
  if (platform === 'instagram') return instagramNicks.inbox;
  if (platform === 'whatsapp') return whatsappNicks.inbox;
  return messengerInbox;
}

export const hashOf = (text: string | Buffer): string =>
  crypto.createHash('sha1').update(text).digest('hex').slice(0, 24);

/** Trả về rỗng khi không phải ảnh, video hay nhãn dán động */
function extensionOf(data: Buffer): string {
  if (data.length < 12) return '';
  if (/^\s*\{/.test(data.toString('latin1', 0, 20))) return 'json';
  const ext = sniffExtension(data);
  return MIMES[ext] ? ext : '';
}

async function download(raw: string): Promise<Buffer> {
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (url?.protocol !== 'https:' || !/\.[a-z]+$/i.test(url.hostname)) {
    throw new Error('Hình này không có địa chỉ tải');
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_MS) }).catch(() => null);
  if (!res?.ok) throw new Error('Chưa tải được hình này, hãy thử lại');
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('Hình này quá lớn');
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_BYTES) throw new Error('Hình này quá lớn');
  return data;
}

const inflight = new Map<string, Promise<StickerFile>>();

function fromUrl(url: string): Promise<StickerFile> {
  const base = path.join(env.cacheDir, `stk_${hashOf(url)}`);
  const ready = Object.keys(MIMES).find((ext) => fs.existsSync(`${base}.${ext}`));
  if (ready) return Promise.resolve({ path: `${base}.${ready}`, mime: MIMES[ready] });
  let job = inflight.get(url);
  if (!job) {
    job = download(url)
      .then(async (data) => {
        const ext = extensionOf(data);
        if (!ext) throw new Error('Tệp này không phải ảnh hay nhãn dán');
        const file = `${base}.${ext}`;
        await fs.promises.writeFile(`${file}.tmp`, data);
        await fs.promises.rename(`${file}.tmp`, file);
        return { path: file, mime: MIMES[ext] };
      })
      .finally(() => inflight.delete(url));
    inflight.set(url, job);
  }
  return job;
}

export async function sourceFile(from: Source, size: FileSize): Promise<StickerFile> {
  if (from.saved && from.preview && size !== 'full') {
    const light = await fromUrl(from.preview).catch(() => null);
    if (light) return light;
  }
  if (from.saved) {
    const file = path.join(SAVED_DIR, path.basename(from.saved));
    if (fs.existsSync(file)) return { path: file, mime: mimeOfPath(file) };
  }
  if (from.telegram) {
    const { account, doc } = from.telegram;
    return stickerFile(account, { id: doc }, size);
  }
  if (from.media) {
    const { platform, nick, uri } = from.media;
    return inboxOf(platform).inboxMedia(nick, uri);
  }
  const url = size === 'full' ? from.url : from.preview || from.url;
  if (!url) throw new Error('Không tìm lại được hình này');
  return fromUrl(url);
}

/** Tệp để gửi đi. WhatsApp chỉ nhận GIF ở dạng video. */
export async function fileToSend(item: Known, platform: Platform): Promise<StickerFile> {
  const file = await sourceFile(item.from, 'full');
  if (platform !== 'whatsapp' || !item.gif || file.mime === 'video/mp4') return file;
  const video = item.from.mp4 ? await fromUrl(item.from.mp4).catch(() => null) : null;
  if (video?.mime !== 'video/mp4') {
    throw new Error('WhatsApp không nhận GIF này, hãy chọn GIF khác');
  }
  return video;
}

/** Chép hình về worker để còn dùng được khi địa chỉ gốc hết hạn */
export async function saveCopy(item: Known): Promise<Known> {
  if (item.from.saved && fs.existsSync(path.join(SAVED_DIR, item.from.saved))) return item;
  const { path: source } = await sourceFile(item.from, 'full');
  const data = await fs.promises.readFile(source);
  const ext = extensionOf(data);
  if (!ext) throw new Error('Tệp này không phải ảnh hay nhãn dán');
  const saved = `${hashOf(data)}.${ext}`;
  await fs.promises.mkdir(SAVED_DIR, { recursive: true });
  await fs.promises.writeFile(path.join(SAVED_DIR, saved), data);
  return { ...item, thumb: false, from: { ...item.from, saved } };
}

/** Bỏ các bản chép không còn mục nào dùng */
export function pruneCopies(used: Set<string>): void {
  for (const name of fs.existsSync(SAVED_DIR) ? fs.readdirSync(SAVED_DIR) : []) {
    const file = path.join(SAVED_DIR, name);
    if (used.has(name) || Date.now() - fs.statSync(file).mtimeMs < KEEP_FRESH_MS) continue;
    fs.rmSync(file, { force: true });
  }
}
