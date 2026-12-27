import bigInt from 'big-integer';
import { Api, TelegramClient, utils } from 'teleproto';
import { getDb, isFirestoreQuotaExceeded } from '../db/firebase';
import { dialogStateOf, noteDialogState } from './dialogState';
import { accountManager } from './accountManager';
import {
  entityHasPhoto,
  getCachedDialogMeta,
  setCachedDialogMeta,
} from './dialogSync';

export interface MessageReaderInfo {
  id: string;
  name: string;
  username: string | null;
  hasPhoto: boolean;
  readAt: number | null; // unix ms
}

export interface OutboxReadStatus {
  readOutboxMaxId: number;
  lastMessageId: number | null;
  lastMessageOut: boolean | null;
  isRead: boolean;
  readers: MessageReaderInfo[];
  checkedMsgId: number | null;
}

interface CacheEntry<T> {
  fetchedAt: number;
  data: T;
}

const peerDialogCache = new Map<
  string,
  CacheEntry<{
    readOutboxMaxId: number;
    topMessageId: number | null;
    topMessageOut: boolean | null;
    isPrivate: boolean;
    participantsCount: number | null;
    privatePartner: MessageReaderInfo | null;
  }>
>();

const readersCache = new Map<string, CacheEntry<MessageReaderInfo[]>>();

const DIALOG_CACHE_TTL_MS = 15_000;
const READERS_CACHE_TTL_MS = 30_000;

export function invalidateReadReceiptsCache(accountId: string, chatId: string): void {
  const prefix = `${accountId}__${chatId}`;
  peerDialogCache.delete(prefix);
  for (const key of readersCache.keys()) {
    if (key === prefix || key.startsWith(`${prefix}__`)) {
      readersCache.delete(key);
    }
  }
}

/** Người kia đã xem tới tin này. Báo trực tiếp và lấy bù lúc nối lại mạng đều đi qua đây. */
export async function noteOutboxRead(
  accountId: string,
  chatId: string,
  maxId: number
): Promise<void> {
  const meta = getCachedDialogMeta(accountId, chatId);
  // Tin trong Archive thì không theo dõi
  if (meta?.archived || isFirestoreQuotaExceeded()) return;
  const readOutboxMaxId = Math.max(meta?.readOutboxMaxId || 0, maxId);
  invalidateReadReceiptsCache(accountId, chatId);
  await getDb()
    .collection('conversations')
    .doc(`${accountId}__${chatId}`)
    .set(
      {
        readOutboxMaxId,
        ...(meta?.lastMessageOut && meta.lastMessageId
          ? { lastMessageRead: readOutboxMaxId >= meta.lastMessageId }
          : {}),
        updatedAt: Date.now(),
      },
      { merge: true }
    );
  // Ghi hỏng thì chưa tính, để lượt lấy bù sau ghi lại
  setCachedDialogMeta(accountId, chatId, { readOutboxMaxId });
}

function userToReaderInfo(user: Api.User, readAt: number | null = null): MessageReaderInfo {
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return {
    id: user.id.toString(),
    name: fullName || user.username || `User ${user.id.toString()}`,
    username: user.username || null,
    hasPhoto: entityHasPhoto(user),
    readAt,
  };
}

async function resolveUsersByIds(
  client: TelegramClient,
  userEntries: Array<{ userId: string; readAt: number | null }>
): Promise<MessageReaderInfo[]> {
  if (userEntries.length === 0) return [];
  const results: MessageReaderInfo[] = [];
  const missingIds: Array<{ userId: string; readAt: number | null }> = [];

  for (const item of userEntries) {
    try {
      const entity = await client.getEntity(bigInt(item.userId));
      if (entity instanceof Api.User) {
        results.push(userToReaderInfo(entity, item.readAt));
        continue;
      }
    } catch {
      // Fallback to GetUsers batch below
    }
    missingIds.push(item);
  }

  if (missingIds.length > 0) {
    try {
      const users = await client.invoke(
        new Api.users.GetUsers({
          id: missingIds.map((m) => new Api.InputUser({ userId: bigInt(m.userId), accessHash: bigInt.zero })),
        })
      );
      const byId = new Map<string, Api.User>();
      for (const u of users) {
        if (u instanceof Api.User) {
          byId.set(u.id.toString(), u);
        }
      }
      for (const m of missingIds) {
        const found = byId.get(m.userId);
        if (found) {
          results.push(userToReaderInfo(found, m.readAt));
        } else {
          results.push({
            id: m.userId,
            name: `User ${m.userId}`,
            username: null,
            hasPhoto: false,
            readAt: m.readAt,
          });
        }
      }
    } catch {
      for (const m of missingIds) {
        results.push({
          id: m.userId,
          name: `User ${m.userId}`,
          username: null,
          hasPhoto: false,
          readAt: m.readAt,
        });
      }
    }
  }

  return results.sort((a, b) => (b.readAt || 0) - (a.readAt || 0));
}

