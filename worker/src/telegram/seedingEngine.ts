import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bigInt from 'big-integer';
import { Api, type TelegramClient } from 'teleproto';
import { env } from '../config/env';
import { localVault } from '../db/localStore';
import type {
  ParsedTelegramLink,
  SeedingAccountItem,
  SeedingActionMode,
  SeedingCampaignDoc,
  SeedingCommentStrategy,
  SeedingReactionStrategy,
} from '../types';
import { accountManager, delay } from './accountManager';
import { applyVariables, parseTelegramHtml } from './formatHelper';
import { normalizeTelegramError } from './messageSender';
import { expandSpintax, randomInt, shuffleList } from './storyEngine';

interface SeedingDiskData {
  campaigns: SeedingCampaignDoc[];
}

interface ActiveSeedingRunner {
  cancelled: boolean;
  wake: () => void;
}

const dataFile = path.join(env.dataDir, 'seeding-data.json');
const MAX_CAMPAIGNS_STORED = 80;
const FALLBACK_REACTIONS = ['👍', '❤️', '🔥'];

let storeData: SeedingDiskData = {
  campaigns: [],
};

const activeRunners = new Map<string, ActiveSeedingRunner>();
let saveTimer: NodeJS.Timeout | null = null;

function scheduleSaveToDisk(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeStoreToDisk();
  }, 350);
}

function writeStoreToDisk(): void {
  try {
    const tmp = `${dataFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(storeData, null, 2), 'utf8');
    fs.renameSync(tmp, dataFile);
  } catch {
    // Ignore transient disk write errors
  }
}

export function loadSeedingFromDisk(): void {
  try {
    if (!fs.existsSync(dataFile)) return;
    const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8')) as Partial<SeedingDiskData>;
    const campaigns = Array.isArray(parsed.campaigns) ? parsed.campaigns : [];
    for (const c of campaigns) {
      if (c.status === 'running') {
        c.status = 'paused';
        c.activeAccountId = null;
        c.waitingUntil = null;
        c.waitingReason = null;
        c.lastEventText = 'Tạm dừng an toàn sau khi Worker khởi động lại — bấm Tiếp tục để chạy nốt.';
        c.updatedAt = Date.now();
      }
      for (const item of c.items || []) {
        if (item.status === 'running') item.status = 'pending';
      }
    }
    storeData = { campaigns: campaigns.slice(0, MAX_CAMPAIGNS_STORED) };
    console.log(`[Seeding] Đã nạp ${storeData.campaigns.length} chiến dịch tương tác link từ ổ cứng.`);
  } catch {
    storeData = { campaigns: [] };
  }
}

export function stopSeedingEngine(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  for (const [id, runner] of activeRunners.entries()) {
    runner.cancelled = true;
    runner.wake();
    const camp = storeData.campaigns.find((c) => c.id === id);
    if (camp && camp.status === 'running') {
      camp.status = 'paused';
      camp.activeAccountId = null;
      camp.waitingUntil = null;
      camp.waitingReason = null;
      camp.lastEventText = 'Tạm dừng do Worker tắt.';
      camp.updatedAt = Date.now();
    }
  }
  activeRunners.clear();
  writeStoreToDisk();
}

export function getSeedingStateSnapshot(): {
  campaigns: SeedingCampaignDoc[];
  runningCount: number;
} {
  let runningCount = 0;
  for (const c of storeData.campaigns) {
    if (c.status === 'running') runningCount++;
  }
  return {
    campaigns: storeData.campaigns,
    runningCount,
  };
}

export function parseTelegramLink(rawUrl: string): ParsedTelegramLink {
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned) {
    throw new Error('Vui lòng nhập đường link bài viết hoặc Story Telegram.');
  }

  let normalized = cleaned;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let urlObj: URL;
  try {
    urlObj = new URL(normalized);
  } catch {
    throw new Error('Link Telegram không đúng định dạng (VD: https://t.me/tenkenh/123).');
  }

  const host = urlObj.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 't.me' && host !== 'telegram.me' && host !== 'telegram.dog') {
    throw new Error('Link phải thuộc tên miền t.me hoặc telegram.me.');
  }

  const parts = urlObj.pathname.split('/').filter(Boolean);
  if (parts.length < 1) {
    throw new Error('Link Telegram chưa đầy đủ (VD: https://t.me/tenkenh/123 hoặc https://t.me/tenkenh).');
  }

  // 0. Private invite link directly: t.me/+<hash> or t.me/joinchat/<hash>
  if (parts.length === 1 && parts[0].startsWith('+') && parts[0].length > 2) {
    return {
      rawUrl: cleaned,
      kind: 'invite_latest',
      inviteHash: parts[0].slice(1),
      label: 'Nhóm/Kênh riêng (Link mời) · Bài mới nhất',
    };
  }
  if (parts.length >= 2 && parts[0].toLowerCase() === 'joinchat' && parts[1].length > 2) {
    return {
      rawUrl: cleaned,
      kind: 'invite_latest',
      inviteHash: parts[1],
      label: 'Nhóm/Kênh riêng (Link mời) · Bài mới nhất',
    };
  }

  // 1. Private channel/supergroup: t.me/c/<channelId>/<msgId> or t.me/c/<channelId>/<topicId>/<msgId>
  if (parts[0] === 'c') {
    if (parts.length < 3 || !/^\d+$/.test(parts[1])) {
      throw new Error('Link nhóm/kênh riêng tư phải có dạng t.me/c/123456789/456');
    }
    const rawChannelNum = parts[1];
    const channelId = `-100${rawChannelNum}`;
    if (parts.length >= 4 && /^\d+$/.test(parts[2]) && /^\d+$/.test(parts[3])) {
      const topicId = Number(parts[2]);
      const msgId = Number(parts[3]);
      return {
        rawUrl: cleaned,
        kind: 'private_post',
        channelId,
        topicId,
        msgId,
        label: `Nhóm riêng ${channelId} · Topic #${topicId} · Bài #${msgId}`,
      };
    }
    if (!/^\d+$/.test(parts[2])) {
      throw new Error('ID bài viết trong link /c/ không hợp lệ.');
    }
    const msgId = Number(parts[2]);
    return {
      rawUrl: cleaned,
      kind: 'private_post',
      channelId,
      topicId: null,
      msgId,
      label: `Nhóm/Kênh riêng ${channelId} · Bài #${msgId}`,
    };
  }

  const username = parts[0].replace(/^@/, '');
  if (!/^[a-zA-Z0-9_]{3,}$/.test(username)) {
    throw new Error(`Username "${parts[0]}" trong link Telegram không hợp lệ.`);
  }

  // 1b. Public group/channel root link without specific msgId -> auto-target latest post
  if (parts.length === 1) {
    return {
      rawUrl: cleaned,
      kind: 'public_latest',
      username,
      topicId: null,
      label: `@${username} · Bài mới nhất`,
    };
  }

  // 2. Story link: t.me/<username>/s/<storyId>
  if (parts[1] === 's' && parts[2] && /^\d+$/.test(parts[2])) {
    const storyId = Number(parts[2]);
    return {
      rawUrl: cleaned,
      kind: 'story',
      username,
      storyId,
      label: `Story @${username} #${storyId}`,
    };
  }

  // 3. Public Forum topic post: t.me/<username>/<topicId>/<msgId>
  if (parts.length >= 3 && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2])) {
    const topicId = Number(parts[1]);
    const msgId = Number(parts[2]);
    return {
      rawUrl: cleaned,
      kind: 'public_post',
      username,
      topicId,
      msgId,
      label: `@${username} · Topic #${topicId} · Bài #${msgId}`,
    };
  }

  // 4. Standard public channel/group post: t.me/<username>/<msgId>
  if (/^\d+$/.test(parts[1])) {
    const msgId = Number(parts[1]);
    return {
      rawUrl: cleaned,
      kind: 'public_post',
      username,
      topicId: null,
      msgId,
      label: `@${username} · Bài #${msgId}`,
    };
  }

  throw new Error('Không nhận diện được ID bài viết trong link Telegram này.');
}

