import crypto from 'node:crypto';
import fs from 'node:fs';
import { CloseReason, Reactions, ThreadType, ZaloApiError, type API, type Message } from 'zca-js';
import { aiIncoming, aiOutgoing, registerAiChannel } from '../ai/aiReply';
import { dispatchPushNotification, getNotificationSettings } from '../db/firebase';
import { resolveUpload, type UploadedFile } from '../facebook/facebookService';
import { formatExternalPushNotification } from '../utils/notificationFormat';
import {
  listZaloAccounts,
  reopenZalo,
  setZaloChatHooks,
  ZaloNetworkError,
  type ZaloAccountView,
} from './zaloAccounts';
import {
  chatIdOf,
  emojiOf,
  fromZalo,
  iconOf,
  parseChatId,
  previewOf,
  toAttachment,
  type ZaloMessage,
} from './zaloMessage';
import {
  flushZaloThreads,
  forgetThreads,
  getThread,
  putMessage,
  threadsOf,
  touchThread,
  unreadOf,
  type ZaloThread,
} from './zaloThreads';

/**
 * Tin nhắn của nick Zalo. Mỗi nick giữ một kết nối như một tab Zalo Web đang mở,
 * nên nick đó mở Zalo Web ở nơi khác thì kết nối ở đây bị Zalo cắt.
 */
export const zaloChatTiming = {
  firstStart: 12_000,
  startGap: 5_000,
  restart: 5_000,
  maxRestart: 5 * 60_000,
  heartbeat: 60_000,
  hold: 25_000,
  settle: 300,
  /** Chờ Zalo báo lại tin vừa gửi để có đường dẫn ảnh, tệp */
  echo: 5_000,
  send: 80_000,
};
const PAGE = 40;
const MAX_FILE_MB = 25;
const MAX_RECENT = 100;
const GROUP_BATCH = 50;
const CONTACTS_TTL_MS = 30 * 60_000;
/** Tin cũ hơn mức này mới tới thì không kêu điện thoại nữa */
const PUSH_MAX_AGE_MS = 2 * 60_000;

type Phase = 'starting' | 'connecting' | 'connected' | 'logged_out' | 'error';
interface ChatState {
  phase: Phase;
  error: string;
}
interface Contact {
  chat: string;
  name: string;
  avatar: string;
}
interface Live {
  id: string;
  api: API;
  heartbeat: NodeJS.Timeout | null;
  connectedAt: number;
  /** Tin mới nhất đã có trước khi nối, tin sau mốc này là tin bị lỡ */
  lastTs: number;
  /** Đã hỏi tên và ảnh của các cuộc trò chuyện này rồi */
  asked: Set<string>;
  /** Vị trí kéo tin cũ của từng nhóm */
  cloud: Map<string, { last: string; isOld: number; done: boolean }>;
}

const lives = new Map<string, Live>();
const states = new Map<string, ChatState>();
const retries = new Map<string, { failures: number; timer: NodeJS.Timeout | null }>();
const contacts = new Map<string, { at: number; list: Map<string, Contact> }>();
const stickers = new Map<number, string>();

// ---- Báo thay đổi cho web ----

interface RecentEvent {
  type: 'message';
  seq: number;
  account: string;
  chat: string;
  accountName: string;
  chatName: string;
  dm: boolean;
  name: string;
  text: string;
  at: number;
}
const boot = crypto.randomBytes(6).toString('hex');
const changedAt = new Map<string, { account: string; chat: string; seq: number }>();
const recent: RecentEvent[] = [];
const waiters = new Set<() => void>();
let seq = 1;
let settleTimer: NodeJS.Timeout | null = null;

function wake(): void {
  settleTimer ??= setTimeout(() => {
    settleTimer = null;
    for (const fn of [...waiters]) fn();
  }, zaloChatTiming.settle);
}
function bump(account: string, chat = ''): void {
  changedAt.set(`${account}|${chat}`, { account, chat, seq: ++seq });
  wake();
}
function changed(account: string, thread: ZaloThread): void {
  touchThread(account, thread.id);
  bump(account, thread.id);
}
function setState(id: string, phase: Phase, error = ''): void {
  const before = states.get(id);
  states.set(id, { phase, error });
  if (before?.phase !== phase || before.error !== error) bump(id);
}

