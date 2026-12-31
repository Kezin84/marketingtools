import fs from 'node:fs';
import path from 'node:path';
import { Api, TelegramClient } from 'teleproto';
import {
  createAutoReplyEngine,
  createDefaultAutoReplyRule,
  type AutoReplySnapshot,
  type ChannelMessage,
  type IncomingDm,
} from '../autoReply/engine';
import { registerChatSwitch } from '../autoReply/chatSwitch';
import { aiIncoming, aiOutgoing, aiWants, registerAiChannel } from '../ai/aiReply';
import { env } from '../config/env';
import { getDb, isQuotaError, keepWatching, markFirestoreQuotaExceeded } from '../db/firebase';
import { localVault } from '../db/localStore';
import type { AutoReplyRuleConfig, AutoReplySettingsDoc } from '../types';
import { accountManager } from './accountManager';
import { detectMediaKind, getCachedDialogMeta } from './dialogSync';
import { buildSnippet } from './formatHelper';
import { sendTelegramPost } from './messageSender';
import { classifyQuestion, isClosingMessage } from './autoReplyMenu';
import { handleOrderIncoming, isOrderBotMessage, stopCollecting } from './orderEngine';

export { createDefaultAutoReplyRule } from '../autoReply/engine';

/** Nối phần tự động trả lời dùng chung vào các nick Telegram. */
const settingsFile = path.join(env.dataDir, 'auto-reply-settings.json');
const stateFile = path.join(env.dataDir, 'auto-reply-state.json');
const SYSTEM_TELEGRAM_IDS = new Set(['777000', '42777', '333000']);

function readJson<T>(file: string): T | null {
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as T) : null;
}

function writeText(file: string, text: string): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

const toChannelMessage = (m: unknown): ChannelMessage =>
  m instanceof Api.Message
    ? { mine: Boolean(m.out), at: m.date * 1000, isAuto: (ids) => ids.includes(m.id) }
    : { mine: false, at: 0, isAuto: () => false };

const engine = createAutoReplyEngine({
  tag: '[AutoReply]',
  store: {
    loadSettings: () => readJson(settingsFile),
    saveSettings: (settings) => writeText(settingsFile, JSON.stringify(settings, null, 2)),
    loadState: () => readJson(stateFile),
    saveState: (state) => writeText(stateFile, JSON.stringify(state)),
  },
  maxAgeMs: () => 90_000,
  nick: (accountId) => localVault.getById(accountId)?.nick || accountId,
  isArchived: (accountId, chatId) => Boolean(getCachedDialogMeta(accountId, chatId)?.archived),
  async recent(accountId, chatId, limit) {
    const client = accountManager.requireOnlineClient(accountId);
    const peer = await accountManager.resolveInputPeer(client, chatId);
    return (await client.getMessages(peer, { limit })).map(toChannelMessage);
  },
  async typing(accountId, chatId) {
    const client = accountManager.requireOnlineClient(accountId);
    const peer = await accountManager.resolveInputPeer(client, chatId);
    await client.invoke(
      new Api.messages.SetTyping({ peer, action: new Api.SendMessageTypingAction() })
    );
  },
  async send(accountId, chatId, { html, attachments }, onSent) {
    const res = await sendTelegramPost(accountId, chatId, { html, attachments, linkPreview: true });
    onSent(res.messageIds || []);
  },
  pushTarget: (accountId, _chatId, key) => ({ conversationId: key, accountId }),
  isBlocked: (error) => /PEER_FLOOD|FLOOD/i.test(error),
});

registerChatSwitch('telegram', engine);

export const loadAutoReplyFromDisk = engine.load;
export const applyAutoReplySettings = engine.applySettings;
export const stopAutoReplyEngine = engine.stop;
export const checkFollowUps = engine.checkFollowUps;
export const checkWaitingCustomers = engine.checkWaitingCustomers;
export const getAutoReplyStatusSnapshot = (): AutoReplySnapshot => engine.snapshot();

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

