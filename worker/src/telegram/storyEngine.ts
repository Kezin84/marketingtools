import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bigInt from 'big-integer';
import { Api } from 'teleproto';
import { CustomFile } from 'teleproto/client/uploads';
import { env } from '../config/env';
import { localVault } from '../db/localStore';
import type {
  ActiveStoryItem,
  MediaAttachment,
  StoryAccountOverride,
  StoryBatchAccountItem,
  StoryBatchDoc,
  StoryCapabilityInfo,
  StoryContentMode,
  StoryPoolStrategy,
  StoryPrivacyMode,
  StoryScheduleDoc,
  StoryScriptItem,
  StoryViewerItem,
} from '../types';
import { accountManager, delay } from './accountManager';
import { applyVariables, entitiesToTelegramHtml, parseTelegramHtml } from './formatHelper';
import { normalizeTelegramError } from './messageSender';

interface StoryDiskData {
  capabilities: Record<string, StoryCapabilityInfo>;
  batches: StoryBatchDoc[];
  schedules: StoryScheduleDoc[];
  activeStoriesByAccount: Record<string, ActiveStoryItem[]>;
}

interface ActiveBatchRunner {
  cancelled: boolean;
  wake: () => void;
}

const dataFile = path.join(env.dataDir, 'stories-data.json');
const MAX_BATCHES_STORED = 60;

let storeData: StoryDiskData = {
  capabilities: {},
  batches: [],
  schedules: [],
  activeStoriesByAccount: {},
};

const activeBatchRunners = new Map<string, ActiveBatchRunner>();
let saveTimer: NodeJS.Timeout | null = null;
let scheduleTickTimer: NodeJS.Timeout | null = null;

