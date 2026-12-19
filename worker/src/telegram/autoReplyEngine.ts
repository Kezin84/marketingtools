import fs from 'node:fs';
import path from 'node:path';
import { Api, TelegramClient } from 'teleproto';
import { env } from '../config/env';
import {
  getDb,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';
import { localVault } from '../db/localStore';
import type {
  AutoReplyActivityItem,
  AutoReplyRuleConfig,
  AutoReplySettingsDoc,
} from '../types';
import { accountManager } from './accountManager';
import { sendTelegramPost } from './messageSender';

interface PeerAutoReplyState {
  lastIncomingAt: number;
  lastOutgoingAt: number;
  lastGreetingSentAt: number;
  lastTimedSentAt: number;
  totalGreetingsSent: number;
  totalTimedSent: number;
}

interface PendingAutoReplyJob {
  key: string;
  accountId: string;
  chatId: string;
  peerName: string;
  kind: 'greeting_new' | 'greeting_returning' | 'timed';
  cancelIfManualReply: boolean;
  cancelled: boolean;
  typingTimer: NodeJS.Timeout | null;
  sendTimer: NodeJS.Timeout;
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
  };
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
const autoSendingUntil = new Map<string, number>();
const recentActivity: AutoReplyActivityItem[] = [];
let stateSaveTimer: NodeJS.Timeout | null = null;
let activityCounter = 0;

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
        }
      }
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
  recentActivity: AutoReplyActivityItem[];
} {
  let totalGreetingsSent = 0;
  let totalTimedSent = 0;
  for (const s of peerStates.values()) {
    totalGreetingsSent += s.totalGreetingsSent || 0;
    totalTimedSent += s.totalTimedSent || 0;
  }
  return {
    settings: currentSettings,
    trackedPeers: peerStates.size,
    pendingCount: pendingJobs.size,
    totalGreetingsSent,
    totalTimedSent,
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

/**
 * Call whenever the user manually sends a DM (via TeleHub Web, Phone, or Telegram Desktop).
 * Immediately cancels any pending delayed auto-reply for that peer so we never double-reply.
 */
export function notifyManualOutgoingDm(accountId: string, chatId: string): void {
  const key = `${accountId}__${chatId}`;
  const now = Date.now();

  // Ignore the Telegram outgoing echo produced by our own auto-reply engine
  const guardUntil = autoSendingUntil.get(key) || 0;
  if (now < guardUntil) {
    return;
  }

  const prev = peerStates.get(key) || {
    lastIncomingAt: 0,
    lastOutgoingAt: 0,
    lastGreetingSentAt: 0,
    lastTimedSentAt: 0,
    totalGreetingsSent: 0,
    totalTimedSent: 0,
  };
  prev.lastOutgoingAt = now;
  peerStates.set(key, prev);
  scheduleSaveStateToDisk();

  const pending = pendingJobs.get(key);
  if (pending && pending.cancelIfManualReply) {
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
      status: 'cancelled_manual',
    });
    console.log(
      `[AutoReply][${accountNick}] Đã huỷ tự động trả lời cho "${pending.peerName}" vì bạn vừa rep tay.`
    );
  }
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

  if (rule.excludedTargets.length > 0) {
    const excludedSet = new Set(rule.excludedTargets);
    if (
      excludedSet.has(chatId.toLowerCase()) ||
      (senderUsername &&
        (excludedSet.has(senderUsername) || excludedSet.has(`@${senderUsername}`)))
    ) {
      return;
    }
  }

  const peerName =
    sender instanceof Api.User
      ? [sender.firstName, sender.lastName].filter(Boolean).join(' ') ||
        sender.username ||
        'bạn'
      : 'bạn';
  const accountNick = localVault.getById(accountId)?.nick || accountId;

  // Snapshot previous state BEFORE updating lastIncomingAt
  const prevState: PeerAutoReplyState = peerStates.get(key)
    ? { ...peerStates.get(key)! }
    : {
        lastIncomingAt: 0,
        lastOutgoingAt: 0,
        lastGreetingSentAt: 0,
        lastTimedSentAt: 0,
        totalGreetingsSent: 0,
        totalTimedSent: 0,
      };

  // Update incoming timestamp immediately
  const updatedState: PeerAutoReplyState = {
    ...prevState,
    lastIncomingAt: now,
  };
  peerStates.set(key, updatedState);
  scheduleSaveStateToDisk();

  // 2. Burst coalescing: if an auto-reply is already queued for this peer, don't double-schedule!
  if (pendingJobs.has(key)) {
    return;
  }

  // 3. Evaluate Scheduled Time-Window Auto-Reply
  const timedHasContent = hasRuleContent(rule.timedHtml, rule.timedAttachments);
  const timedCooldownMs = rule.timedCooldownHours * 3600_000;
  const shouldSendTimed =
    rule.timedEnabled &&
    timedHasContent &&
    isInsideScheduledWindow(rule, new Date(now)) &&
    now - (prevState.lastTimedSentAt || 0) >= timedCooldownMs;

  // 4. Evaluate Greeting Message (New customer vs Returning customer after X days)
  let greetingKind: 'greeting_new' | 'greeting_returning' | null = null;
  const greetingHasContent = hasRuleContent(rule.greetingHtml, rule.greetingAttachments);
  const returningMs = rule.returningDays * 86_400_000;

  if (
    rule.greetingEnabled &&
    greetingHasContent &&
    (rule.greetingForNew || rule.greetingForReturning) &&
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
            if (rule.greetingForNew) {
              greetingKind = 'greeting_new';
            }
          } else {
            const prevMsgMs = olderMsg.date ? olderMsg.date * 1000 : now;
            if (rule.greetingForReturning && now - prevMsgMs >= returningMs) {
              greetingKind = 'greeting_returning';
            }
          }
        } catch {
          // If history lookup fails transiently, fail safe (skip rather than falsely spam)
        }
      } else {
        if (rule.greetingForReturning && now - lastInteractionAt >= returningMs) {
          greetingKind = 'greeting_returning';
        }
      }
    }
  }

  // 5. Decide final action (priority rule)
  let selectedKind: 'greeting_new' | 'greeting_returning' | 'timed' | null = null;
  let templateHtml = '';
  let templateAttachments = rule.greetingAttachments;

  if (shouldSendTimed && (!greetingKind || rule.timedPriorityOverGreeting)) {
    selectedKind = 'timed';
    templateHtml = rule.timedHtml;
    templateAttachments = rule.timedAttachments;
  } else if (greetingKind) {
    selectedKind = greetingKind;
    templateHtml = rule.greetingHtml;
    templateAttachments = rule.greetingAttachments;
  }

  if (!selectedKind) return;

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
    kind: selectedKind,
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

  const finalHtml = applyAutoReplyVariables(templateHtml, {
    peerName,
    accountNick,
  });
  const finalAttachments = [...templateAttachments];
  const finalKind = selectedKind;

  job.sendTimer = setTimeout(async () => {
    pendingJobs.delete(key);
    if (job.typingTimer) clearTimeout(job.typingTimer);
    if (job.cancelled) return;

    // Protect our own outgoing echo from triggering manual-reply cancellation
    autoSendingUntil.set(key, Date.now() + 5000);

    try {
      await sendTelegramPost(accountId, chatId, {
        html: finalHtml,
        attachments: finalAttachments,
        linkPreview: true,
      });

      const st = peerStates.get(key) || {
        lastIncomingAt: now,
        lastOutgoingAt: 0,
        lastGreetingSentAt: 0,
        lastTimedSentAt: 0,
        totalGreetingsSent: 0,
        totalTimedSent: 0,
      };
      const sentAt = Date.now();
      st.lastOutgoingAt = sentAt;
      if (finalKind === 'timed') {
        st.lastTimedSentAt = sentAt;
        st.totalTimedSent = (st.totalTimedSent || 0) + 1;
      } else {
        st.lastGreetingSentAt = sentAt;
        st.totalGreetingsSent = (st.totalGreetingsSent || 0) + 1;
      }
      peerStates.set(key, st);
      scheduleSaveStateToDisk();

      pushActivity({
        accountId,
        accountNick,
        chatId,
        peerName,
        kind: finalKind,
        status: 'sent',
      });
      console.log(
        `[AutoReply][${accountNick}] ✅ Đã tự động gửi (${finalKind}) tới "${peerName}" sau ${(delayMs / 1000).toFixed(1)}s.`
      );
    } catch (err) {
      const errMsg = (err as Error).message || 'Lỗi gửi tin tự động';
      pushActivity({
        accountId,
        accountNick,
        chatId,
        peerName,
        kind: finalKind,
        status: 'failed',
        error: errMsg,
      });
      console.warn(`[AutoReply][${accountNick}] ❌ Lỗi gửi tới "${peerName}":`, errMsg);
    }
  }, delayMs);

  pendingJobs.set(key, job);
}