export function extractInviteHash(inviteUrl?: string | null): string | null {
  const cleaned = String(inviteUrl || '').trim();
  if (!cleaned) return null;
  let normalized = cleaned;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }
  try {
    const urlObj = new URL(normalized);
    const host = urlObj.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 't.me' && host !== 'telegram.me' && host !== 'telegram.dog') {
      return null;
    }
    const parts = urlObj.pathname.split('/').filter(Boolean);
    if (parts.length === 1 && parts[0].startsWith('+') && parts[0].length > 2) {
      return parts[0].slice(1);
    }
    if (parts.length >= 2 && parts[0].toLowerCase() === 'joinchat' && parts[1].length > 2) {
      return parts[1];
    }
    return null;
  } catch {
    return null;
  }
}

async function resolvePrivatePeerForSeeding(
  client: TelegramClient,
  channelId: string,
  inviteLink?: string | null,
  autoJoin = true
): Promise<{
  entity: Api.TypeChat | Api.TypeUser;
  inputPeer: Api.TypeInputPeer;
  joinedChat: boolean;
}> {
  const rawNum = channelId.replace(/^-100/, '').replace(/^-/, '');
  const numericBig = bigInt(rawNum);
  const candidateChannelId = bigInt(`-100${rawNum}`);

  // 1. Fast path: already in Teleproto entity cache as Channel/Supergroup
  try {
    const cachedPeer = await client.getInputEntity(candidateChannelId);
    const cachedEntity = (await client.getEntity(cachedPeer)) as Api.TypeChat | Api.TypeUser;
    if (!(cachedEntity instanceof Api.Channel && cachedEntity.left)) {
      return { entity: cachedEntity, inputPeer: cachedPeer, joinedChat: false };
    }
  } catch {
    // Fall through to full dialog scan
  }

  // 2. Scan both Main (folder 0) and Archived (folder 1) dialogs for matching Channel OR Basic Group (Chat)
  const folders: boolean[] = [false, true];
  for (const archived of folders) {
    const dialogs = await client.getDialogs({ archived, limit: 250 }).catch(() => []);
    for (const d of dialogs) {
      const ent = d.entity;
      if (!ent) continue;
      if (ent instanceof Api.Channel && ent.id.toString() === rawNum && !ent.left) {
        const peer = await client.getInputEntity(ent);
        return { entity: ent, inputPeer: peer, joinedChat: false };
      }
      if (ent instanceof Api.Chat && ent.id.toString() === rawNum && !ent.left) {
        if (ent.deactivated && ent.migratedTo instanceof Api.InputChannel) {
          const migratedEntity = (await client.getEntity(ent.migratedTo)) as Api.TypeChat;
          const migratedPeer = await client.getInputEntity(migratedEntity);
          return { entity: migratedEntity, inputPeer: migratedPeer, joinedChat: false };
        }
        const peer = await client.getInputEntity(ent);
        return { entity: ent, inputPeer: peer, joinedChat: false };
      }
    }
  }

  // 3. Basic Group direct lookup (PeerChat doesn't require accessHash if member)
  try {
    const res = await client.invoke(new Api.messages.GetChats({ id: [numericBig] }));
    const chat = res.chats?.find(
      (c): c is Api.Chat => c instanceof Api.Chat && c.id.toString() === rawNum
    );
    if (chat && !chat.left) {
      if (chat.deactivated && chat.migratedTo instanceof Api.InputChannel) {
        const migratedEntity = (await client.getEntity(chat.migratedTo)) as Api.TypeChat;
        const migratedPeer = await client.getInputEntity(migratedEntity);
        return { entity: migratedEntity, inputPeer: migratedPeer, joinedChat: false };
      }
      return {
        entity: chat,
        inputPeer: new Api.InputPeerChat({ chatId: chat.id }),
        joinedChat: false,
      };
    }
  } catch {
    // Not a basic group or not accessible
  }

  // 4. Not a member yet -> Auto-join via private Invite Link (t.me/+... or t.me/joinchat/...) if provided
  const inviteHash = extractInviteHash(inviteLink);
  if (autoJoin && inviteHash) {
    try {
      const updates = await client.invoke(
        new Api.messages.ImportChatInvite({ hash: inviteHash })
      );
      const joinedChats: Api.TypeChat[] =
        updates && 'chats' in updates && Array.isArray(updates.chats) ? updates.chats : [];
      const matched =
        joinedChats.find(
          (c) => (c instanceof Api.Channel || c instanceof Api.Chat) && c.id.toString() === rawNum
        ) ||
        joinedChats.find((c) => c instanceof Api.Channel || c instanceof Api.Chat);

      await delay(randomInt(3000, 6000));
      if (matched) {
        const peer = await client.getInputEntity(matched);
        return { entity: matched, inputPeer: peer, joinedChat: true };
      }
      // Fallback re-resolve after joining
      const peer = await accountManager.resolveInputPeer(client, `-100${rawNum}`);
      const entity = (await client.getEntity(peer)) as Api.TypeChat | Api.TypeUser;
      return { entity, inputPeer: peer, joinedChat: true };
    } catch (joinErr) {
      const m = (joinErr as Error)?.message || String(joinErr);
      if (m.includes('USER_ALREADY_PARTICIPANT')) {
        try {
          const check = await client.invoke(
            new Api.messages.CheckChatInvite({ hash: inviteHash })
          );
          const existingChat =
            check instanceof Api.ChatInviteAlready || check instanceof Api.ChatInvitePeek
              ? check.chat
              : null;
          if (existingChat) {
            const peer = await client.getInputEntity(existingChat);
            return { entity: existingChat, inputPeer: peer, joinedChat: false };
          }
        } catch {
          // Fall through
        }
      }
      if (m.includes('INVITE_REQUEST_SENT')) {
        throw new Error(
          'Đã gửi yêu cầu xin vào nhóm riêng tư — cần Admin nhóm duyệt trước khi tài khoản có thể tương tác.'
        );
      }
      if (m.includes('INVITE_HASH_EXPIRED') || m.includes('INVITE_HASH_INVALID')) {
        throw new Error('Link mời tham gia nhóm riêng tư đã hết hạn hoặc không hợp lệ.');
      }
      throw new Error(`Không thể tự tham gia nhóm qua link mời: ${m}`);
    }
  }

  throw new Error(
    `Tài khoản chưa tham gia nhóm/kênh riêng tư này (ID ${rawNum}). Link t.me/c/... không thể tự vào nhóm — hãy thêm acc vào nhóm trước hoặc dán thêm Link mời (t.me/+...) để tool tự tham gia.`
  );
}

