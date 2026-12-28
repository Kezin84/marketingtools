import { defineStore } from 'pinia';
import { computed, effectScope, ref, shallowRef, watch } from 'vue';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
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
import { useChatNamesStore } from '@/stores/chatNames';
import { useMessagePopupStore } from '@/stores/messagePopup';
import type {
  AutoReplyRuleConfig,
  AutoReplySettingsDoc,
  ConversationDoc,
  MediaAttachment,
  MessageDoc,
  NotificationDisplaySettings,
  NotificationSettingsDoc,
  QuickReplyDoc,
} from '@/types';
import {
  DEFAULT_ASK_REPLIES,
  DEFAULT_FOLLOW_HTML,
  DEFAULT_MENU_FOOTER,
  DEFAULT_MENU_INTRO,
} from '@/utils/autoReplyMenu';
import { dispatchWorkerCommand } from '@/utils/commands';
import {
  createDefaultNotificationDisplaySettings,
  formatNotificationContent,
  getEffectiveExternalFormat,
  normalizeNotificationDisplaySettings,
} from '@/utils/notificationFormat';
import { createChatCache } from '@/utils/outgoing';
import { createReadQueue, pageVisible } from '@/utils/readQueue';
import { DEFAULT_RINGTONE_ID, playRingtone } from '@/utils/sound';
import {
  bookChat,
  bookChats,
  bookMessages,
  bookMode,
  isBookWatched,
  openTelegramBook,
  saveBookChat,
  watchBookAccount,
  type BookMessages,
} from '@/utils/telegramBook';
import {
  detectIsAppleWebKit,
  detectIsIos,
  detectIsStandalone,
  refreshNotificationPermission,
  registerAppServiceWorker,
  showSystemNotification,
} from '@/utils/pwa';

const VAPID_STORAGE_KEY = 'telehub_fcm_vapid_key';
const STEALTH_READ_KEY = 'telehub_stealth_read';
const FCM_DOC_KEY = 'telehub_fcm_doc_id';
const FCM_WRITTEN_AT_KEY = 'telehub_fcm_written_at';
const FCM_RECHECK_GAP_MS = 5 * 60 * 1000;
const MAX_CACHED_MESSAGES = 60;
/** Số tin mới nhất nghe trực tiếp từ cơ sở dữ liệu */
const DB_PAGE = 25;
const RECENT = 150;
/** Đường nghe cơ sở dữ liệu bị ngắt vì lỗi thì sau chừng này tự nghe lại */
const LISTEN_AGAIN_MS = 30_000;
const LISTEN_AGAIN_QUOTA_MS = 5 * 60_000;

/** Firestore báo lỗi là ngừng nghe hẳn, không tự nối lại thì phải tải lại trang mới có tin */
function keepListening(
  listen: (onError: (err: unknown) => void) => Unsubscribe,
  onError: (err: unknown) => void = () => undefined
): Unsubscribe {
  let timer = 0;
  let stopped = false;
  let stop: Unsubscribe = () => undefined;
  const run = (): void => {
    stop = listen((err) => {
      console.warn('[Inbox] Mất đường nghe tin, sẽ nghe lại:', (err as Error).message);
      onError(err);
      if (stopped) return;
      const full = (err as { code?: string }).code === 'resource-exhausted';
      timer = window.setTimeout(run, full ? LISTEN_AGAIN_QUOTA_MS : LISTEN_AGAIN_MS);
    });
  };
  run();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    stop();
  };
}

export function createDefaultAutoReplyRule(): AutoReplyRuleConfig {
  return {
    enabled: false,
    useDefault: true,
    greetingEnabled: true,
    greetingForNew: true,
    greetingForReturning: true,
    returningDays: 14,
    greetingHtml: '',
    greetingAttachments: [],
    timedEnabled: false,
    timedStartTime: '22:00',
    timedEndTime: '07:00',
    timedDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    timedCooldownHours: 6,
    timedPriorityOverGreeting: true,
    timedHtml: '',
    timedAttachments: [],
    delayMinSec: 3,
    delayMaxSec: 6,
    simulateTyping: true,
    cancelIfManualReply: true,
    skipArchived: true,
    skipBots: true,
    skipOwnAccounts: true,
    excludedTargets: [],
    timezone: 'Asia/Ho_Chi_Minh',
    menuEnabled: false,
    menuIntro: DEFAULT_MENU_INTRO,
    menuAttachments: [],
    menuOptions: [],
    menuFooter: DEFAULT_MENU_FOOTER,
    menuPauseHours: 12,
    waitAlertEnabled: true,
    waitAlertMinutes: 10,
    waitAlertTimes: 3,
    askEnabled: false,
    askDefault: 'check',
    askReplies: { ...DEFAULT_ASK_REPLIES },
    askPhotos: true,
    askSets: [],
    followEnabled: false,
    followAfter: 'auto',
    followSteps: [{ delayMinutes: 180, html: DEFAULT_FOLLOW_HTML, attachments: [] }],
    followStartTime: '08:00',
    followEndTime: '21:00',
    followDailyMax: 30,
  };
}

