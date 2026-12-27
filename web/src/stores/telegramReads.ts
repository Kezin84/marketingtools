import { onBeforeUnmount, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { fetchBatchOutboxReadStatus } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import type { ConversationDoc, MessageReaderItem, OutboxReadStatusItem } from '@/types';
import { telegramViewers, type SeenState } from '@/utils/viewers';

const ASK_MAX = 25;
const ASK_EVERY_MS = 25_000;

/** Telegram: ai đã xem tin cuối mình gửi, cho cột tin nhắn */
export const useTelegramReadsStore = defineStore('telegramReads', () => {
  const accounts = useAccountsStore();
  const statuses = ref<Record<string, OutboxReadStatusItem>>({});

  async function ask(list: ConversationDoc[]): Promise<void> {
    if (list.length === 0) return;
    const got = await fetchBatchOutboxReadStatus(
      list.map((c) => ({
        accountId: c.accountId,
        chatId: c.chatId,
        lastMessageId: c.lastMessageId ?? null,
        chatType: c.chatType,
      }))
    );
    if (Object.keys(got).length > 0) statuses.value = { ...statuses.value, ...got };
  }

  /** null = tin cuối không phải của mình */
  function seenOf(c: ConversationDoc): SeenState | null {
    if (c.archived || !c.lastMessageOut) return null;
    const own = c.lastMessageId || 0;
    const asked = statuses.value[c.id];
    // Câu trả lời cho tin cũ hơn thì không dùng cho tin này
    const live = own && asked?.checkedMsgId === own ? asked : undefined;
    const seen = Boolean(
      c.lastMessageRead || (own && (c.readOutboxMaxId || 0) >= own) || live?.isRead
    );
    let readers: MessageReaderItem[] = (seen && live?.readers) || [];
    if (seen && c.chatType === 'private') {
      const self = c.chatId === accounts.getAccountById(c.accountId)?.telegramUserId;
      const partner = {
        id: c.chatId,
        name: c.chatTitle,
        username: null,
        hasPhoto: c.hasPhoto !== false,
        readAt: null,
      };
      readers = self ? [] : [partner];
    }
    return { seen, count: readers.length, viewers: telegramViewers(c.accountId, readers) };
  }

  return { ask, seenOf };
});

/** Hỏi người xem của các cuộc đang hiện, hỏi lại khi có tin mới hoặc có người vừa xem */
export function useTelegramReads(shown: () => ConversationDoc[]): void {
  const reads = useTelegramReadsStore();
  const mine = () =>
    shown()
      .filter((c) => !c.archived && c.lastMessageOut)
      .slice(0, ASK_MAX);
  let soon = 0;
  watch(
    () =>
      mine()
        .map((c) => `${c.id}:${c.lastMessageId || c.lastMessageAt}:${c.readOutboxMaxId || 0}`)
        .join('|'),
    () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(() => void reads.ask(mine()), 250);
    },
    { immediate: true }
  );
  const timer = window.setInterval(() => {
    if (!document.hidden) void reads.ask(mine());
  }, ASK_EVERY_MS);
  onBeforeUnmount(() => {
    window.clearTimeout(soon);
    window.clearInterval(timer);
  });
}
