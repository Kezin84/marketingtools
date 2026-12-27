import type { MessageReaderItem } from '@/types';
import { isTempId } from '@/utils/outgoing';
import type { PersonalChatRow } from '@/utils/personalChat';

/** Một người đã xem tin của mình */
export interface Viewer {
  id: string;
  name: string;
  src?: string;
  telegram?: { account: string; hasPhoto: boolean };
}

/** Tin cuối của mình đã có ai xem chưa */
export interface SeenState {
  seen: boolean;
  count: number;
  viewers: Viewer[];
}

type MediaUrl = (account: string, uri?: string) => string;

export const telegramViewers = (account: string, readers: MessageReaderItem[]): Viewer[] =>
  readers.map((r) => ({
    id: r.id,
    name: r.name,
    telegram: { account, hasPhoto: r.hasPhoto },
  }));

export const partnerViewer = (row: PersonalChatRow, mediaUrl: MediaUrl): Viewer => ({
  id: row.id,
  name: row.name,
  src: mediaUrl(row.account, row.avatar),
});

export function groupViewers(row: PersonalChatRow, mediaUrl: MediaUrl): Viewer[] {
  const by = row.seenBy;
  // Worker v71 chỉ gửi tên
  const people = by?.people || by?.names?.map((name) => ({ id: name, name, avatar: '' })) || [];
  return people.map((p) => ({ id: p.id, name: p.name, src: mediaUrl(row.account, p.avatar) }));
}

/** null = tin cuối không phải tin mình gửi được */
export function seenOf(row: PersonalChatRow, mediaUrl: MediaUrl): SeenState | null {
  const { last } = row;
  if (!last.mine || last.kind === 'notice' || last.deleted || last.status === 'failed') return null;
  if (row.dm) {
    const seen = row.otherReadTs >= last.ts && !isTempId(last.id);
    return { seen, count: Number(seen), viewers: seen ? [partnerViewer(row, mediaUrl)] : [] };
  }
  const seen = row.seenBy?.id === last.id;
  return {
    seen,
    count: seen ? row.seenBy!.count : 0,
    viewers: seen ? groupViewers(row, mediaUrl) : [],
  };
}

/** "Lan, Hùng và 3 người khác đã xem" */
export function seenText(viewers: Viewer[], count = viewers.length): string {
  const names = viewers.map((v) => v.name).filter(Boolean);
  const more = count - names.length;
  if (more <= 0) return `${names.join(', ')} đã xem`;
  return names.length ? `${names.join(', ')} và ${more} người khác đã xem` : `${more} người đã xem`;
}
