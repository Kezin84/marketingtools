import fs from 'node:fs';
import path from 'node:path';
import bigInt from 'big-integer';
import { Api, type TelegramClient } from 'teleproto';
import { env } from '../config/env';
import { localVault } from '../db/localStore';
import { accountManager, delay } from './accountManager';
import { entitiesToTelegramHtml } from './formatHelper';
import { recordOutgoingMessagesToFirestore } from './inboxHandler';
import { describeDocument, documentThumb, mediaField, stickerSetKey } from './messageMedia';
import { normalizeTelegramError } from './messageSender';

/**
 * Nhãn dán, icon động và GIF, đọc thẳng từ tài khoản Telegram của từng nick
 * nên thêm hay bỏ ở đây thì app Telegram cũng đổi theo.
 */

export type PackKind = 'sticker' | 'emoji';
type FileFormat = 'image' | 'tgs' | 'webm' | 'mp4';

export interface StickerItem {
  id: string;
  /** Mã bộ, rỗng với GIF */
  set: string;
  alt: string;
  format: FileFormat;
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
  /** Vài hình đầu để xem trước, có thể rỗng */
  covers: StickerItem[];
}

/** Chỉ tới một tệp: mã tệp, kèm nơi tìm lại nó khi Telegram đổi khóa tải */
export interface DocRef {
  id: string;
  set?: string;
  chat?: string;
  msg?: number;
}

const GIF_BOT = 'gif';
const MAX_REMEMBERED = 4000;
const SET_TTL_MS = 10 * 60_000;
const INSTALL_GAP_MS = 1200;
const NO_HASH = bigInt.zero;

const docs = new Map<string, Api.Document>();
const sets = new Map<string, { at: number; set: Api.messages.StickerSet }>();

const clientOf = (account: string): TelegramClient => accountManager.requireOnlineClient(account);
const isPremiumNick = (account: string): boolean =>
  Boolean(accountManager.getRuntime(account).isPremium);

function keep<T>(map: Map<string, T>, key: string, value: T, max: number): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value as string);
}

/** Khóa tải của tệp gắn với từng nick nên phải nhớ riêng */
const remember = (account: string, doc: Api.Document): void =>
  keep(docs, `${account}|${doc.id}`, doc, MAX_REMEMBERED);

const FORMATS: Record<string, FileFormat> = {
  'application/x-tgsticker': 'tgs',
  'video/webm': 'webm',
  'video/mp4': 'mp4',
};

function toItem(account: string, doc: Api.TypeDocument): StickerItem | null {
  if (!(doc instanceof Api.Document)) return null;
  remember(account, doc);
  const info = describeDocument(doc);
  const item: StickerItem = {
    id: String(doc.id),
    set: info.set || '',
    alt: info.alt || '',
    format: FORMATS[doc.mimeType] || 'image',
    w: info.w || 0,
    h: info.h || 0,
    thumb: Boolean(info.thumb),
    premium: (doc.videoThumbs || []).some((v) => v instanceof Api.VideoSize && v.type === 'f'),
  };
  for (const a of doc.attributes) {
    if (a instanceof Api.DocumentAttributeCustomEmoji) {
      item.set = stickerSetKey(a.stickerset);
      item.alt = a.alt;
      item.premium = !a.free;
    }
  }
  return item;
}

const toItems = (account: string, list: Api.TypeDocument[]): StickerItem[] =>
  list.map((d) => toItem(account, d)).filter((x): x is StickerItem => x !== null);

function toPack(set: Api.TypeStickerSet, covers: StickerItem[] = []): StickerPack {
  return {
    set: `${set.id}.${set.accessHash}`,
    name: set.shortName,
    title: set.title,
    count: set.count,
    kind: set.emojis ? 'emoji' : 'sticker',
    installed: Boolean(set.installedDate) && !set.archived,
    covers,
  };
}

function coveredPack(account: string, item: Api.TypeStickerSetCovered): StickerPack {
  const covers =
    item instanceof Api.StickerSetCovered
      ? [item.cover]
      : item instanceof Api.StickerSetMultiCovered
        ? item.covers
        : item instanceof Api.StickerSetFullCovered
          ? item.documents
          : [];
  return toPack(item.set, toItems(account, covers.slice(0, 5)));
}

const coveredPacks = (account: string, list: Api.TypeStickerSetCovered[]): StickerPack[] =>
  list.filter((x) => !x.set.masks).map((x) => coveredPack(account, x));

