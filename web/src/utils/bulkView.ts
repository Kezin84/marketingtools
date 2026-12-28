import { CalendarClock, CheckCheck, Pause, Send, Square } from 'lucide-vue-next';
import type { BulkDmCampaignDoc } from '@/types';
import { formatDuration, type OutreachCampaign, type RecipientState } from '@/utils/outreachApi';
import { shortClock } from '@/utils/restTime';

/** Một đợt nhắn hàng loạt, nền tảng nào cũng đưa về dạng này để vẽ. */
export interface BulkRun {
  id: string;
  name: string;
  state: 'scheduled' | 'running' | 'paused' | 'completed' | 'stopped';
  /** Giờ hẹn gửi, 0 = không hẹn */
  startAt: number;
  createdAt: number;
  finishedAt: number;
  total: number;
  count: Record<RecipientState, number>;
  /** Khách đã nhắn lại, và còn bao nhiêu người mình chưa trả lời */
  replied: number;
  open: number;
  minSec: number;
  maxSec: number;
  /** Bao nhiêu nick gửi cùng lúc */
  lanes: number;
}
export interface BulkPerson {
  id: string;
  name: string;
  sub: string;
  state: RecipientState;
  note: string;
  /** Đường mở cuộc trò chuyện, telegram thì tự xử lý nên chỉ cần khác rỗng */
  chat: string;
  /** Gửi lại được riêng người này */
  again?: boolean;
  /** Nhận mẫu thứ mấy, tính từ 0, -1 = chưa gửi */
  variant: number;
  at: number;
  reply: string;
  replyAt: number;
  answered: '' | 'auto' | 'me';
}
export interface BulkRunNick {
  id: string;
  name: string;
  text: string;
  warn: boolean;
}

export const RUN_LOOK = {
  scheduled: { label: 'Đang hẹn giờ', icon: CalendarClock, tone: 'wait' },
  running: { label: 'Đang gửi', icon: Send, tone: 'good' },
  paused: { label: 'Đang tạm dừng', icon: Pause, tone: 'wait' },
  completed: { label: 'Đã xong', icon: CheckCheck, tone: 'mute' },
  stopped: { label: 'Đã dừng', icon: Square, tone: 'mute' },
} as const;
export const RUN_TONE = { good: 'bg-[#23784a]', wait: 'bg-[#8a5d10]', mute: 'bg-[#42525f]' };

export const isLive = (r: BulkRun): boolean => r.state !== 'completed' && r.state !== 'stopped';
export const doneOf = (r: BulkRun): number => r.count.sent + r.count.failed + r.count.skipped;
/** Số giây còn lại, tính theo khoảng nghỉ trung bình */
export const secondsLeft = (r: BulkRun): number =>
  (Math.max(0, r.total - doneOf(r)) * (r.minSec + r.maxSec)) / 2 / Math.max(1, r.lanes);
/** Một câu nói đợt này đang tới đâu */
export function runLine(r: BulkRun): string {
  if (r.state === 'scheduled') return `Sẽ gửi lúc ${shortClock(r.startAt)}`;
  if (r.state === 'running') {
    const left = secondsLeft(r);
    return left ? `Đang gửi, còn khoảng ${formatDuration(left)}` : 'Đang gửi';
  }
  if (r.state === 'paused') return `Đang tạm dừng, còn ${r.total - doneOf(r)} người chưa gửi`;
  const when = shortClock(r.finishedAt || r.createdAt);
  return r.state === 'stopped' ? `Đã dừng lúc ${when}` : `Gửi xong lúc ${when}`;
}

export function telegramRun(c: BulkDmCampaignDoc): BulkRun {
  const count: BulkRun['count'] = { waiting: 0, sending: 0, sent: 0, skipped: 0, failed: 0 };
  let [replied, open] = [0, 0];
  for (const r of c.recipients) {
    count[r.status === 'pending' ? 'waiting' : r.status]++;
    if (!r.replyAt) continue;
    replied++;
    if (r.answered !== 'me') open++;
  }
  return {
    id: c.id,
    name: c.name,
    state: c.status,
    startAt: c.startAt || 0,
    createdAt: c.createdAt,
    finishedAt: c.finishedAt || 0,
    total: c.recipients.length,
    count,
    replied,
    open,
    minSec: c.delayMinSec,
    maxSec: c.delayMaxSec,
    lanes: 1,
  };
}
export const chatRun = (c: OutreachCampaign): BulkRun => ({
  id: c.id,
  name: c.name,
  state: c.state === 'running' && (c.startAt || 0) > Date.now() ? 'scheduled' : c.state,
  startAt: c.startAt || 0,
  createdAt: c.createdAt,
  finishedAt: c.finishedAt,
  total: c.total,
  count: c.count,
  replied: c.replied || 0,
  open: c.open || 0,
  minSec: c.minSec,
  maxSec: c.maxSec,
  lanes: c.nicks.filter((n) => !n.stopped).length,
});
