import { getDb, isQuotaError, markFirestoreQuotaExceeded } from '../db/firebase';
import { executeCampaignById } from '../scheduler/recurringEngine';
import { accountManager } from '../telegram/accountManager';
import {
  deleteNativeScheduledMessages,
  fetchNativeScheduledMessages,
  sendNativeScheduledNow,
  setChatArchived,
  setChatMuted,
  setChatPinned,
  syncAccountDialogs,
} from '../telegram/dialogSync';
import {
  fetchChatHistoryToFirestore,
  markAllConversationsRead,
  markConversationRead,
} from '../telegram/inboxHandler';
import {
  deleteTelegramMessages,
  editTelegramMessage,
  forwardTelegramMessages,
  sendTelegramPost,
  sendTelegramReaction,
} from '../telegram/messageSender';
import type { CommandDoc, MediaAttachment, PostPayload, ProxyConfig } from '../types';

const activeCommandIds = new Set<string>();

export function startCommandListener(): () => void {
  const db = getDb();
  console.log('[Commands] Đang lắng nghe lệnh từ Web UI qua Firestore...');

  return db
    .collection('commands')
    .where('status', '==', 'pending')
    .onSnapshot(
      (snap) => {
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          const id = change.doc.id;
          if (activeCommandIds.has(id)) continue;
          const cmd = {
            id,
            ...(change.doc.data() as Omit<CommandDoc, 'id'>),
          };
          void processCommand(cmd);
        }
      },
      (err) => {
        console.error('[Commands] Lỗi Firestore listener:', err.message);
      }
    );
}

