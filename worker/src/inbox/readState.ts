export interface Viewer {
  id: string;
  name: string;
  avatar: string;
}

/** Nhóm: những ai đã xem tin cuối mình gửi */
export interface SeenBy {
  /** Mã tin đó */
  id: string;
  count: number;
  /** Vài người đầu, ai biết tên thì đứng trước */
  people: Viewer[];
}

interface Line {
  id: string;
  ts: number;
  sender: string;
  mine: boolean;
  kind: string;
  deleted?: boolean;
  call?: unknown;
}

const MAX_PEOPLE = 8;

export function findLast<M>(list: M[], test: (m: M) => boolean): M | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i])) return list[i];
  return undefined;
}

export const lastOwn = <M extends Line>(messages: M[]): M | undefined =>
  findLast(messages, (m) => m.mine && !m.deleted && !m.call && m.kind !== 'notice');

/**
 * Người khác đã xem tới đâu. Ai nhắn sau tin của mình thì chắc chắn đã đọc tin đó,
 * kể cả khi nền tảng không báo "đã xem" hoặc báo lúc worker đang mất mạng.
 */
export function readState(
  chat: { dm: boolean; messages: Line[]; otherReadTs: number; seen?: Record<string, number> },
  who: (person: string) => { name?: string; avatar?: string }
): { otherReadTs: number; seenBy?: SeenBy } {
  const own = lastOwn(chat.messages);
  const people = new Set<string>();
  let otherReadTs = chat.otherReadTs;
  for (const [person, ts] of Object.entries(chat.seen || {})) {
    if (own && ts >= own.ts) people.add(person);
  }
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const m = chat.messages[i];
    if (own && m.ts < own.ts) break;
    // Gọi tới thì chưa chắc đã mở tin ra xem
    if (m.mine || m.kind === 'notice' || m.call) continue;
    otherReadTs = Math.max(otherReadTs, m.ts);
    if (own && m.sender) people.add(m.sender);
    if (!own) break;
  }
  if (chat.dm || !own || people.size === 0) return { otherReadTs };
  const known = [...people].map((id) => {
    const { name = '', avatar = '' } = who(id);
    return { id, name, avatar };
  });
  known.sort((a, b) => Number(Boolean(b.name)) - Number(Boolean(a.name)));
  return {
    otherReadTs,
    seenBy: { id: own.id, count: people.size, people: known.slice(0, MAX_PEOPLE) },
  };
}