function inputSet(key: string): Api.TypeInputStickerSet {
  const [, id, hash] = /^(\d+)\.(-?\d+)$/.exec(key) || [];
  if (id) return new Api.InputStickerSetID({ id: bigInt(id), accessHash: bigInt(hash) });
  if (/^\w{1,64}$/.test(key)) return new Api.InputStickerSetShortName({ shortName: key });
  throw new Error('Không đọc được tên bộ nhãn dán');
}

const forgetSets = (account: string): void => {
  for (const key of sets.keys()) if (key.startsWith(`${account}|`)) sets.delete(key);
};

async function loadSet(
  account: string,
  key: string,
  fresh = false
): Promise<Api.messages.StickerSet> {
  const cacheKey = `${account}|${key}`;
  const cached = sets.get(cacheKey);
  if (cached && !fresh && Date.now() - cached.at < SET_TTL_MS) return cached.set;
  const set = await clientOf(account).invoke(
    new Api.messages.GetStickerSet({ stickerset: inputSet(key), hash: 0 })
  );
  if (!(set instanceof Api.messages.StickerSet)) throw new Error('Không mở được bộ nhãn dán này');
  for (const d of set.documents) if (d instanceof Api.Document) remember(account, d);
  keep(sets, cacheKey, { at: Date.now(), set }, 200);
  return set;
}

const ERRORS: Array<[RegExp, string]> = [
  [/STICKERSET_INVALID|STICKERSET_NOT_MODIFIED/, 'Không tìm thấy bộ này trên Telegram.'],
  [/STICKERS_TOO_MUCH|STICKERPACK/, 'Nick này đã có quá nhiều bộ, hãy bỏ bớt rồi thêm lại.'],
  [/CHAT_SEND_STICKERS_FORBIDDEN/, 'Nhóm này không cho gửi nhãn dán.'],
  [/CHAT_SEND_GIFS_FORBIDDEN/, 'Nhóm này không cho gửi GIF.'],
  [/CHAT_SEND_INLINE_FORBIDDEN/, 'Nhóm này không cho tìm GIF.'],
  [/PREMIUM_ACCOUNT_REQUIRED/, 'Cần nick có Telegram Premium.'],
  [/FILE_REFERENCE/, 'Telegram đã đổi khóa của tệp này, hãy mở lại bảng rồi thử lần nữa.'],
  [/BOT_RESPONSE_TIMEOUT|Timeout/, 'Telegram tìm lâu quá, hãy thử lại.'],
];

export function explainStickerError(account: string, err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  const known = ERRORS.find(([re]) => re.test(raw));
  return known ? new Error(known[1]) : normalizeTelegramError(account, err);
}

/* ---------- Xem ---------- */

export async function stickerLibrary(account: string): Promise<{
  premium: boolean;
  recent: StickerItem[];
  faved: StickerItem[];
  packs: StickerPack[];
  emojiPacks: StickerPack[];
}> {
  const client = clientOf(account);
  const [all, emoji, recent, faved] = await Promise.all([
    client.invoke(new Api.messages.GetAllStickers({ hash: NO_HASH })),
    client.invoke(new Api.messages.GetEmojiStickers({ hash: NO_HASH })),
    client.invoke(new Api.messages.GetRecentStickers({ hash: NO_HASH })),
    client.invoke(new Api.messages.GetFavedStickers({ hash: NO_HASH })),
  ]);
  const packs = (r: Api.messages.TypeAllStickers): StickerPack[] =>
    r instanceof Api.messages.AllStickers
      ? r.sets.filter((s) => !s.masks && !s.archived).map((s) => toPack(s))
      : [];
  return {
    premium: isPremiumNick(account),
    recent: recent instanceof Api.messages.RecentStickers ? toItems(account, recent.stickers) : [],
    faved: faved instanceof Api.messages.FavedStickers ? toItems(account, faved.stickers) : [],
    packs: packs(all),
    emojiPacks: packs(emoji),
  };
}

export async function stickerPack(
  account: string,
  key: string
): Promise<{ pack: StickerPack; items: StickerItem[] }> {
  const res = await loadSet(account, key);
  return { pack: toPack(res.set), items: toItems(account, res.documents) };
}

/** Mã bộ chứa một icon động, để bấm vào icon trong tin nhắn là xem được cả bộ */
export const packOfEmoji = async (account: string, id: string): Promise<string> => {
  if (!/^\d+$/.test(id)) throw new Error('Thiếu mã icon');
  return toItem(account, await findDoc(account, { id }))?.set || '';
};

