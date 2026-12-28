import fs from 'node:fs';
import path from 'node:path';
import { Api } from 'teleproto';
import { env } from '../config/env';
import {
  getDb,
  isQuotaError,
  keepWatching,
  markFirestoreQuotaExceeded,
} from '../db/firebase';
import { localVault } from '../db/localStore';
import type {
  IgnoredSender,
  KeywordHitDoc,
  KeywordMonitorAccountRule,
  KeywordMonitorSettingsDoc,
} from '../types';
import { accountManager } from './accountManager';
import { detectMediaKind } from './dialogSync';
import { entitiesToTelegramHtml } from './formatHelper';

export const DEFAULT_MONITOR_BOT_TOKEN = process.env.MONITOR_BOT_TOKEN || '';

export function createDefaultAccountMonitorRule(): KeywordMonitorAccountRule {
  return {
    enabled: false,
    scopeMode: 'selected_groups',
    selectedChatIds: [],
    keywords: [],
    excludeKeywords: [],
    useGlobalKeywords: true,
    skipArchived: true,
    skipBots: true,
    skipOwnMessages: true,
  };
}

export function createDefaultMonitorSettings(): KeywordMonitorSettingsDoc {
  return {
    enabled: true,
    globalKeywords: [],
    globalExcludeKeywords: [],
    ignoredSenders: [],
    dedupeAcrossAccounts: true,
    botAlertEnabled: true,
    botToken: DEFAULT_MONITOR_BOT_TOKEN,
    botChatId: '',
    maxHitsStored: 500,
    byAccount: {},
    updatedAt: 0,
  };
}

function cleanKeywords(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of arr) {
    const kw = String(raw || '').trim();
    if (!kw) continue;
    const key = kw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kw);
  }
  return out;
}

/** Giữ 1000 người mới thêm gần nhất, mỗi người một dòng */
function cleanSenders(arr: unknown): IgnoredSender[] {
  if (!Array.isArray(arr)) return [];
  const byId = new Map<string, IgnoredSender>();
  for (const raw of arr as Array<Partial<IgnoredSender> | null>) {
    const id = String(raw?.id || '').trim();
    if (id) byId.set(id, { id, name: String(raw?.name || '').trim() || id });
  }
  return [...byId.values()].slice(-1000);
}

function normalizeAccountRule(
  raw?: Partial<KeywordMonitorAccountRule> | null
): KeywordMonitorAccountRule {
  const base = createDefaultAccountMonitorRule();
  if (!raw) return base;
  return {
    enabled: raw.enabled === true,
    scopeMode: raw.scopeMode === 'all_groups' ? 'all_groups' : 'selected_groups',
    selectedChatIds: Array.isArray(raw.selectedChatIds)
      ? Array.from(new Set(raw.selectedChatIds.map((x) => String(x).trim()).filter(Boolean)))
      : [],
    keywords: cleanKeywords(raw.keywords),
    excludeKeywords: cleanKeywords(raw.excludeKeywords),
    useGlobalKeywords: raw.useGlobalKeywords !== false,
    skipArchived: raw.skipArchived !== false,
    skipBots: raw.skipBots !== false,
    skipOwnMessages: raw.skipOwnMessages !== false,
  };
}

function normalizeSettings(
  raw?: Partial<KeywordMonitorSettingsDoc> | null
): KeywordMonitorSettingsDoc {
  const base = createDefaultMonitorSettings();
  if (!raw) return base;
  const byAccount: Record<string, KeywordMonitorAccountRule> = {};
  if (raw.byAccount && typeof raw.byAccount === 'object') {
    for (const [accId, rule] of Object.entries(raw.byAccount)) {
      byAccount[accId] = normalizeAccountRule(rule);
    }
  }
  return {
    enabled: raw.enabled !== false,
    globalKeywords: cleanKeywords(raw.globalKeywords),
    globalExcludeKeywords: cleanKeywords(raw.globalExcludeKeywords),
    ignoredSenders: cleanSenders(raw.ignoredSenders),
    dedupeAcrossAccounts: raw.dedupeAcrossAccounts !== false,
    botAlertEnabled: raw.botAlertEnabled !== false,
    botToken:
      typeof raw.botToken === 'string' && raw.botToken.trim()
        ? raw.botToken.trim()
        : DEFAULT_MONITOR_BOT_TOKEN,
    botChatId: typeof raw.botChatId === 'string' ? raw.botChatId.trim() : '',
    maxHitsStored: Math.max(50, Math.min(2000, Number(raw.maxHitsStored || 500))),
    byAccount,
    updatedAt: Number(raw.updatedAt || Date.now()),
  };
}

