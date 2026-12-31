import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createAutoReplyEngine,
  type AutoReplySnapshot,
  type ChannelMessage,
  type MsgId,
  type OutgoingPart,
  type PeerAutoReplyState,
} from '../autoReply/engine';
import {
  collectIds,
  createNewsReader,
  createNickGuard,
  createSerial,
  escapeHtml,
  matchAuto,
  readEncrypted,
  sendParts,
  wait,
  withFileLabel as withLabel,
  writeEncrypted,
} from '../autoReply/plainSend';
import { registerChatSwitch } from '../autoReply/chatSwitch';
import {
  aiHasDraft,
  aiIncoming,
  aiOutgoing,
  aiWants,
  registerAiChannel,
  type AiLine,
} from '../ai/aiReply';
import { env } from '../config/env';
import { bulkRecent, bulkTalk } from '../outreach/bulkReplies';
import type { AutoReplySettingsDoc } from '../types';
import { getPersonalRecord, listPersonalRecords } from './facebookPersonalStore';
import {
  flagsOf,
  listMessages,
  sendAttachment,
  sendText,
  sendTyping,
  type FacebookConversation,
  type FacebookMessage,
  type UploadedFile,
} from './facebookService';
import { getFacebookState } from './facebookStore';
import { setChatListener } from './facebookWatcher';
import { FacebookError } from './graphClient';
import {
  inboxHasHistory,
  inboxReady,
  inboxMessages,
  inboxSend,
  messengerInbox,
  setInboxListener,
  type InboxMessage,
} from './personalInbox';
import { fetchTrustedAudio } from '../voice/tinyasr';

/**
 * Tự động trả lời cho Trang (có nút bấm) và nick cá nhân (gửi qua phiên Messenger của nick).
 * Tài khoản có mã "page:<id>" hoặc "nick:<id>", chỉ chạy khi được bật riêng cho từng cái.
 */
export const autoReplyTiming = {
  /** Đọc lại tin của Trang khi lần đầu bị lỗi */
  retries: [5_000, 15_000],
  /** Chờ lịch sử của khách mới về đủ rồi mới xét có phải khách mới không */
  nickSettle: 1_500,
  nickChange: 800,
  nickFresh: 60_000,
  /** Khoảng cách tối thiểu giữa hai tin tự gửi của một nick */
  nickGap: 4_000,
  nickPause: 30 * 60_000,
};
export { NICK_LIMITS } from '../autoReply/plainSend';
/** Facebook chỉ cho Trang nhắn trong 24 giờ từ tin cuối của khách, chừa sẵn ít phút cho chắc */
const PAGE_WINDOW_MS = 24 * 3600_000 - 15 * 60_000;

const settingsFile = path.join(env.dataDir, 'facebook-auto-reply.enc');
const stateFile = path.join(env.dataDir, 'facebook-auto-reply-state.enc');
interface SavedState {
  peers: Record<string, PeerAutoReplyState>;
  sends: Record<string, number[]>;
}

const isPage = (accountId: string): boolean => accountId.startsWith('page:');
const idOf = (accountId: string): string => accountId.slice(5);
const pageChat = (c: FacebookConversation): string => `${c.id}:${c.customerId}`;
function splitPageChat(chatId: string): { conversationId: string; customerId: string } {
  const at = chatId.lastIndexOf(':');
  return { conversationId: chatId.slice(0, at), customerId: chatId.slice(at + 1) };
}
const guard = createNickGuard(autoReplyTiming);
const serial = createSerial();

function sendFromPage(
  pageId: string,
  chatId: string,
  part: OutgoingPart,
  onSent: (ids: MsgId[]) => void
): Promise<void> {
  const { customerId } = splitPageChat(chatId);
  return sendParts(part, onSent, {
    file: async (file) => (await sendAttachment(pageId, customerId, file)).messageId,
    async text(text, buttons) {
      try {
        return (await sendText(pageId, customerId, text, '', buttons)).messageId;
      } catch (err) {
        // Facebook chê nút thì vẫn gửi chữ, khách nhắn số để chọn
        if (!buttons.length || !(err instanceof FacebookError) || err.code !== 100) throw err;
        return (await sendText(pageId, customerId, text)).messageId;
      }
    },
  });
}

const sendFromNick = (
  id: string,
  chat: string,
  part: OutgoingPart,
  onSent: (ids: MsgId[]) => void
): Promise<void> =>
  guard.run(id, async (turn) => {
    const send = async (text: string, file?: UploadedFile): Promise<string> => {
      await turn();
      const res = (await inboxSend(id, { chat, text, replyTo: '', file })) as InboxMessage;
      if (res.status === 'failed') throw new Error(res.error || 'Facebook không nhận tin');
      return res.id;
    };
    await sendParts(part, onSent, {
      file: (file) => send('', file),
      text: (text) => send(text),
    });
  });