export async function featuredPacks(account: string, kind: PackKind): Promise<StickerPack[]> {
  const res = await clientOf(account).invoke(
    kind === 'emoji'
      ? new Api.messages.GetFeaturedEmojiStickers({ hash: NO_HASH })
      : new Api.messages.GetFeaturedStickers({ hash: NO_HASH })
  );
  return res instanceof Api.messages.FeaturedStickers ? coveredPacks(account, res.sets) : [];
}

/** Đường dẫn t.me/addstickers/... hoặc t.me/addemoji/... thì trả về tên bộ */
export const packNameFromLink = (text: string): string =>
  /(?:t\.me|telegram\.me)\/(?:addstickers|addemoji)\/(\w{1,64})/i.exec(text)?.[1] ||
  /^tg:\/\/(?:addstickers|addemoji)\?set=(\w{1,64})/i.exec(text)?.[1] ||
  '';

export async function searchPacks(
  account: string,
  kind: PackKind,
  query: string
): Promise<StickerPack[]> {
  const q = query.trim().slice(0, 200);
  if (!q) return featuredPacks(account, kind);
  const linked = packNameFromLink(q);
  if (linked) {
    const { set, documents } = await loadSet(account, linked);
    return [toPack(set, toItems(account, documents.slice(0, 5)))];
  }
  const res = await clientOf(account).invoke(
    kind === 'emoji'
      ? new Api.messages.SearchEmojiStickerSets({ q, hash: NO_HASH })
      : new Api.messages.SearchStickerSets({ q, hash: NO_HASH })
  );
  return res instanceof Api.messages.FoundStickerSets ? coveredPacks(account, res.sets) : [];
}

export async function savedGifs(account: string): Promise<StickerItem[]> {
  const res = await clientOf(account).invoke(new Api.messages.GetSavedGifs({ hash: NO_HASH }));
  return res instanceof Api.messages.SavedGifs ? toItems(account, res.gifs) : [];
}

export async function searchGifs(
  account: string,
  query: string,
  offset: string
): Promise<{ items: StickerItem[]; next: string }> {
  const client = clientOf(account);
  const res = await client.invoke(
    new Api.messages.GetInlineBotResults({
      bot: await client.getInputEntity(GIF_BOT),
      peer: new Api.InputPeerSelf(),
      query: query.trim().slice(0, 200),
      offset: offset.slice(0, 200),
    })
  );
  const found = res.results.flatMap((r) =>
    r instanceof Api.BotInlineMediaResult && r.document ? [r.document] : []
  );
  return { items: toItems(account, found), next: res.nextOffset || '' };
}

/** Từ khóa tiếng Việt và tiếng Anh của từng icon, để tìm icon bằng chữ như trên app */
let keywords: { at: number; map: Record<string, string[]> } | null = null;

export async function emojiKeywords(account: string): Promise<Record<string, string[]>> {
  if (keywords && Date.now() - keywords.at < 24 * 3600_000) return keywords.map;
  const client = clientOf(account);
  const map: Record<string, string[]> = {};
  for (const langCode of ['vi', 'en']) {
    const res = await client.invoke(new Api.messages.GetEmojiKeywords({ langCode }));
    for (const k of res.keywords) {
      if (!(k instanceof Api.EmojiKeyword)) continue;
      const key = k.keyword.toLowerCase();
      map[key] = [...new Set([...(map[key] || []), ...k.emoticons])];
    }
  }
  keywords = { at: Date.now(), map };
  return map;
}

/* ---------- Tìm lại tệp ---------- */

async function docFromMessage(
  account: string,
  chat: string,
  msg: number
): Promise<Api.Document | null> {
  const client = clientOf(account);
  const peer = await accountManager.resolveInputPeer(client, chat);
  const [found] = await client.getMessages(peer, { ids: [msg] });
  const media = found?.media;
  return media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document
    ? media.document
    : null;
}

async function findDoc(account: string, ref: DocRef, fresh = false): Promise<Api.Document> {
  const key = `${account}|${ref.id}`;
  if (fresh) docs.delete(key);
  const known = docs.get(key);
  if (known) return known;
  if (ref.chat && ref.msg) {
    const doc = await docFromMessage(account, ref.chat, ref.msg);
    if (doc && String(doc.id) === ref.id) {
      remember(account, doc);
      return doc;
    }
  }
  if (ref.set) await loadSet(account, ref.set, true).catch(() => undefined);
  if (!docs.has(key)) {
    const found = await clientOf(account).invoke(
      new Api.messages.GetCustomEmojiDocuments({ documentId: [bigInt(ref.id)] })
    );
    for (const d of found) if (d instanceof Api.Document) remember(account, d);
  }
  if (!docs.has(key)) await savedGifs(account);
  const doc = docs.get(key);
  if (!doc) throw new Error('Không tìm lại được tệp này, hãy mở lại bảng rồi thử lần nữa.');
  return doc;
}

