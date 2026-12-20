export type AccountConnectionStatus =
  | 'offline'
  | 'connecting'
  | 'online'
  | 'flood_wait'
  | 'error';

export type AccountAuthState =
  | 'unauthenticated'
  | 'awaiting_code'
  | 'awaiting_password'
  | 'authenticated';

export interface AccountDoc {
  id: string;
  nick: string;
  phoneMasked: string;
  phoneCountry: string;
  color: string;
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
  langCode: string;
  hasSession: boolean;
  status: AccountConnectionStatus;
  authState: AccountAuthState;
  telegramUserId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  bio?: string;
  isPremium?: boolean;
  hasPhoto?: boolean;
  avatarUpdatedAt?: number;
  proxyEnabled: boolean;
  proxySummary?: string;
  dialogsCount?: number;
  floodWaitUntil?: number | null;
  spamStatus?: string | null;
  lastError?: string | null;
  lastSyncedAt?: number | null;
  updatedAt: number;
}

export interface ForumTopicInfo {
  id: number;
  title: string;
  closed?: boolean;
}

export interface DialogDoc {
  id: string;
  accountId: string;
  title: string;
  username?: string | null;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  isForum: boolean;
  topics: ForumTopicInfo[];
  participantsCount?: number | null;
  canSendMessages: boolean;
  slowModeSeconds?: number | null;
  unreadCount: number;
  unreadMentionsCount?: number;
  archived?: boolean;
  pinned?: boolean;
  pinnedOrder?: number | null;
  muted?: boolean;
  muteUntil?: number | null;
  folderId?: number;
  hasPhoto?: boolean;
  lastMessageAt?: number;
  lastMessageText?: string;
  watchInbox: boolean;
  tags: string[];
  updatedAt: number;
}

export interface ConversationDoc {
  id: string;
  accountId: string;
  accountNick: string;
  accountColor: string;
  chatId: string;
  chatTitle: string;
  chatUsername?: string | null;
  chatType: 'private' | 'group' | 'supergroup' | 'channel';
  category: 'dm' | 'mention_reply' | 'group';
  archived?: boolean;
  pinned?: boolean;
  pinnedOrder?: number | null;
  muted?: boolean;
  muteUntil?: number | null;
  folderId?: number;
  hasPhoto?: boolean;
  lastMessageText: string;
  lastMessageSender: string;
  lastMessageOut: boolean;
  lastMessageAt: number;
  lastMessageId?: number | null;
  readOutboxMaxId?: number | null;
  lastMessageRead?: boolean;
  lastTriggerReason?: string;
  unreadCount: number;
  unreadMentionsCount?: number;
  note?: string;
  updatedAt: number;
}

export interface MessageReactionItem {
  emoji: string;
  count: number;
  chosen: boolean;
  recentPeerIds?: string[];
}

export interface MessageDoc {
  id: string;
  telegramMsgId: number;
  accountId: string;
  chatId: string;
  senderId?: string | null;
  senderName: string;
  senderUsername?: string | null;
  senderHasPhoto?: boolean;
  isOutgoing: boolean;
  text: string;
  html: string;
  mediaKind?: string | null;
  hasMedia?: boolean;
  groupedId?: string | null;
  replyToMsgId?: number | null;
  replyPreview?: string | null;
  reactions?: MessageReactionItem[];
  triggerReason?: string | null;
  editedAt?: number | null;
  createdAt: number;
  /** Client-only optimistic UI state while sending */
  pending?: boolean;
  failed?: boolean;
  errorText?: string;
  optimisticSrc?: string;
  retryPayload?: {
    html: string;
    attachments: MediaAttachment[];
    replyToMsgId: number | null;
    replyPreview: string | null;
  };
}

export interface GroupMemberItem {
  id: string;
  name: string;
  username: string | null;
  hasPhoto: boolean;
  isBot?: boolean;
}

export interface TelegramEntityProfile {
  kind: 'user' | 'group' | 'supergroup' | 'channel';
  id: string;
  title: string;
  firstName?: string;
  lastName?: string;
  username?: string | null;
  phone?: string | null;
  bio?: string;
  statusLabel?: string;
  isOnline?: boolean;
  isBot?: boolean;
  isPremium?: boolean;
  isVerified?: boolean;
  isScam?: boolean;
  isFake?: boolean;
  isForum?: boolean;
  hasPhoto?: boolean;
  participantsCount?: number;
  commonChatsCount?: number;
}

