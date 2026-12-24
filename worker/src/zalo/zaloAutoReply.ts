import path from 'node:path';
import { registerChatSwitch } from '../autoReply/chatSwitch';
import { createAutoReplyEngine, type AutoReplySnapshot, type PeerAutoReplyState } from '../autoReply/engine';
import {
  createNickGuard,
  createSerial,
  matchAuto,
  readEncrypted,
  sendParts,
  writeEncrypted,
} from '../autoReply/plainSend';
import { env } from '../config/env';
import type { UploadedFile } from '../facebook/facebookService';
import type { AutoReplySettingsDoc } from '../types';
import { listZaloAccounts } from './zaloAccounts';
import { canAutoReplyZalo, isOldZaloFriend, sendZalo, setZaloAutoReplyHooks, typeZalo } from './zaloChat';
import type { ZaloMessage } from './zaloMessage';
import { threadsOf, type ZaloThread } from './zaloThreads';

/**
 * Tự động trả lời tin riêng của nick Zalo, không trả lời trong nhóm.
 * Zalo không có nút bấm nên menu gửi dạng danh sách số. Chỉ chạy với nick được bật riêng.
 */
export const zaloAutoReplyTiming = {
  /** Khoảng cách tối thiểu giữa hai tin tự gửi của một nick */
  nickGap: 4_000,
  nickPause: 30 * 60_000,
};

const settingsFile = path.join(env.dataDir, 'zalo-auto-reply.enc');
const stateFile = path.join(env.dataDir, 'zalo-auto-reply-state.enc');

const guard = createNickGuard(zaloAutoReplyTiming);
const serial = createSerial();
const matchZalo = (m: ZaloMessage) => matchAuto({ id: m.id, text: m.text, at: m.ts });
/** Dòng báo của Zalo như "đã trở thành bạn bè" không phải tin nhắn */
const realMessages = (id: string, chat: string): ZaloMessage[] =>
  (threadsOf(id).get(chat)?.messages || []).filter((m) => m.kind !== 'notice');

const engine = createAutoReplyEngine({
  tag: '[Zalo AutoReply]',
  optIn: true,
  excludeByName: true,
  keepIds: 60,
  store: {
    loadSettings: () => readEncrypted(settingsFile),
    saveSettings: (settings) => writeEncrypted(settingsFile, settings),
    loadState() {
      const saved = readEncrypted<{
        peers: Record<string, PeerAutoReplyState>;
        sends: Record<string, number[]>;
      }>(stateFile);
      guard.load(saved?.sends);
      return saved?.peers || null;
    },
    saveState: (peers) => writeEncrypted(stateFile, { peers, sends: guard.dump() }),
  },
  maxAgeMs: () => 3 * 60_000,
  minDelaySec: () => 3,
  nick(id) {
    const a = listZaloAccounts().find((x) => x.id === id);
    return a?.note || a?.name || 'Zalo';
  },
  isArchived(id, chat) {
    const thread = threadsOf(id).get(chat);
    return Boolean(thread && !canAutoReplyZalo(thread));
  },
  recent: async (id, chat, limit) =>
    realMessages(id, chat)
      .slice(-limit)
      .reverse()
      .map((m) => ({ mine: m.mine, at: m.ts, isAuto: matchZalo(m) })),
  typing: typeZalo,
  send: (id, chat, part, onSent) =>
    guard.run(id, async (turn) => {
      const send = async (text: string, file?: UploadedFile): Promise<string> => {
        await turn();
        return (await sendZalo(id, { chat, text, replyTo: '', file })).id;
      };
      await sendParts(part, onSent, { file: (file) => send('', file), text: (text) => send(text) });
    }),
  pushTarget: (id, chat) => ({
    conversationId: '',
    accountId: id,
    url: `/zalo/chat?acc=${encodeURIComponent(id)}&chat=${encodeURIComponent(chat)}`,
  }),
  isBlocked: (error) => /giới hạn|quá nhiều|quá nhanh|spam|rate.?limit/i.test(error),
});
registerChatSwitch('zalo', engine);

function onIncoming(id: string, thread: ZaloThread, m: ZaloMessage): void {
  const chat = thread.id;
  if (!engine.isEnabled(id) && !engine.knows(id, chat)) return;
  const list = realMessages(id, chat);
  const earlier = list.slice(0, Math.max(0, list.indexOf(m)));
  // Rep từ điện thoại lúc worker mất mạng thì giờ mới biết, để menu không chen vào giữa câu chuyện
  const replied = [...earlier].reverse().find((x) => x.mine && !engine.isAuto(id, chat, matchZalo(x)));
  if (replied) engine.noteManualAt(id, chat, replied.ts);
  void serial(`${id}|${chat}`, () =>
    engine.incoming({
      accountId: id,
      chatId: chat,
      text: m.text,
      hasPhoto: m.kind === 'image',
      at: m.ts,
      describe: async () =>
        canAutoReplyZalo(thread)
          ? { peerName: thread.name || m.senderName || 'bạn', username: chat.slice(1) }
          : null,
      async olderAt() {
        const last = earlier.at(-1)?.ts || thread.clearedTs;
        if (last) return last;
        // Zalo không cho đọc tin cũ, bạn bè lâu năm cũng trông như khách mới
        if (await isOldZaloFriend(id, thread)) throw new Error('Chưa có tin cũ để đối chiếu');
        return null;
      },
    })
  ).catch((err) => console.warn('[Zalo AutoReply] Lỗi xử lý tin của khách:', (err as Error).message));
}

export const getZaloAutoReply = (): AutoReplySnapshot => engine.snapshot();

export function saveZaloAutoReply(raw: unknown): AutoReplySettingsDoc {
  const doc = (raw && typeof raw === 'object' ? raw : {}) as Partial<AutoReplySettingsDoc>;
  if (!doc.defaultRule || typeof doc.defaultRule !== 'object') throw new Error('Thiếu cài đặt');
  const known = new Set(listZaloAccounts().map((a) => a.id));
  return engine.applySettings({
    defaultRule: doc.defaultRule,
    byAccount: Object.fromEntries(Object.entries(doc.byAccount || {}).filter(([id]) => known.has(id))),
    updatedAt: Date.now(),
  });
}

export function startZaloAutoReply(): void {
  engine.load();
  setZaloAutoReplyHooks({
    incoming: onIncoming,
    outgoing(id, chat, m) {
      if (engine.knows(id, chat)) engine.manual(id, chat, matchZalo(m));
    },
    busy: engine.isBusy,
    isAuto: (id, chat, m) => engine.isAuto(id, chat, matchZalo(m)),
  });
}

export function stopZaloAutoReply(): void {
  setZaloAutoReplyHooks(null);
  engine.stop();
}
