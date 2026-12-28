import { inboxOf } from '../stickers/files';
import { renameTelegramChat } from '../telegram/dialogSync';
import { dropZaloAlias, renameZaloChat } from '../zalo/zaloChat';
import { nameKey, namesFile, type ChatName } from './chatNameBook';

/**
 * Đổi tên cuộc trò chuyện. Nền tảng cho đổi thì đổi trên đó luôn, không cho thì chỉ nhớ tên riêng
 * trên SUPER SONAI.
 */

const PLATFORMS = ['telegram', 'messenger', 'page', 'zalo', 'instagram', 'threads', 'whatsapp'];
const MAX_NAME = 100;

const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Lý do nền tảng không cho đổi, câu ngắn cho người dùng */
function whyNot(message: string): string {
  if (/ADMIN|not.?authorized|forbidden|permission|\b40[13]\b/i.test(message)) {
    return 'nick này cần là quản trị viên nhóm';
  }
  // Câu tiếng Việt là do app mình viết sẵn
  return /[à-ỹđ]/i.test(message) ? message.replace(/\.$/, '') : '';
}

export function getChatNames(): { names: Record<string, ChatName> } {
  return { names: namesFile.all() };
}

export async function renameChat(raw: Record<string, unknown>): Promise<{
  names: Record<string, ChatName>;
  /** Đã đổi trên nền tảng */
  changed: boolean;
  reason: string;
}> {
  const platform = text(raw.platform, 20);
  const account = text(raw.accountId, 200);
  const chat = text(raw.chatId, 300);
  const name = text(raw.name, MAX_NAME);
  if (!PLATFORMS.includes(platform) || !account || !chat) throw new Error('Thiếu cuộc trò chuyện');
  const key = nameKey(platform, account, chat);
  const old = namesFile.get(key);

  // Để trống là về tên gốc
  if (!name) {
    if (old?.shared && platform === 'zalo') {
      await dropZaloAlias(account, chat).catch((err: Error) =>
        console.warn('[tên] Zalo chưa bỏ được tên gợi nhớ:', err.message)
      );
    }
    namesFile.set(key, null);
    return { names: namesFile.all(), changed: false, reason: '' };
  }

  let changed = false;
  let reason = '';
  if (raw.everywhere === true) {
    try {
      if (platform === 'telegram') await renameTelegramChat(account, chat, name);
      else if (platform === 'zalo') await renameZaloChat(account, chat, name);
      else if (platform === 'page' || platform === 'threads') throw new Error('không hỗ trợ');
      else
        await inboxOf(platform as Parameters<typeof inboxOf>[0]).inboxRename(account, chat, name);
      changed = true;
    } catch (err) {
      const { message } = err as Error;
      console.warn(`[tên] ${platform} không đổi được tên:`, message);
      reason = whyNot(message);
    }
  }
  // Zalo vẫn gửi tên thật của khách theo từng tin, nên tên gợi nhớ phải tự giữ. Chỗ khác thì tên mới
  // về theo danh sách, giữ thêm sẽ che mất lần đổi sau này trong app gốc.
  if (changed && !(platform === 'zalo' && chat.startsWith('u'))) namesFile.set(key, null);
  else {
    const was = old?.was || text(raw.was, 300);
    namesFile.set(key, { name, was, ...(changed || old?.shared ? { shared: true } : {}) });
  }
  return { names: namesFile.all(), changed, reason };
}