async function fetchPeerDialogMeta(
  client: TelegramClient,
  accountId: string,
  chatId: string,
  forceRefresh = false
) {
  const key = `${accountId}__${chatId}`;
  const cached = peerDialogCache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < DIALOG_CACHE_TTL_MS) {
    return cached.data;
  }

  const peer = await accountManager.resolveInputPeer(client, chatId);
  const res = await client.invoke(
    new Api.messages.GetPeerDialogs({
      peers: [peer],
    })
  );

  const usersById = new Map<string, Api.User>();
  for (const u of res.users || []) {
    if (u instanceof Api.User) {
      usersById.set(u.id.toString(), u);
    }
  }

  const chatsById = new Map<string, Api.Chat | Api.Channel>();
  for (const c of res.chats || []) {
    if (c instanceof Api.Chat || c instanceof Api.Channel) {
      chatsById.set(c.id.toString(), c);
    }
  }

  const messagesById = new Map<number, Api.Message>();
  for (const m of res.messages || []) {
    if (m instanceof Api.Message) {
      messagesById.set(m.id, m);
    }
  }

  const dialog = (res.dialogs || []).find((d): d is Api.Dialog => d instanceof Api.Dialog);
  const readOutboxMaxId = dialog?.readOutboxMaxId || 0;
  const topMessageId = dialog?.topMessage || null;
  const topMsg = topMessageId ? messagesById.get(topMessageId) : undefined;
  const topMessageOut = topMsg ? Boolean(topMsg.out) : null;

  let isPrivate = false;
  let participantsCount: number | null = null;
  let privatePartner: MessageReaderInfo | null = null;

  if (dialog?.peer instanceof Api.PeerUser) {
    isPrivate = true;
    const u = usersById.get(dialog.peer.userId.toString());
    if (u) {
      privatePartner = userToReaderInfo(u, null);
    }
  } else if (dialog?.peer instanceof Api.PeerChat) {
    const ch = chatsById.get(dialog.peer.chatId.toString());
    if (ch instanceof Api.Chat) {
      participantsCount = ch.participantsCount ?? null;
    }
  } else if (dialog?.peer instanceof Api.PeerChannel) {
    const ch = chatsById.get(dialog.peer.channelId.toString());
    if (ch instanceof Api.Channel) {
      participantsCount = ch.participantsCount ?? null;
    }
  }

  // Keep local dialogMetaCache in sync (0 Firestore reads/writes)
  if (readOutboxMaxId > 0 || topMessageId) {
    const prev = getCachedDialogMeta(accountId, chatId);
    setCachedDialogMeta(accountId, chatId, {
      readOutboxMaxId: Math.max(prev?.readOutboxMaxId || 0, readOutboxMaxId),
      ...(topMessageId ? { lastMessageId: topMessageId } : {}),
      ...(topMessageOut !== null ? { lastMessageOut: topMessageOut } : {}),
    });
  }

  const data = {
    readOutboxMaxId,
    topMessageId,
    topMessageOut,
    isPrivate,
    participantsCount,
    privatePartner,
  };
  peerDialogCache.set(key, { fetchedAt: Date.now(), data });
  return data;
}

async function fetchGroupReadersForMessage(
  client: TelegramClient,
  accountId: string,
  chatId: string,
  msgId: number,
  forceRefresh = false
): Promise<MessageReaderInfo[]> {
  const cacheKey = `${accountId}__${chatId}__${msgId}`;
  const cached = readersCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < READERS_CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const peer = await accountManager.resolveInputPeer(client, chatId);
    const rawList = await client.getMessageReadParticipants(peer, msgId);
    const myUserId = accountManager.getRuntime(accountId).telegramUserId || '';
    const entries: Array<{ userId: string; readAt: number | null }> = [];

    for (const item of rawList || []) {
      if (item instanceof Api.ReadParticipantDate) {
        const uid = item.userId.toString();
        if (uid && uid !== myUserId) {
          entries.push({
            userId: uid,
            readAt: item.date ? item.date * 1000 : null,
          });
        }
      }
    }

    const resolved = await resolveUsersByIds(client, entries.slice(0, 50));
    readersCache.set(cacheKey, { fetchedAt: Date.now(), data: resolved });
    return resolved;
  } catch {
    // Large groups (>100 members), channels, or messages >7 days old don't expose reader list
    readersCache.set(cacheKey, { fetchedAt: Date.now(), data: [] });
    return [];
  }
}

