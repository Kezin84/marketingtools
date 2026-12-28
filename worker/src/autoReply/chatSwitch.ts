import { AI_PLATFORMS, aiChatState, muteAiChat, restAiChat, type AiPlatform } from '../ai/aiReply';
import { CHAT_PARTS } from './chatParts';
import type { AutoReplyEngine } from './engine';

/** Nút trong cuộc trò chuyện: ai trả lời riêng khách này, theo mẫu phần nào, nghỉ tới lúc nào. */

type Switchable = Pick<
  AutoReplyEngine,
  'chatState' | 'setChat' | 'setChatPart' | 'restChat' | 'isArchived'
>;
const engines = new Map<AiPlatform, { engine: Switchable; accountKey: (id: string) => string }>();

export function registerChatSwitch(
  platform: AiPlatform,
  engine: Switchable,
  accountKey: (id: string) => string = (id) => id
): void {
  engines.set(platform, { engine, accountKey });
}

interface Target {
  platform: AiPlatform;
  account: string;
  chat: string;
}

function readTarget(raw: Record<string, unknown>): Target {
  const platform = AI_PLATFORMS.find((p) => p === raw.platform);
  const [account, chat] = [raw.account, raw.chat].map((v) =>
    typeof v === 'string' ? v.trim() : ''
  );
  if (!platform || !account || !chat) throw new Error('Thiếu cuộc trò chuyện');
  return { platform, account, chat };
}

function view({ platform, account, chat }: Target) {
  const found = engines.get(platform);
  const key = found?.accountKey(account) || '';
  return {
    auto: found ? found.engine.chatState(key, chat) : null,
    // AI luôn bỏ qua cuộc trò chuyện đã lưu trữ
    ai: {
      ...aiChatState(platform, account, chat),
      archived: found?.engine.isArchived(key, chat) || false,
    },
  };
}

export const chatSwitchView = (raw: Record<string, unknown>) => view(readTarget(raw));

const REST_MAX_MS = 7 * 86_400_000;

/**
 * auto, ai: true = bật, false = tắt, bỏ trống = giữ nguyên.
 * part + on: bật tắt một phần theo mẫu. rest: cho cả mẫu lẫn AI nghỉ tới lúc này, 0 = chạy lại.
 */
export function setChatSwitch(raw: Record<string, unknown>) {
  const target = readTarget(raw);
  const { platform, account, chat } = target;
  if (typeof raw.rest === 'number' && Number.isFinite(raw.rest)) {
    const now = Date.now();
    const until = raw.rest > now ? Math.min(raw.rest, now + REST_MAX_MS) : 0;
    const found = engines.get(platform);
    found?.engine.restChat(found.accountKey(account), chat, until);
    restAiChat(platform, account, chat, until);
  }
  const part = CHAT_PARTS.find((p) => p === raw.part);
  if (part && typeof raw.on === 'boolean') {
    const found = engines.get(platform);
    if (!found) throw new Error('Phần tự động trả lời này chưa chạy');
    found.engine.setChatPart(found.accountKey(account), chat, part, raw.on);
  }
  if (typeof raw.auto === 'boolean') {
    const found = engines.get(platform);
    if (!found) throw new Error('Phần tự động trả lời này chưa chạy');
    found.engine.setChat(found.accountKey(account), chat, raw.auto);
  }
  if (typeof raw.ai === 'boolean') {
    muteAiChat(
      { platform, account, chat, name: typeof raw.name === 'string' ? raw.name : '' },
      !raw.ai
    );
  }
  return view(target);
}
