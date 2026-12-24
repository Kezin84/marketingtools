import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createAutoReplyEngine,
  type AutoReplySnapshot,
  type ChannelMessage,
  type IsAutoMessage,
  type MsgId,
  type OutgoingPart,
  type PeerAutoReplyState,
} from '../autoReply/engine';
import {
  aiHasDraft,
  aiIncoming,
  aiOutgoing,
  aiWants,
  registerAiChannel,
  type AiLine,
} from '../ai/aiReply';
import { env } from '../config/env';
import { applyVariables } from '../telegram/formatHelper';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import type { AutoReplySettingsDoc, MediaAttachment } from '../types';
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
  setInboxListener,
  type InboxMessage,
} from './personalInbox';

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
export const NICK_LIMITS = { hour: 20, day: 100, strikes: 3 };
const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** Facebook chỉ cho Trang nhắn trong 24 giờ từ tin cuối của khách, chừa sẵn ít phút cho chắc */
const PAGE_WINDOW_MS = DAY - 15 * 60_000;
const MAX_TEXT = 2000;
/** Tin ảnh không có chữ để đối chiếu, nên so theo giờ gửi */
const FILE_MATCH_MS = 90_000;

const settingsFile = path.join(env.dataDir, 'facebook-auto-reply.enc');
const stateFile = path.join(env.dataDir, 'facebook-auto-reply-state.enc');
interface SavedState {
  peers: Record<string, PeerAutoReplyState>;
  sends: Record<string, number[]>;
}

function readEncrypted<T>(file: string): T | null {
  if (!fs.existsSync(file)) return null;
  return decryptJson<T>(JSON.parse(fs.readFileSync(file, 'utf8')) as EncryptedBlob);
}

