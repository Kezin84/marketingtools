import { MessageCircle, Share2, ThumbsUp, Users } from 'lucide-vue-next';
import type { Component } from 'vue';
import { timeAgo } from '@/utils/clock';
import { foldText } from '@/utils/listChips';
import type { FoundPerson, InviteState, PeopleScan, PersonFrom } from '@/utils/peopleApi';

export const FROM_ICONS: Record<PersonFrom, { icon: Component; color: string }> = {
  comment: { icon: MessageCircle, color: 'text-(--chat-tick)' },
  reaction: { icon: ThumbsUp, color: 'text-(--chat-tick)' },
  share: { icon: Share2, color: 'text-[#7ee0a0]' },
  member: { icon: Users, color: 'text-[#93a3b4]' },
};
const REACTIONS: Record<string, string> = {
  LIKE: 'Thả thích',
  LOVE: 'Thả tim',
  CARE: 'Thả thương thương',
  SUPPORT: 'Thả thương thương',
  HAHA: 'Thả haha',
  WOW: 'Thả ngạc nhiên',
  SAD: 'Thả buồn',
  SORRY: 'Thả buồn',
  ANGER: 'Thả phẫn nộ',
  ANGRY: 'Thả phẫn nộ',
};
export function personLine(p: FoundPerson): string {
  if (p.text) return p.text;
  if (p.from.includes('comment')) return 'Bình luận ảnh hoặc nhãn dán';
  if (p.from.includes('share')) return 'Chia sẻ bài viết';
  if (p.from.includes('reaction')) return REACTIONS[p.reaction] || 'Thả cảm xúc';
  return p.admin ? 'Quản trị viên nhóm' : 'Thành viên nhóm';
}

type Tone = 'mute' | 'main' | 'good' | 'wait' | 'bad';
export const BADGE: Record<Tone, string> = {
  mute: 'bg-white/8 text-[#b7c4d1]',
  main: 'bg-(--chat-main)/30 text-(--chat-tick)',
  good: 'bg-[#1d4a35] text-[#7ee0a0]',
  wait: 'bg-[#4a3a17] text-[#ffc857]',
  bad: 'bg-[#4d2828] text-[#ffb4a8]',
};
const STATE: Record<InviteState, { label: string; tone: Tone }> = {
  waiting: { label: 'Đang chờ mời', tone: 'main' },
  sending: { label: 'Đang mời', tone: 'main' },
  sent: { label: 'Đã mời', tone: 'wait' },
  friend: { label: 'Đã là bạn', tone: 'good' },
  skipped: { label: 'Đã bỏ qua', tone: 'mute' },
  failed: { label: 'Mời bị lỗi', tone: 'bad' },
};
export function personBadge(
  p: FoundPerson,
  state: InviteState | undefined
): { label: string; tone: Tone } {
  if (state) return STATE[state];
  if (p.relation === 'friends') return STATE.friend;
  if (p.relation === 'sent') return STATE.sent;
  if (p.relation === 'incoming') return { label: 'Đang mời bạn', tone: 'good' };
  if (p.relation === 'no') return { label: 'Không nhận lời mời', tone: 'mute' };
  if (p.admin) return { label: 'Quản trị viên', tone: 'mute' };
  return { label: 'Chưa mời', tone: 'mute' };
}

const EDGE = '(?<![\\p{L}\\p{N}])';
const END = '(?![\\p{L}\\p{N}])';
const safe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Bình luận có một trong các từ này không. Khách hay gõ không dấu nên "giá" cũng khớp "gia",
 * nhưng không khớp "già".
 */
export function hasWord(words: string[]): (text: string) => boolean {
  if (!words.length) return () => true;
  const all = [
    ...new Set(words.flatMap((w) => [w.toLowerCase().normalize('NFC'), foldText(w)])),
  ].map(safe);
  const re = new RegExp(`${EDGE}(?:${all.join('|')})${END}`, 'u');
  return (text) => re.test(text.toLowerCase().normalize('NFC'));
}

const people = (n: number): string => `${n.toLocaleString('vi-VN')} người`;
export function scanLine(s: PeopleScan): { text: string; tone: 'dim' | 'wait' | 'bad' } {
  if (s.state === 'waiting') {
    return s.offline
      ? { text: s.offline, tone: 'wait' }
      : { text: 'Đang chờ tới lượt', tone: 'dim' };
  }
  if (s.state === 'running') return { text: `Đang quét, được ${people(s.count)}`, tone: 'dim' };
  if (s.state === 'failed' && !s.count) return { text: s.error, tone: 'bad' };
  const at = timeAgo(s.finishedAt || s.createdAt).toLowerCase();
  if (s.state === 'stopped')
    return { text: `Dừng giữa chừng, được ${people(s.count)}`, tone: 'wait' };
  return { text: `${people(s.count)}, ${at}`, tone: 'dim' };
}
/** 0 tới 100, null = không đoán được còn bao lâu */
export function scanProgress(s: PeopleScan): number | null {
  if (s.state !== 'running') return null;
  const total = s.sources.length;
  const done = s.sources.filter((x) => x.done).length;
  if (s.kind === 'group')
    return Math.max((done / total) * 100, (s.count / (s.limit * total)) * 100);
  return total > 1 ? (done / total) * 100 : null;
}
