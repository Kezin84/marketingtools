import type { ZaloPost, ZaloPostDetail } from '@/utils/zaloApi';
import { dayStart, doneMood, type CalendarCard } from '@/utils/postCalendar';
import type { PostRow, PostView } from '@/utils/postView';
import { postSnippet } from '@/utils/zaloPostText';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Bài còn chờ tới giờ (hoặc tạm dừng lúc chưa tới giờ) thì nằm ở lịch, đang đăng dở thì ở tab Đang đăng */
export const isPlanned = (p: ZaloPost): boolean => p.state !== 'done' && !p.inRound;
export const isLive = (p: ZaloPost): boolean => p.state !== 'done' && p.inRound;

export function zaloView(p: ZaloPost, nickName: (id: string) => string): PostView {
  const off = p.state === 'running' ? Object.entries(p.offline) : [];
  return {
    id: p.id,
    name: postSnippet(p),
    state: p.state === 'waiting' ? 'paused' : p.state,
    kind: p.repeat.kind === 'none' ? 'now' : 'repeat',
    locked: false,
    warn: [p.reason, ...off.map(([id, why]) => `${nickName(id)}: ${why}`)]
      .filter(Boolean)
      .join(' '),
    nextAt: p.nextAt,
    at: p.finishedAt || p.createdAt,
    accounts: p.accounts,
    count: p.count,
    minSec: p.minSec,
    maxSec: p.maxSec,
  };
}
export const zaloRows = (d: ZaloPostDetail): PostRow[] =>
  d.targets.map((t) => ({
    id: `${t.account}|${t.chat}`,
    name: t.name,
    account: t.account,
    chat: t.chat,
    state: t.state,
    error: t.error,
    at: t.at,
    plan: 0,
    open: true,
  }));

const REPEAT = (p: ZaloPost): string =>
  p.repeat.kind === 'hours'
    ? `Lặp mỗi ${p.repeat.hours} giờ`
    : p.repeat.kind === 'days'
      ? p.repeat.days.length === 7
        ? 'Lặp mỗi ngày'
        : 'Lặp theo thứ'
      : 'Đã hẹn';

/** Các lượt sắp tới của một bài trong khoảng [from, to), mỗi ngày nhiều lượt thì gộp một ô */
function planned(p: ZaloPost, from: number, to: number): CalendarCard[] {
  const { repeat } = p;
  const step = repeat.kind === 'hours' ? repeat.hours * HOUR : DAY;
  const by = new Map<number, CalendarCard>();
  for (let at = p.startAt; at < to; at += step) {
    if (at >= from && (repeat.kind !== 'days' || repeat.days.includes(new Date(at).getDay()))) {
      const day = dayStart(0, at);
      const card = by.get(day);
      if (card) {
        card.runs++;
        card.sub = `${card.runs} lần trong ngày`;
      } else {
        const paused = p.state === 'paused';
        by.set(day, {
          key: `z:${p.id}:${day}`,
          at,
          title: postSnippet(p),
          sub: p.count.total > 1 ? `${p.count.total} nơi` : p.names[0] || '1 nhóm',
          tone: paused ? 'paused' : repeat.kind === 'none' ? 'once' : 'repeat',
          state: paused ? 'Tạm dừng' : REPEAT(p),
          mood: paused || repeat.kind === 'none' ? 'dim' : 'wait',
          movable: !paused && repeat.kind === 'none',
          runs: 1,
          ref: p.id,
        });
      }
    }
    if (repeat.kind === 'none') break;
  }
  return [...by.values()];
}
export function zaloCards(posts: ZaloPost[], from: number, to: number): CalendarCard[] {
  return posts.flatMap((p): CalendarCard[] => {
    if (isPlanned(p)) return planned(p, from, to);
    const at = isLive(p) ? p.startAt : p.finishedAt;
    if (at < from || at >= to) return [];
    return [
      {
        key: `z:${p.id}`,
        at,
        title: postSnippet(p),
        sub: `${p.count.total} nơi`,
        ...(p.state === 'running'
          ? { state: 'Đang đăng', mood: 'main' as const }
          : p.state === 'paused'
            ? { state: 'Đang tạm dừng', mood: 'wait' as const }
            : doneMood(p.count.failed, p.count.sent)),
        tone: 'done',
        runs: 0,
        ref: p.id,
      },
    ];
  });
}