async function processCommand(cmd: CommandDoc): Promise<void> {
  activeCommandIds.add(cmd.id);
  const db = getDb();
  const ref = db.collection('commands').doc(cmd.id);

  try {
    await ref.set({ status: 'processing', updatedAt: Date.now() }, { merge: true });
    const result = await dispatchCommand(cmd);
    await ref.set(
      {
        status: 'done',
        result: result ?? { ok: true },
        error: null,
        updatedAt: Date.now(),
      },
      { merge: true }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isQuotaError(err)) {
      markFirestoreQuotaExceeded();
    } else {
      console.warn(`[Commands] Lỗi thực thi ${cmd.type}:`, message);
    }
    try {
      await ref.set(
        {
          status: 'error',
          error: message,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
    } catch (writeErr) {
      if (isQuotaError(writeErr)) {
        markFirestoreQuotaExceeded();
      }
    }
  } finally {
    activeCommandIds.delete(cmd.id);
  }
}

export async function executeCommandDirect(
  type: string,
  payload: Record<string, unknown> = {},
  accountId?: string
): Promise<Record<string, unknown>> {
  const cmd: CommandDoc = {
    id: `http_${Date.now()}`,
    type: type as CommandDoc['type'],
    accountId: accountId || (typeof payload.accountId === 'string' ? payload.accountId : undefined),
    payload,
    status: 'processing',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  return dispatchCommand(cmd);
}

async function dispatchCommand(cmd: CommandDoc): Promise<Record<string, unknown>> {
  const payload = (cmd.payload || {}) as Record<string, unknown>;
  const accountId = cmd.accountId || String(payload.accountId || '');

  switch (cmd.type) {
    case 'auth_start': {
      await accountManager.startAuth(accountId);
      return { ok: true };
    }

    case 'auth_submit_code': {
      await accountManager.submitAuthCode(accountId, String(payload.code || ''));
      return { ok: true };
    }

    case 'auth_submit_password': {
      await accountManager.submitAuthPassword(accountId, String(payload.password || ''));
      return { ok: true };
    }

    case 'auth_cancel': {
      await accountManager.cancelAuth(accountId, 'Đã huỷ đăng nhập');
      return { ok: true };
    }

    case 'connect_account': {
      await accountManager.connectAccount(accountId);
      return { ok: true };
    }

    case 'disconnect_account': {
      await accountManager.disconnectAccount(accountId);
      return { ok: true };
    }

    case 'logout_account': {
      await accountManager.logoutAccount(accountId);
      return { ok: true };
    }

    case 'update_proxy': {
      const proxy = payload.proxy as ProxyConfig | undefined;
      await accountManager.updateProxy(accountId, proxy);
      return { ok: true };
    }

    case 'add_account': {
      const acc = await accountManager.addAccount({
        nick: String(payload.nick || ''),
        phone: String(payload.phone || ''),
        apiId: Number(payload.apiId || 0),
        apiHash: String(payload.apiHash || ''),
        color: payload.color ? String(payload.color) : undefined,
        deviceModel: payload.deviceModel ? String(payload.deviceModel) : undefined,
        systemVersion: payload.systemVersion ? String(payload.systemVersion) : undefined,
        appVersion: payload.appVersion ? String(payload.appVersion) : undefined,
        langCode: payload.langCode ? String(payload.langCode) : undefined,
        proxy: payload.proxy as ProxyConfig | undefined,
      });
      return { ok: true, accountId: acc.id };
    }

    case 'delete_account': {
      await accountManager.deleteAccount(accountId);
      return { ok: true };
    }

    case 'sync_dialogs': {
      const limit = Number(payload.limit || 200);
      const res = await syncAccountDialogs(accountId, limit);
      return { ok: true, count: res.total, ...res };
    }

    case 'check_spambot': {
      const status = await accountManager.checkSpamBot(accountId);
      return { ok: true, status };
    }

    case 'send_post': {
      const chatId = String(payload.chatId || '');
      const chatTitle = String(payload.chatTitle || '');
      const postPayload: PostPayload = {
        html: String(payload.html || ''),
        attachments: (payload.attachments as MediaAttachment[]) || [],
        linkPreview: payload.linkPreview !== false,
        silent: Boolean(payload.silent),
        invertMedia: Boolean(payload.invertMedia),
        topMsgId: payload.topMsgId ? Number(payload.topMsgId) : null,
        replyToMsgId: payload.replyToMsgId ? Number(payload.replyToMsgId) : null,
        quoteText: payload.quoteText ? String(payload.quoteText) : null,
        scheduleDate: payload.scheduleDate ? Number(payload.scheduleDate) : null,
        scheduleRepeatPeriod: payload.scheduleRepeatPeriod
          ? Number(payload.scheduleRepeatPeriod)
          : null,
      };
      const res = await sendTelegramPost(accountId, chatId, postPayload, {
        groupName: chatTitle,
      });

      // Refresh native scheduled list automatically unless batch caller handles a single refresh at the end
      if (res.scheduled && !payload.skipNativeRefresh) {
        fetchNativeScheduledMessages(accountId, chatId, chatTitle).catch(() => undefined);
      }

      return { ...res };
    }

    case 'send_reply': {
      const chatId = String(payload.chatId || '');
      const postPayload: PostPayload = {
        html: String(payload.html || ''),
        attachments: (payload.attachments as MediaAttachment[]) || [],
        linkPreview: payload.linkPreview !== false,
        replyToMsgId: payload.replyToMsgId ? Number(payload.replyToMsgId) : null,
        replyPreview: payload.replyPreview ? String(payload.replyPreview) : null,
        quoteText: payload.quoteText ? String(payload.quoteText) : null,
      };
      const res = await sendTelegramPost(accountId, chatId, postPayload);
      await markConversationRead(accountId, chatId);
      return { ...res };
    }

    case 'edit_message': {
      const chatId = String(payload.chatId || '');
      const messageId = Number(payload.messageId || 0);
      const html = String(payload.html || '');
      return await editTelegramMessage(accountId, chatId, messageId, html);
    }

    case 'delete_message': {
      const chatId = String(payload.chatId || '');
      const messageIds = Array.isArray(payload.messageIds)
        ? payload.messageIds.map(Number).filter(Boolean)
        : [];
      const revoke = payload.revoke !== false;
      return await deleteTelegramMessages(accountId, chatId, messageIds, revoke);
    }

    case 'forward_messages': {
      const fromChatId = String(payload.fromChatId || '');
      const messageIds = Array.isArray(payload.messageIds)
        ? payload.messageIds.map(Number).filter(Boolean)
        : [];
      const targets = Array.isArray(payload.targets)
        ? (payload.targets as Array<{ chatId: string; topMsgId?: number | null }>)
        : [];
      const dropAuthor = Boolean(payload.dropAuthor);
      return await forwardTelegramMessages({
        accountId,
        fromChatId,
        messageIds,
        targets,
        dropAuthor,
      });
    }

    case 'send_reaction': {
      const chatId = String(payload.chatId || '');
      const messageId = Number(payload.messageId || 0);
      const emoji =
        typeof payload.emoji === 'string' && payload.emoji.trim()
          ? payload.emoji.trim()
          : null;
      return await sendTelegramReaction(accountId, chatId, messageId, emoji);
    }

    case 'mark_read': {
      await markConversationRead(accountId, String(payload.chatId || ''));
      return { ok: true };
    }

    case 'mark_all_read': {
      const targetAccount = accountId || String(payload.accountId || 'all');
      const folder = (payload.folder as 'all' | 'main' | 'archived') || 'all';
      const syncTelegram = payload.syncTelegram !== false;
      const res = await markAllConversationsRead({
        accountId: targetAccount,
        folder,
        syncTelegram,
      });
      return { ok: true, ...res };
    }

    case 'fetch_history': {
      const chatId = String(payload.chatId || '');
      const limit = Number(payload.limit || 40);
      const res = await fetchChatHistoryToFirestore(accountId, chatId, limit);
      return { ok: true, ...res };
    }

    case 'archive_chat': {
      const chatId = String(payload.chatId || '');
      const archived = Boolean(payload.archived);
      await setChatArchived(accountId, chatId, archived);
      return { ok: true, archived };
    }

    case 'pin_chat': {
      const chatId = String(payload.chatId || '');
      const pinned = Boolean(payload.pinned);
      await setChatPinned(accountId, chatId, pinned);
      return { ok: true, pinned };
    }

    case 'mute_chat': {
      const chatId = String(payload.chatId || '');
      const muted = Boolean(payload.muted);
      const muteDurationSec = payload.muteDurationSec
        ? Number(payload.muteDurationSec)
        : null;
      const res = await setChatMuted(accountId, chatId, muted, muteDurationSec);
      return { ok: true, ...res };
    }

    case 'fetch_native_scheduled': {
      const chatId = String(payload.chatId || '');
      const chatTitle = String(payload.chatTitle || '');
      const items = await fetchNativeScheduledMessages(accountId, chatId, chatTitle);
      return { ok: true, count: items.length, items };
    }

    case 'delete_native_scheduled': {
      const chatId = String(payload.chatId || '');
      const ids = Array.isArray(payload.messageIds)
        ? payload.messageIds.map(Number)
        : [];
      await deleteNativeScheduledMessages(accountId, chatId, ids);
      return { ok: true };
    }

    case 'send_native_now': {
      const chatId = String(payload.chatId || '');
      const ids = Array.isArray(payload.messageIds)
        ? payload.messageIds.map(Number)
        : [];
      await sendNativeScheduledNow(accountId, chatId, ids);
      return { ok: true };
    }

    case 'run_campaign_now': {
      const campaignId = String(payload.campaignId || '');
      const res = await executeCampaignById(campaignId);
      return { ok: true, ...res };
    }

    default:
      throw new Error(`Lệnh không được hỗ trợ: ${cmd.type}`);
  }
}
