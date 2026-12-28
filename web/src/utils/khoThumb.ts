import { buildUploadedMediaUrl, getAuthIdToken } from '@/config/firebase';
import type { MediaAttachment } from '@/types';
import { createLimiter } from '@/utils/outgoing';
import { readSavedFile, saveFile } from '@/utils/stickerCache';

/** Ảnh nhỏ của các mục trong kho, giữ trên trình duyệt này để khỏi tải lại ảnh gốc từ điện thoại. */
const SIDE = 200;
const TIMEOUT_MS = 30_000;
const slot = createLimiter(2);
const known = new Map<string, Promise<string>>();

function draw(source: CanvasImageSource, w: number, h: number): Promise<Blob> {
  const scale = Math.min(1, SIDE / Math.min(w, h));
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  });
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((done, fail) =>
    canvas.toBlob((b) => (b ? done(b) : fail(new Error('Không vẽ được'))), 'image/webp', 0.8)
  );
}

async function ofPhoto(url: string): Promise<Blob> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error('Không còn tệp này');
  const bitmap = await createImageBitmap(await res.blob());
  try {
    return await draw(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** Khung hình đầu của video */
function ofVideo(url: string): Promise<Blob> {
  const video = document.createElement('video');
  const shot = new Promise<Blob>((done, fail) => {
    window.setTimeout(fail, TIMEOUT_MS, new Error('Chờ lâu quá'));
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = () => fail(new Error('Không đọc được video'));
    video.onloadeddata = () => {
      video.currentTime = Math.min(0.1, (video.duration || 1) / 2);
    };
    video.onseeked = () => draw(video, video.videoWidth, video.videoHeight).then(done, fail);
    video.src = url;
  });
  return shot.finally(() => {
    video.onerror = null;
    video.removeAttribute('src');
    video.load();
  });
}

async function make(file: MediaAttachment): Promise<string> {
  const key = `kho:${file.filename}`;
  const saved = await readSavedFile(key);
  if (saved) return URL.createObjectURL(saved);
  const small = await slot(async () => {
    const url = buildUploadedMediaUrl(file.filename, await getAuthIdToken());
    return file.kind === 'video' ? ofVideo(url) : ofPhoto(url);
  });
  void saveFile(key, small);
  return URL.createObjectURL(small);
}

export function khoThumb(file: MediaAttachment): Promise<string> {
  let made = known.get(file.filename);
  if (!made) {
    made = make(file);
    known.set(file.filename, made);
    made.catch(() => known.delete(file.filename));
  }
  return made;
}
