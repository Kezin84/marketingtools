import fs from 'node:fs';
import path from 'node:path';
import { Api, errors, utils } from 'teleproto';
import { env } from '../config/env';
import type { PostPayload } from '../types';
import { accountManager } from './accountManager';
import {
  applyVariables,
  entitiesToTelegramHtml,
  parseTelegramHtml,
  validateTelegramLength,
} from './formatHelper';
import { recordOutgoingMessagesToFirestore } from './inboxHandler';

export interface SendPostResult {
  ok: true;
  messageIds: number[];
  scheduled: boolean;
  scheduleDate: number | null;
}

export interface TelegramSendError {
  code: 'FLOOD_WAIT' | 'SLOW_MODE' | 'FORBIDDEN' | 'VALIDATION' | 'UNKNOWN';
  message: string;
  waitSeconds?: number;
}

export async function sendTelegramPost(
  accountId: string,
  chatId: string,
  payload: PostPayload,
  context?: { groupName?: string; timezone?: string }
): Promise<SendPostResult> {
  const client = accountManager.requireOnlineClient(accountId);
  const runtime = accountManager.getRuntime(accountId);

  const renderedHtml = applyVariables(payload.html || '', {
    groupName: context?.groupName,
    timezone: context?.timezone,
  });
  const parsed = parseTelegramHtml(renderedHtml);
  const resolvedEntities = await resolveMentionEntities(client, parsed.entities);
  const attachments = payload.attachments || [];
  const hasMedia = attachments.length > 0;

  if (!hasMedia && !parsed.text.trim()) {
    throw createSendError('VALIDATION', 'Nội dung bài đăng không được để trống.');
  }

  const lengthError = validateTelegramLength(
    parsed.plainLength,
    hasMedia,
    Boolean(runtime.isPremium)
  );
  if (lengthError) {
    throw createSendError('VALIDATION', lengthError);
  }

  const peer = await accountManager.resolveInputPeer(client, chatId);
  const scheduleUnix =
    payload.scheduleDate && payload.scheduleDate > Math.floor(Date.now() / 1000) + 10
      ? Math.floor(payload.scheduleDate)
      : undefined;

  const repeatSec =
    scheduleUnix && payload.scheduleRepeatPeriod && payload.scheduleRepeatPeriod >= 86400
      ? Math.floor(payload.scheduleRepeatPeriod)
      : undefined;

  try {
    // Case 1: Text-only message
    if (!hasMedia) {
      const sent = await client.sendMessage(peer, {
        message: parsed.text,
        formattingEntities: resolvedEntities.length > 0 ? resolvedEntities : undefined,
        linkPreview: payload.linkPreview !== false,
        silent: Boolean(payload.silent),
        invertMedia: Boolean(payload.invertMedia),
        replyTo: payload.replyToMsgId || undefined,
        quoteText: payload.quoteText || undefined,
        topMsgId: payload.topMsgId || undefined,
        schedule: scheduleUnix,
        scheduleRepeatPeriod: repeatSec,
      });

      const msgIds = sent?.id ? [sent.id] : [];
      if (!scheduleUnix && msgIds.length > 0) {
        const syncedHtml = entitiesToTelegramHtml(parsed.text, parsed.entities);
        await recordOutgoingMessagesToFirestore({
          accountId,
          chatId,
          messageIds: msgIds,
          text: parsed.text,
          html: syncedHtml,
          replyToMsgId: payload.replyToMsgId ?? null,
          replyPreview: payload.replyPreview ?? null,
          createdAtMs: sent?.date ? sent.date * 1000 : Date.now(),
        }).catch(() => undefined);
      }

      return {
        ok: true,
        messageIds: msgIds,
        scheduled: Boolean(scheduleUnix),
        scheduleDate: scheduleUnix ?? null,
      };
    }

    // Resolve uploaded local file paths
    const filePaths: string[] = [];
    for (const att of attachments.slice(0, 10)) {
      const safeName = path.basename(att.filename);
      const fullPath = path.join(env.uploadsDir, safeName);
      if (!fs.existsSync(fullPath)) {
        throw createSendError(
          'VALIDATION',
          `Không tìm thấy file đính kèm "${att.originalName}" trên Worker. Hãy upload lại.`
        );
      }
      filePaths.push(fullPath);
    }

    // Case 2: Single media or Album (up to 10 items)
    const isAlbum = filePaths.length > 1;
    const result = await client.sendFile(peer, {
      file: isAlbum ? filePaths : filePaths[0],
      caption: isAlbum
        ? [parsed.text, ...Array(filePaths.length - 1).fill('')]
        : parsed.text,
      formattingEntities: resolvedEntities.length > 0 ? resolvedEntities : undefined,
      silent: Boolean(payload.silent),
      invertMedia: Boolean(payload.invertMedia),
      spoiler: Boolean(attachments[0]?.spoiler),
      supportsStreaming: true,
      forceDocument:
        !isAlbum && attachments[0]?.kind === 'document',
      replyTo: payload.replyToMsgId || undefined,
      quoteText: payload.quoteText || undefined,
      topMsgId: payload.topMsgId || undefined,
      scheduleDate: scheduleUnix,
      scheduleRepeatPeriod: repeatSec,
    });

    const ids: number[] = [];
    let sentDateMs = Date.now();
    if (Array.isArray(result)) {
      for (const m of result) {
        if (m && 'id' in m && typeof m.id === 'number') {
          ids.push(m.id);
          if ('date' in m && typeof m.date === 'number') sentDateMs = m.date * 1000;
        }
      }
    } else if (result && 'id' in result && typeof result.id === 'number') {
      ids.push(result.id);
      if ('date' in result && typeof result.date === 'number') sentDateMs = result.date * 1000;
    }

    if (!scheduleUnix && ids.length > 0) {
      const syncedHtml = entitiesToTelegramHtml(parsed.text, parsed.entities);
      await recordOutgoingMessagesToFirestore({
        accountId,
        chatId,
        messageIds: ids,
        text: parsed.text,
        html: syncedHtml,
        mediaKinds: attachments.slice(0, ids.length).map((a) => a.kind),
        replyToMsgId: payload.replyToMsgId ?? null,
        replyPreview: payload.replyPreview ?? null,
        createdAtMs: sentDateMs,
      }).catch(() => undefined);
    }

    return {
      ok: true,
      messageIds: ids,
      scheduled: Boolean(scheduleUnix),
      scheduleDate: scheduleUnix ?? null,
    };
  } catch (err) {
    throw normalizeTelegramError(accountId, err);
  }
}