function collect(since: number, sameBoot: boolean) {
  const ids = listZaloAccounts().map((a) => a.id);
  return {
    boot,
    seq,
    states: Object.fromEntries(ids.map((id) => [id, states.get(id) || { phase: 'starting', error: '' }])),
    changes: sameBoot
      ? [...changedAt.values()].filter((c) => c.seq > since).map(({ account, chat }) => ({ account, chat }))
      : ids.map((account) => ({ account, chat: '' })),
    recent: sameBoot ? recent.filter((e) => e.seq > since) : [],
  };
}

/** Web gọi và chờ: có thay đổi thì trả lời ngay, không có thì trả lời rỗng sau ít giây. */
export async function waitForZaloEvents(
  since: number,
  clientBoot: string,
  onClose: (fn: () => void) => void,
  wait = true
) {
  const now = collect(since, clientBoot === boot);
  if (!wait || clientBoot !== boot || now.changes.length > 0 || now.recent.length > 0) return now;
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(hold);
      waiters.delete(done);
      resolve();
    };
    const hold = setTimeout(done, zaloChatTiming.hold);
    waiters.add(done);
    onClose(done);
  });
  return collect(since, true);
}

// ---- Thông báo điện thoại ----

const accountOf = (id: string): ZaloAccountView | undefined => listZaloAccounts().find((a) => a.id === id);
const label = (a?: ZaloAccountView): string => a?.note || a?.name || 'Zalo';

function push(
  account: ZaloAccountView,
  n: { title: string; name: string; text: string; tag: string; url: string }
) {
  const settings = getNotificationSettings();
  if (!settings.notifyDm) return;
  const nick = label(account);
  const fmt = formatExternalPushNotification(settings.displayFormat, {
    accountId: account.id,
    isPrivate: true,
    isArchived: false,
    accountNick: nick,
    senderName: n.name,
    chatTitle: n.title,
    messageText: n.text,
  });
  void dispatchPushNotification({
    title: `[${nick}] ${n.title}`,
    body: n.text,
    fcmTitle: fmt.title,
    fcmBody: fmt.body,
    fcmEnabled: fmt.enabled && !fmt.muted,
    fcmTag: fmt.groupByChat ? n.tag : `${n.tag}_${Date.now()}`,
    conversationId: '',
    accountId: account.id,
    accountNick: nick,
    url: n.url,
  }).catch((err) => console.warn('[zalo] Lỗi gửi thông báo:', (err as Error).message));
}

function lost(id: string, error: string): void {
  const was = states.get(id)?.phase;
  setState(id, 'logged_out', error);
  const account = accountOf(id);
  if (!account || was === 'logged_out') return;
  push(account, {
    title: 'Mất kết nối tin nhắn Zalo',
    name: 'TeleHub',
    text: error,
    tag: `zalo_state_${id}`,
    url: `/zalo/chat?acc=${encodeURIComponent(id)}`,
  });
}

// ---- Tên, ảnh đại diện, nhãn dán ----

function applyContact(id: string, c: Contact): void {
  const known = contacts.get(id)?.list;
  known?.set(c.chat, c);
  const thread = threadsOf(id).get(c.chat);
  if (!thread || (thread.name === c.name && thread.avatar === c.avatar)) return;
  thread.name = c.name || thread.name;
  thread.avatar = c.avatar || thread.avatar;
  changed(id, thread);
}

async function readGroups(api: API, ids: string[]): Promise<Contact[]> {
  const out: Contact[] = [];
  for (let i = 0; i < ids.length; i += GROUP_BATCH) {
    const { gridInfoMap } = await api.getGroupInfo(ids.slice(i, i + GROUP_BATCH));
    for (const [gid, g] of Object.entries(gridInfoMap || {})) {
      out.push({ chat: `g${gid}`, name: g.name || 'Nhóm Zalo', avatar: g.fullAvt || g.avt || '' });
    }
  }
  return out;
}

