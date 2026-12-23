import type { StoryKind } from '@/utils/facebookApi';
import type { DraftFile } from '@/utils/postExtras';

/** seconds rỗng = trình duyệt không đọc được video, để Facebook tự kiểm tra */
export type StoryFile = DraftFile & { seconds?: number; width?: number; height?: number };

export const MAX_STORY_FILES = 10;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export const isVideoType = (type: string): boolean => type.startsWith('video/');

/** Lọc tệp cho story (nhiều ảnh, video) hoặc reel (một video) */
export function pickStoryMedia(
  files: File[],
  kind: StoryKind,
  current: number,
  onError: (message: string) => void
): File[] {
  const media = files.filter((f) => (kind === 'reel' ? isVideoType(f.type) : /^(image|video)\//.test(f.type)));
  if (media.length < files.length) {
    onError(kind === 'reel' ? 'Reel chỉ nhận video' : 'Story chỉ nhận ảnh hoặc video');
  }
  const ok = media.filter((f) => f.size <= (isVideoType(f.type) ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES));
  if (ok.length < media.length) onError('Ảnh tối đa 10 MB, video tối đa 50 MB');
  const room = kind === 'reel' ? 1 : MAX_STORY_FILES - current;
  if (ok.length > room) {
    onError(kind === 'reel' ? 'Mỗi reel chỉ có một video' : `Mỗi lượt tối đa ${MAX_STORY_FILES} tin`);
  }
  return ok.slice(0, Math.max(0, room));
}

/** Facebook không ghi là nhận WebP, AVIF cho story nên đổi sang JPG */
export async function toStoryImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || /\/(jpeg|png|gif|bmp|tiff)$/.test(file.type)) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(`Không đọc được ảnh ${file.name}`);
  const canvas = Object.assign(document.createElement('canvas'), {
    width: bitmap.width,
    height: bitmap.height,
  });
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
  }
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
  if (!blob) throw new Error(`Không đổi được ảnh ${file.name} sang JPG`);
  return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
}

export function measureVideo(
  file: File
): Promise<Pick<StoryFile, 'seconds' | 'width' | 'height'>> {
  if (!isVideoType(file.type)) return Promise.resolve({});
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const src = URL.createObjectURL(file);
    const finish = (known: boolean) => {
      window.clearTimeout(timer);
      const { duration, videoWidth, videoHeight } = video;
      URL.revokeObjectURL(src);
      resolve(
        known && Number.isFinite(duration) && videoWidth
          ? { seconds: duration, width: videoWidth, height: videoHeight }
          : {}
      );
    };
    const timer = window.setTimeout(() => finish(false), 8_000);
    video.onloadedmetadata = () => finish(true);
    video.onerror = () => finish(false);
    video.preload = 'metadata';
    video.src = src;
  });
}

/** Giới hạn của API Facebook, chỉ áp cho Trang. Rỗng = dùng được. */
export function storyFileProblem(f: StoryFile, kind: StoryKind): string {
  if (!isVideoType(f.mimeType) || f.seconds === undefined) return '';
  const { seconds, width = 0, height = 0 } = f;
  if (kind === 'story') return seconds > 60.5 ? 'Video story của Trang tối đa 60 giây.' : '';
  if (seconds < 3 || seconds > 90.5) return 'Reel của Trang phải dài từ 3 tới 90 giây.';
  if (Math.min(width, height) < 540 || Math.max(width, height) < 960) {
    return `Video nhỏ quá (${width} x ${height}). Reel của Trang cần ít nhất 540 x 960.`;
  }
  const ratio = width / height;
  if (ratio < 0.55 || ratio > 1.8) return 'Khung hình reel phải từ 16:9 (ngang) tới 9:16 (dọc).';
  return '';
}
