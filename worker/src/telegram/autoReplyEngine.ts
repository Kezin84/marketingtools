import fs from 'node:fs';
import path from 'node:path';
import { Api, TelegramClient } from 'teleproto';
import { env } from '../config/env';
import {
  dispatchPushNotification,
  getDb,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';
import { localVault } from '../db/localStore';
import type {
  AutoReplyActivityItem,
  AutoReplyAskAnswer,
  AutoReplyAskSet,
  AutoReplyFollowStep,
  AutoReplyKind,
  AutoReplyMenuOption,
  AutoReplyRuleConfig,
  AutoReplySettingsDoc,
} from '../types';
import { accountManager } from './accountManager';
import {
  classifyQuestion,
  DEFAULT_ASK_REPLIES,
  DEFAULT_FOLLOW_HTML,
  DEFAULT_MENU_FOOTER,
  DEFAULT_MENU_INTRO,
  hasHtmlContent,
  isClosingMessage,
  isMenuNumber,
  joinMenuParts,
  joinReplyParts,
  matchAskSets,
  normalizeAskSets,
  normalizeMenuOptions,
  renderMenuList,
  resolveMenuChoice,
  type MenuChoice,
  type ReplyPart,
} from './autoReplyMenu';
import { getCachedDialogMeta } from './dialogSync';
import { sendTelegramPost } from './messageSender';

interface PeerAutoReplyState {
  lastIncomingAt: number;
  lastOutgoingAt: number;
  lastGreetingSentAt: number;
  lastTimedSentAt: number;
  totalGreetingsSent: number;
  totalTimedSent: number;
  /** Lần cuối chủ nick tự tay nhắn cho khách này */
  lastManualAt?: number;
  /** Lần cuối khách chọn mục chuyển cho người thật */
  humanRequestedAt?: number;
  /** Lần cuối khách nhận hoặc bấm menu; số và từ khoá chỉ có tác dụng trong MENU_SESSION_MS */
  menuActiveAt?: number;
  /** Menu con khách đang đứng, bỏ trống là menu chính */
  menuId?: string;
  totalMenuSent?: number;
  /** Mã các tin máy vừa tự gửi, để không nhầm với tin chủ nick rep tay */
  autoMsgIds?: number[];
  /** Khách đang chờ người thật; chủ nick rep là xoá */
  waiting?: WaitingCustomer;
  /** Lần cuối nick báo khách chờ kiểm tra */
  lastAskCheckAt?: number;
  /** Lần cuối đã trả lời từng bộ từ khoá, để khách nhắc lại tên món không bị gửi lặp */
  askSetAt?: Record<string, number>;
  peerName?: string;
  username?: string | null;
  /** Khách vừa cảm ơn hoặc từ chối: đừng hỏi lại */
  noFollow?: boolean;
  /** Đang đếm giờ hỏi lại; khách nhắn là xoá */
  follow?: FollowProgress;
  lastFollowAt?: number;
  /** Lúc gửi tin hỏi lại đầu tiên của đợt gần nhất */
  followSeqAt?: number;
}

interface FollowProgress {
  since: number;
  step: number;
}

interface WaitingCustomer {
  since: number;
  /** Tên mục khách chọn, hoặc câu khách hỏi khi asked = true */
  title: string;
  asked?: boolean;
  peerName: string;
  alertsSent: number;
  lastAlertAt: number;
}

interface PendingAutoReplyJob {
  key: string;
  accountId: string;
  chatId: string;
  peerName: string;
  kind: AutoReplyKind;
  detail?: string;
  /** Khách chọn liền mấy mục thì gộp vào đây và gửi lần lượt */
  parts: ReplyPart[];
  choiceIds: string[];
  cancelIfManualReply: boolean;
  cancelled: boolean;
  typingTimer: NodeJS.Timeout | null;
  sendTimer: NodeJS.Timeout;
}

const FOLLOW_MAX_STEPS = 3;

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

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.max(min, Math.min(max, Math.round(Number(value)) || fallback));
}

function normalizeHm(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value) ? value : fallback;
}

function normalizeFollowSteps(raw: unknown): AutoReplyFollowStep[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is Partial<AutoReplyFollowStep> => Boolean(s) && typeof s === 'object')
    .map((s) => ({
      delayMinutes: clampInt(s.delayMinutes, 10, 43_200, 180),
      html: typeof s.html === 'string' ? s.html : '',
      attachments: Array.isArray(s.attachments) ? s.attachments : [],
    }))
    .filter((s) => hasRuleContent(s.html, s.attachments))
    .slice(0, FOLLOW_MAX_STEPS);
}

function normalizeRule(raw?: Partial<AutoReplyRuleConfig> | null): AutoReplyRuleConfig {
  const base = createDefaultAutoReplyRule();
  if (!raw) return base;
  const delayMin = Math.max(0, Math.min(120, Number(raw.delayMinSec ?? base.delayMinSec)));
  const delayMax = Math.max(delayMin, Math.min(180, Number(raw.delayMaxSec ?? base.delayMaxSec)));
  const days =
    Array.isArray(raw.timedDaysOfWeek) && raw.timedDaysOfWeek.length > 0
      ? raw.timedDaysOfWeek.map(Number).filter((n) => n >= 0 && n <= 6)
      : base.timedDaysOfWeek;
  return {
    enabled: Boolean(raw.enabled),
    useDefault: raw.useDefault !== false,
    greetingEnabled: raw.greetingEnabled !== false,
    greetingForNew: raw.greetingForNew !== false,
    greetingForReturning: raw.greetingForReturning !== false,
    returningDays: Math.max(1, Math.min(365, Number(raw.returningDays ?? base.returningDays))),
    greetingHtml: typeof raw.greetingHtml === 'string' ? raw.greetingHtml : '',
    greetingAttachments: Array.isArray(raw.greetingAttachments) ? raw.greetingAttachments : [],
    timedEnabled: Boolean(raw.timedEnabled),
    timedStartTime:
      typeof raw.timedStartTime === 'string' && /^\d{2}:\d{2}$/.test(raw.timedStartTime)
        ? raw.timedStartTime
        : base.timedStartTime,
    timedEndTime:
      typeof raw.timedEndTime === 'string' && /^\d{2}:\d{2}$/.test(raw.timedEndTime)
        ? raw.timedEndTime
        : base.timedEndTime,
    timedDaysOfWeek: days.length > 0 ? days : base.timedDaysOfWeek,
    timedCooldownHours: Math.max(
      0.5,
      Math.min(168, Number(raw.timedCooldownHours ?? base.timedCooldownHours))
    ),
    timedPriorityOverGreeting: raw.timedPriorityOverGreeting !== false,
    timedHtml: typeof raw.timedHtml === 'string' ? raw.timedHtml : '',
    timedAttachments: Array.isArray(raw.timedAttachments) ? raw.timedAttachments : [],
    delayMinSec: delayMin,
    delayMaxSec: delayMax,
    simulateTyping: raw.simulateTyping !== false,
    cancelIfManualReply: raw.cancelIfManualReply !== false,
    skipArchived: raw.skipArchived !== false,
    skipBots: raw.skipBots !== false,
    skipOwnAccounts: raw.skipOwnAccounts !== false,
    excludedTargets: Array.isArray(raw.excludedTargets)
      ? raw.excludedTargets.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : [],
    timezone: typeof raw.timezone === 'string' && raw.timezone.trim() ? raw.timezone.trim() : base.timezone,
    menuEnabled: Boolean(raw.menuEnabled),
    menuIntro: typeof raw.menuIntro === 'string' ? raw.menuIntro : base.menuIntro,
    menuAttachments: Array.isArray(raw.menuAttachments) ? raw.menuAttachments : [],
    menuOptions: normalizeMenuOptions(raw.menuOptions),
    menuFooter: typeof raw.menuFooter === 'string' ? raw.menuFooter : base.menuFooter,
    menuPauseHours: Math.max(
      0.5,
      Math.min(168, Number(raw.menuPauseHours ?? base.menuPauseHours) || base.menuPauseHours)
    ),
    waitAlertEnabled: raw.waitAlertEnabled !== false,
    waitAlertMinutes: clampInt(raw.waitAlertMinutes, 1, 1440, base.waitAlertMinutes),
    waitAlertTimes: clampInt(raw.waitAlertTimes, 1, 10, base.waitAlertTimes),
    askEnabled: Boolean(raw.askEnabled),
    askDefault: raw.askDefault === 'yes' || raw.askDefault === 'no' ? raw.askDefault : 'check',
    askReplies: {
      check: String(raw.askReplies?.check || '').trim() || base.askReplies.check,
      yes: String(raw.askReplies?.yes || '').trim() || base.askReplies.yes,
      no: String(raw.askReplies?.no || '').trim() || base.askReplies.no,
    },
    askPhotos: raw.askPhotos !== false,
    askSets: normalizeAskSets(raw.askSets),
    followEnabled: Boolean(raw.followEnabled),
    followAfter: raw.followAfter === 'all' ? 'all' : 'auto',
    followSteps: normalizeFollowSteps(raw.followSteps ?? base.followSteps),
    followStartTime: normalizeHm(raw.followStartTime, base.followStartTime),
    followEndTime: normalizeHm(raw.followEndTime, base.followEndTime),
    followDailyMax: clampInt(raw.followDailyMax, 1, 200, base.followDailyMax),
  };
}