async function fetchPrivateReadDate(
  client: TelegramClient,
  chatId: string,
  msgId: number
): Promise<number | null> {
  try {
    const peer = await accountManager.resolveInputPeer(client, chatId);
    const res = await client.invoke(
      new Api.messages.GetOutboxReadDate({ peer, msgId })
    );
    if (res instanceof Api.OutboxReadDate && res.date) {
      return res.date * 1000;
    }
  } catch {
    // User privacy settings or older message may hide exact read timestamp
  }
  return null;
}

/**
 * Fetches live read status + exact list of readers (with avatars/names/timestamps)
 * for a specific chat & optional outgoing message ID. Zero Firestore reads!
 */
export async function getChatOutboxReadStatus(
  accountId: string,
  chatId: string,
  msgId?: number | null,
  forceRefresh = false
): Promise<OutboxReadStatus> {
  const cachedMeta = getCachedDialogMeta(accountId, chatId);
  const client = accountManager.getClient(accountId);
  if (!client || !client.connected) {
    const readOutboxMaxId = cachedMeta?.readOutboxMaxId || 0;
    const targetMsgId = msgId || cachedMeta?.lastMessageId || null;
    return {
      readOutboxMaxId,
      lastMessageId: cachedMeta?.lastMessageId || null,
      lastMessageOut: cachedMeta?.lastMessageOut ?? null,
      isRead: Boolean(targetMsgId && readOutboxMaxId >= targetMsgId),
      readers: [],
      checkedMsgId: targetMsgId,
    };
  }

  const peerInfo = await fetchPeerDialogMeta(client, accountId, chatId, forceRefresh);
  const readOutboxMaxId = Math.max(
    cachedMeta?.readOutboxMaxId || 0,
    peerInfo.readOutboxMaxId || 0
  );
  const targetMsgId = msgId || peerInfo.topMessageId || cachedMeta?.lastMessageId || null;
  const isRead = Boolean(targetMsgId && readOutboxMaxId >= targetMsgId);

  let readers: MessageReaderInfo[] = [];

  if (isRead && targetMsgId) {
    if (peerInfo.isPrivate) {
      const readAt = await fetchPrivateReadDate(client, chatId, targetMsgId);
      if (peerInfo.privatePartner) {
        readers = [{ ...peerInfo.privatePartner, readAt }];
      } else {
        readers = await resolveUsersByIds(client, [{ userId: chatId, readAt }]);
      }
    } else if (
      peerInfo.participantsCount === null ||
      peerInfo.participantsCount <= 100
    ) {
      readers = await fetchGroupReadersForMessage(
        client,
        accountId,
        chatId,
        targetMsgId,
        forceRefresh
      );
    }
  }

  return {
    readOutboxMaxId,
    lastMessageId: peerInfo.topMessageId || cachedMeta?.lastMessageId || null,
    lastMessageOut: peerInfo.topMessageOut ?? cachedMeta?.lastMessageOut ?? null,
    isRead,
    readers,
    checkedMsgId: targetMsgId,
  };
}

export interface BatchOutboxRequestItem {
  accountId: string;
  chatId: string;
  lastMessageId?: number | null;
  chatType?: string;
}

/**
 * Efficiently fetches outbox read status + reader avatars for visible outgoing chats
 * in the Main (Bên ngoài) list using 1 batched GetPeerDialogs RPC per account.
 */