async function resolveInviteLinkPeer(
  client: TelegramClient,
  inviteHash: string,
  autoJoin = true
): Promise<{
  entity: Api.TypeChat | Api.TypeUser;
  inputPeer: Api.TypeInputPeer;
  joinedChat: boolean;
}> {
  try {
    const check = await client.invoke(new Api.messages.CheckChatInvite({ hash: inviteHash }));
    if (check instanceof Api.ChatInviteAlready || check instanceof Api.ChatInvitePeek) {
      const existingChat = check.chat;
      if (existingChat instanceof Api.Channel && existingChat.left) {
        // Needs join below
      } else {
        const peer = await client.getInputEntity(existingChat);
        return { entity: existingChat, inputPeer: peer, joinedChat: false };
      }
    }
  } catch (err) {
    const m = (err as Error)?.message || String(err);
    if (m.includes('INVITE_HASH_EXPIRED') || m.includes('INVITE_HASH_INVALID')) {
      throw new Error('Link mời tham gia nhóm đã hết hạn hoặc không hợp lệ.');
    }
  }

  if (!autoJoin) {
    throw new Error('Tài khoản chưa vào nhóm riêng tư này — hãy bật "Tự vào nhóm/kênh" để tự tham gia qua link mời.');
  }

  try {
    const updates = await client.invoke(new Api.messages.ImportChatInvite({ hash: inviteHash }));
    const joinedChats: Api.TypeChat[] =
      updates && 'chats' in updates && Array.isArray(updates.chats) ? updates.chats : [];
    const matched = joinedChats.find((c) => c instanceof Api.Channel || c instanceof Api.Chat);
    await delay(randomInt(3000, 6000));
    if (!matched) {
      throw new Error('Đã tham gia nhóm nhưng không lấy được thông tin nhóm.');
    }
    const peer = await client.getInputEntity(matched);
    return { entity: matched, inputPeer: peer, joinedChat: true };
  } catch (joinErr) {
    const m = (joinErr as Error)?.message || String(joinErr);
    if (m.includes('INVITE_REQUEST_SENT')) {
      throw new Error('Đã gửi yêu cầu xin vào nhóm riêng tư — cần Admin duyệt trước khi tương tác.');
    }
    if (m.includes('INVITE_HASH_EXPIRED') || m.includes('INVITE_HASH_INVALID')) {
      throw new Error('Link mời tham gia nhóm đã hết hạn hoặc không hợp lệ.');
    }
    throw new Error(`Không thể tham gia nhóm qua link mời: ${m}`);
  }
}

