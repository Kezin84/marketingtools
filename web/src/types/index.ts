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
  isPremium?: boolean;
  hasPhoto?: boolean;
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
  replyToMsgId?: number | null;
  replyPreview?: string | null;
  reactions?: MessageReactionItem[];
  triggerReason?: string | null;
  editedAt?: number | null;
  createdAt: number;
}

export interface GroupMemberItem {
  id: string;
  name: string;
  username: string | null;
  hasPhoto: boolean;
  isBot?: boolean;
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
  updatedAt: number;
}

export interface WorkerHeartbeatDoc {
  online: boolean;
  hostname?: string;
  accountsTotal?: number;
  accountsConnected?: number;
  lastHeartbeatAt?: number;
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
  browserNotifEnabled: boolean;
  alertBotEnabled: boolean;
  alertBotToken: string;
  alertBotChatId: string;
}
