import { Api } from 'teleproto';
import { HTMLParser } from 'teleproto/extensions/html';

export interface ParsedTelegramText {
  text: string;
  entities: Api.TypeMessageEntity[];
  plainLength: number;
}

export function applyVariables(
  html: string,
  vars: { groupName?: string; timezone?: string } = {}
): string {
  const tz = vars.timezone || 'Asia/Ho_Chi_Minh';
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat('vi-VN', {
    timeZone: tz,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(now);
  const timeStr = new Intl.DateTimeFormat('vi-VN', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);

  return html
    .replace(/\{group_name\}/gi, escapeHtmlText(vars.groupName || ''))
    .replace(/\{date\}/gi, dateStr)
    .replace(/\{time\}/gi, timeStr);
}

export function parseTelegramHtml(html: string): ParsedTelegramText {
  const normalized = (html || '').replace(/\r\n/g, '\n');
  const [text, entities] = HTMLParser.parse(normalized);
  return {
    text,
    entities: entities || [],
    plainLength: text.length,
  };
}

export function entitiesToTelegramHtml(
  text: string,
  entities?: Api.TypeMessageEntity[]
): string {
  if (!text) return '';
  try {
    return HTMLParser.unparse(text, entities || []);
  } catch {
    return escapeHtmlText(text);
  }
}

export function validateTelegramLength(
  plainLength: number,
  hasMedia: boolean,
  isPremium = false
): string | null {
  const maxLen = hasMedia ? (isPremium ? 2048 : 1024) : 4096;
  if (plainLength > maxLen) {
    return hasMedia
      ? `Caption ảnh/video vượt quá giới hạn Telegram (${plainLength}/${maxLen} ký tự)`
      : `Nội dung văn bản vượt quá giới hạn Telegram (${plainLength}/${maxLen} ký tự)`;
  }
  return null;
}

export const SAVED_MESSAGES_TITLE = 'Saved Messages';

export function buildSnippet(text: string, mediaKind?: string | null): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean) {
    return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
  }
  if (mediaKind === 'photo') return '📷 [Hình ảnh]';
  if (mediaKind === 'video') return '🎬 [Video]';
  if (mediaKind === 'voice') return '🎤 [Tin nhắn thoại]';
  if (mediaKind === 'sticker') return '😊 [Sticker]';
  if (mediaKind === 'document') return '📎 [Tệp đính kèm]';
  return '[Tin nhắn]';
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