export function normalizeTelegramError(
  accountId: string,
  err: unknown
): Error & { telegramError?: TelegramSendError } {
  if (err && typeof err === 'object' && 'telegramError' in err) {
    return err as Error & { telegramError?: TelegramSendError };
  }

  if (err instanceof errors.FloodWaitError) {
    const sec = Number(err.seconds || 60);
    accountManager.recordFloodWait(accountId, sec).catch(() => undefined);
    return createSendError('FLOOD_WAIT', `Telegram FloodWait: cần chờ ${sec} giây`, sec);
  }

  if (err instanceof errors.SlowModeWaitError) {
    const sec = Number(err.seconds || 30);
    return createSendError(
      'SLOW_MODE',
      `Nhóm đang bật SlowMode: cần chờ ${sec} giây trước khi gửi tiếp`,
      sec
    );
  }

  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('CHAT_WRITE_FORBIDDEN') ||
    msg.includes('USER_BANNED_IN_CHANNEL') ||
    msg.includes('CHANNEL_PRIVATE') ||
    msg.includes('CHAT_SEND_MEDIA_FORBIDDEN')
  ) {
    return createSendError('FORBIDDEN', `Không có quyền gửi tin vào nhóm này (${msg})`);
  }

  return createSendError('UNKNOWN', msg);
}

function createSendError(
  code: TelegramSendError['code'],
  message: string,
  waitSeconds?: number
): Error & { telegramError: TelegramSendError } {
  const e = new Error(message) as Error & { telegramError: TelegramSendError };
  e.telegramError = { code, message, waitSeconds };
  return e;
}

async function resolveMentionEntities(
  client: ReturnType<typeof accountManager.requireOnlineClient>,
  entities: Api.TypeMessageEntity[]
): Promise<Api.TypeMessageEntity[]> {
  if (!entities.length) return [];
  const out: Api.TypeMessageEntity[] = [];
  for (const entity of entities) {
    if (entity instanceof Api.MessageEntityMentionName) {
      try {
        const inputPeer = await client.getInputEntity(entity.userId);
        const inputUser = utils.getInputUser(inputPeer);
        out.push(
          new Api.InputMessageEntityMentionName({
            offset: entity.offset,
            length: entity.length,
            userId: inputUser,
          })
        );
      } catch {
        // Fallback: drop mention entity if user cannot be resolved in peer cache
      }
    } else {
      out.push(entity);
    }
  }
  return out;
}