function normalizeSettings(raw?: Partial<AutoReplySettingsDoc> | null): AutoReplySettingsDoc {
  const defaultRule = normalizeRule(raw?.defaultRule);
  defaultRule.useDefault = false;
  const byAccount: Record<string, AutoReplyRuleConfig> = {};
  if (raw?.byAccount && typeof raw.byAccount === 'object') {
    for (const [accId, rule] of Object.entries(raw.byAccount)) {
      byAccount[accId] = normalizeRule(rule);
    }
  }
  return {
    defaultRule,
    byAccount,
    updatedAt: Number(raw?.updatedAt || Date.now()),
  };
}

const settingsFile = path.join(env.dataDir, 'auto-reply-settings.json');
const stateFile = path.join(env.dataDir, 'auto-reply-state.json');

let currentSettings: AutoReplySettingsDoc = normalizeSettings();
const peerStates = new Map<string, PeerAutoReplyState>();
const pendingJobs = new Map<string, PendingAutoReplyJob>();
/** Đang tự gửi: tạm giữ các tin gửi đi vừa thấy, gửi xong mới biết tin nào là rep tay */
const autoSends = new Map<string, { active: number; heldMsgIds: number[] }>();
const menuReplyTimes = new Map<string, number[]>();
const recentActivity: AutoReplyActivityItem[] = [];
let stateSaveTimer: NodeJS.Timeout | null = null;
/** Các khách đang chờ, để khỏi quét hết peerStates mỗi lượt */
const waitingKeys = new Set<string>();
let waitTimer: NodeJS.Timeout | null = null;
const followKeys = new Set<string>();
const lastFollowByAccount = new Map<string, number>();
const followBlockedUntil = new Map<string, number>();
let activityCounter = 0;

const MENU_SESSION_MS = 24 * 3600_000;
const MULTI_PART_GAP_MS = 900;
const MAX_QUEUED_CHOICES = 9;
/** "Chờ chút mình kiểm tra" nói một lần là đủ, khách hỏi dồn cũng không lặp lại */
const ASK_REPEAT_GAP_MS = 30 * 60_000;
/** Chỉ hỏi lại người mới nhắn cho mình gần đây, và cách nhau đủ lâu để không thành spam */
const FOLLOW_RECENT_MS = 7 * 86_400_000;
const FOLLOW_REARM_MS = 3 * 86_400_000;
const FOLLOW_STALE_MS = 2 * 86_400_000;
const FOLLOW_GAP_MS = 60_000;
const FOLLOW_BLOCK_MS = 24 * 3600_000;
const WAIT_CHECK_MS = 15_000;
const WAIT_MAX_AGE_MS = 24 * 3600_000;
/** Khách (hoặc máy tự động phía khách) nhắn dồn quá mức này thì ngừng menu */
const MENU_LOOP_WINDOW_MS = 10 * 60_000;
const MENU_LOOP_MAX = 15;

const SYSTEM_TELEGRAM_IDS = new Set(['777000', '42777', '333000']);

export function loadAutoReplyFromDisk(): void {
  try {
    if (fs.existsSync(settingsFile)) {
      const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Partial<AutoReplySettingsDoc>;
      currentSettings = normalizeSettings(parsed);
    }
  } catch {
    // Keep defaults if settings file is corrupted
  }

  try {
    if (fs.existsSync(stateFile)) {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as Record<
        string,
        PeerAutoReplyState
      >;
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v === 'object') {
          peerStates.set(k, v);
          if (v.waiting) waitingKeys.add(k);
          if (v.follow) followKeys.add(k);
        }
      }
      startWaitTimer();
      console.log(
        `[AutoReply] Đã nạp ${peerStates.size} trạng thái khách DM từ ổ cứng (0 lượt đọc Firestore).`
      );
    }
  } catch {
    // Ignore corrupted state cache
  }
}