export function expandSpintax(input: string): string {
  let out = String(input || '');
  // Supports nested {opt1|opt2|opt3} while ignoring known {group_name}/{date}/{time} variables
  for (let pass = 0; pass < 8; pass++) {
    const next = out.replace(/\{([^{}]+)\}/g, (full, inner: string) => {
      if (!inner.includes('|')) return full;
      const parts = inner.split('|').map((s) => s.trim()).filter(Boolean);
      if (parts.length === 0) return '';
      return parts[Math.floor(Math.random() * parts.length)];
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

export function randomInt(min: number, max: number): number {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

export function shuffleList<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function generateRandomLong(): bigInt.BigInteger {
  return bigInt(crypto.randomBytes(7).toString('hex'), 16);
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

export function loadStoriesFromDisk(): void {
  try {
    if (!fs.existsSync(dataFile)) return;
    const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8')) as Partial<StoryDiskData>;
    const batches = Array.isArray(parsed.batches) ? parsed.batches : [];
    for (const b of batches) {
      if (b.status === 'running') {
        b.status = 'paused';
        b.activeAccountId = null;
        b.waitingUntil = null;
        b.waitingReason = null;
        b.lastEventText = 'Tạm dừng an toàn sau khi Worker khởi động lại — bấm Tiếp tục để đăng nốt.';
        b.updatedAt = Date.now();
      }
      for (const item of b.items || []) {
        if (item.status === 'sending') item.status = 'pending';
      }
    }
    storeData = {
      capabilities:
        parsed.capabilities && typeof parsed.capabilities === 'object' ? parsed.capabilities : {},
      batches: batches.slice(0, MAX_BATCHES_STORED),
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
      activeStoriesByAccount:
        parsed.activeStoriesByAccount && typeof parsed.activeStoriesByAccount === 'object'
          ? parsed.activeStoriesByAccount
          : {},
    };
    console.log(
      `[Stories] Đã nạp ${storeData.batches.length} đợt đăng Story & ${storeData.schedules.length} lịch hẹn Story từ ổ cứng.`
    );
  } catch {
    storeData = {
      capabilities: {},
      batches: [],
      schedules: [],
      activeStoriesByAccount: {},
    };
  }
}

export function startStoryScheduler(): void {
  if (scheduleTickTimer) return;
  scheduleTickTimer = setInterval(() => {
    void checkDueStorySchedules();
  }, 15_000);
}

export function stopStoryEngine(): void {
  if (scheduleTickTimer) {
    clearInterval(scheduleTickTimer);
    scheduleTickTimer = null;
  }
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  for (const [id, runner] of activeBatchRunners.entries()) {
    runner.cancelled = true;
    runner.wake();
    const b = storeData.batches.find((x) => x.id === id);
    if (b && b.status === 'running') {
      b.status = 'paused';
      b.activeAccountId = null;
      b.waitingUntil = null;
      b.waitingReason = null;
      b.lastEventText = 'Tạm dừng do Worker tắt.';
      b.updatedAt = Date.now();
    }
  }
  activeBatchRunners.clear();
  writeStoreToDisk();
}

export function getStoriesStateSnapshot(): {
  capabilities: Record<string, StoryCapabilityInfo>;
  batches: StoryBatchDoc[];
  schedules: StoryScheduleDoc[];
  activeStoriesByAccount: Record<string, ActiveStoryItem[]>;
  runningCount: number;
} {
  let runningCount = 0;
  for (const b of storeData.batches) {
    if (b.status === 'running') runningCount++;
  }
  return {
    capabilities: storeData.capabilities,
    batches: storeData.batches,
    schedules: storeData.schedules,
    activeStoriesByAccount: storeData.activeStoriesByAccount,
    runningCount,
  };
}

export async function checkAccountsStoryCapability(
  accountIds?: string[]
): Promise<Record<string, StoryCapabilityInfo>> {
  const all = localVault.getAll();
  const targetIds =
    accountIds && accountIds.length > 0
      ? accountIds
      : all.map((a) => a.id);

  for (const accountId of targetIds) {
    const client = accountManager.getClient(accountId);
    const runtime = accountManager.getRuntime(accountId);
    if (!client || !client.connected) {
      storeData.capabilities[accountId] = {
        accountId,
        isPremium: Boolean(runtime.isPremium),
        canSend: false,
        countRemains: 0,
        maxCaptionLength: runtime.isPremium ? 2048 : 200,
        error: 'Tài khoản đang offline',
        checkedAt: Date.now(),
      };
      continue;
    }

    try {
      // Auto-sync live Premium/Thường status directly from Telegram
      const me = (await client.getMe()) as Api.User;
      const isPremium = Boolean(me?.premium);
      if (isPremium !== Boolean(runtime.isPremium)) {
        await accountManager.pushPublicDoc(accountId, { isPremium }).catch(() => undefined);
      }

      const res = await client.invoke(
        new Api.stories.CanSendStory({ peer: new Api.InputPeerSelf() })
      );
      const countRemains =
        res instanceof Api.stories.CanSendStoryCount ? Number(res.countRemains || 0) : 1;

      storeData.capabilities[accountId] = {
        accountId,
        isPremium,
        canSend: countRemains > 0,
        countRemains,
        maxCaptionLength: isPremium ? 2048 : 200,
        error: countRemains > 0 ? null : 'Đã hết lượt đăng Story hôm nay',
        checkedAt: Date.now(),
      };
    } catch (err) {
      const msg = (err as Error)?.message || String(err);
      const isPremium = Boolean(accountManager.getRuntime(accountId).isPremium);
      let friendly = msg;
      if (msg.includes('PREMIUM_ACCOUNT_REQUIRED')) {
        friendly = 'Telegram yêu cầu Premium cho vùng số này để đăng Story';
      } else if (msg.includes('STORIES_TOO_MUCH') || msg.includes('STORY_SEND_FLOOD')) {
        friendly = 'Đã đạt giới hạn Story hôm nay / tạm chờ Telegram mở lại lượt';
      }
      storeData.capabilities[accountId] = {
        accountId,
        isPremium,
        canSend: false,
        countRemains: 0,
        maxCaptionLength: isPremium ? 2048 : 200,
        error: friendly,
        checkedAt: Date.now(),
      };
    }
    await delay(250);
  }

  scheduleSaveToDisk();
  return storeData.capabilities;
}

function buildPrivacyRules(mode: StoryPrivacyMode): Api.TypeInputPrivacyRule[] {
  if (mode === 'contacts') return [new Api.InputPrivacyValueAllowContacts()];
  if (mode === 'close_friends') return [new Api.InputPrivacyValueAllowCloseFriends()];
  return [new Api.InputPrivacyValueAllowAll()];
}

export async function postSingleAccountStory(
  accountId: string,
  opts: {
    media: MediaAttachment;
    captionHtml?: string;
    privacyMode?: StoryPrivacyMode;
    periodHours?: 6 | 12 | 24 | 48;
    pinned?: boolean;
    noforwards?: boolean;
    ctaUrl?: string | null;
  }
): Promise<{
  storyId: number | null;
  renderedCaption: string;
  isPremium: boolean;
}> {
  const client = accountManager.requireOnlineClient(accountId);
  // Refresh live Premium flag before sending so limits always match reality
  let isPremium = Boolean(accountManager.getRuntime(accountId).isPremium);
  try {
    const me = (await client.getMe()) as Api.User;
    const livePremium = Boolean(me?.premium);
    if (livePremium !== isPremium) {
      isPremium = livePremium;
      await accountManager.pushPublicDoc(accountId, { isPremium }).catch(() => undefined);
    }
  } catch {
    // Keep cached value if getMe briefly fails
  }

  const filePath = path.join(env.uploadsDir, path.basename(opts.media.filename));
  if (!fs.existsSync(filePath)) {
    throw new Error(`Không tìm thấy file media "${opts.media.originalName}" trên Worker.`);
  }
  const stat = fs.statSync(filePath);
  const safeName = opts.media.originalName || opts.media.filename || 'story_media';

  const uploadedFile = await client.uploadFile({
    file: new CustomFile(safeName, stat.size, filePath),
    workers: 1,
  });

  const isVideo =
    opts.media.kind === 'video' || (opts.media.mimeType || '').startsWith('video/');

  const inputMedia: Api.TypeInputMedia = isVideo
    ? new Api.InputMediaUploadedDocument({
        file: uploadedFile,
        mimeType: opts.media.mimeType || 'video/mp4',
        attributes: [
          new Api.DocumentAttributeVideo({
            duration: 15,
            w: 720,
            h: 1280,
            supportsStreaming: true,
          }),
          new Api.DocumentAttributeFilename({ fileName: safeName }),
        ],
      })
    : new Api.InputMediaUploadedPhoto({
        file: uploadedFile,
      });

  const expandedHtml = expandSpintax(applyVariables(opts.captionHtml || '', {}));
  const parsed = parseTelegramHtml(expandedHtml);
  const maxCaption = isPremium ? 2048 : 200;
  let finalCaption = parsed.text.trim();
  let finalEntities: Api.TypeMessageEntity[] | undefined =
    parsed.entities.length > 0 ? parsed.entities : undefined;

  if (finalCaption.length > maxCaption) {
    // Safely cap to Telegram's limit for Non-Premium accounts so batch doesn't break
    finalCaption = `${finalCaption.slice(0, maxCaption - 1)}…`;
    finalEntities = undefined;
  }

  // Non-Premium accounts only support 24h stories
  const effectiveHours = isPremium ? opts.periodHours || 24 : 24;
  const periodSec = effectiveHours * 3600;

  const mediaAreas: Api.TypeMediaArea[] = [];
  const cleanCta = (opts.ctaUrl || '').trim();
  if (isPremium && cleanCta && /^https?:\/\//i.test(cleanCta)) {
    mediaAreas.push(
      new Api.MediaAreaUrl({
        coordinates: new Api.MediaAreaCoordinates({
          x: 50,
          y: 82,
          w: 68,
          h: 10,
          rotation: 0,
        }),
        url: cleanCta,
      })
    );
  }

  try {
    const result = await client.invoke(
      new Api.stories.SendStory({
        peer: new Api.InputPeerSelf(),
        media: inputMedia,
        caption: finalCaption || undefined,
        entities: finalEntities,
        privacyRules: buildPrivacyRules(opts.privacyMode || 'all'),
        randomId: generateRandomLong(),
        period: periodSec,
        pinned: Boolean(opts.pinned),
        noforwards: Boolean(opts.noforwards),
        mediaAreas: mediaAreas.length > 0 ? mediaAreas : undefined,
      })
    );

    let storyId: number | null = null;
    if (result instanceof Api.Updates || result instanceof Api.UpdatesCombined) {
      for (const upd of result.updates || []) {
        if (upd instanceof Api.UpdateStory && upd.story instanceof Api.StoryItem) {
          storyId = Number(upd.story.id);
          break;
        }
      }
    }

    // Refresh active stories cache quietly
    void fetchAccountStories(accountId).catch(() => undefined);

    return {
      storyId,
      renderedCaption: finalCaption,
      isPremium,
    };
  } catch (err) {
    const rawMsg = (err as Error)?.message || String(err);
    if (rawMsg.includes('PREMIUM_ACCOUNT_REQUIRED')) {
      throw new Error('Acc thường ở vùng số này chưa được Telegram mở đăng Story (cần Premium).');
    }
    if (rawMsg.includes('STORIES_TOO_MUCH') || rawMsg.includes('STORY_SEND_FLOOD')) {
      throw new Error('Đã hết lượt đăng Story trong ngày hoặc đang bị giới hạn tần suất Story.');
    }
    const norm = normalizeTelegramError(accountId, err);
    throw new Error(norm.message);
  }
}

export interface CreateStoryBatchInput {
  name?: string;
  accountIds: string[];
  contentMode?: StoryContentMode;
  media?: MediaAttachment | null;
  mediaPool?: MediaAttachment[];
  poolStrategy?: StoryPoolStrategy;
  perAccountContent?: Record<string, StoryAccountOverride>;
  scriptItems?: StoryScriptItem[];
  scriptRotationMode?: 'round_robin' | 'random';
  captionHtml?: string;
  privacyMode?: StoryPrivacyMode;
  periodHours?: 6 | 12 | 24 | 48;
  pinned?: boolean;
  noforwards?: boolean;
  ctaUrl?: string | null;
  delayMinSec?: number;
  delayMaxSec?: number;
  shuffleAccounts?: boolean;
  autoStart?: boolean;
}

export function createStoryBatch(input: CreateStoryBatchInput): StoryBatchDoc {
  const uniqueIds = Array.from(new Set((input.accountIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('Hãy chọn ít nhất 1 tài khoản để đăng Story.');
  }

  const contentMode: StoryContentMode = input.contentMode || 'shared';
  const mediaPool = Array.isArray(input.mediaPool)
    ? input.mediaPool.filter((m): m is MediaAttachment => Boolean(m?.filename))
    : [];
  const poolStrategy: StoryPoolStrategy = input.poolStrategy || 'round_robin';
  const perAccountContent: Record<string, StoryAccountOverride> = input.perAccountContent || {};
  const scriptRotationMode: 'round_robin' | 'random' =
    input.scriptRotationMode === 'random' ? 'random' : 'round_robin';
  const validScriptItems: StoryScriptItem[] = Array.isArray(input.scriptItems)
    ? input.scriptItems.filter((s): s is StoryScriptItem => Boolean(s?.media?.filename))
    : [];

  let primaryMedia: MediaAttachment | null = input.media?.filename ? input.media : null;
  if (contentMode === 'pool') {
    if (mediaPool.length === 0) {
      throw new Error('Hãy tải lên ít nhất 1 ảnh hoặc video vào kho xoay vòng Story.');
    }
    primaryMedia = primaryMedia || mediaPool[0];
  } else if (contentMode === 'per_account') {
    const missingNicks: string[] = [];
    for (const accId of uniqueIds) {
      const ov = perAccountContent[accId];
      const m =
        ov?.media?.filename
          ? ov.media
          : ov?.scriptItems?.find((s) => Boolean(s?.media?.filename))?.media || null;
      if (m?.filename) {
        if (!primaryMedia) primaryMedia = m;
      } else if (!input.media?.filename) {
        missingNicks.push(localVault.getById(accId)?.nick || accId);
      }
    }
    if (missingNicks.length > 0 && !input.media?.filename) {
      throw new Error(
        `Chưa gắn ảnh/video riêng cho: ${missingNicks.slice(0, 4).join(', ')}${missingNicks.length > 4 ? ` (+${missingNicks.length - 4})` : ''}.`
      );
    }
    if (!primaryMedia) {
      throw new Error('Hãy gắn ảnh/video Story cho các tài khoản đã chọn.');
    }
  } else {
    if (!primaryMedia && validScriptItems.length > 0) {
      primaryMedia = validScriptItems[0].media;
    }
    if (!primaryMedia) {
      throw new Error('Hãy tải lên ảnh hoặc video cho Story.');
    }
  }

  const orderedIds = input.shuffleAccounts !== false ? shuffleList(uniqueIds) : uniqueIds;
  const effectivePool =
    contentMode === 'pool'
      ? poolStrategy === 'random'
        ? shuffleList(mediaPool)
        : mediaPool
      : [];
  const effectiveScriptDeck =
    contentMode === 'shared' && validScriptItems.length > 0
      ? scriptRotationMode === 'random'
        ? shuffleList(validScriptItems)
        : validScriptItems
      : [];
  const delayMinSec = Math.max(5, Math.min(3600, Number(input.delayMinSec) || 30));
  const delayMaxSec = Math.max(delayMinSec, Math.min(3600, Number(input.delayMaxSec) || 75));
  const now = Date.now();

  const items: StoryBatchAccountItem[] = orderedIds.map((accId, idx) => {
    const acc = localVault.getById(accId);
    const rt = accountManager.getRuntime(accId);

    let assignedMedia: MediaAttachment = primaryMedia!;
    let assignedCaptionHtml: string = input.captionHtml || '';
    let assignedCtaUrl: string | null = input.ctaUrl || null;

    if (contentMode === 'pool' && effectivePool.length > 0) {
      assignedMedia = effectivePool[idx % effectivePool.length];
    } else if (contentMode === 'per_account') {
      const ov = perAccountContent[accId];
      const firstAccScript = ov?.scriptItems?.find((s) => Boolean(s?.media?.filename));
      if (ov?.media?.filename) {
        assignedMedia = ov.media;
      } else if (firstAccScript?.media?.filename) {
        assignedMedia = firstAccScript.media;
      }
      if (typeof ov?.captionHtml === 'string' && ov.captionHtml.trim().length > 0) {
        assignedCaptionHtml = ov.captionHtml;
      } else if (firstAccScript?.captionHtml?.trim()) {
        assignedCaptionHtml = firstAccScript.captionHtml;
      }
      if (typeof ov?.ctaUrl === 'string' && ov.ctaUrl.trim().length > 0) {
        assignedCtaUrl = ov.ctaUrl.trim();
      } else if (firstAccScript?.ctaUrl?.trim()) {
        assignedCtaUrl = firstAccScript.ctaUrl.trim();
      }
    } else if (effectiveScriptDeck.length > 0) {
      const chosen = effectiveScriptDeck[idx % effectiveScriptDeck.length];
      assignedMedia = chosen.media;
      assignedCaptionHtml = chosen.captionHtml || input.captionHtml || '';
      assignedCtaUrl =
        chosen.ctaUrl && chosen.ctaUrl.trim() ? chosen.ctaUrl.trim() : input.ctaUrl || null;
    }

    return {
      accountId: accId,
      accountNick: acc?.nick || accId,
      accountColor: acc?.color || '#38bdf8',
      isPremium: Boolean(rt.isPremium),
      status: 'pending',
      storyId: null,
      assignedMedia,
      assignedCaptionHtml,
      assignedCtaUrl,
      usedMediaName: assignedMedia.originalName || assignedMedia.filename,
      renderedCaption: null,
      error: null,
      sentAt: null,
      updatedAt: now,
    };
  });

  const modeLabel =
    contentMode === 'per_account'
      ? 'riêng từng acc'
      : contentMode === 'pool'
        ? `xoay ${mediaPool.length} media`
        : validScriptItems.length > 1
          ? `xoay ${validScriptItems.length} Story`
          : '';

  const batch: StoryBatchDoc = {
    id: `story_${now}_${crypto.randomBytes(3).toString('hex')}`,
    name:
      (input.name || '').trim() ||
      `Đăng Story (${orderedIds.length} acc${modeLabel ? ` · ${modeLabel}` : ''} · ${new Date(now).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })})`,
    status: input.autoStart !== false ? 'running' : 'paused',
    accountIds: orderedIds,
    contentMode,
    media: primaryMedia!,
    ...(mediaPool.length > 0 ? { mediaPool, poolStrategy } : {}),
    ...(contentMode === 'per_account' ? { perAccountContent } : {}),
    ...(validScriptItems.length > 0 ? { scriptItems: validScriptItems, scriptRotationMode } : {}),
    captionHtml: input.captionHtml || '',
    privacyMode: input.privacyMode || 'all',
    periodHours: input.periodHours || 24,
    pinned: Boolean(input.pinned),
    noforwards: Boolean(input.noforwards),
    ctaUrl: input.ctaUrl || null,
    delayMinSec,
    delayMaxSec,
    shuffleAccounts: input.shuffleAccounts !== false,
    items,
    activeAccountId: null,
    waitingUntil: null,
    waitingReason: null,
    lastEventText:
      input.autoStart !== false
        ? `Khởi chạy đăng Story lần lượt cho ${orderedIds.length} acc (giãn cách ${delayMinSec}–${delayMaxSec}s)...`
        : 'Đang tạm dừng.',
    createdAt: now,
    startedAt: input.autoStart !== false ? now : null,
    finishedAt: null,
    updatedAt: now,
  };

  storeData.batches.unshift(batch);
  if (storeData.batches.length > MAX_BATCHES_STORED) {
    storeData.batches = storeData.batches.slice(0, MAX_BATCHES_STORED);
  }
  scheduleSaveToDisk();

  if (batch.status === 'running') {
    startStoryBatchRunner(batch.id);
  }
  return batch;
}

export function controlStoryBatch(
  batchId: string,
  action: 'pause' | 'resume' | 'stop' | 'delete'
): { ok: true; batch?: StoryBatchDoc } {
  const idx = storeData.batches.findIndex((b) => b.id === batchId);
  if (idx === -1) throw new Error('Không tìm thấy đợt đăng Story này.');
  const batch = storeData.batches[idx];

  if (action === 'delete') {
    cancelRunner(batchId);
    storeData.batches.splice(idx, 1);
    scheduleSaveToDisk();
    return { ok: true };
  }

  if (action === 'pause') {
    cancelRunner(batchId);
    if (batch.status === 'running') {
      batch.status = 'paused';
      batch.activeAccountId = null;
      batch.waitingUntil = null;
      batch.waitingReason = null;
      batch.lastEventText = 'Đã tạm dừng bởi người dùng.';
      batch.updatedAt = Date.now();
      scheduleSaveToDisk();
    }
    return { ok: true, batch };
  }

  if (action === 'stop') {
    cancelRunner(batchId);
    batch.status = 'stopped';
    batch.activeAccountId = null;
    batch.waitingUntil = null;
    batch.waitingReason = null;
    batch.finishedAt = Date.now();
    batch.lastEventText = 'Đã hủy đợt đăng Story.';
    batch.updatedAt = Date.now();
    scheduleSaveToDisk();
    return { ok: true, batch };
  }

  // resume
  if (batch.status === 'paused') {
    const hasPending = batch.items.some((i) => i.status === 'pending');
    if (!hasPending) {
      batch.status = 'completed';
      batch.finishedAt = Date.now();
      batch.updatedAt = Date.now();
      scheduleSaveToDisk();
      return { ok: true, batch };
    }
    batch.status = 'running';
    batch.startedAt = batch.startedAt || Date.now();
    batch.lastEventText = 'Đã tiếp tục đăng Story...';
    batch.updatedAt = Date.now();
    scheduleSaveToDisk();
    startStoryBatchRunner(batch.id);
  }
  return { ok: true, batch };
}

export function clearStoryBatches(onlyFinished = true): { removed: number } {
  const before = storeData.batches.length;
  storeData.batches = storeData.batches.filter((b) => {
    if (b.status === 'running') return true;
    if (onlyFinished && b.status === 'paused') return true;
    return false;
  });
  scheduleSaveToDisk();
  return { removed: before - storeData.batches.length };
}

function cancelRunner(batchId: string): void {
  const r = activeBatchRunners.get(batchId);
  if (r) {
    r.cancelled = true;
    r.wake();
    activeBatchRunners.delete(batchId);
  }
}

async function waitInterruptible(ms: number, runner: ActiveBatchRunner): Promise<void> {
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

function startStoryBatchRunner(batchId: string): void {
  if (activeBatchRunners.has(batchId)) return;
  const runner: ActiveBatchRunner = {
    cancelled: false,
    wake: () => undefined,
  };
  activeBatchRunners.set(batchId, runner);

  void (async () => {
    try {
      while (!runner.cancelled) {
        const batch = storeData.batches.find((b) => b.id === batchId);
        if (!batch || batch.status !== 'running') break;

        const nextItem = batch.items.find((i) => i.status === 'pending');
        if (!nextItem) {
          batch.status = 'completed';
          batch.activeAccountId = null;
          batch.waitingUntil = null;
          batch.waitingReason = null;
          batch.finishedAt = Date.now();
          const sentCount = batch.items.filter((i) => i.status === 'sent').length;
          const failCount = batch.items.filter((i) => i.status === 'failed').length;
          batch.lastEventText = `Hoàn tất: đăng thành công ${sentCount}/${batch.items.length} acc${failCount > 0 ? ` (${failCount} lỗi)` : ''}.`;
          batch.updatedAt = Date.now();
          scheduleSaveToDisk();
          break;
        }

        batch.activeAccountId = nextItem.accountId;
        batch.waitingUntil = null;
        batch.waitingReason = null;
        nextItem.status = 'sending';
        nextItem.updatedAt = Date.now();
        batch.lastEventText = `Đang đăng Story cho ${nextItem.accountNick}...`;
        batch.updatedAt = Date.now();
        scheduleSaveToDisk();

        try {
          const itemMedia = nextItem.assignedMedia?.filename ? nextItem.assignedMedia : batch.media;
          const itemCaption =
            nextItem.assignedCaptionHtml !== undefined && nextItem.assignedCaptionHtml !== null
              ? nextItem.assignedCaptionHtml
              : batch.captionHtml;
          const itemCta =
            nextItem.assignedCtaUrl !== undefined ? nextItem.assignedCtaUrl : batch.ctaUrl;

          const res = await postSingleAccountStory(nextItem.accountId, {
            media: itemMedia,
            captionHtml: itemCaption,
            privacyMode: batch.privacyMode,
            periodHours: batch.periodHours,
            pinned: batch.pinned,
            noforwards: batch.noforwards,
            ctaUrl: itemCta,
          });
          nextItem.status = 'sent';
          nextItem.storyId = res.storyId;
          nextItem.usedMediaName = itemMedia.originalName || itemMedia.filename;
          nextItem.renderedCaption = res.renderedCaption;
          nextItem.isPremium = res.isPremium;
          nextItem.error = null;
          nextItem.sentAt = Date.now();
          nextItem.updatedAt = Date.now();
          batch.lastEventText = `Đã đăng Story thành công cho ${nextItem.accountNick}.`;
        } catch (err) {
          nextItem.status = 'failed';
          nextItem.error = (err as Error)?.message || String(err);
          nextItem.updatedAt = Date.now();
          batch.lastEventText = `${nextItem.accountNick} lỗi: ${nextItem.error}`;
        }

        batch.activeAccountId = null;
        batch.updatedAt = Date.now();
        scheduleSaveToDisk();

        const hasMore = batch.items.some((i) => i.status === 'pending');
        if (hasMore && !runner.cancelled && batch.status === 'running') {
          const waitSec = randomInt(batch.delayMinSec, batch.delayMaxSec);
          batch.waitingUntil = Date.now() + waitSec * 1000;
          batch.waitingReason = `Nghỉ an toàn ${waitSec}s trước khi đăng acc kế tiếp (tránh bị quét spam/ban)`;
          batch.updatedAt = Date.now();
          scheduleSaveToDisk();
          await waitInterruptible(waitSec * 1000, runner);
          if (!runner.cancelled && batch.status === 'running') {
            batch.waitingUntil = null;
            batch.waitingReason = null;
          }
        }
      }
    } finally {
      activeBatchRunners.delete(batchId);
      scheduleSaveToDisk();
    }
  })();
}

/* ==================== STORY SCHEDULES ==================== */

function isValidStoryYmd(v?: string | null): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function parseStoryYmd(ymd: string): { year: number; month: number; day: number } | null {
  if (!isValidStoryYmd(ymd)) return null;
  const [year, month, day] = ymd.split('-').map(Number);
  if (!year || !month || !day) return null;
  return { year, month, day };
}

function formatStoryYmd(year: number, month: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

function parseStoryHm(v?: string | null): { hh: number; mm: number } | null {
  if (typeof v !== 'string' || !/^\d{2}:\d{2}$/.test(v)) return null;
  const [hh, mm] = v.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return { hh, mm };
}

function normalizeStoryTimeSlots(
  timeSlots?: string[],
  fallbackTimeOfDay?: string
): Array<{ hh: number; mm: number }> {
  const raw =
    Array.isArray(timeSlots) && timeSlots.length > 0
      ? timeSlots
      : [fallbackTimeOfDay || '09:00'];
  const map = new Map<number, { hh: number; mm: number }>();
  for (const item of raw) {
    const parsed = parseStoryHm(item);
    if (parsed) {
      map.set(parsed.hh * 60 + parsed.mm, parsed);
    }
  }
  if (map.size === 0) {
    map.set(9 * 60, { hh: 9, mm: 0 });
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, slot]) => slot);
}

function getStoryZonedParts(
  date: Date,
  timeZone: string
): { year: number; month: number; day: number; weekday: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  });
  const map = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    weekday: weekdayMap[map.weekday] ?? 0,
  };
}

function storyZonedDateTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): number {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcGuess)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second)
  );
  const offset = asUtc - utcGuess;
  return utcGuess - offset;
}

function storyYmdToEndOfDayMs(ymd: string, timeZone: string): number | null {
  const parsed = parseStoryYmd(ymd);
  if (!parsed) return null;
  return storyZonedDateTimeToUtcMs(parsed.year, parsed.month, parsed.day, 23, 59, timeZone) + 59_999;
}

function computeNextStoryRunAt(sched: StoryScheduleDoc, fromMs: number): number | null {
  if (!sched.enabled) return null;
  if (sched.mode === 'once') {
    return sched.nextRunAt && sched.nextRunAt > fromMs ? sched.nextRunAt : null;
  }

  const tz = sched.timezone || 'Asia/Ho_Chi_Minh';
  const validStartYmd = isValidStoryYmd(sched.startDate) ? sched.startDate : null;
  const validEndYmd = isValidStoryYmd(sched.endDate) ? sched.endDate : null;
  const endLimitMs = validEndYmd ? storyYmdToEndOfDayMs(validEndYmd, tz) : null;

  if (sched.mode === 'interval') {
    const mins = Math.max(15, Number(sched.intervalMinutes) || 180);
    const stepMs = mins * 60_000;
    const hm = parseStoryHm(sched.timeOfDay);
    let candidate = fromMs + stepMs;

    if (validStartYmd || hm) {
      const todayParts = getStoryZonedParts(new Date(fromMs), tz);
      const sp = validStartYmd ? parseStoryYmd(validStartYmd)! : todayParts;
      const anchorMs = storyZonedDateTimeToUtcMs(
        sp.year,
        sp.month,
        sp.day,
        hm?.hh ?? 0,
        hm?.mm ?? 0,
        tz
      );
      if (anchorMs > fromMs + 15_000) {
        candidate = anchorMs;
      } else if (hm) {
        const steps = Math.ceil((fromMs + 15_000 - anchorMs) / stepMs);
        candidate = anchorMs + steps * stepMs;
      }
    }

    if (endLimitMs !== null && candidate > endLimitMs) {
      return null;
    }
    return candidate;
  }

  const slots = normalizeStoryTimeSlots(sched.timeSlots, sched.timeOfDay);
  const allowedDays =
    sched.mode === 'weekly' && Array.isArray(sched.daysOfWeek) && sched.daysOfWeek.length > 0
      ? new Set(sched.daysOfWeek.map(Number))
      : null;

  const todayParts = getStoryZonedParts(new Date(fromMs), tz);
  const todayYmd = formatStoryYmd(todayParts.year, todayParts.month, todayParts.day);
  const scanStartYmd =
    validStartYmd && validStartYmd > todayYmd ? validStartYmd : todayYmd;

  if (validEndYmd && scanStartYmd > validEndYmd) {
    return null;
  }

  const baseParts = parseStoryYmd(scanStartYmd)!;
  for (let dayOffset = 0; dayOffset <= 14; dayOffset++) {
    const probe = new Date(
      Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + dayOffset, 12, 0, 0)
    );
    const parts = getStoryZonedParts(probe, tz);
    const probeYmd = formatStoryYmd(parts.year, parts.month, parts.day);
    if (validEndYmd && probeYmd > validEndYmd) {
      return null;
    }
    if (allowedDays && !allowedDays.has(parts.weekday)) continue;
    for (const slot of slots) {
      const candidateMs = storyZonedDateTimeToUtcMs(
        parts.year,
        parts.month,
        parts.day,
        slot.hh,
        slot.mm,
        tz
      );
      if (candidateMs > fromMs + 15_000) {
        if (endLimitMs !== null && candidateMs > endLimitMs) {
          return null;
        }
        return candidateMs;
      }
    }
  }
  return null;
}