export async function getBatchMainOutboxStatus(
  items: BatchOutboxRequestItem[]
): Promise<Record<string, OutboxReadStatus>> {
  const results: Record<string, OutboxReadStatus> = {};
  const byAccount = new Map<string, BatchOutboxRequestItem[]>();

  for (const item of items.slice(0, 30)) {
    if (!item.accountId || !item.chatId) continue;
    const list = byAccount.get(item.accountId) || [];
    list.push(item);
    byAccount.set(item.accountId, list);
  }

  let groupReaderLookups = 0;

  for (const [accountId, accItems] of byAccount.entries()) {
    const client = accountManager.getClient(accountId);
    if (!client || !client.connected) {
      for (const it of accItems) {
        const meta = getCachedDialogMeta(accountId, it.chatId);
        const maxId = meta?.readOutboxMaxId || 0;
        const msgId = it.lastMessageId || meta?.lastMessageId || null;
        results[`${accountId}__${it.chatId}`] = {
          readOutboxMaxId: maxId,
          lastMessageId: msgId,
          lastMessageOut: meta?.lastMessageOut ?? true,
          isRead: Boolean(msgId && maxId >= msgId),
          readers: [],
          checkedMsgId: msgId,
        };
      }
      continue;
    }

    // Separate already-cached peers from peers needing a batched GetPeerDialogs call
    const uncached: Array<{ item: BatchOutboxRequestItem; peer: Api.TypeInputPeer }> = [];
    for (const item of accItems) {
      const cacheKey = `${accountId}__${item.chatId}`;
      const cached = peerDialogCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < DIALOG_CACHE_TTL_MS) {
        continue;
      }
      try {
        const peer = await accountManager.resolveInputPeer(client, item.chatId);
        uncached.push({ item, peer });
      } catch {
        // Skip unresolvable peer
      }
    }

    if (uncached.length > 0) {
      try {
        const res = await client.invoke(
          new Api.messages.GetPeerDialogs({
            peers: uncached.map((u) => u.peer),
          })
        );

        const usersById = new Map<string, Api.User>();
        for (const u of res.users || []) {
          if (u instanceof Api.User) usersById.set(u.id.toString(), u);
        }

        const chatsById = new Map<string, Api.Chat | Api.Channel>();
        for (const c of res.chats || []) {
          if (c instanceof Api.Chat || c instanceof Api.Channel) {
            chatsById.set(c.id.toString(), c);
          }
        }

        const messagesByPeer = new Map<string, Api.Message>();
        for (const m of res.messages || []) {
          if (m instanceof Api.Message && m.peerId) {
            messagesByPeer.set(utils.getPeerId(m.peerId).toString(), m);
          }
        }

        for (const d of res.dialogs || []) {
          if (!(d instanceof Api.Dialog) || !d.peer) continue;
          const cid = utils.getPeerId(d.peer).toString();
          noteDialogState(accountId, cid, dialogStateOf(d));
          const topMsg = messagesByPeer.get(cid);
          const readOutboxMaxId = d.readOutboxMaxId || 0;
          const topMessageId = d.topMessage || topMsg?.id || null;
          const topMessageOut = topMsg ? Boolean(topMsg.out) : null;

          let isPrivate = false;
          let participantsCount: number | null = null;
          let privatePartner: MessageReaderInfo | null = null;

          if (d.peer instanceof Api.PeerUser) {
            isPrivate = true;
            const u = usersById.get(d.peer.userId.toString());
            if (u) privatePartner = userToReaderInfo(u, null);
          } else if (d.peer instanceof Api.PeerChat) {
            const ch = chatsById.get(d.peer.chatId.toString());
            if (ch instanceof Api.Chat) participantsCount = ch.participantsCount ?? null;
          } else if (d.peer instanceof Api.PeerChannel) {
            const ch = chatsById.get(d.peer.channelId.toString());
            if (ch instanceof Api.Channel) participantsCount = ch.participantsCount ?? null;
          }

          const prev = getCachedDialogMeta(accountId, cid);
          setCachedDialogMeta(accountId, cid, {
            readOutboxMaxId: Math.max(prev?.readOutboxMaxId || 0, readOutboxMaxId),
            ...(topMessageId ? { lastMessageId: topMessageId } : {}),
            ...(topMessageOut !== null ? { lastMessageOut: topMessageOut } : {}),
          });

          peerDialogCache.set(`${accountId}__${cid}`, {
            fetchedAt: Date.now(),
            data: {
              readOutboxMaxId,
              topMessageId,
              topMessageOut,
              isPrivate,
              participantsCount,
              privatePartner,
            },
          });
        }
      } catch {
        // Fallback cleanly to local cache below
      }
    }

    // Build response for each requested item of this account
    for (const item of accItems) {
      const convId = `${accountId}__${item.chatId}`;
      const cachedPeer = peerDialogCache.get(convId)?.data;
      const meta = getCachedDialogMeta(accountId, item.chatId);
      const readOutboxMaxId = Math.max(
        meta?.readOutboxMaxId || 0,
        cachedPeer?.readOutboxMaxId || 0
      );
      const targetMsgId =
        item.lastMessageId || cachedPeer?.topMessageId || meta?.lastMessageId || null;
      const isRead = Boolean(targetMsgId && readOutboxMaxId >= targetMsgId);

      let readers: MessageReaderInfo[] = [];
      if (isRead && targetMsgId) {
        if (cachedPeer?.isPrivate || item.chatType === 'private') {
          if (cachedPeer?.privatePartner) {
            readers = [cachedPeer.privatePartner];
          }
        } else if (
          (cachedPeer?.participantsCount === null ||
            (cachedPeer?.participantsCount !== undefined &&
              cachedPeer.participantsCount <= 100)) &&
          groupReaderLookups < 8
        ) {
          groupReaderLookups += 1;
          readers = await fetchGroupReadersForMessage(
            client,
            accountId,
            item.chatId,
            targetMsgId,
            false
          );
        }
      }

      results[convId] = {
        readOutboxMaxId,
        lastMessageId: targetMsgId,
        lastMessageOut: cachedPeer?.topMessageOut ?? meta?.lastMessageOut ?? true,
        isRead,
        readers,
        checkedMsgId: targetMsgId,
      };
    }
  }

  return results;
}
