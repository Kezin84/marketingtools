import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Api } from 'teleproto';
import { sendingAs } from '../autoReply/sentBy';
import { env } from '../config/env';
import { getDb } from '../db/firebase';
import { localVault } from '../db/localStore';
import { computeNextRunAt } from '../scheduler/recurringEngine';
import type {
  CampaignTarget,
  PlaybookBatchContext,
  PlaybookPublishedPostRef,
  PlaybookRunDoc,
  PlaybookStepConfig,
  PlaybookStepDef,
  PlaybookStepLog,
  PlaybookTemplateDoc,
  PostScriptItem,
} from '../types';
import { accountManager, delay } from './accountManager';
import { fetchNativeScheduledMessages } from './dialogSync';
import { sendTelegramPost } from './messageSender';
import { executeSingleAccountSeeding, parseTelegramLink } from './seedingEngine';
import { expandSpintax, postSingleAccountStory, randomInt, shuffleList } from './storyEngine';

interface PlaybooksDiskData {
  templates: PlaybookTemplateDoc[];
  runs: PlaybookRunDoc[];
  batchContexts: Record<string, PlaybookBatchContext>;
}

const dataFile = path.join(env.dataDir, 'playbooks-data.json');
const MAX_RUNS_STORED = 120;
const MAX_BATCH_CONTEXTS_STORED = 60;
const GLOBAL_INTER_ACCOUNT_GAP_MS = 18_000; // Never execute 2 different accounts back-to-back faster than 18s

let storeData: PlaybooksDiskData = {
  templates: [],
  runs: [],
  batchContexts: {},
};

const seedingAutoWaitStartedAt = new Map<string, number>();

function doesStepApplyToAccount(step: PlaybookStepDef, accountId: string): boolean {
  const mode = step.accountScopeMode || 'all';
  const ids = Array.isArray(step.accountScopeIds) ? step.accountScopeIds : [];
  if (mode === 'include') return ids.includes(accountId);
  if (mode === 'exclude') return !ids.includes(accountId);
  return true;
}

function pruneBatchContexts(): void {
  const entries = Object.entries(storeData.batchContexts || {});
  if (entries.length <= MAX_BATCH_CONTEXTS_STORED) return;
  entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
  storeData.batchContexts = Object.fromEntries(entries.slice(0, MAX_BATCH_CONTEXTS_STORED));
}

async function recordBatchPublishedPost(
  run: PlaybookRunDoc,
  step: PlaybookStepDef,
  target: { chatId: string; chatTitle?: string },
  messageId: number
): Promise<PlaybookPublishedPostRef | null> {
  if (!run.batchId || !messageId) return null;
  let username: string | null = null;
  let linkUrl = '';

  const rawChat = String(target.chatId || '').trim();
  if (rawChat.startsWith('@')) {
    username = rawChat.replace(/^@+/, '');
    linkUrl = `https://t.me/${username}/${messageId}`;
  } else {
    try {
      const client = accountManager.requireOnlineClient(run.accountId);
      const peer = await accountManager.resolveInputPeer(client, rawChat);
      const entity = await client.getEntity(peer);
      if (entity instanceof Api.Channel && entity.username) {
        username = entity.username;
        linkUrl = `https://t.me/${entity.username}/${messageId}`;
      } else if (entity instanceof Api.Channel && entity.id) {
        linkUrl = `https://t.me/c/${String(entity.id)}/${messageId}`;
      }
    } catch {
      // Fallback below using raw chatId format
    }
    if (!linkUrl && rawChat.startsWith('-100') && rawChat.length > 4) {
      linkUrl = `https://t.me/c/${rawChat.slice(4)}/${messageId}`;
    }
  }

  if (!linkUrl) return null;

  const ref: PlaybookPublishedPostRef = {
    stepId: step.id,
    stepTitle: step.title,
    accountId: run.accountId,
    accountNick: run.accountNick,
    chatId: rawChat,
    chatTitle: target.chatTitle || rawChat,
    chatUsername: username,
    messageId,
    linkUrl,
    createdAt: Date.now(),
  };

  if (!storeData.batchContexts) storeData.batchContexts = {};
  const ctx = storeData.batchContexts[run.batchId] || {
    batchId: run.batchId,
    templateId: run.templateId,
    publishedPosts: [],
    updatedAt: Date.now(),
  };
  ctx.publishedPosts.push(ref);
  ctx.updatedAt = Date.now();
  storeData.batchContexts[run.batchId] = ctx;
  pruneBatchContexts();
  scheduleSaveToDisk();
  return ref;
}

function resolveEffectivePostConfig(
  cfg: PlaybookStepConfig,
  accountId: string
): { skip: boolean; effective: PlaybookStepConfig } {
  if (cfg.postContentMode !== 'per_account') {
    return { skip: false, effective: cfg };
  }
  const ov = cfg.postPerAccountContent?.[accountId];
  const hasOverrideScript = Boolean(
    ov?.scriptPosts?.some(
      (p) => Boolean((p?.html || '').trim() || (p?.attachments && p.attachments.length > 0))
    )
  );
  const hasOverrideContent = Boolean(
    hasOverrideScript ||
      (ov?.html || '').trim().length > 0 ||
      (ov?.attachments && ov.attachments.length > 0)
  );
  if (!hasOverrideContent && cfg.postPerAccountFallback === 'skip') {
    return { skip: true, effective: cfg };
  }
  if (!ov) {
    return { skip: false, effective: cfg };
  }
  return {
    skip: false,
    effective: {
      ...cfg,
      postHtml: hasOverrideContent ? (ov.html ?? '') : (cfg.postHtml ?? ''),
      postAttachments:
        hasOverrideContent && ov.attachments !== undefined
          ? ov.attachments
          : cfg.postAttachments || [],
      postScriptPosts: hasOverrideScript ? ov.scriptPosts : cfg.postScriptPosts,
      postScriptRotationMode:
        ov.scriptRotationMode !== undefined ? ov.scriptRotationMode : cfg.postScriptRotationMode,
      postLinkPreview: ov.linkPreview !== undefined ? ov.linkPreview : cfg.postLinkPreview,
      postSilent: ov.silent !== undefined ? ov.silent : cfg.postSilent,
      postInvertMedia: ov.invertMedia !== undefined ? ov.invertMedia : cfg.postInvertMedia,
      postDispatchMode: ov.dispatchMode !== undefined ? ov.dispatchMode : cfg.postDispatchMode,
      postNativeSubMode: ov.nativeSubMode !== undefined ? ov.nativeSubMode : cfg.postNativeSubMode,
      postNativeDateTime:
        ov.nativeDateTime !== undefined ? ov.nativeDateTime : cfg.postNativeDateTime,
      postNativeRepeatSec:
        ov.nativeRepeatSec !== undefined ? ov.nativeRepeatSec : cfg.postNativeRepeatSec,
      postBatchTimeMode:
        ov.batchTimeMode !== undefined ? ov.batchTimeMode : cfg.postBatchTimeMode,
      postBatchTimes: ov.batchTimes !== undefined ? ov.batchTimes : cfg.postBatchTimes,
      postBatchIntervalStartTime:
        ov.batchIntervalStartTime !== undefined
          ? ov.batchIntervalStartTime
          : cfg.postBatchIntervalStartTime,
      postBatchIntervalEndTime:
        ov.batchIntervalEndTime !== undefined
          ? ov.batchIntervalEndTime
          : cfg.postBatchIntervalEndTime,
      postBatchRepeatStepMinutes:
        ov.batchRepeatStepMinutes !== undefined
          ? ov.batchRepeatStepMinutes
          : cfg.postBatchRepeatStepMinutes,
      postBatchIntervalContinuous:
        ov.batchIntervalContinuous !== undefined
          ? ov.batchIntervalContinuous
          : cfg.postBatchIntervalContinuous,
      postBatchStartDate:
        ov.batchStartDate !== undefined ? ov.batchStartDate : cfg.postBatchStartDate,
      postBatchEndDate:
        ov.batchEndDate !== undefined ? ov.batchEndDate : cfg.postBatchEndDate,
      postBatchDaysCount:
        ov.batchDaysCount !== undefined ? ov.batchDaysCount : cfg.postBatchDaysCount,
      postBatchJitterMin:
        ov.batchJitterMin !== undefined ? ov.batchJitterMin : cfg.postBatchJitterMin,
      postExcludedSlotKeys:
        ov.excludedSlotKeys !== undefined ? ov.excludedSlotKeys : cfg.postExcludedSlotKeys,
      postCampaignName: ov.campaignName !== undefined ? ov.campaignName : cfg.postCampaignName,
      postRecurringType: ov.recurringType !== undefined ? ov.recurringType : cfg.postRecurringType,
      postTimeOfDay: ov.timeOfDay !== undefined ? ov.timeOfDay : cfg.postTimeOfDay,
      postTimeSlots: ov.timeSlots !== undefined ? ov.timeSlots : cfg.postTimeSlots,
      postDaysOfWeek: ov.daysOfWeek !== undefined ? ov.daysOfWeek : cfg.postDaysOfWeek,
      postIntervalMinutes:
        ov.intervalMinutes !== undefined ? ov.intervalMinutes : cfg.postIntervalMinutes,
      postStartDate: ov.startDate !== undefined ? ov.startDate : cfg.postStartDate,
      postEndDate: ov.endDate !== undefined ? ov.endDate : cfg.postEndDate,
      postOnceMultiDateTime:
        ov.onceMultiDateTime !== undefined ? ov.onceMultiDateTime : cfg.postOnceMultiDateTime,
      postDelayMinSec: ov.delayMinSec !== undefined ? ov.delayMinSec : cfg.postDelayMinSec,
      postDelayMaxSec: ov.delayMaxSec !== undefined ? ov.delayMaxSec : cfg.postDelayMaxSec,
      postTargetChats: ov.targetChats !== undefined ? ov.targetChats : cfg.postTargetChats,
    },
  };
}

function resolveScriptPostsFromConfig(effCfg: PlaybookStepConfig): PostScriptItem[] {
  const valid = Array.isArray(effCfg.postScriptPosts)
    ? effCfg.postScriptPosts.filter(
        (p) => Boolean((p?.html || '').trim() || (p?.attachments && p.attachments.length > 0))
      )
    : [];
  if (valid.length > 0) return valid;
  return [
    {
      id: 'default',
      html: effCfg.postHtml || '',
      attachments: effCfg.postAttachments || [],
      linkPreview: effCfg.postLinkPreview !== false,
      silent: Boolean(effCfg.postSilent),
      invertMedia: Boolean(effCfg.postInvertMedia),
    },
  ];
}

function pickScriptPost(
  posts: PostScriptItem[],
  index: number,
  rotationMode?: 'round_robin' | 'random'
): PostScriptItem {
  if (posts.length <= 1) return posts[0];
  if (rotationMode === 'random') {
    return posts[Math.floor(Math.random() * posts.length)];
  }
  return posts[index % posts.length];
}

function generateVnDailyIntervalTimes(
  startHm: string,
  endHm: string,
  stepMinutes: number
): string[] {
  const parse = (v: string) => {
    if (!/^\d{2}:\d{2}$/.test(v)) return null;
    const [h, m] = v.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
      return null;
    }
    return h * 60 + m;
  };
  const s = parse(startHm);
  const e = parse(endHm);
  const step = Math.max(5, Math.floor(Number(stepMinutes) || 60));
  if (s === null || e === null || e < s) return [];
  const pad = (n: number) => String(n).padStart(2, '0');
  const out: string[] = [];
  for (let cur = s; cur <= e && out.length < 96; cur += step) {
    out.push(`${pad(Math.floor(cur / 60))}:${pad(cur % 60)}`);
  }
  return out;
}

let tickTimer: NodeJS.Timeout | null = null;
let saveTimer: NodeJS.Timeout | null = null;
let isTickExecuting = false;
let lastGlobalActionAt = 0;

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

