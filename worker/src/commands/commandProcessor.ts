import { Api, utils } from 'teleproto';
import { getDb, isQuotaError, markFirestoreQuotaExceeded } from '../db/firebase';
import { localVault } from '../db/localStore';
import { executeCampaignById } from '../scheduler/recurringEngine';
import { accountManager } from '../telegram/accountManager';
import {
  applyAutoReplySettings,
  getAutoReplyStatusSnapshot,
  notifyManualOutgoingDm,
} from '../telegram/autoReplyEngine';
import {
  createCrmReminder,
  deleteCrmReminder,
  getCrmStateSnapshot,
  saveCrmTags,
  updateCrmReminder,
  upsertCrmCustomer,
} from '../telegram/crmEngine';
import {
  applyKeywordMonitorSettings,
  deleteKeywordHits,
  detectMonitorBotChats,
  getKeywordMonitorStateSnapshot,
  markKeywordHitsRead,
  sendTestMonitorBotAlert,
} from '../telegram/keywordMonitorEngine';
import {
  clearChatHistory,
  deleteNativeScheduledMessages,
  deleteOrLeaveChat,
  fetchNativeScheduledMessages,
  sendNativeScheduledNow,
  setChatArchived,
  setChatMuted,
  setChatPinned,
  setChatUnread,
  setChatWatchInbox,
  setUserBlocked,
  syncAccountDialogs,
} from '../telegram/dialogSync';
import {
  fetchChatHistoryToFirestore,
  fetchOlderChatMessages,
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
import type {
  AutoReplySettingsDoc,
  CommandDoc,
  CrmCustomerDoc,
  CrmReminderDoc,
  CrmTagDef,
  KeywordMonitorSettingsDoc,
  MediaAttachment,
  PostPayload,
  ProxyConfig,
} from '../types';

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

    case 'sync_profile': {
      return await accountManager.syncProfile(accountId);
    }

    case 'sync_all_profiles': {
      return await accountManager.syncAllProfiles();
    }

    case 'update_profile': {
      return await accountManager.updateProfile(accountId, {
        firstName: typeof payload.firstName === 'string' ? payload.firstName : undefined,
        lastName: typeof payload.lastName === 'string' ? payload.lastName : undefined,
        bio: typeof payload.bio === 'string' ? payload.bio : undefined,
        username: typeof payload.username === 'string' ? payload.username : undefined,
      });
    }

    case 'update_avatar': {
      const filename = String(payload.filename || '');
      return await accountManager.updateProfileAvatar(accountId, filename);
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
      // Immediately cancel any pending delayed auto-reply if user replies manually
      notifyManualOutgoingDm(accountId, chatId);
      const postPayload: PostPayload = {
        html: String(payload.html || ''),
        attachments: (payload.attachments as MediaAttachment[]) || [],
        linkPreview: payload.linkPreview !== false,
        replyToMsgId: payload.replyToMsgId ? Number(payload.replyToMsgId) : null,
        replyPreview: payload.replyPreview ? String(payload.replyPreview) : null,
        quoteText: payload.quoteText ? String(payload.quoteText) : null,
      };
      const res = await sendTelegramPost(accountId, chatId, postPayload);
      // Mark read in background so reply latency equals raw Telegram send speed
      void markConversationRead(accountId, chatId).catch(() => undefined);
      return { ...res };
    }

    case 'edit_message': {
      const chatId = String(payload.chatId || '');
      const messageId = Number(payload.messageId || 0);
      const html = String(payload.html || '');
      const replacementAttachment =
        (payload.replacementAttachment as MediaAttachment | null | undefined) || null;
      const hasExistingMedia = Boolean(payload.hasExistingMedia);
      return await editTelegramMessage(accountId, chatId, messageId, html, {
        replacementAttachment,
        hasExistingMedia,
      });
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
      const limit = Number(payload.limit || 25);
      const beforeMsgId = payload.beforeMsgId ? Number(payload.beforeMsgId) : null;
      if (beforeMsgId && beforeMsgId > 0) {
        const res = await fetchOlderChatMessages(accountId, chatId, beforeMsgId, limit);
        return { ok: true, ...res };
      }
      const aroundMsgId = payload.aroundMsgId ? Number(payload.aroundMsgId) : null;
      const res = await fetchChatHistoryToFirestore(accountId, chatId, limit, aroundMsgId);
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

    case 'mark_unread': {
      const chatId = String(payload.chatId || '');
      const unread = payload.unread !== false;
      const res = await setChatUnread(accountId, chatId, unread);
      return { ok: true, ...res };
    }

    case 'set_watch_inbox': {
      const chatId = String(payload.chatId || '');
      const watchInbox = Boolean(payload.watchInbox);
      const res = await setChatWatchInbox(accountId, chatId, watchInbox);
      return { ok: true, ...res };
    }

    case 'clear_chat_history': {
      const chatId = String(payload.chatId || '');
      const revoke = Boolean(payload.revoke);
      const res = await clearChatHistory(accountId, chatId, revoke);
      return { ok: true, ...res };
    }

    case 'delete_or_leave_chat': {
      const chatId = String(payload.chatId || '');
      const revoke = Boolean(payload.revoke);
      const res = await deleteOrLeaveChat(accountId, chatId, revoke);
      return { ok: true, ...res };
    }

    case 'block_user': {
      const chatId = String(payload.chatId || '');
      const blocked = payload.blocked !== false;
      const res = await setUserBlocked(accountId, chatId, blocked);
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

    case 'update_auto_reply_settings': {
      const next = applyAutoReplySettings(
        (payload.settings as Partial<AutoReplySettingsDoc>) || {}
      );
      return { ok: true, settings: next };
    }

    case 'get_auto_reply_status': {
      return { ok: true, ...getAutoReplyStatusSnapshot() };
    }

    case 'get_keyword_monitor_state': {
      return { ok: true, ...getKeywordMonitorStateSnapshot() };
    }

    case 'update_keyword_monitor_settings': {
      const next = applyKeywordMonitorSettings(
        (payload.settings as Partial<KeywordMonitorSettingsDoc>) || {}
      );
      return { ok: true, settings: next };
    }

    case 'delete_keyword_hits': {
      const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : undefined;
      const targetAcc = payload.accountId ? String(payload.accountId) : undefined;
      const clearAll = Boolean(payload.clearAll);
      return { ok: true, ...deleteKeywordHits({ ids, accountId: targetAcc, clearAll }) };
    }

    case 'mark_keyword_hits_read': {
      const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : undefined;
      const all = Boolean(payload.all);
      return { ok: true, ...markKeywordHitsRead({ ids, all }) };
    }

    case 'detect_monitor_bot_chats': {
      const botToken = String(payload.botToken || '');
      const res = await detectMonitorBotChats(botToken);
      return { ok: true, ...res };
    }

    case 'test_monitor_bot_alert': {
      const botToken = String(payload.botToken || '');
      const botChatId = String(payload.botChatId || '');
      return await sendTestMonitorBotAlert(botToken, botChatId);
    }

    case 'send_quick_dm': {
      const client = accountManager.requireOnlineClient(accountId);
      const targetRaw = String(payload.target || '').trim();
      const sourceChatId = payload.sourceChatId ? String(payload.sourceChatId) : '';
      const sourceMsgId = payload.sourceMsgId ? Number(payload.sourceMsgId) : 0;
      if (!targetRaw) {
        throw new Error('Thiếu người nhận DM.');
      }

      let entity: Api.User | Api.Chat | Api.Channel | undefined;
      try {
        const peer = await accountManager.resolveInputPeer(client, targetRaw);
        const got = await client.getEntity(peer);
        if (got instanceof Api.User || got instanceof Api.Chat || got instanceof Api.Channel) {
          entity = got;
        }
      } catch (firstErr) {
        // If numeric user ID isn't cached yet on this account, fetch source group message once to cache sender accessHash
        if (sourceChatId && sourceMsgId > 0) {
          try {
            const grpPeer = await accountManager.resolveInputPeer(client, sourceChatId);
            const msgs = await client.getMessages(grpPeer, { ids: [sourceMsgId] });
            const srcMsg = msgs[0];
            if (srcMsg instanceof Api.Message) {
              const sender = await srcMsg.getSender().catch(() => undefined);
              if (
                sender instanceof Api.User ||
                sender instanceof Api.Chat ||
                sender instanceof Api.Channel
              ) {
                entity = sender;
              }
            }
          } catch {
            // Fall through
          }
        }
        if (!entity) {
          throw new Error(
            targetRaw.startsWith('@')
              ? `Không tìm thấy người dùng ${targetRaw}: ${(firstErr as Error).message}`
              : 'Khách này chưa đặt @username nên chỉ có thể nhắn DM trực tiếp từ đúng tài khoản đã bắt được tin trong nhóm.'
          );
        }
      }

      if (!entity) {
        throw new Error('Không xác định được tài khoản người nhận.');
      }

      const resolvedChatId = utils.getPeerId(entity);
      const chatTitle =
        entity instanceof Api.User
          ? [entity.firstName, entity.lastName].filter(Boolean).join(' ') ||
            entity.username ||
            resolvedChatId
          : 'title' in entity && typeof entity.title === 'string'
            ? entity.title
            : resolvedChatId;
      const chatUsername =
        'username' in entity && typeof entity.username === 'string' ? entity.username : null;
      const hasPhoto = Boolean(
        'photo' in entity &&
          entity.photo &&
          !(entity.photo instanceof Api.UserProfilePhotoEmpty) &&
          !(entity.photo instanceof Api.ChatPhotoEmpty)
      );

      notifyManualOutgoingDm(accountId, resolvedChatId);
      const postPayload: PostPayload = {
        html: String(payload.html || ''),
        attachments: (payload.attachments as MediaAttachment[]) || [],
        linkPreview: payload.linkPreview !== false,
        silent: false,
        invertMedia: false,
      };
      const sendRes = await sendTelegramPost(accountId, resolvedChatId, postPayload);
      const vaultAcc = localVault.getById(accountId);
      const convId = `${accountId}__${resolvedChatId}`;
      const now = Date.now();
      return {
        ...sendRes,
        conversationId: convId,
        conversation: {
          id: convId,
          accountId,
          accountNick: vaultAcc?.nick || accountId,
          accountColor: vaultAcc?.color || '#0ea5e9',
          chatId: resolvedChatId,
          chatTitle,
          chatUsername,
          chatType: 'private',
          category: 'dm',
          archived: false,
          hasPhoto,
          lastMessageText: String(payload.previewText || '').slice(0, 160),
          lastMessageSender: vaultAcc?.nick || accountId,
          lastMessageOut: true,
          lastMessageAt: now,
          lastMessageId: sendRes.messageIds[sendRes.messageIds.length - 1] ?? null,
          unreadCount: 0,
          updatedAt: now,
        },
      };
    }

    case 'get_crm_state': {
      return { ok: true, ...getCrmStateSnapshot() };
    }

    case 'upsert_crm_customer': {
      const customerPayload = (payload.customer || payload) as Partial<CrmCustomerDoc> & {
        convId: string;
      };
      return { ok: true, ...upsertCrmCustomer(customerPayload) };
    }

    case 'save_crm_tags': {
      const tags = Array.isArray(payload.tags) ? (payload.tags as CrmTagDef[]) : [];
      return { ok: true, ...saveCrmTags(tags) };
    }

    case 'create_crm_reminder': {
      return {
        ok: true,
        ...createCrmReminder({
          convId: String(payload.convId || ''),
          accountId: String(payload.accountId || accountId || ''),
          chatId: String(payload.chatId || ''),
          chatTitle: String(payload.chatTitle || ''),
          chatUsername: (payload.chatUsername as string | null | undefined) ?? null,
          chatType:
            (payload.chatType as 'private' | 'group' | 'supergroup' | 'channel') || 'private',
          note: String(payload.note || ''),
          dueAt: Number(payload.dueAt || 0),
        }),
      };
    }

    case 'update_crm_reminder': {
      const id = String(payload.id || '');
      const patch = (payload.patch || {}) as Partial<
        Pick<CrmReminderDoc, 'status' | 'dueAt' | 'note'>
      >;
      return { ok: true, ...updateCrmReminder(id, patch) };
    }

    case 'delete_crm_reminder': {
      const id = String(payload.id || '');
      return { ok: true, ...deleteCrmReminder(id) };
    }

    default:
      throw new Error(`Lệnh không được hỗ trợ: ${cmd.type}`);
  }
}
