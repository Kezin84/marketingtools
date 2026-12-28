import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import type { MediaAttachment } from '../types';

const MAX_FILE_MB = 25;
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
};
const NAMES = { image: 'anh', video: 'video', audio: 'ghi-am', file: 'tep' };

export interface RemoteFile {
  url: URL;
  kind: keyof typeof NAMES;
  name?: string;
  /** Nơi giữ tệp, để ghi trong câu báo lỗi */
  from: string;
  /** Không đi theo khi máy chủ chuyển sang địa chỉ khác */
  noRedirect?: boolean;
}

function mimeOf(kind: RemoteFile['kind'], type: string): string {
  if (kind === 'video') return 'video/mp4';
  if (kind === 'image') return type.startsWith('image/') ? type : 'image/jpeg';
  if (kind === 'audio') return type.startsWith('audio/') ? type : 'audio/aac';
  return 'application/octet-stream';
}

/** Tải tệp của một tin nhắn về thư mục tải lên, để gửi lại hoặc cất vào Kho nội dung. */
export async function keepRemoteFile(file: RemoteFile): Promise<MediaAttachment> {
  const res = await fetch(file.url, {
    signal: AbortSignal.timeout(90_000),
    redirect: file.noRedirect ? 'error' : 'follow',
  }).catch(() => null);
  if (!res?.ok) throw new Error(`Không tải được tệp của tin này, có thể ${file.from} đã xóa`);
  const max = MAX_FILE_MB * 1024 * 1024;
  const tooBig = `Chỉ lấy được tệp tối đa ${MAX_FILE_MB} MB`;
  if (Number(res.headers.get('content-length')) > max) throw new Error(tooBig);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > max) throw new Error(tooBig);
  const mimeType = mimeOf(file.kind, (res.headers.get('content-type') || '').split(';')[0]);
  const ext =
    EXTENSIONS[mimeType] ||
    path
      .extname(file.name || '')
      .replace(/[^\w.]/g, '')
      .slice(0, 12);
  const id = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const filename = `${id}${ext}`;
  await fs.promises.writeFile(path.join(env.uploadsDir, filename), data);
  return {
    id,
    filename,
    originalName: file.name || `${NAMES[file.kind]}${ext}`,
    mimeType,
    size: data.length,
    kind: file.kind === 'image' ? 'photo' : file.kind === 'video' ? 'video' : 'document',
    spoiler: false,
  };
}