export function buildBuiltInPlaybookTemplates(): PlaybookTemplateDoc[] {
  const now = Date.now();
  return [
    {
      id: 'preset_warmup_7d',
      name: 'Nuôi nick thường mới 7 ngày (Warm-up an toàn)',
      description:
        'Quy trình nuôi tài khoản Telegram mới từng bước: kiểm tra sức khoẻ, xem Story & đọc tin tạo độ trust, sau đó mới đăng Story và tương tác nhẹ có giãn cách an toàn.',
      category: 'warmup',
      isBuiltIn: true,
      defaultAccountStaggerMinSec: 90,
      defaultAccountStaggerMaxSec: 210,
      activeHourStart: 8,
      activeHourEnd: 22,
      steps: [
        {
          id: 'w_step_1',
          title: 'Kiểm tra @SpamBot & trạng thái Thường/Premium',
          description: 'Đồng bộ hồ sơ và xác nhận tài khoản sạch trước khi bắt đầu nuôi.',
          type: 'health_check',
          executionMode: 'auto',
          delayAfterMinSec: 30,
          delayAfterMaxSec: 75,
          config: { autoPauseOnRestrict: true },
        },
        {
          id: 'w_step_2',
          title: 'Nuôi nick nhẹ — Đọc tin & Xem Story danh bạ',
          description: 'Tạo hành vi người dùng thật (đọc vài hộp thoại & lướt xem Story) không spam.',
          type: 'warm_up',
          executionMode: 'auto',
          delayAfterMinSec: 40,
          delayAfterMaxSec: 90,
          config: {
            warmUpReadDialogsCount: 4,
            warmUpViewStoriesCount: 4,
            warmUpReactStories: false,
          },
        },
        {
          id: 'w_step_3',
          title: 'Nghỉ 1 ngày (chờ sang 09:00 hôm sau)',
          description: 'Giãn cách tự nhiên giữa các ngày nuôi để giữ độ tin cậy cho nick.',
          type: 'wait',
          executionMode: 'auto',
          config: { waitUntilTime: '09:00' },
        },
        {
          id: 'w_step_4',
          title: 'Duyệt cập nhật Bio / Hồ sơ nhân vật (SOP)',
          description: 'Kiểm tra lại avatar, tên hiển thị & mô tả phù hợp vai trò trước khi mở tương tác.',
          type: 'manual_sop',
          executionMode: 'manual',
          delayAfterMinSec: 30,
          delayAfterMaxSec: 60,
          config: {
            sopChecklist: [
              'Kiểm tra đã gắn Proxy riêng nếu là đầu số nước ngoài (+1, +63...)',
              'Kiểm tra ảnh đại diện rõ nét, tự nhiên',
              'Cập nhật Bio ngắn gọn (chưa nhồi link ngay ngày đầu)',
            ],
          },
        },
        {
          id: 'w_step_5',
          title: 'Nuôi nick nâng cao — Xem & thả nhẹ Story',
          description: 'Xem Story và thả cảm xúc nhẹ cho các liên hệ để tăng tương tác 2 chiều.',
          type: 'warm_up',
          executionMode: 'auto',
          delayAfterMinSec: 45,
          delayAfterMaxSec: 120,
          config: {
            warmUpReadDialogsCount: 5,
            warmUpViewStoriesCount: 6,
            warmUpReactStories: true,
          },
        },
        {
          id: 'w_step_6',
          title: 'Kiểm tra lại @SpamBot — Sẵn sàng vận hành',
          description: 'Đảm bảo nick vẫn sạch 100% trước khi đưa vào quy trình bán hàng/seeding.',
          type: 'health_check',
          executionMode: 'auto',
          config: { autoPauseOnRestrict: true },
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset_daily_sales',
      name: 'Quy trình vận hành bán hàng hàng ngày (Daily Routine)',
      description:
        'Chuỗi vận hành mỗi ngày cho dàn acc: Check SpamBot sáng → Warm-up → Đăng Story → Đăng bài nhóm (chờ duyệt) → Tổng kết inbox & CRM.',
      category: 'daily',
      isBuiltIn: true,
      defaultAccountStaggerMinSec: 60,
      defaultAccountStaggerMaxSec: 150,
      activeHourStart: 8,
      activeHourEnd: 22,
      steps: [
        {
          id: 'd_step_1',
          title: 'Kiểm tra sức khỏe acc đầu ngày',
          description: 'Cập nhật Thường/Premium & kiểm tra hạn chế từ @SpamBot.',
          type: 'health_check',
          executionMode: 'auto',
          delayAfterMinSec: 25,
          delayAfterMaxSec: 60,
          config: { autoPauseOnRestrict: true },
        },
        {
          id: 'd_step_2',
          title: 'Khởi động tương tác nhẹ đầu ngày',
          description: 'Lướt đọc hộp thoại và xem Story giúp acc hoạt động tự nhiên trước khi đăng bài.',
          type: 'warm_up',
          executionMode: 'auto',
          delayAfterMinSec: 30,
          delayAfterMaxSec: 75,
          config: {
            warmUpReadDialogsCount: 3,
            warmUpViewStoriesCount: 3,
            warmUpReactStories: true,
          },
        },
        {
          id: 'd_step_3',
          title: 'Duyệt & Đăng Story hôm nay',
          description: 'Chỉnh ảnh/video & caption Story trong cấu hình bước này rồi bấm Duyệt để đăng.',
          type: 'post_story',
          executionMode: 'manual',
          delayAfterMinSec: 45,
          delayAfterMaxSec: 90,
          config: {
            storyMedia: null,
            storyCaptionHtml: '{Chào buổi sáng cả nhà!|Hôm nay có nhiều ưu đãi mới!} Liên hệ mình tư vấn nhé.',
            storyPrivacy: 'all',
            storyPeriodHours: 24,
            storyPinned: false,
            storyNoforwards: false,
          },
        },
        {
          id: 'd_step_4',
          title: 'Đăng bài vào nhóm mục tiêu (Duyệt tay)',
          description: 'Nhập danh sách nhóm (@username hoặc chatId) và nội dung bài đăng trước khi duyệt chạy.',
          type: 'post_group',
          executionMode: 'manual',
          delayAfterMinSec: 30,
          delayAfterMaxSec: 60,
          config: {
            postHtml: '<b>Thông báo ưu đãi hôm nay</b>\nInbox trực tiếp để nhận báo giá chi tiết!',
            postAttachments: [],
            postTargetChats: [],
            postLinkPreview: true,
            postDelayMinSec: 25,
            postDelayMaxSec: 55,
          },
        },
        {
          id: 'd_step_5',
          title: 'Rà soát Hộp thư & Nhắc lịch CRM cuối ngày',
          description: 'Kiểm tra toàn bộ tin chưa đọc, lọc từ khóa bắt khách và hẹn lịch follow-up.',
          type: 'manual_sop',
          executionMode: 'manual',
          config: {
            sopChecklist: [
              'Trả lời toàn bộ DM & Reply trong tab Hộp thư',
              'Kiểm tra tab Lọc từ khóa để nhắn khách tiềm năng mới',
              'Cập nhật ghi chú CRM & đặt nhắc hẹn khách chưa chốt',
            ],
          },
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset_seeding_campaign',
      name: 'Chiến dịch Seeding Link & Đẩy tương tác đa acc',
      description:
        'Đưa link bài viết Telegram chính để dàn acc lần lượt kiểm tra sức khỏe, nghỉ giãn cách an toàn, rồi vào thả cảm xúc & bình luận tự nhiên.',
      category: 'campaign',
      isBuiltIn: true,
      defaultAccountStaggerMinSec: 45,
      defaultAccountStaggerMaxSec: 120,
      activeHourStart: 7,
      activeHourEnd: 23,
      steps: [
        {
          id: 's_step_1',
          title: 'Kiểm tra sức khỏe acc trước khi Seeding',
          description: 'Đảm bảo acc không bị FloodWait hoặc hạn chế spam.',
          type: 'health_check',
          executionMode: 'auto',
          delayAfterMinSec: 20,
          delayAfterMaxSec: 45,
          config: { autoPauseOnRestrict: true },
        },
        {
          id: 's_step_2',
          title: 'Tương tác Link bài viết (Thả React + Bình luận)',
          description: 'Sửa Link Telegram và danh sách bình luận Spintax rồi bấm Duyệt hoặc đổi sang Tự động.',
          type: 'seeding_link',
          executionMode: 'manual',
          delayAfterMinSec: 30,
          delayAfterMaxSec: 60,
          config: {
            seedingLinkUrl: '',
            seedingActionMode: 'both',
            seedingReactionEmojis: ['👍', '❤️', '🔥', '👏'],
            seedingReactionStrategy: 'random',
            seedingComments: [
              '{Bài viết hữu ích quá|Thông tin rất chi tiết|Quá uy tín luôn}!',
              '{Mình quan tâm, cho mình xin thêm thông tin nhé|Inbox tư vấn giúp mình với ạ}',
              '{Đã trải nghiệm và rất hài lòng|Hỗ trợ nhiệt tình lắm cả nhà ơi}',
            ],
            seedingAutoJoin: true,
          },
        },
        {
          id: 's_step_3',
          title: 'Nghỉ hồi acc sau đợt tương tác (30 phút)',
          description: 'Tạo khoảng nghỉ tự nhiên sau khi seeding.',
          type: 'wait',
          executionMode: 'auto',
          config: { waitMinutes: 30 },
        },
        {
          id: 's_step_4',
          title: 'Lướt xem Story giữ hành vi tự nhiên',
          description: 'Xem vài Story sau khi seeding để giống người dùng thật.',
          type: 'warm_up',
          executionMode: 'auto',
          config: {
            warmUpReadDialogsCount: 2,
            warmUpViewStoriesCount: 3,
            warmUpReactStories: false,
          },
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset_post_and_auto_seeding',
      name: 'Đẩy bài chính + Dàn nick phụ Auto-Seeding (Phân vai)',
      description:
        'Quy trình phối hợp đa nick: chỉ định 1–2 nick chính đăng bài nhóm ở Bước 1, sau đó các nick phụ tự động lấy link bài vừa đăng để vào thả cảm xúc & bình luận mồi.',
      category: 'campaign',
      isBuiltIn: true,
      defaultAccountStaggerMinSec: 35,
      defaultAccountStaggerMaxSec: 90,
      activeHourStart: 7,
      activeHourEnd: 23,
      steps: [
        {
          id: 'pa_step_1',
          title: 'Nick chính đăng bài nhóm',
          description:
            'Bấm Sửa để chọn Phạm vi nick (chỉ định 1–2 nick chính), chọn nhóm đích và soạn nội dung bài.',
          type: 'post_group',
          executionMode: 'manual',
          accountScopeMode: 'all',
          accountScopeIds: [],
          delayAfterMinSec: 20,
          delayAfterMaxSec: 45,
          config: {
            postContentMode: 'shared',
            postDispatchMode: 'now',
            postHtml: '',
            postAttachments: [],
            postTargets: [],
            postTargetChats: [],
            postLinkPreview: true,
            postDelayMinSec: 15,
            postDelayMaxSec: 35,
          },
        },
        {
          id: 'pa_step_2',
          title: 'Nghỉ tự nhiên 2–4 phút trước khi kéo tương tác',
          description: 'Tránh thả tương tác quá sát giây vừa đăng bài.',
          type: 'wait',
          executionMode: 'auto',
          config: { waitMinMinutes: 2, waitMaxMinutes: 4 },
        },
        {
          id: 'pa_step_3',
          title: 'Dàn nick phụ Auto-Seeding bài vừa đăng',
          description:
            'Tự lấy link bài vừa đăng ở Bước 1. Đặt Phạm vi nick là "Tất cả TRỪ nick chính" để dàn phụ tự vào đẩy tương tác.',
          type: 'seeding_link',
          executionMode: 'auto',
          accountScopeMode: 'all',
          accountScopeIds: [],
          delayAfterMinSec: 25,
          delayAfterMaxSec: 60,
          config: {
            seedingLinkSource: 'from_batch_post',
            seedingSourceStepId: 'pa_step_1',
            seedingWaitForSourceMaxMin: 30,
            seedingLinkUrl: '',
            seedingActionMode: 'both',
            seedingReactionEmojis: ['👍', '❤️', '🔥', '👏', '😍'],
            seedingReactionStrategy: 'random',
            seedingComments: [
              '{Bài viết chi tiết quá|Thông tin rất hữu ích|Quá chất lượng luôn}!',
              '{Mình quan tâm, cho mình xin thêm thông tin nhé|Tư vấn giúp mình với ạ}',
              '{Đã ủng hộ và rất hài lòng|Rất uy tín cả nhà ơi}',
            ],
            seedingCommentStrategy: 'unique_round_robin',
            seedingAutoJoin: true,
            seedingSimulateTyping: true,
          },
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function loadPlaybooksFromDisk(): void {
  try {
    if (fs.existsSync(dataFile)) {
      const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8')) as Partial<PlaybooksDiskData>;
      const templates = Array.isArray(parsed.templates) ? parsed.templates : [];
      const runs = Array.isArray(parsed.runs) ? parsed.runs : [];
      const batchContexts =
        parsed.batchContexts && typeof parsed.batchContexts === 'object'
          ? parsed.batchContexts
          : {};
      storeData = {
        templates: templates.length > 0 ? templates : buildBuiltInPlaybookTemplates(),
        runs: runs.slice(0, MAX_RUNS_STORED),
        batchContexts,
      };
    } else {
      storeData = {
        templates: buildBuiltInPlaybookTemplates(),
        runs: [],
        batchContexts: {},
      };
      writeStoreToDisk();
    }
    console.log(
      `[Playbooks] Đã nạp ${storeData.templates.length} kịch bản & ${storeData.runs.length} phiên chạy từ ổ cứng.`
    );
  } catch {
    storeData = {
      templates: buildBuiltInPlaybookTemplates(),
      runs: [],
      batchContexts: {},
    };
  }
}

export function startPlaybookScheduler(): void {
  if (tickTimer) return;
  tickTimer = setInterval(() => {
    void tickDuePlaybookRuns();
  }, 10_000);
}

export function stopPlaybookEngine(): void {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeStoreToDisk();
}

export function getPlaybooksStateSnapshot(): {
  templates: PlaybookTemplateDoc[];
  runs: PlaybookRunDoc[];
  runningCount: number;
  awaitingApprovalCount: number;
} {
  let runningCount = 0;
  let awaitingApprovalCount = 0;
  for (const r of storeData.runs) {
    if (r.status === 'running') runningCount++;
    else if (r.status === 'awaiting_approval') awaitingApprovalCount++;
  }
  return {
    templates: storeData.templates,
    runs: storeData.runs,
    runningCount,
    awaitingApprovalCount,
  };
}

export function savePlaybookTemplate(
  input: Partial<PlaybookTemplateDoc> & { name: string; steps: PlaybookStepDef[] }
): PlaybookTemplateDoc {
  const now = Date.now();
  const cleanName = String(input.name || '').trim();
  if (!cleanName) throw new Error('Tên kịch bản không được để trống.');
  const rawSteps = Array.isArray(input.steps) ? input.steps : [];
  if (rawSteps.length === 0) {
    throw new Error('Kịch bản cần có ít nhất 1 bước hành động.');
  }

  const steps: PlaybookStepDef[] = rawSteps.map((s, idx) => ({
    id: s.id || `step_${now}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
    title: String(s.title || `Bước ${idx + 1}`).trim(),
    description: String(s.description || '').trim(),
    type: s.type || 'manual_sop',
    executionMode: s.type === 'manual_sop' ? 'manual' : s.executionMode || 'auto',
    accountScopeMode: s.accountScopeMode || 'all',
    accountScopeIds: Array.isArray(s.accountScopeIds)
      ? Array.from(new Set(s.accountScopeIds.filter(Boolean)))
      : [],
    dayOffset: s.dayOffset !== undefined ? Number(s.dayOffset) : undefined,
    delayAfterMinSec: Math.max(0, Number(s.delayAfterMinSec ?? 25)),
    delayAfterMaxSec: Math.max(
      Math.max(0, Number(s.delayAfterMinSec ?? 25)),
      Number(s.delayAfterMaxSec ?? 65)
    ),
    config: s.config || {},
  }));

  const staggerMin = Math.max(10, Number(input.defaultAccountStaggerMinSec ?? 60));
  const staggerMax = Math.max(staggerMin, Number(input.defaultAccountStaggerMaxSec ?? 180));
  const activeHourStart = Math.max(0, Math.min(23, Number(input.activeHourStart ?? 8)));
  const activeHourEnd = Math.max(activeHourStart + 1, Math.min(24, Number(input.activeHourEnd ?? 22)));

  const existingIdx = input.id ? storeData.templates.findIndex((t) => t.id === input.id) : -1;
  const existing = existingIdx >= 0 ? storeData.templates[existingIdx] : null;

  const doc: PlaybookTemplateDoc = {
    id: existing?.id || `pb_${now}_${crypto.randomBytes(3).toString('hex')}`,
    name: cleanName,
    description: String(input.description || '').trim(),
    category: input.category || 'custom',
    isBuiltIn: existing?.isBuiltIn || false,
    defaultAccountStaggerMinSec: staggerMin,
    defaultAccountStaggerMaxSec: staggerMax,
    activeHourStart,
    activeHourEnd,
    steps,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    storeData.templates[existingIdx] = doc;
  } else {
    storeData.templates.unshift(doc);
  }
  scheduleSaveToDisk();
  return doc;
}

export function deletePlaybookTemplate(templateId: string): { ok: true } {
  storeData.templates = storeData.templates.filter((t) => t.id !== templateId);
  scheduleSaveToDisk();
  return { ok: true };
}

export function resetBuiltInPlaybooks(): PlaybookTemplateDoc[] {
  const presets = buildBuiltInPlaybookTemplates();
  const presetIds = new Set(presets.map((p) => p.id));
  const userTemplates = storeData.templates.filter((t) => !presetIds.has(t.id));
  storeData.templates = [...presets, ...userTemplates];
  scheduleSaveToDisk();
  return storeData.templates;
}

function alignToActiveHours(tsMs: number, startHour: number, endHour: number): number {
  const tzOffsetMs = 7 * 60 * 60 * 1000; // Asia/Ho_Chi_Minh
  const local = new Date(tsMs + tzOffsetMs);
  const h = local.getUTCHours();
  if (h >= startHour && h < endHour) return tsMs;

  if (h < startHour) {
    const todayStart = Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate(),
      startHour,
      randomInt(0, 12),
      0,
      0
    );
    return todayStart - tzOffsetMs;
  }
  // Past endHour -> push to next morning startHour
  const tomorrowStart = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() + 1,
    startHour,
    randomInt(0, 12),
    0,
    0
  );
  return tomorrowStart - tzOffsetMs;
}

function computeNextClockOccurrence(hhmm: string, fromMs: number): number {
  const [hStr, mStr] = String(hhmm || '09:00').split(':');
  const hh = Math.max(0, Math.min(23, Number(hStr) || 9));
  const mm = Math.max(0, Math.min(59, Number(mStr) || 0));
  const tzOffsetMs = 7 * 60 * 60 * 1000;
  const localNow = new Date(fromMs + tzOffsetMs);
  for (let addDay = 0; addDay <= 2; addDay++) {
    const cand = Date.UTC(
      localNow.getUTCFullYear(),
      localNow.getUTCMonth(),
      localNow.getUTCDate() + addDay,
      hh,
      mm,
      0,
      0
    );
    const utcMs = cand - tzOffsetMs;
    if (utcMs > fromMs + 10_000) return utcMs;
  }
  return fromMs + 24 * 60 * 60 * 1000;
}

export interface LaunchPlaybookRunsInput {
  templateId: string;
  accountIds: string[];
  accountStaggerMinSec?: number;
  accountStaggerMaxSec?: number;
  activeHourStart?: number;
  activeHourEnd?: number;
  shuffleAccounts?: boolean;
  startImmediately?: boolean;
}

export function launchPlaybookRuns(input: LaunchPlaybookRunsInput): PlaybookRunDoc[] {
  const template = storeData.templates.find((t) => t.id === input.templateId);
  if (!template) throw new Error('Không tìm thấy kịch bản này.');
  if (!template.steps || template.steps.length === 0) {
    throw new Error('Kịch bản chưa có bước nào.');
  }

  const uniqueIds = Array.from(new Set((input.accountIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('Hãy chọn ít nhất 1 tài khoản để chạy kịch bản.');
  }

  // Smart Auto-Chain ordering: if any seeding step reads links from a post_group step,
  // start accounts responsible for that source post_group step FIRST so seeders receive links smoothly.
  const autoSeedSteps = template.steps.filter(
    (s) => s.type === 'seeding_link' && s.config?.seedingLinkSource === 'from_batch_post'
  );
  let orderedIds: string[];
  if (autoSeedSteps.length > 0) {
    const explicitSourceIds = new Set(
      autoSeedSteps.map((s) => s.config?.seedingSourceStepId).filter(Boolean) as string[]
    );
    const sourcePostSteps = template.steps.filter(
      (s) =>
        s.type === 'post_group' &&
        (explicitSourceIds.size === 0 || explicitSourceIds.has(s.id))
    );
    const posterIds = uniqueIds.filter((accId) =>
      sourcePostSteps.some((st) => doesStepApplyToAccount(st, accId))
    );
    const posterSet = new Set(posterIds);
    const otherIds = uniqueIds.filter((accId) => !posterSet.has(accId));
    orderedIds =
      input.shuffleAccounts !== false
        ? [...shuffleList(posterIds), ...shuffleList(otherIds)]
        : [...posterIds, ...otherIds];
  } else {
    orderedIds = input.shuffleAccounts !== false ? shuffleList(uniqueIds) : uniqueIds;
  }

  // Enforce safe stagger between accounts so accounts NEVER fire simultaneously
  const staggerMinSec = Math.max(
    15,
    Number(input.accountStaggerMinSec ?? template.defaultAccountStaggerMinSec ?? 60)
  );
  const staggerMaxSec = Math.max(
    staggerMinSec,
    Number(input.accountStaggerMaxSec ?? template.defaultAccountStaggerMaxSec ?? 180)
  );
  const activeHourStart = Math.max(0, Math.min(23, Number(input.activeHourStart ?? template.activeHourStart ?? 8)));
  const activeHourEnd = Math.max(
    activeHourStart + 1,
    Math.min(24, Number(input.activeHourEnd ?? template.activeHourEnd ?? 22))
  );

  const now = Date.now();
  const batchId = `pbatch_${now}_${crypto.randomBytes(2).toString('hex')}`;
  const createdRuns: PlaybookRunDoc[] = [];

  let cumulativeOffsetMs = 0;
  for (let i = 0; i < orderedIds.length; i++) {
    const accId = orderedIds[i];
    const acc = localVault.getById(accId);
    if (i > 0) {
      cumulativeOffsetMs += randomInt(staggerMinSec, staggerMaxSec) * 1000;
    }

    const stepsSnapshot = JSON.parse(JSON.stringify(template.steps)) as PlaybookStepDef[];
    const initLogs: PlaybookStepLog[] = [];
    let firstApplicableIdx = 0;
    while (
      firstApplicableIdx < stepsSnapshot.length &&
      !doesStepApplyToAccount(stepsSnapshot[firstApplicableIdx], accId)
    ) {
      const skippedSt = stepsSnapshot[firstApplicableIdx];
      initLogs.unshift({
        id: `plog_${now}_${i}_${firstApplicableIdx}`,
        stepIndex: firstApplicableIdx,
        stepId: skippedSt.id,
        stepTitle: skippedSt.title,
        stepType: skippedSt.type,
        status: 'skipped',
        message: 'Bỏ qua tự động (bước không nằm trong phạm vi của tài khoản này).',
        at: now,
      });
      firstApplicableIdx++;
    }

    const allSkipped = firstApplicableIdx >= stepsSnapshot.length;
    const firstStep = !allSkipped ? stepsSnapshot[firstApplicableIdx] : null;
    const isManualFirst = Boolean(
      firstStep && (firstStep.executionMode === 'manual' || firstStep.type === 'manual_sop')
    );

    const scheduledAt = input.startImmediately
      ? now + cumulativeOffsetMs
      : alignToActiveHours(now + cumulativeOffsetMs, activeHourStart, activeHourEnd);

    const run: PlaybookRunDoc = {
      id: `prun_${now}_${i}_${crypto.randomBytes(2).toString('hex')}`,
      batchId,
      templateId: template.id,
      templateName: template.name,
      accountId: accId,
      accountNick: acc?.nick || accId,
      accountColor: acc?.color || '#38bdf8',
      status: allSkipped
        ? 'completed'
        : isManualFirst && i === 0
          ? 'awaiting_approval'
          : 'running',
      stepsSnapshot,
      currentStepIndex: firstApplicableIdx,
      accountIndex: i,
      approvedStepIndex: null,
      activeHourStart,
      activeHourEnd,
      nextStepAt: allSkipped || (isManualFirst && i === 0) ? null : scheduledAt,
      waitingReason: allSkipped
        ? null
        : isManualFirst && i === 0
          ? `Chờ bạn duyệt bước ${firstApplicableIdx + 1}: ${firstStep!.title}`
          : i === 0
            ? `Sẵn sàng chạy bước ${firstApplicableIdx + 1}...`
            : `Giãn cách an toàn +${Math.round(cumulativeOffsetMs / 1000)}s sau acc trước (tránh bị ban)`,
      lastError: null,
      logs: initLogs,
      createdAt: now,
      startedAt: now,
      finishedAt: allSkipped ? now : null,
      updatedAt: now,
    };

    createdRuns.push(run);
    storeData.runs.unshift(run);
  }

  if (storeData.runs.length > MAX_RUNS_STORED) {
    storeData.runs = storeData.runs.slice(0, MAX_RUNS_STORED);
  }
  scheduleSaveToDisk();

  // Trigger an immediate check for the first ready run
  setTimeout(() => {
    void tickDuePlaybookRuns();
  }, 500);

  return createdRuns;
}

export interface LaunchComposerPlaybookEntry {
  accountId: string;
  templateId: string;
  stepConfig: PlaybookStepConfig;
  stepTitle?: string;
  executionMode?: 'auto' | 'manual';
}

export interface LaunchComposerPlaybookInput {
  entries: LaunchComposerPlaybookEntry[];
  accountStaggerMinSec?: number;
  accountStaggerMaxSec?: number;
  activeHourStart?: number;
  activeHourEnd?: number;
  shuffleAccounts?: boolean;
  startImmediately?: boolean;
}

/**
 * Launches Playbook runs directly from Soạn & Đăng bài with per-account injected post_group configs.
 * Does NOT overwrite the stored Playbook templates unless user explicitly saves back to template.
 */
export function launchComposerPlaybookRuns(
  input: LaunchComposerPlaybookInput
): PlaybookRunDoc[] {
  const rawEntries = Array.isArray(input.entries)
    ? input.entries.filter((e) => Boolean(e?.accountId && e?.templateId))
    : [];
  if (rawEntries.length === 0) {
    throw new Error('Hãy chọn ít nhất 1 tài khoản và mẫu kịch bản để chạy.');
  }

  // Dedupe by accountId preserving first entry
  const seenAcc = new Set<string>();
  const deduped: LaunchComposerPlaybookEntry[] = [];
  for (const e of rawEntries) {
    if (seenAcc.has(e.accountId)) continue;
    seenAcc.add(e.accountId);
    deduped.push(e);
  }

  const ordered =
    input.shuffleAccounts ? shuffleList(deduped) : deduped;

  const firstTpl = storeData.templates.find((t) => t.id === ordered[0].templateId);
  const staggerMinSec = Math.max(
    15,
    Number(input.accountStaggerMinSec ?? firstTpl?.defaultAccountStaggerMinSec ?? 45)
  );
  const staggerMaxSec = Math.max(
    staggerMinSec,
    Number(input.accountStaggerMaxSec ?? firstTpl?.defaultAccountStaggerMaxSec ?? 120)
  );

  const now = Date.now();
  const batchId = `pbatch_${now}_${crypto.randomBytes(2).toString('hex')}`;
  const createdRuns: PlaybookRunDoc[] = [];

  let cumulativeOffsetMs = 0;
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    const template = storeData.templates.find((t) => t.id === entry.templateId);
    if (!template) {
      throw new Error(`Không tìm thấy mẫu kịch bản (${entry.templateId}).`);
    }
    const acc = localVault.getById(entry.accountId);
    if (i > 0) {
      cumulativeOffsetMs += randomInt(staggerMinSec, staggerMaxSec) * 1000;
    }

    const activeHourStart = Math.max(
      0,
      Math.min(23, Number(input.activeHourStart ?? template.activeHourStart ?? 8))
    );
    const activeHourEnd = Math.max(
      activeHourStart + 1,
      Math.min(24, Number(input.activeHourEnd ?? template.activeHourEnd ?? 22))
    );

    const stepsSnapshot = JSON.parse(JSON.stringify(template.steps)) as PlaybookStepDef[];
    const injectedMode = entry.executionMode || 'auto';
    let targetStepIdx = stepsSnapshot.findIndex(
      (s) => s.type === 'post_group' && doesStepApplyToAccount(s, entry.accountId)
    );
    if (targetStepIdx === -1) {
      targetStepIdx = stepsSnapshot.findIndex((s) => s.type === 'post_group');
    }

    if (targetStepIdx >= 0) {
      const existing = stepsSnapshot[targetStepIdx];
      stepsSnapshot[targetStepIdx] = {
        ...existing,
        title: entry.stepTitle || existing.title,
        executionMode: injectedMode,
        accountScopeMode: 'all',
        accountScopeIds: [],
        config: {
          ...existing.config,
          ...entry.stepConfig,
          postContentMode: 'shared',
        },
      };
    } else {
      stepsSnapshot.push({
        id: `step_composer_${now}_${i}`,
        title: entry.stepTitle || 'Đăng bài nhóm (từ Soạn & Đăng bài)',
        description: 'Gắn trực tiếp nội dung, kịch bản bài & nhóm đích từ Soạn & Đăng bài.',
        type: 'post_group',
        executionMode: injectedMode,
        accountScopeMode: 'all',
        accountScopeIds: [],
        delayAfterMinSec: 20,
        delayAfterMaxSec: 45,
        config: {
          ...entry.stepConfig,
          postContentMode: 'shared',
        },
      });
    }

    const initLogs: PlaybookStepLog[] = [];
    let firstApplicableIdx = 0;
    while (
      firstApplicableIdx < stepsSnapshot.length &&
      !doesStepApplyToAccount(stepsSnapshot[firstApplicableIdx], entry.accountId)
    ) {
      const skippedSt = stepsSnapshot[firstApplicableIdx];
      initLogs.unshift({
        id: `plog_${now}_${i}_${firstApplicableIdx}`,
        stepIndex: firstApplicableIdx,
        stepId: skippedSt.id,
        stepTitle: skippedSt.title,
        stepType: skippedSt.type,
        status: 'skipped',
        message: 'Bỏ qua tự động (bước không nằm trong phạm vi của tài khoản này).',
        at: now,
      });
      firstApplicableIdx++;
    }

    const allSkipped = firstApplicableIdx >= stepsSnapshot.length;
    const firstStep = !allSkipped ? stepsSnapshot[firstApplicableIdx] : null;
    const isManualFirst = Boolean(
      firstStep && (firstStep.executionMode === 'manual' || firstStep.type === 'manual_sop')
    );

    const scheduledAt =
      input.startImmediately !== false
        ? now + cumulativeOffsetMs
        : alignToActiveHours(now + cumulativeOffsetMs, activeHourStart, activeHourEnd);

    const run: PlaybookRunDoc = {
      id: `prun_${now}_${i}_${crypto.randomBytes(2).toString('hex')}`,
      batchId,
      templateId: template.id,
      templateName: template.name,
      accountId: entry.accountId,
      accountNick: acc?.nick || entry.accountId,
      accountColor: acc?.color || '#38bdf8',
      status: allSkipped
        ? 'completed'
        : isManualFirst && i === 0
          ? 'awaiting_approval'
          : 'running',
      stepsSnapshot,
      currentStepIndex: firstApplicableIdx,
      accountIndex: i,
      approvedStepIndex: null,
      activeHourStart,
      activeHourEnd,
      nextStepAt: allSkipped || (isManualFirst && i === 0) ? null : scheduledAt,
      waitingReason: allSkipped
        ? null
        : isManualFirst && i === 0
          ? `Chờ bạn duyệt bước ${firstApplicableIdx + 1}: ${firstStep!.title}`
          : i === 0
            ? `Sẵn sàng chạy bước ${firstApplicableIdx + 1}...`
            : `Giãn cách an toàn +${Math.round(cumulativeOffsetMs / 1000)}s sau acc trước`,
      lastError: null,
      logs: initLogs,
      createdAt: now,
      startedAt: now,
      finishedAt: allSkipped ? now : null,
      updatedAt: now,
    };

    createdRuns.push(run);
    storeData.runs.unshift(run);
  }

  if (storeData.runs.length > MAX_RUNS_STORED) {
    storeData.runs = storeData.runs.slice(0, MAX_RUNS_STORED);
  }
  scheduleSaveToDisk();

  setTimeout(() => {
    void tickDuePlaybookRuns();
  }, 500);

  return createdRuns;
}

export type PlaybookRunControlAction =
  | 'approve_step'
  | 'run_step_now'
  | 'skip_step'
  | 'retry_step'
  | 'jump_to_step'
  | 'toggle_sop_check'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'delete';

export async function controlPlaybookRun(
  runId: string,
  action: PlaybookRunControlAction,
  opts?: { stepIndex?: number; checkIndex?: number }
): Promise<{ ok: true; run?: PlaybookRunDoc }> {
  const idx = storeData.runs.findIndex((r) => r.id === runId);
  if (idx === -1) throw new Error('Không tìm thấy phiên chạy kịch bản này.');
  const run = storeData.runs[idx];

  if (action === 'delete') {
    storeData.runs.splice(idx, 1);
    scheduleSaveToDisk();
    return { ok: true };
  }

  if (action === 'toggle_sop_check') {
    const sIdx =
      typeof opts?.stepIndex === 'number' ? opts.stepIndex : run.currentStepIndex;
    const cIdx = Number(opts?.checkIndex);
    const targetStep = run.stepsSnapshot[sIdx];
    if (targetStep && Number.isInteger(cIdx) && cIdx >= 0) {
      targetStep.config = targetStep.config || {};
      const list = Array.isArray(targetStep.config.sopCheckedIndices)
        ? [...targetStep.config.sopCheckedIndices]
        : [];
      const pos = list.indexOf(cIdx);
      if (pos >= 0) list.splice(pos, 1);
      else list.push(cIdx);
      targetStep.config.sopCheckedIndices = list.sort((a, b) => a - b);
      run.updatedAt = Date.now();
      scheduleSaveToDisk();
    }
    return { ok: true, run };
  }

  if (action === 'jump_to_step') {
    const targetIndex = Number(opts?.stepIndex);
    if (
      !Number.isInteger(targetIndex) ||
      targetIndex < 0 ||
      targetIndex >= run.stepsSnapshot.length
    ) {
      throw new Error('Chỉ số bước cần nhảy tới không hợp lệ.');
    }
    const targetStep = run.stepsSnapshot[targetIndex];
    run.currentStepIndex = targetIndex;
    run.approvedStepIndex = null;
    run.lastError = null;
    run.finishedAt = null;
    run.nextStepAt = null;
    if (targetStep.executionMode === 'manual' || targetStep.type === 'manual_sop') {
      run.status = 'awaiting_approval';
      run.waitingReason = `Đã chuyển tới bước ${targetIndex + 1} (chờ duyệt tay): ${targetStep.title}`;
    } else {
      run.status = 'paused';
      run.waitingReason = `Đã chuyển tới bước ${targetIndex + 1}: ${targetStep.title} — bấm Tiếp tục hoặc Chạy ngay.`;
    }
    pushLog(
      run,
      targetIndex,
      targetStep,
      'awaiting_approval',
      `Người vận hành chuyển thẳng tới bước ${targetIndex + 1}: ${targetStep.title}.`
    );
    run.updatedAt = Date.now();
    scheduleSaveToDisk();
    return { ok: true, run };
  }

  if (action === 'pause') {
    if (run.status === 'running' || run.status === 'awaiting_approval') {
      run.status = 'paused';
      run.approvedStepIndex = null;
      run.waitingReason = 'Đã tạm dừng bởi người dùng.';
      run.updatedAt = Date.now();
      scheduleSaveToDisk();
    }
    return { ok: true, run };
  }

  if (action === 'resume') {
    if (run.status === 'paused' || run.status === 'failed') {
      const step = run.stepsSnapshot[run.currentStepIndex];
      if (!step) {
        run.status = 'completed';
        run.finishedAt = Date.now();
      } else {
        run.status = 'running';
        run.lastError = null;
        run.nextStepAt = Date.now() + 1000;
        run.waitingReason = `Đã tiếp tục — chuẩn bị chạy bước ${run.currentStepIndex + 1}: ${step.title}`;
      }
      run.updatedAt = Date.now();
      scheduleSaveToDisk();
      setTimeout(() => void tickDuePlaybookRuns(), 400);
    }
    return { ok: true, run };
  }

  if (action === 'cancel') {
    run.status = 'cancelled';
    run.nextStepAt = null;
    run.approvedStepIndex = null;
    run.waitingReason = 'Đã hủy phiên chạy.';
    run.finishedAt = Date.now();
    run.updatedAt = Date.now();
    scheduleSaveToDisk();
    return { ok: true, run };
  }

  if (action === 'skip_step') {
    const step = run.stepsSnapshot[run.currentStepIndex];
    if (step) {
      run.approvedStepIndex = null;
      pushLog(run, run.currentStepIndex, step, 'skipped', 'Đã bỏ qua bước này theo yêu cầu.');
      advanceRunAfterStep(run, step);
      scheduleSaveToDisk();
    }
    return { ok: true, run };
  }

  if (action === 'approve_step' || action === 'retry_step' || action === 'run_step_now') {
    const step = run.stepsSnapshot[run.currentStepIndex];
    if (!step) {
      run.status = 'completed';
      run.finishedAt = Date.now();
      scheduleSaveToDisk();
      return { ok: true, run };
    }
    run.status = 'running';
    run.approvedStepIndex = null;
    run.nextStepAt = null;
    run.lastError = null;
    run.waitingReason = `Đang thực thi bước ${run.currentStepIndex + 1}: ${step.title}...`;
    run.updatedAt = Date.now();
    scheduleSaveToDisk();

    await executeCurrentRunStep(run, true);
    return { ok: true, run };
  }

  return { ok: true, run };
}

export async function updatePlaybookRunStep(
  runId: string,
  stepIndex: number,
  stepPatch: Partial<PlaybookStepDef>,
  runImmediately = false
): Promise<{ ok: true; run: PlaybookRunDoc }> {
  const run = storeData.runs.find((r) => r.id === runId);
  if (!run) throw new Error('Không tìm thấy phiên chạy kịch bản này.');
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= run.stepsSnapshot.length) {
    throw new Error('Không tìm thấy bước cần chỉnh sửa.');
  }

  const prev = run.stepsSnapshot[stepIndex];
  const nextStep: PlaybookStepDef = {
    ...prev,
    title:
      typeof stepPatch.title === 'string' && stepPatch.title.trim()
        ? stepPatch.title.trim()
        : prev.title,
    description:
      typeof stepPatch.description === 'string' ? stepPatch.description.trim() : prev.description,
    executionMode:
      prev.type === 'manual_sop'
        ? 'manual'
        : stepPatch.executionMode || prev.executionMode,
    accountScopeMode: stepPatch.accountScopeMode || prev.accountScopeMode || 'all',
    accountScopeIds: Array.isArray(stepPatch.accountScopeIds)
      ? Array.from(new Set(stepPatch.accountScopeIds.filter(Boolean)))
      : prev.accountScopeIds,
    delayAfterMinSec:
      stepPatch.delayAfterMinSec !== undefined
        ? Math.max(0, Number(stepPatch.delayAfterMinSec))
        : prev.delayAfterMinSec,
    delayAfterMaxSec:
      stepPatch.delayAfterMaxSec !== undefined
        ? Math.max(
            Math.max(0, Number(stepPatch.delayAfterMinSec ?? prev.delayAfterMinSec ?? 0)),
            Number(stepPatch.delayAfterMaxSec)
          )
        : prev.delayAfterMaxSec,
    config: stepPatch.config ? { ...prev.config, ...stepPatch.config } : prev.config,
  };

  run.stepsSnapshot[stepIndex] = nextStep;
  run.updatedAt = Date.now();

  if (stepIndex === run.currentStepIndex) {
    if (runImmediately) {
      run.status = 'running';
      run.approvedStepIndex = null;
      run.nextStepAt = null;
      run.lastError = null;
      scheduleSaveToDisk();
      await executeCurrentRunStep(run, true);
      return { ok: true, run };
    }
    if (
      run.status === 'running' &&
      (nextStep.executionMode === 'manual' || nextStep.type === 'manual_sop')
    ) {
      run.status = 'awaiting_approval';
      run.nextStepAt = null;
      run.waitingReason = `Đã chuyển bước ${stepIndex + 1} sang Chờ duyệt tay: ${nextStep.title}`;
    } else if (run.status === 'awaiting_approval' && nextStep.executionMode === 'auto') {
      run.status = 'running';
      run.nextStepAt = Date.now() + 2000;
      run.waitingReason = `Đã chuyển bước ${stepIndex + 1} sang Tự động chạy: ${nextStep.title}`;
      setTimeout(() => void tickDuePlaybookRuns(), 500);
    }
  }

  scheduleSaveToDisk();
  return { ok: true, run };
}

export function bulkControlPlaybookRuns(
  action: 'approve_all_waiting' | 'pause_all' | 'resume_all',
  opts?: { staggerMinSec?: number; staggerMaxSec?: number }
): { ok: true; affected: number } {
  const staggerMin = Math.max(20, Number(opts?.staggerMinSec) || 25);
  const staggerMax = Math.max(staggerMin, Number(opts?.staggerMaxSec) || 60);
  const now = Date.now();
  let affected = 0;

  if (action === 'pause_all') {
    for (const run of storeData.runs) {
      if (run.status === 'running' || run.status === 'awaiting_approval') {
        run.status = 'paused';
        run.approvedStepIndex = null;
        run.waitingReason = 'Đã tạm dừng hàng loạt.';
        run.updatedAt = now;
        affected++;
      }
    }
    scheduleSaveToDisk();
    return { ok: true, affected };
  }

  if (action === 'approve_all_waiting') {
    const waiting = storeData.runs.filter((r) => r.status === 'awaiting_approval');
    let offsetMs = 0;
    for (let i = 0; i < waiting.length; i++) {
      const run = waiting[i];
      const step = run.stepsSnapshot[run.currentStepIndex];
      if (!step) continue;
      if (i > 0) {
        offsetMs += randomInt(staggerMin, staggerMax) * 1000;
      }
      run.status = 'running';
      run.approvedStepIndex = run.currentStepIndex;
      run.lastError = null;
      run.nextStepAt = now + offsetMs;
      run.waitingReason =
        i === 0
          ? `Đã duyệt hàng loạt — bắt đầu bước ${run.currentStepIndex + 1}: ${step.title}`
          : `Đã duyệt hàng loạt — giãn cách an toàn +${Math.round(offsetMs / 1000)}s trước khi chạy (chống ban)`;
      run.updatedAt = now;
      affected++;
    }
    scheduleSaveToDisk();
    if (affected > 0) {
      setTimeout(() => void tickDuePlaybookRuns(), 400);
    }
    return { ok: true, affected };
  }

  if (action === 'resume_all') {
    const paused = storeData.runs.filter((r) => r.status === 'paused');
    let offsetMs = 0;
    for (let i = 0; i < paused.length; i++) {
      const run = paused[i];
      const step = run.stepsSnapshot[run.currentStepIndex];
      if (!step) continue;
      if (i > 0) {
        offsetMs += randomInt(staggerMin, staggerMax) * 1000;
      }
      run.status = 'running';
      run.lastError = null;
      run.nextStepAt = now + offsetMs;
      run.waitingReason =
        i === 0
          ? `Đã tiếp tục — chuẩn bị chạy bước ${run.currentStepIndex + 1}: ${step.title}`
          : `Đã tiếp tục — giãn cách an toàn +${Math.round(offsetMs / 1000)}s sau acc trước`;
      run.updatedAt = now;
      affected++;
    }
    scheduleSaveToDisk();
    if (affected > 0) {
      setTimeout(() => void tickDuePlaybookRuns(), 400);
    }
    return { ok: true, affected };
  }

  return { ok: true, affected };
}

export function clearPlaybookRuns(onlyFinished = true): { removed: number } {
  const before = storeData.runs.length;
  storeData.runs = storeData.runs.filter((r) => {
    if (r.status === 'running' || r.status === 'awaiting_approval') return true;
    if (onlyFinished && r.status === 'paused') return true;
    return false;
  });
  scheduleSaveToDisk();
  return { removed: before - storeData.runs.length };
}

function pushLog(
  run: PlaybookRunDoc,
  stepIndex: number,
  step: PlaybookStepDef,
  status: PlaybookStepLog['status'],
  message: string
): void {
  run.logs.unshift({
    id: `plog_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    stepIndex,
    stepId: step.id,
    stepTitle: step.title,
    stepType: step.type,
    status,
    message,
    at: Date.now(),
  });
  if (run.logs.length > 100) {
    run.logs = run.logs.slice(0, 100);
  }
}

function advanceRunAfterStep(
  run: PlaybookRunDoc,
  completedStep: PlaybookStepDef,
  overrideNextStepAt?: number | null
): void {
  let nextIndex = run.currentStepIndex + 1;
  while (
    nextIndex < run.stepsSnapshot.length &&
    !doesStepApplyToAccount(run.stepsSnapshot[nextIndex], run.accountId)
  ) {
    const skippedSt = run.stepsSnapshot[nextIndex];
    pushLog(
      run,
      nextIndex,
      skippedSt,
      'skipped',
      'Bỏ qua tự động (bước không nằm trong phạm vi của tài khoản này).'
    );
    nextIndex++;
  }

  if (nextIndex >= run.stepsSnapshot.length) {
    run.currentStepIndex = nextIndex;
    run.status = 'completed';
    run.nextStepAt = null;
    run.waitingReason = null;
    run.finishedAt = Date.now();
    run.updatedAt = Date.now();
    return;
  }

  run.currentStepIndex = nextIndex;
  const nextStep = run.stepsSnapshot[nextIndex];
  const now = Date.now();

  if (overrideNextStepAt && overrideNextStepAt > now) {
    run.status = 'running';
    run.nextStepAt = overrideNextStepAt;
    run.waitingReason = `Đang chờ tới lịch cho bước ${nextIndex + 1}: ${nextStep.title}`;
    run.updatedAt = now;
    return;
  }

  if (nextStep.executionMode === 'manual' || nextStep.type === 'manual_sop') {
    run.status = 'awaiting_approval';
    run.nextStepAt = null;
    run.waitingReason = `Chờ duyệt tay bước ${nextIndex + 1}: ${nextStep.title}`;
    pushLog(run, nextIndex, nextStep, 'awaiting_approval', 'Đang chờ người vận hành duyệt / thực hiện.');
    run.updatedAt = now;
    return;
  }

  const gapSec = randomInt(
    Math.max(10, Number(completedStep.delayAfterMinSec ?? 25)),
    Math.max(15, Number(completedStep.delayAfterMaxSec ?? 65))
  );
  run.status = 'running';
  run.nextStepAt = alignToActiveHours(now + gapSec * 1000, run.activeHourStart, run.activeHourEnd);
  run.waitingReason = `Nghỉ ${gapSec}s trước bước ${nextIndex + 1}: ${nextStep.title}`;
  run.updatedAt = now;
}

async function tickDuePlaybookRuns(): Promise<void> {
  if (isTickExecuting) return;
  const now = Date.now();

  // Global inter-account anti-ban gap: never let 2 accounts execute steps back-to-back within 18s
  if (now - lastGlobalActionAt < GLOBAL_INTER_ACCOUNT_GAP_MS) return;

  const dueRun = storeData.runs.find(
    (r) => r.status === 'running' && r.nextStepAt !== null && r.nextStepAt <= now
  );
  if (!dueRun) return;

  const step = dueRun.stepsSnapshot[dueRun.currentStepIndex];
  if (!step) {
    dueRun.status = 'completed';
    dueRun.nextStepAt = null;
    dueRun.finishedAt = now;
    scheduleSaveToDisk();
    return;
  }

  // Safety: auto-skip if step doesn't apply to this account without burning global anti-ban delay
  if (!doesStepApplyToAccount(step, dueRun.accountId)) {
    pushLog(
      dueRun,
      dueRun.currentStepIndex,
      step,
      'skipped',
      'Bỏ qua tự động (bước không nằm trong phạm vi của tài khoản này).'
    );
    advanceRunAfterStep(dueRun, step);
    scheduleSaveToDisk();
    return;
  }

  // If this step requires manual approval, pause cleanly unless explicitly pre-approved via bulk stagger
  const isPreApproved = dueRun.approvedStepIndex === dueRun.currentStepIndex;
  if ((step.executionMode === 'manual' || step.type === 'manual_sop') && !isPreApproved) {
    dueRun.status = 'awaiting_approval';
    dueRun.nextStepAt = null;
    dueRun.waitingReason = `Chờ duyệt tay bước ${dueRun.currentStepIndex + 1}: ${step.title}`;
    pushLog(dueRun, dueRun.currentStepIndex, step, 'awaiting_approval', 'Đã tới lượt — chờ bạn bấm Duyệt để chạy.');
    dueRun.updatedAt = now;
    scheduleSaveToDisk();
    return;
  }

  isTickExecuting = true;
  try {
    dueRun.approvedStepIndex = null;
    await executeCurrentRunStep(dueRun, isPreApproved);
  } finally {
    isTickExecuting = false;
  }
}

async function executeCurrentRunStep(
  run: PlaybookRunDoc,
  manuallyApproved: boolean
): Promise<void> {
  const stepIndex = run.currentStepIndex;
  const step = run.stepsSnapshot[stepIndex];
  if (!step) return;

  const cfg = step.config || {};
  run.waitingReason = `Đang chạy bước ${stepIndex + 1}: ${step.title}...`;
  run.updatedAt = Date.now();
  scheduleSaveToDisk();

  try {
    switch (step.type) {
      case 'manual_sop': {
        pushLog(
          run,
          stepIndex,
          step,
          'done',
          manuallyApproved ? 'Người vận hành đã xác nhận hoàn thành SOP.' : 'Đã hoàn thành.'
        );
        advanceRunAfterStep(run, step);
        break;
      }

      case 'wait': {
        const now = Date.now();
        let targetTs: number;
        if (cfg.waitUntilTime) {
          targetTs = computeNextClockOccurrence(cfg.waitUntilTime, now);
          pushLog(
            run,
            stepIndex,
            step,
            'done',
            `Đặt lịch chờ tới ${cfg.waitUntilTime} (${new Date(targetTs).toLocaleString('vi-VN')}).`
          );
        } else if (
          Number(cfg.waitMinMinutes) > 0 &&
          Number(cfg.waitMaxMinutes) >= Number(cfg.waitMinMinutes)
        ) {
          const mins = randomInt(
            Math.max(1, Number(cfg.waitMinMinutes)),
            Math.max(1, Number(cfg.waitMaxMinutes))
          );
          targetTs = alignToActiveHours(now + mins * 60_000, run.activeHourStart, run.activeHourEnd);
          pushLog(
            run,
            stepIndex,
            step,
            'done',
            `Nghỉ ngẫu nhiên ${mins} phút (khoảng ${cfg.waitMinMinutes}–${cfg.waitMaxMinutes}p) trước bước kế tiếp.`
          );
        } else {
          const mins = Math.max(1, Number(cfg.waitMinutes) || 30);
          targetTs = alignToActiveHours(now + mins * 60_000, run.activeHourStart, run.activeHourEnd);
          pushLog(run, stepIndex, step, 'done', `Nghỉ ${mins} phút trước khi sang bước tiếp theo.`);
        }
        advanceRunAfterStep(run, step, targetTs);
        break;
      }

      case 'health_check': {
        lastGlobalActionAt = Date.now();
        await accountManager.syncProfile(run.accountId);
        const spamReply = await accountManager.checkSpamBot(run.accountId);
        const rt = accountManager.getRuntime(run.accountId);
        const lower = spamReply.toLowerCase();
        const isClean =
          lower.includes('good news') ||
          lower.includes('no limits') ||
          lower.includes('free as a bird') ||
          lower.includes('không bị giới hạn');
        const tierLabel = rt.isPremium ? 'Premium' : 'Thường';

        if (!isClean && cfg.autoPauseOnRestrict !== false) {
          run.status = 'paused';
          run.nextStepAt = null;
          run.lastError = `SpamBot cảnh báo (${tierLabel}): ${spamReply.slice(0, 140)}`;
          run.waitingReason = 'Tự tạm dừng an toàn do @SpamBot báo hạn chế.';
          pushLog(run, stepIndex, step, 'failed', run.lastError);
        } else {
          pushLog(
            run,
            stepIndex,
            step,
            'done',
            `Acc ${tierLabel} · SpamBot: ${spamReply.slice(0, 120)}`
          );
          advanceRunAfterStep(run, step);
        }
        break;
      }

      case 'update_profile': {
        lastGlobalActionAt = Date.now();
        const firstName = cfg.firstName ? expandSpintax(cfg.firstName) : undefined;
        const lastName = cfg.lastName !== undefined ? expandSpintax(cfg.lastName) : undefined;
        const bio = cfg.bio !== undefined ? expandSpintax(cfg.bio) : undefined;
        const username =
          typeof cfg.username === 'string' && cfg.username.trim()
            ? expandSpintax(cfg.username).trim()
            : undefined;
        await accountManager.updateProfile(run.accountId, { firstName, lastName, username, bio });
        const notes: string[] = ['cập nhật tên/bio'];
        if (username) notes.push(`@${username.replace(/^@+/, '')}`);
        if (cfg.avatarMedia?.filename) {
          await accountManager.updateProfileAvatar(run.accountId, cfg.avatarMedia.filename);
          notes.push('đổi avatar mới');
        }
        pushLog(run, stepIndex, step, 'done', `Đã cập nhật hồ sơ (${notes.join(', ')}).`);
        advanceRunAfterStep(run, step);
        break;
      }

      case 'post_story': {
        const storyMode = cfg.storyContentMode || 'shared';
        const accIdx = Number(run.accountIndex ?? 0);
        let chosenMedia = cfg.storyMedia || null;
        let chosenCaption = cfg.storyCaptionHtml || '';
        let chosenCta = cfg.storyCtaUrl || null;

        if (storyMode === 'pool') {
          const pool = (cfg.storyMediaPool || []).filter((m) => Boolean(m?.filename));
          if (pool.length > 0) {
            chosenMedia =
              cfg.storyPoolStrategy === 'random'
                ? pool[Math.floor(Math.random() * pool.length)]
                : pool[accIdx % pool.length];
          }
        } else if (storyMode === 'per_account') {
          const ov = cfg.storyPerAccountContent?.[run.accountId];
          if (ov?.media?.filename) chosenMedia = ov.media;
          if (typeof ov?.captionHtml === 'string' && ov.captionHtml.trim()) {
            chosenCaption = ov.captionHtml;
          }
          if (typeof ov?.ctaUrl === 'string' && ov.ctaUrl.trim()) {
            chosenCta = ov.ctaUrl.trim();
          }
        }

        if (!chosenMedia?.filename) {
          throw new Error(
            'Bước Đăng Story chưa có ảnh/video cho tài khoản này. Hãy bấm Sửa bước để gắn media.'
          );
        }
        lastGlobalActionAt = Date.now();
        const res = await postSingleAccountStory(run.accountId, {
          media: chosenMedia,
          captionHtml: chosenCaption,
          privacyMode: cfg.storyPrivacy || 'all',
          periodHours: cfg.storyPeriodHours || 24,
          pinned: Boolean(cfg.storyPinned),
          noforwards: Boolean(cfg.storyNoforwards),
          ctaUrl: chosenCta,
        });
        pushLog(
          run,
          stepIndex,
          step,
          'done',
          `Đã đăng Story${res.storyId ? ` #${res.storyId}` : ''} (${chosenMedia.originalName || chosenMedia.filename} · ${res.isPremium ? 'Premium' : 'Thường'}).`
        );
        advanceRunAfterStep(run, step);
        break;
      }

      case 'post_group': {
        const { skip: shouldSkipPerAcc, effective: effCfg } = resolveEffectivePostConfig(
          cfg,
          run.accountId
        );
        if (shouldSkipPerAcc) {
          pushLog(
            run,
            stepIndex,
            step,
            'skipped',
            'Bỏ qua tự động (chế độ Riêng từng nick — chưa soạn nội dung cho tài khoản này).'
          );
          advanceRunAfterStep(run, step);
          break;
        }

        const resolvedTargets: Array<{
          chatId: string;
          chatTitle?: string;
          topMsgId?: number | null;
        }> = [];
        const seenKeys = new Set<string>();

        // 1. Structured targets selected from synced dialogs (respects per-account scoping + Forum topics)
        const applyAllAcc =
          effCfg.postContentMode !== 'per_account' && Boolean(effCfg.postTargetsApplyToAllAccounts);
        for (const t of effCfg.postTargets || []) {
          if (!t?.chatId) continue;
          if (!applyAllAcc && t.accountId && t.accountId !== run.accountId) continue;
          const k = `${t.chatId}__${t.topMsgId || ''}`;
          if (seenKeys.has(k)) continue;
          seenKeys.add(k);
          resolvedTargets.push({
            chatId: t.chatId,
            chatTitle: t.chatTitle,
            topMsgId: t.topMsgId ?? null,
          });
        }

        // 2. Manual @username / chatId lines
        for (const raw of effCfg.postTargetChats || []) {
          const cid = String(raw || '').trim();
          if (!cid) continue;
          const k = `${cid}__`;
          if (seenKeys.has(k)) continue;
          seenKeys.add(k);
          resolvedTargets.push({ chatId: cid, chatTitle: cid, topMsgId: null });
        }

        if (resolvedTargets.length === 0) {
          if (effCfg.postContentMode === 'per_account' && effCfg.postPerAccountFallback === 'skip') {
            pushLog(
              run,
              stepIndex,
              step,
              'skipped',
              'Bỏ qua tự động (chưa chọn nhóm đích cho tài khoản này).'
            );
            advanceRunAfterStep(run, step);
            break;
          }
          throw new Error(
            'Bước Đăng bài chưa có nhóm đích phù hợp cho tài khoản này. Hãy bấm Sửa bước để chọn nhóm.'
          );
        }

        const scriptPosts = resolveScriptPostsFromConfig(effCfg);
        const scriptRotationMode = effCfg.postScriptRotationMode || 'round_robin';
        const dispatchMode = effCfg.postDispatchMode || 'now';
        const parseVnDateTimeMs = (raw?: string): number | null => {
          const clean = String(raw || '').trim();
          if (!clean) return null;
          const withTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(clean) ? clean : `${clean}+07:00`;
          const ms = Date.parse(withTz);
          return Number.isFinite(ms) ? ms : null;
        };

        if (dispatchMode === 'recurring_campaign') {
          const recurringType = effCfg.postRecurringType || 'daily';
          const timeOfDay = effCfg.postTimeOfDay || '08:30';
          const timeSlots =
            Array.isArray(effCfg.postTimeSlots) && effCfg.postTimeSlots.length > 0
              ? effCfg.postTimeSlots
              : undefined;
          const daysOfWeek =
            Array.isArray(effCfg.postDaysOfWeek) && effCfg.postDaysOfWeek.length > 0
              ? effCfg.postDaysOfWeek
              : [1, 2, 3, 4, 5];
          const intervalMinutes = Math.max(5, Number(effCfg.postIntervalMinutes || 120));
          const startDate = effCfg.postStartDate || null;
          const endDate = effCfg.postEndDate || null;
          const delayMinSec = Math.max(2, Number(effCfg.postDelayMinSec ?? 15));
          const delayMaxSec = Math.max(delayMinSec, Number(effCfg.postDelayMaxSec ?? 45));

          const nextRunAt =
            recurringType === 'once_multi'
              ? (() => {
                  const ms = parseVnDateTimeMs(effCfg.postOnceMultiDateTime);
                  return ms && ms > Date.now() + 30_000 ? ms : Date.now() + 5 * 60_000;
                })()
              : computeNextRunAt(
                  {
                    mode: recurringType,
                    timeOfDay,
                    timeSlots,
                    daysOfWeek,
                    intervalMinutes,
                    startDate,
                    endDate,
                    timezone: 'Asia/Ho_Chi_Minh',
                  },
                  Date.now()
                );

          if (nextRunAt === null) {
            throw new Error(
              'Không có thời điểm chạy hợp lệ trong khoảng Từ ngày → Tới ngày của lịch lặp.'
            );
          }

          const campaignTargets: CampaignTarget[] = resolvedTargets.map((t) => ({
            accountId: run.accountId,
            chatId: t.chatId,
            chatTitle: t.chatTitle || t.chatId,
            topMsgId: t.topMsgId ?? null,
          }));

          const baseName =
            (effCfg.postCampaignName || '').trim() ||
            `[${run.accountNick}] ${resolvedTargets[0].chatTitle || resolvedTargets[0].chatId}${resolvedTargets.length > 1 ? ` (+${resolvedTargets.length - 1})` : ''}`;

          const firstPost = scriptPosts[0];
          const expandedScriptPosts =
            scriptPosts.length > 1
              ? scriptPosts.map((p) => ({ ...p, html: p.html || '' }))
              : undefined;

          const nowMs = Date.now();
          const db = getDb();
          await db.collection('scheduled_campaigns').add({
            name: baseName,
            mode: recurringType,
            enabled: true,
            // Giữ nguyên {A|B}, bộ hẹn giờ chọn câu riêng cho từng nhóm mỗi lần đăng
            html: firstPost.html || '',
            attachments: firstPost.attachments || [],
            linkPreview: firstPost.linkPreview !== false,
            silent: Boolean(firstPost.silent),
            invertMedia: Boolean(firstPost.invertMedia),
            ...(expandedScriptPosts
              ? {
                  scriptPosts: expandedScriptPosts,
                  scriptRotationMode,
                  scriptNextIndex: 0,
                }
              : {}),
            targets: campaignTargets,
            timeOfDay,
            ...(timeSlots ? { timeSlots } : {}),
            daysOfWeek,
            intervalMinutes,
            startDate,
            endDate,
            timezone: 'Asia/Ho_Chi_Minh',
            delayMinSec,
            delayMaxSec,
            nextRunAt,
            createdAt: nowMs,
            updatedAt: nowMs,
          });

          pushLog(
            run,
            stepIndex,
            step,
            'done',
            `Đã tạo & kích hoạt lịch lặp "${baseName}"${scriptPosts.length > 1 ? ` (kịch bản ${scriptPosts.length} bài)` : ''} cho ${campaignTargets.length} nhóm đích (xem trong Lịch hẹn bài).`
          );
          advanceRunAfterStep(run, step);
          break;
        }

        if (dispatchMode === 'native_schedule') {
          const nativeSubMode = effCfg.postNativeSubMode || 'single';
          if (nativeSubMode === 'batch') {
            const batchTimeMode = effCfg.postBatchTimeMode || 'manual';
            const stepMin = Math.max(5, Number(effCfg.postBatchRepeatStepMinutes || 120));
            const rawTimes =
              batchTimeMode === 'interval' && !effCfg.postBatchIntervalContinuous
                ? generateVnDailyIntervalTimes(
                    effCfg.postBatchIntervalStartTime || '08:00',
                    effCfg.postBatchIntervalEndTime || '22:00',
                    stepMin
                  )
                : Array.isArray(effCfg.postBatchTimes) && effCfg.postBatchTimes.length > 0
                  ? [...new Set(effCfg.postBatchTimes)].sort()
                  : ['08:30', '12:00', '18:00', '20:00'];
            const days = Math.min(100, Math.max(1, Number(effCfg.postBatchDaysCount || 3)));
            const excluded = new Set(effCfg.postExcludedSlotKeys || []);
            const minFutureMs = Date.now() + 2 * 60_000;
            const pad = (n: number) => String(n).padStart(2, '0');

            const buildSlotsFrom = (startY: number, startM: number, startD: number) => {
              const out: Array<{ key: string; dateMs: number; label: string }> = [];
              if (batchTimeMode === 'interval' && effCfg.postBatchIntervalContinuous) {
                const [sh, sm] = (effCfg.postBatchIntervalStartTime || '08:00')
                  .split(':')
                  .map(Number);
                if (!Number.isFinite(sh) || !Number.isFinite(sm)) return out;
                const startIso = `${startY}-${pad(startM)}-${pad(startD)}T${pad(sh)}:${pad(sm)}:00+07:00`;
                const endUtc = Date.UTC(startY, startM - 1, startD + days - 1);
                const ed = new Date(endUtc);
                const endIso = `${ed.getUTCFullYear()}-${pad(ed.getUTCMonth() + 1)}-${pad(ed.getUTCDate())}T23:59:59+07:00`;
                let curMs = Date.parse(startIso);
                const endMs = Date.parse(endIso);
                const stepMs = stepMin * 60_000;
                if (!Number.isFinite(curMs) || !Number.isFinite(endMs)) return out;
                if (curMs < minFutureMs) {
                  curMs += Math.ceil((minFutureMs - curMs) / stepMs) * stepMs;
                }
                while (curMs <= endMs && out.length < 105) {
                  const vn = new Date(curMs + 7 * 3600_000);
                  const yy = vn.getUTCFullYear();
                  const mm = vn.getUTCMonth() + 1;
                  const dd = vn.getUTCDate();
                  const hh = vn.getUTCHours();
                  const mi = vn.getUTCMinutes();
                  const key = `${yy}-${pad(mm)}-${pad(dd)}_${pad(hh)}:${pad(mi)}`;
                  if (!excluded.has(key)) {
                    out.push({ key, dateMs: curMs, label: `${pad(dd)}/${pad(mm)} ${pad(hh)}:${pad(mi)}` });
                  }
                  curMs += stepMs;
                }
                return out;
              }
              for (let offset = 0; offset < days; offset++) {
                const probeUtc = Date.UTC(startY, startM - 1, startD + offset);
                const pd = new Date(probeUtc);
                const yy = pd.getUTCFullYear();
                const mm = pd.getUTCMonth() + 1;
                const dd = pd.getUTCDate();
                for (const timeStr of rawTimes) {
                  const [hh, mi] = timeStr.split(':').map(Number);
                  if (!Number.isFinite(hh) || !Number.isFinite(mi)) continue;
                  const isoVn = `${yy}-${pad(mm)}-${pad(dd)}T${pad(hh)}:${pad(mi)}:00+07:00`;
                  const ms = Date.parse(isoVn);
                  if (!Number.isFinite(ms) || ms < minFutureMs) continue;
                  const key = `${yy}-${pad(mm)}-${pad(dd)}_${pad(hh)}:${pad(mi)}`;
                  if (excluded.has(key)) continue;
                  out.push({ key, dateMs: ms, label: `${pad(dd)}/${pad(mm)} ${pad(hh)}:${pad(mi)}` });
                }
              }
              return out;
            };

            const vnToday = new Date(Date.now() + 7 * 3600_000);
            const [sYr, sMo, sDy] = (effCfg.postBatchStartDate || '')
              .split('-')
              .map(Number);
            let slots =
              sYr && sMo && sDy
                ? buildSlotsFrom(sYr, sMo, sDy)
                : buildSlotsFrom(
                    vnToday.getUTCFullYear(),
                    vnToday.getUTCMonth() + 1,
                    vnToday.getUTCDate()
                  );
            if (slots.length === 0 && sYr && sMo && sDy) {
              slots = buildSlotsFrom(
                vnToday.getUTCFullYear(),
                vnToday.getUTCMonth() + 1,
                vnToday.getUTCDate()
              );
            }

            if (slots.length === 0) {
              throw new Error(
                'Chưa có khung giờ Native Telegram hợp lệ trong tương lai. Hãy sửa bước để chọn thêm khung giờ.'
              );
            }
            if (slots.length > 100) {
              throw new Error(
                'Telegram giới hạn tối đa 100 bài hẹn giờ trên mỗi nhóm. Hãy giảm số ngày hoặc khung giờ.'
              );
            }

            const jitterRangeMs = Math.max(0, Number(effCfg.postBatchJitterMin || 0)) * 60_000;
            const minAllowedUnix = Math.floor((Date.now() + 60_000) / 1000);
            let sent = 0;
            const errs: string[] = [];
            const totalJobs = slots.length * resolvedTargets.length;
            let jobIdx = 0;

            for (let slotIdx = 0; slotIdx < slots.length; slotIdx++) {
              const slot = slots[slotIdx];
              const slotPost = pickScriptPost(scriptPosts, slotIdx, scriptRotationMode);
              for (const target of resolvedTargets) {
                lastGlobalActionAt = Date.now();
                const jitterOffset =
                  jitterRangeMs > 0 ? Math.round((Math.random() * 2 - 1) * jitterRangeMs) : 0;
                const scheduleUnix = Math.max(
                  minAllowedUnix,
                  Math.floor((slot.dateMs + jitterOffset) / 1000)
                );
                try {
                  await sendTelegramPost(
                    run.accountId,
                    target.chatId,
                    {
                      html: expandSpintax(slotPost.html || ''),
                      attachments: slotPost.attachments || [],
                      linkPreview: slotPost.linkPreview !== false,
                      silent: Boolean(slotPost.silent),
                      invertMedia: Boolean(slotPost.invertMedia),
                      topMsgId: target.topMsgId || undefined,
                      scheduleDate: scheduleUnix,
                      scheduleRepeatPeriod: null,
                    },
                    { groupName: target.chatTitle || target.chatId }
                  );
                  sent++;
                } catch (err) {
                  if (errs.length < 6) {
                    errs.push(
                      `${target.chatTitle || target.chatId} (${slot.label}): ${(err as Error).message}`
                    );
                  }
                }
                jobIdx++;
                if (jobIdx < totalJobs) {
                  await delay(850);
                }
              }
            }

            for (const target of resolvedTargets) {
              fetchNativeScheduledMessages(
                run.accountId,
                target.chatId,
                target.chatTitle || target.chatId
              ).catch(() => undefined);
            }

            if (sent === 0 && errs.length > 0) {
              throw new Error(errs.join('; '));
            }
            pushLog(
              run,
              stepIndex,
              step,
              'done',
              `Đã đẩy ${sent}/${totalJobs} lịch hẹn Native Telegram (${slots.length} khung giờ × ${resolvedTargets.length} nhóm${scriptPosts.length > 1 ? ` · kịch bản ${scriptPosts.length} bài` : ''})${errs.length > 0 ? ` · ${errs.length} lỗi` : ''}.`
            );
            advanceRunAfterStep(run, step);
            break;
          }

          // Native Single Slot
          const singleMs = parseVnDateTimeMs(effCfg.postNativeDateTime);
          if (!singleMs || singleMs <= Date.now() + 20_000) {
            throw new Error(
              'Thời gian hẹn giờ Telegram Native phải lớn hơn hiện tại ít nhất 1 phút. Hãy sửa bước để cập nhật giờ hẹn.'
            );
          }
          const scheduleUnix = Math.floor(singleMs / 1000);
          const repeatSec =
            effCfg.postNativeRepeatSec && effCfg.postNativeRepeatSec >= 86400
              ? Math.floor(effCfg.postNativeRepeatSec)
              : null;
          let sent = 0;
          const errs: string[] = [];

          for (let t = 0; t < resolvedTargets.length; t++) {
            const target = resolvedTargets[t];
            const itemPost = pickScriptPost(scriptPosts, t, scriptRotationMode);
            lastGlobalActionAt = Date.now();
            try {
              await sendTelegramPost(
                run.accountId,
                target.chatId,
                {
                  html: expandSpintax(itemPost.html || ''),
                  attachments: itemPost.attachments || [],
                  linkPreview: itemPost.linkPreview !== false,
                  silent: Boolean(itemPost.silent),
                  invertMedia: Boolean(itemPost.invertMedia),
                  topMsgId: target.topMsgId || undefined,
                  scheduleDate: scheduleUnix,
                  scheduleRepeatPeriod: repeatSec,
                },
                { groupName: target.chatTitle || target.chatId }
              );
              sent++;
              fetchNativeScheduledMessages(
                run.accountId,
                target.chatId,
                target.chatTitle || target.chatId
              ).catch(() => undefined);
            } catch (err) {
              errs.push(`${target.chatTitle || target.chatId}: ${(err as Error).message}`);
            }
            if (t < resolvedTargets.length - 1) {
              await delay(850);
            }
          }

          if (sent === 0 && errs.length > 0) {
            throw new Error(errs.join('; '));
          }
          pushLog(
            run,
            stepIndex,
            step,
            'done',
            `Đã đẩy ${sent}/${resolvedTargets.length} bài hẹn giờ Native Telegram (${(effCfg.postNativeDateTime || '').replace('T', ' ')})${errs.length > 0 ? ` · ${errs.length} lỗi` : ''}.`
          );
          advanceRunAfterStep(run, step);
          break;
        }

        // Default Mode: Immediate send with anti-spam pacing + Auto-Link capture for Seeding
        const dMin = Math.max(0, Number(effCfg.postDelayMinSec ?? 25));
        const dMax = Math.max(dMin, Number(effCfg.postDelayMaxSec ?? 55));
        let sent = 0;
        let recordedLinks = 0;
        const errs: string[] = [];

        for (let t = 0; t < resolvedTargets.length; t++) {
          const target = resolvedTargets[t];
          const itemPost = pickScriptPost(scriptPosts, t, scriptRotationMode);
          const renderedHtml = expandSpintax(itemPost.html || '');
          lastGlobalActionAt = Date.now();
          try {
            const sendRes = await sendingAs('post', () =>
              sendTelegramPost(
                run.accountId,
                target.chatId,
                {
                  html: renderedHtml,
                  attachments: itemPost.attachments || [],
                  linkPreview: itemPost.linkPreview !== false,
                  silent: Boolean(itemPost.silent),
                  invertMedia: Boolean(itemPost.invertMedia),
                  topMsgId: target.topMsgId || undefined,
                },
                { groupName: target.chatTitle || target.chatId }
              )
            );
            sent++;
            if (!sendRes.scheduled && sendRes.messageIds?.[0]) {
              const savedRef = await recordBatchPublishedPost(
                run,
                step,
                target,
                sendRes.messageIds[0]
              );
              if (savedRef) recordedLinks++;
            }
          } catch (err) {
            errs.push(`${target.chatTitle || target.chatId}: ${(err as Error).message}`);
          }
          if (t < resolvedTargets.length - 1 && dMax > 0) {
            await delay(randomInt(dMin, dMax) * 1000);
          }
        }

        if (sent === 0 && errs.length > 0) {
          throw new Error(errs.join('; '));
        }
        pushLog(
          run,
          stepIndex,
          step,
          'done',
          `Đã đăng thành công ${sent}/${resolvedTargets.length} nhóm${recordedLinks > 0 ? ` (đã lưu ${recordedLinks} link cho Auto-Seeding)` : ''}${errs.length > 0 ? ` · ${errs.length} lỗi` : ''}.`
        );
        advanceRunAfterStep(run, step);
        break;
      }

      case 'seeding_link': {
        const accIdx = Number(run.accountIndex ?? 0);
        const emojis =
          cfg.seedingReactionEmojis && cfg.seedingReactionEmojis.length > 0
            ? cfg.seedingReactionEmojis
            : ['👍', '❤️', '🔥'];
        const chosenEmoji =
          cfg.seedingReactionStrategy === 'fixed'
            ? emojis[0]
            : cfg.seedingReactionStrategy === 'round_robin'
              ? emojis[accIdx % emojis.length]
              : emojis[Math.floor(Math.random() * emojis.length)];
        const cmtPool = (cfg.seedingComments || []).map((s) => s.trim()).filter(Boolean);
        const chosenComment =
          cmtPool.length > 0
            ? cfg.seedingCommentStrategy === 'random'
              ? cmtPool[Math.floor(Math.random() * cmtPool.length)]
              : cmtPool[accIdx % cmtPool.length]
            : '';

        if (cfg.seedingLinkSource === 'from_batch_post') {
          const ctx = run.batchId ? storeData.batchContexts?.[run.batchId] : undefined;
          const allPublished = ctx?.publishedPosts || [];
          const sourceStepId = (cfg.seedingSourceStepId || '').trim();
          const matchedAll = sourceStepId
            ? allPublished.filter((p) => p.stepId === sourceStepId)
            : allPublished;
          const fromOtherAccounts = matchedAll.filter((p) => p.accountId !== run.accountId);
          const candidatePosts = fromOtherAccounts.length > 0 ? fromOtherAccounts : matchedAll;

          if (candidatePosts.length === 0) {
            // Check if any peer run in this batch is still about to publish a matching post_group step
            const hasPendingPoster = Boolean(
              run.batchId &&
                storeData.runs.some((peer) => {
                  if (peer.id === run.id || peer.batchId !== run.batchId) return false;
                  if (
                    peer.status !== 'running' &&
                    peer.status !== 'awaiting_approval' &&
                    peer.status !== 'paused'
                  ) {
                    return false;
                  }
                  for (let idx = peer.currentStepIndex; idx < peer.stepsSnapshot.length; idx++) {
                    const st = peer.stepsSnapshot[idx];
                    if (st.type !== 'post_group') continue;
                    if (sourceStepId && st.id !== sourceStepId) continue;
                    if (doesStepApplyToAccount(st, peer.accountId)) return true;
                  }
                  return false;
                })
            );

            const waitKey = `${run.id}__${step.id}`;
            const maxWaitMs =
              Math.max(2, Number(cfg.seedingWaitForSourceMaxMin ?? 30)) * 60_000;
            const startedWaitingAt = seedingAutoWaitStartedAt.get(waitKey) || Date.now();
            if (!seedingAutoWaitStartedAt.has(waitKey)) {
              seedingAutoWaitStartedAt.set(waitKey, startedWaitingAt);
            }

            if (hasPendingPoster && Date.now() - startedWaitingAt < maxWaitMs) {
              run.status = 'running';
              run.nextStepAt = Date.now() + 15_000;
              run.waitingReason =
                'Auto-Link: đang chờ acc chính đăng bài ở bước trước để tự lấy link Seeding...';
              run.updatedAt = Date.now();
              scheduleSaveToDisk();
              return;
            }
            seedingAutoWaitStartedAt.delete(waitKey);
            throw new Error(
              'Auto-Link: chưa tìm thấy bài nào đã đăng ở bước trước trong cùng đợt chạy (lưu ý: Auto-Link hoạt động với bước Đăng bài ở chế độ Đăng ngay).'
            );
          }

          seedingAutoWaitStartedAt.delete(`${run.id}__${step.id}`);
          // Deduplicate by linkUrl (cap at 5 links per step execution)
          const uniquePosts: PlaybookPublishedPostRef[] = [];
          const seenUrls = new Set<string>();
          for (const p of candidatePosts) {
            if (!p.linkUrl || seenUrls.has(p.linkUrl)) continue;
            seenUrls.add(p.linkUrl);
            uniquePosts.push(p);
            if (uniquePosts.length >= 5) break;
          }

          let okCount = 0;
          const details: string[] = [];
          const errs: string[] = [];

          for (let i = 0; i < uniquePosts.length; i++) {
            const postRef = uniquePosts[i];
            lastGlobalActionAt = Date.now();
            try {
              const parsed = parseTelegramLink(postRef.linkUrl);
              const res = await executeSingleAccountSeeding(run.accountId, {
                parsedLink: parsed,
                inviteLink: cfg.seedingInviteLink?.trim() || null,
                actionMode: cfg.seedingActionMode || 'react',
                reactionEmoji: chosenEmoji,
                commentTemplate: chosenComment,
                autoJoin: cfg.seedingAutoJoin !== false,
                simulateTyping: cfg.seedingSimulateTyping !== false,
              });
              okCount++;
              const actParts: string[] = [];
              if (res.joinedChat) actParts.push('join');
              if (res.reactedEmoji) actParts.push(res.reactedEmoji);
              if (res.commentText) actParts.push(`cmt "${res.commentText.slice(0, 32)}"`);
              details.push(
                `${postRef.linkUrl.replace(/^https?:\/\//, '')} (${postRef.accountNick}: ${actParts.join(' + ') || 'xong'})`
              );
            } catch (err) {
              errs.push(`${postRef.chatTitle}: ${(err as Error).message}`);
            }
            if (i < uniquePosts.length - 1) {
              await delay(randomInt(12, 24) * 1000);
            }
          }

          if (okCount === 0 && errs.length > 0) {
            throw new Error(errs.join('; '));
          }
          pushLog(
            run,
            stepIndex,
            step,
            'done',
            `Auto-Link (${okCount}/${uniquePosts.length}): ${details.join(' | ')}${errs.length > 0 ? ` · lỗi: ${errs.join('; ')}` : ''}`
          );
          advanceRunAfterStep(run, step);
          break;
        }

        const rawLink = String(cfg.seedingLinkUrl || '').trim();
        if (!rawLink) {
          throw new Error('Bước Seeding chưa có Link Telegram.');
        }
        lastGlobalActionAt = Date.now();
        const parsed = parseTelegramLink(rawLink);

        const res = await executeSingleAccountSeeding(run.accountId, {
          parsedLink: parsed,
          inviteLink: cfg.seedingInviteLink?.trim() || null,
          actionMode: cfg.seedingActionMode || 'react',
          reactionEmoji: chosenEmoji,
          commentTemplate: chosenComment,
          autoJoin: cfg.seedingAutoJoin !== false,
          simulateTyping: cfg.seedingSimulateTyping !== false,
        });
        const parts: string[] = [];
        if (res.joinedChat) parts.push('đã join nhóm/kênh');
        if (res.reactedEmoji) parts.push(`thả ${res.reactedEmoji}`);
        if (res.commentText) parts.push(`cmt "${res.commentText.slice(0, 40)}"`);
        pushLog(run, stepIndex, step, 'done', `Seeding ${parsed.label}: ${parts.join(' · ') || 'xong'}.`);
        advanceRunAfterStep(run, step);
        break;
      }

      case 'warm_up': {
        lastGlobalActionAt = Date.now();
        const summary = await runSafeAccountWarmUp(run.accountId, {
          readDialogsCount: Math.min(10, Math.max(0, Number(cfg.warmUpReadDialogsCount ?? 3))),
          viewStoriesCount: Math.min(10, Math.max(0, Number(cfg.warmUpViewStoriesCount ?? 3))),
          reactStories: Boolean(cfg.warmUpReactStories),
        });
        pushLog(run, stepIndex, step, 'done', summary);
        advanceRunAfterStep(run, step);
        break;
      }
    }
  } catch (err) {
    const message = (err as Error)?.message || String(err);
    run.status = 'failed';
    run.nextStepAt = null;
    run.lastError = message;
    run.waitingReason = `Lỗi ở bước ${stepIndex + 1} — bấm Thử lại hoặc Bỏ qua.`;
    pushLog(run, stepIndex, step, 'failed', message);
  }

  run.updatedAt = Date.now();
  scheduleSaveToDisk();
}

async function runSafeAccountWarmUp(
  accountId: string,
  opts: { readDialogsCount: number; viewStoriesCount: number; reactStories: boolean }
): Promise<string> {
  const client = accountManager.requireOnlineClient(accountId);
  let readCount = 0;
  let viewedStories = 0;
  let reactedStories = 0;

  // 1. Gently browse & mark a few unread group/channel dialogs as read
  if (opts.readDialogsCount > 0) {
    try {
      const dialogs = await client.getDialogs({ limit: 25 });
      const unread = dialogs.filter((d) => (d.unreadCount || 0) > 0 && d.inputEntity);
      for (const d of unread.slice(0, opts.readDialogsCount)) {
        try {
          if (d.entity instanceof Api.Channel) {
            await client.invoke(
              new Api.channels.ReadHistory({
                channel: d.inputEntity!,
                maxId: d.message?.id || 0,
              })
            );
          } else {
            await client.invoke(
              new Api.messages.ReadHistory({
                peer: d.inputEntity!,
                maxId: d.message?.id || 0,
              })
            );
          }
          readCount++;
          await delay(randomInt(1800, 4200));
        } catch {
          // Ignore individual read errors
        }
      }
    } catch {
      // Ignore dialog fetch errors
    }
  }

  // 2. Gently view recent contact stories (and optionally react lightly)
  if (opts.viewStoriesCount > 0) {
    try {
      const all = await client.invoke(new Api.stories.GetAllStories({}));
      if (all instanceof Api.stories.AllStories) {
        const peerStoriesList = (all.peerStories || []).slice(0, opts.viewStoriesCount);
        for (const ps of peerStoriesList) {
          const stories = (ps.stories || []).filter(
            (s): s is Api.StoryItem => s instanceof Api.StoryItem
          );
          if (stories.length === 0) continue;
          const maxId = stories[stories.length - 1].id;
          try {
            const inputPeer = await client.getInputEntity(ps.peer);
            await client.invoke(
              new Api.stories.ReadStories({ peer: inputPeer, maxId })
            );
            viewedStories++;
            if (opts.reactStories && reactedStories < 2) {
              await delay(randomInt(1500, 3200));
              await client
                .invoke(
                  new Api.stories.SendReaction({
                    peer: inputPeer,
                    storyId: maxId,
                    reaction: new Api.ReactionEmoji({ emoticon: '❤️' }),
                  })
                )
                .then(() => {
                  reactedStories++;
                })
                .catch(() => undefined);
            }
            await delay(randomInt(2200, 5000));
          } catch {
            // Ignore per-peer story read failures
          }
        }
      }
    } catch {
      // Ignore story fetch errors on restricted accounts
    }
  }

  return `Warm-up xong: đọc ${readCount} hội thoại, xem ${viewedStories} Story${reactedStories > 0 ? `, thả ❤️ ${reactedStories} Story` : ''}.`;
}