export async function executeSingleAccountSeeding(
  accountId: string,
  params: {
    parsedLink: ParsedTelegramLink;
    inviteLink?: string | null;
    actionMode: SeedingActionMode;
    reactionEmoji?: string;
    commentTemplate?: string;
    autoJoin?: boolean;
    simulateTyping?: boolean;
  }
): Promise<{
  joinedChat: boolean;
  reactedEmoji: string | null;
  commentText: string | null;
  commentMsgId: number | null;
  resolvedMsgId: number | null;
}> {
  const client = accountManager.requireOnlineClient(accountId);
  const link = params.parsedLink;
  let joinedChat = false;
  let reactedEmoji: string | null = null;
  let commentText: string | null = null;
  let commentMsgId: number | null = null;
  let resolvedMsgId: number | null = link.msgId ?? null;

  // 1. Resolve entity & inputPeer
  let entity: Api.TypeChat | Api.TypeUser;
  let inputPeer: Api.TypeInputPeer;
  if (link.kind === 'private_post') {
    const resolved = await resolvePrivatePeerForSeeding(
      client,
      link.channelId!,
      params.inviteLink,
      params.autoJoin !== false
    );
    entity = resolved.entity;
    inputPeer = resolved.inputPeer;
    joinedChat = resolved.joinedChat;
  } else if (link.kind === 'invite_latest') {
    const resolved = await resolveInviteLinkPeer(
      client,
      link.inviteHash!,
      params.autoJoin !== false
    );
    entity = resolved.entity;
    inputPeer = resolved.inputPeer;
    joinedChat = resolved.joinedChat;
  } else {
    entity = (await client.getEntity(link.username!)) as Api.TypeChat | Api.TypeUser;
    inputPeer = await client.getInputEntity(entity);
  }

  // Optional auto-join for public channels/supergroups before interacting
  if (
    params.autoJoin &&
    link.kind !== 'story' &&
    link.kind !== 'invite_latest' &&
    entity instanceof Api.Channel &&
    Boolean(entity.left)
  ) {
    try {
      await client.invoke(new Api.channels.JoinChannel({ channel: inputPeer }));
      joinedChat = true;
      await delay(randomInt(3000, 6000));
    } catch (joinErr) {
      const m = (joinErr as Error)?.message || '';
      if (!m.includes('USER_ALREADY_PARTICIPANT')) {
        throw new Error(`Không thể tự tham gia nhóm/kênh: ${m}`);
      }
    }
  }

  // 2. Story link handling
  if (link.kind === 'story') {
    const storyId = link.storyId!;
    await client
      .invoke(new Api.stories.ReadStories({ peer: inputPeer, maxId: storyId }))
      .catch(() => undefined);
    await delay(randomInt(1500, 3500));

    if (params.actionMode === 'react' || params.actionMode === 'both') {
      const emoji = (params.reactionEmoji || '❤️').trim() || '❤️';
      await client.invoke(
        new Api.stories.SendReaction({
          peer: inputPeer,
          storyId,
          reaction: new Api.ReactionEmoji({ emoticon: emoji }),
        })
      );
      reactedEmoji = emoji;
    }

    if (params.actionMode === 'comment' || params.actionMode === 'both') {
      const rawComment = expandSpintax(applyVariables(params.commentTemplate || '', {})).trim();
      if (rawComment) {
        const parsed = parseTelegramHtml(rawComment);
        if (params.simulateTyping !== false) {
          await client
            .invoke(
              new Api.messages.SetTyping({
                peer: inputPeer,
                action: new Api.SendMessageTypingAction(),
              })
            )
            .catch(() => undefined);
          await delay(randomInt(2000, 4500));
        }
        const sent = await client.sendMessage(inputPeer, {
          message: parsed.text,
          formattingEntities: parsed.entities.length > 0 ? parsed.entities : undefined,
        });
        commentText = parsed.text;
        commentMsgId = sent?.id ? Number(sent.id) : null;
      }
    }

    return { joinedChat, reactedEmoji, commentText, commentMsgId, resolvedMsgId: null };
  }

  // 2b. If user pasted a group/channel/invite root link (no msgId), auto-pick the latest real post
  if (!resolvedMsgId) {
    const recent = await client.getMessages(inputPeer, { limit: 15 });
    const latestPost = recent.find(
      (m) => m instanceof Api.Message && (Boolean(m.message?.trim()) || Boolean(m.media))
    );
    if (!latestPost || !latestPost.id) {
      throw new Error('Nhóm/kênh này chưa có bài viết nào để tương tác.');
    }
    resolvedMsgId = Number(latestPost.id);
  }

  // 3. Post Reaction (Channel / Group / Forum)
  const msgId = resolvedMsgId;
  if (params.actionMode === 'react' || params.actionMode === 'both') {
    const desired = (params.reactionEmoji || '👍').trim() || '👍';
    const candidates = Array.from(new Set([desired, ...FALLBACK_REACTIONS]));
    let lastReactErr: unknown = null;

    for (const emoji of candidates) {
      try {
        await client.invoke(
          new Api.messages.SendReaction({
            peer: inputPeer,
            msgId,
            reaction: [new Api.ReactionEmoji({ emoticon: emoji })],
          })
        );
        reactedEmoji = emoji;
        lastReactErr = null;
        break;
      } catch (err) {
        const rawMsg = (err as Error)?.message || '';
        lastReactErr = err;
        if (rawMsg.includes('REACTION_INVALID') || rawMsg.includes('REACTIONS_TOO_MANY')) {
          continue;
        }
        break;
      }
    }

    if (lastReactErr && !reactedEmoji) {
      const norm = normalizeTelegramError(accountId, lastReactErr);
      throw new Error(`Thả cảm xúc thất bại: ${norm.message}`);
    }

    // Natural human pause between reacting and writing a comment
    if (params.actionMode === 'both') {
      await delay(randomInt(4000, 8500));
    }
  }

  // 4. Post Comment / Reply
  if (params.actionMode === 'comment' || params.actionMode === 'both') {
    const renderedHtml = expandSpintax(applyVariables(params.commentTemplate || '', {}));
    const parsed = parseTelegramHtml(renderedHtml);
    const cleanText = parsed.text.trim();
    if (!cleanText) {
      throw new Error('Nội dung bình luận trống.');
    }

    let commentTargetPeer: Api.TypeInputPeer = inputPeer;
    let replyToId = msgId;

    const isBroadcastChannel = entity instanceof Api.Channel && Boolean(entity.broadcast);
    if (isBroadcastChannel) {
      try {
        const disc = await client.invoke(
          new Api.messages.GetDiscussionMessage({
            peer: inputPeer,
            msgId,
          })
        );
        const topDiscMsg = disc.messages?.[0];
        if (!topDiscMsg || !('id' in topDiscMsg)) {
          throw new Error('Kênh này chưa bật nhóm thảo luận (bình luận).');
        }
        replyToId = Number(topDiscMsg.id);
        const discChat = (disc.chats || []).find((c) => {
          if (!('peerId' in topDiscMsg) || !topDiscMsg.peerId) return true;
          if (
            topDiscMsg.peerId instanceof Api.PeerChannel &&
            c instanceof Api.Channel
          ) {
            return c.id.toString() === topDiscMsg.peerId.channelId.toString();
          }
          if (
            topDiscMsg.peerId instanceof Api.PeerChat &&
            c instanceof Api.Chat
          ) {
            return c.id.toString() === topDiscMsg.peerId.chatId.toString();
          }
          return false;
        }) || disc.chats?.[0];

        if (!discChat) {
          throw new Error('Không tìm thấy nhóm thảo luận gắn với bài viết kênh này.');
        }

        commentTargetPeer = await client.getInputEntity(discChat);
        if (params.autoJoin && discChat instanceof Api.Channel && Boolean(discChat.left)) {
          await client
            .invoke(new Api.channels.JoinChannel({ channel: commentTargetPeer }))
            .catch(() => undefined);
          joinedChat = true;
          await delay(randomInt(2000, 4500));
        }
      } catch (err) {
        const rawMsg = (err as Error)?.message || String(err);
        if (rawMsg.includes('MSG_ID_INVALID') || rawMsg.includes('CHANNEL_PRIVATE')) {
          throw new Error('Không truy cập được mục bình luận của bài viết (kênh chưa bật bình luận hoặc acc chưa vào kênh).');
        }
        throw new Error(rawMsg);
      }
    }

    if (params.simulateTyping !== false) {
      await client
        .invoke(
          new Api.messages.SetTyping({
            peer: commentTargetPeer,
            action: new Api.SendMessageTypingAction(),
          })
        )
        .catch(() => undefined);
      await delay(randomInt(2200, 5000));
    }

    try {
      const sent = await client.sendMessage(commentTargetPeer, {
        message: cleanText,
        formattingEntities: parsed.entities.length > 0 ? parsed.entities : undefined,
        replyTo: replyToId,
      });
      commentText = cleanText;
      commentMsgId = sent?.id ? Number(sent.id) : null;
    } catch (err) {
      const norm = normalizeTelegramError(accountId, err);
      throw new Error(`Gửi bình luận thất bại: ${norm.message}`);
    }
  }

  return { joinedChat, reactedEmoji, commentText, commentMsgId, resolvedMsgId };
}