const nickLabel = (id: string): string => {
  const r = getPersonalRecord(id);
  return r?.note || r?.name || 'Facebook';
};

const readNickMessages = async (id: string, chat: string): Promise<InboxMessage[]> =>
  ((await inboxMessages(id, chat, 0, '')) as InboxMessage[]).filter(
    (m) => m.kind !== 'notice' && m.status !== 'failed'
  );

const engine = createAutoReplyEngine({
  tag: '[Facebook AutoReply]',
  optIn: true,
  excludeByName: true,
  keepIds: 60,
  store: {
    loadSettings: () => readEncrypted(settingsFile),
    saveSettings: (settings) => writeEncrypted(settingsFile, settings),
    loadState() {
      const saved = readEncrypted<SavedState>(stateFile);
      guard.load(saved?.sends);
      return saved?.peers || null;
    },
    saveState: (peers) => writeEncrypted(stateFile, { peers, sends: guard.dump() }),
  },
  hasButtons: isPage,
  maxAgeMs: (accountId) => (isPage(accountId) ? 10 * 60_000 : 3 * 60_000),
  replyWindowMs: (accountId) => (isPage(accountId) ? PAGE_WINDOW_MS : undefined),
  minDelaySec: (accountId) => (isPage(accountId) ? 0 : 5),
  nick: (accountId) =>
    isPage(accountId)
      ? getFacebookState().pages.find((p) => p.id === idOf(accountId))?.name || 'Trang Facebook'
      : nickLabel(idOf(accountId)),
  isArchived: (accountId, chatId) =>
    isPage(accountId) &&
    Boolean(flagsOf(idOf(accountId))[splitPageChat(chatId).conversationId]?.archived),
  async recent(accountId, chatId, limit): Promise<ChannelMessage[]> {
    const list = isPage(accountId)
      ? (await listMessages(idOf(accountId), splitPageChat(chatId).conversationId)).map((m) => ({
          mine: !m.fromCustomer,
          at: m.createdAt,
          isAuto: matchAuto({ id: m.id, text: m.text, at: m.createdAt }),
        }))
      : (await readNickMessages(idOf(accountId), chatId)).map((m) => ({
          mine: m.mine,
          at: m.ts,
          isAuto: matchAuto({ id: m.id, text: m.text, at: m.ts }),
        }));
    return list.reverse().slice(0, limit);
  },
  async typing(accountId, chatId) {
    if (isPage(accountId)) await sendTyping(idOf(accountId), splitPageChat(chatId).customerId);
  },
  send: (accountId, chatId, part, onSent) =>
    isPage(accountId)
      ? sendFromPage(idOf(accountId), chatId, part, onSent)
      : sendFromNick(idOf(accountId), chatId, part, onSent),
  pushTarget(accountId, chatId) {
    const id = idOf(accountId);
    return {
      conversationId: '',
      accountId: id,
      url: isPage(accountId)
        ? `/facebook?conv=${encodeURIComponent(splitPageChat(chatId).conversationId)}`
        : `/facebook/messages?acc=${encodeURIComponent(id)}&chat=${encodeURIComponent(chatId)}`,
    };
  },
  isBlocked: (error) => /giới hạn|đang chặn|rate.?limit|spam|blocked/i.test(error),
});

registerChatSwitch('page', engine, (id) => `page:${id}`);
registerChatSwitch('messenger', engine, (id) => `nick:${id}`);

// ---- Phản hồi bằng AI ----
const PAGE_AUDIO_RE = /^audioclip-|\.(mp3|m4a|aac|ogg|opus|wav)$/i;
const pageLines = (pageId: string, chatId: string, list: FacebookMessage[]): AiLine[] =>
  list.map((m) => {
    const audio = m.attachments.find((a) => a.kind === 'file' && PAGE_AUDIO_RE.test(a.name));
    return {
      id: m.id,
      mine: !m.fromCustomer,
      auto: engine.isAuto(`page:${pageId}`, chatId, matchAuto({ id: m.id, text: m.text, at: m.createdAt })),
      at: m.createdAt,
      text: withLabel(
        m.text,
        m.sticker
          ? ['sticker']
          : m.attachments.map((a) => (a === audio ? 'audio' : a.kind))
      ),
      ...(audio?.url
        ? {
            voice: {
              key: `fbp:${pageId}:${m.id}`,
              load: () => fetchTrustedAudio(audio.url),
            },
          }
        : {}),
    };
  });