export function saveStorySchedule(
  input: Partial<StoryScheduleDoc> & {
    name: string;
    accountIds: string[];
    media?: MediaAttachment;
  }
): StoryScheduleDoc {
  const now = Date.now();
  const delayMinSec = Math.max(5, Number(input.delayMinSec) || 35);
  const delayMaxSec = Math.max(delayMinSec, Number(input.delayMaxSec) || 80);

  const existingIdx = input.id ? storeData.schedules.findIndex((s) => s.id === input.id) : -1;
  const existing = existingIdx >= 0 ? storeData.schedules[existingIdx] : null;

  const contentMode: StoryContentMode = input.contentMode || existing?.contentMode || 'shared';
  const mediaPool = Array.isArray(input.mediaPool)
    ? input.mediaPool.filter((m): m is MediaAttachment => Boolean(m?.filename))
    : [];
  const perAccountContent = input.perAccountContent || undefined;
  const scriptRotationMode: 'round_robin' | 'random' =
    input.scriptRotationMode === 'random' ? 'random' : 'round_robin';
  const validScriptItems: StoryScriptItem[] = Array.isArray(input.scriptItems)
    ? input.scriptItems.filter((s): s is StoryScriptItem => Boolean(s?.media?.filename))
    : [];

  let resolvedMedia: MediaAttachment | undefined = input.media?.filename ? input.media : undefined;
  if (!resolvedMedia && validScriptItems.length > 0) {
    resolvedMedia = validScriptItems[0].media;
  }
  if (!resolvedMedia && mediaPool.length > 0) {
    resolvedMedia = mediaPool[0];
  }
  if (!resolvedMedia && perAccountContent) {
    for (const ov of Object.values(perAccountContent)) {
      if (ov?.media?.filename) {
        resolvedMedia = ov.media;
        break;
      }
      const firstSc = ov?.scriptItems?.find((s) => Boolean(s?.media?.filename));
      if (firstSc?.media?.filename) {
        resolvedMedia = firstSc.media;
        break;
      }
    }
  }
  if (!resolvedMedia) {
    resolvedMedia = existing?.media;
  }
  if (!resolvedMedia?.filename) {
    throw new Error('Thiếu ảnh hoặc video cho lịch hẹn Story.');
  }

  const cleanTimeSlots = Array.isArray(input.timeSlots)
    ? Array.from(new Set(input.timeSlots.filter((t) => Boolean(parseStoryHm(t))))).sort()
    : undefined;
  const effectiveTimeOfDay =
    input.mode === 'interval'
      ? input.timeOfDay && parseStoryHm(input.timeOfDay)
        ? input.timeOfDay
        : undefined
      : cleanTimeSlots && cleanTimeSlots.length > 0
        ? cleanTimeSlots[0]
        : input.timeOfDay || '09:00';

  const startDate = isValidStoryYmd(input.startDate) ? input.startDate : null;
  const endDate = isValidStoryYmd(input.endDate) ? input.endDate : null;

  const doc: StoryScheduleDoc = {
    id: existing?.id || `ssched_${now}_${crypto.randomBytes(3).toString('hex')}`,
    name: input.name.trim() || 'Lịch hẹn đăng Story',
    enabled: input.enabled !== false,
    mode: input.mode || 'daily',
    accountIds: Array.from(new Set((input.accountIds || []).filter(Boolean))),
    contentMode,
    media: resolvedMedia,
    ...(mediaPool.length > 0 ? { mediaPool, poolStrategy: input.poolStrategy || 'round_robin' } : {}),
    ...(contentMode === 'per_account' && perAccountContent ? { perAccountContent } : {}),
    ...(validScriptItems.length > 0 ? { scriptItems: validScriptItems, scriptRotationMode } : {}),
    ...(contentMode === 'per_account' ? { scriptRotationMode } : {}),
    scriptNextIndex:
      typeof input.scriptNextIndex === 'number'
        ? input.scriptNextIndex
        : existing?.scriptNextIndex ?? 0,
    captionHtml: input.captionHtml || '',
    privacyMode: input.privacyMode || 'all',
    periodHours: input.periodHours || 24,
    pinned: Boolean(input.pinned),
    noforwards: Boolean(input.noforwards),
    ctaUrl: input.ctaUrl || null,
    delayMinSec,
    delayMaxSec,
    shuffleAccounts: input.shuffleAccounts !== false,
    ...(effectiveTimeOfDay ? { timeOfDay: effectiveTimeOfDay } : {}),
    ...(cleanTimeSlots && cleanTimeSlots.length > 0 ? { timeSlots: cleanTimeSlots } : {}),
    daysOfWeek: input.daysOfWeek || [1, 2, 3, 4, 5, 6],
    intervalMinutes: input.intervalMinutes || 360,
    startDate,
    endDate,
    timezone: input.timezone || 'Asia/Ho_Chi_Minh',
    nextRunAt: input.nextRunAt ?? null,
    lastRunAt: existing?.lastRunAt ?? null,
    lastRunSummary: existing?.lastRunSummary ?? null,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (doc.enabled) {
    if (doc.mode !== 'once' || !doc.nextRunAt) {
      doc.nextRunAt = computeNextStoryRunAt(doc, now);
    }
    if (!doc.nextRunAt) {
      throw new Error('Không có thời điểm chạy hợp lệ trong khoảng Từ ngày → Tới ngày.');
    }
  } else {
    doc.nextRunAt = null;
  }

  if (existingIdx >= 0) {
    storeData.schedules[existingIdx] = doc;
  } else {
    storeData.schedules.unshift(doc);
  }
  scheduleSaveToDisk();
  return doc;
}

export function deleteStorySchedule(scheduleId: string): { ok: true } {
  storeData.schedules = storeData.schedules.filter((s) => s.id !== scheduleId);
  scheduleSaveToDisk();
  return { ok: true };
}

function executeStorySchedule(sched: StoryScheduleDoc, manualTrigger: boolean): StoryBatchDoc | null {
  const now = Date.now();
  const tz = sched.timezone || 'Asia/Ho_Chi_Minh';

  if (!manualTrigger && sched.endDate) {
    const endLimitMs = storyYmdToEndOfDayMs(sched.endDate, tz);
    if (endLimitMs !== null && now > endLimitMs) {
      sched.enabled = false;
      sched.nextRunAt = null;
      sched.lastRunSummary = `Đã kết thúc theo ngày dừng (${sched.endDate})`;
      sched.updatedAt = now;
      scheduleSaveToDisk();
      return null;
    }
  }

  sched.lastRunAt = now;
  if (!manualTrigger) {
    if (sched.mode === 'once') {
      sched.enabled = false;
      sched.nextRunAt = null;
    } else {
      sched.nextRunAt = computeNextStoryRunAt(sched, now);
      if (!sched.nextRunAt) {
        sched.enabled = false;
      }
    }
  }

  let scriptTag = '';
  let batchMedia = sched.media;
  let batchCaptionHtml = sched.captionHtml;
  let batchCtaUrl = sched.ctaUrl;
  let batchPerAccountContent = sched.perAccountContent;

  const contentMode: StoryContentMode = sched.contentMode || 'shared';
  const curCursor = Math.max(0, Math.floor(Number(sched.scriptNextIndex || 0)));

  if (contentMode === 'shared' && Array.isArray(sched.scriptItems)) {
    const validItems = sched.scriptItems.filter((s) => Boolean(s?.media?.filename));
    if (validItems.length > 0) {
      let pickedIdx = 0;
      if (sched.scriptRotationMode === 'random' && validItems.length > 1) {
        const lastIdx = (curCursor + validItems.length - 1) % validItems.length;
        let rnd = Math.floor(Math.random() * validItems.length);
        if (rnd === lastIdx) rnd = (rnd + 1) % validItems.length;
        pickedIdx = rnd;
      } else {
        pickedIdx = curCursor % validItems.length;
      }
      const chosen = validItems[pickedIdx];
      batchMedia = chosen.media;
      batchCaptionHtml = chosen.captionHtml || '';
      batchCtaUrl = chosen.ctaUrl || null;
      sched.scriptNextIndex = (pickedIdx + 1) % validItems.length;
      if (validItems.length > 1) {
        scriptTag = `[Story ${pickedIdx + 1}/${validItems.length}${chosen.label ? ` · ${chosen.label}` : ''}] `;
      }
    }
  } else if (contentMode === 'per_account' && sched.perAccountContent) {
    let anyMulti = false;
    const resolvedOverrides: Record<string, StoryAccountOverride> = {};
    for (const [accId, ov] of Object.entries(sched.perAccountContent)) {
      const accScripts = Array.isArray(ov?.scriptItems)
        ? ov.scriptItems.filter((s) => Boolean(s?.media?.filename))
        : [];
      if (accScripts.length > 0) {
        if (accScripts.length > 1) anyMulti = true;
        let idx = 0;
        if (sched.scriptRotationMode === 'random' && accScripts.length > 1) {
          idx = Math.floor(Math.random() * accScripts.length);
        } else {
          idx = curCursor % accScripts.length;
        }
        const chosen = accScripts[idx];
        resolvedOverrides[accId] = {
          media: chosen.media,
          captionHtml: chosen.captionHtml || ov.captionHtml || '',
          ctaUrl: chosen.ctaUrl || ov.ctaUrl || null,
        };
      } else {
        resolvedOverrides[accId] = ov;
      }
    }
    batchPerAccountContent = resolvedOverrides;
    if (anyMulti) {
      sched.scriptNextIndex = curCursor + 1;
      scriptTag = `[Lượt #${curCursor + 1}] `;
    }
  }

  try {
    const batch = createStoryBatch({
      name: `[Lịch hẹn] ${scriptTag}${sched.name}`,
      accountIds: sched.accountIds,
      contentMode,
      media: batchMedia,
      mediaPool: sched.mediaPool,
      poolStrategy: sched.poolStrategy,
      perAccountContent: batchPerAccountContent,
      captionHtml: batchCaptionHtml,
      privacyMode: sched.privacyMode,
      periodHours: sched.periodHours,
      pinned: sched.pinned,
      noforwards: sched.noforwards,
      ctaUrl: batchCtaUrl,
      delayMinSec: sched.delayMinSec,
      delayMaxSec: sched.delayMaxSec,
      shuffleAccounts: sched.shuffleAccounts,
      autoStart: true,
    });
    sched.lastRunSummary = `${scriptTag}Đã khởi chạy đợt ${batch.id} cho ${sched.accountIds.length} acc.`;
    sched.updatedAt = Date.now();
    scheduleSaveToDisk();
    return batch;
  } catch (err) {
    sched.lastRunSummary = `${scriptTag}Lỗi: ${(err as Error).message}`;
    sched.updatedAt = Date.now();
    scheduleSaveToDisk();
    if (manualTrigger) throw err;
    return null;
  }
}

export function runStoryScheduleNow(scheduleId: string): StoryBatchDoc {
  const sched = storeData.schedules.find((s) => s.id === scheduleId);
  if (!sched) {
    throw new Error('Không tìm thấy lịch hẹn Story này.');
  }
  const batch = executeStorySchedule(sched, true);
  if (!batch) {
    throw new Error('Không thể khởi chạy lịch hẹn Story này.');
  }
  return batch;
}

async function checkDueStorySchedules(): Promise<void> {
  const now = Date.now();
  for (const sched of storeData.schedules) {
    if (!sched.enabled || !sched.nextRunAt || sched.nextRunAt > now) continue;
    executeStorySchedule(sched, false);
  }
}

/* ==================== ACTIVE STORIES & VIEWERS ==================== */

export async function fetchAccountStories(accountId: string): Promise<ActiveStoryItem[]> {
  const client = accountManager.requireOnlineClient(accountId);
  const res = await client.invoke(
    new Api.stories.GetPeerStories({ peer: new Api.InputPeerSelf() })
  );
  const rawStories = res?.stories?.stories || [];
  const list: ActiveStoryItem[] = [];

  for (const st of rawStories) {
    if (!(st instanceof Api.StoryItem)) continue;
    let mediaKind: 'photo' | 'video' | 'other' = 'other';
    if (st.media instanceof Api.MessageMediaPhoto) {
      mediaKind = 'photo';
    } else if (st.media instanceof Api.MessageMediaDocument) {
      mediaKind = 'video';
    }
    const privacyMode: StoryPrivacyMode = st.closeFriends
      ? 'close_friends'
      : st.contacts
        ? 'contacts'
        : 'all';

    list.push({
      accountId,
      storyId: Number(st.id),
      date: Number(st.date || 0) * 1000,
      expireDate: Number(st.expireDate || 0) * 1000,
      caption: st.caption || '',
      html: entitiesToTelegramHtml(st.caption || '', st.entities),
      pinned: Boolean(st.pinned),
      noforwards: Boolean(st.noforwards),
      privacyMode,
      mediaKind,
      viewsCount: Number(st.views?.viewsCount || 0),
      reactionsCount: Number(st.views?.reactionsCount || 0),
      forwardsCount: Number(st.views?.forwardsCount || 0),
    });
  }

  list.sort((a, b) => b.date - a.date);
  storeData.activeStoriesByAccount[accountId] = list;
  scheduleSaveToDisk();
  return list;
}

export async function deleteAccountStory(
  accountId: string,
  storyIds: number[]
): Promise<{ ok: true; deleted: number[] }> {
  const client = accountManager.requireOnlineClient(accountId);
  const clean = storyIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (clean.length === 0) throw new Error('Thiếu ID Story cần xoá.');
  await client.invoke(
    new Api.stories.DeleteStories({
      peer: new Api.InputPeerSelf(),
      id: clean,
    })
  );
  const cur = storeData.activeStoriesByAccount[accountId] || [];
  storeData.activeStoriesByAccount[accountId] = cur.filter((s) => !clean.includes(s.storyId));
  scheduleSaveToDisk();
  return { ok: true, deleted: clean };
}

export async function togglePinAccountStory(
  accountId: string,
  storyIds: number[],
  pinned: boolean
): Promise<{ ok: true }> {
  const client = accountManager.requireOnlineClient(accountId);
  const clean = storyIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  await client.invoke(
    new Api.stories.TogglePinned({
      peer: new Api.InputPeerSelf(),
      id: clean,
      pinned,
    })
  );
  const cur = storeData.activeStoriesByAccount[accountId] || [];
  for (const s of cur) {
    if (clean.includes(s.storyId)) s.pinned = pinned;
  }
  scheduleSaveToDisk();
  return { ok: true };
}

export async function fetchStoryViews(
  accountId: string,
  storyId: number
): Promise<{ viewers: StoryViewerItem[]; totalCount: number }> {
  const client = accountManager.requireOnlineClient(accountId);
  const res = await client.invoke(
    new Api.stories.GetStoryViewsList({
      peer: new Api.InputPeerSelf(),
      id: storyId,
      offset: '',
      limit: 100,
    })
  );

  const userMap = new Map<string, Api.User>();
  for (const u of res.users || []) {
    if (u instanceof Api.User) {
      userMap.set(u.id.toString(), u);
    }
  }

  const viewers: StoryViewerItem[] = [];
  for (const v of res.views || []) {
    if (!(v instanceof Api.StoryView)) continue;
    const uid = v.userId.toString();
    const u = userMap.get(uid);
    const fullName = u
      ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() ||
        (u.username ? `@${u.username}` : `User ${uid}`)
      : `User ${uid}`;
    let reaction: string | null = null;
    if (v.reaction instanceof Api.ReactionEmoji) {
      reaction = v.reaction.emoticon;
    } else if (v.reaction instanceof Api.ReactionCustomEmoji) {
      reaction = '✨';
    }
    viewers.push({
      userId: uid,
      name: fullName,
      username: u?.username || null,
      hasPhoto: Boolean(u?.photo && !(u.photo instanceof Api.UserProfilePhotoEmpty)),
      viewedAt: Number(v.date || 0) * 1000,
      reaction,
    });
  }

  return {
    viewers,
    totalCount: Number(res.count || viewers.length),
  };
}

export async function downloadStoryMediaBuffer(
  accountId: string,
  storyId: number
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const client = accountManager.getClient(accountId);
  if (!client || !client.connected) return null;
  const res = await client.invoke(
    new Api.stories.GetStoriesByID({
      peer: new Api.InputPeerSelf(),
      id: [storyId],
    })
  );
  const st = (res.stories || []).find(
    (x): x is Api.StoryItem => x instanceof Api.StoryItem && Number(x.id) === storyId
  );
  if (!st?.media) return null;

  if (st.media instanceof Api.MessageMediaPhoto) {
    const buf = await client.downloadMedia(st.media, {});
    if (Buffer.isBuffer(buf) && buf.length > 0) {
      return { buffer: buf, mimeType: 'image/jpeg' };
    }
  } else if (st.media instanceof Api.MessageMediaDocument) {
    // Download thumbnail first for fast preview
    const thumb = await client.downloadMedia(st.media, { thumb: 0 }).catch(() => null);
    if (Buffer.isBuffer(thumb) && thumb.length > 0) {
      return { buffer: thumb, mimeType: 'image/jpeg' };
    }
  }
  return null;
}