export interface CreateSeedingCampaignInput {
  name?: string;
  linkUrl: string;
  inviteLink?: string | null;
  accountIds: string[];
  actionMode: SeedingActionMode;
  reactionEmojis?: string[];
  reactionStrategy?: SeedingReactionStrategy;
  comments?: string[];
  commentStrategy?: SeedingCommentStrategy;
  autoJoin?: boolean;
  simulateTyping?: boolean;
  delayMinSec?: number;
  delayMaxSec?: number;
  shuffleAccounts?: boolean;
  autoStart?: boolean;
}

export function createSeedingCampaign(input: CreateSeedingCampaignInput): SeedingCampaignDoc {
  const parsedLink = parseTelegramLink(input.linkUrl);
  const uniqueIds = Array.from(new Set((input.accountIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('Hãy chọn ít nhất 1 tài khoản để tham gia tương tác.');
  }

  const actionMode: SeedingActionMode = input.actionMode || 'react';
  const reactionEmojis = (input.reactionEmojis || ['👍', '❤️', '🔥'])
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  const comments = (input.comments || [])
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  if ((actionMode === 'comment' || actionMode === 'both') && comments.length === 0) {
    throw new Error('Hãy nhập ít nhất 1 mẫu bình luận (hoặc Spintax) cho chế độ bình luận.');
  }

  const orderedIds = input.shuffleAccounts !== false ? shuffleList(uniqueIds) : uniqueIds;
  // Enforce safe minimum delay between accounts to prevent Telegram anti-spam bans
  const delayMinSec = Math.max(5, Math.min(3600, Number(input.delayMinSec) || 25));
  const delayMaxSec = Math.max(delayMinSec, Math.min(3600, Number(input.delayMaxSec) || 60));
  const now = Date.now();

  const items: SeedingAccountItem[] = orderedIds.map((accId) => {
    const acc = localVault.getById(accId);
    return {
      accountId: accId,
      accountNick: acc?.nick || accId,
      accountColor: acc?.color || '#38bdf8',
      status: 'pending',
      joinedChat: false,
      reactedEmoji: null,
      commentText: null,
      commentMsgId: null,
      error: null,
      doneAt: null,
      updatedAt: now,
    };
  });

  const inviteLinkClean = (input.inviteLink || '').trim() || null;
  if (inviteLinkClean && !extractInviteHash(inviteLinkClean)) {
    throw new Error(
      'Link mời nhóm riêng tư không đúng định dạng (phải là dạng https://t.me/+... hoặc https://t.me/joinchat/...).'
    );
  }

  const camp: SeedingCampaignDoc = {
    id: `seed_${now}_${crypto.randomBytes(3).toString('hex')}`,
    name:
      (input.name || '').trim() ||
      `Tương tác ${parsedLink.label} (${orderedIds.length} acc)`,
    status: input.autoStart !== false ? 'running' : 'paused',
    linkUrl: input.linkUrl.trim(),
    inviteLink: inviteLinkClean,
    parsedLink,
    accountIds: orderedIds,
    actionMode,
    reactionEmojis: reactionEmojis.length > 0 ? reactionEmojis : ['👍'],
    reactionStrategy: input.reactionStrategy || 'random',
    comments,
    commentStrategy: input.commentStrategy || 'unique_round_robin',
    autoJoin: input.autoJoin !== false,
    simulateTyping: input.simulateTyping !== false,
    delayMinSec,
    delayMaxSec,
    shuffleAccounts: input.shuffleAccounts !== false,
    items,
    activeAccountId: null,
    waitingUntil: null,
    waitingReason: null,
    lastEventText:
      input.autoStart !== false
        ? `Khởi chạy tương tác cho ${orderedIds.length} acc (giãn cách ${delayMinSec}–${delayMaxSec}s)...`
        : 'Đang tạm dừng.',
    createdAt: now,
    startedAt: input.autoStart !== false ? now : null,
    finishedAt: null,
    updatedAt: now,
  };

  storeData.campaigns.unshift(camp);
  if (storeData.campaigns.length > MAX_CAMPAIGNS_STORED) {
    storeData.campaigns = storeData.campaigns.slice(0, MAX_CAMPAIGNS_STORED);
  }
  scheduleSaveToDisk();

  if (camp.status === 'running') {
    startSeedingRunner(camp.id);
  }
  return camp;
}

export function controlSeedingCampaign(
  campaignId: string,
  action: 'pause' | 'resume' | 'stop' | 'delete'
): { ok: true; campaign?: SeedingCampaignDoc } {
  const idx = storeData.campaigns.findIndex((c) => c.id === campaignId);
  if (idx === -1) throw new Error('Không tìm thấy chiến dịch tương tác này.');
  const camp = storeData.campaigns[idx];

  if (action === 'delete') {
    cancelRunner(campaignId);
    storeData.campaigns.splice(idx, 1);
    scheduleSaveToDisk();
    return { ok: true };
  }

  if (action === 'pause') {
    cancelRunner(campaignId);
    if (camp.status === 'running') {
      camp.status = 'paused';
      camp.activeAccountId = null;
      camp.waitingUntil = null;
      camp.waitingReason = null;
      camp.lastEventText = 'Đã tạm dừng bởi người dùng.';
      camp.updatedAt = Date.now();
      scheduleSaveToDisk();
    }
    return { ok: true, campaign: camp };
  }

  if (action === 'stop') {
    cancelRunner(campaignId);
    camp.status = 'stopped';
    camp.activeAccountId = null;
    camp.waitingUntil = null;
    camp.waitingReason = null;
    camp.finishedAt = Date.now();
    camp.lastEventText = 'Đã hủy chiến dịch tương tác.';
    camp.updatedAt = Date.now();
    scheduleSaveToDisk();
    return { ok: true, campaign: camp };
  }

  if (camp.status === 'paused') {
    const hasPending = camp.items.some((i) => i.status === 'pending');
    if (!hasPending) {
      camp.status = 'completed';
      camp.finishedAt = Date.now();
      camp.updatedAt = Date.now();
      scheduleSaveToDisk();
      return { ok: true, campaign: camp };
    }
    camp.status = 'running';
    camp.startedAt = camp.startedAt || Date.now();
    camp.lastEventText = 'Đã tiếp tục chạy tương tác...';
    camp.updatedAt = Date.now();
    scheduleSaveToDisk();
    startSeedingRunner(camp.id);
  }
  return { ok: true, campaign: camp };
}

export function clearSeedingHistory(onlyFinished = true): { removed: number } {
  const before = storeData.campaigns.length;
  storeData.campaigns = storeData.campaigns.filter((c) => {
    if (c.status === 'running') return true;
    if (onlyFinished && c.status === 'paused') return true;
    return false;
  });
  scheduleSaveToDisk();
  return { removed: before - storeData.campaigns.length };
}

function cancelRunner(campaignId: string): void {
  const r = activeRunners.get(campaignId);
  if (r) {
    r.cancelled = true;
    r.wake();
    activeRunners.delete(campaignId);
  }
}

async function waitInterruptible(ms: number, runner: ActiveSeedingRunner): Promise<void> {
  if (ms <= 0 || runner.cancelled) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const prevWake = runner.wake;
    runner.wake = () => {
      prevWake();
      done();
    };
  });
}

