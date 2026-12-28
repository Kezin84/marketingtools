import { expandSpin } from '@/utils/spintax';
import { extractPlainText } from '@/utils/telegramFormat';
import type { UploadedFile } from '@/utils/facebookApi';
import type { ZaloPost, ZaloRepeat } from '@/utils/zaloApi';
import type { MediaAttachment } from '@/types';

/** Chữ hiển thị cho bài đăng nhóm Zalo. */
const DAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

export const postSnippet = (p: ZaloPost): string =>
  extractPlainText(expandSpin(p.html, { html: true, pick: () => 0 }))
    .replace(/\{group_name\}/gi, 'tên nhóm')
    .replace(/\{date\}/gi, 'ngày hôm nay')
    .trim() || `${p.files.length} ảnh, tệp`;

export function repeatText(r: ZaloRepeat): string {
  if (r.kind === 'none') return '';
  if (r.kind === 'hours') return `Mỗi ${r.hours} giờ`;
  if (r.days.length === 7) return 'Mỗi ngày';
  // Thứ hai đứng đầu, Chủ nhật đứng cuối
  return [...r.days]
    .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
    .map((d) => DAYS[d])
    .join(', ');
}

export const toAttachment = (f: UploadedFile): MediaAttachment => ({
  id: f.filename,
  filename: f.filename,
  originalName: f.name,
  mimeType: f.mimeType,
  size: 0,
  kind: f.mimeType.startsWith('image/')
    ? 'photo'
    : f.mimeType.startsWith('video/')
      ? 'video'
      : 'document',
});
