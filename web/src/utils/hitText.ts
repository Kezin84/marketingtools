import { ref } from 'vue';

const MEDIA: Record<string, string> = {
  photo: 'Ảnh',
  video: 'Video',
  gif: 'GIF',
  sticker: 'Nhãn dán',
  voice: 'Tin thoại',
  audio: 'Âm thanh',
  round: 'Video tròn',
  document: 'Tệp',
  file: 'Tệp',
  poll: 'Bình chọn',
};
export const mediaName = (kind?: string | null): string => (kind ? MEDIA[kind] || 'Tệp' : '');

/** Cắt câu thành từng khúc, khúc nào là từ khoá thì `hit` */
export function markWords(text: string, words: string[]): Array<{ text: string; hit: boolean }> {
  const list = [...new Set(words.filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!text || !list.length) return [{ text, hit: false }];
  return text
    .split(new RegExp(`(${list.join('|')})`, 'gi'))
    .map((part, i) => ({ text: part, hit: i % 2 === 1 }))
    .filter((p) => p.text);
}

/** Tin nào đã nhắn khách từ trang này, nhớ trên máy đang dùng */
const KEY = 'sonai.monitor.sent';
function load(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}
export const sentHits = ref<string[]>(load());
export function rememberSent(id: string): void {
  sentHits.value = [id, ...sentHits.value.filter((x) => x !== id)].slice(0, 1000);
  try {
    localStorage.setItem(KEY, JSON.stringify(sentHits.value));
  } catch {
    // Máy chặn lưu thì chỉ nhớ tới khi tải lại trang
  }
}