const nickLines = (id: string, chat: string, list: InboxMessage[]): AiLine[] =>
  list.map((m) => ({
    id: m.id,
    mine: m.mine,
    auto: engine.isAuto(`nick:${id}`, chat, matchAuto({ id: m.id, text: m.text, at: m.ts })),
    at: m.ts,
    text: withLabel(m.text, [m.kind]),
    ...(m.kind === 'audio' && m.media
      ? {
          voice: {
            key: `fbm:${id}:${m.id}`,
            load: async () => {
              const file = await messengerInbox.inboxMedia(id, m.media!);
              return fs.readFile(file.path);
            },
          },
        }
      : {}),
  }));

registerAiChannel('page', {
  label: 'Trang Facebook',
  accounts: () => {
    const s = getFacebookState();
    return s.pages
      .filter((p) => p.enabled && Boolean(p.token))
      .map((p) => ({ id: p.id, name: p.name, ready: Boolean(s.userToken && !s.needsReconnect) }));
  },
  history: async (pageId, chat, limit) =>
    pageLines(pageId, chat, await listMessages(pageId, splitPageChat(chat).conversationId)).slice(-limit),
  send: (pageId, chat, text) =>
    collectIds((onSent) =>
      sendFromPage(pageId, chat, { html: escapeHtml(text), attachments: [], buttons: [] }, onSent)
    ),
  typing: (pageId, chat) => sendTyping(pageId, splitPageChat(chat).customerId),
  busy: (pageId, chat) => engine.isBusy(`page:${pageId}`, chat),
  url: (_pageId, chat) => `/facebook?conv=${encodeURIComponent(splitPageChat(chat).conversationId)}`,
});
registerAiChannel('messenger', {
  label: 'Messenger',
  accounts: () =>
    listPersonalRecords()
      .filter((r) => r.inboxEnabled)
      .map((r) => ({ id: r.id, name: nickLabel(r.id), ready: inboxReady(r.id) })),
  history: async (id, chat, limit) =>
    nickLines(id, chat, await readNickMessages(id, chat)).slice(-limit),
  async send(id, chat, text, approved) {
    if (!approved) {
      return collectIds((onSent) =>
        sendFromNick(id, chat, { html: escapeHtml(text), attachments: [], buttons: [] }, onSent)
      );
    }
    // Chủ nick tự bấm gửi thì như nhắn tay, không tính vào giới hạn tự gửi
    const res = (await inboxSend(id, { chat, text, replyTo: '' })) as InboxMessage;
    if (res.status === 'failed') throw new Error(res.error || 'Facebook không nhận tin');
    return [res.id];
  },
  busy: (id, chat) => engine.isBusy(`nick:${id}`, chat),
  url: (id, chat) => `/facebook?acc=${encodeURIComponent(id)}&chat=${encodeURIComponent(chat)}`,
});

const { takeNew, forget: forgetSeen } = createNewsReader();

/** Chủ đã tự rep trước tin này (kể cả lúc worker tắt) thì ghi lại, để menu không chen vào giữa câu chuyện */
function noteEarlierReply(
  accountId: string,
  chatId: string,
  earlier: Array<{ id: string; text: string; at: number; mine: boolean }>
): void {
  const last = [...earlier]
    .reverse()
    .find((m) => m.mine && !engine.isAuto(accountId, chatId, matchAuto(m)));
  if (last) engine.noteManualAt(accountId, chatId, last.at);
}

// ---- Trang ----
/** Từ lúc này trở đi mới trả lời, tin có sẵn trước đó thì bỏ qua */
const pageStart = new Map<string, number>();
const seenUpdate = new Map<string, number>();
const chatOfCustomer = new Map<string, string>();

const pageWanted = (pageId: string): boolean =>
  engine.isEnabled(`page:${pageId}`) || aiWants('page', pageId);

/** Khách Trang vừa nhắn hàng loạt trả lời lại */
function noteBulk(pageId: string, c: FacebookConversation): void {
  bulkTalk('page', pageId, c.customerId, [
    { mine: false, text: c.lastFromCustomer ? c.lastText : '', at: c.lastCustomerAt },
    ...(c.lastFromCustomer ? [] : [{ mine: true, text: '', at: c.updatedAt }]),
  ]);
}

