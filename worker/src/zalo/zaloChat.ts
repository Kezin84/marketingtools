import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  CloseReason,
  FriendEventType,
  MuteAction,
  Reactions,
  ThreadType,
  ZaloApiError,
  type API,
  type Message,
  type Style,
} from 'zca-js';
import { sentByField, trackSent } from '../autoReply/sentBy';
import { aiIncoming, aiOutgoing, forgetAiChat, registerAiChannel } from '../ai/aiReply';
import { fetchTrustedAudio } from '../voice/tinyasr';
import { getNotificationSettings } from '../db/firebase';
import { resolveUpload, type UploadedFile } from '../facebook/facebookService';
import type { InboxMember, InboxMention } from '../inbox/nickInbox';
import { findLast, readState } from '../inbox/readState';
import { bulkKnows, bulkTalk } from '../outreach/bulkReplies';
import { isHeard } from '../utils/callInfo';
import { pushChat, type ChatPush } from '../utils/chatPush';
import { onWake } from '../utils/wakeWatch';
import {
  keepZaloSession,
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
  ownCallMessage,
  parseChatId,
  previewOf,
  toAttachment,
  type OwnCall,
  type ZaloMessage,
} from './zaloMessage';
import { checkPinAllowed, dropOldPinKeys, dropPinKey, isPinKey, openWithPin } from './zaloPin';
import {
  clearThread,
  dropMessage,
  flushZaloThreads,
  forgetThreads,
  getThread,
  markSeen,
  isMuted,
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
  /** Rớt thì nối lại ngay bằng phiên đang có, hết các lần này mới đăng nhập lại */
  quick: [1_000, 3_000, 5_000, 10_000],
  /** Rớt mà nối lại được trong khoảng này thì web không cần báo gì */
  grace: 12_000,
  /** Mở kết nối quá chừng này mà Zalo chưa nhận nick thì bỏ, nối lần khác */
  handshake: 30_000,
  /** Giữ được từ chừng này thì tính là lần nối tốt, lần rớt sau lại chờ từ mức ngắn nhất */
  stable: 60_000,
  restart: 5_000,
  maxRestart: 5 * 60_000,
  /** Điện thoại mất mạng thì chưa đụng tới Zalo, thử lại dày hơn */
  maxOffline: 45_000,
  heartbeat: 60_000,
  /** Zalo Web cứ 2 phút báo một lần là còn đang mở */
  keepAlive: 120_000,
  /** Zalo báo hết phiên: thử lại vài lần cho chắc rồi mới báo người dùng */
  confirm: [60_000, 3 * 60_000],
  /** Đã báo người dùng thì vẫn thỉnh thoảng thử lại, càng lâu càng thưa */
  recheck: 30 * 60_000,
  maxRecheck: 6 * 60 * 60_000,
  /** Bị nơi khác giành kết nối thì chờ lâu dần rồi mới thử lại */
  regain: [10 * 60_000, 30 * 60_000, 60 * 60_000],
  hold: 25_000,
  settle: 300,
  /** Đang nối vẫn hỏi lại tin gần đây, phòng khi Zalo không báo một tin nào đó */
  recheckNews: 10 * 60_000,
  /** Xin từng trang tin bị lỡ */
  page: 10_000,
  pageGap: 700,
  send: 80_000,
};
const PAGE = 40;
/** Lỡ nhiều tin thì xin tối đa chừng này trang mỗi loại */
const MAX_MISSED_PAGES = 20;
/** Lùi mốc lỡ tin một chút cho chắc */
const MISSED_MARGIN_MS = 60_000;
const MAX_FILE_MB = 25;
const MAX_RECENT = 100;
const GROUP_BATCH = 50;
const CONTACTS_TTL_MS = 30 * 60_000;
/** Ghim, ẩn, tắt thông báo có thể bị đổi trong app Zalo nên thỉnh thoảng đọc lại */
const FLAGS_TTL_MS = 2 * 60_000;
const PRESENCE_TTL_MS = 25_000;
const PRESENCE_WAIT_MS = 10_000;
/** Lần truy cập cuối: hỏi chừng này người vừa nhắn gần nhất, mỗi người cách nhau một chút */
const SEEN_PEOPLE = 15;
const SEEN_GAP_MS = 1_500;
const SEEN_REFRESH_MS = 5 * 60_000;
const SEEN_KEEP_MS = 10 * 60_000;
/** Hai lần hỏi ai đang hoạt động cách nhau quá mức này thì không đoán được lúc rời đi */
const LEFT_GAP_MS = 2 * 60_000;
/** Đang gõ thì Zalo báo liên tục, chỉ chuyển cho web cách nhau chừng này */
const TYPING_GAP_MS = 3_000;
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
  faces?: string[];
}
interface Live {
  id: string;
  api: API;
  heartbeat: NodeJS.Timeout | null;
  keepAlive: NodeJS.Timeout | null;
  /** Hẹn nối lại, hoặc hạn chót chờ Zalo nhận nick */
  timer: NodeJS.Timeout | null;
  /** Hẹn báo web là đang mất kết nối */
  grace: NodeJS.Timeout | null;
  /** Lúc Zalo nhận nick ở lần nối này, 0 = chưa nhận */
  connectedAt: number;
  /** Số lần nối lại nhanh liền nhau */
  quick: number;
  /** Tin mới nhất đã có trước khi nối, tin sau mốc này là tin bị lỡ */
  lastTs: number;
  /** Lần cuối còn nghe thấy Zalo. Mạng có thể đã chết từ lâu trước lúc báo rớt */
  heardAt: number;
  news: NodeJS.Timeout | null;
  /** Đang xin tin bị lỡ của tin nhắn riêng và của nhóm */
  asking: Map<ThreadType, { again: boolean }>;
  /** Có trang tin cũ vừa về */
  onPage: Map<ThreadType, (list: Message[]) => void>;
  /** Loại tin nào còn đoạn bị lỡ chưa lấy bù xong, tính từ lúc nào */
  gaps: Map<ThreadType, number>;
  /** Nhóm đã hỏi lại trang mới nhất gần đây */
  freshGroups: Set<string>;
  /** Đã hỏi tên và ảnh của các cuộc trò chuyện này rồi */
  asked: Set<string>;
  /** Vị trí kéo tin cũ của từng nhóm */
  cloud: Map<string, { last: string; isOld: number; done: boolean }>;
  flagsAt: number;
  /** Tăng mỗi lần đổi từ SUPER SONAI, để lần đọc bắt đầu trước đó không ghi đè */
  flagsVersion: number;
  /** Bạn bè đang hoạt động */
  online: { at: number; chats: string[] };
  lastSeen: Map<string, { at: number; seen: LastSeen }>;
  /** Đang hỏi dần lần truy cập cuối của những người vừa nhắn */
  askingSeen?: boolean;
  /** Ảnh người nhắn trong nhóm mà không có trong danh bạ: uid → ảnh, rỗng = chưa có */
  people: Map<string, { name: string; avatar: string }>;
}
interface LastSeen {
  /** 0 = người này ẩn trạng thái hoạt động */
  ts: number;
}
/** Ghim, ẩn, tắt thông báo đang có trên Zalo */
interface Flags {
  pinned: Set<string>;
  hidden: Set<string>;
  muted: Map<string, number>;
}

const lives = new Map<string, Live>();
const states = new Map<string, ChatState>();
const retries = new Map<string, { failures: number; timer: NodeJS.Timeout | null }>();
/** Số lần liền nhau bị nơi khác giành kết nối */
const kicks = new Map<string, number>();
/** friends = null là chưa đọc được danh bạ */
const contacts = new Map<
  string,
  { at: number; list: Map<string, Contact>; friends: Set<string> | null }
>();
const flags = new Map<string, Flags>();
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
/** user trống = chat riêng, người kia đang gõ */
const typing = new Map<
  string,
  { account: string; chat: string; user: string; on: boolean; seq: number; at: number }
