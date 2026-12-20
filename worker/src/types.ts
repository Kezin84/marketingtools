export interface ProxyConfig {
  enabled: boolean;
  type: 'socks5' | 'socks4' | 'http';
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface VaultAccount {
  id: string;
  nick: string;
  phone: string;
  apiId: number;
  apiHash: string;
  sessionString: string;
  color: string;
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
  langCode: string;
  proxy?: ProxyConfig;
  createdAt: number;
  updatedAt: number;
}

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

export interface AccountPublicDoc {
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
  id: string; // Telegram peer numeric string (e.g. "-1001234567890")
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
  archived: boolean;
  pinned: boolean;
  muted: boolean;
  muteUntil?: number | null;
  folderId: number;
  hasPhoto: boolean;
  lastMessageAt?: number;
  lastMessageText?: string;
  watchInbox: boolean;
  tags: string[];
  updatedAt: number;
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

export interface PostPayload {
  html: string;
  attachments?: MediaAttachment[];
  linkPreview?: boolean;
  silent?: boolean;
  invertMedia?: boolean;
  topMsgId?: number | null;
  replyToMsgId?: number | null;
  replyPreview?: string | null;
  quoteText?: string | null;
  /** Unix timestamp in seconds for Telegram Native Schedule */
  scheduleDate?: number | null;
  /** Optional native Telegram repeat period in seconds (requires scheduleDate) */
  scheduleRepeatPeriod?: number | null;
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
  /** HH:mm in timezone (default Asia/Ho_Chi_Minh) for daily/weekly */
  timeOfDay?: string;
  /** 0 (Sun) - 6 (Sat) for weekly */
  daysOfWeek?: number[];
  /** Interval minutes for interval mode */
  intervalMinutes?: number;
  /** Timezone IANA string, default Asia/Ho_Chi_Minh */
  timezone: string;
  /** Random natural delay range between multiple targets */
  delayMinSec: number;
  delayMaxSec: number;
  /** Timestamp ms for next execution */
  nextRunAt: number | null;
  lastRunAt?: number | null;
  lastRunSummary?: string | null;
  createdAt: number;
  updatedAt: number;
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

export interface NotificationSettings {
  notifyDm: boolean;
  muteArchive: boolean;
  notifyArchivedDm: boolean;
  notifyGroupReply: boolean;
  notifyGroupMention: boolean;
  notifyWatchlistGroups: boolean;
  notifyArchivedGroups: boolean;
  keywords: string[];
  alertBotEnabled: boolean;
  alertBotToken?: string;
  alertBotChatId?: string;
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

export interface CommandDoc {
  id: string;
  type:
    | 'auth_start'
    | 'auth_submit_code'
    | 'auth_submit_password'
    | 'auth_cancel'
    | 'connect_account'
    | 'disconnect_account'
    | 'logout_account'
    | 'update_proxy'
    | 'add_account'
    | 'delete_account'
    | 'sync_dialogs'
    | 'send_post'
    | 'send_reply'
    | 'edit_message'
    | 'delete_message'
    | 'forward_messages'
    | 'send_reaction'
    | 'mark_read'
    | 'mark_all_read'
    | 'fetch_history'
    | 'archive_chat'
    | 'pin_chat'
    | 'mute_chat'
    | 'mark_unread'
    | 'set_watch_inbox'
    | 'clear_chat_history'
    | 'delete_or_leave_chat'
    | 'block_user'
    | 'fetch_native_scheduled'
    | 'delete_native_scheduled'
    | 'send_native_now'
    | 'run_campaign_now'
    | 'check_spambot'
    | 'sync_profile'
    | 'sync_all_profiles'
    | 'update_profile'
    | 'update_avatar'
    | 'update_auto_reply_settings'
    | 'get_auto_reply_status'
    | 'get_keyword_monitor_state'
    | 'update_keyword_monitor_settings'
    | 'delete_keyword_hits'
    | 'mark_keyword_hits_read'
    | 'detect_monitor_bot_chats'
    | 'test_monitor_bot_alert'
    | 'send_quick_dm'
    | 'get_crm_state'
    | 'upsert_crm_customer'
    | 'save_crm_tags'
    | 'create_crm_reminder'
    | 'update_crm_reminder'
    | 'delete_crm_reminder';
  accountId?: string;
  payload?: Record<string, unknown>;
  status: 'pending' | 'processing' | 'done' | 'error';
  result?: Record<string, unknown> | null;
  error?: string | null;
  createdAt: number;
  updatedAt?: number;
}
