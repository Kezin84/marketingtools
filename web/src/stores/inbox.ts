import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getToken } from 'firebase/messaging';
import { db, getFirebaseMessaging } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import type {
  ConversationDoc,
  MessageDoc,
  NotificationSettingsDoc,
  QuickReplyDoc,
} from '@/types';
import { playNotificationChime } from '@/utils/sound';

export const useInboxStore = defineStore('inbox', () => {
  const conversations = ref<ConversationDoc[]>([]);
  const unreadConversations = ref<ConversationDoc[]>([]);
  const conversationsByAccount = ref<Record<string, ConversationDoc[]>>({});
  const activeConversationId = ref<string | null>(null);
  const messages = ref<MessageDoc[]>([]);
  const quickReplies = ref<QuickReplyDoc[]>([]);
  const notifSettings = ref<NotificationSettingsDoc>({
    notifyDm: true,
    muteArchive: true,
    notifyArchivedDm: false,
    notifyGroupReply: true,
    notifyGroupMention: true,
    notifyWatchlistGroups: true,
    notifyArchivedGroups: false,
    keywords: [],
    soundEnabled: true,
    browserNotifEnabled: true,
    alertBotEnabled: false,
    alertBotToken: '',
    alertBotChatId: '',
  });
  const fcmStatus = ref<'idle' | 'enabled' | 'unsupported' | 'denied'>('idle');

  let unsubConvs: Unsubscribe | null = null;
  let unsubUnread: Unsubscribe | null = null;
  let unsubMsgs: Unsubscribe | null = null;
  let unsubQuickReplies: Unsubscribe | null = null;
  let unsubSettings: Unsubscribe | null = null;
  const accountConvUnsubs = new Map<string, Unsubscribe>();
  let initialConvsLoaded = false;
  const lastSeenTimestamps = new Map<string, number>();

  function isChatMutedOnly(c: Pick<ConversationDoc, 'muted' | 'muteUntil'>): boolean {
    if (!c.muted) return false;
    if (c.muteUntil && c.muteUntil > 0 && c.muteUntil < Math.floor(Date.now() / 1000)) {
      return false;
    }
    return true;
  }

  function isConversationMuted(c: Pick<ConversationDoc, 'muted' | 'muteUntil' | 'archived'>): boolean {
    if (c.archived && notifSettings.value.muteArchive) return true;
    return isChatMutedOnly(c);
  }

  /** Only unmuted conversations outside Archive (Main) count toward unread numbers & red badges */
  function shouldCountUnread(c: Pick<ConversationDoc, 'muted' | 'muteUntil' | 'archived'>): boolean {
    if (c.archived) return false;
    if (isChatMutedOnly(c)) return false;
    return true;
  }

  const totalUnread = computed(() =>
    unreadConversations.value.reduce((acc, c) => {
      if (!shouldCountUnread(c)) return acc;
      return acc + (c.unreadCount || 0);
    }, 0)
  );

  const unreadByAccount = computed(() => {
    const map: Record<string, number> = {};
    for (const c of unreadConversations.value) {
      if (!shouldCountUnread(c)) continue;
      map[c.accountId] = (map[c.accountId] || 0) + (c.unreadCount || 0);
    }
    return map;
  });

  const activeConversation = computed(() => {
    if (!activeConversationId.value) return null;
    const inGlobal = conversations.value.find((c) => c.id === activeConversationId.value);
    if (inGlobal) return inGlobal;
    for (const list of Object.values(conversationsByAccount.value)) {
      const found = list.find((c) => c.id === activeConversationId.value);
      if (found) return found;
    }
    return null;
  });

  function start(): void {
    const accountsStore = useAccountsStore();

    if (!unsubConvs) {
      unsubConvs = onSnapshot(
        query(collection(db, 'conversations'), orderBy('lastMessageAt', 'desc'), limit(150)),
        (snap) => {
          const next = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ConversationDoc, 'id'>),
          }));

          // Trigger foreground chime + desktop notification on truly new incoming messages
          if (initialConvsLoaded) {
            for (const c of next) {
              const prevTs = lastSeenTimestamps.get(c.id) || 0;
              if (c.lastMessageAt > prevTs && !c.lastMessageOut && (c.unreadCount || 0) > 0) {
                triggerLocalAlert(c);
              }
            }
          }

          for (const c of next) {
            lastSeenTimestamps.set(c.id, c.lastMessageAt || 0);
          }
          initialConvsLoaded = true;
          conversations.value = next;
        },
        (err) => accountsStore.handleFirestoreError(err)
      );
    }

    if (!unsubUnread) {
      unsubUnread = onSnapshot(
        query(collection(db, 'conversations'), where('unreadCount', '>', 0), limit(200)),
        (snap) => {
          unreadConversations.value = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ConversationDoc, 'id'>),
          }));
        },
        (err) => accountsStore.handleFirestoreError(err)
      );
    }

    if (!unsubQuickReplies) {
      unsubQuickReplies = onSnapshot(
        query(collection(db, 'quick_replies'), orderBy('shortcut', 'asc')),
        (snap) => {
          quickReplies.value = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<QuickReplyDoc, 'id'>),
          }));
        }
      );
    }

    if (!unsubSettings) {
      unsubSettings = onSnapshot(doc(db, 'settings', 'notifications'), (snap) => {
        if (snap.exists()) {
          notifSettings.value = {
            ...notifSettings.value,
            ...(snap.data() as Partial<NotificationSettingsDoc>),
          };
        }
      });
    }
  }

  function watchAccountConversations(accountId: string): void {
    if (!accountId || accountId === 'all' || accountConvUnsubs.has(accountId)) return;
    const unsub = onSnapshot(
      query(collection(db, 'conversations'), where('accountId', '==', accountId)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ConversationDoc, 'id'>),
          }))
          .sort((a, b) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0));
        conversationsByAccount.value = {
          ...conversationsByAccount.value,
          [accountId]: list,
        };
      }
    );
    accountConvUnsubs.set(accountId, unsub);
  }

  function stop(): void {
    unsubConvs?.();
    unsubConvs = null;
    unsubUnread?.();
    unsubUnread = null;
    unsubMsgs?.();
    unsubMsgs = null;
    unsubQuickReplies?.();
    unsubQuickReplies = null;
    unsubSettings?.();
    unsubSettings = null;
    for (const u of accountConvUnsubs.values()) u();
    accountConvUnsubs.clear();
    initialConvsLoaded = false;
  }

  function selectConversation(convId: string | null): void {
    if (activeConversationId.value === convId) return;
    activeConversationId.value = convId;
    unsubMsgs?.();
    unsubMsgs = null;
    messages.value = [];

    if (!convId) return;

    unsubMsgs = onSnapshot(
      query(
        collection(db, 'conversations', convId, 'messages'),
        orderBy('createdAt', 'desc'),
        limit(100)
      ),
      (snap) => {
        const fromDb = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<MessageDoc, 'id'>),
          }))
          .reverse();
        if (fromDb.length > 0 || messages.value.length === 0) {
          mergeLocalMessages(convId, fromDb);
        }
      }
    );
  }

  function mergeLocalMessages(convId: string, incoming: MessageDoc[]): void {
    if (activeConversationId.value !== convId || incoming.length === 0) return;
    const byId = new Map<string, MessageDoc>();
    for (const m of messages.value) {
      byId.set(m.id, m);
    }
    for (const m of incoming) {
      if (m && m.id) {
        byId.set(String(m.id), m);
      }
    }
    messages.value = Array.from(byId.values()).sort(
      (a, b) => (a.createdAt || 0) - (b.createdAt || 0)
    );
  }

  function patchLocalMessage(
    convId: string,
    telegramMsgId: number,
    patch: Partial<MessageDoc>
  ): void {
    if (activeConversationId.value !== convId) return;
    messages.value = messages.value.map((m) =>
      m.telegramMsgId === telegramMsgId ? { ...m, ...patch } : m
    );
  }

  function removeLocalMessage(convId: string, telegramMsgId: number): void {
    if (activeConversationId.value !== convId) return;
    messages.value = messages.value.filter((m) => m.telegramMsgId !== telegramMsgId);
  }

  function triggerLocalAlert(c: ConversationDoc): void {
    // Respect per-chat/group mute AND master Archive mute
    if (isConversationMuted(c)) return;

    if (notifSettings.value.soundEnabled) {
      playNotificationChime();
    }
    if (
      notifSettings.value.browserNotifEnabled &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      (document.hidden || activeConversationId.value !== c.id)
    ) {
      const title =
        c.chatType === 'private'
          ? `[${c.accountNick}] ${c.chatTitle}`
          : `[${c.accountNick}] ${c.lastMessageSender} @ ${c.chatTitle}`;
      const n = new Notification(title, {
        body: c.lastMessageText || 'Tin nhắn mới',
        icon: '/favicon.svg',
        tag: c.id,
      });
      n.onclick = () => {
        window.focus();
        selectConversation(c.id);
      };
    }
  }

  async function saveNotificationSettings(patch: Partial<NotificationSettingsDoc>): Promise<void> {
    const merged = { ...notifSettings.value, ...patch };
    notifSettings.value = merged;
    await setDoc(doc(db, 'settings', 'notifications'), merged, { merge: true });
  }

  async function enableBrowserAndFcmPush(): Promise<string> {
    if (!('Notification' in window)) {
      fcmStatus.value = 'unsupported';
      throw new Error('Trình duyệt không hỗ trợ Web Notification');
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      fcmStatus.value = 'denied';
      throw new Error('Bạn đã từ chối quyền thông báo trên trình duyệt');
    }

    const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
    if (!vapidKey) {
      fcmStatus.value = 'enabled';
      return 'Đã bật thông báo trình duyệt! (Thêm VITE_FIREBASE_VAPID_KEY nếu muốn nhận FCM Push ngay cả khi đóng tab)';
    }

    const messaging = await getFirebaseMessaging();
    if (!messaging) {
      fcmStatus.value = 'enabled';
      return 'Đã bật thông báo trình duyệt (FCM không được hỗ trợ trên trình duyệt này).';
    }

    const swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg,
    });
    if (token) {
      const docId = token.slice(0, 40).replace(/[^a-zA-Z0-9_-]/g, '_');
      await setDoc(
        doc(db, 'fcm_tokens', docId),
        {
          token,
          userAgent: navigator.userAgent.slice(0, 120),
          updatedAt: Date.now(),
        },
        { merge: true }
      );
      fcmStatus.value = 'enabled';
      return 'Đã bật FCM Web Push thành công! Bạn sẽ nhận được thông báo kể cả khi đóng tab.';
    }
    return 'Đã bật thông báo trình duyệt.';
  }

  async function saveQuickReply(data: Omit<QuickReplyDoc, 'id' | 'updatedAt'>, id?: string): Promise<void> {
    const payload = {
      shortcut: data.shortcut.replace(/^\/+/, '').trim().toLowerCase(),
      title: data.title.trim(),
      accountId: data.accountId || 'all',
      content: data.content,
      updatedAt: Date.now(),
    };
    if (id) {
      await updateDoc(doc(db, 'quick_replies', id), payload);
    } else {
      await addDoc(collection(db, 'quick_replies'), payload);
    }
  }

  async function deleteQuickReply(id: string): Promise<void> {
    await deleteDoc(doc(db, 'quick_replies', id));
  }

  async function saveConversationNote(convId: string, note: string): Promise<void> {
    await updateDoc(doc(db, 'conversations', convId), {
      note,
      updatedAt: Date.now(),
    });
  }

  return {
    conversations,
    conversationsByAccount,
    activeConversationId,
    activeConversation,
    messages,
    quickReplies,
    notifSettings,
    fcmStatus,
    totalUnread,
    unreadByAccount,
    isConversationMuted,
    shouldCountUnread,
    start,
    stop,
    watchAccountConversations,
    selectConversation,
    mergeLocalMessages,
    patchLocalMessage,
    removeLocalMessage,
    saveNotificationSettings,
    enableBrowserAndFcmPush,
    saveQuickReply,
    deleteQuickReply,
    saveConversationNote,
  };
});
