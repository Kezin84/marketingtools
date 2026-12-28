import { sendingAs } from '../autoReply/sentBy';
import { getDb, keepWatching } from '../db/firebase';
import type { ScheduledCampaignDoc } from '../types';
import { accountManager, delay } from '../telegram/accountManager';
import { sendTelegramPost, type TelegramSendError } from '../telegram/messageSender';
import { trackCampaign } from '../telegram/postRuns';
import { expandSpin } from '../utils/spintax';

const runningCampaignIds = new Set<string>();
const cachedEnabledCampaigns = new Map<string, ScheduledCampaignDoc>();
let tickTimer: NodeJS.Timeout | null = null;
let unsubCampaigns: (() => void) | null = null;

export function startRecurringScheduler(): void {
  if (tickTimer) return;
  console.log(
    '[Scheduler] Khởi động bộ lập lịch định kỳ (dùng onSnapshot RAM — 0 lượt đọc poll)...'
  );

  const db = getDb();
  unsubCampaigns = keepWatching('[Scheduler]', (onError) =>
    db
      .collection('scheduled_campaigns')
      .where('enabled', '==', true)
      .onSnapshot((snap) => {
        cachedEnabledCampaigns.clear();
        for (const doc of snap.docs) {
          cachedEnabledCampaigns.set(doc.id, {
            id: doc.id,
            ...(doc.data() as Omit<ScheduledCampaignDoc, 'id'>),
          });
        }
      }, onError)
  );

  tickTimer = setInterval(() => {
    void checkDueCampaignsInMemory();
  }, 15_000);
}

export function stopRecurringScheduler(): void {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  unsubCampaigns?.();
  unsubCampaigns = null;
}

async function checkDueCampaignsInMemory(): Promise<void> {
  const now = Date.now();
  for (const campaign of cachedEnabledCampaigns.values()) {
    if (runningCampaignIds.has(campaign.id)) continue;
    if (!campaign.enabled || !campaign.nextRunAt || campaign.nextRunAt > now) continue;
    void executeCampaign(campaign, false);
  }
}

export async function executeCampaignById(campaignId: string): Promise<{
  sent: number;
  failed: number;
  summary: string;
}> {
  const db = getDb();
  const snap = await db.collection('scheduled_campaigns').doc(campaignId).get();
  if (!snap.exists) {
    throw new Error('Không tìm thấy lịch hẹn này');
  }
  const campaign = {
    id: snap.id,
    ...(snap.data() as Omit<ScheduledCampaignDoc, 'id'>),
  };
  return executeCampaign(campaign, true);
}

