import { CheckCheck, Pause, Send, Square } from 'lucide-vue-next';
import type { BulkDmCampaignDoc } from '@/types';
import type { OutreachCampaign, RecipientState } from '@/utils/outreachApi';

/** Một đợt nhắn hàng loạt, nền tảng nào cũng đưa về dạng này để vẽ. */
export interface BulkRun {
  id: string;
  name: string;
  state: 'running' | 'paused' | 'completed' | 'stopped';
  createdAt: number;
  total: number;
  count: Record<RecipientState, number>;
  minSec: number;
  maxSec: number;
  nickCount: number;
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
}

export const RUN_LOOK = {
  running: { label: 'Đang gửi', icon: Send, tone: 'good' },
  paused: { label: 'Đang tạm dừng', icon: Pause, tone: 'wait' },
  completed: { label: 'Đã xong', icon: CheckCheck, tone: 'mute' },
  stopped: { label: 'Đã dừng', icon: Square, tone: 'mute' },
} as const;

export const doneOf = (r: BulkRun): number => r.count.sent + r.count.failed + r.count.skipped;
/** Số giây còn lại, tính theo khoảng nghỉ trung bình */
export const secondsLeft = (r: BulkRun): number =>
  (Math.max(0, r.total - doneOf(r)) * (r.minSec + r.maxSec)) / 2 / Math.max(1, r.nickCount);

export function telegramRun(c: BulkDmCampaignDoc): BulkRun {
  const count: BulkRun['count'] = { waiting: 0, sending: 0, sent: 0, skipped: 0, failed: 0 };
  for (const r of c.recipients) count[r.status === 'pending' ? 'waiting' : r.status]++;
  return {
    id: c.id,
    name: c.name,
    state: c.status,
    createdAt: c.createdAt,
    total: c.recipients.length,
    count,
    minSec: c.delayMinSec,
    maxSec: c.delayMaxSec,
    nickCount: c.accountIds.length,
  };
}
export const chatRun = (c: OutreachCampaign): BulkRun => ({
  id: c.id,
  name: c.name,
  state: c.state,
  createdAt: c.createdAt,
  total: c.total,
  count: c.count,
  minSec: c.minSec,
  maxSec: c.maxSec,
  nickCount: c.nicks.length,
});
