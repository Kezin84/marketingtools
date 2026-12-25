/**
 * Đoạn {câu 1|câu 2|câu 3} thì lúc gửi chỉ lấy một câu.
 * Worker có bản giống hệt ở worker/src/utils/spintax.ts, sửa thì sửa cả hai.
 */
interface SpinOptions {
  /** Nội dung có thẻ HTML: dấu | nằm trong thẻ không phải chỗ ngăn câu */
  html?: boolean;
  /** Chọn câu thứ mấy, bỏ trống = ngẫu nhiên */
  pick?: (options: string[]) => number;
}

const GROUP = /\{([^{}]*\|[^{}]*)\}/g;
const VARIABLE = /\{[a-z_]+\}/gi;
const TAG_OR_VARIABLE = /<[^<>]*>|\{[a-z_]+\}/gi;
const HELD = /\uE000(\d+)\uE001/g;
const MAX_DEPTH = 8;
const random = (options: string[]): number => Math.floor(Math.random() * options.length);

export function expandSpin(input: string, { html = false, pick = random }: SpinOptions = {}): string {
  const text = String(input || '');
  if (!text.includes('|')) return text;
  // Cất thẻ và biến như {ten} đi để chúng nằm được trong từng câu
  const held: string[] = [];
  let out = text.replace(html ? TAG_OR_VARIABLE : VARIABLE, (m) => `\uE000${held.push(m) - 1}\uE001`);
  for (let i = 0; i < MAX_DEPTH; i++) {
    const next = out.replace(GROUP, (_, group: string) => {
      const options = group
        .split('|')
        .map((o) => o.trim())
        .filter(Boolean);
      return options[pick(options)] || '';
    });
    if (next === out) break;
    out = next;
  }
  return out.replace(HELD, (_, i: string) => held[Number(i)] ?? '');
}

/** Bản dài nhất có thể gửi đi, để kiểm tra giới hạn độ dài */
export const longestSpin = (input: string, html = false): string =>
  expandSpin(input, {
    html,
    pick: (options) => {
      const size = options.map((o) => o.replace(HELD, '').length);
      return size.indexOf(Math.max(...size));
    },
  });
