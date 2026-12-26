import type {
  AccountNotificationOverride,
  ExternalNotificationFormat,
  InAppNotificationFormat,
  NotificationDisplaySettings,
  NotificationFormatPreset,
  NotificationFormatProfile,
} from '../types';

export interface NotificationFormatContext {
  accountId?: string;
  isPrivate: boolean;
  isArchived: boolean;
  accountNick: string;
  senderName: string;
  chatTitle: string;
  messageText: string;
  unreadCount?: number;
}

export interface FormattedExternalPush {
  enabled: boolean;
  muted: boolean;
  title: string;
  body: string;
  groupByChat: boolean;
  /** Tên khách hoặc nhóm và tên nick, điện thoại tự ghép. Rỗng = dùng nguyên title */
  head: string;
  nick: string;
  /** Được hiện ảnh khách */
  showPerson: boolean;
  /** Được hiện ảnh trong tin nhắn */
  showMessage: boolean;
  /** Người dùng muốn giấu: không để lộ khách và nền tảng */
  masked: boolean;
}

const VALID_PRESETS: NotificationFormatPreset[] = ['full', 'hide_content', 'private', 'custom'];

export function createDefaultInAppFormat(): InAppNotificationFormat {
  return {
    enabled: true,
    preset: 'full',
    showAccountNick: true,
    showSenderName: true,
    showMessagePreview: true,
    maxBodyLength: 140,
    maskedTitle: 'SUPER SONAI',
    maskedBody: 'Bạn có tin nhắn mới',
    dmTitleTemplate: '{emoji} [{account}]{archive} {sender}',
    groupTitleTemplate: '{emoji} [{account}]{archive} {chat}',
    bodyTemplate: '{sender_prefix}{message}',
    durationSec: 5,
    showAvatar: true,
    showAccountBadge: true,
  };
}

export function createDefaultExternalFormat(): ExternalNotificationFormat {
  return {
    enabled: true,
    preset: 'full',
    showAccountNick: true,
    showSenderName: true,
    showMessagePreview: true,
    maxBodyLength: 140,
    maskedTitle: 'SUPER SONAI',
    maskedBody: 'Bạn có tin nhắn mới',
    dmTitleTemplate: '{emoji} [{account}]{archive} {sender}',
    groupTitleTemplate: '{emoji} [{account}]{archive} {chat}',
    bodyTemplate: '{sender_prefix}{message}',
    groupByChat: true,
  };
}

export function createDefaultNotificationDisplaySettings(): NotificationDisplaySettings {
  return {
    syncBoth: false,
    inApp: createDefaultInAppFormat(),
    external: createDefaultExternalFormat(),
    byAccount: {},
  };
}

function normalizeProfile<T extends NotificationFormatProfile>(
  base: T,
  raw?: Partial<T> | null
): T {
  if (!raw || typeof raw !== 'object') return { ...base };
  const preset = VALID_PRESETS.includes(raw.preset as NotificationFormatPreset)
    ? (raw.preset as NotificationFormatPreset)
    : base.preset;
  const maxLenNum = Number(raw.maxBodyLength);
  const maxBodyLength =
    Number.isFinite(maxLenNum) && maxLenNum >= 20 && maxLenNum <= 300
      ? Math.round(maxLenNum)
      : base.maxBodyLength;

  return {
    ...base,
    ...raw,
    preset,
    showAccountNick: raw.showAccountNick ?? base.showAccountNick,
    showSenderName: raw.showSenderName ?? base.showSenderName,
    showMessagePreview: raw.showMessagePreview ?? base.showMessagePreview,
    maxBodyLength,
    // Cài đặt đã lưu từ hồi còn tên cũ thì đổi theo tên mới
    maskedTitle:
      typeof raw.maskedTitle === 'string' && raw.maskedTitle.trim() !== 'TeleHub'
        ? raw.maskedTitle
        : base.maskedTitle,
    maskedBody: typeof raw.maskedBody === 'string' ? raw.maskedBody : base.maskedBody,
    dmTitleTemplate:
      typeof raw.dmTitleTemplate === 'string' ? raw.dmTitleTemplate : base.dmTitleTemplate,
    groupTitleTemplate:
      typeof raw.groupTitleTemplate === 'string' ? raw.groupTitleTemplate : base.groupTitleTemplate,
    bodyTemplate: typeof raw.bodyTemplate === 'string' ? raw.bodyTemplate : base.bodyTemplate,
  };
}

