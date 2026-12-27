import fs from 'node:fs';
import path from 'node:path';
import bigInt from 'big-integer';
import { Api } from 'teleproto';
import type { Dialog } from 'teleproto/tl/custom/dialog';
import { env } from '../config/env';
import {
  getDb,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';
import { localVault } from '../db/localStore';
import type { DialogDoc, ForumTopicInfo } from '../types';
import { accountManager, delay } from './accountManager';
import { isChatMessage, textOf } from './callMessage';
import { buildSnippet, entitiesToTelegramHtml, SAVED_MESSAGES_TITLE } from './formatHelper';

export interface CachedDialogMeta {
  archived: boolean;
  pinned: boolean;
  pinnedOrder?: number | null;
  muted: boolean;
  muteUntil: number | null;
  watchInbox: boolean;
  hasPhoto: boolean;
  readOutboxMaxId?: number;
  lastMessageId?: number;
  lastMessageOut?: boolean;
  /** Đã đối chiếu với Telegram tới tin này, xem catchUp.ts */
  syncedTo?: number;
}

const dialogMetaCache = new Map<string, CachedDialogMeta>();
const accountLastSyncCache = new Map<string, number>();
const dialogMetaFile = path.join(env.dataDir, 'dialog-meta.json');

export function loadDialogMetaCacheFromDisk(): void {
  try {
    if (!fs.existsSync(dialogMetaFile)) return;
    const raw = JSON.parse(fs.readFileSync(dialogMetaFile, 'utf8')) as {
      dialogs?: Record<string, CachedDialogMeta>;
      lastSyncedAt?: Record<string, number>;
    };
    if (raw.dialogs) {
      for (const [k, v] of Object.entries(raw.dialogs)) {
        dialogMetaCache.set(k, v);
      }
    }
    if (raw.lastSyncedAt) {
      for (const [k, v] of Object.entries(raw.lastSyncedAt)) {
        accountLastSyncCache.set(k, Number(v));
      }
    }
    console.log(`[Cache] Đã nạp ${dialogMetaCache.size} trạng thái nhóm/mute/archive từ ổ cứng (0 lượt đọc Firestore).`);
  } catch {
    // Ignore corrupted cache file
  }
}

export function saveDialogMetaCacheToDisk(): void {
  try {
    const payload = {
      dialogs: Object.fromEntries(dialogMetaCache.entries()),
      lastSyncedAt: Object.fromEntries(accountLastSyncCache.entries()),
    };
    const tmp = `${dialogMetaFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, dialogMetaFile);
  } catch {
    // Ignore disk cache errors
  }
}

export function getAccountLastSyncedAtLocal(accountId: string): number {
  return accountLastSyncCache.get(accountId) || 0;
}

export function getCachedDialogMeta(
  accountId: string,
  chatId: string
): CachedDialogMeta | undefined {
  return dialogMetaCache.get(`${accountId}__${chatId}`);
}

export function setCachedDialogMeta(
  accountId: string,
  chatId: string,
  patch: Partial<CachedDialogMeta>,
  persist = false
): void {
  const key = `${accountId}__${chatId}`;
  const prev = dialogMetaCache.get(key) || {
    archived: false,
    pinned: false,
    muted: false,
    muteUntil: null,
    watchInbox: false,
    hasPhoto: false,
  };
  dialogMetaCache.set(key, { ...prev, ...patch });
  if (persist) {
    saveDialogMetaCacheToDisk();
  }
}

export function entityHasPhoto(entity: unknown): boolean {
  if (!entity || typeof entity !== 'object') return false;
  if (entity instanceof Api.User) {
    return Boolean(entity.photo && !(entity.photo instanceof Api.UserProfilePhotoEmpty));
  }
  if (entity instanceof Api.Channel || entity instanceof Api.Chat) {
    return Boolean(entity.photo && !(entity.photo instanceof Api.ChatPhotoEmpty));
  }
  return false;
}

/**
 * Syncs BOTH Main (folder 0) and Archived Chats (folder 1) like the real Telegram app,
 * populating both `accounts/{id}/dialogs` AND `conversations` (Unified Inbox)
 * with exact pinned order, unread counters, last message snippets, and real avatar flags.
 */
export async function syncAccountDialogs(
  accountId: string,
  limitPerFolder = 200
): Promise<{ total: number; mainCount: number; archivedCount: number }> {
  const client = accountManager.requireOnlineClient(accountId);
  const db = getDb();
  const dialogsRef = db.collection('accounts').doc(accountId).collection('dialogs');
  const vaultAcc = localVault.getById(accountId);
  const accountNick = vaultAcc?.nick || accountId;
  const accountColor = vaultAcc?.color || '#0ea5e9';

  // Preserve watchInbox from local RAM/disk cache (0 Firestore reads on sync!)
  const preservedWatch = new Map<string, boolean>();
  for (const [key, val] of dialogMetaCache.entries()) {
    if (key.startsWith(`${accountId}__`)) {
      const cid = key.slice(accountId.length + 2);
      preservedWatch.set(cid, Boolean(val.watchInbox));
    }
  }

  // Fetch Main (bên ngoài) and Archive (lưu trữ) separately so neither truncates the other!
  const [mainDialogs, archivedDialogs] = await Promise.all([
    client.getDialogs({ archived: false, limit: limitPerFolder }),
    client.getDialogs({ archived: true, limit: limitPerFolder }),
  ]);

  const combined: Array<{ dialog: Dialog; archived: boolean }> = [];
  const seenIds = new Set<string>();

  for (const d of mainDialogs) {
    const id = d.id?.toString();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    // d.archived của thư viện là true cả khi vừa được đưa ra ngoài (folderId = 0)
    combined.push({ dialog: d, archived: d.folderId === 1 });
  }
  for (const d of archivedDialogs) {
    const id = d.id?.toString();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    combined.push({ dialog: d, archived: true });
  }

  const batchSize = 180; // 2 writes per dialog (dialogs + conversations) => <= 360 ops/batch (< 500 limit)
  let batch = db.batch();
  let ops = 0;
  let mainCount = 0;
  let archivedCount = 0;
  let mainPinSeq = 0;
  let archivedPinSeq = 0;

  for (const { dialog, archived } of combined) {
    if (!dialog.id) continue;
    const chatId = dialog.id.toString();
    const entity = dialog.entity;
    let type: DialogDoc['type'] = 'private';
    let username: string | null = null;
    let isForum = false;
    let canSendMessages = true;
    let participantsCount: number | null = null;
    let slowModeSeconds: number | null = null;
    const topics: ForumTopicInfo[] = [];
    const hasPhoto = entityHasPhoto(entity);

    if (entity instanceof Api.Channel) {
      type = entity.megagroup ? 'supergroup' : 'channel';
      username = entity.username || null;
      isForum = Boolean(entity.forum);
      participantsCount = entity.participantsCount ?? null;
      if (entity.bannedRights?.sendMessages) {
        canSendMessages = false;
      }
      if (!entity.megagroup && !entity.creator && !entity.adminRights?.postMessages) {
        canSendMessages = false;
      }
      if (isForum) {
        try {
          const forumRes = await client.getForumTopics(entity, { limit: 40 });
          for (const t of forumRes.topics || []) {
            if (t instanceof Api.ForumTopic) {
              topics.push({
                id: t.id,
                title: t.title,
                closed: Boolean(t.closed),
              });
            }
          }
        } catch {
          // Optional topic fetch
        }
      }
    } else if (entity instanceof Api.Chat) {
      type = 'group';
      participantsCount = entity.participantsCount ?? null;
      if (entity.deactivated || entity.left || entity.defaultBannedRights?.sendMessages) {
        canSendMessages = false;
      }
    } else if (entity instanceof Api.User) {
      type = 'private';
      username = entity.username || null;
      if (entity.deleted) canSendMessages = false;
    }

    const pinned = Boolean(dialog.pinned);
    const pinnedOrder = pinned
      ? archived
        ? archivedPinSeq++
        : mainPinSeq++
      : null;
    const folderId = archived ? 1 : 0;
    const notifySettings =
      dialog.dialog instanceof Api.Dialog ? dialog.dialog.notifySettings : undefined;
    const rawMuteUntil =
      notifySettings instanceof Api.PeerNotifySettings && typeof notifySettings.muteUntil === 'number'
        ? notifySettings.muteUntil
        : null;
    const nowSec = Math.floor(Date.now() / 1000);
    const muted = Boolean(
      (notifySettings instanceof Api.PeerNotifySettings && notifySettings.silent) ||
        (rawMuteUntil !== null && rawMuteUntil > nowSec)
    );
    const muteUntil = muted ? rawMuteUntil ?? 2147483647 : null;
    const isSaved =
      accountManager.isSavedMessages(accountId, chatId) ||
      (entity instanceof Api.User && Boolean(entity.self));
    const title = isSaved ? SAVED_MESSAGES_TITLE : dialog.title || dialog.name || chatId;
    const unreadCount = archived || muted || isSaved ? 0 : dialog.unreadCount || 0;
    const unreadMentionsCount = archived || muted ? 0 : dialog.unreadMentionsCount || 0;

    // Extract latest message snippet & timestamp directly from Telegram Dialog object
    const lastMsg = isChatMessage(dialog.message) ? dialog.message : undefined;
    const lastMediaKind = detectMediaKind(lastMsg?.media);
    const lastMessageText = lastMsg
      ? buildSnippet(textOf(lastMsg), lastMediaKind)
      : '';
    const lastMessageAt = lastMsg?.date
      ? lastMsg.date * 1000
      : dialog.date
        ? dialog.date * 1000
        : Date.now();
    const lastMessageOut = isSaved || Boolean(lastMsg?.out);
    const lastMessageId = lastMsg?.id ?? null;
    const readOutboxMaxId =
      dialog.dialog instanceof Api.Dialog ? dialog.dialog.readOutboxMaxId || 0 : 0;
    const lastMessageRead = Boolean(
      lastMessageOut && lastMessageId && (isSaved || readOutboxMaxId >= lastMessageId)
    );
    const lastMessageSender = lastMessageOut ? accountNick : title;

    const watchInbox = preservedWatch.get(chatId) ?? false;

    setCachedDialogMeta(accountId, chatId, {
      archived,
      pinned,
      pinnedOrder,
      muted,
      muteUntil,
      watchInbox,
      hasPhoto,
      readOutboxMaxId,
      ...(lastMessageId ? { lastMessageId } : {}),
      lastMessageOut,
    });

    const docData: DialogDoc = {
      id: chatId,
      accountId,
      title,
      username,
      type,
      isForum,
      topics,
      participantsCount,
      canSendMessages,
      slowModeSeconds,
      unreadCount,
      unreadMentionsCount,
      archived,
      pinned,
      muted,
      muteUntil,
      folderId,
      hasPhoto,
      lastMessageAt,
      lastMessageText,
      watchInbox,
      tags: [],
      updatedAt: Date.now(),
    };

    const convId = `${accountId}__${chatId}`;
    const convRef = db.collection('conversations').doc(convId);

    batch.set(dialogsRef.doc(chatId), docData, { merge: true });
    batch.set(
      convRef,
      {
        id: convId,
        accountId,
        accountNick,
        accountColor,
        chatId,
        chatTitle: title,
        chatUsername: username,
        chatType: type,
        category: type === 'private' ? 'dm' : unreadMentionsCount > 0 ? 'mention_reply' : 'group',
        archived,
        pinned,
        pinnedOrder,
        muted,
        muteUntil,
        folderId,
        hasPhoto,
        unreadCount,
        unreadMentionsCount,
        lastMessageText,
        lastMessageSender,
        lastMessageOut,
        lastMessageAt,
        lastMessageId,
        readOutboxMaxId,
        lastMessageRead,
        updatedAt: Date.now(),
      },
      { merge: true }
    );

    ops++;
    if (archived) archivedCount++;
    else mainCount++;

    if (ops >= batchSize) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  }

  if (ops > 0) {
    await batch.commit();
  }

  const total = mainCount + archivedCount;
  const now = Date.now();
  accountLastSyncCache.set(accountId, now);
  saveDialogMetaCacheToDisk();

  await accountManager.pushPublicDoc(accountId, {
    dialogsCount: total,
    lastSyncedAt: now,
  });

  console.log(
    `[Sync][${accountNick}] ✅ Đồng bộ ${total} hội thoại/nhóm (${mainCount} bên ngoài, ${archivedCount} trong Archive)`
  );
  return { total, mainCount, archivedCount };
}

/**
 * Archives or Unarchives a chat directly on Telegram (2-way sync with real Telegram app!)
 */
export async function setChatArchived(
  accountId: string,
  chatId: string,
  archived: boolean
): Promise<void> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const folderId = archived ? 1 : 0;

  await client.invoke(
    new Api.folders.EditPeerFolders({
      folderPeers: [
        new Api.InputFolderPeer({
          peer,
          folderId,
        }),
      ],
    })
  );

  setCachedDialogMeta(accountId, chatId, { archived }, true);
  const db = getDb();
  const convId = `${accountId}__${chatId}`;
  await Promise.all([
    db
      .collection('accounts')
      .doc(accountId)
      .collection('dialogs')
      .doc(chatId)
      .set({ archived, folderId, updatedAt: Date.now() }, { merge: true }),
    db
      .collection('conversations')
      .doc(convId)
      .set({ archived, folderId, updatedAt: Date.now() }, { merge: true }),
  ]);
}

/**
 * Pins or Unpins a chat directly on Telegram (2-way sync with real Telegram app!)
 */
export async function setChatPinned(
  accountId: string,
  chatId: string,
  pinned: boolean
): Promise<void> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);

  await client.invoke(
    new Api.messages.ToggleDialogPin({
      peer,
      pinned,
    })
  );

  const pinnedOrder = pinned ? -Date.now() : null;
  setCachedDialogMeta(accountId, chatId, { pinned, pinnedOrder }, true);
  const db = getDb();
  const convId = `${accountId}__${chatId}`;
  await Promise.all([
    db
      .collection('accounts')
      .doc(accountId)
      .collection('dialogs')
      .doc(chatId)
      .set({ pinned, pinnedOrder, updatedAt: Date.now() }, { merge: true }),
    db
      .collection('conversations')
      .doc(convId)
      .set({ pinned, pinnedOrder, updatedAt: Date.now() }, { merge: true }),
  ]);
}

/**
 * Mutes or Unmutes notifications for a specific group or user directly on Telegram (2-way sync!)
 */
export async function setChatMuted(
  accountId: string,
  chatId: string,
  muted: boolean,
  muteDurationSec?: number | null
): Promise<{ muted: boolean; muteUntil: number | null }> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const muteUntil = muted
    ? muteDurationSec && muteDurationSec > 0
      ? Math.floor(Date.now() / 1000) + Math.floor(muteDurationSec)
      : 2147483647
    : 0;

  await client.invoke(
    new Api.account.UpdateNotifySettings({
      peer,
      settings: new Api.InputPeerNotifySettings({
        muteUntil,
        silent: muted,
      }),
    })
  );

  const normalizedUntil = muted ? muteUntil : null;
  setCachedDialogMeta(accountId, chatId, { muted, muteUntil: normalizedUntil }, true);

  const db = getDb();
  const convId = `${accountId}__${chatId}`;
  await Promise.all([
    db
      .collection('accounts')
      .doc(accountId)
      .collection('dialogs')
      .doc(chatId)
      .set({ muted, muteUntil: normalizedUntil, updatedAt: Date.now() }, { merge: true }),
    db
      .collection('conversations')
      .doc(convId)
      .set({ muted, muteUntil: normalizedUntil, updatedAt: Date.now() }, { merge: true }),
  ]);

  return { muted, muteUntil: normalizedUntil };
}

/**
 * Marks a dialog as unread (or clears manual unread flag) directly on Telegram.
 */
export async function setChatUnread(
  accountId: string,
  chatId: string,
  unread: boolean
): Promise<{ unread: boolean }> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);

  await client.invoke(
    new Api.messages.MarkDialogUnread({
      peer,
      unread,
    })
  );

  if (!isFirestoreQuotaExceeded()) {
    const db = getDb();
    const convId = `${accountId}__${chatId}`;
    const nextCount = unread ? 1 : 0;
    void Promise.all([
      db
        .collection('accounts')
        .doc(accountId)
        .collection('dialogs')
        .doc(chatId)
        .set({ unreadCount: nextCount, updatedAt: Date.now() }, { merge: true }),
      db
        .collection('conversations')
        .doc(convId)
        .set({ unreadCount: nextCount, updatedAt: Date.now() }, { merge: true }),
    ]).catch((err) => {
      if (isQuotaError(err)) markFirestoreQuotaExceeded();
    });
  }

  return { unread };
}

/**
 * Toggles Watch Inbox flag for a group/channel (syncs both memory cache and Firestore).
 */
export async function setChatWatchInbox(
  accountId: string,
  chatId: string,
  watchInbox: boolean
): Promise<{ watchInbox: boolean }> {
  setCachedDialogMeta(accountId, chatId, { watchInbox }, true);

  if (!isFirestoreQuotaExceeded()) {
    const db = getDb();
    void db
      .collection('accounts')
      .doc(accountId)
      .collection('dialogs')
      .doc(chatId)
      .set({ watchInbox, updatedAt: Date.now() }, { merge: true })
      .catch((err) => {
        if (isQuotaError(err)) markFirestoreQuotaExceeded();
      });
  }

  return { watchInbox };
}

/**
 * Clears message history in a Private DM or Basic Group while keeping the conversation.
 */
export async function clearChatHistory(
  accountId: string,
  chatId: string,
  revoke = false
): Promise<{ cleared: true }> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);

  await client.invoke(
    new Api.messages.DeleteHistory({
      peer,
      maxId: 0,
      justClear: true,
      revoke,
    })
  );

  if (!isFirestoreQuotaExceeded()) {
    const db = getDb();
    const convId = `${accountId}__${chatId}`;
    void (async () => {
      try {
        const msgSnap = await db
          .collection('conversations')
          .doc(convId)
          .collection('messages')
          .limit(400)
          .get();
        const batch = db.batch();
        for (const d of msgSnap.docs) batch.delete(d.ref);
        batch.set(
          db.collection('conversations').doc(convId),
          { lastMessageText: '', unreadCount: 0, updatedAt: Date.now() },
          { merge: true }
        );
        await batch.commit();
      } catch (err) {
        if (isQuotaError(err)) markFirestoreQuotaExceeded();
      }
    })();
  }

  return { cleared: true };
}

/**
 * Deletes a Private DM conversation (1-side or 2-side) OR Leaves a Group / Supergroup / Channel.
 */
export async function deleteOrLeaveChat(
  accountId: string,
  chatId: string,
  revoke = false
): Promise<{ action: 'deleted' | 'left' }> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);

  let action: 'deleted' | 'left' = 'deleted';

  if (peer instanceof Api.InputPeerChannel) {
    await client.invoke(new Api.channels.LeaveChannel({ channel: peer }));
    action = 'left';
  } else if (peer instanceof Api.InputPeerChat) {
    try {
      await client.invoke(
        new Api.messages.DeleteChatUser({
          chatId: peer.chatId,
          userId: new Api.InputUserSelf(),
          revokeHistory: revoke,
        })
      );
    } catch {
      // May already have left basic group; continue to delete local history
    }
    try {
      await client.invoke(
        new Api.messages.DeleteHistory({
          peer,
          maxId: 0,
          justClear: false,
          revoke,
        })
      );
    } catch {
      // Ignore if already purged
    }
    action = 'left';
  } else {
    await client.invoke(
      new Api.messages.DeleteHistory({
        peer,
        maxId: 0,
        justClear: false,
        revoke,
      })
    );
    action = 'deleted';
  }

  dialogMetaCache.delete(`${accountId}__${chatId}`);
  saveDialogMetaCacheToDisk();

  if (!isFirestoreQuotaExceeded()) {
    const db = getDb();
    const convId = `${accountId}__${chatId}`;
    void (async () => {
      try {
        const msgSnap = await db
          .collection('conversations')
          .doc(convId)
          .collection('messages')
          .limit(400)
          .get();
        const batch = db.batch();
        for (const d of msgSnap.docs) batch.delete(d.ref);
        batch.delete(db.collection('conversations').doc(convId));
        batch.delete(
          db.collection('accounts').doc(accountId).collection('dialogs').doc(chatId)
        );
        await batch.commit();
      } catch (err) {
        if (isQuotaError(err)) markFirestoreQuotaExceeded();
      }
    })();
  }

  return { action };
}

/**
 * Blocks or Unblocks a Telegram user in a Private DM.
 */
export async function setUserBlocked(
  accountId: string,
  chatId: string,
  blocked: boolean
): Promise<{ blocked: boolean }> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);

  if (blocked) {
    await client.invoke(new Api.contacts.Block({ id: peer }));
  } else {
    await client.invoke(new Api.contacts.Unblock({ id: peer }));
  }

  return { blocked };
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

export async function fetchNativeScheduledMessages(
  accountId: string,
  chatId: string,
  chatTitle = ''
): Promise<NativeScheduledItem[]> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);

  const res = await client.invoke(
    new Api.messages.GetScheduledHistory({
      peer,
      hash: bigInt(0),
    })
  );

  const rawMessages =
    'messages' in res && Array.isArray(res.messages) ? res.messages : [];

  const items: NativeScheduledItem[] = [];
  for (const m of rawMessages) {
    if (!(m instanceof Api.Message)) continue;
    const text = m.message || '';
    const html = entitiesToTelegramHtml(text, m.entities);
    const mediaKind = detectMediaKind(m.media);
    const replyHeader = m.replyTo instanceof Api.MessageReplyHeader ? m.replyTo : null;
    const topMsgId = replyHeader?.forumTopic
      ? replyHeader.replyToTopId ?? replyHeader.replyToMsgId ?? null
      : null;

    items.push({
      id: `${chatId}__${m.id}`,
      accountId,
      chatId,
      chatTitle: chatTitle || chatId,
      telegramMsgId: m.id,
      scheduleDate: m.date,
      text,
      html,
      snippet: buildSnippet(text, mediaKind),
      mediaKind,
      topMsgId,
      updatedAt: Date.now(),
    });
  }

  items.sort((a, b) => a.scheduleDate - b.scheduleDate);

  if (!isFirestoreQuotaExceeded()) {
    try {
      const db = getDb();
      const colRef = db
        .collection('accounts')
        .doc(accountId)
        .collection('native_scheduled');

      const prevSnap = await Promise.race([
        colRef.where('chatId', '==', chatId).get(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('fetchNativeScheduled read timeout')), 5_000)
        ),
      ]);
      const batch = db.batch();
      for (const d of prevSnap.docs) {
        batch.delete(d.ref);
      }
      for (const item of items) {
        batch.set(colRef.doc(item.id), item);
      }
      await Promise.race([
        batch.commit(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('fetchNativeScheduled write timeout')), 5_000)
        ),
      ]);
    } catch (err) {
      if (isQuotaError(err)) markFirestoreQuotaExceeded();
    }
  }

  return items;
}

export async function deleteNativeScheduledMessages(
  accountId: string,
  chatId: string,
  messageIds: number[]
): Promise<void> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  const uniqueIds = Array.from(new Set(messageIds.map(Number).filter((n) => n > 0)));
  if (uniqueIds.length === 0) return;

  for (let offset = 0; offset < uniqueIds.length; offset += 100) {
    const chunk = uniqueIds.slice(offset, offset + 100);
    await client.invoke(
      new Api.messages.DeleteScheduledMessages({
        peer,
        id: chunk,
      })
    );
    if (offset + 100 < uniqueIds.length) {
      await delay(500);
    }
  }

  if (isFirestoreQuotaExceeded()) return;
  try {
    const db = getDb();
    const colRef = db
      .collection('accounts')
      .doc(accountId)
      .collection('native_scheduled');
    for (let offset = 0; offset < uniqueIds.length; offset += 400) {
      const chunk = uniqueIds.slice(offset, offset + 400);
      const batch = db.batch();
      for (const msgId of chunk) {
        batch.delete(colRef.doc(`${chatId}__${msgId}`));
      }
      await Promise.race([
        batch.commit(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('deleteNativeScheduled write timeout')), 5_000)
        ),
      ]);
    }
  } catch (err) {
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
  }
}

export async function deleteBulkNativeScheduledMessages(
  accountId: string,
  groups: Array<{ chatId: string; messageIds: number[] }>
): Promise<{
  deletedCount: number;
  deletedChatIds: string[];
  deletedKeys: string[];
  failedChats: Array<{ chatId: string; error: string }>;
}> {
  accountManager.requireOnlineClient(accountId);
  const deletedChatIds: string[] = [];
  const deletedKeys: string[] = [];
  const failedChats: Array<{ chatId: string; error: string }> = [];
  let deletedCount = 0;

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const uniqueIds = Array.from(new Set((g.messageIds || []).map(Number).filter((n) => n > 0)));
    if (!g.chatId || uniqueIds.length === 0) continue;

    try {
      await deleteNativeScheduledMessages(accountId, g.chatId, uniqueIds);
      for (const msgId of uniqueIds) {
        deletedKeys.push(`${g.chatId}__${msgId}`);
      }
      deletedCount += uniqueIds.length;
      deletedChatIds.push(g.chatId);
    } catch (err) {
      failedChats.push({
        chatId: g.chatId,
        error: (err as Error)?.message || String(err),
      });
    }

    // Safe pacing between chats to avoid Telegram FloodWait
    if (i < groups.length - 1) {
      await delay(700);
    }
  }

  return { deletedCount, deletedChatIds, deletedKeys, failedChats };
}

export async function sendNativeScheduledNow(
  accountId: string,
  chatId: string,
  messageIds: number[]
): Promise<void> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  await client.invoke(
    new Api.messages.SendScheduledMessages({
      peer,
      id: messageIds,
    })
  );

  if (isFirestoreQuotaExceeded()) return;
  try {
    const db = getDb();
    const colRef = db
      .collection('accounts')
      .doc(accountId)
      .collection('native_scheduled');
    const batch = db.batch();
    for (const msgId of messageIds) {
      batch.delete(colRef.doc(`${chatId}__${msgId}`));
    }
    await Promise.race([
      batch.commit(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('sendNativeScheduled write timeout')), 5_000)
      ),
    ]);
  } catch (err) {
    if (isQuotaError(err)) markFirestoreQuotaExceeded();
  }
}

export function detectMediaKind(media?: Api.TypeMessageMedia): string | null {
  if (!media) return null;
  if (media instanceof Api.MessageMediaPhoto) return 'photo';
  if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
    const attrs = media.document.attributes || [];
    if (attrs.some((a) => a instanceof Api.DocumentAttributeSticker)) return 'sticker';
    if (attrs.some((a) => a instanceof Api.DocumentAttributeAudio && a.voice)) return 'voice';
    if (attrs.some((a) => a instanceof Api.DocumentAttributeVideo)) return 'video';
    return 'document';
  }
  return null;
}
