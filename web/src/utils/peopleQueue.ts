import { isOpen } from '@/stores/people';
import type { InviteQueue } from '@/utils/peopleApi';
import { clockOf, inviteTimes, inviteWhen } from '@/utils/peoplePlan';

/** Một dòng nói hàng chờ của nick đang thế nào */
export function queueLine(q: InviteQueue): { text: string; tone: 'dim' | 'wait' | 'bad' } {
  if (q.paused && q.pauseReason) return { text: `Tự dừng. ${q.pauseReason}`, tone: 'bad' };
  const waiting = q.items.filter(isOpen).length;
  if (!waiting) return { text: 'Chưa có ai chờ mời', tone: 'dim' };
  if (q.paused) return { text: `Đang tạm dừng, chờ ${waiting} người`, tone: 'wait' };
  if (q.offline) return { text: q.offline, tone: 'wait' };
  if (q.items.some((i) => i.state === 'sending')) return { text: 'Đang mời', tone: 'dim' };
  const next = inviteTimes(q, 1)[0]!;
  if (q.limitNow && q.today >= q.limitNow) {
    return { text: `Đủ số hôm nay, mai ${clockOf(q.from)} mời tiếp`, tone: 'dim' };
  }
  const when = inviteWhen(next, true);
  return { text: when === 'Sắp mời' ? when : `Mời tiếp ${when.toLowerCase()}`, tone: 'dim' };
}
