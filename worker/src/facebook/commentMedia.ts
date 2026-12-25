import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PersonalAccountRecord } from './facebookPersonalStore';
import { resolveUpload, type UploadedFile } from './facebookService';
import { walk } from './personalComments';
import { commonParams, dig, errorOf, mutate, parseLines, send } from './personalWeb';

/** Ảnh, video và nhãn dán gắn vào bình luận của nick. Lấy từ mã nguồn trang web Facebook ngày 2026-12-25. */

const MAX_PHOTO_MB = 10;
const MAX_VIDEO_MB = 50;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_CHUNKS = 200;
const HOME = 'https://www.facebook.com';

type Payload = Record<string, unknown>;
const text = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

/** Facebook coi ảnh động GIF như video */
export const isVideoFile = (file: UploadedFile): boolean =>
  file.mimeType.startsWith('video/') || file.mimeType === 'image/gif';

export async function checkCommentFile(file: UploadedFile): Promise<void> {
  if (!/^(image|video)\//.test(file.mimeType))
    throw new Error('Bình luận chỉ kèm được ảnh hoặc video');
  await resolveUpload(file, isVideoFile(file) ? MAX_VIDEO_MB : MAX_PHOTO_MB);
}

/** Cookie của nick chỉ được gửi tới máy chủ của Facebook */
function facebookUrl(raw: string): string {
  const url = new URL(raw, HOME);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.facebook.com')) {
    throw new Error('Facebook trả về địa chỉ tải lên lạ');
  }
  return url.toString();
}

function withParams(rec: PersonalAccountRecord, url: string): string {
  const full = new URL(facebookUrl(url));
  for (const [k, v] of Object.entries(commonParams(rec))) full.searchParams.set(k, v);
  return full.toString();
}