/** Danh bạ và nhóm của nick, giữ lại nửa tiếng */
async function loadContacts(live: Live): Promise<void> {
  const known = contacts.get(live.id);
  if (known && Date.now() - known.at < CONTACTS_TTL_MS) return;
  const list = new Map(known?.list);
  contacts.set(live.id, { at: Date.now(), list });
  const [friends, groups] = await Promise.allSettled([
    live.api.getAllFriends(),
    live.api.getAllGroups().then((g) => readGroups(live.api, Object.keys(g.gridVerMap || {}))),
  ]);
  if (friends.status === 'fulfilled') {
    for (const f of friends.value || []) {
      applyContact(live.id, {
        chat: `u${f.userId}`,
        name: f.displayName || f.zaloName || 'Người dùng Zalo',
        avatar: f.avatar || '',
      });
    }
  }
  if (groups.status === 'fulfilled') for (const g of groups.value) applyContact(live.id, g);
  const failed = [friends, groups].find((r) => r.status === 'rejected');
  if (failed) {
    console.warn('[zalo] Chưa đọc đủ danh bạ:', (failed.reason as Error).message);
    contacts.set(live.id, { at: 0, list });
  }
}

/** Người lạ hoặc nhóm mới chưa có trong danh bạ: hỏi Zalo một lần */
async function lookUp(live: Live, thread: ZaloThread): Promise<void> {
  if ((thread.name && thread.avatar) || live.asked.has(thread.id)) return;
  live.asked.add(thread.id);
  const known = contacts.get(live.id)?.list.get(thread.id);
  if (known) return applyContact(live.id, known);
  const { threadId, type } = parseChatId(thread.id);
  if (type === ThreadType.Group) {
    for (const g of await readGroups(live.api, [threadId])) applyContact(live.id, g);
    return;
  }
  const { changed_profiles: found } = await live.api.getUserInfo(threadId);
  const u = Object.values(found || {})[0];
  if (u) {
    applyContact(live.id, {
      chat: thread.id,
      name: u.displayName || u.zaloName || thread.name,
      avatar: u.avatar || '',
    });
  }
}

async function fillSticker(live: Live, thread: ZaloThread, m: ZaloMessage): Promise<void> {
  if (!m.stickerId || m.media) return;
  let url = stickers.get(m.stickerId);
  if (!url) {
    const [detail] = await live.api.getStickersDetail(m.stickerId);
    url = (detail?.stickerWebpUrl || detail?.stickerUrl || '').replace(/^http:/, 'https:');
    if (!url) return;
    stickers.set(m.stickerId, url);
  }
  m.media = url;
  changed(live.id, thread);
}

const quiet = (what: string) => (err: Error) => console.warn(`[zalo] ${what}:`, err.message);

// ---- Nhận tin ----

function store(
  live: Live,
  msg: Message,
  isNew: boolean
): { thread: ZaloThread; message: ZaloMessage } | null {
  const message = fromZalo(msg);
  const chat = chatIdOf(String(msg.threadId), msg.type);
  if (!/^[ug]\d+$/.test(chat) || !message.id) return null;
  const fresh = !threadsOf(live.id).has(chat);
  const thread = getThread(live.id, chat);
  // Cuộc trò chuyện lần đầu thấy: tin có từ trước lần nối đầu tiên thì coi như đã đọc
  if (fresh) thread.readTs = isNew ? message.ts - 1 : live.lastTs || Date.now();
  if (!putMessage(thread, message)) return null;
  if (!thread.name && msg.type === ThreadType.User && !message.mine) thread.name = message.senderName;
  // Trả lời từ điện thoại nghĩa là đã đọc
  if (message.mine) thread.readTs = Math.max(thread.readTs, message.ts);
  changed(live.id, thread);
  void lookUp(live, thread).catch(quiet('Chưa đọc được tên cuộc trò chuyện'));
  void fillSticker(live, thread, message).catch(quiet('Chưa lấy được nhãn dán'));
  return { thread, message };
}