function onChats(pageId: string, items: FacebookConversation[]): void {
  for (const c of items) noteBulk(pageId, c);
  const accountId = `page:${pageId}`;
  const newest = Math.max(0, ...items.map((c) => c.updatedAt));
  const start = pageStart.get(pageId);
  if (start === undefined || !pageWanted(pageId)) {
    pageStart.set(pageId, newest);
    for (const c of items) {
      forgetSeen(pageChat(c));
      seenUpdate.delete(pageChat(c));
    }
    return;
  }
  for (const c of [...items].sort((a, b) => a.updatedAt - b.updatedAt)) {
    const chatId = pageChat(c);
    chatOfCustomer.set(`${pageId}:${c.customerId}`, chatId);
    // Trang đã trả lời, kể cả trả lời ngoài SUPER SONAI: lúc này mới đọc tin để xem có phải AI gửi không
    if (!c.lastFromCustomer && aiHasDraft('page', pageId, chatId)) {
      aiOutgoing('page', pageId, chatId, { text: c.lastText });
    }
    if (c.updatedAt <= (seenUpdate.get(chatId) ?? start)) continue;
    seenUpdate.set(chatId, c.updatedAt);
    void serial(accountId, () => readConversation(c, start)).catch((err) => {
      // Lần tới Trang có thay đổi thì đọc lại
      seenUpdate.delete(chatId);
      console.warn('[Facebook AutoReply] Chưa đọc được tin của khách:', (err as Error).message);
    });
  }
}

async function listWithRetry(c: FacebookConversation): Promise<FacebookMessage[]> {
  for (let i = 0; ; i++) {
    try {
      return await listMessages(c.pageId, c.id);
    } catch (err) {
      const limited = err instanceof FacebookError && (err.isRateLimited || err.isTokenDead);
      if (limited || i >= autoReplyTiming.retries.length) throw err;
      await wait(autoReplyTiming.retries[i]);
    }
  }
}

async function readConversation(c: FacebookConversation, start: number): Promise<void> {
  const accountId = `page:${c.pageId}`;
  const chatId = pageChat(c);
  const list = await listWithRetry(c);
  const all = list.map((m) => ({ id: m.id, text: m.text, at: m.createdAt, mine: !m.fromCustomer }));
  let askedAt = 0;
  for (const m of takeNew(chatId, start, list, (x) => x.createdAt)) {
    if (!m.fromCustomer) {
      if (engine.knows(accountId, chatId)) {
        engine.manual(accountId, chatId, matchAuto({ id: m.id, text: m.text, at: m.createdAt }));
      }
      continue;
    }
    askedAt = m.createdAt;
    const earlier = all.slice(0, list.indexOf(m));
    noteEarlierReply(accountId, chatId, earlier);
    await engine.incoming({
      accountId,
      chatId,
      text: m.text,
      hasPhoto: !m.sticker && m.attachments.some((a) => a.kind === 'image'),
      at: m.createdAt,
      async describe(rule) {
        const flags = flagsOf(c.pageId)[c.id];
        if (flags?.blocked || flags?.spam || (rule.skipArchived && flags?.archived)) return null;
        const known = c.customerName !== 'Khách Facebook';
        return { peerName: known ? c.customerName : 'bạn', username: c.customerId };
      },
      olderAt: async () => earlier.at(-1)?.at ?? null,
    });
  }
  const flags = flagsOf(c.pageId)[c.id];
  if (askedAt && !flags?.blocked && !flags?.spam && !flags?.archived) {
    aiIncoming('page', c.pageId, chatId, { name: c.customerName, at: askedAt });
  }
}

/** Vừa trả lời khách từ SUPER SONAI: dừng máy ngay, không chờ lượt kiểm tra tin tiếp theo */
export function notePageReply(pageId: string, customerId: string): void {
  const chatId = chatOfCustomer.get(`${pageId}:${customerId}`);
  const accountId = `page:${pageId}`;
  if (chatId) aiOutgoing('page', pageId, chatId);
  if (chatId && engine.isEnabled(accountId) && engine.knows(accountId, chatId)) {
    engine.manual(accountId, chatId);
  }
}

// ---- Nick cá nhân ----
let startedAt = 0;
const changeTimers = new Map<string, NodeJS.Timeout>();
const uidOf = (sender: string): string => /_(\d+):/.exec(sender)?.[1] || '';

/** Hai nick của mình nhắn nhau, hoặc nick nhắn Trang của mình, mà đều tự trả lời thì lặp mãi */
const isOurs = (uid: string): boolean =>
  listPersonalRecords().some((r) => r.uid === uid) ||
  getFacebookState().pages.some((p) => p.id === uid);

