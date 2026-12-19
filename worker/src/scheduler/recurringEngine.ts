import { getDb } from '../db/firebase';
import type { ScheduledCampaignDoc } from '../types';
import { accountManager, delay } from '../telegram/accountManager';
import { sendTelegramPost, type TelegramSendError } from '../telegram/messageSender';

const runningCampaignIds = new Set<string>();
const cachedEnabledCampaigns = new Map<string, ScheduledCampaignDoc>();
let tickTimer: NodeJS.Timeout | null = null;
let unsubCampaigns: (() => void) | null = null;

export function startRecurringScheduler(): void {
  if (tickTimer) return;
  console.log('[Scheduler] Khởi động bộ lập lịch định kỳ (dùng onSnapshot RAM — 0 lượt đọc poll)...');

  const db = getDb();
  unsubCampaigns = db
    .collection('scheduled_campaigns')
    .where('enabled', '==', true)
    .onSnapshot(
      (snap) => {
        cachedEnabledCampaigns.clear();
        for (const doc of snap.docs) {
          cachedEnabledCampaigns.set(doc.id, {
            id: doc.id,
            ...(doc.data() as Omit<ScheduledCampaignDoc, 'id'>),
          });
        }
      },
      (err) => {
        console.warn('[Scheduler] Lỗi lắng nghe lịch định kỳ:', err.message);
      }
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
  const targetResults: Array<{
    accountId: string;
    chatId: string;
    chatTitle: string;
    status: 'sent' | 'failed';
    messageIds?: number[];
    error?: string;
  }> = [];

  try {
    // Advance nextRunAt immediately so overlapping ticks won't double-fire
    if (!manualTrigger) {
      const nextRunAt = computeNextRunAt(campaign, startedAt);
      const keepEnabled = campaign.mode !== 'once_multi' && nextRunAt !== null;
      await campaignRef.set(
        {
          enabled: keepEnabled,
          nextRunAt,
          lastRunAt: startedAt,
          lastRunSummary: 'Đang gửi...',
          updatedAt: Date.now(),
        },
        { merge: true }
      );
    }

    const targets = campaign.targets || [];
    const minSec = Math.max(2, Number(campaign.delayMinSec || 10));
    const maxSec = Math.max(minSec, Number(campaign.delayMaxSec || 30));

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      try {
        // Check if account is currently in flood wait
        const runtime = accountManager.getRuntime(target.accountId);
        if (runtime.floodWaitUntil && runtime.floodWaitUntil > Date.now()) {
          const remainSec = Math.ceil((runtime.floodWaitUntil - Date.now()) / 1000);
          throw new Error(`Tài khoản đang trong thời gian chờ FloodWait (${remainSec}s)`);
        }

        const res = await sendTelegramPost(
          target.accountId,
          target.chatId,
          {
            html: campaign.html,
            attachments: campaign.attachments || [],
            linkPreview: campaign.linkPreview !== false,
            silent: Boolean(campaign.silent),
            invertMedia: Boolean(campaign.invertMedia),
            topMsgId: target.topMsgId ?? null,
          },
          {
            groupName: target.chatTitle,
            timezone: campaign.timezone || 'Asia/Ho_Chi_Minh',
          }
        );

        sent++;
        targetResults.push({
          accountId: target.accountId,
          chatId: target.chatId,
          chatTitle: target.chatTitle,
          status: 'sent',
          messageIds: res.messageIds,
        });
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
      }

      // Natural delay between multiple targets
      if (i < targets.length - 1) {
        const waitSec = minSec + Math.random() * (maxSec - minSec);
        await delay(Math.round(waitSec * 1000));
      }
    }

    const summary = `Hoàn tất: ${sent}/${targets.length} thành công${failed > 0 ? `, ${failed} lỗi` : ''}`;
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
    runningCampaignIds.delete(campaign.id);
  }
}

export function computeNextRunAt(
  campaign: Pick<
    ScheduledCampaignDoc,
    'mode' | 'timeOfDay' | 'daysOfWeek' | 'intervalMinutes' | 'timezone'
  >,
  fromMs = Date.now()
): number | null {
  if (campaign.mode === 'once_multi') {
    return null;
  }

  if (campaign.mode === 'interval') {
    const mins = Math.max(5, Number(campaign.intervalMinutes || 60));
    return fromMs + mins * 60_000;
  }

  // Daily or Weekly using Asia/Ho_Chi_Minh (UTC+7) or configured offset
  const tz = campaign.timezone || 'Asia/Ho_Chi_Minh';
  const [hh, mm] = (campaign.timeOfDay || '09:00').split(':').map((n) => Number(n) || 0);
  const allowedDays =
    campaign.mode === 'weekly' && Array.isArray(campaign.daysOfWeek) && campaign.daysOfWeek.length > 0
      ? new Set(campaign.daysOfWeek.map(Number))
      : null;

  // Scan day-by-day up to 14 days ahead to find the exact next matching wall-clock timestamp
  const baseDate = new Date(fromMs);
  for (let dayOffset = 0; dayOffset <= 14; dayOffset++) {
    const probe = new Date(baseDate.getTime() + dayOffset * 86_400_000);
    const parts = getZonedParts(probe, tz);
    if (allowedDays && !allowedDays.has(parts.weekday)) {
      continue;
    }
    const candidateMs = zonedDateTimeToUtcMs(
      parts.year,
      parts.month,
      parts.day,
      hh,
      mm,
      tz
    );
    if (candidateMs > fromMs + 30_000) {
      return candidateMs;
    }
  }
  return fromMs + 86_400_000;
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