function normalizeAccountOverrides(
  raw?: Record<string, AccountNotificationOverride> | null
): Record<string, AccountNotificationOverride> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, AccountNotificationOverride> = {};
  for (const [accId, entry] of Object.entries(raw)) {
    if (!accId || !entry || typeof entry !== 'object') continue;
    const cleaned: AccountNotificationOverride = {
      customLabel: typeof entry.customLabel === 'string' ? entry.customLabel.slice(0, 28) : '',
      emoji: typeof entry.emoji === 'string' ? entry.emoji.slice(0, 8) : '',
      muted: Boolean(entry.muted),
      customMaskedTitle:
        typeof entry.customMaskedTitle === 'string' ? entry.customMaskedTitle.slice(0, 60) : '',
      customMaskedBody:
        typeof entry.customMaskedBody === 'string' ? entry.customMaskedBody.slice(0, 100) : '',
    };
    if (
      cleaned.customLabel ||
      cleaned.emoji ||
      cleaned.muted ||
      cleaned.customMaskedTitle ||
      cleaned.customMaskedBody
    ) {
      out[accId] = cleaned;
    }
  }
  return out;
}

export function normalizeNotificationDisplaySettings(
  raw?: Partial<NotificationDisplaySettings> | null
): NotificationDisplaySettings {
  const base = createDefaultNotificationDisplaySettings();
  if (!raw || typeof raw !== 'object') return base;

  const inAppRaw = raw.inApp as Partial<InAppNotificationFormat> | undefined;
  const externalRaw = raw.external as Partial<ExternalNotificationFormat> | undefined;

  const inApp = normalizeProfile(base.inApp, inAppRaw);
  const durNum = Number(inAppRaw?.durationSec);
  inApp.durationSec =
    Number.isFinite(durNum) && durNum >= 2 && durNum <= 20 ? Math.round(durNum) : base.inApp.durationSec;
  inApp.enabled = inAppRaw?.enabled ?? base.inApp.enabled;
  inApp.showAvatar = inAppRaw?.showAvatar ?? base.inApp.showAvatar;
  inApp.showAccountBadge = inAppRaw?.showAccountBadge ?? base.inApp.showAccountBadge;

  const external = normalizeProfile(base.external, externalRaw);
  external.enabled = externalRaw?.enabled ?? base.external.enabled;
  external.groupByChat = externalRaw?.groupByChat ?? base.external.groupByChat;

  return {
    syncBoth: Boolean(raw.syncBoth),
    inApp,
    external,
    byAccount: normalizeAccountOverrides(raw.byAccount),
  };
}

const HIDDEN = { head: '', nick: '', showPerson: false, showMessage: false, masked: true };

