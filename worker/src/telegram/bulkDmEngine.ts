import fs from 'node:fs';
import path from 'node:path';
import { Api, utils } from 'teleproto';
import { env } from '../config/env';
import { localVault } from '../db/localStore';
import type {
  BulkDmAccountState,
  BulkDmCampaignDoc,
  BulkDmErrorCode,
  BulkDmMessageVariant,
  BulkDmRecipientItem,
  BulkDmSentRecord,
  MediaAttachment,
  PostPayload,
} from '../types';
import { accountManager } from './accountManager';
import { notifyManualOutgoingDm } from './autoReplyEngine';
import { getCrmStateSnapshot, upsertCrmCustomer } from './crmEngine';
import {
  entityHasPhoto,
  getCachedDialogMeta,
  setCachedDialogMeta,
} from './dialogSync';
import {
  normalizeTelegramError,
  sendTelegramPost,
  type TelegramSendError,
} from './messageSender';

interface BulkDmDiskData {
  campaigns: BulkDmCampaignDoc[];
  sentHistory: BulkDmSentRecord[];
}

interface ActiveRunner {
  cancelled: boolean;
  wake: () => void;
}

const dataFile = path.join(env.dataDir, 'bulk-dm-data.json');
const MAX_CAMPAIGNS_STORED = 80;
const MAX_SENT_HISTORY = 5000;

let storeData: BulkDmDiskData = {
  campaigns: [],
  sentHistory: [],
};

const activeRunners = new Map<string, ActiveRunner>();
let saveTimer: NodeJS.Timeout | null = null;

export function loadBulkDmFromDisk(): void {
  try {
    if (!fs.existsSync(dataFile)) return;
    const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8')) as Partial<BulkDmDiskData>;
    const campaigns = Array.isArray(parsed.campaigns) ? parsed.campaigns : [];
    const sentHistory = Array.isArray(parsed.sentHistory) ? parsed.sentHistory : [];

    let recovered = 0;
    for (const c of campaigns) {
      if (c.status === 'running') {
        c.status = 'paused';
        c.activeRecipientId = null;
        c.waitingUntil = null;
        c.waitingReason = null;
        c.lastEventText =
          'Tự tạm dừng an toàn sau khi Worker khởi động lại — bấm Tiếp tục để gửi nốt.';
        c.updatedAt = Date.now();
        recovered++;
      }
      for (const r of c.recipients || []) {
        if (r.status === 'sending') {
          r.status = 'pending';
        }
      }
    }

    storeData = {
      campaigns: campaigns.slice(0, MAX_CAMPAIGNS_STORED),
      sentHistory: sentHistory.slice(0, MAX_SENT_HISTORY),
    };
    console.log(
      `[BulkDM] Đã nạp ${storeData.campaigns.length} chiến dịch và ${storeData.sentHistory.length} lịch sử gửi từ ổ cứng${recovered > 0 ? ` (tạm dừng an toàn ${recovered} chiến dịch đang chạy)` : ''}.`
    );
    if (recovered > 0) scheduleSaveToDisk();
  } catch {
    storeData = { campaigns: [], sentHistory: [] };
  }
}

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

export function stopBulkDmEngine(): void {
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
      camp.activeRecipientId = null;
      camp.waitingUntil = null;
      camp.waitingReason = null;
      camp.lastEventText = 'Tạm dừng do Worker tắt.';
      camp.updatedAt = Date.now();
    }
  }
  activeRunners.clear();
  writeStoreToDisk();
}

export function getBulkDmStateSnapshot(): {
  campaigns: BulkDmCampaignDoc[];
  sentHistoryCount: number;
  runningCount: number;
} {
  let runningCount = 0;
  for (const c of storeData.campaigns) {
    if (c.status === 'running') runningCount++;
  }
  return {
    campaigns: storeData.campaigns,
    sentHistoryCount: storeData.sentHistory.length,
    runningCount,
  };
}

export function clearBulkDmHistory(params: {
  accountId?: string;
  onlyFinished?: boolean;
  clearSentRecords?: boolean;
}): { removedCampaigns: number; clearedSentRecords: number } {
  const before = storeData.campaigns.length;
  const targetAcc = params.accountId && params.accountId !== 'all' ? params.accountId : null;
  const onlyFinished = params.onlyFinished !== false;

  storeData.campaigns = storeData.campaigns.filter((c) => {
    if (c.status === 'running') return true;
    if (onlyFinished && c.status === 'paused') return true;
    if (targetAcc && c.ownerAccountId !== targetAcc) return true;
    return false;
  });

  let clearedSentRecords = 0;
  if (params.clearSentRecords) {
    const prevSent = storeData.sentHistory.length;
    if (targetAcc) {
      storeData.sentHistory = storeData.sentHistory.filter((s) => s.accountId !== targetAcc);
    } else {
      storeData.sentHistory = [];
    }
    clearedSentRecords = prevSent - storeData.sentHistory.length;
  }

  const removedCampaigns = before - storeData.campaigns.length;
  if (removedCampaigns > 0 || clearedSentRecords > 0) {
    scheduleSaveToDisk();
  }
  return { removedCampaigns, clearedSentRecords };
}