/** Khóa tải của Telegram hết hạn sau vài giờ, lúc đó lấy khóa mới rồi làm lại một lần */
async function withDoc<T>(
  account: string,
  ref: DocRef,
  use: (doc: Api.Document) => Promise<T>
): Promise<T> {
  const doc = await findDoc(account, ref);
  try {
    return await use(doc);
  } catch (err) {
    if (!/FILE_REFERENCE/.test((err as Error).message || '')) throw err;
    return use(await findDoc(account, ref, true));
  }
}

const toInput = (doc: Api.Document): Api.InputDocument =>
  new Api.InputDocument({
    id: doc.id,
    accessHash: doc.accessHash,
    fileReference: doc.fileReference,
  });

/* ---------- Tải tệp ---------- */

export type FileSize = 'thumb' | 'small' | 'full';
export interface StickerFile {
  path: string;
  mime: string;
}

const EXTENSIONS: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  tgs: 'application/x-tgsticker',
  webm: 'video/webm',
  mp4: 'video/mp4',
  gif: 'image/gif',
  bin: 'application/octet-stream',
};

/** Đọc vài byte đầu để biết đúng loại tệp, vì ảnh nhỏ không kèm loại */
export function sniffExtension(b: Buffer): string {
  if (b[0] === 0x1f && b[1] === 0x8b) return 'tgs';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP')
    return 'webp';
  if (b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
  if (b.toString('latin1', 4, 8) === 'ftyp') return 'mp4';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  return 'bin';
}

/** Chỉ tải vài tệp một lúc cho mỗi nick, để không chiếm đường của tin nhắn */
const MAX_PARALLEL = 5;
const lanes = new Map<string, { running: number; queue: Array<() => void> }>();

async function inLane<T>(account: string, job: () => Promise<T>): Promise<T> {
  const lane = lanes.get(account) || { running: 0, queue: [] };
  lanes.set(account, lane);
  if (lane.running >= MAX_PARALLEL) await new Promise<void>((r) => lane.queue.push(r));
  else lane.running++;
  try {
    return await job();
  } finally {
    const next = lane.queue.shift();
    if (next) next();
    else lane.running--;
  }
}

const cachePath = (id: string, size: FileSize, ext: string): string =>
  path.join(env.cacheDir, `stk_${id}_${size}.${ext}`);

function cachedFile(id: string, size: FileSize): StickerFile | null {
  for (const [ext, mime] of Object.entries(EXTENSIONS)) {
    const file = cachePath(id, size, ext);
    if (fs.existsSync(file)) return { path: file, mime };
  }
  return null;
}

async function download(account: string, doc: Api.Document, size: FileSize): Promise<Buffer> {
  const thumb = size === 'thumb' ? documentThumb(doc) : null;
  if (thumb instanceof Api.PhotoCachedSize) return Buffer.from(thumb.bytes);
  const clip =
    size === 'small'
      ? (doc.videoThumbs || []).find(
          (v): v is Api.VideoSize => v instanceof Api.VideoSize && v.type === 'v'
        )
      : undefined;
  const part = thumb || clip;
  const bytes = thumb
    ? thumb instanceof Api.PhotoSizeProgressive
      ? Math.max(...thumb.sizes)
      : thumb.size
    : clip?.size;
  const data = await clientOf(account).downloadFile(
    new Api.InputDocumentFileLocation({
      id: doc.id,
      accessHash: doc.accessHash,
      fileReference: doc.fileReference,
      thumbSize: part?.type || '',
    }),
    { dcId: doc.dcId, fileSize: bytes ? bigInt(bytes) : doc.size }
  );
  if (!Buffer.isBuffer(data) || data.length < 12) throw new Error('Telegram trả về tệp rỗng');
  return data;
}

const inflight = new Map<string, Promise<StickerFile>>();

export function stickerFile(account: string, ref: DocRef, size: FileSize): Promise<StickerFile> {
  if (!/^\d+$/.test(ref.id)) return Promise.reject(new Error('Thiếu mã tệp'));
  const cached = cachedFile(ref.id, size);
  if (cached) return Promise.resolve(cached);
  const key = `${ref.id}|${size}`;
  let job = inflight.get(key);
  if (!job) {
    job = inLane(account, async () => {
      const data = await withDoc(account, ref, (doc) => download(account, doc, size));
      const ext = sniffExtension(data);
      const file = cachePath(ref.id, size, ext);
      await fs.promises.writeFile(`${file}.tmp`, data);
      await fs.promises.rename(`${file}.tmp`, file);
      return { path: file, mime: EXTENSIONS[ext] };
    }).finally(() => inflight.delete(key));
    inflight.set(key, job);
  }
  return job;
}

/** Hình đại diện của bộ: hình đầu tiên trong bộ */
export async function packIcon(account: string, set: string): Promise<StickerFile> {
  const { documents } = await inLane(account, () => loadSet(account, set));
  const doc = documents.find((d): d is Api.Document => d instanceof Api.Document);
  if (!doc) throw new Error('Bộ này không có hình nào');
  return stickerFile(account, { id: String(doc.id), set }, documentThumb(doc) ? 'thumb' : 'full');
}

/* ---------- Thêm, bỏ ---------- */

export interface PackResult {
  account: string;
  nick: string;
  ok: boolean;
  error: string;
}

/** Thêm bộ theo tên chứ không theo mã, vì khóa trong mã có thể chỉ dùng được cho nick đã mở nó */
export async function addPack(accounts: string[], name: string): Promise<PackResult[]> {
  const out: PackResult[] = [];
  for (const [i, account] of accounts.entries()) {
    if (i > 0) await delay(INSTALL_GAP_MS);
    const nick = localVault.getById(account)?.nick || account;
    try {
      await clientOf(account).invoke(
        new Api.messages.InstallStickerSet({ stickerset: inputSet(name), archived: false })
      );
      forgetSets(account);
      out.push({ account, nick, ok: true, error: '' });
    } catch (err) {
      out.push({ account, nick, ok: false, error: explainStickerError(account, err).message });
    }
  }
  return out;
}

export async function removePack(account: string, name: string): Promise<void> {
  await clientOf(account).invoke(
    new Api.messages.UninstallStickerSet({ stickerset: inputSet(name) })
  );
  forgetSets(account);
}

export const faveSticker = (account: string, ref: DocRef, on: boolean): Promise<unknown> =>
  withDoc(account, ref, (doc) =>
    clientOf(account).invoke(new Api.messages.FaveSticker({ id: toInput(doc), unfave: !on }))
  );

export const saveGif = (account: string, ref: DocRef, on: boolean): Promise<unknown> =>
  withDoc(account, ref, (doc) =>
    clientOf(account).invoke(new Api.messages.SaveGif({ id: toInput(doc), unsave: !on }))
  );

/* ---------- Gửi ---------- */

export async function sendStickerOrGif(input: {
  account: string;
  chat: string;
  ref: DocRef;
  replyToMsgId: number | null;
  replyPreview: string | null;
}): Promise<{ sentMessages: Array<Record<string, unknown>> }> {
  const { account, chat, ref } = input;
  const client = clientOf(account);
  const peer = await accountManager.resolveInputPeer(client, chat);
  const sent = await withDoc(account, ref, (doc) =>
    client.sendFile(peer, { file: doc, replyTo: input.replyToMsgId || undefined })
  );
  if (!(sent instanceof Api.Message)) return { sentMessages: [] };

  const runtime = accountManager.getRuntime(account);
  const text = sent.message || '';
  const html = entitiesToTelegramHtml(text, sent.entities);
  const { media } = mediaField(sent.media);
  const mediaKind =
    media?.kind === 'sticker' ? 'sticker' : media?.kind === 'gif' ? 'video' : 'document';
  const createdAt = sent.date * 1000;
  void recordOutgoingMessagesToFirestore({
    accountId: account,
    chatId: chat,
    messageIds: [sent.id],
    text,
    html,
    mediaKinds: [mediaKind],
    medias: [media],
    replyToMsgId: input.replyToMsgId,
    replyPreview: input.replyPreview,
    createdAtMs: createdAt,
  }).catch(() => undefined);

  return {
    sentMessages: [
      {
        id: String(sent.id),
        telegramMsgId: sent.id,
        accountId: account,
        chatId: chat,
        senderId: runtime.telegramUserId || null,
        senderName: localVault.getById(account)?.nick || account,
        senderHasPhoto: Boolean(runtime.hasPhoto),
        isOutgoing: true,
        text,
        html,
        mediaKind,
        hasMedia: true,
        ...(media ? { media } : {}),
        replyToMsgId: input.replyToMsgId,
        replyPreview: input.replyPreview,
        triggerReason: 'outgoing',
        createdAt,
      },
    ],
  };
}