function onMessage(live: Live, msg: Message): void {
  const saved = store(live, msg, true);
  if (!saved) return;
  const { thread, message } = saved;
  const dm = msg.type === ThreadType.User;
  if (message.mine) {
    if (dm) aiOutgoing('zalo', live.id, thread.id, message);
    return;
  }
  const account = accountOf(live.id);
  // Hai nick của mình nhắn nhau mà đều tự trả lời thì lặp mãi
  if (dm && !listZaloAccounts().some((a) => `u${a.uid}` === thread.id)) {
    aiIncoming('zalo', live.id, thread.id, {
      name: thread.name || message.senderName || 'Khách Zalo',
      at: message.ts,
    });
  }
  const name = message.senderName || 'Người dùng Zalo';
  const text = previewOf(message);
  if (!account || Date.now() - message.ts > PUSH_MAX_AGE_MS) return;
  recent.push({
    type: 'message',
    seq: ++seq,
    account: live.id,
    chat: thread.id,
    accountName: label(account),
    chatName: thread.name || name,
    dm,
    name,
    text,
    at: message.ts,
  });
  if (recent.length > MAX_RECENT) recent.shift();
  wake();
  // Giống Telegram và Messenger: tin nhóm không kêu điện thoại, chỉ hiện số chưa đọc
  if (!dm) return;
  push(account, {
    title: name,
    name,
    text,
    tag: `zalo_${live.id}_${thread.id}`,
    url: `/zalo/chat?acc=${encodeURIComponent(live.id)}&chat=${thread.id}`,
  });
}

function edit(live: Live, chat: string, message: string, fn: (m: ZaloMessage) => void): void {
  const thread = threadsOf(live.id).get(chat);
  const m = thread?.messages.find((x) => x.id === message);
  if (!thread || !m) return;
  fn(m);
  changed(live.id, thread);
}

function recall(m: ZaloMessage): void {
  m.deleted = true;
  m.text = '';
  delete m.media;
  delete m.reactions;
}

function setReaction(m: ZaloMessage, r: { uid: string; name: string; emoji: string; mine: boolean }): void {
  const others = (m.reactions || []).filter((x) => x.uid !== r.uid && !(x.mine && r.mine));
  m.reactions = r.emoji ? [...others, r] : others;
}

function listen(live: Live): void {
  const { listener } = live.api;
  const current = () => lives.get(live.id) === live;
  listener.on('connected', () => {
    if (!current()) return;
    setState(live.id, 'connected');
    live.connectedAt ||= Date.now();
    startHeartbeat(live);
    void loadContacts(live).catch(quiet('Chưa đọc được danh bạ'));
  });
  // Có khóa giải mã rồi mới xin được tin bị lỡ
  listener.on('cipher_key', () => {
    listener.requestOldMessages(ThreadType.User);
    listener.requestOldMessages(ThreadType.Group);
  });
  listener.on('message', (m) => current() && onMessage(live, m));
  listener.on('old_messages', (list) => {
    if (current()) for (const m of list) store(live, m, false);
  });
  listener.on('undo', (u) => {
    if (!current()) return;
    const chat = chatIdOf(String(u.threadId), u.isGroup ? ThreadType.Group : ThreadType.User);
    edit(live, chat, String(u.data.content.globalMsgId), recall);
  });
  listener.on('reaction', (r) => {
    if (!current()) return;
    const chat = chatIdOf(String(r.threadId), r.isGroup ? ThreadType.Group : ThreadType.User);
    for (const target of r.data.content.rMsg || []) {
      edit(live, chat, String(target.gMsgID), (m) =>
        setReaction(m, {
          uid: String(r.data.uidFrom),
          name: r.data.dName || threadsOf(live.id).get(chat)?.name || '',
          emoji: emojiOf(r.data.content.rIcon),
          mine: r.isSelf,
        })
      );
    }
  });
  listener.on('seen_messages', (list) => {
    if (!current()) return;
    for (const s of list) {
      if (s.type !== ThreadType.User) continue;
      const thread = threadsOf(live.id).get(chatIdOf(String(s.threadId), s.type));
      const ts = thread?.messages.find((m) => m.id === String(s.data.msgId))?.ts || 0;
      if (!thread || ts <= thread.otherReadTs) continue;
      thread.otherReadTs = ts;
      changed(live.id, thread);
    }
  });
  listener.on('error', (err) => {
    console.warn('[zalo] Lỗi kết nối tin nhắn:', (err as { message?: string })?.message || 'không rõ');
  });
  listener.on('disconnected', () => {
    if (!current()) return;
    live.lastTs = Date.now();
    setState(live.id, 'connecting', 'Mất kết nối tới Zalo, đang tự nối lại.');
  });
  listener.on('closed', (code) => {
    if (!current()) return;
    drop(live);
    if (code === CloseReason.DuplicateConnection || code === CloseReason.KickConnection) {
      // Không tự giành lại, nếu không hai bên sẽ đá nhau liên tục
      lost(
        live.id,
        'Nick này vừa mở Zalo Web ở nơi khác nên TeleHub bị ngắt. Bấm Nối lại để dùng tiếp ở đây.'
      );
    } else {
      const stable = live.connectedAt > 0 && Date.now() - live.connectedAt > zaloChatTiming.maxRestart;
      scheduleRestart(live.id, stable);
    }
  });
}

