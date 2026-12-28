import { formatDuration } from '@/utils/outreachApi';

/** Chia mấy bài vào mấy nhóm Facebook: lượt nào, bằng nick nào, bài thứ mấy, vào nhóm nào. */
export type GroupMode = 'each' | 'split' | 'cross' | 'wall';
export const GROUP_MODES: Array<{ id: GroupMode; name: string; sub: string }> = [
  { id: 'each', name: 'Lần lượt', sub: 'Nhóm nào cũng nhận đủ các bài' },
  {
    id: 'split',
    name: 'Song song',
    sub: 'Nhóm 1 bài 1, nhóm 2 bài 2, hết thì quay lại bài 1',
  },
  { id: 'cross', name: 'Chéo', sub: 'Bài 1 vào nhóm 1, đăng kèm luôn 9 nhóm kế tiếp' },
  { id: 'wall', name: 'Tường rồi share', sub: 'Đăng lên tường trước, rồi share bài đó vào nhóm' },
];
export const MAX_POSTS = 10;
/** Facebook cho đăng kèm tối đa chừng này nhóm trong một lần */
export const CROSS = 10;
/** Khớp với điện thoại, xem worker facebook/groupRuns.ts */
export const MAX_JOBS = 2_000;
/** Mỗi bài một màu, để nhìn danh sách là biết nhóm nào nhận bài nào */
export const POST_COLORS = [
  '#5aa9f0',
  '#f0b64a',
  '#5fd38a',
  '#f08c7a',
  '#b79bf2',
  '#5fd0cf',
  '#ef8fc0',
  '#c3cf5a',
  '#e0a070',
  '#a9b8c6',
];

export interface PlanActor {
  key: string;
  /** Mã các nhóm, theo thứ tự đăng */
  groups: string[];
}
export interface PlanJob {
  actor: string;
  post: number;
  kind: 'wall' | 'group' | 'share';
  groups: string[];
}

export function planJobs(mode: GroupMode, posts: number, actors: PlanActor[]): PlanJob[] {
  if (!posts) return [];
  const all = Array.from({ length: posts }, (_, i) => i);
  /** Đếm chung mọi nick, để bài được chia đều */
  let turn = 0;
  return actors
    .filter((a) => a.groups.length)
    .flatMap(({ key: actor, groups }): PlanJob[] => {
      if (mode === 'each')
        // Hết một lượt nhóm mới tới bài sau, để một nhóm không nhận liền mấy bài
        return all.flatMap((post) =>
          groups.map((g) => ({ actor, post, kind: 'group' as const, groups: [g] }))
        );
      if (mode === 'cross')
        return Array.from({ length: Math.ceil(groups.length / CROSS) }, (_, i) => ({
          actor,
          post: turn++ % posts,
          kind: 'group' as const,
          groups: groups.slice(i * CROSS, (i + 1) * CROSS),
        }));
      const kind = mode === 'wall' ? 'share' : 'group';
      const each = groups.map((g): PlanJob => ({ actor, post: turn++ % posts, kind, groups: [g] }));
      if (mode === 'split') return each;
      const used = all.filter((p) => each.some((j) => j.post === p));
      return [...used.map((post) => ({ actor, post, kind: 'wall' as const, groups: [] })), ...each];
    });
}

/** Tự đăng thì mất bao lâu: các nick chạy cùng lúc, hết phần trong ngày thì chờ hôm sau */
export function planTime(jobs: PlanJob[], minMin: number, maxMin: number, perDay: number): string {
  const times = [...new Set(jobs.map((j) => j.actor))].map((actor) => {
    const mine = jobs.filter((j) => j.actor === actor);
    const places = mine.reduce((n, j) => n + (j.groups.length || 1), 0);
    return {
      days: Math.ceil(places / Math.max(1, perDay)),
      minutes: ((mine.length - 1) * (minMin + maxMin)) / 2,
    };
  });
  const days = Math.max(0, ...times.map((t) => t.days));
  const minutes = Math.max(0, ...times.map((t) => t.minutes));
  if (days > 1) return `${Math.max(days, Math.ceil(minutes / 1440))} ngày`;
  return minutes ? formatDuration(minutes * 60) : 'vài phút';
}