export function formatExternalPushNotification(
  displaySettings: Partial<NotificationDisplaySettings> | undefined,
  ctx: NotificationFormatContext
): FormattedExternalPush {
  const norm = normalizeNotificationDisplaySettings(displaySettings);
  const override = ctx.accountId && norm.byAccount ? norm.byAccount[ctx.accountId] : undefined;
  const muted = Boolean(override?.muted);

  const profile: ExternalNotificationFormat = norm.syncBoth
    ? {
        ...norm.external,
        preset: norm.inApp.preset,
        showAccountNick: norm.inApp.showAccountNick,
        showSenderName: norm.inApp.showSenderName,
        showMessagePreview: norm.inApp.showMessagePreview,
        maxBodyLength: norm.inApp.maxBodyLength,
        maskedTitle: norm.inApp.maskedTitle,
        maskedBody: norm.inApp.maskedBody,
        dmTitleTemplate: norm.inApp.dmTitleTemplate,
        groupTitleTemplate: norm.inApp.groupTitleTemplate,
        bodyTemplate: norm.inApp.bodyTemplate,
      }
    : norm.external;

  const effectiveEmoji = (override?.emoji || '').trim();
  const effectiveAccountNick = (override?.customLabel || '').trim() || ctx.accountNick || '';

  const maxLen = Math.max(20, Math.min(300, Number(profile.maxBodyLength || 140)));
  const rawMsg = (ctx.messageText || '').trim() || 'Tin nhắn mới';
  const clippedMsg =
    rawMsg.length > maxLen ? `${rawMsg.slice(0, maxLen - 1).trimEnd()}…` : rawMsg;
  const archiveTag = ctx.isArchived ? ' [Archive]' : '';

  const customMaskedTitle = (override?.customMaskedTitle || '').trim();
  const maskedTitle = customMaskedTitle || (profile.maskedTitle || '').trim() || 'SUPER SONAI';
  const maskedBody =
    (override?.customMaskedBody || '').trim() ||
    (profile.maskedBody || '').trim() ||
    'Bạn có tin nhắn mới';

  const sameGroupSender =
    Boolean(ctx.senderName) &&
    ctx.senderName.trim().toLowerCase() === ctx.chatTitle.trim().toLowerCase();
  const senderPrefixToken =
    !ctx.isPrivate && ctx.senderName && !sameGroupSender ? `${ctx.senderName}: ` : '';
  const rawChatName = (ctx.chatTitle || ctx.senderName || '').trim();
  const shortChatName =
    rawChatName.length > 18 ? `${rawChatName.slice(0, 17).trimEnd()}…` : rawChatName;

  const fillTemplate = (tpl: string): string =>
    tpl
      .replace(/\{emoji\}/gi, effectiveEmoji)
      .replace(/\{account\}/gi, effectiveAccountNick)
      .replace(/\{sender_prefix\}/gi, senderPrefixToken)
      .replace(/\{chat_short\}/gi, shortChatName)
      .replace(/\{sender\}/gi, ctx.senderName || ctx.chatTitle || '')
      .replace(/\{chat\}/gi, rawChatName)
      .replace(/\{message\}/gi, clippedMsg)
      .replace(/\{archive\}/gi, archiveTag)
      .replace(/\{unread\}/gi, String(ctx.unreadCount || 1))
      .replace(/\[\s*\]/g, '')
      .replace(/\(\s*\)/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

  if (profile.preset === 'private') {
    let title = maskedTitle;
    if (customMaskedTitle) {
      title = effectiveEmoji ? `${effectiveEmoji} ${customMaskedTitle}` : customMaskedTitle;
    } else if (profile.showAccountNick && effectiveAccountNick) {
      title = `${effectiveEmoji ? `${effectiveEmoji} ` : ''}[${effectiveAccountNick}] ${maskedTitle}`;
    } else if (effectiveEmoji) {
      title = `${effectiveEmoji} ${maskedTitle}`;
    }

    return {
      enabled: profile.enabled && !muted,
      muted,
      title,
      body: maskedBody,
      groupByChat: profile.groupByChat,
      ...HIDDEN,
    };
  }

  if (profile.preset === 'custom') {
    const rawTitleTpl = ctx.isPrivate ? profile.dmTitleTemplate : profile.groupTitleTemplate;
    const showPerson = /\{(sender|chat|chat_short)\}/i.test(rawTitleTpl);
    return {
      enabled: profile.enabled && !muted,
      muted,
      title: fillTemplate(rawTitleTpl) || ctx.chatTitle || maskedTitle,
      body: fillTemplate(profile.bodyTemplate) || clippedMsg,
      groupByChat: profile.groupByChat,
      head: '',
      nick: '',
      showPerson,
      showMessage: showPerson && /\{message\}/i.test(profile.bodyTemplate),
      masked: !showPerson,
    };
  }

  const showSender = profile.showSenderName;
  const showAccount = profile.showAccountNick;
  const showMsg = profile.preset === 'hide_content' ? false : profile.showMessagePreview;
  const body = showMsg ? clippedMsg : maskedBody;
  const accPrefix =
    showAccount && effectiveAccountNick
      ? `${effectiveEmoji ? `${effectiveEmoji} ` : ''}[${effectiveAccountNick}]`
      : showAccount && effectiveEmoji
        ? effectiveEmoji
        : '';
  const prefixHead = `${accPrefix}${archiveTag}`.trim();

  if (!showSender) {
    return {
      enabled: profile.enabled && !muted,
      muted,
      title: prefixHead ? `${prefixHead} ${maskedTitle}` : maskedTitle,
      body,
      groupByChat: profile.groupByChat,
      ...HIDDEN,
    };
  }

  const nick = showAccount ? [effectiveEmoji, effectiveAccountNick].filter(Boolean).join(' ') : '';
  const look = { nick, showPerson: true, showMessage: showMsg, masked: false };

  if (ctx.isPrivate) {
    const head = `${ctx.senderName || ctx.chatTitle || 'Tin nhắn mới'}${archiveTag}`;
    return {
      enabled: profile.enabled && !muted,
      muted,
      title: nick ? `${head} · ${nick}` : head,
      body,
      groupByChat: profile.groupByChat,
      ...look,
      head,
    };
  }

  const head = `${ctx.chatTitle || 'Nhóm Telegram'}${archiveTag}`;
  const groupBody =
    showMsg && ctx.senderName && !sameGroupSender
      ? `${ctx.senderName}: ${body}`
      : body;

  return {
    enabled: profile.enabled && !muted,
    muted,
    title: nick ? `${head} · ${nick}` : head,
    body: groupBody,
    groupByChat: profile.groupByChat,
    ...look,
    head,
  };
}