export interface CreateBulkDmInput {
  name?: string;
  mode: 'single' | 'multi';
  ownerAccountId: string;
  accountIds: string[];
  variants: BulkDmMessageVariant[];
  variantStrategy?: 'round_robin' | 'random';
  delayMinSec?: number;
  delayMaxSec?: number;
  maxPerAccount?: number;
  simulateTyping?: boolean;
  skipExistingInbox?: boolean;
  skipPreviouslySent?: boolean;
  skipBlacklist?: boolean;
  autoCrmTagIds?: string[];
  recipients: Array<{
    rawInput: string;
    username: string;
    customName?: string | null;
  }>;
  autoStart?: boolean;
}

export function createBulkDmCampaign(input: CreateBulkDmInput): {
  campaign: BulkDmCampaignDoc;
} {
  const accountIds = Array.from(
    new Set(
      (input.accountIds || [])
        .map((id) => String(id || '').trim())
        .filter((id) => Boolean(id && localVault.getById(id)))
    )
  );
  if (accountIds.length === 0) {
    throw new Error('Hãy chọn ít nhất 1 tài khoản Telegram hợp lệ để gửi.');
  }

  const variants: BulkDmMessageVariant[] = (input.variants || [])
    .map((v, idx) => ({
      id: String(v.id || `var_${idx + 1}`),
      label: String(v.label || `Mẫu ${idx + 1}`).trim().slice(0, 40),
      html: String(v.html || ''),
      attachments: Array.isArray(v.attachments)
        ? (v.attachments as MediaAttachment[]).slice(0, 10)
        : [],
      linkPreview: v.linkPreview !== false,
      silent: Boolean(v.silent),
      invertMedia: Boolean(v.invertMedia),
    }))
    .filter((v) => v.html.trim().length > 0 || v.attachments.length > 0);

  if (variants.length === 0) {
    throw new Error('Nội dung tin nhắn không được để trống (nhập chữ hoặc đính kèm ảnh/video).');
  }

  const now = Date.now();
  const seenUsernames = new Set<string>();
  const recipients: BulkDmRecipientItem[] = [];

  for (let i = 0; i < (input.recipients || []).length; i++) {
    const raw = input.recipients[i];
    const cleanUser = normalizeUsernameString(raw.username || raw.rawInput || '');
    if (!cleanUser) continue;
    const key = cleanUser.toLowerCase();
    if (seenUsernames.has(key)) continue;
    seenUsernames.add(key);

    recipients.push({
      id: `rcp_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      rawInput: String(raw.rawInput || `@${cleanUser}`).trim().slice(0, 200),
      normalizedTarget: `@${cleanUser}`,
      username: cleanUser,
      customName: raw.customName ? String(raw.customName).trim().slice(0, 80) : null,
      status: 'pending',
      errorCode: null,
      errorMessage: null,
      skipReason: null,
      sentAt: null,
      updatedAt: now,
    });
  }

  if (recipients.length === 0) {
    throw new Error('Danh sách không có @username hoặc link hợp lệ nào để gửi.');
  }

  const delayMin = Math.max(5, Math.min(600, Math.floor(Number(input.delayMinSec ?? 45))));
  const delayMax = Math.max(
    delayMin,
    Math.min(900, Math.floor(Number(input.delayMaxSec ?? 90)))
  );
  const maxPerAccount = Math.max(
    1,
    Math.min(200, Math.floor(Number(input.maxPerAccount ?? 30)))
  );

  const accountStates: Record<string, BulkDmAccountState> = {};
  for (const accId of accountIds) {
    accountStates[accId] = {
      accountId: accId,
      status: 'ready',
      sentCount: 0,
      failedCount: 0,
      floodWaitUntil: null,
      lastError: null,
    };
  }

  const mode = input.mode === 'multi' ? 'multi' : 'single';
  const ownerAccountId =
    mode === 'multi' ? '__multi__' : input.ownerAccountId || accountIds[0];
  const primaryNick = localVault.getById(accountIds[0])?.nick || accountIds[0];
  const defaultName =
    mode === 'multi'
      ? `Đa nick (${accountIds.length} nick) · ${recipients.length} khách`
      : `${primaryNick} · ${recipients.length} khách`;

  const campaign: BulkDmCampaignDoc = {
    id: `bdm_${now}_${Math.random().toString(36).slice(2, 6)}`,
    name: (input.name || '').trim().slice(0, 90) || defaultName,
    mode,
    ownerAccountId,
    accountIds,
    status: input.autoStart === false ? 'paused' : 'running',
    variants,
    variantStrategy: input.variantStrategy === 'random' ? 'random' : 'round_robin',
    delayMinSec: delayMin,
    delayMaxSec: delayMax,
    maxPerAccount,
    simulateTyping: input.simulateTyping !== false,
    skipExistingInbox: Boolean(input.skipExistingInbox),
    skipPreviouslySent: input.skipPreviouslySent !== false,
    skipBlacklist: input.skipBlacklist !== false,
    autoCrmTagIds: Array.isArray(input.autoCrmTagIds)
      ? Array.from(new Set(input.autoCrmTagIds.map((t) => String(t).trim()).filter(Boolean)))
      : [],
    recipients,
    accountStates,
    activeRecipientId: null,
    waitingUntil: null,
    waitingReason: null,
    lastEventText:
      input.autoStart === false ? 'Đã tạo chiến dịch ở trạng thái tạm dừng.' : 'Đang khởi chạy chiến dịch...',
    createdAt: now,
    startedAt: input.autoStart === false ? null : now,
    finishedAt: null,
    updatedAt: now,
  };

  storeData.campaigns.unshift(campaign);
  if (storeData.campaigns.length > MAX_CAMPAIGNS_STORED) {
    storeData.campaigns = storeData.campaigns.slice(0, MAX_CAMPAIGNS_STORED);
  }
  scheduleSaveToDisk();

  if (campaign.status === 'running') {
    void startCampaignRunner(campaign.id);
  }

  return { campaign };
}

export function controlBulkDmCampaign(params: {
  campaignId: string;
  action: 'start' | 'pause' | 'resume' | 'stop' | 'retry_failed' | 'delete';
  reassignAccountIds?: string[];
  recipientIds?: string[];
}): { campaign: BulkDmCampaignDoc | null; deleted?: boolean } {
  const idx = storeData.campaigns.findIndex((c) => c.id === params.campaignId);
  if (idx === -1) {
    throw new Error('Không tìm thấy chiến dịch gửi DM này.');
  }
  const campaign = storeData.campaigns[idx];
  const now = Date.now();

  if (params.action === 'delete') {
    cancelRunner(campaign.id);
    storeData.campaigns.splice(idx, 1);
    scheduleSaveToDisk();
    return { campaign: null, deleted: true };
  }

  if (params.action === 'pause') {
    cancelRunner(campaign.id);
    if (campaign.status === 'running') {
      campaign.status = 'paused';
      campaign.activeRecipientId = null;
      campaign.waitingUntil = null;
      campaign.waitingReason = null;
      campaign.lastEventText = 'Đã tạm dừng theo yêu cầu.';
      campaign.updatedAt = now;
      for (const r of campaign.recipients) {
        if (r.status === 'sending') r.status = 'pending';
      }
      scheduleSaveToDisk();
    }
    return { campaign };
  }

  if (params.action === 'stop') {
    cancelRunner(campaign.id);
    campaign.status = 'stopped';
    campaign.activeRecipientId = null;
    campaign.waitingUntil = null;
    campaign.waitingReason = null;
    campaign.finishedAt = now;
    campaign.lastEventText = 'Đã dừng hẳn chiến dịch.';
    campaign.updatedAt = now;
    for (const r of campaign.recipients) {
      if (r.status === 'sending') r.status = 'pending';
    }
    scheduleSaveToDisk();
    return { campaign };
  }

  if (params.action === 'retry_failed') {
    cancelRunner(campaign.id);
    const idFilter =
      Array.isArray(params.recipientIds) && params.recipientIds.length > 0
        ? new Set(params.recipientIds.map(String))
        : null;

    let resetCount = 0;
    for (const r of campaign.recipients) {
      if (r.status === 'failed' && (!idFilter || idFilter.has(r.id))) {
        r.status = 'pending';
        r.errorCode = null;
        r.errorMessage = null;
        r.updatedAt = now;
        resetCount++;
      } else if (r.status === 'sending') {
        r.status = 'pending';
      }
    }

    if (resetCount === 0 && !campaign.recipients.some((r) => r.status === 'pending')) {
      throw new Error('Không có mục thất bại nào để gửi lại.');
    }

    if (Array.isArray(params.reassignAccountIds) && params.reassignAccountIds.length > 0) {
      const validIds = Array.from(
        new Set(
          params.reassignAccountIds
            .map((id) => String(id).trim())
            .filter((id) => Boolean(id && localVault.getById(id)))
        )
      );
      if (validIds.length > 0) {
        campaign.accountIds = validIds;
        for (const accId of validIds) {
          campaign.accountStates[accId] = {
            accountId: accId,
            status: 'ready',
            sentCount: campaign.accountStates[accId]?.sentCount || 0,
            failedCount: campaign.accountStates[accId]?.failedCount || 0,
            floodWaitUntil: null,
            lastError: null,
          };
        }
      }
    } else {
      for (const accId of campaign.accountIds) {
        const st = campaign.accountStates[accId];
        if (st && (st.status === 'offline' || st.status === 'flood_wait')) {
          st.status = 'ready';
          st.floodWaitUntil = null;
          st.lastError = null;
        }
      }
    }

    campaign.status = 'running';
    campaign.finishedAt = null;
    campaign.waitingUntil = null;
    campaign.waitingReason = null;
    campaign.lastEventText = `Đang gửi lại ${resetCount} mục thất bại...`;
    campaign.updatedAt = now;
    scheduleSaveToDisk();
    void startCampaignRunner(campaign.id);
    return { campaign };
  }

  // start or resume
  if (Array.isArray(params.reassignAccountIds) && params.reassignAccountIds.length > 0) {
    const validIds = Array.from(
      new Set(
        params.reassignAccountIds
          .map((id) => String(id).trim())
          .filter((id) => Boolean(id && localVault.getById(id)))
      )
    );
    if (validIds.length > 0) {
      campaign.accountIds = validIds;
      for (const accId of validIds) {
        if (!campaign.accountStates[accId]) {
          campaign.accountStates[accId] = {
            accountId: accId,
            status: 'ready',
            sentCount: 0,
            failedCount: 0,
            floodWaitUntil: null,
            lastError: null,
          };
        } else {
          campaign.accountStates[accId].status = 'ready';
          campaign.accountStates[accId].floodWaitUntil = null;
          campaign.accountStates[accId].lastError = null;
        }
      }
    }
  } else {
    // Re-enable accounts that might have come back online or finished flood wait
    for (const accId of campaign.accountIds) {
      const st = campaign.accountStates[accId];
      if (!st) continue;
      if (st.status === 'offline') {
        st.status = 'ready';
        st.lastError = null;
      } else if (
        st.status === 'flood_wait' &&
        (!st.floodWaitUntil || st.floodWaitUntil <= now)
      ) {
        st.status = 'ready';
        st.floodWaitUntil = null;
        st.lastError = null;
      }
    }
  }

  if (!campaign.recipients.some((r) => r.status === 'pending')) {
    throw new Error('Chiến dịch này không còn dòng nào ở trạng thái Đang chờ.');
  }

  campaign.status = 'running';
  campaign.startedAt = campaign.startedAt || now;
  campaign.finishedAt = null;
  campaign.waitingUntil = null;
  campaign.waitingReason = null;
  campaign.lastEventText = 'Đang tiếp tục chiến dịch...';
  campaign.updatedAt = now;
  scheduleSaveToDisk();
  void startCampaignRunner(campaign.id);
  return { campaign };
}

function cancelRunner(campaignId: string): void {
  const runner = activeRunners.get(campaignId);
  if (runner) {
    runner.cancelled = true;
    runner.wake();
    activeRunners.delete(campaignId);
  }
}

function sleepInterruptible(runner: ActiveRunner, ms: number): Promise<boolean> {
  if (ms <= 0 || runner.cancelled) return Promise.resolve(!runner.cancelled);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      runner.wake = () => undefined;
      resolve(!runner.cancelled);
    };
    const timer = setTimeout(finish, ms);
    runner.wake = finish;
  });
}

async function startCampaignRunner(campaignId: string): Promise<void> {
  if (activeRunners.has(campaignId)) return;

  const runner: ActiveRunner = {
    cancelled: false,
    wake: () => undefined,
  };
  activeRunners.set(campaignId, runner);

  let accountCursor = 0;
  let variantCursor = 0;

  try {
    while (!runner.cancelled) {
      const campaign = storeData.campaigns.find((c) => c.id === campaignId);
      if (!campaign || campaign.status !== 'running') break;

      const nextRecipient = campaign.recipients.find((r) => r.status === 'pending');
      if (!nextRecipient) {
        campaign.status = 'completed';
        campaign.activeRecipientId = null;
        campaign.waitingUntil = null;
        campaign.waitingReason = null;
        campaign.finishedAt = Date.now();
        const stats = countStats(campaign);
        campaign.lastEventText = `Hoàn tất: ${stats.sent} thành công · ${stats.failed} thất bại · ${stats.skipped} bỏ qua.`;
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        break;
      }

      // 1. Pre-RPC dedupe checks (0 Telegram RPC calls!)
      const preSkip = checkPreRpcSkip(campaign, nextRecipient);
      if (preSkip) {
        nextRecipient.status = 'skipped';
        nextRecipient.skipReason = preSkip;
        nextRecipient.updatedAt = Date.now();
        campaign.lastEventText = `Bỏ qua ${nextRecipient.normalizedTarget}: ${preSkip}`;
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        const ok = await sleepInterruptible(runner, 150);
        if (!ok) break;
        continue;
      }

      // 2. Pick next eligible account (supports single nick OR multi-nick rotation)
      const pick = pickEligibleAccount(campaign, accountCursor);
      if (pick.kind === 'wait_flood') {
        const waitMs = Math.max(1000, pick.untilMs - Date.now());
        const waitSec = Math.ceil(waitMs / 1000);
        campaign.activeRecipientId = null;
        campaign.waitingUntil = pick.untilMs;
        campaign.waitingReason = `Chờ Telegram FloodWait (${waitSec}s)...`;
        campaign.lastEventText = `Tài khoản đang trong FloodWait ngắn — tự chờ ${waitSec}s rồi gửi tiếp.`;
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        const ok = await sleepInterruptible(runner, waitMs);
        if (!ok) break;
        continue;
      }

      if (pick.kind === 'none') {
        campaign.status = 'paused';
        campaign.activeRecipientId = null;
        campaign.waitingUntil = null;
        campaign.waitingReason = null;
        campaign.lastEventText = pick.reason;
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        break;
      }

      const accountId = pick.accountId;
      accountCursor = pick.nextCursor;
      const vaultAcc = localVault.getById(accountId);
      const accountNick = vaultAcc?.nick || accountId;
      const accountColor = vaultAcc?.color || '#0ea5e9';
      const accState = ensureAccountState(campaign, accountId);

      // 3. Mark recipient sending
      nextRecipient.status = 'sending';
      nextRecipient.sentAccountId = accountId;
      nextRecipient.sentAccountNick = accountNick;
      nextRecipient.sentAccountColor = accountColor;
      nextRecipient.updatedAt = Date.now();
      campaign.activeRecipientId = nextRecipient.id;
      campaign.waitingUntil = null;
      campaign.waitingReason = null;
      campaign.lastEventText = `[${accountNick}] Đang tìm và gửi tới ${nextRecipient.normalizedTarget}...`;
      campaign.updatedAt = Date.now();
      scheduleSaveToDisk();

      let usedHeavySend = false;
      let hitTelegramRpc = false;

      try {
        const client = accountManager.getClient(accountId);
        if (!client || !client.connected) {
          accState.status = 'offline';
          accState.lastError = `Tài khoản "${accountNick}" đang offline.`;
          nextRecipient.status = 'pending';
          nextRecipient.updatedAt = Date.now();
          scheduleSaveToDisk();
          continue;
        }

        // Resolve @username directly via Telegram RPC (only right before sending!)
        hitTelegramRpc = true;
        const resolved = await client.invoke(
          new Api.contacts.ResolveUsername({ username: nextRecipient.username })
        );
        const peerIdStr = resolved.peer ? utils.getPeerId(resolved.peer).toString() : '';
        const foundUser = (resolved.users || []).find(
          (u): u is Api.User =>
            u instanceof Api.User && utils.getPeerId(u).toString() === peerIdStr
        );
        const foundChat = (resolved.chats || []).find(
          (c): c is Api.Channel | Api.Chat =>
            (c instanceof Api.Channel || c instanceof Api.Chat) &&
            utils.getPeerId(c).toString() === peerIdStr
        );

        if (!foundUser) {
          if (foundChat) {
            markRecipientFailed(
              campaign,
              nextRecipient,
              accState,
              'NOT_A_USER',
              'Link này là nhóm hoặc kênh công khai, không phải tài khoản cá nhân để nhắn DM.'
            );
          } else {
            markRecipientFailed(
              campaign,
              nextRecipient,
              accState,
              'NOT_FOUND',
              `Không tìm thấy người dùng @${nextRecipient.username} trên Telegram.`
            );
          }
          scheduleSaveToDisk();
        } else if (foundUser.deleted) {
          markRecipientFailed(
            campaign,
            nextRecipient,
            accState,
            'USER_DEACTIVATED',
            'Tài khoản Telegram này đã bị xoá (Deleted Account).'
          );
          scheduleSaveToDisk();
        } else {
          const resolvedChatId = utils.getPeerId(foundUser).toString();
          const firstName = (foundUser.firstName || '').trim();
          const lastName = (foundUser.lastName || '').trim();
          const fullName =
            [firstName, lastName].filter(Boolean).join(' ').trim() ||
            nextRecipient.customName ||
            (foundUser.username ? `@${foundUser.username}` : `User ${resolvedChatId}`);
          const resolvedUsername = foundUser.username || nextRecipient.username;
          const hasPhoto = entityHasPhoto(foundUser);
          const convId = `${accountId}__${resolvedChatId}`;

          nextRecipient.resolvedChatId = resolvedChatId;
          nextRecipient.resolvedName = fullName;
          nextRecipient.resolvedUsername = resolvedUsername;
          nextRecipient.resolvedHasPhoto = hasPhoto;
          nextRecipient.convId = convId;

          // Post-resolve dedupe checks (Blacklist by convId & Existing Inbox chat)
          const postSkip = checkPostResolveSkip(campaign, accountId, resolvedChatId, convId);
          if (postSkip) {
            nextRecipient.status = 'skipped';
            nextRecipient.skipReason = postSkip;
            nextRecipient.updatedAt = Date.now();
            campaign.lastEventText = `Bỏ qua ${fullName} (@${resolvedUsername}): ${postSkip}`;
            campaign.updatedAt = Date.now();
            scheduleSaveToDisk();
          } else {
            // Optional natural typing indicator (2-4s)
            if (campaign.simulateTyping) {
              try {
                const inputPeer = await client.getInputEntity(foundUser);
                await client.invoke(
                  new Api.messages.SetTyping({
                    peer: inputPeer,
                    action: new Api.SendMessageTypingAction(),
                  })
                );
              } catch {
                // Ignore typing action failure
              }
              const typingMs = 2000 + Math.floor(Math.random() * 1800);
              const stillRunning = await sleepInterruptible(runner, typingMs);
              if (!stillRunning) {
                nextRecipient.status = 'pending';
                nextRecipient.updatedAt = Date.now();
                scheduleSaveToDisk();
                break;
              }
            }

            // Pick message variant
            const variantIdx =
              campaign.variantStrategy === 'random'
                ? Math.floor(Math.random() * campaign.variants.length)
                : variantCursor % campaign.variants.length;
            variantCursor++;
            const variant = campaign.variants[variantIdx] || campaign.variants[0];

            const renderedHtml = personalizeTelegramHtml(variant.html, {
              fullName,
              firstName: firstName || fullName.split(/\s+/)[0] || fullName,
              username: resolvedUsername,
            });

            notifyManualOutgoingDm(accountId, resolvedChatId);
            const postPayload: PostPayload = {
              html: renderedHtml,
              attachments: variant.attachments || [],
              linkPreview: variant.linkPreview !== false,
              silent: Boolean(variant.silent),
              invertMedia: Boolean(variant.invertMedia),
            };

            const sendRes = await sendTelegramPost(accountId, resolvedChatId, postPayload, {
              chatMeta: {
                chatTitle: fullName,
                chatUsername: resolvedUsername,
                chatType: 'private',
                category: 'dm',
                hasPhoto,
                archived: false,
              },
            });

            usedHeavySend = true;
            const sentAt = Date.now();
            const newestMsgId =
              sendRes.messageIds[sendRes.messageIds.length - 1] ?? undefined;

            setCachedDialogMeta(
              accountId,
              resolvedChatId,
              {
                archived: false,
                hasPhoto,
                lastMessageOut: true,
                ...(newestMsgId ? { lastMessageId: newestMsgId } : {}),
              },
              true
            );

            nextRecipient.status = 'sent';
            nextRecipient.variantIndex = variantIdx;
            nextRecipient.messageIds = sendRes.messageIds;
            nextRecipient.sentAt = sentAt;
            nextRecipient.errorCode = null;
            nextRecipient.errorMessage = null;
            nextRecipient.updatedAt = sentAt;

            accState.sentCount += 1;
            accState.lastError = null;
            if (
              campaign.mode === 'multi' &&
              campaign.maxPerAccount > 0 &&
              accState.sentCount >= campaign.maxPerAccount
            ) {
              accState.status = 'capped';
            }

            // Record sent history for future dedupe
            storeData.sentHistory.unshift({
              targetKey: resolvedUsername.toLowerCase(),
              username: resolvedUsername,
              chatId: resolvedChatId,
              accountId,
              campaignId: campaign.id,
              sentAt,
            });
            if (storeData.sentHistory.length > MAX_SENT_HISTORY) {
              storeData.sentHistory = storeData.sentHistory.slice(0, MAX_SENT_HISTORY);
            }

            // Auto-apply selected CRM tags without clobbering existing tags/phone/address/note
            if (campaign.autoCrmTagIds.length > 0) {
              try {
                const crmSnap = getCrmStateSnapshot();
                const existingCust = crmSnap.customers[convId];
                const mergedTags = Array.from(
                  new Set([...(existingCust?.tags || []), ...campaign.autoCrmTagIds])
                );
                upsertCrmCustomer({
                  convId,
                  accountId,
                  chatId: resolvedChatId,
                  chatTitle: fullName,
                  chatUsername: resolvedUsername,
                  chatType: 'private',
                  tags: mergedTags,
                });
              } catch {
                // Non-fatal CRM tag merge failure
              }
            }

            campaign.lastEventText = `[${accountNick}] Đã gửi thành công tới ${fullName} (@${resolvedUsername}).`;
            campaign.updatedAt = sentAt;
            scheduleSaveToDisk();
            console.log(
              `[BulkDM][${accountNick}] Đã gửi DM tới ${fullName} (@${resolvedUsername}) [${campaign.id}]`
            );
          }
        }
      } catch (err) {
        const normalized = normalizeTelegramError(accountId, err);
        const tgErr: TelegramSendError = normalized.telegramError || {
          code: 'UNKNOWN',
          message: normalized.message || String(err),
        };

        if (tgErr.code === 'PEER_FLOOD') {
          accState.status = 'peer_flood';
          accState.lastError = tgErr.message;

          // If another account in this campaign is still healthy, return recipient to pending so it seamlessly fails over!
          const fallback = pickEligibleAccount(campaign, accountCursor);
          if (fallback.kind !== 'none') {
            nextRecipient.status = 'pending';
            nextRecipient.updatedAt = Date.now();
            campaign.lastEventText = `[${accountNick}] Gặp PEER_FLOOD — tự khóa nick này và chuyển sang nick khác.`;
            campaign.updatedAt = Date.now();
            scheduleSaveToDisk();
            continue;
          }

          markRecipientFailed(campaign, nextRecipient, accState, 'PEER_FLOOD', tgErr.message);
          campaign.status = 'paused';
          campaign.activeRecipientId = null;
          campaign.waitingUntil = null;
          campaign.waitingReason = null;
          campaign.lastEventText = `[${accountNick}] Gặp PEER_FLOOD — chiến dịch tự tạm dừng để bảo vệ tài khoản.`;
          campaign.updatedAt = Date.now();
          scheduleSaveToDisk();
          break;
        }

        if (tgErr.code === 'FLOOD_WAIT') {
          const waitSec = Math.max(5, Number(tgErr.waitSeconds || 60));
          accState.floodWaitUntil = Date.now() + (waitSec + 2) * 1000;
          accState.lastError = tgErr.message;

          if (waitSec <= 60) {
            accState.status = 'flood_wait';
            nextRecipient.status = 'pending';
            nextRecipient.updatedAt = Date.now();
            campaign.lastEventText = `[${accountNick}] FloodWait ${waitSec}s — đang chờ tự động rồi gửi tiếp.`;
            campaign.updatedAt = Date.now();
            scheduleSaveToDisk();
            continue;
          }

          // Long FloodWait (> 60s): switch to another nick if available, otherwise pause cleanly
          accState.status = 'flood_wait';
          const fallback = pickEligibleAccount(campaign, accountCursor);
          if (fallback.kind === 'ready') {
            nextRecipient.status = 'pending';
            nextRecipient.updatedAt = Date.now();
            campaign.lastEventText = `[${accountNick}] FloodWait dài (${waitSec}s) — tự chuyển sang nick khác.`;
            campaign.updatedAt = Date.now();
            scheduleSaveToDisk();
            continue;
          }

          nextRecipient.status = 'pending';
          nextRecipient.updatedAt = Date.now();
          campaign.status = 'paused';
          campaign.activeRecipientId = null;
          campaign.waitingUntil = null;
          campaign.waitingReason = null;
          campaign.lastEventText = `[${accountNick}] Telegram yêu cầu FloodWait ${waitSec}s — tự tạm dừng chiến dịch.`;
          campaign.updatedAt = Date.now();
          scheduleSaveToDisk();
          break;
        }

        const mappedCode = mapErrorCode(tgErr.code);
        markRecipientFailed(campaign, nextRecipient, accState, mappedCode, tgErr.message);
        scheduleSaveToDisk();
      }

      // 4. Natural delay before next pending recipient
      const hasMorePending = campaign.recipients.some((r) => r.status === 'pending');
      campaign.activeRecipientId = null;

      if (!hasMorePending) {
        continue;
      }

      if (usedHeavySend) {
        const lo = Math.max(5, Math.min(campaign.delayMinSec, campaign.delayMaxSec));
        const hi = Math.max(lo, campaign.delayMaxSec);
        const waitSec = Math.floor(lo + Math.random() * (hi - lo + 1));
        campaign.waitingUntil = Date.now() + waitSec * 1000;
        campaign.waitingReason = `Giãn cách chống spam (${waitSec}s) trước khách tiếp theo`;
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        const ok = await sleepInterruptible(runner, waitSec * 1000);
        if (!ok) break;
      } else if (hitTelegramRpc) {
        // Gentle cooldown after resolve-only / failed lookup so ResolveUsername never hits FloodWait
        const coolSec = 3 + Math.floor(Math.random() * 4);
        campaign.waitingUntil = Date.now() + coolSec * 1000;
        campaign.waitingReason = `Nghỉ ngắn ${coolSec}s sau khi kiểm tra username`;
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        const ok = await sleepInterruptible(runner, coolSec * 1000);
        if (!ok) break;
      }
    }
  } finally {
    activeRunners.delete(campaignId);
  }
}

function checkPreRpcSkip(
  campaign: BulkDmCampaignDoc,
  recipient: BulkDmRecipientItem
): string | null {
  const key = recipient.username.toLowerCase();

  if (campaign.skipPreviouslySent) {
    const prev = storeData.sentHistory.find((rec) => rec.targetKey === key);
    if (prev) {
      const nick = localVault.getById(prev.accountId)?.nick || prev.accountId;
      return `Đã từng gửi DM trước đó (bởi ${nick})`;
    }
  }

  if (campaign.skipBlacklist) {
    const crm = getCrmStateSnapshot();
    const blacklisted = Object.values(crm.customers).find(
      (c) =>
        c.chatUsername &&
        c.chatUsername.replace(/^@+/, '').toLowerCase() === key &&
        c.tags.includes('blacklist')
    );
    if (blacklisted) {
      return 'Khách thuộc nhãn CRM Bom hàng (Blacklist)';
    }
  }

  return null;
}

function checkPostResolveSkip(
  campaign: BulkDmCampaignDoc,
  accountId: string,
  resolvedChatId: string,
  convId: string
): string | null {
  if (campaign.skipBlacklist) {
    const crm = getCrmStateSnapshot();
    const cust = crm.customers[convId];
    if (cust && cust.tags.includes('blacklist')) {
      return 'Khách thuộc nhãn CRM Bom hàng (Blacklist)';
    }
  }

  if (campaign.skipExistingInbox) {
    const existingMeta = getCachedDialogMeta(accountId, resolvedChatId);
    if (existingMeta) {
      return 'Đã có lịch sử hội thoại trong Hộp thư của nick này';
    }
  }

  return null;
}

function ensureAccountState(
  campaign: BulkDmCampaignDoc,
  accountId: string
): BulkDmAccountState {
  if (!campaign.accountStates[accountId]) {
    campaign.accountStates[accountId] = {
      accountId,
      status: 'ready',
      sentCount: 0,
      failedCount: 0,
      floodWaitUntil: null,
      lastError: null,
    };
  }
  return campaign.accountStates[accountId];
}

function pickEligibleAccount(
  campaign: BulkDmCampaignDoc,
  startCursor: number
):
  | { kind: 'ready'; accountId: string; nextCursor: number }
  | { kind: 'wait_flood'; untilMs: number }
  | { kind: 'none'; reason: string } {
  const ids = campaign.accountIds || [];
  if (ids.length === 0) {
    return { kind: 'none', reason: 'Chiến dịch chưa chọn tài khoản gửi nào.' };
  }

  const now = Date.now();
  let soonestShortFlood: number | null = null;
  let peerFloodCount = 0;
  let cappedCount = 0;
  let offlineCount = 0;
  let longFloodCount = 0;

  for (let offset = 0; offset < ids.length; offset++) {
    const idx = (startCursor + offset) % ids.length;
    const accId = ids[idx];
    const st = ensureAccountState(campaign, accId);

    if (st.status === 'peer_flood') {
      peerFloodCount++;
      continue;
    }
    if (st.status === 'capped') {
      cappedCount++;
      continue;
    }

    const client = accountManager.getClient(accId);
    if (!client || !client.connected) {
      st.status = 'offline';
      offlineCount++;
      continue;
    } else if (st.status === 'offline') {
      st.status = 'ready';
    }

    if (st.status === 'flood_wait') {
      if (!st.floodWaitUntil || st.floodWaitUntil <= now) {
        st.status = 'ready';
        st.floodWaitUntil = null;
      } else {
        const remainSec = Math.ceil((st.floodWaitUntil - now) / 1000);
        if (remainSec <= 65) {
          if (soonestShortFlood === null || st.floodWaitUntil < soonestShortFlood) {
            soonestShortFlood = st.floodWaitUntil;
          }
        } else {
          longFloodCount++;
        }
        continue;
      }
    }

    return {
      kind: 'ready',
      accountId: accId,
      nextCursor: (idx + 1) % ids.length,
    };
  }

  if (soonestShortFlood !== null) {
    return { kind: 'wait_flood', untilMs: soonestShortFlood };
  }

  if (peerFloodCount === ids.length) {
    return {
      kind: 'none',
      reason: 'Tất cả nick đã chọn đều gặp PEER_FLOOD — tự tạm dừng để bảo vệ tài khoản.',
    };
  }
  if (cappedCount === ids.length) {
    return {
      kind: 'none',
      reason: `Tất cả nick đã chạm giới hạn ${campaign.maxPerAccount} tin/nick — tự tạm dừng an toàn.`,
    };
  }
  if (offlineCount === ids.length) {
    return {
      kind: 'none',
      reason: 'Tài khoản gửi hiện đang offline — hãy kết nối lại rồi bấm Tiếp tục.',
    };
  }
  if (longFloodCount > 0) {
    return {
      kind: 'none',
      reason: 'Các nick đang trong thời gian chờ FloodWait dài — hãy đợi hết giờ rồi bấm Tiếp tục.',
    };
  }

  return {
    kind: 'none',
    reason: 'Không còn tài khoản sẵn sàng để gửi tiếp — đã tạm dừng chiến dịch.',
  };
}

function markRecipientFailed(
  campaign: BulkDmCampaignDoc,
  recipient: BulkDmRecipientItem,
  accState: BulkDmAccountState,
  errorCode: BulkDmErrorCode,
  errorMessage: string
): void {
  const now = Date.now();
  recipient.status = 'failed';
  recipient.errorCode = errorCode;
  recipient.errorMessage = errorMessage;
  recipient.updatedAt = now;
  accState.failedCount += 1;
  campaign.lastEventText = `Thất bại ${recipient.normalizedTarget}: ${errorMessage}`;
  campaign.updatedAt = now;
}

function mapErrorCode(code: TelegramSendError['code']): BulkDmErrorCode {
  switch (code) {
    case 'PEER_FLOOD':
    case 'FLOOD_WAIT':
    case 'PRIVACY_RESTRICTED':
    case 'PAYMENT_REQUIRED':
    case 'NOT_FOUND':
    case 'USER_DEACTIVATED':
    case 'FORBIDDEN':
    case 'VALIDATION':
      return code;
    default:
      return 'UNKNOWN';
  }
}

function countStats(campaign: BulkDmCampaignDoc): {
  sent: number;
  failed: number;
  skipped: number;
  pending: number;
} {
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let pending = 0;
  for (const r of campaign.recipients) {
    if (r.status === 'sent') sent++;
    else if (r.status === 'failed') failed++;
    else if (r.status === 'skipped') skipped++;
    else pending++;
  }
  return { sent, failed, skipped, pending };
}

export function normalizeUsernameString(raw: string): string | null {
  let s = String(raw || '').trim();
  if (!s) return null;

  // Strip surrounding angle brackets or quotes
  s = s.replace(/^[<("'`]+|[>)"'`.,;:!?]+$/g, '').trim();

  // Handle t.me / telegram.me / telegram.dog URLs
  const urlMatch = s.match(
    /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\/([^/?#\s]+)/i
  );
  if (urlMatch) {
    const seg = urlMatch[1];
    // Reject invite links (+hash, joinchat) and phone links (+84...)
    if (!seg || seg.startsWith('+') || seg.toLowerCase() === 'joinchat' || seg === 'c') {
      return null;
    }
    s = seg;
  }

  s = s.replace(/^@+/, '').trim();
  // Telegram username rules: 4..32 chars (older/Fragment NFT usernames can be 4 chars), alphanumeric + underscore
  if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(s)) {
    return null;
  }
  return s;
}

/**
 * HTML-safe personalization & spin-text:
 * Preserves all Telegram HTML tags (<b>, <i>, <a href="...">, <tg-spoiler>, <blockquote>, etc.)
 * while replacing {ten}, {ho_ten}, {ten_ngan}, {username} and {A|B|C} inside text nodes only.
 */
function personalizeTelegramHtml(
  html: string,
  vars: { fullName: string; firstName: string; username: string }
): string {
  const safeFull = escapeHtmlText(vars.fullName || 'bạn');
  const safeFirst = escapeHtmlText(vars.firstName || vars.fullName || 'bạn');
  const safeUser = escapeHtmlText(vars.username ? `@${vars.username.replace(/^@+/, '')}` : '');

  const parts = String(html || '').split(/(<[^>]+>)/g);
  return parts
    .map((part, idx) => {
      // Odd segments are HTML tags -> leave completely intact
      if (idx % 2 === 1) return part;

      const withSpin = part.replace(/\{([^{}|]+\|[^{}]+)\}/g, (_match, group: string) => {
        const options = group
          .split('|')
          .map((o) => o.trim())
          .filter(Boolean);
        if (options.length === 0) return '';
        return options[Math.floor(Math.random() * options.length)];
      });

      return withSpin
        .replace(/\{ten\}/gi, safeFull)
        .replace(/\{ho_ten\}/gi, safeFull)
        .replace(/\{ten_ngan\}/gi, safeFirst)
        .replace(/\{username\}/gi, safeUser);
    })
    .join('');
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
