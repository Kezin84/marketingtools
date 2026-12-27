/** Mã các tin đã ghi vào Firestore từ lần đối chiếu trước, để lúc lấy bù khỏi ghi lại */
const saved = new Map<string, Set<number>>();
const MAX_PER_CHAT = 500;

export function markSaved(accountId: string, chatId: string, ids: number[]): void {
  const key = `${accountId}__${chatId}`;
  const set = saved.get(key) || new Set<number>();
  for (const id of ids) set.add(id);
  for (const id of set) {
    if (set.size <= MAX_PER_CHAT) break;
    set.delete(id);
  }
  saved.set(key, set);
}

export const isSaved = (accountId: string, chatId: string, id: number): boolean =>
  saved.get(`${accountId}__${chatId}`)?.has(id) || false;

export function dropSaved(accountId: string, chatId: string, upTo: number): void {
  const key = `${accountId}__${chatId}`;
  const set = saved.get(key);
  if (!set) return;
  for (const id of set) if (id <= upTo) set.delete(id);
  if (set.size === 0) saved.delete(key);
}