registerAiChannel('telegram', {
  label: 'Telegram',
  accounts: () =>
    localVault
      .getAll()
      .filter((a) => a.sessionString)
      .map((a) => ({
        id: a.id,
        name: a.nick,
        ready: accountManager.getRuntime(a.id).status === 'online',
      })),
  async history(accountId, chatId, limit) {
    const client = accountManager.requireOnlineClient(accountId);
    const peer = await accountManager.resolveInputPeer(client, chatId);
    const list = await client.getMessages(peer, { limit });
    return list
      .filter((m): m is Api.Message => m instanceof Api.Message)
      .map((m) => {
        const mediaKind = detectMediaKind(m.media);
        const isVoice = mediaKind === 'voice' || mediaKind === 'audio';
        return {
          id: String(m.id),
          mine: Boolean(m.out),
          auto:
            isOrderBotMessage(accountId, chatId, m.id) ||
            engine.isAuto(accountId, chatId, (ids) => ids.includes(m.id)),
          at: m.date * 1000,
          // Có ảnh kèm chữ thì ghi cả hai để AI biết là có ảnh
          text: [
            m.message
              ? m.media instanceof Api.MessageMediaPhoto && '[Ảnh]'
              : buildSnippet('', mediaKind),
            m.message,
          ]
            .filter(Boolean)
            .join(' '),
          ...(isVoice
            ? {
                voice: {
                  key: `tg:${accountId}:${chatId}:${m.id}`,
                  load: async () => {
                    const c = accountManager.requireOnlineClient(accountId);
                    const data = await c.downloadMedia(m, {});
                    return Buffer.isBuffer(data) ? data : null;
                  },
                },
              }
            : {}),
        };
      })
      .reverse();
  },
  async send(accountId, chatId, text) {
    const res = await sendTelegramPost(accountId, chatId, {
      html: escapeHtml(text),
      attachments: [],
      linkPreview: true,
    });
    return (res.messageIds || []).map(String);
  },
  async typing(accountId, chatId) {
    const client = accountManager.requireOnlineClient(accountId);
    const peer = await accountManager.resolveInputPeer(client, chatId);
    await client.invoke(
      new Api.messages.SetTyping({ peer, action: new Api.SendMessageTypingAction() })
    );
  },
  busy: engine.isBusy,
  url: (accountId, chatId) => `/inbox?conv=${encodeURIComponent(`${accountId}__${chatId}`)}`,
});

export function watchAutoReplySettings(): () => void {
  const db = getDb();
  return keepWatching('[AutoReply]', (onError) =>
    db
      .collection('settings')
      .doc('auto_reply')
      .onSnapshot((snap) => {
        if (snap.exists) applyAutoReplySettings(snap.data() as Partial<AutoReplySettingsDoc>);
      }, onError)
  );
}

/** `msgId` có khi Telegram báo lại một tin gửi đi: có thể là tin do chính máy vừa tự gửi. */
export function notifyManualOutgoingDm(accountId: string, chatId: string, msgId?: number): void {
  // Telegram báo lại tin của bot đơn hàng thì không phải chủ nick rep tay
  if (isOrderBotMessage(accountId, chatId, msgId)) return;
  const isOwnAutoReply =
    msgId !== undefined && engine.isAuto(accountId, chatId, (ids) => ids.includes(msgId));
  if (!isOwnAutoReply) {
    stopCollecting(accountId, chatId);
    aiOutgoing('telegram', accountId, chatId, { id: msgId === undefined ? undefined : String(msgId) });
  }
  engine.manual(
    accountId,
    chatId,
    msgId === undefined ? undefined : (autoIds) => autoIds.includes(msgId)
  );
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
  const text = msg.message || '';
  const incoming: IncomingDm = {
    accountId,
    chatId,
    text,
    hasPhoto: msg.media instanceof Api.MessageMediaPhoto,
    at: msg.date ? msg.date * 1000 : Date.now(),
    describe: (rule) => describeSender(accountId, chatId, msg, isArchived, rule),
    async olderAt() {
      const peer = await accountManager.resolveInputPeer(client, chatId);
      const older = (await client.getMessages(peer, { limit: 2 })).find(
        (m) => m instanceof Api.Message && m.id !== msg.id
      );
      return older ? (older.date ? older.date * 1000 : Date.now()) : null;
    },
  };

  const taken = await handleOrderIncoming({
    accountId,
    chatId,
    text,
    isQuestion: classifyQuestion(text) !== null,
    isClosing: isClosingMessage(text),
    claim: (starting) => engine.takeOver(incoming, starting),
  }).catch((err) => {
    console.warn(`[Orders][${accountId}] Lỗi bot đơn hàng:`, (err as Error).message);
    return false;
  });
  if (taken) return;
  await engine.incoming(incoming);
  if (!aiWants('telegram', accountId)) return;
  const who = await describeSender(accountId, chatId, msg, isArchived, createDefaultAutoReplyRule());
  if (who) aiIncoming('telegram', accountId, chatId, { name: who.peerName, at: incoming.at });
}

async function describeSender(
  accountId: string,
  chatId: string,
  msg: Api.Message,
  isArchived: boolean,
  rule: AutoReplyRuleConfig
): Promise<{ peerName: string; username: string | null } | null> {
  if (SYSTEM_TELEGRAM_IDS.has(chatId)) return null;

  const runtime = accountManager.getRuntime(accountId);
  if (runtime.telegramUserId && chatId === runtime.telegramUserId) return null; // Saved Messages

  if (rule.skipArchived && isArchived) return null;

  if (rule.skipOwnAccounts) {
    for (const acc of localVault.getAll()) {
      const rt = accountManager.getRuntime(acc.id);
      // Anti-loop: never auto-reply between our own 11 accounts!
      if (rt.telegramUserId && rt.telegramUserId === chatId) return null;
    }
  }

  const sender = await msg.getSender().catch(() => undefined);
  if (!(sender instanceof Api.User)) return { peerName: 'bạn', username: null };
  if (rule.skipBots && sender.bot) return null;
  return {
    peerName:
      [sender.firstName, sender.lastName].filter(Boolean).join(' ') || sender.username || 'bạn',
    username: typeof sender.username === 'string' ? sender.username.toLowerCase() : null,
  };
}
