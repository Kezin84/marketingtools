/** Cuộc gọi thoại hoặc video trong khung chat. Các nền tảng đổi về cùng dạng này để web vẽ giống nhau. */
export interface CallInfo {
  video: boolean;
  group?: boolean;
  /** Không có = nền tảng không cho biết cuộc gọi kết thúc ra sao */
  result?: 'answered' | 'missed' | 'declined';
  seconds?: number;
}

export function makeCall(c: {
  video?: unknown;
  group?: boolean;
  result?: CallInfo['result'];
  seconds?: unknown;
}): CallInfo {
  const seconds = Math.floor(Number(c.seconds));
  const talked = seconds > 0 && c.result !== 'missed' && c.result !== 'declined';
  const result = talked ? 'answered' : c.result;
  return {
    video: Boolean(c.video),
    ...(c.group ? { group: true } : {}),
    ...(result ? { result } : {}),
    ...(talked ? { seconds } : {}),
  };
}

/** Khách gọi và mình đã nghe máy thì không báo, không tính chưa đọc */
export const isHeard = (c: CallInfo | null | undefined, mine: boolean): boolean =>
  !mine && c?.result === 'answered';

const clock = (s: number): string => {
  const two = (n: number): string => String(n).padStart(2, '0');
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}:${two(s % 60)}` : `${Math.floor(m / 60)}:${two(m % 60)}:${two(s % 60)}`;
};

/** Một dòng chữ cho danh sách trò chuyện, thông báo, AI và web bản cũ */
export function callText(c: CallInfo, mine: boolean): string {
  const name = `${c.video ? '📹' : '📞'} Cuộc gọi ${c.group ? 'nhóm' : c.video ? 'video' : 'thoại'}`;
  if (c.result === 'missed' && !mine) return `${name} nhỡ`;
  const end =
    c.result === 'missed'
      ? ', không trả lời'
      : c.result === 'declined'
        ? ', đã từ chối'
        : c.seconds
          ? ` (${clock(c.seconds)})`
          : '';
  return `${name} ${mine ? 'đi' : 'đến'}${end}`;
}