export interface MessageReaderItem {
  id: string;
  name: string;
  username: string | null;
  hasPhoto: boolean;
  readAt: number | null;
}

export interface OutboxReadStatusItem {
  readOutboxMaxId: number;
  lastMessageId: number | null;
  lastMessageOut: boolean | null;
  isRead: boolean;
  readers: MessageReaderItem[];
  checkedMsgId: number | null;
}

export interface MediaAttachment {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  kind: 'photo' | 'video' | 'document';
  spoiler?: boolean;
}

export interface NativeScheduledItem {
  id: string;
  accountId: string;
  chatId: string;
  chatTitle: string;
  telegramMsgId: number;
  scheduleDate: number; // unix seconds
  text: string;
  html: string;
  snippet: string;
  mediaKind: string | null;
  topMsgId: number | null;
  updatedAt: number;
}

export interface CampaignTarget {
  accountId: string;
  chatId: string;
  chatTitle: string;
  topMsgId?: number | null;
  topicTitle?: string | null;
}

export interface ScheduledCampaignDoc {
  id: string;
  name: string;
  mode: 'once_multi' | 'daily' | 'weekly' | 'interval';
  enabled: boolean;
  html: string;
  attachments: MediaAttachment[];
  linkPreview: boolean;
  silent: boolean;
  invertMedia: boolean;
  targets: CampaignTarget[];
  timeOfDay?: string;
  daysOfWeek?: number[];
  intervalMinutes?: number;
  timezone: string;
  delayMinSec: number;
  delayMaxSec: number;
  nextRunAt: number | null;
  lastRunAt?: number | null;
  lastRunSummary?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CampaignLogDoc {
  id: string;
  startedAt: number;
  finishedAt: number;
  manualTrigger: boolean;
  sent: number;
  failed: number;
  total: number;
  summary: string;
  targets: Array<{
    accountId: string;
    chatId: string;
    chatTitle: string;
    status: 'sent' | 'failed';
    error?: string;
  }>;
}

export interface PostTemplateDoc {
  id: string;
  title: string;
  category: string;
  html: string;
  attachments: MediaAttachment[];
  linkPreview: boolean;
  silent: boolean;
  invertMedia: boolean;
  updatedAt: number;
}

export interface QuickReplyDoc {
  id: string;
  shortcut: string; // e.g. "menu", "stk", "ship"
  title: string;
  accountId: string; // "all" or specific accountId
  content: string;
  attachments?: MediaAttachment[];
  updatedAt: number;
}

export interface WorkerHeartbeatDoc {
  online: boolean;
  hostname?: string;
  accountsTotal?: number;
  accountsConnected?: number;
  lastHeartbeatAt?: number;
}

export type NotificationFormatPreset = 'full' | 'hide_content' | 'private' | 'custom';

export interface NotificationFormatProfile {
  preset: NotificationFormatPreset;
  showAccountNick: boolean;
  showSenderName: boolean;
  showMessagePreview: boolean;
  maxBodyLength: number;
  maskedTitle: string;
  maskedBody: string;
  dmTitleTemplate: string;
  groupTitleTemplate: string;
  bodyTemplate: string;
}

export interface InAppNotificationFormat extends NotificationFormatProfile {
  enabled: boolean;
  durationSec: number;
  showAvatar: boolean;
  showAccountBadge: boolean;
}

export interface ExternalNotificationFormat extends NotificationFormatProfile {
  enabled: boolean;
  groupByChat: boolean;
}

export interface AccountNotificationOverride {
  customLabel?: string;
  emoji?: string;
  muted?: boolean;
  customMaskedTitle?: string;
  customMaskedBody?: string;
}

export interface NotificationDisplaySettings {
  syncBoth: boolean;
  inApp: InAppNotificationFormat;
  external: ExternalNotificationFormat;
  byAccount?: Record<string, AccountNotificationOverride>;
}

export interface NotificationSettingsDoc {
  notifyDm: boolean;
  muteArchive: boolean;
  notifyArchivedDm: boolean;
  notifyGroupReply: boolean;
  notifyGroupMention: boolean;
  notifyWatchlistGroups: boolean;
  notifyArchivedGroups: boolean;
  keywords: string[];
  soundEnabled: boolean;
  ringtoneId: string;
  browserNotifEnabled: boolean;
  alertBotEnabled: boolean;
  alertBotToken: string;
  alertBotChatId: string;
  fcmVapidKey?: string;
  displayFormat?: NotificationDisplaySettings;
}

export interface AutoReplyRuleConfig {
  enabled: boolean;
  useDefault?: boolean;

