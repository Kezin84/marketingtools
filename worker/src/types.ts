import type { VoiceInfo } from './utils/voice';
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
  /** Có thì gửi như tin thoại, không phải tệp đính kèm */
  voice?: VoiceInfo;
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

export interface PostScriptItem {
  id: string;
  label?: string;
  html: string;
  attachments: MediaAttachment[];
  linkPreview: boolean;
  silent: boolean;
  invertMedia: boolean;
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
  /** Optional multi-post content script rotated across runs */
  scriptPosts?: PostScriptItem[];
  scriptRotationMode?: 'round_robin' | 'random';
  /** Cursor index for round_robin rotation */
  scriptNextIndex?: number;
  targets: CampaignTarget[];
  /** HH:mm in timezone (default Asia/Ho_Chi_Minh) for daily/weekly */
  timeOfDay?: string;
  /** Multiple daily HH:mm slots for daily/weekly (falls back to [timeOfDay]) */
  timeSlots?: string[];
  /** 0 (Sun) - 6 (Sat) for weekly */
  daysOfWeek?: number[];
  /** Interval minutes for interval mode */
  intervalMinutes?: number;
  /** Optional inclusive start date YYYY-MM-DD in campaign timezone */
  startDate?: string | null;
  /** Optional inclusive end date YYYY-MM-DD in campaign timezone (auto-stops after endDate) */
  endDate?: string | null;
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
  /** Mọi tin nhắn trong nhóm ngoài Archive (trừ nhóm đang tắt tiếng) */
  notifyMainGroups: boolean;
  notifyWatchlistGroups: boolean;
  notifyArchivedGroups: boolean;
  keywords: string[];
  alertBotEnabled: boolean;
  alertBotToken?: string;
  alertBotChatId?: string;
  displayFormat?: NotificationDisplaySettings;
}

export interface AutoReplyAskSet {
  id: string;
  name: string;
  keywords: string[];
  /** true: chỉ trả lời khi khách đặt câu hỏi; false: cứ nhắn có từ khoá là trả lời */
  onlyQuestions: boolean;
  replyHtml: string;
  replyAttachments: MediaAttachment[];
  /** Trả lời xong vẫn coi như khách đang chờ người thật */
  handoff: boolean;
}

export interface AutoReplyFollowStep {
  /** Tính từ tin cuối của mình (lần đầu) hoặc từ lần hỏi lại trước */
  delayMinutes: number;
  html: string;
  attachments: MediaAttachment[];
}

/** check: báo chờ kiểm tra; yes/no: trả lời có/không */
export type AutoReplyAskAnswer = 'check' | 'yes' | 'no';

export type AutoReplyMenuAction = 'reply' | 'submenu' | 'human';

export interface AutoReplyMenuOption {
  id: string;
  title: string;
  keywords: string[];
  /** reply: trả lời; submenu: mở menu con; human: trả lời rồi dừng menu, báo chủ nick */
  action: AutoReplyMenuAction;
  replyHtml: string;
  replyAttachments: MediaAttachment[];
  children: AutoReplyMenuOption[];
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

  // 4. Numbered menu: customer replies with a number/keyword
  menuEnabled: boolean;
  menuIntro: string;
  menuAttachments: MediaAttachment[];
  menuOptions: AutoReplyMenuOption[];
  menuFooter: string;
  menuPauseHours: number;
  /** Khách chọn mục chuyển người thật mà chưa ai rep thì báo lại */
  waitAlertEnabled: boolean;
  waitAlertMinutes: number;
  waitAlertTimes: number;

  // 5. Khách hỏi còn hàng không, hỏi giá, gửi ảnh món
  askEnabled: boolean;
  /** Câu trả lời mặc định khi khách hỏi còn hàng; câu hỏi khác luôn dùng 'check' */
  askDefault: AutoReplyAskAnswer;
  askReplies: Record<AutoReplyAskAnswer, string>;
  askPhotos: boolean;
  /** Bộ từ khoá riêng, được ưu tiên hơn câu trả lời mặc định */
  askSets: AutoReplyAskSet[];

  // 6. Hỏi lại khi khách im lặng
  followEnabled: boolean;
  /** auto: chỉ khi tin cuối là nick tự gửi; all: cả khi chủ nick rep tay xong */
  followAfter: 'auto' | 'all';
  followSteps: AutoReplyFollowStep[];
  followStartTime: string; // HH:mm
  followEndTime: string; // HH:mm
  /** Số tin hỏi lại tối đa mỗi nick trong 24 giờ */
  followDailyMax: number;
}