function saveSettingsToDisk(): void {
  try {
    const tmp = `${settingsFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(currentSettings, null, 2), 'utf8');
    fs.renameSync(tmp, settingsFile);
  } catch {
    // Ignore disk cache write errors
  }
}

function scheduleSaveStateToDisk(): void {
  if (stateSaveTimer) return;
  stateSaveTimer = setTimeout(() => {
    stateSaveTimer = null;
    try {
      const tmp = `${stateFile}.tmp`;
      const obj = Object.fromEntries(peerStates.entries());
      fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
      fs.renameSync(tmp, stateFile);
    } catch {
      // Ignore disk write errors
    }
  }, 1500);
}

export function applyAutoReplySettings(raw: Partial<AutoReplySettingsDoc>): AutoReplySettingsDoc {
  currentSettings = normalizeSettings(raw);
  saveSettingsToDisk();
  return currentSettings;
}

export function watchAutoReplySettings(): () => void {
  const db = getDb();
  return db
    .collection('settings')
    .doc('auto_reply')
    .onSnapshot(
      (snap) => {
        if (snap.exists) {
          currentSettings = normalizeSettings(snap.data() as Partial<AutoReplySettingsDoc>);
          saveSettingsToDisk();
        }
      },
      (err) => {
        if (isQuotaError(err)) markFirestoreQuotaExceeded();
        else console.warn('[AutoReply] Lỗi lắng nghe settings/auto_reply:', err.message);
      }
    );
}

export function stopAutoReplyEngine(): void {
  if (waitTimer) clearInterval(waitTimer);
  waitTimer = null;
  for (const job of pendingJobs.values()) {
    job.cancelled = true;
    if (job.typingTimer) clearTimeout(job.typingTimer);
    clearTimeout(job.sendTimer);
  }
  pendingJobs.clear();
  if (stateSaveTimer) {
    clearTimeout(stateSaveTimer);
    stateSaveTimer = null;
    try {
      const tmp = `${stateFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(peerStates.entries())), 'utf8');
      fs.renameSync(tmp, stateFile);
    } catch {
      // Ignore shutdown flush errors
    }
  }
}

function pushActivity(item: Omit<AutoReplyActivityItem, 'id' | 'createdAt'>): void {
  recentActivity.unshift({
    ...item,
    id: `ar_${Date.now()}_${++activityCounter}`,
    createdAt: Date.now(),
  });
  if (recentActivity.length > 60) {
    recentActivity.length = 60;
  }
}

export function getAutoReplyStatusSnapshot(): {
  settings: AutoReplySettingsDoc;
  trackedPeers: number;
  pendingCount: number;
  totalGreetingsSent: number;
  totalTimedSent: number;
  totalMenuSent: number;
  menuSupported: true;
  askSupported: true;
  followSupported: true;
  recentActivity: AutoReplyActivityItem[];
} {
  let totalGreetingsSent = 0;
  let totalTimedSent = 0;
  let totalMenuSent = 0;
  for (const s of peerStates.values()) {
    totalGreetingsSent += s.totalGreetingsSent || 0;
    totalTimedSent += s.totalTimedSent || 0;
    totalMenuSent += s.totalMenuSent || 0;
  }
  return {
    settings: currentSettings,
    trackedPeers: peerStates.size,
    pendingCount: pendingJobs.size,
    totalGreetingsSent,
    totalTimedSent,
    totalMenuSent,
    menuSupported: true,
    askSupported: true,
    followSupported: true,
    recentActivity: recentActivity.slice(0, 30),
  };
}

function getEffectiveRuleForAccount(accountId: string): AutoReplyRuleConfig {
  const accRule = currentSettings.byAccount[accountId];
  if (!accRule) {
    return currentSettings.defaultRule;
  }
  if (accRule.useDefault) {
    return {
      ...currentSettings.defaultRule,
      enabled: accRule.enabled,
      useDefault: true,
    };
  }
  return accRule;
}

function parseHmToMinutes(hm: string): number {
  const [hStr, mStr] = hm.split(':');
  const h = Number(hStr) || 0;
  const m = Number(mStr) || 0;
  return Math.max(0, Math.min(23, h)) * 60 + Math.max(0, Math.min(59, m));
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function isInsideScheduledWindow(rule: AutoReplyRuleConfig, nowDate = new Date()): boolean {
  const tz = rule.timezone || 'Asia/Ho_Chi_Minh';
  let todayDay = nowDate.getDay();
  let hour = nowDate.getHours();
  let minute = nowDate.getMinutes();

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(nowDate);
    for (const p of parts) {
      if (p.type === 'weekday' && p.value in WEEKDAY_MAP) todayDay = WEEKDAY_MAP[p.value];
      if (p.type === 'hour') hour = Number(p.value) % 24;
      if (p.type === 'minute') minute = Number(p.value);
    }
  } catch {
    // Fallback to system local time
  }

  const nowMin = hour * 60 + minute;
  const startMin = parseHmToMinutes(rule.timedStartTime);
  const endMin = parseHmToMinutes(rule.timedEndTime);
  const allowedDays = rule.timedDaysOfWeek || [0, 1, 2, 3, 4, 5, 6];

  if (startMin === endMin) {
    return allowedDays.includes(todayDay);
  }
  if (startMin < endMin) {
    // Same-day window (e.g. 11:30 -> 13:30)
    return allowedDays.includes(todayDay) && nowMin >= startMin && nowMin < endMin;
  }
  // Overnight window (e.g. 22:00 -> 07:00)
  const yesterdayDay = (todayDay + 6) % 7;
  return (
    (nowMin >= startMin && allowedDays.includes(todayDay)) ||
    (nowMin < endMin && allowedDays.includes(yesterdayDay))
  );
}