/** Điện thoại đổi mạng thì kết nối chết mà không ai báo, nên phải tự hỏi thăm */
function startHeartbeat(live: Live): void {
  const { ws } = live.api.listener as unknown as {
    ws: { ping: () => void; terminate: () => void; on: (ev: string, fn: () => void) => void } | null;
  };
  if (live.heartbeat) clearInterval(live.heartbeat);
  if (!ws) return;
  let alive = true;
  const beat = () => (alive = true);
  ws.on('pong', beat);
  ws.on('message', beat);
  live.heartbeat = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, zaloChatTiming.heartbeat);
}

// ---- Bật, tắt kết nối ----

function drop(live: Live): void {
  if (live.heartbeat) clearInterval(live.heartbeat);
  if (lives.get(live.id) === live) lives.delete(live.id);
}

function cancelRestart(id: string): void {
  const r = retries.get(id);
  if (r?.timer) clearTimeout(r.timer);
  retries.delete(id);
}

function stop(id: string): void {
  const live = lives.get(id);
  if (!live) return;
  drop(live);
  live.api.listener.stop();
}

function attach(id: string, api: API): void {
  stop(id);
  const lastTs = Math.max(0, ...[...threadsOf(id).values()].map((t) => t.messages.at(-1)?.ts || 0));
  const live: Live = { id, api, heartbeat: null, connectedAt: 0, lastTs, asked: new Set(), cloud: new Map() };
  lives.set(id, live);
  setState(id, 'connecting');
  listen(live);
  api.listener.start({ retryOnClose: true });
}

function scheduleRestart(id: string, wasStable = false): void {
  const r = retries.get(id) || { failures: 0, timer: null };
  // Nối được rồi rớt ngay thì vẫn chờ lâu dần, tránh đăng nhập dồn dập
  r.failures = wasStable ? 1 : r.failures + 1;
  if (r.timer) clearTimeout(r.timer);
  const wait = Math.min(zaloChatTiming.maxRestart, zaloChatTiming.restart * 2 ** (r.failures - 1));
  r.timer = setTimeout(() => {
    r.timer = null;
    void connect(id);
  }, wait);
  retries.set(id, r);
}

async function connect(id: string): Promise<void> {
  if (!accountOf(id) || lives.has(id)) return;
  if (states.get(id)?.phase !== 'connecting') setState(id, 'connecting');
  try {
    const api = await reopenZalo(id);
    if (accountOf(id) && !lives.has(id)) attach(id, api);
  } catch (err) {
    if (!accountOf(id)) return;
    const { message } = err as Error;
    // Sai phiên thì thử lại cũng vô ích, còn lại là lỗi mạng hoặc nick đang bận
    if (accountOf(id)?.status === 'expired') {
      lost(id, 'Phiên đăng nhập Zalo đã hết hạn. Vào Nick Zalo bấm Đăng nhập lại.');
    } else {
      setState(
        id,
        'error',
        err instanceof ZaloNetworkError ? message : 'Chưa nối được tới Zalo, đang thử lại.'
      );
      scheduleRestart(id);
    }
  }
}

