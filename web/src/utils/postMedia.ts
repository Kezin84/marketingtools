export const MAX_PHOTOS = 10;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

/** Lọc tệp kèm bài đăng: nhiều ảnh hoặc một video. Báo lỗi qua onError, trả về phần dùng được. */
export function pickPostMedia(
  files: File[],
  current: Array<{ mimeType: string }>,
  onError: (message: string) => void
): File[] {
  const isVideo = (type: string) => type.startsWith('video/');
  const media = files.filter((f) => /^(image|video)\//.test(f.type));
  if (media.length < files.length) onError('Bài đăng chỉ kèm được ảnh hoặc video');
  const ok = media.filter((f) => f.size <= (isVideo(f.type) ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES));
  if (ok.length < media.length) onError('Ảnh tối đa 10 MB, video tối đa 50 MB');
  if (ok.length === 0) return [];
  const types = [...current.map((f) => f.mimeType), ...ok.map((f) => f.type)];
  const videos = types.filter(isVideo).length;
  if (videos > 1 || (videos === 1 && types.length > 1)) {
    onError('Mỗi bài chỉ kèm một video, hoặc nhiều ảnh');
    return [];
  }
  if (types.length > MAX_PHOTOS) {
    onError(`Mỗi bài tối đa ${MAX_PHOTOS} ảnh`);
    return [];
  }
  return ok;
}
