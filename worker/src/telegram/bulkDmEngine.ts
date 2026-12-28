import fs from 'node:fs';
import path from 'node:path';
import { Api, utils, type TelegramClient } from 'teleproto';
import { sendingAs } from '../autoReply/sentBy';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { localVault } from '../db/localStore';
import { createReplyBook } from '../outreach/bulkReplies';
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
import { addCrmTags, getCrmStateSnapshot, isBlacklisted } from './crmEngine';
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
import { expandSpin } from '../utils/spintax';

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

const DAY = 24 * 3600_000;
const MAX_AHEAD = 60 * DAY;
/** Điện thoại tắt quá chừng này sau giờ hẹn thì hỏi lại chủ, không tự gửi muộn */
const MAX_LATE = 2 * 3600_000;
/** Tới giờ mà nick chưa nối lại kịp thì chờ thêm chừng này */
const MAX_WAIT_NICK = 10 * 60_000;
export const bulkTiming = { clock: 5_000 };

const replies = createReplyBook(
  (add) => {
    for (const c of storeData.campaigns) {
      for (const r of c.recipients || []) {
        if (r.status !== 'sent' || !r.sentAccountId || !r.resolvedChatId) continue;
        add('telegram', r.sentAccountId, r.resolvedChatId, r.sentAt || 0, r);
      }
    }
  },
  () => scheduleSaveToDisk()
);

function notify(c: BulkDmCampaignDoc, title: string): void {
  void dispatchPushNotification({
    title,
    body: `${c.name}: ${c.lastEventText}`,
    fcmTag: `bulk_${c.id}`,
    conversationId: '',
    accountId: c.accountIds[0],
    accountNick: localVault.getById(c.accountIds[0])?.nick || '',
    url: `/outreach?run=${encodeURIComponent(c.id)}`,
  }).catch((err) => console.warn('[BulkDM] Lỗi gửi thông báo:', (err as Error).message));
}

let clock: NodeJS.Timeout | null = null;
/** Đợt nào tới giờ hẹn thì bắt đầu gửi */
function checkSchedule(): void {
  const now = Date.now();
  for (const c of storeData.campaigns) {
    if (c.status !== 'scheduled' || now < (c.startAt || 0)) continue;
    const late = now - (c.startAt || 0);
    const ready = c.accountIds.some((id) => accountManager.getClient(id)?.connected);
    if (!ready && late < MAX_WAIT_NICK) continue;
    c.startAt = null;
    c.updatedAt = now;
    if (late > MAX_LATE) {
      c.status = 'paused';
      c.lastEventText = 'Tới giờ hẹn thì điện thoại đang tắt. Bấm Gửi tiếp để gửi luôn.';
      notify(c, 'Đợt nhắn chưa gửi đúng giờ');
    } else {
      c.status = 'running';
      c.startedAt = now;
      c.lastEventText = 'Tới giờ hẹn, đang bắt đầu gửi';
      void startCampaignRunner(c.id);
    }
    scheduleSaveToDisk();
  }
}
const startClock = (): void => void (clock ??= setInterval(checkSchedule, bulkTiming.clock));

const BAD_CUSTOMER = 'Khách có nhãn Bom hàng';
const activeRunners = new Map<string, ActiveRunner>();
let saveTimer: NodeJS.Timeout | null = null;

export function loadBulkDmFromDisk(): void {
  startClock();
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
          'Điện thoại vừa khởi động lại nên đợt này tạm dừng. Bấm Gửi tiếp để gửi nốt.';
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
  if (clock) clearInterval(clock);
  clock = null;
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
      camp.lastEventText = 'Điện thoại vừa tắt nên đợt này tạm dừng. Bấm Gửi tiếp để gửi nốt.';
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
  /** Bản 2: gửi theo cuộc trò chuyện, hẹn giờ, gửi thử, đếm khách trả lời */
  version: number;
} {
  let runningCount = 0;
  for (const c of storeData.campaigns) {
    if (c.status === 'running') runningCount++;
  }
  return {
    campaigns: storeData.campaigns,
    sentHistoryCount: storeData.sentHistory.length,
    runningCount,
    version: 2,
  };
}

