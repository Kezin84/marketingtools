import bigInt from 'big-integer';
import { Api } from 'teleproto';
import { getDb } from '../db/firebase';
import type { DialogDoc, ForumTopicInfo } from '../types';
import { accountManager } from './accountManager';
import { buildSnippet, entitiesToTelegramHtml } from './formatHelper';

export async function syncAccountDialogs(accountId: string, limit = 150): Promise<number> {
  const client = accountManager.requireOnlineClient(accountId);
  const db = getDb();
  const dialogsRef = db.collection('accounts').doc(accountId).collection('dialogs');

  // Preserve user-configured watchInbox & tags on existing dialogs
  const existingSnap = await dialogsRef.get();
  const preserved = new Map<string, { watchInbox: boolean; tags: string[] }>();
  for (const doc of existingSnap.docs) {
    const d = doc.data();
    preserved.set(doc.id, {
      watchInbox: Boolean(d.watchInbox),
      tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
    });
  }

  const dialogs = await client.getDialogs({ limit });
  const batchSize = 350;
  let batch = db.batch();
  let ops = 0;
  let syncedCount = 0;

  for (const dialog of dialogs) {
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
          // Topic fetch optional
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

    const oldMeta = preserved.get(chatId);
    const docData: DialogDoc = {
      id: chatId,
      accountId,
      title: dialog.title || dialog.name || chatId,
      username,
      type,
      isForum,
      topics,
      participantsCount,
      canSendMessages,
      slowModeSeconds,
      unreadCount: dialog.unreadCount || 0,
      watchInbox: oldMeta?.watchInbox ?? false,
      tags: oldMeta?.tags ?? [],
      updatedAt: Date.now(),
    };

    batch.set(dialogsRef.doc(chatId), docData, { merge: true });
    ops++;
    syncedCount++;

    if (ops >= batchSize) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  }

  if (ops > 0) {
    await batch.commit();
  }

  await accountManager.pushPublicDoc(accountId, {
    dialogsCount: syncedCount,
    lastSyncedAt: Date.now(),
  });

  return syncedCount;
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

  const db = getDb();
  const colRef = db
    .collection('accounts')
    .doc(accountId)
    .collection('native_scheduled');

  // Remove stale cached scheduled messages for this specific chatId
  const prevSnap = await colRef.where('chatId', '==', chatId).get();
  const batch = db.batch();
  for (const d of prevSnap.docs) {
    batch.delete(d.ref);
  }

  const items: NativeScheduledItem[] = [];
  for (const m of rawMessages) {
    if (!(m instanceof Api.Message)) continue;
    const text = m.message || '';
    const html = entitiesToTelegramHtml(text, m.entities);
    const mediaKind = detectMediaKind(m.media);
    const replyHeader = m.replyTo instanceof Api.MessageReplyHeader ? m.replyTo : null;
    const topMsgId = replyHeader?.forumTopic ? replyHeader.replyToTopId ?? replyHeader.replyToMsgId ?? null : null;

    const item: NativeScheduledItem = {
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
    };
    items.push(item);
    batch.set(colRef.doc(item.id), item);
  }

  await batch.commit();
  return items;
}

export async function deleteNativeScheduledMessages(
  accountId: string,
  chatId: string,
  messageIds: number[]
): Promise<void> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  await client.invoke(
    new Api.messages.DeleteScheduledMessages({
      peer,
      id: messageIds,
    })
  );

  const db = getDb();
  const colRef = db
    .collection('accounts')
    .doc(accountId)
    .collection('native_scheduled');
  const batch = db.batch();
  for (const msgId of messageIds) {
    batch.delete(colRef.doc(`${chatId}__${msgId}`));
  }
  await batch.commit();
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

  const db = getDb();
  const colRef = db
    .collection('accounts')
    .doc(accountId)
    .collection('native_scheduled');
  const batch = db.batch();
  for (const msgId of messageIds) {
    batch.delete(colRef.doc(`${chatId}__${msgId}`));
  }
  await batch.commit();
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