export const useInboxStore = defineStore('inbox', () => {
  const recentConversations = ref<ConversationDoc[]>([]);
  const pinnedConversations = ref<ConversationDoc[]>([]);
  const unreadConversations = ref<ConversationDoc[]>([]);
  const conversationsByAccount = ref<Record<string, ConversationDoc[]>>({});

  /** Xem ẩn: mở hội thoại không gửi "đã xem" lên Telegram, áp dụng cho mọi hội thoại trên máy này */
  const stealthRead = ref(localStorage.getItem(STEALTH_READ_KEY) === '1');
  watch(stealthRead, (on) => {
    if (on) localStorage.setItem(STEALTH_READ_KEY, '1');
    else localStorage.removeItem(STEALTH_READ_KEY);
  });
  /** Số tin chưa đọc của các hội thoại đã mở mà chưa báo đã xem */
  const keptUnread = ref<Record<string, number>>({});
  const messageCache = createChatCache<MessageDoc[]>();
  /** Mọi mục trong Kho nội dung, của phần chung và của từng nick */
  const library = ref<QuickReplyDoc[]>([]);
  /** Mục có chữ gõ tắt, dùng cho những chỗ chọn mẫu. Ghi âm chỉ gửi được trong khung chat */
  const quickReplies = computed(() =>
    library.value.filter((q) => q.shortcut && !q.attachments?.[0]?.voice)
  );

  // Unified global conversation list: ALWAYS includes ALL pinned conversations + top 150 recent
  const reads = createReadQueue();
  /** Trang Inbox đứng đầu, sau đó là các ô của trang chia màn hình */
  const sessions = shallowRef<Session[]>([]);
  const openIn = (convId: string): Session[] =>
    sessions.value.filter((x) => x.open.activeConversationId.value === convId);
  /** Đang nhìn thấy cuộc trò chuyện này, trừ khi mở bằng "Xem ẩn" */
  const isWatching = (convId: string): boolean =>
    pageVisible.value &&
    !keptUnread.value[convId] &&
    openIn(convId).some((x) => x.isReading() && !x.open.isOpenedHidden(convId));
  function sendRead(c: ConversationDoc): void {
    reads.add(c.id, `${c.lastMessageId || c.lastMessageAt}:${c.unreadCount}`, () =>
      dispatchWorkerCommand('mark_read', { chatId: c.chatId }, c.accountId)
    );
  }
  /**
   * Dòng vừa đổi lúc bấm gửi. before là bản trước đó trong cơ sở dữ liệu: khách khác nhắn tới thì
   * cả danh sách được gửi lại, dòng này mà vẫn là bản cũ thì giữ tin vừa gửi.
   */
  interface SentRow {
    before: ConversationDoc;
    shown: Partial<ConversationDoc>;
    tempIds: string[];
    /** Mã tin thật khi đã gửi xong */
    sentId?: number;
  }
  const names = useChatNamesStore();
  const sentRows = new Map<string, SentRow>();
  function withSent(c: ConversationDoc): ConversationDoc {
    const sent = sentRows.get(c.id);
    if (!sent) return c;
    const { before, shown, sentId } = sent;
    const same =
      c.lastMessageAt === before.lastMessageAt && c.lastMessageId === before.lastMessageId;
    if (!same) {
      // Tin gửi trước đó vừa được ghi, tin sau thì chưa
      const earlier = c.lastMessageOut && (!sentId || (c.lastMessageId || 0) < sentId);
      if (!earlier) {
        sentRows.delete(c.id);
        return c;
      }
      sent.before = c;
    }
    return { ...c, ...shown };
  }
  /** Cuộc trò chuyện đã đổi tên trên SUPER SONAI thì hiện tên đó */
  function withName(c: ConversationDoc): ConversationDoc {
    const own = names.own(c.id);
    if (!own && c.realTitle === undefined) return c;
    const real = c.realTitle ?? c.chatTitle;
    const chatTitle = own || real;
    // Chat riêng thì người gửi cũng chính là tên cuộc trò chuyện
    const sender = c.lastMessageSender === c.chatTitle ? chatTitle : c.lastMessageSender;
    return { ...c, chatTitle, lastMessageSender: sender, realTitle: own ? real : undefined };
  }
  /** Vừa đổi tên thì sửa ngay các danh sách đang hiện, khỏi chờ tin mới */
  watch(
    () => names.names,
    () => {
      recentConversations.value = recentConversations.value.map(withName);
      pinnedConversations.value = pinnedConversations.value.map(withName);
      unreadConversations.value = unreadConversations.value.map(withName);
      conversationsByAccount.value = Object.fromEntries(
        Object.entries(conversationsByAccount.value).map(([id, list]) => [id, list.map(withName)])
      );
      for (const x of sessions.value) x.relabel();
    }
  );
  /** Tin tới đúng cuộc trò chuyện đang xem thì là đã xem, số chưa đọc không được nhảy lên */
  const withWatched = (list: ConversationDoc[]): ConversationDoc[] =>
    list.map((c) => withName(withSent(c))).map((c) => {
      if (!(c.unreadCount > 0) || !isWatching(c.id)) return c;
      sendRead(c);
      return { ...c, unreadCount: 0 };
    });

  const conversations = computed<ConversationDoc[]>(() => {
    const byId = new Map<string, ConversationDoc>();
    for (const c of pinnedConversations.value) {
      byId.set(c.id, c);
    }
    for (const c of recentConversations.value) {
      const existing = byId.get(c.id);
      if (!existing || (c.updatedAt || 0) >= (existing.updatedAt || 0)) {
        byId.set(c.id, c);
      }
    }
    return Array.from(byId.values());
  });
  function findConversation(convId: string): ConversationDoc | null {
    const inGlobal = conversations.value.find((c) => c.id === convId);
    if (inGlobal) return inGlobal;
    for (const list of Object.values(conversationsByAccount.value)) {
      const found = list.find((c) => c.id === convId);
      if (found) return found;
    }
    return null;
  }
  const autoReplySettings = ref<AutoReplySettingsDoc>({
    defaultRule: { ...createDefaultAutoReplyRule(), useDefault: false },
    byAccount: {},
    updatedAt: 0,
  });
  const notifSettings = ref<NotificationSettingsDoc>({
    notifyDm: true,
    muteArchive: true,
    notifyArchivedDm: false,
    notifyGroupReply: true,
    notifyGroupMention: true,
    notifyMainGroups: true,
    notifyWatchlistGroups: true,
    notifyArchivedGroups: false,
    keywords: [],
    soundEnabled: true,
    ringtoneId: DEFAULT_RINGTONE_ID,
    browserNotifEnabled: true,
    alertBotEnabled: false,
    alertBotToken: '',
    alertBotChatId: '',
    fcmVapidKey: '',
    displayFormat: createDefaultNotificationDisplaySettings(),
  });
  const fcmStatus = ref<'idle' | 'enabled' | 'unsupported' | 'denied'>(
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission === 'granted'
        ? 'enabled'
        : Notification.permission === 'denied'
          ? 'denied'
          : 'idle'
      : 'unsupported'
  );
  const fcmTokenRegistered = ref(false);
  const fcmLastError = ref('');

  let unsubConvs: Unsubscribe | null = null;
  let unsubPinned: Unsubscribe | null = null;
  let unsubUnread: Unsubscribe | null = null;
  let unsubQuickReplies: Unsubscribe | null = null;
  let unsubSettings: Unsubscribe | null = null;
  let unsubAutoReply: Unsubscribe | null = null;
  const accountsWanted = new Set<string>();
  const accountConvUnsubs = new Map<string, Unsubscribe>();
  let closeBook: (() => void) | null = null;
  let initialConvsLoaded = false;
  /** Đã có danh sách gần đây */
  const listsReady = ref(false);
  let fcmSyncInFlight = false;
  let lastSyncedVapidKey = '';
  let lastFcmCheckAt = 0;
  const lastSeenTimestamps = new Map<string, number>();

  function isChatMutedOnly(c: Pick<ConversationDoc, 'muted' | 'muteUntil'>): boolean {
    if (!c.muted) return false;
    if (c.muteUntil && c.muteUntil > 0 && c.muteUntil < Math.floor(Date.now() / 1000)) {
      return false;
    }
    return true;
  }

  function isConversationMuted(
    c: Pick<ConversationDoc, 'muted' | 'muteUntil' | 'archived'>
  ): boolean {
    if (c.archived && notifSettings.value.muteArchive) return true;
    return isChatMutedOnly(c);
  }

  /** Only unmuted conversations outside Archive (Main) count toward unread numbers & red badges */
  function shouldCountUnread(
    c: Pick<ConversationDoc, 'muted' | 'muteUntil' | 'archived'>
  ): boolean {
    if (c.archived) return false;
    if (isChatMutedOnly(c)) return false;
    return true;
  }

  const autoReplyEnabledCount = computed(() => {
    const { byAccount, defaultRule } = autoReplySettings.value;
    return useAccountsStore().accounts.filter((acc) =>
      Boolean((byAccount[acc.id] || defaultRule).enabled)
    ).length;
  });

  const totalUnread = computed(() =>
    unreadConversations.value.reduce((acc, c) => {
      if (!shouldCountUnread(c)) return acc;
      return acc + (c.unreadCount || 0);
    }, 0)
  );

  /** Unread count across all other conversations except the currently open chat */
  const otherUnreadCount = computed(() =>
    unreadConversations.value.reduce((acc, c) => {
      if (c.id === activeConversationId.value) return acc;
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

  // ---- Hội thoại đang mở. Trang Inbox có một, trang chia màn hình mỗi ô có một ----

  /** Có onGone = một ô của trang chia màn hình */
  function createSession(onGone?: () => void) {
    const activeConversationId = ref<string | null>(null);
    const pendingJumpMsgId = ref<number | null>(null);
    /** Hội thoại đang được mở bằng "Xem trước" */
    const peekConvId = ref<string | null>(null);
    const messages = ref<MessageDoc[]>([]);
    /** Khung chat đang mở trên màn hình, ChatWindow tự bật tắt */
    const chatShown = ref(false);
    /** Ô của trang chia màn hình phải được chọn thì tin mới tính là đã xem */
    const reading = ref(!onGone);
    const isReading = (): boolean => chatShown.value && reading.value;
    /** Ô mở khách cũ không còn trong các danh sách đang tải */
    const saved = ref<ConversationDoc | null>(null);
    let unsubMsgs: Unsubscribe | null = null;
    /** Đang hiện bản nhớ, chưa có trang tin mới nhất */
    let fromCache = false;

    const activeConversation = computed(() => {
      if (!activeConversationId.value) return null;
      const listed = findConversation(activeConversationId.value);
      return listed || (saved.value?.id === activeConversationId.value ? saved.value : null);
    });

    // Mở cuộc trò chuyện, quay lại tab, tắt "Xem ẩn"... mà còn số chưa đọc thì xóa
    watch(
      () => {
        const c = activeConversation.value;
        return c && c.unreadCount > 0 && isReading() && isWatching(c.id) ? c : null;
      },
      (c) => {
        if (!c) return;
        sendRead(c);
        patchLocalConversation(c.id, { unreadCount: 0 });
      }
    );

    /** Giữ tin của hội thoại sắp rời đi, để mở lại là hiện ngay */
    function rememberMessages(): void {
      const id = activeConversationId.value;
      const list = messages.value.filter((m) => !m.pending && !m.failed);
      if (id && list.length > 0) {
        messageCache.put(
          id,
          list
            .slice(-MAX_CACHED_MESSAGES)
            .map(({ viewKey: _viewKey, optimisticSrc: _src, ...m }) => m)
        );
      }
    }

    /**
     * Tin nhóm không được lưu đủ trong cơ sở dữ liệu nên không ghép tiếp được:
     * chỉ dùng bản nhớ khi nhóm chưa có tin nào mới hơn.
     */
    function cachedMessages(convId: string): MessageDoc[] {
      const list = messageCache.get(convId) || [];
      const c = activeConversation.value;
      if (c?.chatType === 'private' || list.at(-1)?.telegramMsgId === c?.lastMessageId) return list;
      return [];
    }

    /** Bỏ tin đã xóa trong lúc không mở hội thoại, và cả bản nhớ nếu không nối liền với tin mới */
    function dropGoneMessages(convId: string, fromDb: MessageDoc[]): void {
      if (activeConversationId.value !== convId) return;
      if (activeConversation.value?.chatType !== 'private') return;
      const oldest = fromDb[0].createdAt || 0;
      const ids = new Set(fromDb.map((m) => m.id));
      const joined = messages.value.some((m) => ids.has(m.id));
      messages.value = messages.value.filter(
        (m) => m.pending || m.failed || ids.has(m.id) || (joined && (m.createdAt || 0) < oldest)
      );
    }

    /**
     * Tin cũ hơn mốc này trong cơ sở dữ liệu không chắc nối liền với phần đang hiện, giữa có thể thiếu tin.
     * Không lấy vào, kéo lên thì tải từ Telegram. 0 = không có mốc.
     */
    let historyFloor = 0;
    /** Tăng mỗi khi bỏ phần cũ, để khung chat biết còn tin cũ để kéo lên */
    const historyCuts = ref(0);

    /** Ghép trang tin mới nhất, phần đang có mà không nối liền với trang này thì bỏ. before: các tin đã có từ trước. */
    function mergeLatestPage(
      convId: string,
      page: MessageDoc[],
      before: Set<number>,
      hasMore: boolean
    ): void {
      if (activeConversationId.value !== convId || page.length === 0) return;
      const first = Math.min(...page.map((m) => m.telegramMsgId));
      const isolated = hasMore && !before.has(first);
      const isOlder = (m: MessageDoc) =>
        !m.pending && !m.failed && m.telegramMsgId > 0 && m.telegramMsgId < first;
      if (isolated) historyFloor = first;
      if (isolated && messages.value.some(isOlder)) {
        messages.value = messages.value.filter((m) => !isOlder(m));
        historyCuts.value++;
      }
      mergeLocalMessages(convId, page);
    }

    /** Ghép trang tin cũ kéo thêm từ Telegram */
    function mergeOlderPage(convId: string, page: MessageDoc[]): void {
      if (activeConversationId.value !== convId || page.length === 0) return;
      const first = Math.min(...page.map((m) => m.telegramMsgId));
      if (historyFloor > first) historyFloor = first;
      mergeLocalMessages(convId, page);
    }

    function selectConversation(convId: string | null): void {
      if (convId) {
        useMessagePopupStore().dismiss(convId);
      }
      if (activeConversationId.value === convId) return;
      if (convId) reads.forget(convId);
      rememberMessages();
      if (peekConvId.value !== convId) peekConvId.value = null;
      activeConversationId.value = convId;
      historyFloor = 0;
      unsubMsgs?.();
      unsubMsgs = null;
      messages.value = convId ? cachedMessages(convId) : [];
      fromCache = messages.value.length > 0;
      if (messages.value.length >= DB_PAGE) {
        historyFloor = Math.min(...messages.value.map((m) => m.telegramMsgId));
      }

      attach();
    }

    /** Trang tin mới nhất vừa tới, từ điện thoại hoặc từ bản dự phòng */
    function showPage(convId: string, latest: MessageDoc[]): void {
      const before = new Set(messages.value.map((m) => m.telegramMsgId));
      const page = latest.filter((m) => m.telegramMsgId >= historyFloor);
      if (fromCache && page.length > 0) {
        fromCache = false;
        dropGoneMessages(convId, page);
      }
      // Trang đủ tin mà không nối với phần đang hiện nghĩa là vừa bù nhiều tin, giữa còn thiếu
      mergeLatestPage(convId, page, before, page.length === DB_PAGE);
    }

    /** Lấy tin của hội thoại đang mở, theo đường đang dùng */
    function attach(): void {
      const convId = activeConversationId.value;
      unsubMsgs?.();
      unsubMsgs = null;
      if (!convId) return;
      if (bookMode.value === 'direct') {
        bookMessages(convId)
          .then((page) => activeConversationId.value === convId && showPage(convId, page))
          .catch(() => undefined); // Khung chat tự tải từ Telegram
        return;
      }
      if (bookMode.value === 'asking') return;
      const page = query(
        collection(db, 'conversations', convId, 'messages'),
        orderBy('createdAt', 'desc'),
        limit(DB_PAGE)
      );
      unsubMsgs = keepListening((onError) =>
        onSnapshot(
          page,
          (snap) => {
            const latest = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<MessageDoc, 'id'>),
            }));
            showPage(convId, latest.reverse());
          },
          onError
        )
      );
    }

    /** Điện thoại vừa báo tin mới, tin sửa hoặc tin bị xóa */
    function applyChange({ conv, put, gone, cleared }: BookMessages): void {
      if (activeConversationId.value !== conv) return;
      if (cleared) messages.value = [];
      if (gone.length) {
        const ids = new Set(gone);
        messages.value = messages.value.filter((m) => !ids.has(m.id));
      }
      const known = new Set(messages.value.map((m) => m.id));
      const full: MessageDoc[] = [];
      for (const m of put) {
        if (m.telegramMsgId && (known.has(m.id) || m.telegramMsgId >= historyFloor)) {
          full.push(m as MessageDoc);
        } else if (known.has(m.id)) patchLocalMessage(conv, Number(m.id), m);
      }
      mergeLocalMessages(conv, full);
    }

    function peekConversation(convId: string): void {
      peekConvId.value = convId;
      selectConversation(convId);
    }

    function isOpenedHidden(convId: string): boolean {
      return stealthRead.value || peekConvId.value === convId;
    }

    function openConversationAtMessage(
      convId: string,
      msgId: number,
      fallbackConv?: ConversationDoc
    ): void {
      if (fallbackConv && !findConversation(convId)) upsertLocalConversation(fallbackConv);
      pendingJumpMsgId.value = msgId > 0 ? msgId : null;
      selectConversation(convId);
    }

    function mergeLocalMessages(convId: string, incoming: MessageDoc[]): void {
      if (activeConversationId.value !== convId || incoming.length === 0) return;
      const byId = new Map<string, MessageDoc>();
      for (const m of messages.value) {
        byId.set(m.id, m);
      }
      for (const m of incoming) {
        if (m && m.id) {
          const key = String(m.id);
          const existing = byId.get(key);
          byId.set(key, {
            ...m,
            ...(existing?.optimisticSrc && !m.editedAt
              ? { optimisticSrc: existing.optimisticSrc }
              : {}),
            ...(existing?.viewKey ? { viewKey: existing.viewKey } : {}),
            ...(existing?.media && !m.media && m.hasMedia ? { media: existing.media } : {}),
          });
        }
      }
      messages.value = Array.from(byId.values()).sort(
        (a, b) => (a.createdAt || 0) - (b.createdAt || 0)
      );
    }

    function appendMessages(list: MessageDoc[]): void {
      messages.value = [...messages.value, ...list];
    }

    function replaceOptimisticMessages(
      convId: string,
      tempIds: string[],
      realMsgs: MessageDoc[]
    ): void {
      if (activeConversationId.value !== convId) return;
      const tempSet = new Set(tempIds);
      const oldOptimistics = messages.value.filter((m) => tempSet.has(m.id));
      const remaining = messages.value.filter((m) => !tempSet.has(m.id));

      const byId = new Map<string, MessageDoc>();
      for (const m of remaining) {
        byId.set(m.id, m);
      }
      realMsgs.forEach((m, idx) => {
        if (!m || !m.id) return;
        const prevOpt = oldOptimistics[idx];
        byId.set(String(m.id), {
          ...m,
          pending: false,
          failed: false,
          ...(prevOpt?.optimisticSrc ? { optimisticSrc: prevOpt.optimisticSrc } : {}),
          ...(prevOpt ? { viewKey: prevOpt.id } : {}),
        });
      });

      messages.value = Array.from(byId.values()).sort(
        (a, b) => (a.createdAt || 0) - (b.createdAt || 0)
      );
    }

    function markOptimisticFailed(convId: string, tempIds: string[], errorText: string): void {
      if (activeConversationId.value !== convId) return;
      const tempSet = new Set(tempIds);
      messages.value = messages.value.map((m) =>
        tempSet.has(m.id) ? { ...m, pending: false, failed: true, errorText } : m
      );
    }

    function removeMessagesByDocIds(convId: string, docIds: string[]): void {
      if (activeConversationId.value !== convId) return;
      const idSet = new Set(docIds);
      messages.value = messages.value.filter((m) => !idSet.has(m.id));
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

    /** Lấy một lần thông tin khách cũ mà các danh sách đang tải không có */
    async function loadSaved(convId: string): Promise<void> {
      try {
        const found = await readConversation(convId);
        if (activeConversationId.value !== convId || findConversation(convId)) return;
        if (found) saved.value = found;
        else onGone?.();
      } catch (err) {
        console.warn('[Inbox] Không đọc được cuộc trò chuyện:', (err as Error).message);
      }
    }
    if (onGone) {
      watch(
        () => {
          const id = activeConversationId.value;
          return { id, listed: id ? findConversation(id) : null, ready: listsReady.value };
        },
        ({ id, listed, ready }) => {
          if (listed) saved.value = listed;
          else if (id && ready && saved.value?.id !== id) void loadSaved(id);
        },
        { immediate: true }
      );
    }

    function halt(): void {
      unsubMsgs?.();
      unsubMsgs = null;
    }
    function empty(): void {
      messages.value = [];
    }
    function patchSaved(patch: Partial<ConversationDoc>): void {
      if (saved.value) saved.value = { ...saved.value, ...patch };
    }
    function relabel(): void {
      if (saved.value) saved.value = withName(saved.value);
    }

    return {
      reading,
      isReading,
      gone: onGone || (() => selectConversation(null)),
      appendMessages,
      attach,
      applyChange,
      halt,
      empty,
      patchSaved,
      relabel,
      edit: {
        mergeLocalMessages,
        replaceOptimisticMessages,
        markOptimisticFailed,
        removeMessagesByDocIds,
        patchLocalMessage,
        removeLocalMessage,
      },
      open: {
        activeConversationId,
        activeConversation,
        pendingJumpMsgId,
        chatShown,
        messages,
        selectConversation,
        peekConversation,
        isOpenedHidden,
        openConversationAtMessage,
        mergeLatestPage,
        historyCuts,
        mergeOlderPage,
      },
    };
  }
  type Session = ReturnType<typeof createSession>;

  const main = createSession();
  const { activeConversationId, selectConversation } = main.open;
  sessions.value = [main];

  /** Mở thêm một hội thoại cho một ô, không đụng tới trang Inbox */
  function openPane(convId: string, onGone: () => void) {
    const scope = effectScope(true);
    const session = scope.run(() => createSession(onGone)) as Session;
    sessions.value = [...sessions.value, session];
    session.open.selectConversation(convId);
    return {
      open: session.open,
      setReading(on: boolean): void {
        session.reading.value = on;
      },
      close(): void {
        session.open.selectConversation(null);
        sessions.value = sessions.value.filter((x) => x !== session);
        scope.stop();
      },
    };
  }

  /** Sửa tin ở mọi khung đang mở hội thoại đó. Gửi xong thì khung có khi đã chuyển sang người khác. */
  type Edits = Session['edit'];
  const everywhere =
    <K extends keyof Edits>(name: K) =>
    (...args: Parameters<Edits[K]>): void => {
      for (const x of openIn(args[0]))
        (x.edit[name] as (...a: Parameters<Edits[K]>) => void)(...args);
    };
  const mergeLocalMessages = everywhere('mergeLocalMessages');
  const replaceInPanes = everywhere('replaceOptimisticMessages');
  function replaceOptimisticMessages(
    ...args: Parameters<Edits['replaceOptimisticMessages']>
  ): void {
    replaceInPanes(...args);
    const [convId, tempIds, real] = args;
    const sent = sentRows.get(convId);
    if (!sent?.tempIds.some((id) => tempIds.includes(id))) return;
    sent.sentId = Math.max(0, ...real.map((m) => m.telegramMsgId || 0)) || undefined;
  }
  const failInPanes = everywhere('markOptimisticFailed');
  function markOptimisticFailed(...args: Parameters<Edits['markOptimisticFailed']>): void {
    failInPanes(...args);
    const [convId, tempIds] = args;
    const sent = sentRows.get(convId);
    if (!sent?.tempIds.some((id) => tempIds.includes(id))) return;
    // Chưa gửi được thì danh sách trở lại tin trước đó
    sentRows.delete(convId);
    const { lastMessageText, lastMessageSender, lastMessageOut, lastMessageAt } = sent.before;
    patchLocalConversation(convId, {
      lastMessageText,
      lastMessageSender,
      lastMessageOut,
      lastMessageAt,
      lastMessageId: sent.before.lastMessageId ?? null,
      lastMessageRead: sent.before.lastMessageRead,
    });
  }
  const removeInPanes = everywhere('removeMessagesByDocIds');
  function removeMessagesByDocIds(convId: string, docIds: string[]): void {
    removeInPanes(convId, docIds);
    if (sentRows.get(convId)?.tempIds.some((id) => docIds.includes(id))) sentRows.delete(convId);
  }
  const patchLocalMessage = everywhere('patchLocalMessage');
  const removeLocalMessage = everywhere('removeLocalMessage');

  function appendOptimisticMessages(
    convId: string,
    optimisticMsgs: MessageDoc[],
    previewSnippet?: string
  ): void {
    if (optimisticMsgs.length === 0) return;
    for (const x of openIn(convId)) x.appendMessages(optimisticMsgs);

    // Optimistically update ConversationList preview snippet at 0ms too
    const conv = findConversation(convId) || openIn(convId)[0]?.open.activeConversation.value;
    if (conv && previewSnippet !== undefined) {
      const now = optimisticMsgs[optimisticMsgs.length - 1]?.createdAt || Date.now();
      const shown: Partial<ConversationDoc> = {
        lastMessageText: previewSnippet,
        lastMessageSender: optimisticMsgs[0]?.senderName || conv.accountNick,
        lastMessageOut: true,
        lastMessageAt: now,
        // Chưa có mã tin mới, để mã cũ thì tin này bị coi là đã xem
        lastMessageId: null,
        lastMessageRead: false,
        unreadCount: 0,
        updatedAt: now,
      };
      sentRows.set(convId, {
        before: sentRows.get(convId)?.before || conv,
        shown,
        tempIds: optimisticMsgs.map((m) => m.id),
      });
      upsertLocalConversation({ ...conv, ...shown });
    }
  }

  async function readConversation(convId: string): Promise<ConversationDoc | null> {
    if (bookMode.value === 'direct') {
      const found = await bookChat(convId);
      return found && withName(found);
    }
    const snap = await getDoc(doc(db, 'conversations', convId));
    if (!snap.exists()) return null;
    return withName({ id: snap.id, ...(snap.data() as Omit<ConversationDoc, 'id'>) });
  }

  function showRecent(next: ConversationDoc[]): void {
    // Trigger foreground chime + desktop notification on truly new incoming messages
    if (initialConvsLoaded) {
      for (const c of next) {
        const prevTs = lastSeenTimestamps.get(c.id) || 0;
        if (c.lastMessageAt > prevTs && !c.lastMessageOut && (c.unreadCount || 0) > 0) {
          triggerLocalAlert(withName(c));
        }
      }
    }
    for (const c of next) lastSeenTimestamps.set(c.id, c.lastMessageAt || 0);
    initialConvsLoaded = true;
    recentConversations.value = withWatched(next);
    listsReady.value = true;
  }

  const byTime = (a: ConversationDoc, b: ConversationDoc): number =>
    (b.lastMessageAt || 0) - (a.lastMessageAt || 0);

  /** Danh sách lấy thẳng từ điện thoại vừa đổi */
  function showBook(): void {
    const all = bookChats().sort(byTime);
    showRecent(all.slice(0, RECENT));
    pinnedConversations.value = withWatched(all.filter((c) => c.pinned));
    unreadConversations.value = withWatched(all.filter((c) => c.unreadCount > 0));
    const next = { ...conversationsByAccount.value };
    for (const id of accountsWanted) {
      if (isBookWatched(id)) next[id] = withWatched(all.filter((c) => c.accountId === id));
    }
    conversationsByAccount.value = next;
  }

  /** Bản dự phòng trên Firebase, chỉ đọc khi không gọi được điện thoại */
  function startReserve(): void {
    const accountsStore = useAccountsStore();

    if (!unsubConvs) {
      unsubConvs = keepListening(
        (onError) =>
          onSnapshot(
            query(collection(db, 'conversations'), orderBy('lastMessageAt', 'desc'), limit(RECENT)),
            (snap) => {
              showRecent(
                snap.docs.map((d) => ({
                  id: d.id,
                  ...(d.data() as Omit<ConversationDoc, 'id'>),
                }))
              );
            },
            onError
          ),
        (err) => accountsStore.handleFirestoreError(err)
      );
    }

    if (!unsubPinned) {
      unsubPinned = keepListening(
        (onError) =>
          onSnapshot(
            query(collection(db, 'conversations'), where('pinned', '==', true), limit(200)),
            (snap) => {
              pinnedConversations.value = withWatched(
                snap.docs.map((d) => ({
                  id: d.id,
                  ...(d.data() as Omit<ConversationDoc, 'id'>),
                }))
              );
            },
            onError
          ),
        (err) => accountsStore.handleFirestoreError(err)
      );
    }

    if (!unsubUnread) {
      unsubUnread = keepListening(
        (onError) =>
          onSnapshot(
            query(collection(db, 'conversations'), where('unreadCount', '>', 0), limit(200)),
            (snap) => {
              unreadConversations.value = withWatched(
                snap.docs.map((d) => ({
                  id: d.id,
                  ...(d.data() as Omit<ConversationDoc, 'id'>),
                }))
              );
            },
            onError
          ),
        (err) => accountsStore.handleFirestoreError(err)
      );
    }
    for (const id of accountsWanted) listenAccount(id);
  }

  function stopReserve(): void {
    unsubConvs?.();
    unsubConvs = null;
    unsubPinned?.();
    unsubPinned = null;
    unsubUnread?.();
    unsubUnread = null;
    for (const u of accountConvUnsubs.values()) u();
    accountConvUnsubs.clear();
  }

  function start(): void {
    closeBook ??= openTelegramBook({
      onMode: (mode) => {
        if (mode === 'reserve') startReserve();
        else stopReserve();
        if (mode === 'direct') {
          // Các nick bấm xem lúc còn đọc bản dự phòng
          for (const id of accountsWanted) void watchBookAccount(id);
        } else for (const x of sessions.value) x.attach();
      },
      onChats: showBook,
      onMessages: (changes) => {
        for (const change of changes) {
          if (change.cleared || change.gone.length) messageCache.drop(change.conv);
          for (const x of openIn(change.conv)) x.applyChange(change);
        }
      },
      onReload: () => {
        for (const x of sessions.value) x.attach();
      },
    });

    if (!unsubQuickReplies) {
      unsubQuickReplies = onSnapshot(
        query(collection(db, 'quick_replies'), orderBy('shortcut', 'asc')),
        (snap) => {
          library.value = snap.docs.map((d) => {
            const data = d.data() as Omit<QuickReplyDoc, 'id'>;
            return { ...data, id: d.id, shortcut: data.shortcut || '', title: data.title || '' };
          });
        }
      );
    }

    if (!unsubSettings) {
      unsubSettings = onSnapshot(doc(db, 'settings', 'notifications'), (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<NotificationSettingsDoc>;
          notifSettings.value = {
            ...notifSettings.value,
            ...data,
            displayFormat: normalizeNotificationDisplaySettings(data.displayFormat),
          };
          // Auto-register FCM token silently on already-permitted devices (e.g. installed PWA)
          const effectiveKey = getEffectiveVapidKey();
          if (effectiveKey && (!fcmTokenRegistered.value || lastSyncedVapidKey !== effectiveKey)) {
            void recheckFcmToken(true);
          }
        }
      });
    }

    // Attempt early silent FCM token sync if permission was already granted and VAPID key is cached locally
    void recheckFcmToken(true);
    document.addEventListener('visibilitychange', onAppVisible);
    window.addEventListener('pageshow', onAppVisible);

    if (!unsubAutoReply) {
      unsubAutoReply = onSnapshot(doc(db, 'settings', 'auto_reply'), (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<AutoReplySettingsDoc>;
          const normalizedByAccount: Record<string, AutoReplyRuleConfig> = {};
          if (data.byAccount && typeof data.byAccount === 'object') {
            for (const [accId, rule] of Object.entries(data.byAccount)) {
              normalizedByAccount[accId] = {
                ...createDefaultAutoReplyRule(),
                ...rule,
              };
            }
          }
          autoReplySettings.value = {
            defaultRule: {
              ...createDefaultAutoReplyRule(),
              ...(data.defaultRule || {}),
              useDefault: false,
            },
            byAccount: normalizedByAccount,
            updatedAt: Number(data.updatedAt || Date.now()),
          };
        }
      });
    }
  }

  function watchAccountConversations(accountId: string): void {
    if (!accountId || accountId === 'all') return;
    accountsWanted.add(accountId);
    if (bookMode.value === 'reserve') listenAccount(accountId);
    else void watchBookAccount(accountId);
  }

  function listenAccount(accountId: string): void {
    if (accountConvUnsubs.has(accountId)) return;
    const unsub = keepListening((onError) =>
      onSnapshot(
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
            [accountId]: withWatched(list),
          };
        },
        onError
      )
    );
    accountConvUnsubs.set(accountId, unsub);
  }

  function stop(): void {
    document.removeEventListener('visibilitychange', onAppVisible);
    window.removeEventListener('pageshow', onAppVisible);
    closeBook?.();
    closeBook = null;
    stopReserve();
    accountsWanted.clear();
    for (const x of sessions.value) x.halt();
    messageCache.clear();
    reads.clear();
    unsubQuickReplies?.();
    unsubQuickReplies = null;
    unsubSettings?.();
    unsubSettings = null;
    unsubAutoReply?.();
    unsubAutoReply = null;
    sentRows.clear();
    initialConvsLoaded = false;
    listsReady.value = false;
    fcmTokenRegistered.value = false;
    lastSyncedVapidKey = '';
    useMessagePopupStore().dismissAll();
  }

  async function saveConversation(
    convId: string,
    patch: { note?: string; unreadCount?: number }
  ): Promise<void> {
    if (bookMode.value === 'direct') await saveBookChat(convId, patch);
    else await updateDoc(doc(db, 'conversations', convId), { ...patch, updatedAt: Date.now() });
  }

  /** Bỏ trống convId là bỏ hết */
  function dropKeptUnread(convId?: string): void {
    if (!convId) keptUnread.value = {};
    else delete keptUnread.value[convId];
  }

  /** Worker đưa số chưa đọc về 0 mỗi khi tải tin, nên phải đặt lại nếu khách chưa được báo đã xem */
  function restoreKeptUnread(convId: string, unreadCount = keptUnread.value[convId]): void {
    if (!unreadCount) return;
    patchLocalConversation(convId, { unreadCount });
    saveConversation(convId, { unreadCount }).catch((err) =>
      console.warn('[Inbox] Không giữ được số chưa đọc:', (err as Error).message)
    );
  }

  function upsertLocalConversation(given: ConversationDoc): void {
    const conv = withName(given);
    const idx = recentConversations.value.findIndex((c) => c.id === conv.id);
    if (idx >= 0) {
      const next = [...recentConversations.value];
      next[idx] = { ...next[idx], ...conv };
      recentConversations.value = next;
    } else {
      recentConversations.value = [conv, ...recentConversations.value];
    }

    const pIdx = pinnedConversations.value.findIndex((c) => c.id === conv.id);
    if (conv.pinned) {
      if (pIdx >= 0) {
        const nextPin = [...pinnedConversations.value];
        nextPin[pIdx] = { ...nextPin[pIdx], ...conv };
        pinnedConversations.value = nextPin;
      } else {
        pinnedConversations.value = [conv, ...pinnedConversations.value];
      }
    } else if (pIdx >= 0 && conv.pinned === false) {
      pinnedConversations.value = pinnedConversations.value.filter((c) => c.id !== conv.id);
    }

    const accList = conversationsByAccount.value[conv.accountId];
    if (accList) {
      const aIdx = accList.findIndex((c) => c.id === conv.id);
      const nextAcc = [...accList];
      if (aIdx >= 0) nextAcc[aIdx] = { ...nextAcc[aIdx], ...conv };
      else nextAcc.unshift(conv);
      conversationsByAccount.value = {
        ...conversationsByAccount.value,
        [conv.accountId]: nextAcc,
      };
    }
  }

  function patchLocalConversation(convId: string, patch: Partial<ConversationDoc>): void {
    recentConversations.value = recentConversations.value.map((c) =>
      c.id === convId ? { ...c, ...patch } : c
    );
    if (patch.pinned === false) {
      pinnedConversations.value = pinnedConversations.value.filter((c) => c.id !== convId);
    } else if (patch.pinned === true) {
      const existsInPinned = pinnedConversations.value.some((c) => c.id === convId);
      if (existsInPinned) {
        pinnedConversations.value = pinnedConversations.value.map((c) =>
          c.id === convId ? { ...c, ...patch } : c
        );
      } else {
        const source =
          recentConversations.value.find((c) => c.id === convId) ||
          openIn(convId)[0]?.open.activeConversation.value;
        if (source && source.id === convId) {
          pinnedConversations.value = [{ ...source, ...patch }, ...pinnedConversations.value];
        }
      }
    } else {
      pinnedConversations.value = pinnedConversations.value.map((c) =>
        c.id === convId ? { ...c, ...patch } : c
      );
    }
    unreadConversations.value = unreadConversations.value.map((c) =>
      c.id === convId ? { ...c, ...patch } : c
    );
    const updatedByAcc: Record<string, ConversationDoc[]> = {};
    for (const [accId, list] of Object.entries(conversationsByAccount.value)) {
      updatedByAcc[accId] = list.map((c) => (c.id === convId ? { ...c, ...patch } : c));
    }
    conversationsByAccount.value = updatedByAcc;
    for (const x of openIn(convId)) x.patchSaved(patch);
  }

  function clearLocalMessages(convId: string): void {
    messageCache.drop(convId);
    for (const x of openIn(convId)) x.empty();
    patchLocalConversation(convId, { lastMessageText: '', unreadCount: 0 });
  }

  function removeLocalConversation(convId: string): void {
    recentConversations.value = recentConversations.value.filter((c) => c.id !== convId);
    pinnedConversations.value = pinnedConversations.value.filter((c) => c.id !== convId);
    unreadConversations.value = unreadConversations.value.filter((c) => c.id !== convId);
    const updatedByAcc: Record<string, ConversationDoc[]> = {};
    for (const [accId, list] of Object.entries(conversationsByAccount.value)) {
      updatedByAcc[accId] = list.filter((c) => c.id !== convId);
    }
    conversationsByAccount.value = updatedByAcc;
    for (const x of openIn(convId)) x.gone();
    messageCache.drop(convId);
  }

  function triggerLocalAlert(c: ConversationDoc): void {
    // Respect per-chat/group mute AND master Archive mute
    if (c.hushed || isConversationMuted(c)) return;

    const displayFmt = normalizeNotificationDisplaySettings(notifSettings.value.displayFormat);
    const extFmt = getEffectiveExternalFormat(displayFmt);
    const isAccountMutedInFormat = Boolean(displayFmt.byAccount?.[c.accountId]?.muted);
    if (isAccountMutedInFormat) return;

    if (notifSettings.value.soundEnabled) {
      void playRingtone(notifSettings.value.ringtoneId);
    }

    const isOnInboxRoute =
      typeof window === 'undefined' || window.location.pathname.startsWith('/inbox');
    const isViewingThisChat =
      !document.hidden && openIn(c.id).some((x) => x !== main || isOnInboxRoute);

    // 1. In-app floating popup banner (works on Mobile/iOS/Android/Desktop without OS permission)
    if (
      notifSettings.value.browserNotifEnabled &&
      displayFmt.inApp.enabled &&
      !document.hidden &&
      !isViewingThisChat
    ) {
      useMessagePopupStore().pushFromConversation(c, displayFmt);
    }

    // 2. OS / Browser / PWA system notification
    if (
      notifSettings.value.browserNotifEnabled &&
      extFmt.enabled &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      // Trên Safari/iOS, Service Worker đã tự hiện thông báo push, hiện thêm ở đây sẽ bị báo 2 lần
      !(detectIsAppleWebKit() && fcmTokenRegistered.value) &&
      (document.hidden || !isViewingThisChat)
    ) {
      const formatted = formatNotificationContent(
        extFmt,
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
        'external',
        displayFmt.byAccount
      );
      if (!formatted.muted) {
        void showSystemNotification({
          title: formatted.title,
          body: formatted.body,
          tag: extFmt.groupByChat ? c.id : `${c.id}_${Date.now()}`,
          conversationId: c.id,
          platform: 'telegram',
          onClickFallback: () => selectConversation(c.id),
        });
      }
    }
  }

  function getEffectiveVapidKey(): string {
    const fromSettings = (notifSettings.value.fcmVapidKey || '').trim();
    if (fromSettings) return fromSettings;
    const fromLocal = (localStorage.getItem(VAPID_STORAGE_KEY) || '').trim();
    if (fromLocal) return fromLocal;
    return (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
  }

  async function saveVapidKey(key: string): Promise<void> {
    const cleaned = key.trim();
    if (cleaned) {
      localStorage.setItem(VAPID_STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(VAPID_STORAGE_KEY);
    }
    await saveNotificationSettings({ fcmVapidKey: cleaned });
    if (cleaned) {
      void syncFcmTokenSilently(cleaned);
    }
  }

  /** Chỉ ghi đúng phần vừa đổi, để không đè cài đặt khác khi trang chưa tải xong. */
  async function saveNotificationSettings(patch: Partial<NotificationSettingsDoc>): Promise<void> {
    const before = notifSettings.value;
    notifSettings.value = { ...before, ...patch };
    if (typeof patch.fcmVapidKey === 'string') {
      const cleaned = patch.fcmVapidKey.trim();
      if (cleaned) localStorage.setItem(VAPID_STORAGE_KEY, cleaned);
      else localStorage.removeItem(VAPID_STORAGE_KEY);
    }
    try {
      await setDoc(doc(db, 'settings', 'notifications'), patch, { merge: true });
    } catch (err) {
      const old = Object.fromEntries(
        Object.keys(patch).map((k) => [k, before[k as keyof NotificationSettingsDoc]])
      );
      notifSettings.value = { ...notifSettings.value, ...old };
      throw err;
    }
  }

  /** Writes only the display format config so it never overwrites other notification rules. */
  async function saveDisplayFormat(displayFormat: NotificationDisplaySettings): Promise<void> {
    const normalized = normalizeNotificationDisplaySettings(displayFormat);
    notifSettings.value = { ...notifSettings.value, displayFormat: normalized };
    await setDoc(
      doc(db, 'settings', 'notifications'),
      { displayFormat: normalized },
      { merge: true }
    );
  }

  /** Writes only the sound fields, so it can never overwrite settings that have not loaded yet. */
  async function saveSoundSettings(
    patch: Partial<Pick<NotificationSettingsDoc, 'ringtoneId' | 'soundEnabled'>>
  ): Promise<void> {
    notifSettings.value = { ...notifSettings.value, ...patch };
    await setDoc(doc(db, 'settings', 'notifications'), patch, { merge: true });
  }

  async function saveAutoReplySettings(next: AutoReplySettingsDoc): Promise<void> {
    const payload: AutoReplySettingsDoc = {
      defaultRule: { ...next.defaultRule, useDefault: false },
      byAccount: { ...next.byAccount },
      updatedAt: Date.now(),
    };
    autoReplySettings.value = payload;
    // Push directly to Worker (0ms instant apply even if Firestore quota hits cap) + persist in Firestore
    await Promise.allSettled([
      dispatchWorkerCommand('update_auto_reply_settings', {
        settings: payload,
      }),
      setDoc(doc(db, 'settings', 'auto_reply'), payload, { merge: true }),
    ]);
  }

  async function sendTestNotification(): Promise<string> {
    const displayFmt = normalizeNotificationDisplaySettings(notifSettings.value.displayFormat);
    const extFmt = getEffectiveExternalFormat(displayFmt);
    const firstAcc = useAccountsStore().orderedAccounts[0];

    // Always show the in-app floating popup banner immediately using the user's configured format
    useMessagePopupStore().pushTestPopup(
      displayFmt,
      firstAcc ? { id: firstAcc.id, nick: firstAcc.nick, color: firstAcc.color } : undefined
    );

    if (!('Notification' in window)) {
      return 'Đã hiện popup nổi trong app! (Trình duyệt này chưa hỗ trợ thông báo đẩy hệ điều hành khi tắt app.)';
    }
    if (Notification.permission !== 'granted') {
      const perm = await Notification.requestPermission();
      refreshNotificationPermission();
      if (perm !== 'granted') {
        return 'Đã hiện popup nổi trong app! (Chưa cấp quyền thông báo hệ điều hành cho trình duyệt.)';
      }
    }
    const extPreview = formatNotificationContent(
      extFmt,
      {
        accountId: firstAcc?.id,
        isPrivate: true,
        isArchived: false,
        accountNick: firstAcc?.nick || 'Sale 1',
        senderName: 'Minh Anh',
        chatTitle: 'Minh Anh',
        messageText: 'Thông báo tin nhắn Telegram trên thiết bị này đang hoạt động ổn định!',
        unreadCount: 1,
      },
      'external',
      displayFmt.byAccount
    );
    const ok = await showSystemNotification({
      title: extPreview.title,
      body: extPreview.body,
      tag: 'telehub-test-notif',
      platform: 'telegram',
    });
    if (!ok) {
      return 'Đã hiện popup nổi trong app! (Không thể đẩy thêm thông báo hệ điều hành trên trình duyệt này.)';
    }
    return 'Đã gửi cả popup nổi trong app và thông báo hệ điều hành!';
  }

  async function registerFcmTokenWithVapid(vapidKey: string): Promise<string> {
    const messaging = await getFirebaseMessaging();
    if (!messaging) {
      throw new Error(
        'Trình duyệt hiện tại chưa hỗ trợ FCM Push nền (cần HTTPS, Chrome/Edge hoặc iOS 16.4+ mở từ icon ngoài Màn hình chính).'
      );
    }

    let swReg =
      (await registerAppServiceWorker()) ||
      (await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/' }));
    if (!swReg.active) {
      swReg = await navigator.serviceWorker.ready;
    }

    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg,
    });
    if (!token) {
      throw new Error(
        'Không lấy được FCM Token từ trình duyệt (kiểm tra lại VAPID Key hoặc quyền Push).'
      );
    }

    const docId = token.slice(0, 40).replace(/[^a-zA-Z0-9_-]/g, '_');
    const platform = detectIsIos()
      ? 'ios-pwa'
      : /Android/i.test(navigator.userAgent)
        ? 'android'
        : 'desktop';
    const prevDocId = localStorage.getItem(FCM_DOC_KEY) || '';
    const writtenAt = Number(localStorage.getItem(FCM_WRITTEN_AT_KEY) || 0);
    // Chỉ ghi Firestore khi token đổi hoặc quá 24h, đỡ tốn hạn mức miễn phí
    if (prevDocId !== docId || Date.now() - writtenAt > 24 * 60 * 60 * 1000) {
      await setDoc(
        doc(db, 'fcm_tokens', docId),
        {
          token,
          platform,
          standalone: detectIsStandalone(),
          userAgent: navigator.userAgent.slice(0, 140),
          updatedAt: Date.now(),
        },
        { merge: true }
      );
      localStorage.setItem(FCM_DOC_KEY, docId);
      localStorage.setItem(FCM_WRITTEN_AT_KEY, String(Date.now()));
      if (prevDocId && prevDocId !== docId) {
        void deleteDoc(doc(db, 'fcm_tokens', prevDocId)).catch(() => undefined);
      }
    }
    fcmTokenRegistered.value = true;
    fcmStatus.value = 'enabled';
    fcmLastError.value = '';
    lastSyncedVapidKey = vapidKey;
    return token;
  }

  async function syncFcmTokenSilently(customVapidKey?: string): Promise<boolean> {
    if (fcmSyncInFlight || typeof window === 'undefined') return false;
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    if (detectIsIos() && !detectIsStandalone()) return false;

    const vapidKey = (customVapidKey || getEffectiveVapidKey()).trim();
    if (!vapidKey) return false;
    if (fcmTokenRegistered.value && lastSyncedVapidKey === vapidKey) return true;

    fcmSyncInFlight = true;
    try {
      await registerFcmTokenWithVapid(vapidKey);
      return true;
    } catch (err) {
      fcmTokenRegistered.value = false;
      fcmLastError.value = (err as Error)?.message || String(err);
      return false;
    } finally {
      fcmSyncInFlight = false;
    }
  }

  function onAppVisible(): void {
    if (!document.hidden) void recheckFcmToken();
  }

  /** Mỗi lần mở lại app: kiểm tra đăng ký push còn sống không, mất thì tự đăng ký lại. */
  async function recheckFcmToken(force = false): Promise<void> {
    if (fcmSyncInFlight || typeof window === 'undefined') return;
    if (!force && Date.now() - lastFcmCheckAt < FCM_RECHECK_GAP_MS) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (detectIsIos() && !detectIsStandalone()) return;
    const vapidKey = getEffectiveVapidKey();
    if (!vapidKey) return;

    fcmSyncInFlight = true;
    lastFcmCheckAt = Date.now();
    try {
      const savedDocId = localStorage.getItem(FCM_DOC_KEY);
      if (savedDocId) {
        const snap = await getDocFromServer(doc(db, 'fcm_tokens', savedDocId)).catch(() => null);
        if (snap && !snap.exists()) {
          // Worker đã xoá token vì FCM báo chết: huỷ subscription cũ để getToken() cấp token mới
          const reg = await registerAppServiceWorker();
          const sub = await reg?.pushManager.getSubscription();
          await sub?.unsubscribe();
          localStorage.removeItem(FCM_DOC_KEY);
        }
      }
      // getToken() tự tạo lại subscription nếu iOS đã thu hồi
      await registerFcmTokenWithVapid(vapidKey);
    } catch (err) {
      fcmTokenRegistered.value = false;
      fcmLastError.value = (err as Error)?.message || String(err);
    } finally {
      fcmSyncInFlight = false;
    }
  }

  async function enableBrowserAndFcmPush(customVapidKey?: string): Promise<string> {
    if (detectIsIos() && !detectIsStandalone()) {
      throw new Error(
        'Trên iPhone/iPad: bấm nút Chia sẻ (↑) → "Thêm vào MH chính", sau đó mở app SUPER SONAI từ biểu tượng ngoài màn hình chính rồi bấm bật lại thông báo.'
      );
    }

    if (!('Notification' in window)) {
      fcmStatus.value = 'unsupported';
      refreshNotificationPermission();
      throw new Error('Trình duyệt không hỗ trợ Web Notification');
    }

    const permission = await Notification.requestPermission();
    refreshNotificationPermission();
    if (permission !== 'granted') {
      fcmStatus.value = 'denied';
      throw new Error('Bạn đã từ chối quyền thông báo trên thiết bị');
    }

    if (typeof customVapidKey === 'string' && customVapidKey.trim()) {
      await saveVapidKey(customVapidKey.trim()).catch(() => {
        localStorage.setItem(VAPID_STORAGE_KEY, customVapidKey.trim());
      });
    }

    const vapidKey = (customVapidKey || getEffectiveVapidKey()).trim();
    if (!vapidKey) {
      fcmStatus.value = 'enabled';
      fcmTokenRegistered.value = false;
      return 'Đã bật thông báo khi mở app! Nhập thêm Firebase Web Push VAPID Key bên dưới để nhận thông báo đẩy kể cả khi tắt app/khóa màn hình.';
    }

    try {
      localStorage.removeItem(FCM_WRITTEN_AT_KEY); // Bấm bật tay thì luôn ghi lại token
      await registerFcmTokenWithVapid(vapidKey);
      return 'Đã kích hoạt Push nền (FCM) thành công! Điện thoại sẽ nhận thông báo tin nhắn kể cả khi thoát app hoặc khóa màn hình.';
    } catch (err) {
      const msg = (err as Error)?.message || 'Không đăng ký được FCM Token';
      fcmTokenRegistered.value = false;
      fcmLastError.value = msg;
      throw new Error(`Không thể đăng ký Push nền (FCM): ${msg}`);
    }
  }

  async function saveQuickReply(
    data: Omit<QuickReplyDoc, 'id' | 'updatedAt'>,
    id?: string
  ): Promise<void> {
    const payload = {
      shortcut: data.shortcut.replace(/^\/+/, '').trim().toLowerCase(),
      title: data.title.trim(),
      accountId: data.accountId || 'all',
      content: data.content,
      // Firestore không nhận giá trị undefined
      attachments: JSON.parse(JSON.stringify(data.attachments || [])) as MediaAttachment[],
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
    await saveConversation(convId, { note });
  }

  return {
    ...main.open,
    openPane,
    findConversation,
    listsReady,
    conversations,
    unreadConversations,
    conversationsByAccount,
    stealthRead,
    keptUnread,
    library,
    quickReplies,
    notifSettings,
    autoReplySettings,
    autoReplyEnabledCount,
    fcmStatus,
    fcmTokenRegistered,
    fcmLastError,
    totalUnread,
    otherUnreadCount,
    unreadByAccount,
    isConversationMuted,
    shouldCountUnread,
    start,
    stop,
    watchAccountConversations,
    dropKeptUnread,
    restoreKeptUnread,
    mergeLocalMessages,
    appendOptimisticMessages,
    replaceOptimisticMessages,
    markOptimisticFailed,
    removeMessagesByDocIds,
    patchLocalMessage,
    removeLocalMessage,
    upsertLocalConversation,
    patchLocalConversation,
    clearLocalMessages,
    removeLocalConversation,
    saveNotificationSettings,
    saveSoundSettings,
    saveDisplayFormat,
    saveAutoReplySettings,
    getEffectiveVapidKey,
    saveVapidKey,
    sendTestNotification,
    syncFcmTokenSilently,
    enableBrowserAndFcmPush,
    saveQuickReply,
    deleteQuickReply,
    saveConversationNote,
  };
});
