import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { ConversationDoc, NotificationDisplaySettings } from '@/types';
import {
  formatNotificationContent,
  normalizeNotificationDisplaySettings,
} from '@/utils/notificationFormat';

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
  showAvatar?: boolean;
  showAccountBadge?: boolean;
  /** Tin của Trang Facebook: bấm vào thì mở bên Facebook */
  facebook?: { url: string; avatarUrl: string };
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

  function pushFromConversation(
    c: ConversationDoc,
    displaySettings?: Partial<NotificationDisplaySettings> | null
  ): void {
    const norm = normalizeNotificationDisplaySettings(displaySettings);
    if (!norm.inApp.enabled) return;

    const formatted = formatNotificationContent(
      norm.inApp,
      {
        accountId: c.accountId,
        isPrivate: c.chatType === 'private',
        isArchived: Boolean(c.archived),
        accountNick: c.accountNick || c.accountId,
        senderName: c.lastMessageSender || c.chatTitle || '',
        chatTitle: c.chatTitle || 'Hội thoại mới',
        messageText: c.lastMessageText || 'Tin nhắn mới',
        unreadCount: c.unreadCount || 1,
      },
      'inApp',
      norm.byAccount
    );
    if (formatted.muted) return;

    const showAvatar = norm.inApp.showAvatar && !formatted.hideAvatar;
    const showAccountBadge = norm.inApp.showAccountBadge && !formatted.hideAvatar;

    push(
      {
        id: c.id,
        conversationId: c.id,
        accountId: c.accountId,
        accountNick: formatted.accountLabel,
        accountColor: c.accountColor || '#1788ff',
        chatId: c.chatId,
        chatTitle: formatted.title,
        chatType: c.chatType || 'private',
        hasPhoto: c.hasPhoto,
        senderName: formatted.senderPrefix,
        messageText: formatted.body,
        unreadCount: c.unreadCount || 1,
        timestamp: c.lastMessageAt || Date.now(),
        showAvatar,
        showAccountBadge,
      },
      (norm.inApp.durationSec || 5) * 1000
    );
  }

  function pushTestPopup(
    displaySettings?: Partial<NotificationDisplaySettings> | null,
    sampleAccount?: { id?: string; nick?: string; color?: string }
  ): void {
    const norm = normalizeNotificationDisplaySettings(displaySettings);
    const formatted = formatNotificationContent(
      norm.inApp,
      {
        accountId: sampleAccount?.id,
        isPrivate: true,
        isArchived: false,
        accountNick: sampleAccount?.nick || 'Sale 1',
        senderName: 'Minh Anh',
        chatTitle: 'Minh Anh',
        messageText: 'Thông báo tin nhắn mới đã sẵn sàng! Chạm để mở chat hoặc vuốt lên để đóng.',
        unreadCount: 1,
      },
      'inApp',
      norm.byAccount
    );
    push(
      {
        id: 'telehub-test-popup',
        conversationId: '',
        accountId: sampleAccount?.id || '',
        accountNick: formatted.accountLabel,
        accountColor: sampleAccount?.color || '#1788ff',
        chatId: '',
        chatTitle: formatted.title,
        chatType: 'private',
        hasPhoto: false,
        senderName: formatted.senderPrefix,
        messageText: formatted.body,
        unreadCount: 1,
        timestamp: Date.now(),
        isTest: true,
        showAvatar: false,
        showAccountBadge: false,
      },
      (norm.inApp.durationSec || 5) * 1000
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