>();
/** Nhóm vừa được mở trên web. Nhóm khác có người gõ thì không báo, kẻo nhóm đông làm web hỏi liên tục */
const lookedAt = new Map<string, number>();
const LOOKED_MS = 30 * 60_000;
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
  noteBulk(account, thread);
}
/** Khách vừa được nhắn hàng loạt thì xem họ có nhắn lại chưa, ai đã trả lời */
function noteBulk(account: string, thread: ZaloThread): void {
  if (!bulkKnows('zalo', account, thread.id)) return;
  const talks = thread.messages.slice(-30).flatMap((m) => {
    if (m.kind === 'notice' || m.deleted) return [];
    const { sentBy } = sentByField(scopeOf(account, thread.id), {
      id: m.id,
      mine: m.mine,
      text: m.text,
      at: m.ts,
    });
    if (sentBy === 'greet') return [];
    const auto = Boolean(sentBy && sentBy !== 'ai-ok');
    return [{ mine: m.mine, text: previewOf(m), at: m.ts, auto }];
  });
  bulkTalk('zalo', account, thread.id, talks);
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
    states: Object.fromEntries(
      ids.map((id) => [
        id,
        {
          ...(states.get(id) || { phase: 'starting' as const, error: '' }),
          hasHidden: hasHidden(id),
        },
      ])
    ),
    changes: sameBoot
      ? [...changedAt.values()]
          .filter((c) => c.seq > since)
          .map(({ account, chat }) => ({ account, chat }))
      : ids.map((account) => ({ account, chat: '' })),
    recent: sameBoot ? recent.filter((e) => e.seq > since) : [],
    typing: sameBoot
      ? [...typing.values()]
          .filter((t) => t.seq > since)
          .map(({ account, chat, user, on }) => {
            const thread = user ? threadsOf(account).get(chat) : undefined;
            return {
              account,
              chat,
              on,
              user,
              name: thread ? nameInGroup(account, thread, user) : '',
              avatar: user ? faceOf(account, user) : '',
            };
          })
      : [],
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
  const news = now.changes.length + now.recent.length + now.typing.length;
  if (!wait || clientBoot !== boot || news > 0) return now;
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

const accountOf = (id: string): ZaloAccountView | undefined =>
  listZaloAccounts().find((a) => a.id === id);
const label = (a?: ZaloAccountView): string => a?.note || a?.name || 'Zalo';

function push(
  account: ZaloAccountView,
  n: Pick<ChatPush, 'text' | 'tag' | 'url' | 'ref' | 'system'> & { title: string }
): void {
  if (!getNotificationSettings().notifyDm) return;
  const { title, ...rest } = n;
  const nick = label(account);
  pushChat({
    ...rest,
    platform: 'zalo',
    account: account.id,
    nick,
    dm: true,
    sender: title,
    chatTitle: title,
    botTitle: `[${nick}] ${title}`,
  });
}

/** Ảnh khách và ảnh khách vừa gửi, cho thông báo trên điện thoại */
export const zaloFace = (id: string, chat: string): string =>
  threadsOf(id).get(chat)?.avatar || contacts.get(id)?.list.get(chat)?.avatar || '';
export const zaloPhoto = (id: string, chat: string, message: string): string =>
  threadsOf(id)
    .get(chat)
    ?.messages.find((m) => m.id === message && !m.deleted)?.media || '';

function lost(id: string, error: string, quietly = false): void {
  const was = states.get(id)?.phase;
  setState(id, 'logged_out', error);
  const account = accountOf(id);
  if (!account || quietly || was === 'logged_out') return;
  push(account, {
    title: 'Mất kết nối tin nhắn Zalo',
    system: true,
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
  const same = String(thread?.faces || '') === String(c.faces || '');
  if (!thread || (thread.name === c.name && thread.avatar === c.avatar && same)) return;
  if (c.faces || c.avatar) thread.faces = c.faces;
  thread.name = c.name || thread.name;
  thread.avatar = c.avatar || thread.avatar;
  changed(id, thread);
}

async function readGroups(api: API, ids: string[]): Promise<Contact[]> {
  const out: Contact[] = [];
  const me = String(api.getOwnId());
  for (let i = 0; i < ids.length; i += GROUP_BATCH) {
    const { gridInfoMap } = await api.getGroupInfo(ids.slice(i, i + GROUP_BATCH));
    for (const [gid, g] of Object.entries(gridInfoMap || {})) {
      const avatar = g.fullAvt || g.avt || '';
      // Nhóm chưa đặt ảnh thì app Zalo tự ghép ảnh vài thành viên
      const faces = avatar
        ? []
        : (g.currentMems || [])
            .filter((m) => String(m.id).split('_')[0] !== me && m.avatar)
            .slice(0, 2)
            .map((m) => m.avatar);
      out.push({
        chat: `g${gid}`,
        name: g.name || 'Nhóm Zalo',
        avatar,
        ...(faces.length ? { faces } : {}),
      });
    }
  }
  return out;
}

/** Danh bạ và nhóm của nick, giữ lại nửa tiếng */
async function loadContacts(live: Live): Promise<void> {
  const known = contacts.get(live.id);
  if (known && Date.now() - known.at < CONTACTS_TTL_MS) return;
  const list = new Map(known?.list);
  const entry = { at: Date.now(), list, friends: known?.friends || null };
  contacts.set(live.id, entry);
  const [friends, groups] = await Promise.allSettled([
    live.api.getAllFriends(),
    live.api.getAllGroups().then((g) => readGroups(live.api, Object.keys(g.gridVerMap || {}))),
  ]);
  if (friends.status === 'fulfilled') {
    entry.friends = new Set((friends.value || []).map((f) => `u${f.userId}`));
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
    entry.at = 0;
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

const FACE_BATCH = 50;
const faceOf = (id: string, uid: string): string =>
  contacts.get(id)?.list.get(`u${uid}`)?.avatar || lives.get(id)?.people.get(uid)?.avatar || '';

const nameInGroup = (id: string, thread: ZaloThread, uid: string): string =>
  findLast(thread.messages, (m) => m.sender === uid && Boolean(m.senderName))?.senderName ||
  contacts.get(id)?.list.get(`u${uid}`)?.name ||
  lives.get(id)?.people.get(uid)?.name ||
  '';

/** Những người đã nhắn trong nhóm */
export function zaloWriters(id: string, chat: string): InboxMember[] {
  const names = new Map<string, string>();
  for (const m of threadsOf(id).get(chat)?.messages || []) {
    if (!m.mine && m.sender && m.senderName) names.set(m.sender, m.senderName);
  }
  return [...names].map(([uid, name]) => ({ id: uid, name, avatar: faceOf(id, uid) }));
}

/** Hỏi tên, ảnh của những người lạ trong nhóm, có rồi thì báo web tải lại */
async function lookUpPeople(live: Live, wanted: Map<string, ZaloThread>): Promise<void> {
  const uids = [...wanted.keys()]
    .filter((uid) => !live.people.has(uid) && !faceOf(live.id, uid))
    .slice(0, FACE_BATCH);
  if (uids.length === 0) return;
  // Mỗi người chỉ hỏi một lần
  for (const uid of uids) live.people.set(uid, { name: '', avatar: '' });
  const { changed_profiles: found } = await live.api.getUserInfo(uids);
  for (const [key, u] of Object.entries(found || {})) {
    live.people.set(u.userId || key.split('_')[0], {
      name: u.displayName || u.zaloName || '',
      avatar: u.avatar || '',
    });
  }
  const got = uids.filter((uid) => live.people.get(uid)?.name || live.people.get(uid)?.avatar);
  for (const thread of new Set(got.map((uid) => wanted.get(uid)!))) changed(live.id, thread);
}

// ---- Ghim, ẩn, tắt thông báo ----

function applyFlags(id: string, thread: ZaloThread): void {
  const f = flags.get(id);
  if (!f) return;
  const pinned = f.pinned.has(thread.id);
  const hidden = f.hidden.has(thread.id);
  const mutedUntil = f.muted.get(thread.id) || 0;
  if (
    Boolean(thread.pinned) === pinned &&
    Boolean(thread.hidden) === hidden &&
    (thread.mutedUntil || 0) === mutedUntil
  )
    return;
  Object.assign(thread, { pinned, hidden, mutedUntil });
  changed(id, thread);
}

/** Nick này có cuộc trò chuyện ẩn nào không, kể cả cái chưa có tin trên SUPER SONAI */
function hasHidden(id: string): boolean {
  return (flags.get(id)?.hidden.size || 0) > 0 || [...threadsOf(id).values()].some((t) => t.hidden);
}

async function loadFlags(live: Live): Promise<void> {
  if (Date.now() - live.flagsAt < FLAGS_TTL_MS) return;
  live.flagsAt = Date.now();
  const version = live.flagsVersion;
  const before = hasHidden(live.id);
  const [pins, hides, mutes] = await Promise.allSettled([
    live.api.getPinConversations(),
    live.api.getHiddenConversations(),
    live.api.getMute(),
  ]);
  if (lives.get(live.id) !== live || version !== live.flagsVersion) return;
  const threads = [...threadsOf(live.id).values()];
  // Phần nào không đọc được thì giữ như đang lưu
  const f: Flags = flags.get(live.id) || {
    pinned: new Set(threads.filter((t) => t.pinned).map((t) => t.id)),
    hidden: new Set(threads.filter((t) => t.hidden).map((t) => t.id)),
    muted: new Map(threads.filter(isMuted).map((t) => [t.id, t.mutedUntil || 0])),
  };
  if (pins.status === 'fulfilled')
    f.pinned = new Set((pins.value?.conversations || []).map(String));
  if (hides.status === 'fulfilled') {
    dropOldPinKeys(live.id, String(hides.value?.pin || ''));
    f.hidden = new Set(
      (hides.value?.threads || []).map(
        (t) => `${Number(t.is_group) === 1 ? 'g' : 'u'}${t.thread_id}`
      )
    );
  }
  if (mutes.status === 'fulfilled') {
    const until = (e: { duration: number; startTime: number }): number =>
      Number(e.duration) === -1 ? -1 : (Number(e.startTime) + Number(e.duration)) * 1000;
    f.muted = new Map([
      ...(mutes.value?.chatEntries || []).map((e) => [`u${e.id}`, until(e)] as const),
      ...(mutes.value?.groupChatEntries || []).map((e) => [`g${e.id}`, until(e)] as const),
    ]);
  }
  flags.set(live.id, f);
  for (const t of threads) applyFlags(live.id, t);
  if (hasHidden(live.id) !== before) bump(live.id);
  const failed = [pins, hides, mutes].find((r) => r.status === 'rejected');
  if (failed)
    console.warn('[zalo] Chưa đọc đủ ghim, ẩn, tắt thông báo:', (failed.reason as Error).message);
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
  let message = fromZalo(msg);
  const chat = chatIdOf(String(msg.threadId), msg.type);
  if (!/^[ug]\d+$/.test(chat) || !message.id) return null;
  const fresh = !threadsOf(live.id).has(chat);
  const thread = getThread(live.id, chat);
  // Cuộc trò chuyện lần đầu thấy: tin có từ trước lần nối đầu tiên thì coi như đã đọc
  if (fresh) {
    thread.readTs = isNew ? message.ts - 1 : live.lastTs || Date.now();
    applyFlags(live.id, thread);
  }
  if (!putMessage(thread, message)) return null;
  // Cuộc gọi đã tự ghi thì bản trong khung chat biết rõ kết quả hơn bản Zalo báo về
  message = thread.messages.find((m) => m.id === message.id) || message;
  if (!thread.name && msg.type === ThreadType.User && !message.mine)
    thread.name = message.senderName;
  // Trả lời từ điện thoại nghĩa là đã đọc
  if (message.mine) {
    thread.readTs = Math.max(thread.readTs, message.ts);
    thread.marked = false;
  }
  changed(live.id, thread);
  void lookUp(live, thread).catch(quiet('Chưa đọc được tên cuộc trò chuyện'));
  void fillSticker(live, thread, message).catch(quiet('Chưa lấy được nhãn dán'));
  return { thread, message };
}

/** Ghi cuộc gọi vừa thực hiện bằng SUPER SONAI vào khung chat */
export function addZaloCall(id: string, chat: string, call: Omit<OwnCall, 'sender'>): void {
  const account = accountOf(id);
  if (!account) return;
  const { threadId } = parseChatId(chat);
  const message = ownCallMessage({ ...call, sender: call.mine ? String(account.uid) : threadId });
  const fresh = !threadsOf(id).has(chat);
  const thread = getThread(id, chat);
  if (fresh) {
    thread.readTs = message.ts - 1;
    applyFlags(id, thread);
  }
  if (!message.mine) message.senderName = thread.name;
  if (!putMessage(thread, message)) return;
  if (message.mine) {
    thread.readTs = Math.max(thread.readTs, message.ts);
    thread.marked = false;
    aiOutgoing('zalo', id, chat, message);
    autoReply?.outgoing(id, chat, message);
  }
  changed(id, thread);
  const live = lives.get(id);
  if (live) void lookUp(live, thread).catch(quiet('Chưa đọc được tên cuộc trò chuyện'));
}

/** Phần tự động trả lời nghe tin riêng qua đây */
export interface ZaloAutoReplyHooks {
  incoming(id: string, thread: ZaloThread, message: ZaloMessage): void;
  outgoing(id: string, chat: string, message: ZaloMessage): void;
  /** Đang chuẩn bị gửi tin tự động cho khách này */
  busy(id: string, chat: string): boolean;
  isAuto(id: string, chat: string, message: ZaloMessage): boolean;
}
let autoReply: ZaloAutoReplyHooks | null = null;
export function setZaloAutoReplyHooks(hooks: ZaloAutoReplyHooks | null): void {
  autoReply = hooks;
}

/** Hai nick của mình nhắn nhau mà đều tự trả lời thì lặp mãi */
export const canAutoReplyZalo = (thread: ZaloThread): boolean =>
  !thread.hidden && !thread.blocked && !listZaloAccounts().some((a) => `u${a.uid}` === thread.id);

/** Bạn bè có từ trước mà chưa có tin nào ở đây: có thể đã nhắn nhau lâu rồi. Không rõ thì ném lỗi. */
export async function isOldZaloFriend(id: string, thread: ZaloThread): Promise<boolean> {
  if (thread.friendAt) return false;
  const live = lives.get(id);
  if (live) await loadContacts(live);
  const friends = contacts.get(id)?.friends;
  if (!friends) throw new Error('Chưa đọc được danh bạ');
  return friends.has(thread.id);
}

function onMessage(live: Live, msg: Message): void {
  const saved = store(live, msg, true);
  if (!saved) return;
  const { thread, message } = saved;
  const dm = msg.type === ThreadType.User;
  const wrote = typing.get(`${live.id}|${thread.id}|${dm ? '' : message.sender}`);
  if (!message.mine && wrote?.on) {
    wrote.on = false;
    wrote.seq = ++seq;
  }
  if (message.mine) {
    if (dm) {
      aiOutgoing('zalo', live.id, thread.id, message);
      autoReply?.outgoing(live.id, thread.id, message);
    }
    return;
  }
  const account = accountOf(live.id);
  // Khách gọi thì chủ nick tự gọi lại, không để máy trả lời thay
  if (dm && !message.call && canAutoReplyZalo(thread)) {
    if (message.kind !== 'notice') autoReply?.incoming(live.id, thread, message);
    aiIncoming('zalo', live.id, thread.id, {
      name: thread.name || message.senderName || 'Khách Zalo',
      at: message.ts,
    });
  }
  const name = message.senderName || 'Người dùng Zalo';
  const text = previewOf(message);
  if (isMuted(thread) || thread.hidden || isHeard(message.call, message.mine)) return;
  if (message.call && message.kind === 'notice') return;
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
    text,
    tag: `zalo_${live.id}_${thread.id}`,
    url: `/zalo/chat?acc=${encodeURIComponent(live.id)}&chat=${thread.id}`,
    ref: { c: thread.id, ...(message.kind === 'image' && message.media ? { m: message.id } : {}) },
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

function setReaction(
  m: ZaloMessage,
  r: { uid: string; name: string; emoji: string; mine: boolean }
): void {
  const others = (m.reactions || []).filter((x) => x.uid !== r.uid && !(x.mine && r.mine));
  m.reactions = r.emoji ? [...others, r] : others;
}

function onSeen(live: Live, chat: string, people: unknown[], ids: unknown[], sentAt = 0): void {
  const thread = threadsOf(live.id).get(chat);
  if (!thread) return;
  const me = accountOf(live.id)?.uid;
  const others = people.map(String).filter((uid) => uid !== me);
  if (markSeen(thread, others, ids.map(String), sentAt)) changed(live.id, thread);
}

function listen(live: Live): void {
  const { listener } = live.api;
  const current = () => lives.get(live.id) === live;
  // Phiên hỏng thì đường nối vẫn mở được rồi mới bị cắt, nên có khóa giải mã mới tính là đã nối.
  // Có khóa rồi cũng mới xin được tin bị lỡ
  listener.on('cipher_key', (key) => {
    if (!current()) return;
    clearLiveTimers(live);
    watchCalls(live, key);
    live.connectedAt = Date.now();
    setState(live.id, 'connected');
    startHeartbeat(live);
    startKeepAlive(live);
    void loadContacts(live).catch(quiet('Chưa đọc được danh bạ'));
    void loadFlags(live).catch(quiet('Chưa đọc được ghim, ẩn, tắt thông báo'));
    askMissedAll(live);
    if (live.news) clearInterval(live.news);
    live.news = setInterval(() => askMissedAll(live), zaloChatTiming.recheckNews);
  });
  listener.on('message', (m) => current() && onMessage(live, m));
  listener.on('old_messages', (list, type) => {
    if (!current()) return;
    const added = list.filter((m) => store(live, m, false)).length;
    if (added > 0) console.log(`[zalo] Lấy bù ${added} tin của ${label(accountOf(live.id))}`);
    live.onPage.get(type)?.(list);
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
      const people = s.type === ThreadType.Group ? s.data.seenUids : [s.threadId];
      const real = s.type === ThreadType.Group ? [] : [s.data.realMsgId];
      onSeen(live, chatIdOf(String(s.threadId), s.type), people, [s.data.msgId, ...real]);
    }
  });
  // Có lúc Zalo gộp "đã xem" vào tin báo "đã nhận"
  listener.on('delivered_messages', (list) => {
    if (!current()) return;
    for (const { type, data } of list) {
      const people = data.seenUids || [];
      const to = type === ThreadType.Group ? data.groupId : people[0];
      if (people.length === 0) continue;
      onSeen(
        live,
        chatIdOf(String(to), type),
        people,
        [data.msgId, data.realMsgId],
        Number(data.mSTs)
      );
    }
  });
  listener.on('typing', (t) => {
    if (!current()) return;
    const chat = chatIdOf(String(t.threadId), t.type);
    const thread = threadsOf(live.id).get(chat);
    if (!thread) return;
    const user = t.type === ThreadType.User ? '' : String(t.data.uid || '');
    const key = `${live.id}|${chat}|${user}`;
    if (t.type !== ThreadType.User) {
      if (!user || Date.now() - (lookedAt.get(`${live.id}|${chat}`) || 0) > LOOKED_MS) return;
      if (!faceOf(live.id, user) && !live.people.has(user)) {
        // Có tên và ảnh rồi thì báo web lần nữa
        void lookUpPeople(live, new Map([[user, thread]]))
          .then(() => {
            const shown = typing.get(key);
            if (!shown?.on) return;
            shown.seq = ++seq;
            wake();
          })
          .catch(quiet('Chưa lấy được ảnh người đang gõ'));
      }
    }
    const last = typing.get(key);
    if (last?.on && Date.now() - last.at < TYPING_GAP_MS) return;
    typing.set(key, { account: live.id, chat, user, on: true, seq: ++seq, at: Date.now() });
    wake();
  });
  listener.on('friend_event', (e) => {
    if (!current() || e.type !== FriendEventType.ADD || !/^\d+$/.test(e.threadId)) return;
    const chat = `u${e.threadId}`;
    const known = contacts.get(live.id);
    if (known) {
      known.friends?.add(chat);
      // Lần mở danh bạ tới thì đọc lại để có bạn mới
      known.at = 0;
    }
    const fresh = !threadsOf(live.id).has(chat);
    const thread = getThread(live.id, chat);
    thread.friendAt = Date.now();
    if (fresh) thread.readTs = thread.friendAt;
    touchThread(live.id, chat);
  });
  listener.on('error', (err) => {
    console.warn(
      '[zalo] Lỗi kết nối tin nhắn:',
      (err as { message?: string })?.message || 'không rõ'
    );
  });
  listener.on('closed', (code, reason) => {
    if (!current()) return;
    const lasted = live.connectedAt ? Date.now() - live.connectedAt : 0;
    const stable = lasted >= zaloChatTiming.stable;
    console.warn(
      `[zalo] ${label(accountOf(live.id))} rớt kết nối: mã ${code}${reason ? ` (${reason})` : ''}, ${
        lasted ? `giữ được ${Math.round(lasted / 1000)} giây` : 'Zalo chưa nhận nick'
      }`
    );
    if (live.connectedAt) {
      live.lastTs = live.heardAt;
      markGap(live);
    }
    if (live.heartbeat) clearInterval(live.heartbeat);
    if (live.keepAlive) clearInterval(live.keepAlive);
    if (live.news) clearInterval(live.news);
    if (live.timer) clearTimeout(live.timer);
    live.heartbeat = live.keepAlive = live.news = live.timer = null;
    live.connectedAt = 0;
    if (stable) {
      live.quick = 0;
      kicks.delete(live.id);
      cancelRestart(live.id);
    }
    if (code === CloseReason.DuplicateConnection || code === CloseReason.KickConnection) {
      drop(live);
      kicked(live.id);
      return;
    }
    const wait = zaloChatTiming.quick[live.quick++];
    if (wait === undefined) {
      drop(live);
      setState(live.id, 'connecting', RECONNECTING);
      scheduleRestart(live.id);
      return;
    }
    live.grace ??= setTimeout(() => {
      if (current()) setState(live.id, 'connecting', RECONNECTING);
    }, zaloChatTiming.grace);
    live.timer = setTimeout(() => open(live), wait);
  });
}

const RECONNECTING = 'Mất kết nối tới Zalo, đang tự nối lại.';

/** Mở kết nối nhận tin. Tự lo việc nối lại, vì thư viện giành lại cả khi nick đang mở Zalo Web ở nơi khác. */
function open(live: Live): void {
  live.timer = setTimeout(() => {
    console.warn('[zalo] Zalo không trả lời lúc nối, bỏ để nối lại');
    socketOf(live)?.terminate();
  }, zaloChatTiming.handshake);
  live.api.listener.start({ retryOnClose: false });
}

/** Nick đang mở Zalo Web ở nơi khác. Giành lại ngay thì hai bên đá nhau liên tục, nên chờ rồi mới thử. */
function kicked(id: string): void {
  const count = (kicks.get(id) || 0) + 1;
  kicks.set(id, count);
  const { regain } = zaloChatTiming;
  const wait = regain[Math.min(count, regain.length) - 1];
  lost(
    id,
    `Nick này đang mở Zalo Web ở nơi khác nên bị ngắt. Tự nối lại sau ${Math.round(wait / 60_000)} phút, hoặc bấm Nối lại để dùng ngay ở đây.`,
    // Thử giành lại mà vẫn bị ngắt thì lần đầu đã báo rồi
    count > 1
  );
  restartIn(id, wait);
}

interface Socket {
  ping: () => void;
  terminate: () => void;
  on: (ev: string, fn: (data: Buffer) => void) => void;
}
const socketOf = (live: Live): Socket | null =>
  (live.api.listener as unknown as { ws: Socket | null }).ws;

type CallHook = (account: string, api: API, frame: Buffer, key: string) => void;
let callHook: CallHook | null = null;
/** Thư viện bỏ qua tin báo cuộc gọi, nên phần gọi điện đọc thẳng dữ liệu gốc */
export function setZaloCallHook(hook: CallHook): void {
  callHook = hook;
}
const watched = new WeakSet<Socket>();
function watchCalls(live: Live, key: string): void {
  const ws = socketOf(live);
  if (!ws || watched.has(ws)) return;
  watched.add(ws);
  ws.on('message', (frame) => {
    if (lives.get(live.id) === live && Buffer.isBuffer(frame))
      callHook?.(live.id, live.api, frame, key);
  });
}

/** Điện thoại đổi mạng thì kết nối chết mà không ai báo, nên phải tự hỏi thăm */
function startHeartbeat(live: Live): void {
  const ws = socketOf(live);
  if (live.heartbeat) clearInterval(live.heartbeat);
  if (!ws) return;
  let silent = 0;
  const beat = () => {
    silent = 0;
    live.heardAt = Date.now();
  };
  beat();
  ws.on('pong', beat);
  ws.on('message', beat);
  live.heartbeat = setInterval(() => {
    silent++;
    if (silent === 1) return ws.ping();
    // Im lặng có thể do Zalo không trả lời ping, nên xin tin cũ là thứ chắc chắn được trả lời rồi mới kết luận
    if (silent === 2) return live.api.listener.requestOldMessages(ThreadType.User);
    console.warn('[zalo] Zalo im lặng quá lâu, coi như đứt mạng');
    ws.terminate();
  }, zaloChatTiming.heartbeat);
}

/** Báo cho Zalo là phiên này còn đang mở, như Zalo Web vẫn làm */
function startKeepAlive(live: Live): void {
  if (live.keepAlive) clearInterval(live.keepAlive);
  live.keepAlive = setInterval(() => {
    void keepZaloSession(live.id, live.api).catch(quiet('Chưa báo được là còn đang mở'));
  }, zaloChatTiming.keepAlive);
}

// ---- Lấy bù tin bị lỡ ----

/** Xin một trang tin gần đây. null = Zalo không trả lời */
function askPage(live: Live, type: ThreadType, lastId: string | null): Promise<Message[] | null> {
  return new Promise((resolve) => {
    const finish = (list: Message[] | null) => {
      clearTimeout(timer);
      if (live.onPage.get(type) === finish) live.onPage.delete(type);
      resolve(list);
    };
    const timer = setTimeout(() => finish(null), zaloChatTiming.page);
    live.onPage.set(type, finish);
    live.api.listener.requestOldMessages(type, lastId);
  });
}

const tsOf = (m: Message): number => Number(m.data.ts) || 0;

/**
 * Mỗi lần Zalo chỉ trả một trang tin gần đây, lỡ nhiều hơn thì phải xin tiếp tới khi chạm mốc còn nghe được.
 * Zalo không công bố mốc gửi kèm là để xin tin trước hay sau nó: thử xin tin cũ hơn trước,
 * không ra gì thì đưa mốc là tin cuối cùng đã có.
 */
async function askMissed(live: Live, type: ThreadType): Promise<void> {
  const connection = live.connectedAt;
  const alive = () =>
    lives.get(live.id) === live && live.connectedAt === connection && connection > 0;
  const first = await askPage(live, type, null);
  if (!first) return;
  const from = live.gaps.get(type) || 0;
  if (from && first.length > 0) await fillGap(live, type, from, first, alive);
  // Rớt giữa chừng thì giữ mốc, nối lại sẽ lấy tiếp
  if (alive()) live.gaps.delete(type);
}

async function fillGap(
  live: Live,
  type: ThreadType,
  from: number,
  first: Message[],
  alive: () => boolean
): Promise<void> {
  const seen = new Set(first.map((m) => String(m.data.msgId)));
  const oldestOf = (list: Message[]) => list.reduce((a, b) => (tsOf(b) < tsOf(a) ? b : a));
  let oldest = oldestOf(first);
  let pages = 1;
  const next = async (lastId: string): Promise<Message[]> => {
    pages++;
    await new Promise((r) => setTimeout(r, zaloChatTiming.pageGap));
    if (!alive()) return [];
    const list = (await askPage(live, type, lastId)) || [];
    const fresh = list.filter((m) => !seen.has(String(m.data.msgId)));
    for (const m of fresh) seen.add(String(m.data.msgId));
    return fresh;
  };
  while (alive() && tsOf(oldest) > from && pages < MAX_MISSED_PAGES) {
    const older = (await next(String(oldest.data.msgId))).filter((m) => tsOf(m) < tsOf(oldest));
    if (older.length === 0) break;
    oldest = oldestOf(older);
  }
  if (tsOf(oldest) <= from) return;
  const prefix = type === ThreadType.Group ? 'g' : 'u';
  let anchor = '';
  let anchorTs = 0;
  for (const t of threadsOf(live.id).values()) {
    if (!t.id.startsWith(prefix)) continue;
    const m = [...t.messages].reverse().find((x) => x.raw && x.ts <= from);
    if (m && m.ts > anchorTs) [anchor, anchorTs] = [m.id, m.ts];
  }
  while (alive() && anchor && pages < MAX_MISSED_PAGES) {
    const newer = (await next(anchor)).filter((m) => tsOf(m) > anchorTs);
    if (newer.length === 0) break;
    const last = newer.reduce((a, b) => (tsOf(b) > tsOf(a) ? b : a));
    [anchor, anchorTs] = [String(last.data.msgId), tsOf(last)];
    if (anchorTs >= tsOf(oldest)) return;
  }
}

/** Ghi nhớ từ lúc nào thì không còn nghe được Zalo */
function markGap(live: Live): void {
  if (!live.lastTs) return;
  for (const type of [ThreadType.User, ThreadType.Group]) {
    if (!live.gaps.has(type)) live.gaps.set(type, live.lastTs - MISSED_MARGIN_MS);
  }
}

function askMissedAll(live: Live): void {
  live.freshGroups.clear();
  for (const type of [ThreadType.User, ThreadType.Group]) {
    const busy = live.asking.get(type);
    if (busy) {
      busy.again = true;
      continue;
    }
    const job = { again: false };
    live.asking.set(type, job);
    void askMissed(live, type)
      .catch(quiet('Chưa xin được tin bị lỡ'))
      .finally(() => {
        live.asking.delete(type);
        if (job.again && lives.get(live.id) === live && live.connectedAt) askMissedAll(live);
      });
  }
}

/** Điện thoại vừa ngủ dậy: kết nối cũ thường đã chết, bỏ để nối lại ngay thay vì chờ vài phút mới biết */
function onPhoneWake(): void {
  for (const live of lives.values()) if (live.connectedAt) socketOf(live)?.terminate();
}

// ---- Bật, tắt kết nối ----

function clearLiveTimers(live: Live): void {
  if (live.heartbeat) clearInterval(live.heartbeat);
  if (live.keepAlive) clearInterval(live.keepAlive);
  if (live.news) clearInterval(live.news);
  if (live.timer) clearTimeout(live.timer);
  if (live.grace) clearTimeout(live.grace);
  live.heartbeat = live.keepAlive = live.news = live.timer = live.grace = null;
}

function drop(live: Live): void {
  clearLiveTimers(live);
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
  const live: Live = {
    id,
    api,
    heartbeat: null,
    keepAlive: null,
    timer: null,
    grace: null,
    connectedAt: 0,
    quick: 0,
    lastTs,
    heardAt: lastTs,
    news: null,
    asking: new Map(),
    onPage: new Map(),
    gaps: new Map(),
    freshGroups: new Set(),
    asked: new Set(),
    cloud: new Map(),
    flagsAt: 0,
    flagsVersion: 0,
    online: { at: 0, chats: [] },
    lastSeen: new Map(),
    people: new Map(),
  };
  markGap(live);
  lives.set(id, live);
  signedOut.delete(id);
  setState(id, 'connecting');
  listen(live);
  open(live);
}

/** Đăng nhập lại, chờ lâu dần để khỏi đăng nhập dồn dập */
function scheduleRestart(id: string, max = zaloChatTiming.maxRestart): void {
  const failures = (retries.get(id)?.failures || 0) + 1;
  restartIn(id, Math.min(max, zaloChatTiming.restart * 2 ** (failures - 1)), failures);
}

function restartIn(id: string, wait: number, failures = 0): void {
  const r = retries.get(id) || { failures: 0, timer: null };
  r.failures = failures;
  if (r.timer) clearTimeout(r.timer);
  r.timer = setTimeout(() => {
    r.timer = null;
    void connect(id);
  }, wait);
  retries.set(id, r);
}

/** Số lần liền nhau Zalo báo nick này hết phiên */
const signedOut = new Map<string, number>();
const SIGNED_OUT = 'Phiên đăng nhập Zalo đã hết hạn. Vào Nick Zalo bấm Đăng nhập lại.';

function onSignedOut(id: string): void {
  const { confirm, recheck, maxRecheck } = zaloChatTiming;
  const times = signedOut.get(id) || 0;
  signedOut.set(id, times + 1);
  console.warn(`[zalo] ${label(accountOf(id))}: Zalo báo hết phiên lần ${times + 1}`);
  if (times < confirm.length) {
    setState(id, 'connecting', RECONNECTING);
    restartIn(id, confirm[times]);
    return;
  }
  const late = times - confirm.length;
  lost(id, SIGNED_OUT, late > 0);
  restartIn(id, Math.min(maxRecheck, recheck * 2 ** Math.min(late, 10)));
}

async function connect(id: string): Promise<void> {
  if (!accountOf(id) || lives.has(id)) return;
  // Đã báo hết phiên thì thử lại trong im lặng
  const told = (signedOut.get(id) || 0) > zaloChatTiming.confirm.length;
  if (!told && states.get(id)?.phase !== 'connecting') setState(id, 'connecting');
  try {
    const api = await reopenZalo(id);
    if (accountOf(id) && !lives.has(id)) attach(id, api);
  } catch (err) {
    if (!accountOf(id)) return;
    const { message } = err as Error;
    const offline = err instanceof ZaloNetworkError;
    if (!offline && accountOf(id)?.status === 'expired') {
      onSignedOut(id);
    } else if (told) {
      restartIn(id, zaloChatTiming.maxRestart);
    } else {
      setState(id, 'error', offline ? message : 'Chưa nối được tới Zalo, đang thử lại.');
      scheduleRestart(id, offline ? zaloChatTiming.maxOffline : undefined);
    }
  }
}

/** Người dùng bấm Nối lại */
export async function reconnectZalo(id: string): Promise<void> {
  if (!accountOf(id)) throw new Error('Không tìm thấy nick Zalo này');
  if (states.get(id)?.phase === 'connected') return;
  kicks.delete(id);
  // Người dùng tự bấm thì hỏng là trả lời ngay, khỏi gửi thêm thông báo
  if (signedOut.has(id)) signedOut.set(id, zaloChatTiming.confirm.length + 1);
  cancelRestart(id);
  stop(id);
  await connect(id);
  const s = states.get(id);
  if (s?.phase === 'logged_out' || s?.phase === 'error') throw new Error(s.error);
  if (signedOut.has(id)) throw new Error(RECONNECTING);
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
        auto: autoReply?.isAuto(id, chat, m) || false,
        at: m.ts,
        text:
          m.kind === 'text' || !m.text
            ? previewOf(m)
            : `${previewOf({ ...m, text: '' })} ${m.text}`,
        ...(m.kind === 'audio' && m.media
          ? {
              voice: {
                key: `zalo:${id}:${m.id}`,
                load: () => fetchTrustedAudio(m.media!),
              },
            }
          : {}),
      }));
  },
  send: async (id, chat, text) => [(await sendZalo(id, { chat, text, replyTo: '' })).id],
  busy: (id, chat) => autoReply?.busy(id, chat) || false,
  typing: typeZalo,
  url: (id, chat) => `/zalo/chat?acc=${encodeURIComponent(id)}&chat=${encodeURIComponent(chat)}`,
});