/** Người dùng bấm Nối lại */
export async function reconnectZalo(id: string): Promise<void> {
  if (!accountOf(id)) throw new Error('Không tìm thấy nick Zalo này');
  if (states.get(id)?.phase === 'connected') return;
  cancelRestart(id);
  stop(id);
  await connect(id);
  const s = states.get(id);
  if (s?.phase === 'logged_out' || s?.phase === 'error') throw new Error(s.error);
}

registerAiChannel('zalo', {
  label: 'Zalo',
  accounts: () =>
    listZaloAccounts().map((a) => ({
      id: a.id,
      name: label(a),
      ready: states.get(a.id)?.phase === 'connected',
    })),
  async history(id, chat, limit) {
    const list = threadsOf(id).get(chat)?.messages || [];
    return list
      .filter((m) => m.kind !== 'notice' && !m.deleted)
      .slice(-limit)
      .map((m) => ({
        id: m.id,
        mine: m.mine,
        at: m.ts,
        text: m.kind === 'text' || !m.text ? previewOf(m) : `${previewOf({ ...m, text: '' })} ${m.text}`,
      }));
  },
  send: async (id, chat, text) => [(await sendZalo(id, { chat, text, replyTo: '' })).id],
  url: (id, chat) => `/zalo/chat?acc=${encodeURIComponent(id)}&chat=${encodeURIComponent(chat)}`,
});

export function startZaloChats(): void {
  setZaloChatHooks({
    onLogin: (id, api) => {
      cancelRestart(id);
      attach(id, api);
    },
    onRemove: (id) => {
      cancelRestart(id);
      stop(id);
      forgetThreads(id);
      states.delete(id);
      contacts.delete(id);
      for (const [key, c] of changedAt) if (c.account === id) changedAt.delete(key);
      bump(id);
    },
    liveApi: (id) => lives.get(id)?.api,
  });
  listZaloAccounts().forEach((a, i) => {
    if (a.status === 'expired') {
      states.set(a.id, {
        phase: 'logged_out',
        error: 'Phiên đăng nhập Zalo đã hết hạn. Vào Nick Zalo bấm Đăng nhập lại.',
      });
      return;
    }
    setTimeout(() => void connect(a.id), zaloChatTiming.firstStart + i * zaloChatTiming.startGap);
  });
}

export function stopZaloChats(): void {
  for (const id of [...retries.keys()]) cancelRestart(id);
  for (const id of [...lives.keys()]) stop(id);
  flushZaloThreads();
}

// ---- Web đọc và gửi ----

function requireAccount(id: string): void {
  if (!accountOf(id)) throw new Error('Không tìm thấy nick Zalo này');
}

function requireLive(id: string): Live {
  requireAccount(id);
  const live = lives.get(id);
  if (!live || states.get(id)?.phase !== 'connected') {
    throw new Error(states.get(id)?.error || 'Đang kết nối tới Zalo, chờ một chút rồi thử lại');
  }
  return live;
}

function toView(m: ZaloMessage) {
  const { raw, sender: _sender, stickerId: _stickerId, reactions, ...rest } = m;
  return {
    ...rest,
    ...(reactions?.length ? { reactions: reactions.map(({ uid: _uid, ...r }) => r) } : {}),
    // Chưa có phần gốc thì chưa trả lời, thu hồi được
    ...(m.mine && !raw ? { status: 'sent' as const } : {}),
  };
}

const threadName = (t: ZaloThread): string =>
  t.name || (t.id.startsWith('g') ? 'Nhóm Zalo' : 'Người dùng Zalo');

export function zaloChats(id: string) {
  requireAccount(id);
  return [...threadsOf(id).values()]
    .filter((t) => t.messages.length > 0 || t.openedAt > 0)
    .map((t) => {
      const last = t.messages.at(-1);
      return {
        id: t.id,
        name: threadName(t),
        avatar: t.avatar,
        dm: t.id.startsWith('u'),
        muted: false,
        unread: unreadOf(t),
        otherReadTs: t.otherReadTs,
        last: last
          ? toView(last)
          : {
              id: '',
              ts: t.openedAt,
              senderName: '',
              mine: false,
              kind: 'notice' as const,
              text: 'Chưa có tin nhắn',
            },
      };
    });
}