async function executeCampaign(
  campaign: ScheduledCampaignDoc,
  manualTrigger: boolean
): Promise<{ sent: number; failed: number; summary: string }> {
  if (runningCampaignIds.has(campaign.id)) {
    throw new Error('Chiến dịch này đang trong quá trình gửi');
  }

  runningCampaignIds.add(campaign.id);
  const db = getDb();
  const campaignRef = db.collection('scheduled_campaigns').doc(campaign.id);
  const startedAt = Date.now();
  let sent = 0;
  let failed = 0;
  let track: ReturnType<typeof trackCampaign> | null = null;
  const targetResults: Array<{
    accountId: string;
    chatId: string;
    chatTitle: string;
    status: 'sent' | 'failed';
    messageIds?: number[];
    error?: string;
  }> = [];

  try {
    const tz = campaign.timezone || 'Asia/Ho_Chi_Minh';
    // Guard against firing overdue campaigns after their configured endDate
    if (!manualTrigger && campaign.endDate) {
      const endLimitMs = ymdToEndOfDayMs(campaign.endDate, tz);
      if (endLimitMs !== null && startedAt > endLimitMs) {
        const expiredSummary = `Đã kết thúc theo ngày dừng (${campaign.endDate})`;
        await campaignRef.set(
          {
            enabled: false,
            nextRunAt: null,
            lastRunSummary: expiredSummary,
            updatedAt: Date.now(),
          },
          { merge: true }
        );
        return { sent: 0, failed: 0, summary: expiredSummary };
      }
    }

    // Resolve active post from optional multi-post script (rotates on every run!)
    const validScriptPosts = Array.isArray(campaign.scriptPosts)
      ? campaign.scriptPosts.filter(
          (p) => Boolean((p?.html || '').trim() || (p?.attachments && p.attachments.length > 0))
        )
      : [];
    let pickedPostIdx = 0;
    let nextScriptIndex: number | undefined;
    let activeHtml = campaign.html;
    let activeAttachments = campaign.attachments || [];
    let activeLinkPreview = campaign.linkPreview !== false;
    let activeSilent = Boolean(campaign.silent);
    let activeInvertMedia = Boolean(campaign.invertMedia);
    let scriptTag = '';

    if (validScriptPosts.length > 0) {
      const curCursor = Math.max(0, Math.floor(Number(campaign.scriptNextIndex || 0)));
      if (campaign.scriptRotationMode === 'random' && validScriptPosts.length > 1) {
        const lastIdx = (curCursor + validScriptPosts.length - 1) % validScriptPosts.length;
        let rnd = Math.floor(Math.random() * validScriptPosts.length);
        if (rnd === lastIdx) rnd = (rnd + 1) % validScriptPosts.length;
        pickedPostIdx = rnd;
      } else {
        pickedPostIdx = curCursor % validScriptPosts.length;
      }
      const chosen = validScriptPosts[pickedPostIdx];
      activeHtml = chosen.html || '';
      activeAttachments = chosen.attachments || [];
      activeLinkPreview = chosen.linkPreview !== false;
      activeSilent = Boolean(chosen.silent);
      activeInvertMedia = Boolean(chosen.invertMedia);
      nextScriptIndex = (pickedPostIdx + 1) % validScriptPosts.length;
      if (validScriptPosts.length > 1) {
        scriptTag = `[Bài ${pickedPostIdx + 1}/${validScriptPosts.length}${chosen.label ? ` · ${chosen.label}` : ''}] `;
      }
    }

    // Advance nextRunAt (and script cursor) immediately so overlapping ticks won't double-fire
    if (!manualTrigger) {
      const nextRunAt = computeNextRunAt(campaign, startedAt);
      const keepEnabled = campaign.mode !== 'once_multi' && nextRunAt !== null;
      await campaignRef.set(
        {
          enabled: keepEnabled,
          nextRunAt,
          ...(nextScriptIndex !== undefined ? { scriptNextIndex: nextScriptIndex } : {}),
          lastRunAt: startedAt,
          lastRunSummary: `${scriptTag}Đang gửi...`,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
    } else if (nextScriptIndex !== undefined) {
      await campaignRef.set(
        {
          scriptNextIndex: nextScriptIndex,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
    }

    const targets = campaign.targets || [];
    const minSec = Math.max(2, Number(campaign.delayMinSec || 10));
    const maxSec = Math.max(minSec, Number(campaign.delayMaxSec || 30));

    if (targets.length) {
      track = trackCampaign({
        campaign: campaign.id,
        name: campaign.name,
        post: {
          html: activeHtml,
          attachments: activeAttachments,
          linkPreview: activeLinkPreview,
          silent: activeSilent,
          invertMedia: activeInvertMedia,
        },
        targets,
        minSec,
        maxSec,
      });
    }
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      track?.sending(i);
      try {
        // Check if account is currently in flood wait
        const runtime = accountManager.getRuntime(target.accountId);
        if (runtime.floodWaitUntil && runtime.floodWaitUntil > Date.now()) {
          const remainSec = Math.ceil((runtime.floodWaitUntil - Date.now()) / 1000);
          throw new Error(`Tài khoản đang trong thời gian chờ FloodWait (${remainSec}s)`);
        }

        const res = await sendingAs('post', () =>
          sendTelegramPost(
            target.accountId,
            target.chatId,
            {
              html: expandSpin(activeHtml, { html: true }),
              attachments: activeAttachments,
              linkPreview: activeLinkPreview,
              silent: activeSilent,
              invertMedia: activeInvertMedia,
              topMsgId: target.topMsgId ?? null,
            },
            {
              groupName: target.chatTitle,
              timezone: campaign.timezone || 'Asia/Ho_Chi_Minh',
            }
          )
        );

        sent++;
        targetResults.push({
          accountId: target.accountId,
          chatId: target.chatId,
          chatTitle: target.chatTitle,
          status: 'sent',
          messageIds: res.messageIds,
        });
        track?.sent(i, res.messageIds[0]);
      } catch (err) {
        const tgErr = (err as { telegramError?: TelegramSendError }).telegramError;
        failed++;
        targetResults.push({
          accountId: target.accountId,
          chatId: target.chatId,
          chatTitle: target.chatTitle,
          status: 'failed',
          error: tgErr?.message || (err as Error).message,
        });
        track?.failed(i, tgErr?.message || (err as Error).message);
      }

      // Natural delay between multiple targets
      if (i < targets.length - 1) {
        const waitSec = minSec + Math.random() * (maxSec - minSec);
        await delay(Math.round(waitSec * 1000));
      }
    }

    const summary = `${scriptTag}Hoàn tất: ${sent}/${targets.length} thành công${failed > 0 ? `, ${failed} lỗi` : ''}`;
    await Promise.all([
      campaignRef.set(
        {
          lastRunAt: startedAt,
          lastRunSummary: summary,
          updatedAt: Date.now(),
        },
        { merge: true }
      ),
      campaignRef.collection('logs').add({
        startedAt,
        finishedAt: Date.now(),
        manualTrigger,
        sent,
        failed,
        total: targets.length,
        summary,
        targets: targetResults,
      }),
    ]);

    console.log(`[Scheduler] ${campaign.name}: ${summary}`);
    return { sent, failed, summary };
  } finally {
    track?.finish();
    runningCampaignIds.delete(campaign.id);
  }
}

export function computeNextRunAt(
  campaign: Pick<
    ScheduledCampaignDoc,
    | 'mode'
    | 'timeOfDay'
    | 'timeSlots'
    | 'daysOfWeek'
    | 'intervalMinutes'
    | 'startDate'
    | 'endDate'
    | 'timezone'
  >,
  fromMs = Date.now()
): number | null {
  if (campaign.mode === 'once_multi') {
    return null;
  }

  const tz = campaign.timezone || 'Asia/Ho_Chi_Minh';
  const validStartYmd = isValidYmd(campaign.startDate) ? campaign.startDate : null;
  const validEndYmd = isValidYmd(campaign.endDate) ? campaign.endDate : null;
  const endLimitMs = validEndYmd ? ymdToEndOfDayMs(validEndYmd, tz) : null;

  if (campaign.mode === 'interval') {
    const mins = Math.max(5, Number(campaign.intervalMinutes || 60));
    const stepMs = mins * 60_000;
    let candidate = fromMs + stepMs;
    if (validStartYmd) {
      const sp = parseYmd(validStartYmd)!;
      const startSlot = parseHm(campaign.timeOfDay) || { hh: 0, mm: 0 };
      const startAnchorMs = zonedDateTimeToUtcMs(
        sp.year,
        sp.month,
        sp.day,
        startSlot.hh,
        startSlot.mm,
        tz
      );
      if (candidate < startAnchorMs) {
        candidate = startAnchorMs;
      }
    }
    if (endLimitMs !== null && candidate > endLimitMs) {
      return null;
    }
    return candidate;
  }

  // Daily or Weekly using Asia/Ho_Chi_Minh (UTC+7) or configured timezone
  const slots = normalizeTimeSlots(campaign.timeSlots, campaign.timeOfDay);
  const allowedDays =
    campaign.mode === 'weekly' && Array.isArray(campaign.daysOfWeek) && campaign.daysOfWeek.length > 0
      ? new Set(campaign.daysOfWeek.map(Number))
      : null;

  const todayParts = getZonedParts(new Date(fromMs), tz);
  const todayYmd = formatYmd(todayParts.year, todayParts.month, todayParts.day);
  const scanStartYmd =
    validStartYmd && validStartYmd > todayYmd ? validStartYmd : todayYmd;

  if (validEndYmd && scanStartYmd > validEndYmd) {
    return null;
  }

  const baseParts = parseYmd(scanStartYmd)!;

  // Scan day-by-day up to 14 days ahead to find the exact next matching wall-clock timestamp
  for (let dayOffset = 0; dayOffset <= 14; dayOffset++) {
    const probe = new Date(
      Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + dayOffset, 12, 0, 0)
    );
    const parts = getZonedParts(probe, tz);
    const probeYmd = formatYmd(parts.year, parts.month, parts.day);
    if (validEndYmd && probeYmd > validEndYmd) {
      return null;
    }
    if (allowedDays && !allowedDays.has(parts.weekday)) {
      continue;
    }
    for (const slot of slots) {
      const candidateMs = zonedDateTimeToUtcMs(
        parts.year,
        parts.month,
        parts.day,
        slot.hh,
        slot.mm,
        tz
      );
      if (candidateMs > fromMs + 30_000) {
        if (endLimitMs !== null && candidateMs > endLimitMs) {
          return null;
        }
        return candidateMs;
      }
    }
  }
  return null;
}

function isValidYmd(v?: string | null): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function parseYmd(ymd: string): { year: number; month: number; day: number } | null {
  if (!isValidYmd(ymd)) return null;
  const [year, month, day] = ymd.split('-').map(Number);
  if (!year || !month || !day) return null;
  return { year, month, day };
}

function formatYmd(year: number, month: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

function parseHm(v?: string | null): { hh: number; mm: number } | null {
  if (typeof v !== 'string' || !/^\d{2}:\d{2}$/.test(v)) return null;
  const [hh, mm] = v.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return { hh, mm };
}

function normalizeTimeSlots(
  timeSlots?: string[],
  fallbackTimeOfDay?: string
): Array<{ hh: number; mm: number }> {
  const raw =
    Array.isArray(timeSlots) && timeSlots.length > 0
      ? timeSlots
      : [fallbackTimeOfDay || '09:00'];
  const map = new Map<number, { hh: number; mm: number }>();
  for (const item of raw) {
    const parsed = parseHm(item);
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

function ymdToEndOfDayMs(ymd: string, timeZone: string): number | null {
  const parsed = parseYmd(ymd);
  if (!parsed) return null;
  return zonedDateTimeToUtcMs(parsed.year, parsed.month, parsed.day, 23, 59, timeZone) + 59_999;
}

function getZonedParts(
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

function zonedDateTimeToUtcMs(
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
