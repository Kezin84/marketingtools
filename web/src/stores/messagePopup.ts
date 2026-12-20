import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { ConversationDoc } from '@/types';

export interface MessagePopupItem {
  id: string;
  conversationId: string;
  accountId: string;
  accountNick: string;
  accountColor: string;
  chatId: string;
  chatTitle: string;
  chatType: 'private' | 'group' | 'supergroup' | 'channel';
  hasPhoto?: boolean;
  senderName: string;
  messageText: string;
  unreadCount: number;
  timestamp: number;
  isTest?: boolean;
}

const MAX_VISIBLE_POPUPS = 3;
const DEFAULT_DURATION_MS = 5000;

export const useMessagePopupStore = defineStore('messagePopup', () => {
  const items = ref<MessagePopupItem[]>([]);
  const timers = new Map<string, number>();

  function clearTimer(id: string): void {
    const t = timers.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timers.delete(id);
    }
  }

  function scheduleDismiss(id: string, durationMs: number): void {
    clearTimer(id);
    if (durationMs <= 0) return;
    const handle = window.setTimeout(() => {
      dismiss(id);
    }, durationMs);
    timers.set(id, handle);
  }

  function push(item: MessagePopupItem, durationMs = DEFAULT_DURATION_MS): void {
    clearTimer(item.id);
    const filtered = items.value.filter((existing) => existing.id !== item.id);
    const next = [item, ...filtered];

    while (next.length > MAX_VISIBLE_POPUPS) {
      const removed = next.pop();
      if (removed) clearTimer(removed.id);
    }

    items.value = next;
    scheduleDismiss(item.id, durationMs);
  }

  function pushFromConversation(c: ConversationDoc, durationMs = DEFAULT_DURATION_MS): void {
    push(
      {
        id: c.id,
        conversationId: c.id,
        accountId: c.accountId,
        accountNick: c.accountNick || c.accountId,
        accountColor: c.accountColor || '#0ea5e9',
        chatId: c.chatId,
        chatTitle: c.chatTitle || 'Hội thoại mới',
        chatType: c.chatType || 'private',
        hasPhoto: c.hasPhoto,
        senderName: c.lastMessageSender || c.chatTitle || '',
        messageText: (c.lastMessageText || '').trim() || 'Tin nhắn mới',
        unreadCount: c.unreadCount || 1,
        timestamp: c.lastMessageAt || Date.now(),
      },
      durationMs
    );
  }

  function pushTestPopup(durationMs = 5500): void {
    push(
      {
        id: 'telehub-test-popup',
        conversationId: '',
        accountId: '',
        accountNick: 'TeleHub',
        accountColor: '#2AABEE',
        chatId: '',
        chatTitle: 'TeleHub',
        chatType: 'private',
        hasPhoto: false,
        senderName: 'TeleHub',
        messageText: 'Thông báo tin nhắn mới đã sẵn sàng! Chạm để mở chat hoặc vuốt lên để đóng.',
        unreadCount: 1,
        timestamp: Date.now(),
        isTest: true,
      },
      durationMs
    );
  }

  function pauseDismiss(id: string): void {
    clearTimer(id);
  }

  function resumeDismiss(id: string, durationMs = 3500): void {
    if (items.value.some((i) => i.id === id)) {
      scheduleDismiss(id, durationMs);
    }
  }

  function dismiss(id: string): void {
    clearTimer(id);
    if (items.value.some((i) => i.id === id)) {
      items.value = items.value.filter((i) => i.id !== id);
    }
  }

  function dismissAll(): void {
    for (const id of timers.keys()) {
      clearTimer(id);
    }
    items.value = [];
  }

  return {
    items,
    push,
    pushFromConversation,
    pushTestPopup,
    pauseDismiss,
    resumeDismiss,
    dismiss,
    dismissAll,
  };
});