function startSeedingRunner(campaignId: string): void {
  if (activeRunners.has(campaignId)) return;
  const runner: ActiveSeedingRunner = {
    cancelled: false,
    wake: () => undefined,
  };
  activeRunners.set(campaignId, runner);

  void (async () => {
    try {
      while (!runner.cancelled) {
        const camp = storeData.campaigns.find((c) => c.id === campaignId);
        if (!camp || camp.status !== 'running') break;

        const nextIdx = camp.items.findIndex((i) => i.status === 'pending');
        if (nextIdx === -1) {
          camp.status = 'completed';
          camp.activeAccountId = null;
          camp.waitingUntil = null;
          camp.waitingReason = null;
          camp.finishedAt = Date.now();
          const okCount = camp.items.filter((i) => i.status === 'done').length;
          const failCount = camp.items.filter((i) => i.status === 'failed').length;
          camp.lastEventText = `Hoàn tất: ${okCount}/${camp.items.length} acc tương tác thành công${failCount > 0 ? ` (${failCount} lỗi)` : ''}.`;
          camp.updatedAt = Date.now();
          scheduleSaveToDisk();
          break;
        }

        const item = camp.items[nextIdx];
        const emojiPool = camp.reactionEmojis.length > 0 ? camp.reactionEmojis : ['👍'];
        const chosenEmoji =
          camp.reactionStrategy === 'fixed'
            ? emojiPool[0]
            : camp.reactionStrategy === 'round_robin'
              ? emojiPool[nextIdx % emojiPool.length]
              : emojiPool[Math.floor(Math.random() * emojiPool.length)];

        const chosenComment =
          camp.comments.length > 0
            ? camp.commentStrategy === 'random'
              ? camp.comments[Math.floor(Math.random() * camp.comments.length)]
              : camp.comments[nextIdx % camp.comments.length]
            : '';

        camp.activeAccountId = item.accountId;
        camp.waitingUntil = null;
        camp.waitingReason = null;
        item.status = 'running';
        item.updatedAt = Date.now();
        camp.lastEventText = `Đang cho ${item.accountNick} thực hiện tương tác...`;
        camp.updatedAt = Date.now();
        scheduleSaveToDisk();

        try {
          const res = await executeSingleAccountSeeding(item.accountId, {
            parsedLink: camp.parsedLink,
            inviteLink: camp.inviteLink,
            actionMode: camp.actionMode,
            reactionEmoji: chosenEmoji,
            commentTemplate: chosenComment,
            autoJoin: camp.autoJoin,
            simulateTyping: camp.simulateTyping,
          });
          // Lock the auto-discovered latest post ID onto the campaign so every subsequent account targets the exact same post
          if (!camp.parsedLink.msgId && res.resolvedMsgId) {
            camp.parsedLink.msgId = res.resolvedMsgId;
            if (!camp.parsedLink.label.includes(`#${res.resolvedMsgId}`)) {
              camp.parsedLink.label = `${camp.parsedLink.label} (#${res.resolvedMsgId})`;
            }
          }
          item.status = 'done';
          item.joinedChat = res.joinedChat;
          item.reactedEmoji = res.reactedEmoji;
          item.commentText = res.commentText;
          item.commentMsgId = res.commentMsgId;
          item.error = null;
          item.doneAt = Date.now();
          item.updatedAt = Date.now();

          const summaryParts: string[] = [];
          if (res.joinedChat) summaryParts.push('đã vào nhóm/kênh');
          if (res.reactedEmoji) summaryParts.push(`thả ${res.reactedEmoji}`);
          if (res.commentText) summaryParts.push(`cmt "${res.commentText.slice(0, 40)}"`);
          camp.lastEventText = `${item.accountNick}: ${summaryParts.join(' · ') || 'hoàn tất'}.`;
        } catch (err) {
          item.status = 'failed';
          item.error = (err as Error)?.message || String(err);
          item.updatedAt = Date.now();
          camp.lastEventText = `${item.accountNick} lỗi: ${item.error}`;
        }

        camp.activeAccountId = null;
        camp.updatedAt = Date.now();
        scheduleSaveToDisk();

        const hasMore = camp.items.some((i) => i.status === 'pending');
        if (hasMore && !runner.cancelled && camp.status === 'running') {
          const waitSec = randomInt(camp.delayMinSec, camp.delayMaxSec);
          camp.waitingUntil = Date.now() + waitSec * 1000;
          camp.waitingReason = `Nghỉ giãn cách ${waitSec}s trước khi chuyển sang acc kế tiếp (chống spam/ban)`;
          camp.updatedAt = Date.now();
          scheduleSaveToDisk();
          await waitInterruptible(waitSec * 1000, runner);
          if (!runner.cancelled && camp.status === 'running') {
            camp.waitingUntil = null;
            camp.waitingReason = null;
          }
        }
      }
    } finally {
      activeRunners.delete(campaignId);
      scheduleSaveToDisk();
    }
  })();
}