function writeEncrypted(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(value)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

const isPage = (accountId: string): boolean => accountId.startsWith('page:');
const idOf = (accountId: string): string => accountId.slice(5);
const pageChat = (c: FacebookConversation): string => `${c.id}:${c.customerId}`;
function splitPageChat(chatId: string): { conversationId: string; customerId: string } {
  const at = chatId.lastIndexOf(':');
  return { conversationId: chatId.slice(0, at), customerId: chatId.slice(at + 1) };
}
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Messenger không có chữ đậm, nghiêng: bỏ hết thẻ, đường dẫn thì ghi ra cạnh chữ */
export function htmlToPlain(html: string): string {
  const decode = (s: string): string =>
    s
      .replace(/&nbsp;/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  const strip = (s: string): string => s.replace(/<[^>]+>/g, '');
  return decode(
    strip(
      html
        .replace(/\r\n/g, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, url: string, inner: string) => {
          const label = strip(inner).trim();
          return !label || label === url ? url : `${label} (${url})`;
        })
    )
  ).trim();
}

export function splitText(text: string, max = MAX_TEXT): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = [head.lastIndexOf('\n'), head.lastIndexOf(' ')].find((i) => i > max / 2) ?? max;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

const textMark = (text: string): string =>
  `t:${crypto.createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('base64url').slice(0, 12)}`;

/** Nhận ra tin máy tự gửi: theo mã, theo nội dung, tin chỉ có ảnh thì theo giờ gửi */
const matchAuto =
  (m: { id: string; text: string; at: number }): IsAutoMessage =>
  (ids) =>
    ids.includes(m.id) ||
    (m.text.trim()
      ? ids.includes(textMark(m.text))
      : ids.some(
          (x) =>
            typeof x === 'string' &&
            x.startsWith('f:') &&
            Math.abs(Number(x.slice(2)) - m.at) < FILE_MATCH_MS
        ));

const toUpload = (a: MediaAttachment): UploadedFile => ({
  filename: a.filename,
  mimeType: a.mimeType,
  name: a.originalName || a.filename,
});

/** Gửi ảnh trước, chữ sau để nút bấm nằm dưới cùng. Ghi dấu trước khi gửi, lỡ mất mạng vẫn nhận ra tin của mình. */
async function sendParts(
  part: OutgoingPart,
  onSent: (ids: MsgId[]) => void,
  send: {
    file: (file: UploadedFile) => Promise<string>;
    text: (text: string, buttons: string[]) => Promise<string>;
  }
): Promise<void> {
  for (const a of part.attachments) {
    try {
      onSent([await send.file(toUpload(a))]);
    } finally {
      onSent([`f:${Date.now()}`]);
    }
  }
  // {date} và {time} chèn từ ô soạn
  const texts = splitText(htmlToPlain(applyVariables(part.html)));
  for (const [i, text] of texts.entries()) {
    onSent([textMark(text)]);
    onSent([await send.text(text, i === texts.length - 1 ? part.buttons : [])]);
  }
}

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

// Giới hạn cho nick cá nhân: gửi dồn dập là dễ bị Facebook khóa nhất
let nickSends: Record<string, number[]> = {};
const nickHealth = new Map<string, { strikes: number; pausedUntil: number }>();

function checkNickLimits(id: string): void {
  const now = Date.now();
  const sends = (nickSends[id] || []).filter((t) => now - t < DAY);
  nickSends[id] = sends;
  const pausedUntil = nickHealth.get(id)?.pausedUntil || 0;
  if (now < pausedUntil) {
    const minutes = Math.ceil((pausedUntil - now) / 60_000);
    throw new Error(`Nick gửi lỗi liên tiếp nên tạm nghỉ, còn ${minutes} phút`);
  }
  if (sends.length >= NICK_LIMITS.day) {
    throw new Error(`Nick đã tự gửi đủ ${NICK_LIMITS.day} tin trong 24 giờ`);
  }
  if (sends.filter((t) => now - t < HOUR).length >= NICK_LIMITS.hour) {
    throw new Error(`Nick đã tự gửi đủ ${NICK_LIMITS.hour} tin trong một giờ`);
  }
}

const sendFromNick = (
  id: string,
  chat: string,
  part: OutgoingPart,
  onSent: (ids: MsgId[]) => void
): Promise<void> =>
  serial(`send:${id}`, async () => {
    checkNickLimits(id);
    const send = async (text: string, file?: UploadedFile): Promise<string> => {
      const sends = (nickSends[id] ??= []);
      const gap = (sends.at(-1) || 0) + autoReplyTiming.nickGap - Date.now();
      if (gap > 0) await wait(gap);
      sends.push(Date.now());
      const res = (await inboxSend(id, { chat, text, replyTo: '', file })) as InboxMessage;
      if (res.status === 'failed') throw new Error(res.error || 'Facebook không nhận tin');
      return res.id;
    };
    try {
      await sendParts(part, onSent, {
        file: (file) => send('', file),
        text: (text) => send(text),
      });
      nickHealth.delete(id);
    } catch (err) {
      const strikes = (nickHealth.get(id)?.strikes || 0) + 1;
      const paused = strikes >= NICK_LIMITS.strikes;
      nickHealth.set(id, {
        strikes: paused ? 0 : strikes,
        pausedUntil: paused ? Date.now() + autoReplyTiming.nickPause : 0,
      });
      throw err;
    }
  });

const chains = new Map<string, Promise<unknown>>();
/** Việc cùng khóa thì làm lần lượt, việc trước lỗi không ảnh hưởng việc sau */
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(key) || Promise.resolve()).then(fn, fn);
  const settled = next.catch(() => undefined).then(() => {
    if (chains.get(key) === settled) chains.delete(key);
  });
  chains.set(key, settled);
  return next;
}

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
      nickSends = saved?.sends || {};
      return saved?.peers || null;
    },
    saveState: (peers) => writeEncrypted(stateFile, { peers, sends: nickSends }),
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

