import { Bell, CalendarClock, Check, Pause, Repeat, Send, TriangleAlert } from 'lucide-vue-next';
import { formatDuration } from '@/utils/outreachApi';
import { shortClock } from '@/utils/restTime';

/** Một đợt đăng bài, nền tảng nào cũng đưa về dạng này để vẽ chung một màn. */
export interface PostView {
  id: string;
  name: string;
  state: 'running' | 'paused' | 'done';
  /** plan = đưa bài hẹn lên trước, repeat = một lượt của lịch lặp */
  kind: 'now' | 'plan' | 'repeat' | 'remind';
  /** Máy khác đang giữ, không tạm dừng được */
  locked: boolean;
  /** Bài đang chờ tới giờ: "Sẽ đăng lúc 20:00 ngày mai" */
  planned?: string;
  /** Câu nói thay cho "Đang đăng, còn khoảng…" */
  note?: string;
  /** Nhắc việc: vì sao dừng, nick nào đang tắt */
  warn: string;
  /** Lúc đăng nhóm kế tiếp, 0 = không rõ */
  nextAt: number;
  at: number;
  accounts: string[];
  count: { total: number; waiting: number; sent: number; failed: number };
  minSec: number;
  maxSec: number;
}
export interface PostRow {
  id: string;
  name: string;
  account: string;
  /** Mã nhóm, để lấy ảnh */
  chat: string;
  state: 'waiting' | 'sending' | 'sent' | 'failed';
  error: string;
  at: number;
  /** Giờ hẹn, 0 = đăng luôn */
  plan: number;
  /** Mở lại được bài hoặc nhóm này */
  open: boolean;
  /** Chữ của nút khi nơi này còn chờ mình làm gì đó */
  go?: string;
  /** Nói thêm về nơi này: "chờ quản trị nhóm duyệt" */
  note?: string;
  /** Không hiện nút thử lại (ví dụ mất kết nối chưa rõ đã gửi hay chưa) */
  noRetry?: boolean;
}

const POST_LOOK = {
  running: { icon: Send, tone: 'bg-[#23784a]' },
  paused: { icon: Pause, tone: 'bg-[#8a5d10]' },
  done: { icon: Check, tone: 'bg-[#42525f]' },
  failed: { icon: TriangleAlert, tone: 'bg-[#a03434]' },
  plan: { icon: CalendarClock, tone: 'bg-[#23784a]' },
  repeat: { icon: Repeat, tone: 'bg-[#23784a]' },
  remind: { icon: Bell, tone: 'bg-[#8a5d10]' },
} as const;
export function lookOf(p: PostView): (typeof POST_LOOK)[keyof typeof POST_LOOK] {
  if (p.state === 'done') return p.count.sent ? POST_LOOK.done : POST_LOOK.failed;
  if (p.planned && !p.planned.includes('tạm dừng'))
    return p.kind === 'now' ? POST_LOOK.plan : POST_LOOK[p.kind];
  if (p.state === 'paused') return POST_LOOK.paused;
  return p.kind === 'now' ? POST_LOOK.running : POST_LOOK[p.kind];
}

const did = (p: PostView): string => (p.kind === 'plan' ? 'Hẹn' : 'Đăng');
/** Một câu nói đợt này đang tới đâu */
export function postLine(p: PostView, now: number): string {
  if (p.planned || p.note) return p.planned || p.note!;
  if (p.state === 'done') return `${did(p)} xong lúc ${shortClock(p.at)}`;
  if (p.state === 'paused') return `Đang tạm dừng, còn ${p.count.waiting} nhóm chưa đăng`;
  const lane = Math.ceil(p.count.waiting / Math.max(1, p.accounts.length));
  const left = p.kind === 'plan' ? lane : (lane * (p.minSec + p.maxSec)) / 2;
  const act = p.kind === 'plan' ? 'Đang đưa bài hẹn lên Telegram' : 'Đang đăng';
  const wait = Math.ceil((p.nextAt - now) / 1000);
  if (wait > 90) return `${act}, nghỉ tới ${shortClock(p.nextAt)}`;
  return left >= 60 ? `${act}, còn khoảng ${formatDuration(left)}` : act;
}
/** Nick phải tự bấm Đăng thì không phải là chờ tới lượt */
export const waitingName = (p: PostView): string =>
  p.kind === 'remind' ? 'Chờ bạn đăng' : 'Chưa tới lượt';
export type PostTab = 'new' | 'plan' | 'live' | 'done';

/** Đổi chữ trên PostRunScreen cho trang khác (ví dụ Bình luận dạo), bỏ trống thì giữ như Đăng bài */
export interface PostRunLabels {
  sent?: string;
  sending?: string;
  resume?: string;
  retry?: string;
  retryAll?: (n: number) => string;
  stop?: string;
  copy?: string;
  aside?: string;
  panelPost?: string;
  viewPost?: string;
  unit?: string;
  search?: string;
  empty?: string;
}
