import { ref } from 'vue';
import type { ConversationDoc, KeywordHitDoc } from '@/types';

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

/** Tin nào đã trả lời từ trang này, nhớ trên máy đang dùng */
export interface SentHit {
  id: string;
  /** Câu đã gửi */
  text: string;
  at: number;
  /** Cuộc trò chuyện riêng đã nhắn vào, trống là trả lời trong nhóm */
  conv: string;
}
const KEY = 'sonai.monitor.sent';
function load(): SentHit[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(list)) return [];
    // Bản trước chỉ lưu mã tin
    return list
      .map((x: string | Partial<SentHit> | null) =>
        typeof x === 'string'
          ? { id: x, text: '', at: 0, conv: '' }
          : {
              id: String(x?.id || ''),
              text: String(x?.text || ''),
              at: Number(x?.at || 0),
              conv: String(x?.conv || ''),
            }
      )
      .filter((x) => x.id);
  } catch {
    return [];
  }
}
export const sentHits = ref<SentHit[]>(load());
export function rememberSent(hit: SentHit): void {
  sentHits.value = [hit, ...sentHits.value.filter((x) => x.id !== hit.id)].slice(0, 1000);
  try {
    localStorage.setItem(KEY, JSON.stringify(sentHits.value));
  } catch {
    // Máy chặn lưu thì chỉ nhớ tới khi tải lại trang
  }
}

/** Đã nhắn khách của tin này chưa, khách có trả lời không */
export interface HitState {
  kind: 'new' | 'sent' | 'back';
  label: string;
  text: string;
  /** Cuộc trò chuyện riêng với khách, mở được bằng cách bấm vào dòng này */
  conv: string;
}
export function hitState(
  hit: KeywordHitDoc,
  sent: SentHit | undefined,
  convOf: (id: string) => ConversationDoc | undefined
): HitState {
  const conv = sent?.conv || (hit.senderId ? `${hit.accountId}__${hit.senderId}` : '');
  const chat = conv ? convOf(conv) : undefined;
  const since = Math.max(sent?.conv ? sent.at : 0, hit.createdAt);
  if (chat && !chat.lastMessageOut && chat.lastMessageAt > since) {
    const label = sent?.conv ? 'Khách trả lời' : 'Khách nhắn riêng';
    return { kind: 'back', label, text: chat.lastMessageText || '', conv };
  }
  if (sent) {
    const label = sent.conv || !sent.at ? 'Đã nhắn' : 'Đã trả lời trong nhóm';
    return { kind: 'sent', label, text: sent.text, conv: sent.conv };
  }
  // Nhắn từ ứng dụng Telegram hoặc trang tin nhắn thì cũng tính
  if (chat?.lastMessageOut && chat.lastMessageAt > hit.createdAt) {
    return { kind: 'sent', label: 'Đã nhắn', text: chat.lastMessageText || '', conv };
  }
  return { kind: 'new', label: '', text: '', conv: '' };
}