function escapeHtmlBasic(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function applyAutoReplyVariables(
  html: string,
  vars: { peerName: string; accountNick: string }
): string {
  const safePeer = escapeHtmlBasic(vars.peerName || 'bạn');
  const safeNick = escapeHtmlBasic(vars.accountNick || '');
  return html
    .replace(/\{name\}/gi, safePeer)
    .replace(/\{customer_name\}/gi, safePeer)
    .replace(/\{nick\}/gi, safeNick);
}

function hasRuleContent(html: string, attachments: unknown[]): boolean {
  const plain = html.replace(/<[^>]+>/g, '').trim();
  return plain.length > 0 || (Array.isArray(attachments) && attachments.length > 0);
}

function emptyPeerState(): PeerAutoReplyState {
  return {
    lastIncomingAt: 0,
    lastOutgoingAt: 0,
    lastGreetingSentAt: 0,
    lastTimedSentAt: 0,
    totalGreetingsSent: 0,
    totalTimedSent: 0,
  };
}

/** Sửa thẳng trạng thái của khách trong RAM rồi hẹn ghi xuống ổ cứng */
function updatePeerState(key: string, patch: Partial<PeerAutoReplyState>): PeerAutoReplyState {
  const next = { ...(peerStates.get(key) || emptyPeerState()), ...patch };
  peerStates.set(key, next);
  scheduleSaveStateToDisk();
  return next;
}

/**
 * Call whenever the user manually sends a DM (via TeleHub Web, Phone, or Telegram Desktop).
 * Immediately cancels any pending delayed auto-reply for that peer so we never double-reply,
 * and pauses the menu for that customer.
 *
 * `msgId` is given when Telegram echoes an outgoing message; it may be one of our own auto-replies.
 */
export function notifyManualOutgoingDm(accountId: string, chatId: string, msgId?: number): void {
  const key = `${accountId}__${chatId}`;
  const now = Date.now();

  if (msgId !== undefined) {
    if (peerStates.get(key)?.autoMsgIds?.includes(msgId)) return;
    const sending = autoSends.get(key);
    if (sending) {
      sending.heldMsgIds.push(msgId);
      return;
    }
  }

  updatePeerState(key, { lastOutgoingAt: now, lastManualAt: now });
  clearWaiting(key);
  clearFollow(key);
  if (getEffectiveRuleForAccount(accountId).followAfter === 'all') armFollow(accountId, key);

  const pending = pendingJobs.get(key);
  if (pending && (pending.cancelIfManualReply || isMenuKind(pending.kind) || pending.kind === 'follow')) {
    pending.cancelled = true;
    if (pending.typingTimer) clearTimeout(pending.typingTimer);
    clearTimeout(pending.sendTimer);
    pendingJobs.delete(key);

    const accountNick = localVault.getById(accountId)?.nick || accountId;
    pushActivity({
      accountId,
      accountNick,
      chatId,
      peerName: pending.peerName,
      kind: pending.kind,
      detail: pending.detail,
      status: 'cancelled_manual',
    });
    console.log(
      `[AutoReply][${accountNick}] Đã huỷ tự động trả lời cho "${pending.peerName}" vì bạn vừa rep tay.`
    );
  }
}

function startWaitTimer(): void {
  if (waitTimer || waitingKeys.size + followKeys.size === 0) return;
  waitTimer = setInterval(() => {
    void checkWaitingCustomers();
    void checkFollowUps();
  }, WAIT_CHECK_MS);
}

function stopWaitTimerIfIdle(): void {
  if (waitTimer && waitingKeys.size + followKeys.size === 0) {
    clearInterval(waitTimer);
    waitTimer = null;
  }
}

function clearWaiting(key: string): void {
  if (!waitingKeys.delete(key)) return;
  updatePeerState(key, { waiting: undefined });
  stopWaitTimerIfIdle();
}

function clearFollow(key: string): void {
  if (!followKeys.delete(key)) return;
  updatePeerState(key, { follow: undefined });
  stopWaitTimerIfIdle();
}

/** Mình vừa nhắn xong và đang tới lượt khách: bắt đầu đếm giờ */
function armFollow(accountId: string, key: string): void {
  const rule = getEffectiveRuleForAccount(accountId);
  const state = peerStates.get(key);
  const now = Date.now();
  if (
    !state ||
    !rule.enabled ||
    !rule.followEnabled ||
    rule.followSteps.length === 0 ||
    state.noFollow ||
    state.waiting ||
    now - (state.lastIncomingAt || 0) > FOLLOW_RECENT_MS ||
    now - (state.followSeqAt || 0) < FOLLOW_REARM_MS
  ) {
    return;
  }
  updatePeerState(key, { follow: { since: now, step: 0 } });
  followKeys.add(key);
  startWaitTimer();
}

function isExcludedPeer(
  rule: AutoReplyRuleConfig,
  chatId: string,
  username: string | null | undefined
): boolean {
  const excluded = new Set(rule.excludedTargets);
  return (
    excluded.has(chatId.toLowerCase()) ||
    Boolean(username && (excluded.has(username) || excluded.has(`@${username}`)))
  );
}

function countRecentFollows(accountId: string, now: number): number {
  let n = 0;
  for (const [key, s] of peerStates) {
    if (key.startsWith(`${accountId}__`) && now - (s.lastFollowAt || 0) < 24 * 3600_000) n++;
  }
  return n;
}

let checkingFollows = false;

/** Khách im lặng quá thời gian đã đặt thì nhắn hỏi lại */
export async function checkFollowUps(): Promise<void> {
  if (checkingFollows) return;
  checkingFollows = true;
  try {
    for (const key of [...followKeys]) {
      const state = peerStates.get(key);
      const follow = state?.follow;
      const splitAt = key.indexOf('__');
      const accountId = key.slice(0, splitAt);
      const chatId = key.slice(splitAt + 2);
      const rule = getEffectiveRuleForAccount(accountId);
      const step = follow && rule.followSteps[follow.step];
      const now = Date.now();

      if (!state || !follow || !step || !rule.enabled || !rule.followEnabled || state.waiting) {
        clearFollow(key);
        continue;
      }
      const dueAt = follow.since + step.delayMinutes * 60_000;
      if (now < dueAt || pendingJobs.has(key)) continue;
      if (
        now - dueAt > FOLLOW_STALE_MS ||
        isExcludedPeer(rule, chatId, state.username) ||
        (rule.skipArchived && getCachedDialogMeta(accountId, chatId)?.archived)
      ) {
        clearFollow(key);
        continue;
      }
      const inHours = isInsideScheduledWindow(
        {
          ...rule,
          timedStartTime: rule.followStartTime,
          timedEndTime: rule.followEndTime,
          timedDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        },
        new Date(now)
      );
      if (
        !inHours ||
        now < (followBlockedUntil.get(accountId) || 0) ||
        now - (lastFollowByAccount.get(accountId) || 0) < FOLLOW_GAP_MS ||
        countRecentFollows(accountId, now) >= rule.followDailyMax
      ) {
        continue;
      }

      // Hỏi thẳng Telegram xem tin cuối có đúng là của mình không, phòng khi worker lỡ mất tin khách
      let client: TelegramClient;
      let last: unknown;
      try {
        client = accountManager.requireOnlineClient(accountId);
        const peer = await accountManager.resolveInputPeer(client, chatId);
        last = (await client.getMessages(peer, { limit: 1 }))[0];
      } catch {
        continue; // Không chắc thì chưa gửi, lượt sau kiểm tra lại
      }
      if (peerStates.get(key)?.follow !== follow || pendingJobs.has(key)) continue;
      const lastIsMine = last instanceof Api.Message && Boolean(last.out);
      const lastIsAuto = lastIsMine && state.autoMsgIds?.includes((last as Api.Message).id);
      if (!lastIsMine || (rule.followAfter === 'auto' && !lastIsAuto)) {
        clearFollow(key);
        continue;
      }

      lastFollowByAccount.set(accountId, now);
      scheduleAutoReply(
        {
          accountId,
          client,
          chatId,
          key,
          peerName: state.peerName || 'bạn',
          accountNick: localVault.getById(accountId)?.nick || accountId,
          rule,
        },
        {
          kind: 'follow',
          detail: `lần ${follow.step + 1}/${rule.followSteps.length}`,
          parts: [{ html: step.html, attachments: step.attachments }],
          choiceIds: [],
        }
      );
    }
  } finally {
    checkingFollows = false;
  }
}

function finishFollowStep(accountId: string, key: string, sentAt: number): void {
  const state = peerStates.get(key);
  const follow = state?.follow;
  updatePeerState(key, {
    lastFollowAt: sentAt,
    ...(!follow || follow.step === 0 ? { followSeqAt: sentAt } : {}),
  });
  if (!follow) return; // Khách vừa nhắn trong lúc đang gửi
  const nextStep = follow.step + 1;
  if (nextStep < getEffectiveRuleForAccount(accountId).followSteps.length) {
    updatePeerState(key, { follow: { since: sentAt, step: nextStep } });
  } else {
    clearFollow(key);
  }
}

/** Hỏi thẳng Telegram: chủ nick có thể đã rep lúc worker mất mạng nên không thấy tin gửi đi */
async function hasRepliedOnTelegram(
  accountId: string,
  chatId: string,
  state: PeerAutoReplyState,
  since: number
): Promise<boolean> {
  try {
    const client = accountManager.requireOnlineClient(accountId);
    const peer = await accountManager.resolveInputPeer(client, chatId);
    const recent = await client.getMessages(peer, { limit: 10 });
    return recent.some(
      (m) =>
        m instanceof Api.Message &&
        Boolean(m.out) &&
        m.date * 1000 > since &&
        !state.autoMsgIds?.includes(m.id)
    );
  } catch {
    return false; // Không hỏi được thì thà nhắc dư còn hơn bỏ sót khách
  }
}

let checkingWaiting = false;

/** Nhắc lại chủ nick khi khách chọn gặp người thật mà quá số phút đã đặt chưa ai rep */
export async function checkWaitingCustomers(): Promise<void> {
  if (checkingWaiting) return;
  checkingWaiting = true;
  try {
    for (const key of [...waitingKeys]) {
      const state = peerStates.get(key);
      const waiting = state?.waiting;
      const splitAt = key.indexOf('__');
      const accountId = key.slice(0, splitAt);
      const chatId = key.slice(splitAt + 2);
      const rule = getEffectiveRuleForAccount(accountId);
      const now = Date.now();

      if (
        !state ||
        !waiting ||
        !rule.enabled ||
        !(rule.menuEnabled || rule.askEnabled) ||
        !rule.waitAlertEnabled ||
        waiting.alertsSent >= rule.waitAlertTimes ||
        now - waiting.since > WAIT_MAX_AGE_MS
      ) {
        clearWaiting(key);
        continue;
      }
      if (now - Math.max(waiting.since, waiting.lastAlertAt) < rule.waitAlertMinutes * 60_000) {
        continue;
      }

      const replied = await hasRepliedOnTelegram(accountId, chatId, state, waiting.since);
      // Trong lúc hỏi Telegram, chủ nick có thể vừa rep hoặc khách vừa chọn lại
      if (peerStates.get(key)?.waiting !== waiting) continue;
      if (replied) {
        notifyManualOutgoingDm(accountId, chatId);
        continue;
      }

      const accountNick = localVault.getById(accountId)?.nick || accountId;
      const nth = waiting.alertsSent + 1;
      updatePeerState(key, { waiting: { ...waiting, alertsSent: nth, lastAlertAt: now } });
      const minutes = Math.max(1, Math.floor((now - waiting.since) / 60_000));
      const waited =
        minutes < 60
          ? `${minutes} phút`
          : `${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ''}`;
      void dispatchPushNotification({
        title: `[${accountNick}] ${waiting.peerName} chờ ${waited} chưa ai rep`,
        body: `${waiting.asked ? 'Khách hỏi' : 'Khách đã chọn'} "${waiting.title}". Nhắc lần ${nth}/${rule.waitAlertTimes}.`,
        fcmTag: `${key}_wait_${waiting.since}_${nth}`,
        conversationId: key,
        accountId,
        accountNick,
      }).catch((err) => console.warn('[AutoReply] Lỗi nhắc khách chờ:', (err as Error).message));
      pushActivity({
        accountId,
        accountNick,
        chatId,
        peerName: waiting.peerName,
        kind: 'wait_alert',
        detail: `${waiting.title}, chờ ${waited}`,
        status: 'sent',
      });
    }
  } finally {
    checkingWaiting = false;
  }
}

function beginAutoSend(key: string): void {
  const cur = autoSends.get(key);
  if (cur) cur.active += 1;
  else autoSends.set(key, { active: 1, heldMsgIds: [] });
}

function endAutoSend(accountId: string, chatId: string, sentOk: boolean): void {
  const key = `${accountId}__${chatId}`;
  const cur = autoSends.get(key);
  if (!cur) return;
  cur.active -= 1;
  if (cur.active > 0) return;
  autoSends.delete(key);
  // Gửi lỗi giữa chừng thì không biết chắc tin nào của máy, nên không coi là rep tay
  if (!sentOk) return;
  for (const id of cur.heldMsgIds) notifyManualOutgoingDm(accountId, chatId, id);
}

function isMenuKind(kind: AutoReplyKind): boolean {
  return kind === 'menu' || kind === 'menu_human' || kind === 'ask';
}

/** Khách đang chờ mình trả lời, không phải mình chờ khách */
function leavesCustomerWaiting(job: PendingAutoReplyJob): boolean {
  return (
    job.kind === 'menu_human' ||
    job.kind === 'timed' ||
    job.choiceIds.some((id) => id.startsWith('ask:'))
  );
}

function isMenuPaused(state: PeerAutoReplyState, rule: AutoReplyRuleConfig, now: number): boolean {
  const since = Math.max(state.lastManualAt || 0, state.humanRequestedAt || 0);
  return since > 0 && now - since < rule.menuPauseHours * 3600_000;
}

function isMenuLooping(key: string, now: number): boolean {
  const recent = (menuReplyTimes.get(key) || []).filter((t) => now - t < MENU_LOOP_WINDOW_MS);
  recent.push(now);
  menuReplyTimes.set(key, recent);
  return recent.length > MENU_LOOP_MAX;
}

function renderRootMenu(rule: AutoReplyRuleConfig): string {
  const intro = hasHtmlContent(rule.menuIntro) ? rule.menuIntro : '';
  return renderMenuList(rule.menuOptions, intro, true);
}

function buildChoiceParts(rule: AutoReplyRuleConfig, choice: MenuChoice): ReplyPart[] {
  if (choice.type === 'root') {
    return joinMenuParts('', [], renderRootMenu(rule), choice.withMedia ? rule.menuAttachments : []);
  }
  const { option } = choice;
  if (option.action === 'submenu') {
    const intro = hasHtmlContent(option.replyHtml) ? '' : `<b>${escapeHtmlBasic(option.title)}</b>`;
    return joinReplyParts(
      option.replyHtml,
      option.replyAttachments,
      renderMenuList(option.children, intro, false)
    );
  }
  const hasReply = hasRuleContent(option.replyHtml, option.replyAttachments);
  const footer =
    option.action === 'reply' && hasReply ? escapeHtmlBasic(rule.menuFooter.trim()) : '';
  return joinReplyParts(option.replyHtml, option.replyAttachments, footer);
}

/**
 * Main entry point hooked into incoming Private DM messages on all 11 accounts.
 */
export async function handleAutoReplyForIncomingDm(params: {
  accountId: string;
  client: TelegramClient;
  msg: Api.Message;
  chatId: string;
  isArchived: boolean;
}): Promise<void> {
  const { accountId, client, msg, chatId, isArchived } = params;
  const key = `${accountId}__${chatId}`;
  const now = Date.now();
  const msgCreatedAt = msg.date ? msg.date * 1000 : now;

  // Khách nhắn lại rồi thì thôi hỏi, kể cả khi tin hỏi đang chờ gửi
  clearFollow(key);
  const queued = pendingJobs.get(key);
  if (queued?.kind === 'follow') {
    queued.cancelled = true;
    if (queued.typingTimer) clearTimeout(queued.typingTimer);
    clearTimeout(queued.sendTimer);
    pendingJobs.delete(key);
  }

  // Ignore very old catch-up messages on reconnect (> 90 seconds old)
  if (now - msgCreatedAt > 90_000) return;

  const rule = getEffectiveRuleForAccount(accountId);
  if (!rule.enabled) {
    // Still track lastIncomingAt silently so returning-customer math stays accurate when enabled later
    const st = peerStates.get(key);
    if (st) {
      st.lastIncomingAt = now;
      scheduleSaveStateToDisk();
    }
    return;
  }

  // 1. Hard safety filters
  if (SYSTEM_TELEGRAM_IDS.has(chatId)) return;

  const runtime = accountManager.getRuntime(accountId);
  if (runtime.telegramUserId && chatId === runtime.telegramUserId) return; // Saved Messages

  if (rule.skipArchived && isArchived) return;

  if (rule.skipOwnAccounts) {
    for (const acc of localVault.getAll()) {
      const rt = accountManager.getRuntime(acc.id);
      if (rt.telegramUserId && rt.telegramUserId === chatId) {
        return; // Anti-loop: never auto-reply between our own 11 accounts!
      }
    }
  }

  const sender = await msg.getSender().catch(() => undefined);
  if (rule.skipBots && sender instanceof Api.User && sender.bot) {
    return;
  }

  const senderUsername =
    sender instanceof Api.User && typeof sender.username === 'string'
      ? sender.username.toLowerCase()
      : null;

  if (isExcludedPeer(rule, chatId, senderUsername)) return;

  const peerName =
    sender instanceof Api.User
      ? [sender.firstName, sender.lastName].filter(Boolean).join(' ') ||
        sender.username ||
        'bạn'
      : 'bạn';
  const accountNick = localVault.getById(accountId)?.nick || accountId;

  // Snapshot previous state BEFORE updating lastIncomingAt
  const prevState: PeerAutoReplyState = { ...(peerStates.get(key) || emptyPeerState()) };

  // Update incoming timestamp immediately
  updatePeerState(key, {
    lastIncomingAt: now,
    peerName,
    username: senderUsername,
    noFollow: isClosingMessage(msg.message || ''),
  });

  // 2. Menu: khách nhắn số/từ khoá của một mục thì trả lời đúng mục đó, ưu tiên hơn tin theo giờ
  const paused = isMenuPaused(prevState, rule, now);
  const menuReady = rule.menuEnabled && rule.menuOptions.length > 0 && !paused;
  const choice = menuReady
    ? resolveMenuChoice({
        options: rule.menuOptions,
        currentMenuId: prevState.menuId,
        sessionActive: now - (prevState.menuActiveAt || 0) < MENU_SESSION_MS,
        text: msg.message || '',
      })
    : null;
  const target = { accountId, client, chatId, key, peerName, accountNick, rule };

  // Bộ từ khoá riêng cụ thể hơn từ khoá của menu nên được ưu tiên; chỉ nhắn số thì vẫn là chọn menu
  const text = msg.message || '';
  const sets =
    rule.askEnabled && !paused && !isMenuNumber(text)
      ? matchAskSets(rule.askSets, text).filter(
          (s) => now - (prevState.askSetAt?.[s.id] || 0) >= ASK_REPEAT_GAP_MS
        )
      : [];

  if (choice?.type === 'option' && sets.length === 0) {
    handleMenuChoice(target, choice);
    return;
  }

  const timedHasContent = hasRuleContent(rule.timedHtml, rule.timedAttachments);
  const inTimedWindow =
    rule.timedEnabled && timedHasContent && isInsideScheduledWindow(rule, new Date(now));

  // Khách hỏi hàng/hỏi giá/gửi ảnh món. Trong khung giờ nghỉ thì để tin theo giờ trả lời,
  // tránh hẹn "báo lại ngay" lúc nửa đêm. Bộ từ khoá là thông tin có sẵn nên giờ nào cũng trả lời
  const question =
    sets.length > 0
      ? { text: describeQuestion(msg), sets, quiet: inTimedWindow }
      : rule.askEnabled && !paused && !inTimedWindow && !choice
        ? readQuestion(rule, msg)
        : null;

  // Burst coalescing: if an auto-reply is already queued for this peer, don't double-schedule!
  if (pendingJobs.has(key)) {
    if (question) handleQuestion(target, question);
    return;
  }

  // 3. Evaluate Scheduled Time-Window Auto-Reply
  const timedCooldownMs = rule.timedCooldownHours * 3600_000;
  const shouldSendTimed =
    inTimedWindow && now - (prevState.lastTimedSentAt || 0) >= timedCooldownMs;

  // 4. Evaluate Greeting Message (New customer vs Returning customer after X days)
  let greetingKind: 'greeting_new' | 'greeting_returning' | null = null;
  const greetingHasContent = hasRuleContent(rule.greetingHtml, rule.greetingAttachments);
  const greetingReady = rule.greetingEnabled && greetingHasContent;
  // Tắt tin chào mà vẫn bật menu thì menu được gửi cho cả khách mới lẫn khách cũ quay lại
  const greetForNew = rule.greetingEnabled ? rule.greetingForNew : menuReady;
  const greetForReturning = rule.greetingEnabled ? rule.greetingForReturning : menuReady;
  const returningMs = rule.returningDays * 86_400_000;

  if (
    (greetingReady || menuReady) &&
    (greetForNew || greetForReturning) &&
    !(shouldSendTimed && rule.timedPriorityOverGreeting)
  ) {
    // Respect returning-days cooldown so we never re-greet the same customer twice in the same window
    const greetedRecently =
      prevState.lastGreetingSentAt > 0 && now - prevState.lastGreetingSentAt < returningMs;

    if (!greetedRecently) {
      const lastInteractionAt = Math.max(
        prevState.lastIncomingAt || 0,
        prevState.lastOutgoingAt || 0
      );

      if (lastInteractionAt === 0) {
        // First time Worker sees this DM — check last 2 real Telegram messages to avoid false positives on active chats!
        try {
          const peer = await accountManager.resolveInputPeer(client, chatId);
          const recentMsgs = await client.getMessages(peer, { limit: 2 });
          const olderMsg = recentMsgs.find(
            (m) => m instanceof Api.Message && m.id !== msg.id
          ) as Api.Message | undefined;

          if (!olderMsg) {
            if (greetForNew) {
              greetingKind = 'greeting_new';
            }
          } else {
            const prevMsgMs = olderMsg.date ? olderMsg.date * 1000 : now;
            if (greetForReturning && now - prevMsgMs >= returningMs) {
              greetingKind = 'greeting_returning';
            }
          }
        } catch {
          // If history lookup fails transiently, fail safe (skip rather than falsely spam)
        }
      } else {
        if (greetForReturning && now - lastInteractionAt >= returningMs) {
          greetingKind = 'greeting_returning';
        }
      }
    }
  }

  // 5. Decide final action (priority rule)
  const useTimed = shouldSendTimed && (!greetingKind || rule.timedPriorityOverGreeting);
  if (!useTimed && !greetingKind) {
    // Khách nhắn "menu" hoặc "0" để xem lại
    if (question) handleQuestion(target, question);
    else if (choice?.type === 'root') handleMenuChoice(target, choice);
    return;
  }
  // A menu reply may have been queued while we were reading the chat history above
  if (pendingJobs.has(key)) {
    if (question) handleQuestion(target, question);
    return;
  }

  const sendGreetingBody = !useTimed && greetingReady;
  const parts = joinMenuParts(
    useTimed ? rule.timedHtml : sendGreetingBody ? rule.greetingHtml : '',
    useTimed ? rule.timedAttachments : sendGreetingBody ? rule.greetingAttachments : [],
    menuReady ? renderRootMenu(rule) : '',
    rule.menuAttachments
  );
  if (menuReady) updatePeerState(key, { menuActiveAt: now, menuId: '' });
  scheduleAutoReply(target, { kind: useTimed ? 'timed' : greetingKind!, parts, choiceIds: [] });
  // Khách mới hỏi hàng ngay câu đầu: chào xong trả lời luôn câu hỏi
  if (question) handleQuestion(target, question);
}

interface CustomerQuestion {
  text: string;
  /** Câu trả lời mặc định, khi không khớp bộ từ khoá nào */
  answer?: AutoReplyAskAnswer;
  sets?: AutoReplyAskSet[];
  /** Đang ngoài giờ: trả lời khách nhưng không nhắc chủ nick */
  quiet?: boolean;
}

function describeQuestion(msg: Api.Message): string {
  const text = (msg.message || '').replace(/\s+/g, ' ').trim();
  const snippet = text.length > 80 ? `${text.slice(0, 77)}...` : text;
  const hasPhoto = msg.media instanceof Api.MessageMediaPhoto;
  return [hasPhoto ? '[Hình ảnh]' : '', snippet].filter(Boolean).join(' ');
}

function readQuestion(rule: AutoReplyRuleConfig, msg: Api.Message): CustomerQuestion | null {
  const kind = classifyQuestion(msg.message || '');
  const hasPhoto = msg.media instanceof Api.MessageMediaPhoto;
  if (!kind && !(hasPhoto && rule.askPhotos)) return null;
  return {
    text: describeQuestion(msg),
    // Ảnh không kèm câu hỏi khác thì coi như hỏi còn món trong ảnh không
    answer: kind === 'other' ? 'check' : rule.askDefault,
  };
}

const ASK_ANSWER_LABELS: Record<AutoReplyAskAnswer, string> = {
  check: 'báo chờ',
  yes: 'trả lời có',
  no: 'trả lời không',
};

function handleQuestion(target: AutoReplyTarget, question: CustomerQuestion): void {
  const { key, rule, peerName } = target;
  const now = Date.now();
  const state = peerStates.get(key) || emptyPeerState();

  // Khách hỏi thêm khi đang chờ thì giữ nguyên mốc chờ, chỉ đổi sang câu mới nhất
  const sets = question.sets || [];
  const needsHuman = !question.quiet && (sets.length === 0 || sets.some((s) => s.handoff));
  if (rule.waitAlertEnabled && needsHuman) {
    const base = state.waiting || { since: now, alertsSent: 0, lastAlertAt: 0 };
    updatePeerState(key, { waiting: { ...base, title: question.text, asked: true, peerName } });
    waitingKeys.add(key);
    startWaitTimer();
  }

  if (sets.length > 0) {
    replyWithSets(target, question, sets);
    return;
  }

  const answer = question.answer || 'check';
  if (answer === 'check' && now - (state.lastAskCheckAt || 0) < ASK_REPEAT_GAP_MS) return;

  const choiceId = `ask:${answer}`;
  const pending = pendingJobs.get(key);
  if (pending?.choiceIds.includes(choiceId)) return;
  if (isMenuLooping(key, now)) {
    updatePeerState(key, { humanRequestedAt: now });
    return;
  }
  if (answer === 'check') updatePeerState(key, { lastAskCheckAt: now });

  const parts: ReplyPart[] = [
    { html: escapeHtmlBasic(rule.askReplies[answer]), attachments: [] },
  ];
  const detail = `${question.text} (${ASK_ANSWER_LABELS[answer]})`;
  queueAskReply(target, { detail, parts, choiceIds: [choiceId] });
}

/** Gộp vào tin đang chờ gửi nếu có, không thì hẹn gửi mới */
function queueAskReply(
  target: AutoReplyTarget,
  plan: { detail: string; parts: ReplyPart[]; choiceIds: string[] }
): void {
  const pending = pendingJobs.get(target.key);
  if (!pending) {
    scheduleAutoReply(target, { kind: 'ask', ...plan });
    return;
  }
  pending.parts.push(...renderParts(plan.parts, target));
  pending.choiceIds.push(...plan.choiceIds);
  pending.detail = [pending.detail, plan.detail].filter(Boolean).join(', ');
}

function replyWithSets(
  target: AutoReplyTarget,
  question: CustomerQuestion,
  sets: AutoReplyAskSet[]
): void {
  const { key } = target;
  const now = Date.now();
  if (isMenuLooping(key, now)) {
    updatePeerState(key, { humanRequestedAt: now });
    return;
  }
  const recent = Object.entries(peerStates.get(key)?.askSetAt || {}).filter(
    ([, at]) => now - at < ASK_REPEAT_GAP_MS
  );
  const fresh = sets.filter((s) => !recent.some(([id]) => id === s.id));
  if (fresh.length === 0) return;
  updatePeerState(key, {
    askSetAt: Object.fromEntries([...recent, ...fresh.map((s) => [s.id, now] as const)]),
  });
  queueAskReply(target, {
    detail: `${question.text} (${fresh.map((s) => s.name || s.keywords[0]).join(', ')})`,
    parts: fresh.map((s) => ({ html: s.replyHtml, attachments: s.replyAttachments })),
    // "ask:" nghĩa là khách còn chờ mình, nên không đếm giờ hỏi lại khách
    choiceIds: fresh.map((s) => (s.handoff ? `ask:set:${s.id}` : `set:${s.id}`)),
  });
}

interface AutoReplyTarget {
  accountId: string;
  client: TelegramClient;
  chatId: string;
  key: string;
  peerName: string;
  accountNick: string;
  rule: AutoReplyRuleConfig;
}

function handleMenuChoice(target: AutoReplyTarget, choice: MenuChoice): void {
  const { key, rule, accountId, accountNick, chatId, peerName } = target;
  const now = Date.now();
  const option: AutoReplyMenuOption | null = choice.type === 'option' ? choice.option : null;
  const choiceId = option?.id || 'root';

  const pending = pendingJobs.get(key);
  if (pending) {
    // Tin chào đang chờ gửi đã kèm menu rồi; mục vừa chọn xong thì không gửi lặp
    if (!isMenuKind(pending.kind) || pending.choiceIds.includes(choiceId)) return;
    if (pending.choiceIds.length >= MAX_QUEUED_CHOICES) return;
  }

  if (isMenuLooping(key, now)) {
    updatePeerState(key, { humanRequestedAt: now });
    console.warn(
      `[AutoReply][${accountNick}] "${peerName}" nhắn quá dồn, tạm dừng menu ${rule.menuPauseHours} giờ.`
    );
    return;
  }

  const isHuman = option?.action === 'human';
  updatePeerState(key, {
    menuActiveAt: now,
    ...(choice.type === 'root' ? { menuId: '' } : {}),
    ...(option?.action === 'submenu' ? { menuId: option.id } : {}),
    ...(isHuman ? { humanRequestedAt: now, menuId: '' } : {}),
  });

  if (isHuman) {
    if (rule.waitAlertEnabled) {
      const title = option!.title;
      updatePeerState(key, {
        waiting: { since: now, title, peerName, alertsSent: 0, lastAlertAt: 0 },
      });
      waitingKeys.add(key);
      startWaitTimer();
    }
    void dispatchPushNotification({
      title: `[${accountNick}] ${peerName} cần gặp người thật`,
      body: `Khách chọn "${option!.title}". Menu tự động nghỉ ${rule.menuPauseHours} giờ với khách này.`,
      fcmTag: `${key}_human`,
      conversationId: key,
      accountId,
      accountNick,
    }).catch((err) => console.warn('[AutoReply] Lỗi báo khách cần gặp người thật:', (err as Error).message));
  }

  const kind: AutoReplyKind = isHuman ? 'menu_human' : 'menu';
  const detail = option?.title || 'Menu chính';
  const parts = buildChoiceParts(rule, choice);

  if (pending) {
    pending.parts.push(...renderParts(parts, target));
    pending.choiceIds.push(choiceId);
    pending.detail = [pending.detail, detail].filter(Boolean).join(', ');
    if (isHuman) pending.kind = kind;
    return;
  }
  if (parts.length === 0) {
    // Mục chuyển người thật có thể để trống lời nhắn: vẫn dừng menu và báo chủ nick
    if (isHuman) {
      pushActivity({ accountId, accountNick, chatId, peerName, kind, detail, status: 'sent' });
    }
    return;
  }
  scheduleAutoReply(target, { kind, detail, parts, choiceIds: [choiceId] });
}

function renderParts(parts: ReplyPart[], target: AutoReplyTarget): ReplyPart[] {
  const vars = { peerName: target.peerName, accountNick: target.accountNick };
  return parts.map((p) => ({
    html: applyAutoReplyVariables(p.html, vars),
    attachments: [...p.attachments],
  }));
}

function scheduleAutoReply(
  target: AutoReplyTarget,
  plan: { kind: AutoReplyKind; detail?: string; parts: ReplyPart[]; choiceIds: string[] }
): void {
  const { accountId, client, chatId, key, peerName, accountNick, rule } = target;

  // 6. Schedule human-like random delay (default 3–6s) + Typing simulation
  const minMs = Math.round(rule.delayMinSec * 1000);
  const maxMs = Math.round(rule.delayMaxSec * 1000);
  const delayMs =
    maxMs > minMs ? minMs + Math.floor(Math.random() * (maxMs - minMs + 1)) : minMs;

  const job: PendingAutoReplyJob = {
    key,
    accountId,
    chatId,
    peerName,
    kind: plan.kind,
    detail: plan.detail,
    parts: renderParts(plan.parts, target),
    choiceIds: plan.choiceIds,
    cancelIfManualReply: rule.cancelIfManualReply,
    cancelled: false,
    typingTimer: null,
    sendTimer: null as unknown as NodeJS.Timeout,
  };

  if (rule.simulateTyping && delayMs >= 1200) {
    const typingStartMs = Math.max(400, Math.floor(delayMs * 0.35));
    job.typingTimer = setTimeout(async () => {
      if (job.cancelled) return;
      try {
        const peer = await accountManager.resolveInputPeer(client, chatId);
        await client.invoke(
          new Api.messages.SetTyping({
            peer,
            action: new Api.SendMessageTypingAction(),
          })
        );
      } catch {
        // Ignore typing indicator errors
      }
    }, typingStartMs);
  }

  job.sendTimer = setTimeout(() => {
    void sendAutoReplyJob(job, accountNick, delayMs);
  }, delayMs);

  pendingJobs.set(key, job);
}

async function sendAutoReplyJob(
  job: PendingAutoReplyJob,
  accountNick: string,
  delayMs: number
): Promise<void> {
  const { key, accountId, chatId, peerName } = job;
  pendingJobs.delete(key);
  if (job.typingTimer) clearTimeout(job.typingTimer);
  if (job.cancelled) return;

  const { kind, detail } = job;
  const startedAt = Date.now();
  let sentOk = false;

  // Protect our own outgoing echo from being mistaken for a manual reply
  beginAutoSend(key);
  try {
    for (let i = 0; i < job.parts.length; i++) {
      if (i > 0) {
        await new Promise((resolve) => setTimeout(resolve, MULTI_PART_GAP_MS));
        // Chủ nick vừa rep tay giữa hai tin thì thôi phần còn lại
        if ((peerStates.get(key)?.lastManualAt || 0) >= startedAt) break;
      }
      const res = await sendTelegramPost(accountId, chatId, {
        html: job.parts[i].html,
        attachments: job.parts[i].attachments,
        linkPreview: true,
      });
      const known = peerStates.get(key)?.autoMsgIds || [];
      updatePeerState(key, { autoMsgIds: [...known, ...(res.messageIds || [])].slice(-30) });
    }
    sentOk = true;

    const st = peerStates.get(key) || emptyPeerState();
    const sentAt = Date.now();
    updatePeerState(key, {
      lastOutgoingAt: sentAt,
      ...(kind === 'timed'
        ? { lastTimedSentAt: sentAt, totalTimedSent: (st.totalTimedSent || 0) + 1 }
        : isMenuKind(kind)
          ? { totalMenuSent: (st.totalMenuSent || 0) + 1 }
          : kind === 'follow'
            ? {}
          : { lastGreetingSentAt: sentAt, totalGreetingsSent: (st.totalGreetingsSent || 0) + 1 }),
    });

    if (kind === 'follow') finishFollowStep(accountId, key, sentAt);
    else if (!leavesCustomerWaiting(job) && (st.lastIncomingAt || 0) <= startedAt) {
      armFollow(accountId, key);
    }

    pushActivity({ accountId, accountNick, chatId, peerName, kind, detail, status: 'sent' });
    console.log(
      `[AutoReply][${accountNick}] ✅ Đã tự động gửi (${kind}) tới "${peerName}" sau ${(delayMs / 1000).toFixed(1)}s.`
    );
  } catch (err) {
    const errMsg = (err as Error).message || 'Lỗi gửi tin tự động';
    if (kind === 'follow') {
      clearFollow(key);
      // Telegram đang siết nick này: nghỉ hỏi lại 24 giờ cho mọi khách của nick
      if (/PEER_FLOOD|FLOOD/i.test(errMsg)) {
        followBlockedUntil.set(accountId, Date.now() + FOLLOW_BLOCK_MS);
      }
    }
    pushActivity({
      accountId,
      accountNick,
      chatId,
      peerName,
      kind,
      detail,
      status: 'failed',
      error: errMsg,
    });
    console.warn(`[AutoReply][${accountNick}] ❌ Lỗi gửi tới "${peerName}":`, errMsg);
  } finally {
    endAutoSend(accountId, chatId, sentOk);
  }
}