// ---- Phản hồi bằng AI ----
const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const FILE_LABELS: Record<string, string> = {
  image: '[Ảnh]',
  video: '[Video]',
  audio: '[Tin thoại]',
  file: '[Tệp]',
  sticker: '[Nhãn dán]',
};
const withLabel = (text: string, kinds: string[]): string =>
  [...new Set(kinds.map((k) => FILE_LABELS[k] || ''))].concat(text).filter(Boolean).join(' ');

async function collectIds(send: (onSent: (ids: MsgId[]) => void) => Promise<void>): Promise<string[]> {
  const ids: MsgId[] = [];
  await send((next) => ids.push(...next));
  return ids.map(String).filter((id) => !/^[tf]:/.test(id));
}
const pageLines = (pageId: string, chatId: string, list: FacebookMessage[]): AiLine[] =>
  list.map((m) => ({
    id: m.id,
    mine: !m.fromCustomer,
    auto: engine.isAuto(`page:${pageId}`, chatId, matchAuto({ id: m.id, text: m.text, at: m.createdAt })),
    at: m.createdAt,
    text: withLabel(m.text, m.sticker ? ['sticker'] : m.attachments.map((a) => a.kind)),
  }));
const nickLines = (id: string, chat: string, list: InboxMessage[]): AiLine[] =>
  list.map((m) => ({
    id: m.id,
    mine: m.mine,
    auto: engine.isAuto(`nick:${id}`, chat, matchAuto({ id: m.id, text: m.text, at: m.ts })),
    at: m.ts,
    text: withLabel(m.text, [m.kind]),
  }));

registerAiChannel('page', {
  label: 'Trang Facebook',
  accounts: () => {
    const s = getFacebookState();
    return s.pages
      .filter((p) => p.enabled)
      .map((p) => ({ id: p.id, name: p.name, ready: !s.needsReconnect }));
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

/** Đã xét tới tin nào của một cuộc trò chuyện */
interface Cursor {
  at: number;
  ids: Set<string>;
}
const cursors = new Map<string, Cursor>();

function takeNew<T extends { id: string }>(
  key: string,
  start: number,
  list: T[],
  timeOf: (m: T) => number
): T[] {
  const cur = cursors.get(key);
  const from = cur?.at ?? start;
  const fresh = list.filter(
    (m) => timeOf(m) > from || (cur && timeOf(m) === from && !cur.ids.has(m.id))
  );
  const at = Math.max(from, ...fresh.map(timeOf));
  const ids = new Set(list.filter((m) => timeOf(m) === at).map((m) => m.id));
  cursors.set(key, { at, ids: cur?.at === at ? new Set([...cur.ids, ...ids]) : ids });
  return fresh;
}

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

function onChats(pageId: string, items: FacebookConversation[]): void {
  const accountId = `page:${pageId}`;
  const newest = Math.max(0, ...items.map((c) => c.updatedAt));
  const start = pageStart.get(pageId);
  if (start === undefined || !pageWanted(pageId)) {
    pageStart.set(pageId, newest);
    for (const c of items) {
      cursors.delete(pageChat(c));
      seenUpdate.delete(pageChat(c));
    }
    return;
  }
  for (const c of [...items].sort((a, b) => a.updatedAt - b.updatedAt)) {
    const chatId = pageChat(c);
    chatOfCustomer.set(`${pageId}:${c.customerId}`, chatId);
    // Trang đã trả lời, kể cả trả lời ngoài TeleHub: lúc này mới đọc tin để xem có phải AI gửi không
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

/** Vừa trả lời khách từ TeleHub: dừng máy ngay, không chờ lượt kiểm tra tin tiếp theo */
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
  setChatListener({ wants: pageWanted, onChats });
  setInboxListener({ onMessage: onNickMessage, onChange: onNickChange });
}

export function stopFacebookAutoReply(): void {
  setChatListener(null);
  setInboxListener(null);
  for (const t of changeTimers.values()) clearTimeout(t);
  changeTimers.clear();
  engine.stop();
}