  // 1. Greeting Message (New & Returning DM users)
  greetingEnabled: boolean;
  greetingForNew: boolean;
  greetingForReturning: boolean;
  returningDays: number;
  greetingHtml: string;
  greetingAttachments: MediaAttachment[];

  // 2. Scheduled Time-Window Auto-Reply (Custom hours + days of week)
  timedEnabled: boolean;
  timedStartTime: string; // HH:mm
  timedEndTime: string; // HH:mm (supports overnight wrap e.g. 22:00 -> 07:00)
  timedDaysOfWeek: number[]; // 0=Sun..6=Sat
  timedCooldownHours: number;
  timedPriorityOverGreeting: boolean;
  timedHtml: string;
  timedAttachments: MediaAttachment[];

  // 3. Natural timing & Anti-spam safety
  delayMinSec: number;
  delayMaxSec: number;
  simulateTyping: boolean;
  cancelIfManualReply: boolean;
  skipArchived: boolean;
  skipBots: boolean;
  skipOwnAccounts: boolean;
  excludedTargets: string[];
  timezone: string;
}

export interface AutoReplySettingsDoc {
  defaultRule: AutoReplyRuleConfig;
  byAccount: Record<string, AutoReplyRuleConfig>;
  updatedAt: number;
}

export interface AutoReplyActivityItem {
  id: string;
  accountId: string;
  accountNick: string;
  chatId: string;
  peerName: string;
  kind: 'greeting_new' | 'greeting_returning' | 'timed';
  status: 'sent' | 'cancelled_manual' | 'failed';
  error?: string;
  createdAt: number;
}

export interface KeywordMonitorAccountRule {
  enabled: boolean;
  scopeMode: 'all_groups' | 'selected_groups';
  selectedChatIds: string[];
  keywords: string[];
  excludeKeywords: string[];
  useGlobalKeywords: boolean;
  skipArchived: boolean;
  skipBots: boolean;
  skipOwnMessages: boolean;
}

export interface KeywordMonitorSettingsDoc {
  enabled: boolean;
  globalKeywords: string[];
  globalExcludeKeywords: string[];
  dedupeAcrossAccounts: boolean;
  botAlertEnabled: boolean;
  botToken: string;
  botChatId: string;
  maxHitsStored: number;
  byAccount: Record<string, KeywordMonitorAccountRule>;
  updatedAt: number;
}

export interface KeywordHitDoc {
  id: string;
  accountId: string;
  accountNick: string;
  accountColor: string;
  chatId: string;
  chatTitle: string;
  chatType: 'private' | 'group' | 'supergroup' | 'channel';
  chatUsername?: string | null;
  isForum?: boolean;
  archived?: boolean;
  telegramMsgId: number;
  senderId?: string | null;
  senderName: string;
  senderUsername?: string | null;
  senderHasPhoto?: boolean;
  text: string;
  html: string;
  mediaKind?: string | null;
  matchedKeywords: string[];
  botAlertSent: boolean;
  botAlertError?: string | null;
  read: boolean;
  createdAt: number;
}

export interface CrmTagDef {
  id: string;
  label: string;
  color: string;
}

export interface CrmCustomerDoc {
  convId: string;
  accountId: string;
  chatId: string;
  chatTitle: string;
  chatUsername?: string | null;
  chatType: 'private' | 'group' | 'supergroup' | 'channel';
  tags: string[];
  phone: string;
  address: string;
  note: string;
  updatedAt: number;
}

export interface CrmReminderDoc {
  id: string;
  convId: string;
  accountId: string;
  accountNick: string;
  accountColor: string;
  chatId: string;
  chatTitle: string;
  chatUsername?: string | null;
  chatType: 'private' | 'group' | 'supergroup' | 'channel';
  note: string;
  dueAt: number;
  status: 'pending' | 'due' | 'done';
  botNotifiedAt?: number | null;
  createdAt: number;
  updatedAt: number;
}