let watchingWake = false;

export function startZaloChats(): void {
  if (!watchingWake) onWake(onPhoneWake);
  watchingWake = true;
  setZaloChatHooks({
    onLogin: (id, api) => {
      kicks.delete(id);
      cancelRestart(id);
      attach(id, api);
    },
    onRemove: (id) => {
      cancelRestart(id);
      stop(id);
      forgetThreads(id);
      states.delete(id);
      kicks.delete(id);
      signedOut.delete(id);
      contacts.delete(id);
      flags.delete(id);
      dropOldPinKeys(id);
      for (const [key, c] of changedAt) if (c.account === id) changedAt.delete(key);
      for (const [key, t] of typing) if (t.account === id) typing.delete(key);
      bump(id);
    },
    liveApi: (id) => lives.get(id)?.api,
  });
  listZaloAccounts().forEach((a, i) => {
    if (a.status === 'expired') {
      // Lần trước có thể Zalo báo nhầm, vẫn thử lại một lần
      states.set(a.id, { phase: 'logged_out', error: SIGNED_OUT });
      signedOut.set(a.id, zaloChatTiming.confirm.length + 1);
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

export function requireLive(id: string): Live {
  requireAccount(id);
  const live = lives.get(id);
  if (!live || states.get(id)?.phase !== 'connected') {
    throw new Error(states.get(id)?.error || 'Đang kết nối tới Zalo, chờ một chút rồi thử lại');
  }
  return live;
}

const scopeOf = (id: string, chat: string): string => `zalo:${id}:${chat}`;

function toView(id: string, chat: string, m: ZaloMessage) {
  const {
    raw,
    sender: _sender,
    stickerId: _stickerId,
    callRef: _ref,
    callAt: _at,
    reactions,
    ...rest
  } = m;
  return {
    ...rest,
    ...(reactions?.length ? { reactions: reactions.map(({ uid: _uid, ...r }) => r) } : {}),
    // Chưa có phần gốc thì chưa trả lời, thu hồi được
    ...(m.mine && !raw ? { status: 'sent' as const } : {}),
    ...sentByField(scopeOf(id, chat), { id: m.id, mine: m.mine, text: m.text, at: m.ts }),
  };
}

const threadName = (t: ZaloThread): string =>
  t.name || (t.id.startsWith('g') ? 'Nhóm Zalo' : 'Người dùng Zalo');

// ---- Trò chuyện ẩn, phải có mã PIN mới xem được ----

/** Trả về chìa khóa để web gửi kèm khi xem trò chuyện ẩn của nick này */
export async function unlockZaloHidden(id: string, pin: string): Promise<{ key: string }> {
  const live = requireLive(id);
  checkPinAllowed(id, pin);
  const hash = String((await askZalo(live.api.getHiddenConversations()))?.pin || '');
  if (!hash) throw new Error('Nick này chưa đặt mã PIN ẩn trò chuyện trong app Zalo');
  return { key: openWithPin(id, pin, hash) };
}

export function lockZaloHidden(key: string): void {
  dropPinKey(key);
}

/** Cuộc trò chuyện ẩn mà chưa mở khóa thì không cho đụng tới */
export function isZaloLocked(id: string, chat: string, key: string): boolean {
  const hidden = threadsOf(id).get(chat)?.hidden || flags.get(id)?.hidden.has(chat);
  return Boolean(hidden) && !isPinKey(id, key);
}

/** Chưa mở khóa thì không trả về các cuộc trò chuyện ẩn */
export function zaloChats(id: string, key = '') {
  requireAccount(id);
  const live = lives.get(id);
  const connected = live && states.get(id)?.phase === 'connected';
  if (connected) void loadFlags(live).catch(quiet('Chưa đọc được ghim, ẩn, tắt thông báo'));
  const viewers = new Map<string, ZaloThread>();
  const list = [...threadsOf(id).values()]
    .filter((t) => (t.messages.length > 0 || t.openedAt > 0) && !isZaloLocked(id, t.id, key))
    .map((t) => {
      const last = t.messages.at(-1);
      const read = readState({ ...t, dm: t.id.startsWith('u') }, (uid) => ({
        name: nameInGroup(id, t, uid),
        avatar: faceOf(id, uid),
      }));
      for (const p of read.seenBy?.people || []) viewers.set(p.id, t);
      return {
        id: t.id,
        name: threadName(t),
        avatar: t.avatar,
        ...(t.faces?.length ? { faces: t.faces } : {}),
        dm: t.id.startsWith('u'),
        muted: isMuted(t),
        pinned: Boolean(t.pinned),
        hidden: Boolean(t.hidden),
        blocked: Boolean(t.blocked),
        unread: unreadOf(t) || (t.marked ? 1 : 0),
        ...read,
        last: last
          ? toView(id, t.id, last)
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
  if (connected) {
    void lookUpPeople(live, viewers).catch(quiet('Chưa lấy được ảnh người đã xem'));
  }
  return list;
}

const pulling = new WeakMap<ZaloThread, Promise<void>>();

/** Nhóm thì Zalo cho kéo tin cũ, tin nhắn riêng thì không. Đang kéo dở thì chờ chung một lượt. */
function pullOlder(live: Live, thread: ZaloThread): Promise<void> {
  const running = pulling.get(thread);
  if (running) return running;
  const job = askOlder(live, thread).finally(() => pulling.delete(thread));
  pulling.set(thread, job);
  return job;
}

async function askOlder(live: Live, thread: ZaloThread): Promise<void> {
  const at = live.cloud.get(thread.id) || {
    last: thread.messages[0]?.id || '',
    isOld: 0,
    done: false,
  };
  if (at.done || !thread.id.startsWith('g')) return;
  live.cloud.set(thread.id, at);
  try {
    const page = await live.api.getCloudMessage(thread.id.slice(1), at.last || undefined, {
      isOld: at.isOld,
    });
    for (const msg of page.groupMsgs) {
      const m = fromZalo(msg);
      if (putMessage(thread, m))
        void fillSticker(live, thread, m).catch(quiet('Chưa lấy được nhãn dán'));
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

/** Mở nhóm thì hỏi lại các tin mới nhất, phòng khi có tin lỡ mà Zalo không gửi bù */
async function freshenGroup(live: Live, thread: ZaloThread): Promise<void> {
  if (live.freshGroups.has(thread.id)) return;
  live.freshGroups.add(thread.id);
  const known = new Set(thread.messages.map((m) => m.id));
  let last = '';
  let isOld = 0;
  let added = 0;
  for (let i = 0; i < 3; i++) {
    const page = await live.api.getCloudMessage(thread.id.slice(1), last || undefined, { isOld });
    for (const msg of page.groupMsgs) {
      const m = fromZalo(msg);
      if (!putMessage(thread, m)) continue;
      added++;
      void fillSticker(live, thread, m).catch(quiet('Chưa lấy được nhãn dán'));
    }
    const next = String(page.lastMsgId || '');
    if (!page.hasMore || !next || next === last) break;
    if (page.groupMsgs.some((m) => known.has(String(m.data.msgId)))) break;
    last = next;
    isOld = page.isOld;
  }
  if (added > 0) changed(live.id, thread);
}

export async function zaloMessages(id: string, chat: string, before: number, beforeId: string) {
  requireAccount(id);
  parseChatId(chat);
  const thread = threadsOf(id).get(chat);
  if (!thread) return [];
  if (chat.startsWith('g')) lookedAt.set(`${id}|${chat}`, Date.now());
  const page = () => {
    const at = before
      ? thread.messages.findIndex((m) => m.id === beforeId)
      : thread.messages.length;
    const list =
      at >= 0 ? thread.messages.slice(0, at) : thread.messages.filter((m) => m.ts < before);
    return list.slice(-PAGE);
  };
  const live = lives.get(id);
  if (page().length < PAGE && live && states.get(id)?.phase === 'connected') {
    const older = pullOlder(live, thread);
    // Có sẵn tin mới nhất thì trả ngay, tin cũ về sau sẽ tự báo cho web tải lại
    if (before || page().length === 0) await older;
  }
  if (!before && live && chat.startsWith('g') && states.get(id)?.phase === 'connected') {
    void freshenGroup(live, thread).catch(quiet('Chưa hỏi lại được tin mới của nhóm'));
  }
  const list = page();
  if (!chat.startsWith('g')) return list.map((m) => toView(id, chat, m));
  if (live && states.get(id)?.phase === 'connected') {
    const writers = new Map(list.flatMap((m) => (!m.mine && m.sender ? [[m.sender, thread]] : [])));
    void lookUpPeople(live, writers).catch(quiet('Chưa lấy được ảnh người trong nhóm'));
  }
  return list.map((m) => {
    const senderAvatar = m.mine ? '' : faceOf(id, m.sender);
    return { ...toView(id, chat, m), ...(senderAvatar ? { senderAvatar } : {}) };
  });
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
export async function askZalo<T>(work: Promise<T>, ms = zaloChatTiming.send): Promise<T> {
  try {
    return await withTimeout(
      work,
      ms,
      'Zalo trả lời quá lâu. Kiểm tra lại cuộc trò chuyện trước khi gửi lần nữa.'
    );
  } catch (err) {
    if (!(err instanceof ZaloApiError)) throw err;
    if (/is not allowed/.test(err.message)) throw new Error('Zalo không cho gửi loại tệp này');
    throw new Error(`Zalo không nhận: ${err.message}`);
  }
}

function requireMessage(
  id: string,
  chat: string,
  message: string
): { thread: ZaloThread; m: ZaloMessage } {
  parseChatId(chat);
  const thread = threadsOf(id).get(chat);
  const m = thread?.messages.find((x) => x.id === message);
  if (!thread || !m) throw new Error('Không tìm thấy tin nhắn này');
  return { thread, m };
}
function requireRaw(m: ZaloMessage): NonNullable<ZaloMessage['raw']> {
  if (!m.raw && m.call) throw new Error('Zalo không cho làm việc này với cuộc gọi');
  if (!m.raw) throw new Error('Tin này vừa gửi, chờ vài giây rồi thử lại');
  return m.raw;
}

/** Tự thêm tin vừa gửi vào khung chat. Zalo báo lại sau vài giây thì bản đầy đủ thay vào. */
function settleSent(id: string, thread: ZaloThread, message: ZaloMessage) {
  if (putMessage(thread, message)) changed(id, thread);
  return toView(id, thread.id, thread.messages.find((m) => m.id === message.id) || message);
}

/** Nhãn dán trong kho của Zalo. Zalo không cho gửi nhãn dán kèm trả lời tin khác. */
export async function sendZaloSticker(
  id: string,
  chat: string,
  sticker: { id: number; cateId: number; type: number },
  media: string
) {
  const live = requireLive(id);
  const { threadId, type } = parseChatId(chat);
  const thread = getThread(id, chat);
  if (media) stickers.set(sticker.id, media);
  const startedAt = Date.now();
  const res = await askZalo(live.api.sendSticker(sticker, threadId, type));
  const msgId = String(res?.msgId || '');
  const message: ZaloMessage = {
    id: msgId || `tam-${startedAt}`,
    ts: startedAt,
    sender: '',
    senderName: '',
    mine: true,
    kind: 'sticker',
    text: '',
    stickerId: sticker.id,
    ...(media ? { media } : {}),
  };
  return settleSent(id, thread, message);
}

interface ZaloText {
  chat: string;
  text: string;
  replyTo: string;
  /** Người được tag, id là mã người dùng Zalo */
  mentions?: InboxMention[];
}

export async function sendZalo(id: string, input: ZaloText & { file?: UploadedFile }) {
  if (!input.file) return sendZaloContent(id, input);
  const { path: filePath, mime } = await resolveUpload(input.file, MAX_FILE_MB);
  const data = await fs.promises.readFile(filePath);
  if (input.file.voice) return sendZaloVoice(id, input.chat, data);
  return sendZaloContent(id, input, { data, name: input.file.name || input.file.filename, mime });
}

/** Tin thoại: tải tệp lên kho của Zalo trước, rồi gửi địa chỉ của nó thành tin thoại */
async function sendZaloVoice(id: string, chat: string, data: Buffer) {
  const live = requireLive(id);
  const { threadId, type } = parseChatId(chat);
  const thread = getThread(id, chat);
  const startedAt = Date.now();
  const track = trackSent(scopeOf(id, chat), '');
  const [up] = await askZalo(
    live.api.uploadAttachment(
      { data, filename: `ghi-am-${startedAt}.m4a`, metadata: { totalSize: data.length } },
      threadId,
      type
    )
  );
  const media = up && 'fileUrl' in up ? up.fileUrl : '';
  if (!media) throw new Error('Zalo chưa nhận được ghi âm, hãy gửi lại');
  const res = await askZalo(live.api.sendVoice({ voiceUrl: media }, threadId, type));
  const msgId = String(res?.msgId || '');
  track(msgId);
  return settleSent(id, thread, {
    id: msgId || `tam-${startedAt}`,
    ts: startedAt,
    sender: '',
    senderName: '',
    mine: true,
    kind: 'audio',
    text: '',
    media,
  });
}

export async function sendZaloContent(
  id: string,
  input: ZaloText,
  file?: { data: Buffer; name: string; mime: string }
) {
  const live = requireLive(id);
  const { threadId, type } = parseChatId(input.chat);
  const thread = getThread(id, input.chat);
  if (!input.text.trim() && !file) throw new Error('Chưa nhập nội dung');

  let quoted: ZaloMessage | undefined;
  let quote: NonNullable<ZaloMessage['raw']> | undefined;
  if (input.replyTo) {
    quoted = requireMessage(id, input.chat, input.replyTo).m;
    quote = requireRaw(quoted);
  }
  const attachment = file && toAttachment(file.data, file.name, file.mime);

  const track = trackSent(scopeOf(id, input.chat), input.text);
  const startedAt = Date.now();
  const res = await askZalo(
    live.api.sendMessage(
      {
        msg: input.text,
        ...(input.mentions?.length
          ? {
              mentions: input.mentions.map((m) => ({ pos: m.offset, uid: m.id, len: m.length })),
            }
          : {}),
        ...(quote && quoted ? { quote: { ...quote, msgId: quoted.id } } : {}),
        ...(attachment ? { attachments: [attachment] } : {}),
      },
      threadId,
      type
    )
  );
  const msgId = String(res.attachment[0]?.msgId || res.message?.msgId || '');
  track(msgId);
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
    ...(attachment?.filename.endsWith('.gif') ? { gif: true } : {}),
    ...(quoted ? { replyTo: quoted.id, replyText: previewOf(quoted) } : {}),
  };
  return settleSent(id, thread, message);
}

/** Gửi một bài đăng: ảnh thành một album, rồi tới tệp khác, chữ nằm dưới cùng. Tin tự hiện trong khung chat. */
export async function postZalo(
  id: string,
  chat: string,
  post: { text: string; styles: Style[]; files: UploadedFile[] }
): Promise<void> {
  const live = requireLive(id);
  const { threadId, type } = parseChatId(chat);
  const all: Array<ReturnType<typeof toAttachment>> = [];
  for (const f of post.files) {
    const { path: filePath, mime } = await resolveUpload(f, MAX_FILE_MB);
    all.push(toAttachment(await fs.promises.readFile(filePath), f.name || f.filename, mime));
  }
  const isPhoto = (a: (typeof all)[number]): boolean =>
    'width' in a.metadata && !a.filename.endsWith('.gif');
  const photos = all.filter(isPhoto);
  const send = (content: Parameters<API['sendMessage']>[0], files = 1): Promise<unknown> =>
    askZalo(
      live.api.sendMessage(content, threadId, type),
      zaloChatTiming.send * Math.max(1, files)
    );

  let { text } = post;
  // Chú thích của ảnh không nhận chữ đậm, nghiêng nên khi có định dạng thì gửi chữ riêng
  const caption = all.length === 1 && photos.length === 1 && post.styles.length === 0 ? text : '';
  if (caption) text = '';
  for (const part of [caption, text, ...(all.length ? [''] : [])]) {
    if (part || all.length) trackSent(scopeOf(id, chat), part);
  }
  if (photos.length) await send({ msg: caption, attachments: photos }, photos.length);
  let sent = photos.length;
  try {
    for (const a of all.filter((x) => !isPhoto(x))) {
      await send({ msg: '', attachments: [a] });
      sent++;
    }
    if (text) await send({ msg: text, ...(post.styles.length ? { styles: post.styles } : {}) });
  } catch (err) {
    if (sent === 0) throw err;
    throw new Error(`Mới gửi được ${sent} tệp. ${(err as Error).message}`);
  }
}

/** Ảnh, video, tệp của một tin, dùng khi chia sẻ tin đó sang nhóm khác */
export function zaloMessageFile(id: string, chat: string, message: string): ZaloMessage {
  requireAccount(id);
  return requireMessage(id, chat, message).m;
}

export async function reactZalo(
  id: string,
  chat: string,
  message: string,
  emoji: string
): Promise<void> {
  const live = requireLive(id);
  const { thread, m } = requireMessage(id, chat, message);
  const icon = emoji ? iconOf(emoji) : Reactions.NONE;
  if (icon === undefined) throw new Error('Zalo không có cảm xúc này');
  const dest = { data: { msgId: m.id, cliMsgId: requireRaw(m).cliMsgId }, ...parseChatId(chat) };
  await askZalo(live.api.addReaction(icon as Reactions, dest));
  setReaction(m, { uid: 'me', name: '', emoji, mine: true });
  changed(id, thread);
}

/** all = thu hồi với mọi người, không thì chỉ xóa khỏi SUPER SONAI */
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
    await askZalo(live.api.undo({ msgId: m.id, cliMsgId: requireRaw(m).cliMsgId }, threadId, type));
    recall(m);
  } else dropMessage(thread, m);
  changed(id, thread);
}

/** Xóa ở phía mình, trong app Zalo cũng mất. Người kia vẫn còn. */
export async function deleteZaloMessage(id: string, chat: string, message: string): Promise<void> {
  const live = requireLive(id);
  const { thread, m } = requireMessage(id, chat, message);
  // Dòng cuộc gọi tự ghi chỉ có ở đây, Zalo không giữ nên không cần báo
  if (m.raw || !m.call) {
    const { cliMsgId, uidFrom } = requireRaw(m);
    await askZalo(
      live.api.deleteMessage(
        { data: { cliMsgId, msgId: m.id, uidFrom }, ...parseChatId(chat) },
        true
      )
    );
  }
  dropMessage(thread, m);
  changed(id, thread);
}

function requireThread(id: string, chat: string): ZaloThread {
  parseChatId(chat);
  const thread = threadsOf(id).get(chat);
  if (!thread) throw new Error('Không tìm thấy cuộc trò chuyện này');
  return thread;
}

/** Xóa cả cuộc trò chuyện ở phía mình, trong app Zalo cũng mất */
export async function deleteZaloChat(id: string, chat: string): Promise<void> {
  const live = requireLive(id);
  const thread = requireThread(id, chat);
  const { threadId, type } = parseChatId(chat);
  const last = thread.messages.filter((m) => m.raw).at(-1);
  if (last) {
    const { cliMsgId, uidFrom } = requireRaw(last);
    await askZalo(
      live.api.deleteChat({ ownerId: uidFrom, cliMsgId, globalMsgId: last.id }, threadId, type)
    );
  } else if (thread.messages.some((m) => !m.call)) throw new Error('Tin vừa gửi, chờ vài giây rồi thử lại');
  clearThread(thread);
  changed(id, thread);
}

const DAY_S = 24 * 3600;
const VN_OFFSET_S = 7 * 3600;
export type ZaloMute = '1h' | '4h' | '8am' | 'forever' | 'off';

function muteSeconds(mute: ZaloMute): number {
  if (mute === '1h') return 3600;
  if (mute === '4h') return 4 * 3600;
  if (mute === '8am') {
    const sinceEight = (Math.floor(Date.now() / 1000) + VN_OFFSET_S - 8 * 3600) % DAY_S;
    return DAY_S - sinceEight;
  }
  return -1;
}

export interface ZaloFlagPatch {
  pinned?: boolean;
  hidden?: boolean;
  blocked?: boolean;
  unread?: boolean;
  mute?: ZaloMute;
}

/** Đổi trên Zalo trước rồi mới ghi lại ở đây. Riêng đánh dấu chưa đọc chỉ có trên SUPER SONAI. */
export async function flagZaloChat(id: string, chat: string, patch: ZaloFlagPatch): Promise<void> {
  requireAccount(id);
  const thread = requireThread(id, chat);
  const { threadId, type } = parseChatId(chat);
  const saved = flags.get(id);
  const keep = (set: Set<string> | undefined, on: boolean) =>
    on ? set?.add(chat) : set?.delete(chat);

  if (patch.unread) thread.marked = true;
  if (patch.pinned !== undefined) {
    const live = requireLive(id);
    await askZalo(live.api.setPinnedConversations(patch.pinned, threadId, type));
    live.flagsVersion++;
    keep(saved?.pinned, patch.pinned);
    thread.pinned = patch.pinned;
  }
  if (patch.hidden !== undefined) {
    const live = requireLive(id);
    if (patch.hidden && !(await askZalo(live.api.getHiddenConversations()))?.pin) {
      throw new Error(
        'Nick này chưa có mã PIN ẩn trò chuyện. Mở app Zalo, ẩn thử một cuộc trò chuyện để đặt mã PIN rồi quay lại đây.'
      );
    }
    await askZalo(live.api.setHiddenConversations(patch.hidden, threadId, type));
    live.flagsVersion++;
    keep(saved?.hidden, patch.hidden);
    thread.hidden = patch.hidden;
    if (patch.hidden) forgetAiChat('zalo', id, chat);
  }
  if (patch.mute) {
    const live = requireLive(id);
    const off = patch.mute === 'off';
    const seconds = muteSeconds(patch.mute);
    const action = off ? MuteAction.UNMUTE : MuteAction.MUTE;
    await askZalo(live.api.setMute({ duration: seconds, action }, threadId, type));
    live.flagsVersion++;
    thread.mutedUntil = off ? 0 : seconds === -1 ? -1 : Date.now() + seconds * 1000;
    if (off) saved?.muted.delete(chat);
    else saved?.muted.set(chat, thread.mutedUntil);
  }
  if (patch.blocked !== undefined) {
    if (!chat.startsWith('u')) throw new Error('Chỉ chặn được một người, không chặn được nhóm');
    const live = requireLive(id);
    await askZalo(patch.blocked ? live.api.blockUser(threadId) : live.api.unblockUser(threadId));
    thread.blocked = patch.blocked;
  }
  changed(id, thread);
}

/** Hiện "đang nhập" ở phía người kia */
export async function typeZalo(id: string, chat: string): Promise<void> {
  const { threadId, type } = parseChatId(chat);
  await requireLive(id).api.sendTypingEvent(threadId, type);
}

const SEEN_BATCH = 20;

/** seen = báo "Đã xem" cho người kia, không thì chỉ xóa số chưa đọc trên SUPER SONAI */
export async function readZalo(id: string, chat: string, seen: boolean): Promise<void> {
  requireAccount(id);
  const { type } = parseChatId(chat);
  const thread = threadsOf(id).get(chat);
  if (!thread) return;
  if (seen) {
    const live = requireLive(id);
    const list = thread.messages.filter((m) => !m.mine && m.raw).slice(-SEEN_BATCH);
    if (list.length > 0) {
      await askZalo(
        live.api.sendSeenEvent(
          list.map((m) => ({ ...requireRaw(m), msgId: m.id, st: 0, at: 0, cmd: 0 })),
          type
        )
      );
    }
  }
  const last = thread.messages.at(-1)?.ts || 0;
  if (last <= thread.readTs && !thread.marked) return;
  thread.readTs = Math.max(thread.readTs, last);
  thread.marked = false;
  changed(id, thread);
}

// ---- Trạng thái hoạt động ----

async function readOnline(live: Live): Promise<void> {
  const before = live.online.at;
  if (Date.now() - before < PRESENCE_TTL_MS) return;
  live.online.at = Date.now();
  try {
    const res = await withTimeout(
      live.api.getFriendOnlines(),
      PRESENCE_WAIT_MS,
      'Zalo trả lời quá lâu'
    );
    const chats = (res?.onlines || []).map((o) => `u${o.userId}`);
    // Lần hỏi trước còn thấy, lần này không thấy nữa: vừa rời đi
    if (Date.now() - before < LEFT_GAP_MS) {
      const now = new Set(chats);
      for (const chat of live.online.chats) {
        if (!now.has(chat)) live.lastSeen.set(chat, { at: Date.now(), seen: { ts: Date.now() } });
      }
    }
    live.online.chats = chats;
  } catch (err) {
    live.online.chats = [];
    quiet('Chưa đọc được ai đang hoạt động')(err as Error);
  }
}

async function readLastSeen(live: Live, chat: string): Promise<LastSeen> {
  const known = live.lastSeen.get(chat);
  if (known && Date.now() - known.at < PRESENCE_TTL_MS) return known.seen;
  const seen: LastSeen = { ts: 0 };
  live.lastSeen.set(chat, { at: Date.now(), seen });
  try {
    const res = await withTimeout(
      live.api.lastOnline(chat.slice(1)),
      PRESENCE_WAIT_MS,
      'Zalo trả lời quá lâu'
    );
    const ts = Number(res?.lastOnline) || 0;
    // Có nơi Zalo trả về giây, có nơi trả về mili giây
    if (res?.settings?.show_online_status !== false) seen.ts = ts > 0 && ts < 1e12 ? ts * 1000 : ts;
  } catch (err) {
    quiet('Chưa đọc được lần truy cập cuối')(err as Error);
  }
  return seen;
}

/** Hỏi dần lần truy cập cuối của những người vừa nhắn, giãn cách để Zalo không thấy hỏi dồn */
async function askRecentSeen(live: Live): Promise<void> {
  if (live.askingSeen) return;
  live.askingSeen = true;
  try {
    const lastFrom = (t: ZaloThread) => [...t.messages].reverse().find((m) => !m.mine)?.ts || 0;
    const recent = [...threadsOf(live.id).values()]
      .filter((t) => /^u\d+$/.test(t.id) && !t.hidden && !t.blocked && lastFrom(t) > 0)
      .sort((a, b) => lastFrom(b) - lastFrom(a))
      .slice(0, SEEN_PEOPLE);
    for (const t of recent) {
      if (lives.get(live.id) !== live || states.get(live.id)?.phase !== 'connected') return;
      const known = live.lastSeen.get(t.id);
      if (live.online.chats.includes(t.id) || (known && Date.now() - known.at < SEEN_REFRESH_MS))
        continue;
      await readLastSeen(live, t.id);
      await new Promise((resolve) => setTimeout(resolve, SEEN_GAP_MS));
    }
  } finally {
    live.askingSeen = false;
  }
}

/** Lần truy cập cuối đã biết, trừ cuộc trò chuyện ẩn */
function knownSeen(live: Live): Record<string, number> {
  const list = threadsOf(live.id);
  return Object.fromEntries(
    [...live.lastSeen]
      .filter(
        ([chat, v]) => v.seen.ts > 0 && Date.now() - v.at < SEEN_KEEP_MS && !list.get(chat)?.hidden
      )
      .map(([chat, v]) => [chat, v.seen.ts])
  );
}

/** Bạn bè đang hoạt động của mọi nick, và lần truy cập cuối của những người vừa nhắn */
export async function zaloPresence(id: string, chat: string) {
  const ready = [...lives.values()].filter((l) => states.get(l.id)?.phase === 'connected');
  const open = ready.find((l) => l.id === id);
  const [lastSeen] = await Promise.all([
    open && /^u\d+$/.test(chat) ? readLastSeen(open, chat) : { ts: 0 },
    ...ready.map(readOnline),
  ]);
  for (const live of ready)
    void askRecentSeen(live).catch(quiet('Chưa đọc được lần truy cập cuối'));
  return {
    online: Object.fromEntries(ready.map((l) => [l.id, l.online.chats])),
    seen: Object.fromEntries(ready.map((l) => [l.id, knownSeen(l)])),
    lastSeen: lastSeen.ts,
  };
}

export async function zaloContacts(id: string): Promise<Contact[]> {
  const live = requireLive(id);
  await loadContacts(live);
  return [...(contacts.get(id)?.list.values() || [])].sort((a, b) =>
    a.name.localeCompare(b.name, 'vi')
  );
}

/** Tên và ảnh của một người, chưa biết thì hỏi Zalo */
export async function zaloPerson(
  id: string,
  chat: string
): Promise<{ name: string; avatar: string }> {
  const known = threadsOf(id).get(chat);
  const friend = contacts.get(id)?.list.get(chat);
  const name = friend?.name || known?.name || '';
  if (name) return { name, avatar: friend?.avatar || known?.avatar || '' };
  const { api } = requireLive(id);
  const { changed_profiles: found } = await api.getUserInfo(parseChatId(chat).threadId);
  const u = Object.values(found || {})[0];
  return { name: u?.displayName || u?.zaloName || '', avatar: u?.avatar || '' };
}

/** Bạn bè của nick, dạng u + mã người */
export async function zaloFriendChats(id: string): Promise<Set<string>> {
  await loadContacts(requireLive(id));
  return contacts.get(id)?.friends || new Set();
}

/** Bạn bè thì đặt tên gợi nhớ (chỉ mình thấy), nhóm thì đổi tên cho mọi người */
export async function renameZaloChat(id: string, chat: string, name: string): Promise<void> {
  const live = requireLive(id);
  const { threadId, type } = parseChatId(chat);
  if (type !== ThreadType.Group) {
    await loadContacts(live);
    if (!contacts.get(id)?.friends?.has(chat)) throw new Error('hai bên chưa kết bạn');
    await askZalo(live.api.changeFriendAlias(name, threadId));
    return;
  }
  await askZalo(live.api.changeGroupName(name, threadId));
  const known = contacts.get(id)?.list.get(chat);
  if (known) known.name = name;
  const thread = threadsOf(id).get(chat);
  if (!thread) return;
  thread.name = name;
  touchThread(id, chat);
  changed(id, thread);
}
export async function dropZaloAlias(id: string, chat: string): Promise<void> {
  await askZalo(requireLive(id).api.removeFriendAlias(parseChatId(chat).threadId));
}

/** Mở cuộc trò chuyện từ danh bạ, kể cả khi chưa nhắn lần nào */
export async function openZaloChat(id: string, chat: string): Promise<void> {
  requireAccount(id);
  parseChatId(chat);
  const known = contacts.get(id)?.list.get(chat);
  const thread = getThread(id, chat);
  thread.openedAt = Date.now();
  thread.readTs ||= Date.now();
  if (known) {
    thread.name = known.name;
    thread.avatar = known.avatar;
  } else {
    // Người vừa tìm qua số điện thoại không có trong danh bạ
    const live = lives.get(id);
    if (live) await lookUp(live, thread).catch(quiet('Chưa đọc được tên cuộc trò chuyện'));
  }
  changed(id, thread);
}