/** Nhóm thì Zalo cho kéo tin cũ, tin nhắn riêng thì không */
async function pullOlder(live: Live, thread: ZaloThread): Promise<void> {
  const at = live.cloud.get(thread.id) || { last: thread.messages[0]?.id || '', isOld: 0, done: false };
  if (at.done || !thread.id.startsWith('g')) return;
  live.cloud.set(thread.id, at);
  try {
    const page = await live.api.getCloudMessage(thread.id.slice(1), at.last || undefined, {
      isOld: at.isOld,
    });
    for (const msg of page.groupMsgs) {
      const m = fromZalo(msg);
      if (putMessage(thread, m)) void fillSticker(live, thread, m).catch(quiet('Chưa lấy được nhãn dán'));
    }
    at.done = !page.hasMore || !page.lastMsgId || page.lastMsgId === at.last;
    at.last = String(page.lastMsgId || at.last);
    at.isOld = page.isOld;
    touchThread(live.id, thread.id);
  } catch (err) {
    at.done = true;
    quiet('Chưa kéo được tin cũ của nhóm')(err as Error);
  }
}

export async function zaloMessages(id: string, chat: string, before: number, beforeId: string) {
  requireAccount(id);
  parseChatId(chat);
  const thread = threadsOf(id).get(chat);
  if (!thread) return [];
  const page = () => {
    const at = before ? thread.messages.findIndex((m) => m.id === beforeId) : thread.messages.length;
    const list = at >= 0 ? thread.messages.slice(0, at) : thread.messages.filter((m) => m.ts < before);
    return list.slice(-PAGE);
  };
  const live = lives.get(id);
  if (page().length < PAGE && live && states.get(id)?.phase === 'connected') await pullOlder(live, thread);
  return page().map(toView);
}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Câu báo lỗi của thư viện là tiếng Anh, của Zalo là tiếng Việt */
async function ask<T>(work: Promise<T>): Promise<T> {
  try {
    return await withTimeout(
      work,
      zaloChatTiming.send,
      'Zalo trả lời quá lâu. Kiểm tra lại cuộc trò chuyện trước khi gửi lần nữa.'
    );
  } catch (err) {
    if (!(err instanceof ZaloApiError)) throw err;
    if (/is not allowed/.test(err.message)) throw new Error('Zalo không cho gửi loại tệp này');
    throw new Error(`Zalo không nhận: ${err.message}`);
  }
}

function requireMessage(id: string, chat: string, message: string): { thread: ZaloThread; m: ZaloMessage } {
  parseChatId(chat);
  const thread = threadsOf(id).get(chat);
  const m = thread?.messages.find((x) => x.id === message);
  if (!thread || !m) throw new Error('Không tìm thấy tin nhắn này');
  return { thread, m };
}
function requireRaw(m: ZaloMessage): NonNullable<ZaloMessage['raw']> {
  if (!m.raw) throw new Error('Tin này vừa gửi, chờ vài giây rồi thử lại');
  return m.raw;
}

export async function sendZalo(
  id: string,
  input: { chat: string; text: string; replyTo: string; file?: UploadedFile }
) {
  const live = requireLive(id);
  const { threadId, type } = parseChatId(input.chat);
  const thread = getThread(id, input.chat);
  if (!input.text.trim() && !input.file) throw new Error('Chưa nhập nội dung');

  let quoted: ZaloMessage | undefined;
  let quote: NonNullable<ZaloMessage['raw']> | undefined;
  if (input.replyTo) {
    quoted = requireMessage(id, input.chat, input.replyTo).m;
    quote = requireRaw(quoted);
  }
  let attachment: ReturnType<typeof toAttachment> | undefined;
  if (input.file) {
    const { path: filePath, mime } = await resolveUpload(input.file, MAX_FILE_MB);
    attachment = toAttachment(
      await fs.promises.readFile(filePath),
      input.file.name || input.file.filename,
      mime
    );
  }

  const startedAt = Date.now();
  const res = await ask(
    live.api.sendMessage(
      {
        msg: input.text,
        ...(quote && quoted ? { quote: { ...quote, msgId: quoted.id } } : {}),
        ...(attachment ? { attachments: [attachment] } : {}),
      },
      threadId,
      type
    )
  );
  const msgId = String(res.attachment[0]?.msgId || res.message?.msgId || '');
  if (attachment) await waitForEcho(thread, msgId);
  const message: ZaloMessage = {
    id: msgId || `tam-${startedAt}`,
    ts: startedAt,
    sender: '',
    senderName: '',
    mine: true,
    kind: !attachment
      ? 'text'
      : 'width' in attachment.metadata
        ? 'image'
        : attachment.filename.endsWith('.mp4')
          ? 'video'
          : 'file',
    text: input.text,
    ...(attachment ? { fileName: attachment.filename } : {}),
    ...(quoted ? { replyTo: quoted.id, replyText: previewOf(quoted) } : {}),
  };
  if (putMessage(thread, message)) changed(id, thread);
  return toView(thread.messages.find((m) => m.id === message.id) || message);
}