/** Có tin gửi đi mà không phải máy gửi, tức là chủ nick vừa tự rep */
function noticeNickReplies(id: string, chat: string, list: InboxMessage[]): void {
  const accountId = `nick:${id}`;
  for (const m of takeNew(`${id}|${chat}`, startedAt, list, (x) => x.ts)) {
    if (!m.mine || !engine.knows(accountId, chat)) continue;
    // Tin gửi từ trước thì noteEarlierReply ghi theo đúng giờ của nó
    if (Date.now() - m.ts > autoReplyTiming.nickFresh) continue;
    engine.manual(accountId, chat, matchAuto({ id: m.id, text: m.text, at: m.ts }));
  }
}

function onNickMessage(id: string, chat: string, m: InboxMessage): void {
  if (m.call) return; // Khách gọi thì chủ nick tự gọi lại, không để máy trả lời thay
  const accountId = `nick:${id}`;
  if (!isOurs(uidOf(m.sender))) {
    aiIncoming('messenger', id, chat, { name: m.senderName || 'Khách', at: m.ts });
  }
  const enabled = engine.isEnabled(accountId);
  if (!enabled && !engine.knows(accountId, chat)) return;
  void serial(`${id}|${chat}`, async () => {
    let earlier: InboxMessage[] | null = null;
    if (enabled) {
      await wait(autoReplyTiming.nickSettle);
      const list = await readNickMessages(id, chat).catch(() => null);
      if (list) noticeNickReplies(id, chat, list);
      earlier = list && list.filter((x) => x.id !== m.id && x.ts <= m.ts);
      noteEarlierReply(accountId, chat, (earlier || []).map((x) => ({ ...x, at: x.ts })));
    }
    const uid = uidOf(m.sender);
    await engine.incoming({
      accountId,
      chatId: chat,
      text: m.text,
      hasPhoto: m.kind === 'image',
      at: m.ts,
      describe: async () =>
        isOurs(uid) ? null : { peerName: m.senderName || 'bạn', username: uid || null },
      async olderAt() {
        if (!earlier) throw new Error('Chưa đọc được tin cũ');
        const last = earlier.at(-1);
        // Chưa nhập PIN thì không thấy tin cũ, bạn bè lâu năm cũng trông như khách mới
        if (!last && !inboxHasHistory(id)) throw new Error('Chưa có tin cũ để đối chiếu');
        return last ? last.ts : null;
      },
    });
  }).catch((err) =>
    console.warn('[Facebook AutoReply] Lỗi xử lý tin của nick:', (err as Error).message)
  );
}

function onNickChange(id: string, chat: string): void {
  const accountId = `nick:${id}`;
  const forAi = aiHasDraft('messenger', id, chat);
  if (!forAi && (!engine.isEnabled(accountId) || !engine.knows(accountId, chat))) return;
  const key = `${id}|${chat}`;
  if (changeTimers.has(key)) return;
  changeTimers.set(
    key,
    setTimeout(() => {
      changeTimers.delete(key);
      void readNickMessages(id, chat)
        .then((list) => {
          const last = list.at(-1);
          if (last?.mine && aiHasDraft('messenger', id, chat)) {
            aiOutgoing('messenger', id, chat, last);
          }
          if (engine.isEnabled(accountId)) noticeNickReplies(id, chat, list);
        })
        .catch(() => undefined);
    }, autoReplyTiming.nickChange)
  );
}

export const getFacebookAutoReply = (): AutoReplySnapshot => engine.snapshot();

export function saveFacebookAutoReply(raw: unknown): AutoReplySettingsDoc {
  const doc = (raw && typeof raw === 'object' ? raw : {}) as Partial<AutoReplySettingsDoc>;
  if (!doc.defaultRule || typeof doc.defaultRule !== 'object') throw new Error('Thiếu cài đặt');
  const rules = Object.entries(doc.byAccount || {}).filter(([id]) => /^(page|nick):[\w-]+$/.test(id));
  return engine.applySettings({
    defaultRule: doc.defaultRule,
    byAccount: Object.fromEntries(rules),
    updatedAt: Date.now(),
  });
}

export function startFacebookAutoReply(): void {
  if (!env.allowedAdminEmail) return;
  startedAt = Date.now();
  engine.load();
  setChatListener({ wants: (id) => pageWanted(id) || bulkRecent('page', id), onChats });
  setInboxListener({ onMessage: onNickMessage, onChange: onNickChange });
}

export function stopFacebookAutoReply(): void {
  setChatListener(null);
  setInboxListener(null);
  for (const t of changeTimers.values()) clearTimeout(t);
  changeTimers.clear();
  engine.stop();
}