/** Ai đã được nhắn hàng loạt và nhắn lúc nào, theo @tên và theo mã người */
export function getBulkDmSentTimes(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of storeData.sentHistory) {
    for (const key of [s.targetKey, s.chatId]) {
      if (key) out[key] = Math.max(out[key] || 0, s.sentAt);
    }
  }
  return out;
}

/** Gửi vào Tin đã lưu của chính nick đó để xem trước, không tính vào đợt nào */
export async function testBulkDm(input: {
  accountId: string;
  variant: BulkDmMessageVariant;
  name: string;
  username: string;
}): Promise<{ ok: true }> {
  const { accountId, variant: v } = input;
  const self = accountManager.getRuntime(accountId).telegramUserId;
  if (!self) throw new Error('Nick này chưa kết nối, hãy bật nick rồi thử lại');
  const fullName = input.name.trim() || 'bạn';
  await sendTelegramPost(accountId, self, {
    html: personalizeTelegramHtml(String(v.html || ''), {
      fullName,
      firstName: fullName.split(/\s+/)[0],
      username: input.username,
    }),
    attachments: Array.isArray(v.attachments) ? v.attachments.slice(0, 10) : [],
    linkPreview: v.linkPreview !== false,
    silent: Boolean(v.silent),
    invertMedia: Boolean(v.invertMedia),
  });
  return { ok: true };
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
    if (c.status === 'running' || c.status === 'scheduled') return true;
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
  replies.stale();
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
    /** Khách chọn từ hồ sơ hoặc cuộc trò chuyện */
    accountId?: string;
    chatId?: string;
  }>;
  autoStart?: boolean;
  startAt?: number;
  capEach?: boolean;
  skipDays?: number;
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
    const boundChat = /^\d{1,20}$/.test(String(raw.chatId || '')) ? String(raw.chatId) : '';
    const boundTo = boundChat && accountIds.includes(String(raw.accountId || '')) ? String(raw.accountId) : '';
    if (boundChat && !boundTo) continue;
    const cleanUser = normalizeUsernameString(raw.username || (boundTo ? '' : raw.rawInput) || '') || '';
    if (!cleanUser && !boundTo) continue;
    // Cùng một khách có thể vào hai lần: một lần theo @tên, một lần theo cuộc trò chuyện
    const keys = [cleanUser.toLowerCase(), boundChat].filter(Boolean);
    if (keys.some((key) => seenUsernames.has(key))) continue;
    keys.forEach((key) => seenUsernames.add(key));

    recipients.push({
      id: `rcp_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      rawInput: String(raw.rawInput || (cleanUser ? `@${cleanUser}` : boundChat)).trim().slice(0, 200),
      normalizedTarget: cleanUser
        ? `@${cleanUser}`
        : String(raw.customName || '').trim().slice(0, 80) || 'Khách',
      ...(boundTo ? { boundAccountId: boundTo, boundChatId: boundChat } : {}),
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
    input.capEach ? 0 : 1,
    Math.min(200, Math.floor(Number(input.maxPerAccount ?? 30)))
  );
  const startAt = Number(input.startAt) > now + 5_000 ? Number(input.startAt) : null;
  if (startAt && startAt > now + MAX_AHEAD) throw new Error('Chỉ hẹn được trong 60 ngày tới');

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
      ? `${accountIds.length} nick, ${recipients.length} khách`
      : `${primaryNick}, ${recipients.length} khách`;

  const campaign: BulkDmCampaignDoc = {
    id: `bdm_${now}_${Math.random().toString(36).slice(2, 6)}`,
    name: (input.name || '').trim().slice(0, 90) || defaultName,
    mode,
    ownerAccountId,
    accountIds,
    status: startAt ? 'scheduled' : input.autoStart === false ? 'paused' : 'running',
    startAt,
    capEach: Boolean(input.capEach),
    skipDays: Math.max(0, Math.floor(Number(input.skipDays) || 0)),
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
      input.autoStart === false ? 'Đợt này đang tạm dừng' : startAt ? 'Chờ tới giờ hẹn' : 'Đang bắt đầu gửi',
    createdAt: now,
    startedAt: input.autoStart === false || startAt ? null : now,
    finishedAt: null,
    updatedAt: now,
  };

  storeData.campaigns.unshift(campaign);
  if (storeData.campaigns.length > MAX_CAMPAIGNS_STORED) {
    storeData.campaigns = storeData.campaigns.slice(0, MAX_CAMPAIGNS_STORED);
  }
  replies.stale();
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
    replies.stale();
    scheduleSaveToDisk();
    return { campaign: null, deleted: true };
  }

  if (params.action === 'pause') {
    cancelRunner(campaign.id);
    if (campaign.status === 'running' || campaign.status === 'scheduled') {
      campaign.status = 'paused';
      campaign.activeRecipientId = null;
      campaign.waitingUntil = null;
      campaign.waitingReason = null;
      campaign.lastEventText = 'Bạn đã tạm dừng đợt này';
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
    campaign.lastEventText = 'Đợt này đã dừng hẳn';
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

    for (const st of Object.values(campaign.accountStates)) {
      st.roundFrom = st.sentCount;
      if (st.status === 'capped') st.status = 'ready';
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

  // Còn trong giờ hẹn mà bấm gửi tiếp thì chờ tới giờ, bấm Gửi luôn (start) thì gửi ngay
  if (params.action === 'resume' && (campaign.startAt || 0) > now) {
    campaign.status = 'scheduled';
    campaign.lastEventText = 'Chờ tới giờ hẹn';
    campaign.updatedAt = now;
    scheduleSaveToDisk();
    return { campaign };
  }
  campaign.startAt = null;
  // Gửi đủ một lượt rồi thì đếm lại từ đầu
  for (const st of Object.values(campaign.accountStates)) {
    st.roundFrom = st.sentCount;
    // Nick từng bị Telegram hạn chế thì chủ bấm gửi tiếp là muốn thử lại
    if (st.status === 'capped' || st.status === 'peer_flood') st.status = 'ready';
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
    throw new Error('Đợt này không còn ai chờ gửi.');
  }

  campaign.status = 'running';
  campaign.startedAt = campaign.startedAt || now;
  campaign.finishedAt = null;
  campaign.waitingUntil = null;
  campaign.waitingReason = null;
  campaign.lastEventText = 'Đang gửi tiếp';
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
  /** Lượt vừa gửi bằng nick nào, để khách của các nick được gửi xen kẽ */
  let lastBound: string | null = null;
  // Dừng rồi gửi tiếp thì vẫn chia đều các mẫu
  let variantCursor = countStats(
    storeData.campaigns.find((c) => c.id === campaignId) || { recipients: [] }
  ).sent;

  try {
    while (!runner.cancelled) {
      const campaign = storeData.campaigns.find((c) => c.id === campaignId);
      if (!campaign || campaign.status !== 'running') break;

      const turn = pickTurn(campaign, accountCursor, lastBound);
      if (!turn) {
        campaign.status = 'completed';
        campaign.activeRecipientId = null;
        campaign.waitingUntil = null;
        campaign.waitingReason = null;
        campaign.finishedAt = Date.now();
        const stats = countStats(campaign);
        campaign.lastEventText = `Đã gửi ${stats.sent}, lỗi ${stats.failed}, bỏ qua ${stats.skipped}`;
        notify(campaign, 'Đã nhắn hàng loạt xong');
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        break;
      }

      const { recipient: nextRecipient, pick } = turn;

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
      if (pick.kind === 'wait_flood') {
        const waitMs = Math.max(1000, pick.untilMs - Date.now());
        const waitSec = Math.ceil(waitMs / 1000);
        campaign.activeRecipientId = null;
        campaign.waitingUntil = pick.untilMs;
        campaign.waitingReason = 'Telegram bắt chờ một chút';
        campaign.lastEventText = `Telegram bắt chờ ${waitSec} giây, sau đó tự gửi tiếp`;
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
        notify(campaign, 'Đợt nhắn đang tạm dừng');
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        break;
      }

      const accountId = pick.accountId;
      if (!nextRecipient.boundAccountId) accountCursor = pick.nextCursor;
      lastBound = nextRecipient.boundAccountId || '';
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
      campaign.lastEventText = `${accountNick} đang gửi cho ${nextRecipient.customName || nextRecipient.normalizedTarget}`;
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

        // Tìm người ngay trước khi gửi. Khách có sẵn cuộc trò chuyện thì khỏi hỏi theo @tên
        hitTelegramRpc = true;
        const { foundUser, foundChat } = nextRecipient.boundChatId
          ? await findBound(client, nextRecipient.boundChatId)
          : await findByUsername(client, nextRecipient.username);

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
              nextRecipient.username
                ? `Không tìm thấy người dùng @${nextRecipient.username} trên Telegram.`
                : 'Nick này không còn cuộc trò chuyện với khách.'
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
          const postSkip = checkPostResolveSkip(campaign, nextRecipient, convId);
          if (postSkip) {
            nextRecipient.status = 'skipped';
            nextRecipient.skipReason = postSkip;
            nextRecipient.updatedAt = Date.now();
            campaign.lastEventText = `Bỏ qua ${fullName}: ${postSkip}`;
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

            const sendRes = await sendingAs('greet', () =>
              sendTelegramPost(accountId, resolvedChatId, postPayload, {
                chatMeta: {
                  chatTitle: fullName,
                  chatUsername: resolvedUsername,
                  chatType: 'private',
                  category: 'dm',
                  hasPhoto,
                  archived: false,
                },
              })
            );

            usedHeavySend = true;
            const sentAt = Date.now();
            const newestMsgId =
              sendRes.messageIds[sendRes.messageIds.length - 1] ?? undefined;

            setCachedDialogMeta(
              accountId,
              resolvedChatId,
              {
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
            replies.stale();

            accState.sentCount += 1;
            accState.lastError = null;
            if (
              (campaign.mode === 'multi' || campaign.capEach) &&
              campaign.maxPerAccount > 0 &&
              accState.sentCount - (accState.roundFrom || 0) >= campaign.maxPerAccount
            ) {
              accState.status = 'capped';
            }

            // Record sent history for future dedupe
            storeData.sentHistory.unshift({
              targetKey: resolvedUsername ? resolvedUsername.toLowerCase() : `id:${resolvedChatId}`,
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
                addCrmTags(
                  {
                    convId,
                    accountId,
                    chatId: resolvedChatId,
                    chatTitle: fullName,
                    chatUsername: resolvedUsername || null,
                  },
                  campaign.autoCrmTagIds
                );
              } catch {
                // Non-fatal CRM tag merge failure
              }
            }

            campaign.lastEventText = `${accountNick} vừa gửi cho ${fullName}`;
            campaign.updatedAt = sentAt;
            scheduleSaveToDisk();
            console.log(
              `[BulkDM][${accountNick}] Đã gửi DM cho một khách [${campaign.id}]`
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
          const fallback = pickTurn(campaign, accountCursor, lastBound, nextRecipient)?.pick;
          if (fallback && fallback.kind !== 'none') {
            nextRecipient.status = 'pending';
            nextRecipient.updatedAt = Date.now();
            campaign.lastEventText = `Telegram đang hạn chế ${accountNick}, chuyển sang nick khác`;
            campaign.updatedAt = Date.now();
            scheduleSaveToDisk();
            continue;
          }

          markRecipientFailed(campaign, nextRecipient, accState, 'PEER_FLOOD', tgErr.message);
          campaign.status = 'paused';
          campaign.activeRecipientId = null;
          campaign.waitingUntil = null;
          campaign.waitingReason = null;
          campaign.lastEventText = `Telegram đang hạn chế ${accountNick} nhắn người lạ nên đợt này tạm dừng`;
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
            campaign.lastEventText = `Telegram bắt ${accountNick} chờ ${waitSec} giây, sau đó tự gửi tiếp`;
            campaign.updatedAt = Date.now();
            scheduleSaveToDisk();
            continue;
          }

          // Long FloodWait (> 60s): switch to another nick if available, otherwise pause cleanly
          accState.status = 'flood_wait';
          const fallback = pickTurn(campaign, accountCursor, lastBound, nextRecipient)?.pick;
          if (fallback?.kind === 'ready') {
            nextRecipient.status = 'pending';
            nextRecipient.updatedAt = Date.now();
            campaign.lastEventText = `Telegram bắt ${accountNick} chờ lâu, chuyển sang nick khác`;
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
          campaign.lastEventText = `Telegram bắt ${accountNick} chờ ${Math.ceil(waitSec / 60)} phút nên đợt này tạm dừng`;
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
        campaign.waitingReason = 'Đang nghỉ trước khách tiếp theo';
        campaign.updatedAt = Date.now();
        scheduleSaveToDisk();
        const ok = await sleepInterruptible(runner, waitSec * 1000);
        if (!ok) break;
      } else if (hitTelegramRpc) {
        // Gentle cooldown after resolve-only / failed lookup so ResolveUsername never hits FloodWait
        const coolSec = 3 + Math.floor(Math.random() * 4);
        campaign.waitingUntil = Date.now() + coolSec * 1000;
        campaign.waitingReason = 'Nghỉ vài giây rồi tìm khách tiếp theo';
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

type Pick = ReturnType<typeof pickEligibleAccount>;
/**
 * Người gửi tiếp theo và nick sẽ gửi. Khách chọn từ cuộc trò chuyện chỉ gửi được bằng đúng nick của họ,
 * nick đó đang bận thì gửi cho khách của nick khác trước. Hết người thì trả về null.
 */
function pickTurn(
  campaign: BulkDmCampaignDoc,
  cursor: number,
  last: string | null,
  /** Đang gửi dở cho người này, tính như còn chờ */
  also?: BulkDmRecipientItem
): { recipient: BulkDmRecipientItem; pick: Pick } | null {
  const first = new Map<string, BulkDmRecipientItem>();
  for (const r of campaign.recipients) {
    if (r.status !== 'pending' && r !== also) continue;
    const key = r.boundAccountId || '';
    if (!first.has(key)) first.set(key, r);
  }
  if (first.size === 0) return null;
  const groups = [...first.entries()];
  const at = groups.findIndex(([key]) => key === last);
  const order = [...groups.slice(at + 1), ...groups.slice(0, at + 1)];
  let other: { recipient: BulkDmRecipientItem; pick: Pick } | null = null;
  for (const [key, recipient] of order) {
    const pick = pickEligibleAccount(campaign, cursor, key);
    if (pick.kind === 'ready') return { recipient, pick };
    const sooner =
      pick.kind === 'wait_flood' &&
      (other?.pick.kind !== 'wait_flood' || pick.untilMs < other.pick.untilMs);
    if (!other || sooner) other = { recipient, pick };
  }
  return other;
}

interface Found {
  foundUser?: Api.User;
  foundChat?: Api.Channel | Api.Chat;
}
async function findByUsername(client: TelegramClient, username: string): Promise<Found> {
  const resolved = await client.invoke(new Api.contacts.ResolveUsername({ username }));
  const peerIdStr = resolved.peer ? utils.getPeerId(resolved.peer).toString() : '';
  return {
    foundUser: (resolved.users || []).find(
      (u): u is Api.User => u instanceof Api.User && utils.getPeerId(u).toString() === peerIdStr
    ),
    foundChat: (resolved.chats || []).find(
      (c): c is Api.Channel | Api.Chat =>
        (c instanceof Api.Channel || c instanceof Api.Chat) &&
        utils.getPeerId(c).toString() === peerIdStr
    ),
  };
}
async function findBound(client: TelegramClient, chatId: string): Promise<Found> {
  const peer = await accountManager.resolveInputPeer(client, chatId).catch((err: Error) => {
    // Không thấy trong danh sách trò chuyện của nick thì là hết đường nhắn, còn lại để báo lỗi như thường
    if (/input entity|could not find/i.test(err.message)) return null;
    throw err;
  });
  if (!peer) return {};
  const found = await client.getEntity(peer);
  return found instanceof Api.User ? { foundUser: found } : {};
}

function checkPreRpcSkip(
  campaign: BulkDmCampaignDoc,
  recipient: BulkDmRecipientItem
): string | null {
  const key = recipient.username.toLowerCase();
  const { boundAccountId, boundChatId } = recipient;

  if (campaign.skipPreviouslySent) {
    const since = campaign.skipDays ? Date.now() - campaign.skipDays * DAY : 0;
    const prev = storeData.sentHistory.find(
      (rec) =>
        rec.sentAt > since &&
        ((key && rec.targetKey === key) || (boundChatId && rec.chatId === boundChatId))
    );
    if (prev) {
      const nick = localVault.getById(prev.accountId)?.nick || prev.accountId;
      return `Đã nhắn ở đợt trước, bằng nick ${nick}`;
    }
  }

  if (campaign.skipBlacklist && boundChatId) {
    return isBlacklisted(`${boundAccountId}__${boundChatId}`) ? BAD_CUSTOMER : null;
  }
  if (campaign.skipBlacklist) {
    const crm = getCrmStateSnapshot();
    const blacklisted = Object.values(crm.customers).find(
      (c) =>
        c.chatUsername &&
        c.chatUsername.replace(/^@+/, '').toLowerCase() === key &&
        c.tags.includes('blacklist')
    );
    if (blacklisted) return BAD_CUSTOMER;
  }

  return null;
}

function checkPostResolveSkip(
  campaign: BulkDmCampaignDoc,
  recipient: BulkDmRecipientItem,
  convId: string
): string | null {
  if (campaign.skipBlacklist && isBlacklisted(convId)) return BAD_CUSTOMER;
  // Khách chọn thẳng từ cuộc trò chuyện thì hiển nhiên đã từng nhắn
  if (campaign.skipExistingInbox && !recipient.boundAccountId) {
    const [accountId, chatId] = convId.split('__');
    if (getCachedDialogMeta(accountId, chatId)) return 'Nick này đã từng nhắn với khách';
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
  startCursor: number,
  /** Chỉ xét nick này, trống là nick nào cũng được */
  only = ''
):
  | { kind: 'ready'; accountId: string; nextCursor: number }
  | { kind: 'wait_flood'; untilMs: number }
  | { kind: 'none'; reason: string } {
  const ids = only ? [only] : campaign.accountIds || [];
  if (ids.length === 0) {
    return { kind: 'none', reason: 'Đợt này chưa chọn nick nào để gửi' };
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
      reason: 'Telegram đang hạn chế nick nhắn người lạ nên đợt này tạm dừng. Đợi vài ngày rồi gửi tiếp.',
    };
  }
  if (cappedCount === ids.length) {
    return {
      kind: 'none',
      reason: `Mỗi nick đã gửi đủ ${campaign.maxPerAccount} người. Bấm Gửi tiếp để gửi thêm một lượt.`,
    };
  }
  if (offlineCount === ids.length) {
    return {
      kind: 'none',
      reason: 'Nick gửi đang mất kết nối. Bật lại nick rồi bấm Gửi tiếp.',
    };
  }
  if (longFloodCount > 0) {
    return {
      kind: 'none',
      reason: 'Telegram đang bắt nick chờ. Đợi một lúc rồi bấm Gửi tiếp.',
    };
  }

  return {
    kind: 'none',
    reason: 'Không còn nick nào gửi được nên đợt này tạm dừng.',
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
  campaign.lastEventText = `Chưa gửi được cho ${recipient.normalizedTarget}: ${errorMessage}`;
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

function countStats(campaign: { recipients: BulkDmRecipientItem[] }): {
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
 * while replacing {ten}, {ho_ten}, {ten_ngan}, {username} inside text nodes only.
 */
function personalizeTelegramHtml(
  html: string,
  vars: { fullName: string; firstName: string; username: string }
): string {
  const safeFull = escapeHtmlText(vars.fullName || 'bạn');
  const safeFirst = escapeHtmlText(vars.firstName || vars.fullName || 'bạn');
  const safeUser = escapeHtmlText(vars.username ? `@${vars.username.replace(/^@+/, '')}` : '');

  // Chọn câu trước, để tên khách có dấu ngoặc hay dấu | cũng không bị hiểu nhầm
  const parts = expandSpin(html, { html: true }).split(/(<[^>]+>)/g);
  return parts
    .map((part, idx) => {
      // Odd segments are HTML tags -> leave completely intact
      if (idx % 2 === 1) return part;

      return part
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