function multipart(
  fields: Record<string, string>,
  file: { field: string; name: string; mime: string; data: Buffer }
): { body: Buffer; type: string } {
  const boundary = `----WebKitFormBoundary${crypto.randomBytes(12).toString('hex')}`;
  const head = Object.entries(fields)
    .map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    .join('');
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([
      Buffer.from(
        `${head}--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.mime}\r\n\r\n`
      ),
      file.data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

const safeName = (file: UploadedFile): string =>
  `file${path.extname(file.filename).replace(/[^.\w]/g, '')}`;

/** Cách tải của khung bình luận, trả về mã ảnh hoặc video */
async function uploadDirect(
  rec: PersonalAccountRecord,
  feedbackId: string,
  file: UploadedFile
): Promise<string> {
  const { path: source, mime } = await resolveUpload(
    file,
    isVideoFile(file) ? MAX_VIDEO_MB : MAX_PHOTO_MB
  );
  const { body, type } = multipart(
    { feedback_id: feedbackId, profile_id: rec.uid, source: '19', target_id: rec.uid },
    { field: 'file', name: safeName(file), mime, data: await fs.promises.readFile(source) }
  );
  const res = await send(rec, withParams(rec, '/ajax/ufi/upload/'), body, type, UPLOAD_TIMEOUT_MS);
  const lines = parseLines(res.body);
  const id = text(dig(lines[0], 'payload', 'fbid'));
  if (id && id !== '0') return id;
  throw new Error(errorOf(lines) || `Facebook trả mã ${res.status}`);
}

/** Tải video theo từng khúc như trình duyệt: xin cấu hình, mở lượt tải, gửi khúc, chốt */
async function uploadVideo(rec: PersonalAccountRecord, file: UploadedFile): Promise<string> {
  const { path: source, mime } = await resolveUpload(file, MAX_VIDEO_MB);
  const { size } = await fs.promises.stat(source);
  const call = async (url: string, fields: Payload, chunk?: Buffer): Promise<Payload> => {
    const values = Object.fromEntries(
      Object.entries(fields)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => [k, String(v)])
    );
    const target = withParams(rec, url);
    let res;
    if (chunk) {
      const form = multipart(values, {
        field: 'video_file_chunk',
        name: 'blob',
        mime,
        data: chunk,
      });
      res = await send(rec, target, form.body, form.type, UPLOAD_TIMEOUT_MS);
    } else {
      const body = new URLSearchParams({ ...values, ...commonParams(rec) }).toString();
      res = await send(rec, target, body, 'application/x-www-form-urlencoded', UPLOAD_TIMEOUT_MS);
    }
    const lines = parseLines(res.body);
    const payload = dig(lines[0], 'payload');
    if (payload && typeof payload === 'object') return payload as Payload;
    throw new Error(errorOf(lines) || `Facebook trả mã ${res.status}`);
  };

  const configs = dig(
    parseLines(
      (await send(rec, withParams(rec, '/video/in_comment_upload/'), '', '', UPLOAD_TIMEOUT_MS))
        .body
    )[0],
    'payload',
    'video_uploader'
  );
  const config = (Array.isArray(configs) ? configs[0] : undefined) as Payload | undefined;
  const uris = [config?.chunk_start_uri, config?.chunk_receive_uri, config?.chunk_post_uri].map(
    text
  );
  if (!config || uris.some((u) => !u)) throw new Error('Facebook không cho mở lượt tải video');
  const [startUri, receiveUri, postUri] = uris;
  const common: Payload = {
    source: config.source,
    target_id: config.target_id,
    waterfall_id: crypto.randomBytes(16).toString('hex'),
    composer_entry_point_ref: config.composer_entry_point_ref,
    composer_dialog_version: config.composer_dialog_version,
    has_file_been_replaced: false,
    supports_chunking: true,
    creator_product: file.mimeType === 'image/gif' ? 4 : 2,
  };

  const range = { partition_start_offset: 0, partition_end_offset: size };
  let step = await call(startUri, {
    ...common,
    ...range,
    file_size: size,
    file_extension: path.extname(file.filename).slice(1) || 'mp4',
    supports_file_api: true,
  });
  const videoId = text(step.video_id);
  if (!videoId) throw new Error('Facebook không cho mở lượt tải video');
  const handle = await fs.promises.open(source, 'r');
  try {
    let start = Number(step.start_offset) || 0;
    for (let i = 0; !step.skip_upload && start < size; i++) {
      const end = Math.min(Number(step.end_offset) || 0, size);
      if (end <= start || i >= MAX_CHUNKS) throw new Error('Tải video bị đứt giữa chừng');
      const chunk = Buffer.alloc(end - start);
      await handle.read(chunk, 0, chunk.length, start);
      step = await call(
        receiveUri,
        { ...common, ...range, video_id: videoId, start_offset: start, end_offset: end },
        chunk
      );
      const next = Number(step.start_offset);
      if (!(next > start)) throw new Error('Tải video bị đứt giữa chừng');
      start = next;
    }
  } finally {
    await handle.close();
  }
  await call(postUri, { ...common, video_id: videoId, video_container: 0 });
  return videoId;
}

/** Trả về mã để gắn vào bình luận */
export async function uploadCommentFile(
  rec: PersonalAccountRecord,
  feedbackId: string,
  file: UploadedFile
): Promise<string> {
  const video = isVideoFile(file);
  let first = '';
  if (video) {
    try {
      return await uploadVideo(rec, file);
    } catch (err) {
      first = (err as Error).message;
    }
  }
  try {
    return await uploadDirect(rec, feedbackId, file);
  } catch (err) {
    throw new Error(
      `Chưa tải được ${video ? 'video' : 'ảnh'} lên. ${first || (err as Error).message}`
    );
  }
}

export interface StickerPack {
  id: string;
  name: string;
  icon: string;
}
export interface Sticker {
  id: string;
  label: string;
  url: string;
}

const STICKER_SIZE = 120;
const imageUrl = (v: unknown): string => {
  const uri = text(dig(v, 'uri'));
  return /^https:\/\/[\w.-]+\.(fbcdn\.net|facebook\.com|cdninstagram\.com)\//.test(uri) ? uri : '';
};

async function query(
  rec: PersonalAccountRecord,
  name: string,
  docId: string,
  variables: Record<string, unknown>
): Promise<unknown[]> {
  const { lines, res } = await mutate(rec, name, docId, variables);
  if (!lines.some((l) => dig(l, 'data'))) {
    throw new Error(errorOf(lines) || `Facebook trả lời khác thường (mã ${res.status}).`);
  }
  return lines;
}

function readStickers(roots: unknown[]): Sticker[] {
  const found = new Map<string, Sticker>();
  walk(roots, (o) => {
    const id = text(o.id);
    const url = imageUrl(o.image) || imageUrl(o.animated_image);
    if (!/^\d+$/.test(id) || !url || found.has(id)) return;
    if (o.__typename !== undefined && o.__typename !== 'Sticker') return;
    found.set(id, { id, url, label: (text(o.label) || text(o.accessibility_label)).slice(0, 100) });
  });
  return [...found.values()];
}

/** Các bộ nhãn dán mà nick đang có */
export async function stickerPacks(rec: PersonalAccountRecord): Promise<StickerPack[]> {
  const roots = await query(rec, 'CometStickerPickerCardQuery', '28475074195489368', {
    feedbackID: null,
    scale: 1,
    stickerInterface: 'COMMENTS',
  });
  const packs = new Map<string, StickerPack>();
  walk(roots, (o) => {
    const id = text(o.id);
    const icon = imageUrl(o.thumbnail_image);
    if (/^\d+$/.test(id) && icon && !packs.has(id))
      packs.set(id, { id, name: text(o.name).slice(0, 80), icon });
  });
  return [...packs.values()];
}

export async function stickersOf(rec: PersonalAccountRecord, packId: string): Promise<Sticker[]> {
  if (!/^\d+$/.test(packId)) throw new Error('Bộ nhãn dán không hợp lệ');
  return readStickers(
    await query(rec, 'CometStickerPickerPackContentRootQuery', '25236323532672635', {
      packID: packId,
      scale: 1,
      stickerHeight: STICKER_SIZE,
      stickerWidth: STICKER_SIZE,
    })
  );
}

export async function searchStickers(
  rec: PersonalAccountRecord,
  words: string
): Promise<Sticker[]> {
  return readStickers(
    await query(rec, 'CometStickerPickerSearchResultsRootQuery', '24004987559125954', {
      scale: 1,
      search_query: words.trim().slice(0, 60),
      stickerInterface: 'COMMENTS',
      sticker_height: STICKER_SIZE,
      sticker_width: STICKER_SIZE,
    })
  );
}