async function waitForEcho(thread: ZaloThread, msgId: string): Promise<void> {
  const until = Date.now() + zaloChatTiming.echo;
  while (Date.now() < until && !thread.messages.some((m) => m.id === msgId)) {
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

export async function reactZalo(id: string, chat: string, message: string, emoji: string): Promise<void> {
  const live = requireLive(id);
  const { thread, m } = requireMessage(id, chat, message);
  const icon = emoji ? iconOf(emoji) : Reactions.NONE;
  if (icon === undefined) throw new Error('Zalo không có cảm xúc này');
  const dest = { data: { msgId: m.id, cliMsgId: requireRaw(m).cliMsgId }, ...parseChatId(chat) };
  await ask(live.api.addReaction(icon as Reactions, dest));
  setReaction(m, { uid: 'me', name: '', emoji, mine: true });
  changed(id, thread);
}

/** all = thu hồi với mọi người, không thì chỉ xóa khỏi TeleHub */
export async function removeZaloMessage(
  id: string,
  chat: string,
  message: string,
  all: boolean
): Promise<void> {
  requireAccount(id);
  const { thread, m } = requireMessage(id, chat, message);
  if (all) {
    const live = requireLive(id);
    const { threadId, type } = parseChatId(chat);
    await ask(live.api.undo({ msgId: m.id, cliMsgId: requireRaw(m).cliMsgId }, threadId, type));
    recall(m);
  } else thread.messages.splice(thread.messages.indexOf(m), 1);
  changed(id, thread);
}

const SEEN_BATCH = 20;

/** seen = báo "Đã xem" cho người kia, không thì chỉ xóa số chưa đọc trên TeleHub */
export async function readZalo(id: string, chat: string, seen: boolean): Promise<void> {
  requireAccount(id);
  const { type } = parseChatId(chat);
  const thread = threadsOf(id).get(chat);
  if (!thread) return;
  if (seen) {
    const live = requireLive(id);
    const list = thread.messages.filter((m) => !m.mine && m.raw).slice(-SEEN_BATCH);
    if (list.length > 0) {
      await ask(
        live.api.sendSeenEvent(
          list.map((m) => ({ ...requireRaw(m), msgId: m.id, st: 0, at: 0, cmd: 0 })),
          type
        )
      );
    }
  }
  const last = thread.messages.at(-1)?.ts || 0;
  if (last <= thread.readTs) return;
  thread.readTs = last;
  changed(id, thread);
}

export async function zaloContacts(id: string): Promise<Contact[]> {
  const live = requireLive(id);
  await loadContacts(live);
  return [...(contacts.get(id)?.list.values() || [])].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

/** Mở cuộc trò chuyện từ danh bạ, kể cả khi chưa nhắn lần nào */
export function openZaloChat(id: string, chat: string): void {
  requireAccount(id);
  parseChatId(chat);
  const known = contacts.get(id)?.list.get(chat);
  const thread = getThread(id, chat);
  thread.openedAt = Date.now();
  thread.readTs ||= Date.now();
  if (known) {
    thread.name = known.name;
    thread.avatar = known.avatar;
  }
  changed(id, thread);
}