const settingsFile = path.join(env.dataDir, 'keyword-monitor-settings.json');
const hitsFile = path.join(env.dataDir, 'keyword-hits.json');

let currentSettings: KeywordMonitorSettingsDoc = createDefaultMonitorSettings();
let hitsList: KeywordHitDoc[] = [];
let hitsSaveTimer: NodeJS.Timeout | null = null;

// Atomic synchronous dedupe cache to prevent 2+ accounts in the same group from double-alerting
const DEDUPE_TTL_MS = 15 * 60 * 1000;
const recentDedupeKeys = new Map<string, number>();

export function getMonitorBotConfig(): {
  botAlertEnabled: boolean;
  botToken: string;
  botChatId: string;
} {
  return {
    botAlertEnabled: currentSettings.botAlertEnabled,
    botToken: currentSettings.botToken,
    botChatId: currentSettings.botChatId,
  };
}

export function loadKeywordMonitorFromDisk(): void {
  try {
    if (fs.existsSync(settingsFile)) {
      const parsed = JSON.parse(
        fs.readFileSync(settingsFile, 'utf8')
      ) as Partial<KeywordMonitorSettingsDoc>;
      currentSettings = normalizeSettings(parsed);
    }
  } catch {
    // Keep default settings
  }

  try {
    if (fs.existsSync(hitsFile)) {
      const parsed = JSON.parse(fs.readFileSync(hitsFile, 'utf8')) as KeywordHitDoc[];
      if (Array.isArray(parsed)) {
        hitsList = parsed.slice(0, currentSettings.maxHitsStored);
      }
      console.log(
        `[KeywordMonitor] Đã nạp ${hitsList.length} tin nhắn khớp từ khoá từ ổ cứng (0 lượt đọc Firestore).`
      );
    }
  } catch {
    hitsList = [];
  }
}

function saveSettingsToDisk(): void {
  try {
    const tmp = `${settingsFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(currentSettings, null, 2), 'utf8');
    fs.renameSync(tmp, settingsFile);
  } catch {
    // Ignore disk write issues
  }
}

function scheduleSaveHitsToDisk(): void {
  if (hitsSaveTimer) return;
  hitsSaveTimer = setTimeout(() => {
    hitsSaveTimer = null;
    try {
      const tmp = `${hitsFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(hitsList), 'utf8');
      fs.renameSync(tmp, hitsFile);
    } catch {
      // Ignore disk write issues
    }
  }, 600);
}

