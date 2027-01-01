/** Máy đang cầm là điện thoại, máy tính bảng */
export const isHandheld =
  /iPhone|iPad|Android/.test(navigator.userAgent) || navigator.maxTouchPoints > 1;

/** Lưu tệp về máy đang cầm. Điện thoại thì mở bảng chia sẻ để chọn lưu ở đâu. */
export async function saveFile(file: File, share = isHandheld): Promise<void> {
  if (share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Tên cho ảnh chụp màn hình, có ngày giờ để khỏi trùng */
export function shotName(): string {
  const d = new Date();
  const two = (n: number): string => String(n).padStart(2, '0');
  return `man-hinh-${two(d.getDate())}${two(d.getMonth() + 1)}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.png`;
}
