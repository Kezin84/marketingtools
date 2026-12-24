/** Xếp thứ tự đăng: bài nào, vào nhóm nào, bằng acc nào. */
export type ShareMode = 'sequence' | 'alternate' | 'cross' | 'rotate' | 'random';

export const SHARE_MODES: Array<{ id: ShareMode; name: string; hint: string }> = [
  { id: 'sequence', name: 'Lần lượt', hint: 'Đăng xong hết nhóm của acc này rồi mới tới acc sau' },
  { id: 'alternate', name: 'Xen kẽ acc', hint: 'Các acc thay phiên nhau đăng, số nhóm chia đều' },
  { id: 'cross', name: 'Đăng chéo', hint: 'Acc này đăng bài của acc kia, không đăng bài của chính mình' },
  { id: 'rotate', name: 'Xoay bài', hint: 'Mỗi nhóm chỉ nhận một bài, nhóm sau nhận bài khác' },
  { id: 'random', name: 'Ngẫu nhiên', hint: 'Trộn thứ tự nhóm, bài và acc' },
];

export interface PlanPost {
  id: string;
  /** Tên acc có bài, dùng cho đăng chéo */
  owner: string;
}
export interface PlanGroup {
  id: string;
  /** Tên các acc đăng được vào nhóm, theo thứ tự ưu tiên */
  identities: string[];
  /** Nhóm giới hạn số ngày giữa hai lần đăng: mỗi lượt chỉ nhận một bài */
  single: boolean;
}
export interface PlanItem {
  postId: string;
  groupId: string;
  identity: string;
}
export interface SharePlan {
  items: PlanItem[];
  /** Nhóm không có acc nào đăng được theo cách đang chọn */
  skipped: string[];
}

/** Số ngẫu nhiên lặp lại được theo hạt giống, để bản xem trước không tự đổi mỗi lần vẽ lại */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildSharePlan(
  mode: ShareMode,
  posts: PlanPost[],
  groups: PlanGroup[],
  random: () => number
): SharePlan {
  const allowed = (g: PlanGroup, p: PlanPost): string[] =>
    mode === 'cross' ? g.identities.filter((name) => name !== p.owner) : g.identities;

  // Mỗi bài vào một nhóm nhiều nhất một lần, dù có nhiều acc ở trong nhóm đó
  const wanted = new Map<string, Set<string>>();
  groups.forEach((g, i) => {
    // Lệch dần bài bắt đầu, để các nhóm chỉ nhận một bài không nhận cùng một bài
    const usable = posts.map((_, k) => posts[(i + k) % posts.length]).filter((p) => allowed(g, p).length > 0);
    const kept = mode === 'rotate' || g.single ? usable.slice(0, 1) : usable;
    wanted.set(g.id, new Set(kept.map((p) => p.id)));
  });

  const load = new Map<string, number>();
  const items: PlanItem[] = [];
  for (const p of posts) {
    for (const g of groups) {
      if (!wanted.get(g.id)?.has(p.id)) continue;
      const names = allowed(g, p);
      const identity =
        mode === 'sequence'
          ? names[0]
          : mode === 'random'
            ? names[Math.floor(random() * names.length)]
            : names.reduce((best, n) => ((load.get(n) || 0) < (load.get(best) || 0) ? n : best));
      load.set(identity, (load.get(identity) || 0) + 1);
      items.push({ postId: p.id, groupId: g.id, identity });
    }
  }
  const skipped = groups.filter((g) => !wanted.get(g.id)?.size).map((g) => g.id);

  if (mode === 'random') {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return { items, skipped };
  }
  const queues = [...new Set(items.map((i) => i.identity))].map((name) => items.filter((i) => i.identity === name));
  if (mode === 'sequence') return { items: queues.flat(), skipped };
  const turns = Math.max(0, ...queues.map((q) => q.length));
  return {
    items: Array.from({ length: turns }, (_, t) => queues.flatMap((q) => q[t] || [])).flat(),
    skipped,
  };
}