export function flushKeywordMonitorToDisk(): void {
  if (hitsSaveTimer) {
    clearTimeout(hitsSaveTimer);
    hitsSaveTimer = null;
  }
  try {
    const tmp = `${hitsFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(hitsList), 'utf8');
    fs.renameSync(tmp, hitsFile);
  } catch {
    // Ignore shutdown flush errors
  }
}

export function applyKeywordMonitorSettings(
  raw: Partial<KeywordMonitorSettingsDoc>
): KeywordMonitorSettingsDoc {
  currentSettings = normalizeSettings(raw);
  if (hitsList.length > currentSettings.maxHitsStored) {
    hitsList = hitsList.slice(0, currentSettings.maxHitsStored);
    scheduleSaveHitsToDisk();
  }
  saveSettingsToDisk();
  return currentSettings;
}

export function watchKeywordMonitorSettings(): () => void {
  const db = getDb();
  return keepWatching('[KeywordMonitor]', (onError) =>
    db
      .collection('settings')
      .doc('keyword_monitor')
      .onSnapshot((snap) => {
        if (snap.exists) {
          currentSettings = normalizeSettings(snap.data() as Partial<KeywordMonitorSettingsDoc>);
          saveSettingsToDisk();
        }
      }, onError)
  );
}

export function getKeywordMonitorStateSnapshot(): {
  settings: KeywordMonitorSettingsDoc;
  hits: KeywordHitDoc[];
  unreadCount: number;
} {
  let unreadCount = 0;
  for (const h of hitsList) {
    if (!h.read) unreadCount++;
  }
  return {
    settings: currentSettings,
    hits: hitsList,
    unreadCount,
  };
}

export function deleteKeywordHits(params: {
  ids?: string[];
  accountId?: string;
  clearAll?: boolean;
}): { deleted: number; remaining: number } {
  const before = hitsList.length;
  if (params.clearAll) {
    hitsList = [];
  } else if (params.accountId && (!params.ids || params.ids.length === 0)) {
    hitsList = hitsList.filter((h) => h.accountId !== params.accountId);
  } else if (Array.isArray(params.ids) && params.ids.length > 0) {
    const idSet = new Set(params.ids);
    hitsList = hitsList.filter((h) => !idSet.has(h.id));
  }
  const deleted = before - hitsList.length;
  if (deleted > 0) scheduleSaveHitsToDisk();
  return { deleted, remaining: hitsList.length };
}

export function markKeywordHitsRead(params: {
  ids?: string[];
  all?: boolean;
}): { unreadCount: number } {
  let changed = false;
  if (params.all) {
    for (const h of hitsList) {
      if (!h.read) {
        h.read = true;
        changed = true;
      }
    }
  } else if (Array.isArray(params.ids) && params.ids.length > 0) {
    const idSet = new Set(params.ids);
    for (const h of hitsList) {
      if (idSet.has(h.id) && !h.read) {
        h.read = true;
        changed = true;
      }
    }
  }
  if (changed) scheduleSaveHitsToDisk();
  return { unreadCount: hitsList.filter((h) => !h.read).length };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildTelegramMessageLink(
  chatId: string,
  chatUsername: string | null | undefined,
  telegramMsgId: number
): string | null {
  if (chatUsername) {
    return `https://t.me/${chatUsername.replace(/^@/, '')}/${telegramMsgId}`;
  }
  if (chatId.startsWith('-100')) {
    const internalId = chatId.slice(4);
    if (/^\d+$/.test(internalId)) {
      return `https://t.me/c/${internalId}/${telegramMsgId}`;
    }
  }
  return null;
}

