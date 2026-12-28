import { expandSpin } from '@/utils/spintax';
import { extractPlainText } from '@/utils/telegramFormat';
import { formatDateTimeVN } from '@/utils/time';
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

/** Bài lặp lại đang chờ thì số đã gửi là của lượt trước */
export function postCount(p: ZaloPost): string {
  const ratio = `${p.count.sent}/${p.count.total} nhóm`;
  if (p.inRound || p.state === 'done') return ratio;
  return p.rounds ? `Lượt trước ${ratio}` : `${p.count.total} nhóm`;
}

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

export function postStatus(p: ZaloPost, now: number, nickName: (id: string) => string): string {
  if (p.state === 'waiting') return `Gửi lúc ${formatDateTimeVN(p.startAt)}`;
  if (p.state === 'done') return `Xong lúc ${formatDateTimeVN(p.finishedAt)}`;
  if (p.state === 'paused')
    return p.reason || (p.inRound ? 'Đang tạm dừng giữa chừng' : 'Tới giờ cũng không gửi');
  const offline = Object.entries(p.offline)[0];
  if (offline) return `${nickName(offline[0])}: ${offline[1]}`;
  const left = Math.ceil((p.nextAt - now) / 1000);
  if (left <= 0) return 'Đang gửi';
  return `Nhóm kế tiếp sau ${left < 90 ? `${left} giây` : `${Math.round(left / 60)} phút`}`;
}
export const postAlarming = (p: ZaloPost): boolean =>
  Boolean(p.reason) || (p.state === 'running' && Object.keys(p.offline).length > 0);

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
