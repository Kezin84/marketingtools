const SMALL_ENOUGH = 1024 * 1024;
const MAX_SIDE = 2560;
const QUALITY = 0.86;

/** Ảnh nền trong suốt đổi sang JPG sẽ mất nền */
function seeThrough(bitmap: ImageBitmap): boolean {
  const canvas = Object.assign(document.createElement('canvas'), { width: 48, height: 48 });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return true;
  ctx.drawImage(bitmap, 0, 0, 48, 48);
  const { data } = ctx.getImageData(0, 0, 48, 48);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

export const canShrink = (file: File): boolean =>
  /^image\/(jpeg|png|webp)$/.test(file.type) && file.size > SMALL_ENOUGH;

/** Thu nhỏ ảnh nặng trước khi gửi. Không lợi hoặc không đọc được thì trả về đúng ảnh cũ. */
export async function shrinkPhoto(file: File): Promise<File> {
  if (!canShrink(file)) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  try {
    if (file.type !== 'image/jpeg' && seeThrough(bitmap)) return file;
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = Object.assign(document.createElement('canvas'), {
      width: Math.round(bitmap.width * scale),
      height: Math.round(bitmap.height * scale),
    });
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, 'image/jpeg', QUALITY)
    );
    if (!blob || blob.size > file.size * 0.8) return file;
    return new File([blob], `${file.name.replace(/\.\w+$/, '')}.jpg`, { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}