async function sendKeywordBotAlert(
  token: string,
  chatId: string,
  hit: KeywordHitDoc
): Promise<{ ok: boolean; error?: string }> {
  const cleanToken = token.trim();
  const cleanChatId = chatId.trim();
  if (!cleanToken || !cleanChatId) {
    return { ok: false, error: 'Chưa điền Bot Token hoặc Chat ID nhận cảnh báo' };
  }

  const kwTags = hit.matchedKeywords.map((k) => `<code>${escapeHtml(k)}</code>`).join(' · ');
  const senderLabel = hit.senderUsername
    ? `${escapeHtml(hit.senderName)} (@${escapeHtml(hit.senderUsername)})`
    : escapeHtml(hit.senderName);
  const directLink = buildTelegramMessageLink(hit.chatId, hit.chatUsername, hit.telegramMsgId);
  const snippet = (hit.text || '').trim().slice(0, 1200);

  const lines = [
    `🎯 <b>BẮT ĐƯỢC TỪ KHOÁ:</b> ${kwTags}`,
    `👤 <b>Nick:</b> ${escapeHtml(hit.accountNick)}`,
    `👥 <b>Nhóm:</b> ${escapeHtml(hit.chatTitle)}`,
    `🧑 <b>Người nhắn:</b> ${senderLabel}`,
    '',
    `💬 ${escapeHtml(snippet || `[${hit.mediaKind || 'Media'}]`)}`,
  ];

  if (directLink) {
    lines.push('', `🔗 <a href="${directLink}">Mở đúng tin nhắn trên Telegram</a>`);
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${cleanToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: lines.join('\n'),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; description?: string }
      | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.description || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function detectMonitorBotChats(botToken: string): Promise<{
  bot: { id: number; name: string; username: string | null } | null;
  chats: Array<{ id: string; title: string; username: string | null; type: string }>;
}> {
  const token = (botToken || currentSettings.botToken || DEFAULT_MONITOR_BOT_TOKEN).trim();
  if (!token) {
    throw new Error('Chưa nhập Bot Token.');
  }

  type BotUpdateChat = {
    id: number;
    type?: string;
    title?: string;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  const [meRes, upRes] = await Promise.all([
    fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json()) as Promise<{
      ok?: boolean;
      description?: string;
      result?: { id: number; first_name?: string; username?: string };
    }>,
    fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=50`).then((r) => r.json()) as Promise<{
      ok?: boolean;
      description?: string;
      result?: Array<{
        message?: { chat?: BotUpdateChat };
        channel_post?: { chat?: BotUpdateChat };
        my_chat_member?: { chat?: BotUpdateChat };
      }>;
    }>,
  ]);

  if (!meRes?.ok || !meRes.result) {
    throw new Error(meRes?.description || 'Bot Token không hợp lệ.');
  }

  const bot = {
    id: meRes.result.id,
    name: meRes.result.first_name || 'Bot',
    username: meRes.result.username || null,
  };

  const chatMap = new Map<
    string,
    { id: string; title: string; username: string | null; type: string }
  >();
  for (const u of upRes?.result || []) {
    const chat = u.message?.chat || u.channel_post?.chat || u.my_chat_member?.chat;
    if (!chat || typeof chat.id !== 'number') continue;
    const idStr = String(chat.id);
    const title =
      chat.title ||
      [chat.first_name, chat.last_name].filter(Boolean).join(' ') ||
      (chat.username ? `@${chat.username}` : idStr);
    chatMap.set(idStr, {
      id: idStr,
      title,
      username: chat.username || null,
      type: chat.type || 'private',
    });
  }

  return {
    bot,
    chats: Array.from(chatMap.values()).reverse(),
  };
}

export async function sendTestMonitorBotAlert(
  botToken: string,
  botChatId: string
): Promise<{ ok: true }> {
  const token = (botToken || currentSettings.botToken || DEFAULT_MONITOR_BOT_TOKEN).trim();
  const chatId = (botChatId || currentSettings.botChatId).trim();
  if (!token || !chatId) {
    throw new Error('Hãy nhập đủ Bot Token và Chat ID trước khi gửi thử.');
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: '✅ <b>SUPER SONAI — Kết nối Bot lọc từ khoá thành công!</b>\nMọi tin nhắn khớp từ khoá trong các nhóm chỉ định sẽ được báo ngay tại đây.',
      parse_mode: 'HTML',
    }),
  });
  const data = (await res.json().catch(() => null)) as
    | { ok?: boolean; description?: string }
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(
      data?.description ||
        `Telegram Bot API báo lỗi (HTTP ${res.status}). Hãy đảm bảo bạn đã bấm /start với bot.`
    );
  }
  return { ok: true };
}

function getEffectiveAccountRule(accountId: string): KeywordMonitorAccountRule {
  return currentSettings.byAccount[accountId] || createDefaultAccountMonitorRule();
}

/**
 * Pure RAM fast-path scan on EVERY incoming group/channel message (even muted groups!).
 * Zero Telegram RPCs & zero disk I/O unless a keyword actually matches!
 */
export async function handleKeywordMonitorIncomingGroupMessage(params: {
  accountId: string;
  msg: Api.Message;
  chatId: string;
  isArchived: boolean;
}): Promise<KeywordHitDoc | null> {
  if (!currentSettings.enabled) return null;

  const { accountId, msg, chatId, isArchived } = params;
  const text = (msg.message || '').trim();
  if (!text) return null;

  const rule = getEffectiveAccountRule(accountId);
  if (!rule.enabled) return null;
  if (rule.skipArchived && isArchived) return null;
  if (rule.skipOwnMessages && msg.out) return null;

  if (
    rule.scopeMode === 'selected_groups' &&
    !rule.selectedChatIds.includes(chatId)
  ) {
    return null;
  }

  // Merge effective keywords & exclude (negative) keywords for this account
  const effectiveKeywords: string[] = [];
  const seenKw = new Set<string>();
  const addKws = (target: string[], seen: Set<string>, list: string[]) => {
    for (const kw of list) {
      const lower = kw.toLowerCase();
      if (lower && !seen.has(lower)) {
        seen.add(lower);
        target.push(kw);
      }
    }
  };
  if (rule.useGlobalKeywords) addKws(effectiveKeywords, seenKw, currentSettings.globalKeywords);
  addKws(effectiveKeywords, seenKw, rule.keywords);

  if (effectiveKeywords.length === 0) return null;

  const lowerText = text.toLowerCase();

  // Check Negative / Exclude keywords FIRST (filters out competitor ads & job spam instantly in RAM)
  const effectiveExclude: string[] = [];
  const seenEx = new Set<string>();
  if (rule.useGlobalKeywords) {
    addKws(effectiveExclude, seenEx, currentSettings.globalExcludeKeywords || []);
  }
  addKws(effectiveExclude, seenEx, rule.excludeKeywords || []);
  if (effectiveExclude.some((ex) => lowerText.includes(ex.toLowerCase()))) {
    return null;
  }

  const matchedKeywords = effectiveKeywords.filter((kw) =>
    lowerText.includes(kw.toLowerCase())
  );
  if (matchedKeywords.length === 0) return null;

  // Skip messages from our own 11 managed accounts if skipOwnMessages is enabled
  const senderIdStr = msg.senderId?.toString() || null;
  if (senderIdStr && currentSettings.ignoredSenders.some((s) => s.id === senderIdStr)) return null;
  if (rule.skipOwnMessages && senderIdStr) {
    for (const acc of localVault.getAll()) {
      const rt = accountManager.getRuntime(acc.id);
      if (rt.telegramUserId && rt.telegramUserId === senderIdStr) {
        return null;
      }
    }
  }

  // Synchronous cross-account deduplication (runs BEFORE any await so 2+ accounts never race!)
  const nowMs = Date.now();
  const dedupeKeysToAcquire: string[] = [];
  if (currentSettings.dedupeAcrossAccounts) {
    if (recentDedupeKeys.size > 2000) {
      for (const [k, ts] of recentDedupeKeys.entries()) {
        if (nowMs - ts > DEDUPE_TTL_MS) recentDedupeKeys.delete(k);
      }
    }
    if (chatId.startsWith('-100')) {
      dedupeKeysToAcquire.push(`sg:${chatId}:${msg.id}`);
    }
    const bucketSec = Math.floor((msg.date || Math.floor(nowMs / 1000)) / 10);
    dedupeKeysToAcquire.push(
      `grp:${chatId}:${senderIdStr || ''}:${bucketSec}:${lowerText.slice(0, 120)}`
    );

    for (const key of dedupeKeysToAcquire) {
      const prevTs = recentDedupeKeys.get(key);
      if (prevTs && nowMs - prevTs < DEDUPE_TTL_MS) {
        return null;
      }
    }
    if (
      chatId.startsWith('-100') &&
      hitsList.some((h) => h.chatId === chatId && h.telegramMsgId === msg.id)
    ) {
      return null;
    }
    for (const key of dedupeKeysToAcquire) {
      recentDedupeKeys.set(key, nowMs);
    }
  }

  // Only perform entity lookups AFTER a confirmed keyword match & dedupe lock!
  const sender = await msg.getSender().catch(() => undefined);
  if (rule.skipBots && sender instanceof Api.User && sender.bot) {
    for (const key of dedupeKeysToAcquire) {
      recentDedupeKeys.delete(key);
    }
    return null;
  }

  const chat = await msg.getChat().catch(() => undefined);
  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const accountColor = vaultAcc?.color || '#0ea5e9';

  const chatTitle =
    chat instanceof Api.Channel || chat instanceof Api.Chat
      ? chat.title || chatId
      : chat instanceof Api.User
        ? [chat.firstName, chat.lastName].filter(Boolean).join(' ') || chat.username || chatId
        : chatId;
  const chatUsername =
    chat && 'username' in chat && typeof chat.username === 'string'
      ? chat.username
      : null;
  const isForum = chat instanceof Api.Channel ? Boolean(chat.forum) : false;
  const chatType: KeywordHitDoc['chatType'] =
    chat instanceof Api.Channel
      ? chat.megagroup
        ? 'supergroup'
        : 'channel'
      : chat instanceof Api.Chat
        ? 'group'
        : 'private';

  const senderName =
    sender instanceof Api.User
      ? [sender.firstName, sender.lastName].filter(Boolean).join(' ') ||
        sender.username ||
        chatTitle
      : sender instanceof Api.Channel || sender instanceof Api.Chat
        ? sender.title || chatTitle
        : chatTitle;
  const senderUsername =
    sender && 'username' in sender && typeof sender.username === 'string'
      ? sender.username
      : null;
  const senderHasPhoto = Boolean(
    sender &&
      'photo' in sender &&
      sender.photo &&
      !(sender.photo instanceof Api.UserProfilePhotoEmpty) &&
      !(sender.photo instanceof Api.ChatPhotoEmpty)
  );

  const hitId = `${accountId}__${chatId}__${msg.id}`;
  // Avoid duplicating identical hit ID
  if (hitsList.some((h) => h.id === hitId)) {
    return null;
  }

  const hit: KeywordHitDoc = {
    id: hitId,
    accountId,
    accountNick,
    accountColor,
    chatId,
    chatTitle,
    chatType,
    chatUsername,
    isForum,
    archived: isArchived,
    telegramMsgId: msg.id,
    senderId: senderIdStr,
    senderName,
    senderUsername,
    senderHasPhoto,
    text,
    html: entitiesToTelegramHtml(text, msg.entities),
    mediaKind: detectMediaKind(msg.media),
    matchedKeywords,
    botAlertSent: false,
    botAlertError: null,
    read: false,
    createdAt: msg.date ? msg.date * 1000 : Date.now(),
  };

  hitsList.unshift(hit);
  if (hitsList.length > currentSettings.maxHitsStored) {
    hitsList.length = currentSettings.maxHitsStored;
  }
  scheduleSaveHitsToDisk();

  // Send immediate Telegram Bot alert in background
  if (currentSettings.botAlertEnabled && currentSettings.botToken && currentSettings.botChatId) {
    void sendKeywordBotAlert(currentSettings.botToken, currentSettings.botChatId, hit).then(
      (res) => {
        hit.botAlertSent = res.ok;
        hit.botAlertError = res.ok ? null : res.error || 'Lỗi gửi Bot';
        scheduleSaveHitsToDisk();
        if (res.ok) {
          console.log(
            `[KeywordMonitor][${accountNick}] 🎯 Khớp [${matchedKeywords.join(', ')}] tại "${chatTitle}" → đã báo sang Bot!`
          );
        } else {
          console.warn(
            `[KeywordMonitor][${accountNick}] ⚠️ Khớp từ khoá nhưng gửi Bot lỗi:`,
            res.error
          );
        }
      }
    );
  } else {
    console.log(
      `[KeywordMonitor][${accountNick}] 🎯 Khớp [${matchedKeywords.join(', ')}] tại "${chatTitle}" (chưa cài Chat ID Bot).`
    );
  }

  return hit;
}