export interface AutoReplySettingsDoc {
  defaultRule: AutoReplyRuleConfig;
  byAccount: Record<string, AutoReplyRuleConfig>;
  updatedAt: number;
}

export type AutoReplyKind =
  | 'greeting_new'
  | 'greeting_returning'
  | 'timed'
  | 'menu'
  | 'menu_human'
  | 'wait_alert'
  | 'ask'
  | 'follow';

export interface AutoReplyActivityItem {
  id: string;
  accountId: string;
  accountNick: string;
  chatId: string;
  peerName: string;
  kind: AutoReplyKind;
  /** Tên mục khách đã chọn trong menu */
  detail?: string;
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

export interface IgnoredSender {
  id: string;
  name: string;
}

export interface KeywordMonitorSettingsDoc {
  enabled: boolean;
  globalKeywords: string[];
  globalExcludeKeywords: string[];
  /** Người nhắn trong nhóm mà chủ shop đã bấm bỏ qua, không bắt tin của họ nữa */
  ignoredSenders: IgnoredSender[];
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
  /** Tên thật của khách, trống thì dùng tên cuộc trò chuyện */
  name?: string;
  /** Không kèm @ */
  username?: string;
  /** Mã người dùng trên nền tảng */
  uid?: string;
  birthday?: string;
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

export type BulkDmRecipientStatus =
  | 'pending'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'skipped';

export type BulkDmErrorCode =
  | 'PEER_FLOOD'
  | 'FLOOD_WAIT'
  | 'PRIVACY_RESTRICTED'
  | 'PAYMENT_REQUIRED'
  | 'NOT_FOUND'
  | 'USER_DEACTIVATED'
  | 'NOT_A_USER'
  | 'ACCOUNT_OFFLINE'
  | 'FORBIDDEN'
  | 'VALIDATION'
  | 'UNKNOWN';

export interface BulkDmMessageVariant {
  id: string;
  label: string;
  html: string;
  attachments: MediaAttachment[];
  linkPreview: boolean;
  silent: boolean;
  invertMedia: boolean;
}

export interface BulkDmRecipientItem {
  id: string;
  rawInput: string;
  normalizedTarget: string;
  username: string;
  customName?: string | null;
  resolvedChatId?: string | null;
  resolvedName?: string | null;
  resolvedUsername?: string | null;
  resolvedHasPhoto?: boolean;
  sentAccountId?: string | null;
  sentAccountNick?: string | null;
  sentAccountColor?: string | null;
  variantIndex?: number | null;
  messageIds?: number[];
  convId?: string | null;
  status: BulkDmRecipientStatus;
  errorCode?: BulkDmErrorCode | null;
  errorMessage?: string | null;
  skipReason?: string | null;
  sentAt?: number | null;
  updatedAt: number;
  /** Khách chọn từ hồ sơ hoặc cuộc trò chuyện: chỉ nick này nhắn, theo đúng mã này */
  boundAccountId?: string;
  boundChatId?: string;
  /** Tin mới nhất khách nhắn lại */
  reply?: string;
  replyAt?: number;
  answered?: '' | 'auto' | 'me';
}

export interface BulkDmAccountState {
  accountId: string;
  status: 'ready' | 'flood_wait' | 'peer_flood' | 'offline' | 'capped';
  sentCount: number;
  failedCount: number;
  floodWaitUntil?: number | null;
  lastError?: string | null;
  /** Đã gửi bao nhiêu trước lượt này, để đếm lại giới hạn mỗi lượt */
  roundFrom?: number;
}

export interface BulkDmCampaignDoc {
  id: string;
  name: string;
  mode: 'single' | 'multi';
  ownerAccountId: string;
  accountIds: string[];
  status: 'scheduled' | 'running' | 'paused' | 'completed' | 'stopped';
  /** Giờ hẹn gửi */
  startAt?: number | null;
  /** Giới hạn mỗi lượt áp dụng cả khi gửi bằng một nick */
  capEach?: boolean;
  /** Chỉ bỏ người đã nhắn trong chừng này ngày, 0 = từ trước tới giờ */
  skipDays?: number;
  variants: BulkDmMessageVariant[];
  variantStrategy: 'round_robin' | 'random';
  delayMinSec: number;
  delayMaxSec: number;
  maxPerAccount: number;
  simulateTyping: boolean;
  skipExistingInbox: boolean;
  skipPreviouslySent: boolean;
  skipBlacklist: boolean;
  autoCrmTagIds: string[];
  recipients: BulkDmRecipientItem[];
  accountStates: Record<string, BulkDmAccountState>;
  activeRecipientId?: string | null;
  waitingUntil?: number | null;
  waitingReason?: string | null;
  lastEventText?: string | null;
  createdAt: number;
  startedAt?: number | null;
  finishedAt?: number | null;
  updatedAt: number;
}

export interface BulkDmSentRecord {
  targetKey: string;
  username: string;
  chatId?: string | null;
  accountId: string;
  campaignId: string;
  sentAt: number;
}

/* ==================== STORIES ==================== */

export type StoryPrivacyMode = 'all' | 'contacts' | 'close_friends';
export type StoryContentMode = 'shared' | 'pool' | 'per_account';
export type StoryPoolStrategy = 'round_robin' | 'random';

export interface StoryScriptItem {
  id: string;
  label?: string;
  media: MediaAttachment;
  captionHtml: string;
  ctaUrl?: string | null;
}

export interface StoryAccountOverride {
  media?: MediaAttachment | null;
  captionHtml?: string | null;
  ctaUrl?: string | null;
  /** Optional multi-story script rotated across scheduled runs for this account */
  scriptItems?: StoryScriptItem[];
}

export interface StoryCapabilityInfo {
  accountId: string;
  isPremium: boolean;
  canSend: boolean;
  countRemains: number;
  maxCaptionLength: number;
  error?: string | null;
  checkedAt: number;
}

export interface ActiveStoryItem {
  accountId: string;
  storyId: number;
  date: number;
  expireDate: number;
  caption: string;
  html: string;
  pinned: boolean;
  noforwards: boolean;
  privacyMode: StoryPrivacyMode;
  mediaKind: 'photo' | 'video' | 'other';
  viewsCount: number;
  reactionsCount: number;
  forwardsCount: number;
}

export interface StoryViewerItem {
  userId: string;
  name: string;
  username: string | null;
  hasPhoto: boolean;
  viewedAt: number;
  reaction?: string | null;
}

export interface StoryBatchAccountItem {
  accountId: string;
  accountNick: string;
  accountColor: string;
  isPremium: boolean;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'skipped';
  storyId?: number | null;
  assignedMedia?: MediaAttachment | null;
  assignedCaptionHtml?: string | null;
  assignedCtaUrl?: string | null;
  usedMediaName?: string | null;
  renderedCaption?: string | null;
  error?: string | null;
  sentAt?: number | null;
  updatedAt: number;
}

export interface StoryBatchDoc {
  id: string;
  name: string;
  status: 'running' | 'paused' | 'completed' | 'stopped';
  accountIds: string[];
  contentMode?: StoryContentMode;
  media: MediaAttachment;
  mediaPool?: MediaAttachment[];
  poolStrategy?: StoryPoolStrategy;
  perAccountContent?: Record<string, StoryAccountOverride>;
  /** Optional multi-story script rotated across accounts or scheduled runs */
  scriptItems?: StoryScriptItem[];
  scriptRotationMode?: 'round_robin' | 'random';
  captionHtml: string;
  privacyMode: StoryPrivacyMode;
  periodHours: 6 | 12 | 24 | 48;
  pinned: boolean;
  noforwards: boolean;
  ctaUrl?: string | null;
  delayMinSec: number;
  delayMaxSec: number;
  shuffleAccounts: boolean;
  items: StoryBatchAccountItem[];
  activeAccountId?: string | null;
  waitingUntil?: number | null;
  waitingReason?: string | null;
  lastEventText?: string | null;
  createdAt: number;
  startedAt?: number | null;
  finishedAt?: number | null;
  updatedAt: number;
}

export interface StoryScheduleDoc {
  id: string;
  name: string;
  enabled: boolean;
  mode: 'once' | 'daily' | 'weekly' | 'interval';
  accountIds: string[];
  contentMode?: StoryContentMode;
  media: MediaAttachment;
  mediaPool?: MediaAttachment[];
  poolStrategy?: StoryPoolStrategy;
  perAccountContent?: Record<string, StoryAccountOverride>;
  /** Optional multi-story script rotated across accounts or scheduled runs */
  scriptItems?: StoryScriptItem[];
  scriptRotationMode?: 'round_robin' | 'random';
  captionHtml: string;
  privacyMode: StoryPrivacyMode;
  periodHours: 6 | 12 | 24 | 48;
  pinned: boolean;
  noforwards: boolean;
  ctaUrl?: string | null;
  delayMinSec: number;
  delayMaxSec: number;
  shuffleAccounts: boolean;
  timeOfDay?: string;
  /** Multiple daily HH:mm slots (e.g. generated from 1 start time + repeat interval) */
  timeSlots?: string[];
  daysOfWeek?: number[];
  intervalMinutes?: number;
  /** Optional inclusive start date YYYY-MM-DD in schedule timezone */
  startDate?: string | null;
  /** Optional inclusive end date YYYY-MM-DD in schedule timezone (auto-stops after endDate) */
  endDate?: string | null;
  /** Cursor index for round_robin rotation across scheduled runs */
  scriptNextIndex?: number;
  timezone: string;
  nextRunAt: number | null;
  lastRunAt?: number | null;
  lastRunSummary?: string | null;
  createdAt: number;
  updatedAt: number;
}

/* ==================== SEEDING / LINK INTERACTION ==================== */

export type SeedingActionMode = 'react' | 'comment' | 'both';
export type SeedingReactionStrategy = 'fixed' | 'random' | 'round_robin';
export type SeedingCommentStrategy = 'unique_round_robin' | 'random';

export interface ParsedTelegramLink {
  rawUrl: string;
  kind: 'public_post' | 'private_post' | 'public_latest' | 'invite_latest' | 'story';
  username?: string;
  channelId?: string;
  inviteHash?: string;
  topicId?: number | null;
  msgId?: number;
  storyId?: number;
  label: string;
}

export interface SeedingAccountItem {
  accountId: string;
  accountNick: string;
  accountColor: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  joinedChat?: boolean;
  reactedEmoji?: string | null;
  commentText?: string | null;
  commentMsgId?: number | null;
  error?: string | null;
  doneAt?: number | null;
  updatedAt: number;
}

export interface SeedingCampaignDoc {
  id: string;
  name: string;
  status: 'running' | 'paused' | 'completed' | 'stopped';
  linkUrl: string;
  inviteLink?: string | null;
  parsedLink: ParsedTelegramLink;
  accountIds: string[];
  actionMode: SeedingActionMode;
  reactionEmojis: string[];
  reactionStrategy: SeedingReactionStrategy;
  comments: string[];
  commentStrategy: SeedingCommentStrategy;
  autoJoin: boolean;
  simulateTyping: boolean;
  delayMinSec: number;
  delayMaxSec: number;
  shuffleAccounts: boolean;
  items: SeedingAccountItem[];
  activeAccountId?: string | null;
  waitingUntil?: number | null;
  waitingReason?: string | null;
  lastEventText?: string | null;
  createdAt: number;
  startedAt?: number | null;
  finishedAt?: number | null;
  updatedAt: number;
}

/* ==================== PLAYBOOKS / WORKFLOWS ==================== */

export type PlaybookStepType =
  | 'health_check'
  | 'update_profile'
  | 'post_story'
  | 'post_group'
  | 'seeding_link'
  | 'warm_up'
  | 'wait'
  | 'manual_sop';

export type PlaybookStepExecutionMode = 'auto' | 'manual';

export type PlaybookStepAccountScopeMode = 'all' | 'include' | 'exclude';

export type PostContentMode = 'shared' | 'per_account';

export interface PostAccountOverride {
  html?: string;
  attachments?: MediaAttachment[];
  linkPreview?: boolean;
  silent?: boolean;
  invertMedia?: boolean;
  scriptPosts?: PostScriptItem[];
  scriptRotationMode?: 'round_robin' | 'random';
  dispatchMode?: 'now' | 'native_schedule' | 'recurring_campaign';
  nativeSubMode?: 'single' | 'batch';
  nativeDateTime?: string;
  nativeRepeatSec?: number;
  batchTimeMode?: 'manual' | 'interval';
  batchTimes?: string[];
  batchIntervalStartTime?: string;
  batchIntervalEndTime?: string;
  batchRepeatStepMinutes?: number;
  batchIntervalContinuous?: boolean;
  batchStartDate?: string;
  batchEndDate?: string;
  batchDaysCount?: number;
  batchJitterMin?: number;
  excludedSlotKeys?: string[];
  campaignName?: string;
  recurringType?: 'daily' | 'weekly' | 'interval' | 'once_multi';
  timeOfDay?: string;
  timeSlots?: string[];
  daysOfWeek?: number[];
  intervalMinutes?: number;
  startDate?: string | null;
  endDate?: string | null;
  onceMultiDateTime?: string;
  delayMinSec?: number;
  delayMaxSec?: number;
  targetChats?: string[];
}

export interface PlaybookPublishedPostRef {
  stepId: string;
  stepTitle: string;
  accountId: string;
  accountNick: string;
  chatId: string;
  chatTitle: string;
  chatUsername?: string | null;
  messageId: number;
  linkUrl: string;
  createdAt: number;
}

export interface PlaybookBatchContext {
  batchId: string;
  templateId: string;
  publishedPosts: PlaybookPublishedPostRef[];
  updatedAt: number;
}

export interface PlaybookPostTarget {
  accountId?: string;
  chatId: string;
  chatTitle?: string;
  topMsgId?: number | null;
  topicTitle?: string | null;
}

export interface PlaybookStepConfig {
  // health_check
  autoPauseOnRestrict?: boolean;
  // update_profile
  firstName?: string;
  lastName?: string;
  username?: string;
  bio?: string;
  avatarMedia?: MediaAttachment | null;
  // post_story (full StoriesView parity)
  storyContentMode?: StoryContentMode;
  storyMedia?: MediaAttachment | null;
  storyMediaPool?: MediaAttachment[];
  storyPoolStrategy?: StoryPoolStrategy;
  storyPerAccountContent?: Record<string, StoryAccountOverride>;
  storyCaptionHtml?: string;
  storyPrivacy?: StoryPrivacyMode;
  storyPeriodHours?: 6 | 12 | 24 | 48;
  storyPinned?: boolean;
  storyNoforwards?: boolean;
  storyCtaUrl?: string;
  // post_group (full ComposerView parity + shared/per_account mode)
  postContentMode?: PostContentMode;
  postPerAccountContent?: Record<string, PostAccountOverride>;
  postPerAccountFallback?: 'shared' | 'skip';
  postHtml?: string;
  postAttachments?: MediaAttachment[];
  postScriptPosts?: PostScriptItem[];
  postScriptRotationMode?: 'round_robin' | 'random';
  postTargets?: PlaybookPostTarget[];
  postTargetsApplyToAllAccounts?: boolean;
  postTargetChats?: string[]; // manual @username or chatId lines
  postLinkPreview?: boolean;
  postSilent?: boolean;
  postInvertMedia?: boolean;
  postDelayMinSec?: number;
  postDelayMaxSec?: number;
  // Post Dispatch Mode & Scheduling (exact ComposerView 3-mode parity)
  postDispatchMode?: 'now' | 'native_schedule' | 'recurring_campaign';
  postNativeSubMode?: 'single' | 'batch';
  postNativeDateTime?: string;
  postNativeRepeatSec?: number;
  postBatchTimeMode?: 'manual' | 'interval';
  postBatchTimes?: string[];
  postBatchIntervalStartTime?: string;
  postBatchIntervalEndTime?: string;
  postBatchRepeatStepMinutes?: number;
  postBatchIntervalContinuous?: boolean;
  postBatchStartDate?: string;
  postBatchEndDate?: string;
  postBatchDaysCount?: number;
  postBatchJitterMin?: number;
  postExcludedSlotKeys?: string[];
  postCampaignName?: string;
  postRecurringType?: 'daily' | 'weekly' | 'interval' | 'once_multi';
  postTimeOfDay?: string;
  postTimeSlots?: string[];
  postDaysOfWeek?: number[];
  postIntervalMinutes?: number;
  postStartDate?: string | null;
  postEndDate?: string | null;
  postOnceMultiDateTime?: string;
  // seeding_link (full SeedingView parity + Auto-Chain from previous post_group)
  seedingLinkSource?: 'fixed' | 'from_batch_post';
  seedingSourceStepId?: string;
  seedingWaitForSourceMaxMin?: number;
  seedingLinkUrl?: string;
  seedingInviteLink?: string;
  seedingActionMode?: SeedingActionMode;
  seedingReactionEmojis?: string[];
  seedingReactionStrategy?: SeedingReactionStrategy;
  seedingComments?: string[];
  seedingCommentStrategy?: SeedingCommentStrategy;
  seedingAutoJoin?: boolean;
  seedingSimulateTyping?: boolean;
  // warm_up
  warmUpReadDialogsCount?: number;
  warmUpViewStoriesCount?: number;
  warmUpReactStories?: boolean;
  // wait
  waitMinutes?: number;
  waitMinMinutes?: number;
  waitMaxMinutes?: number;
  waitUntilTime?: string; // HH:mm next occurrence
  // manual_sop
  sopChecklist?: string[];
  sopCheckedIndices?: number[];
}

export interface PlaybookStepDef {
  id: string;
  title: string;
  description?: string;
  type: PlaybookStepType;
  executionMode: PlaybookStepExecutionMode;
  accountScopeMode?: PlaybookStepAccountScopeMode;
  accountScopeIds?: string[];
  dayOffset?: number;
  delayAfterMinSec?: number;
  delayAfterMaxSec?: number;
  config: PlaybookStepConfig;
}

export interface PlaybookTemplateDoc {
  id: string;
  name: string;
  description: string;
  category: 'warmup' | 'daily' | 'campaign' | 'custom';
  isBuiltIn?: boolean;
  defaultAccountStaggerMinSec: number;
  defaultAccountStaggerMaxSec: number;
  activeHourStart: number; // 0-23 (Asia/Ho_Chi_Minh)
  activeHourEnd: number;   // 1-24
  steps: PlaybookStepDef[];
  createdAt: number;
  updatedAt: number;
}

export interface PlaybookStepLog {
  id: string;
  stepIndex: number;
  stepId: string;
  stepTitle: string;
  stepType: PlaybookStepType;
  status: 'done' | 'failed' | 'skipped' | 'awaiting_approval';
  message: string;
  at: number;
}

export interface PlaybookRunDoc {
  id: string;
  batchId?: string | null;
  templateId: string;
  templateName: string;
  accountId: string;
  accountNick: string;
  accountColor: string;
  status: 'running' | 'awaiting_approval' | 'paused' | 'completed' | 'failed' | 'cancelled';
  stepsSnapshot: PlaybookStepDef[];
  currentStepIndex: number;
  accountIndex?: number;
  approvedStepIndex?: number | null;
  activeHourStart: number;
  activeHourEnd: number;
  nextStepAt: number | null;
  waitingReason?: string | null;
  lastError?: string | null;
  logs: PlaybookStepLog[];
  createdAt: number;
  startedAt?: number | null;
  finishedAt?: number | null;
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
    | 'delete_all_native_scheduled'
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
    | 'read_customer_account'
    | 'save_crm_tags'
    | 'create_crm_reminder'
    | 'update_crm_reminder'
    | 'delete_crm_reminder'
    | 'get_bulk_dm_state'
    | 'create_bulk_dm_campaign'
    | 'control_bulk_dm_campaign'
    | 'get_bulk_dm_sent'
    | 'test_bulk_dm'
    | 'clear_bulk_dm_history'
    | 'open_chat_by_target'
    | 'resolve_composer_targets'
    | 'get_stories_state'
    | 'check_stories_capability'
    | 'create_story_batch'
    | 'control_story_batch'
    | 'save_story_schedule'
    | 'delete_story_schedule'
    | 'run_story_schedule_now'
    | 'fetch_account_stories'
    | 'delete_account_story'
    | 'toggle_pin_story'
    | 'fetch_story_views'
    | 'clear_story_batches'
    | 'get_seeding_state'
    | 'create_seeding_campaign'
    | 'control_seeding_campaign'
    | 'clear_seeding_history'
    | 'get_playbooks_state'
    | 'save_playbook_template'
    | 'delete_playbook_template'
    | 'reset_builtin_playbooks'
    | 'launch_playbook_runs'
    | 'launch_composer_playbook'
    | 'control_playbook_run'
    | 'update_playbook_run_step'
    | 'bulk_control_playbook_runs'
    | 'clear_playbook_runs'
    | 'get_orders'
    | 'save_order'
    | 'order_action'
    | 'delete_order'
    | 'save_order_config'
    | 'get_todos'
    | 'save_todo'
    | 'delete_todo'
    | 'set_todo_doing'
    | 'get_chat_names'
    | 'rename_chat';
  accountId?: string;
  payload?: Record<string, unknown>;
  status: 'pending' | 'processing' | 'done' | 'error';
  result?: Record<string, unknown> | null;
  error?: string | null;
  createdAt: number;
  updatedAt?: number;
}
