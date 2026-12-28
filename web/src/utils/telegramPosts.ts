import type { PostRun, PostRunDetail } from '@/utils/postRunApi';
import type { PostRow, PostView } from '@/utils/postView';

/** Đợt đăng của Telegram đưa về dạng chung */
export function runView(r: PostRun, nickName: (id: string) => string): PostView {
  const stopped = Object.entries(r.stopped).map(([id, why]) => `${nickName(id)}: ${why}`);
  const off = r.state === 'running' && r.offline.length;
  return {
    id: r.id,
    name: r.name,
    state: r.state,
    kind: r.kind === 'campaign' ? 'repeat' : r.kind,
    locked: r.outside,
    warn: [
      r.state === 'paused' ? r.reason : '',
      ...stopped,
      off ? `${r.offline.map(nickName).join(', ')} đang tắt, bật lên thì đăng tiếp.` : '',
    ]
      .filter(Boolean)
      .join(' '),
    nextAt: r.nextAt,
    at: r.finishedAt || r.createdAt,
    accounts: r.accounts,
    count: r.count,
    minSec: r.minSec,
    maxSec: r.maxSec,
  };
}
export const runRows = (d: PostRunDetail): PostRow[] =>
  d.targets.map((t) => ({
    id: t.id,
    name: t.topicTitle ? `${t.title}, ${t.topicTitle}` : t.title,
    account: t.account,
    chat: t.chat,
    state: t.state,
    error: t.error,
    at: t.at,
    plan: t.plan * 1000,
    open: Boolean(t.message) && !t.plan,
  }));
