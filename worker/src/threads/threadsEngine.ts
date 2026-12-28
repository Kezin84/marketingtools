import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { InboxEngine, InboxMember, InboxPerson, EngineInput } from '../inbox/nickInbox';
import { cookieMap } from '../inbox/nickInbox';
import { readState } from '../inbox/readState';
import {
  byTime,
  flat,
  messageKey,
  readChat,
  readList,
  readMessage,
  splitKey,
  type Person,
  type ThreadsChat,
  type ThreadsMessage,
} from './threadsMessage';
import { obj, text, type Json } from './threadsPage';
import {
  CAN_MESSAGE,
  CREATE,
  FOLDER,
  HISTORY,
  MARK_READ,
  offlineId,
  REACT,
  SEND,
  THREAD,
  ThreadsError,
  ThreadsWeb,
  UNREACT,
  UNSEND,
  type Viewer,
} from './threadsWeb';

/**
 * Hộp thư của một nick Threads. Threads không báo tin mới cho chương trình ngoài nên phải hỏi lại đều đặn:
 * nhanh khi đang mở trò chuyện trên web, chậm khi không ai xem.
 */
export const threadsTiming = {
  watching: 15_000,
  idle: 45_000,
  /** Mở trò chuyện trên web trong khoảng này thì coi như đang xem */
  watchFor: 2 * 60_000,
  retry: 20_000,
  maxRetry: 10 * 60_000,
  /** Mất mạng thì thử lại dày hơn, để có mạng là nối ngay */
  maxOffline: 2 * 60_000,
  /** Threads báo hết phiên: hỏi lại vài lần cho chắc rồi mới báo người dùng */
  confirm: 60_000,
  /** Đã báo hết phiên vẫn thỉnh thoảng thử lại, càng lâu càng thưa */
  recheck: 30 * 60_000,
  maxRecheck: 6 * 60 * 60_000,
  slowDown: 15 * 60_000,
  /** Đọc lại cả cuộc trò chuyện để thấy cảm xúc, thu hồi mới */
  threadAge: 3 * 60_000,
  /** Tin cũ hơn thì không báo chuông */
  fresh: 10 * 60_000,
  check: 3_000,
  cookies: 5_000,
};
/** Cứ mấy lần hỏi hộp thư chính thì hỏi mục Yêu cầu một lần */
const REQUESTS_EVERY = 3;
/** Hết phiên phải gặp liền chừng này lần mới tin */
const SIGNED_OUT_TIMES = 3;
const KEEP_FILES_MS = 14 * 24 * 60 * 60_000;
const MAX_CACHED = 400;

interface SavedState {
  /** Tin mới nhất đã biết của cả hộp thư và của từng cuộc trò chuyện */
  since: number;
  known: Record<string, number>;
  read: Record<string, number>;
  hidden: string[];
}

interface ChatBox extends ThreadsChat {
  /** Chỗ đọc tiếp tin cũ, rỗng = đã hết, undefined = chưa biết */
  older?: string;
  loadedAt: number;
  /** Có thể còn thiếu tin ở giữa, phải đọc lại cả cuộc trò chuyện */
  hole: boolean;
}

interface Params {
  cookies?: Record<string, string>;
  chat?: string;
  before?: number;
  beforeId?: string;
  limit?: number;
  text?: string;
  replyTo?: string;
  file?: string;
  message?: string;
  emoji?: string;
  all?: boolean;
  seen?: boolean;
  user?: string;
  query?: string;
  media?: string;
}

const chatKey = (id: string): string => `!${id}`;
const chatId = (key = ''): string => {
  const m = /^!(\d{5,40})$/.exec(key);
  if (!m) throw new Error('Không tìm thấy cuộc trò chuyện này');
  return m[1];
};

function sniff(b: Buffer): string {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (b.subarray(1, 4).toString() === 'PNG') return 'image/png';
  if (b.subarray(0, 4).toString() === 'GIF8') return 'image/gif';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP')
    return 'image/webp';
  if (b.subarray(4, 8).toString() === 'ftyp') return 'video/mp4';
  return 'application/octet-stream';
}

export interface ThreadsEngineOptions extends EngineInput {
  onCookies: (header: string) => void;
}

export function createThreadsEngine({
  nick,
  dir,
  hooks,
  onCookies,
}: ThreadsEngineOptions): InboxEngine {
  const stateFile = path.join(dir, 'state.json');
  const mediaDir = path.join(dir, 'media');
  const urls = new Map<string, string>();
  const boxes = new Map<string, ChatBox>();
  let state: SavedState = { since: 0, known: {}, read: {}, hidden: [] };
  let web: ThreadsWeb | null = null;
  let me: Viewer | null = null;
  let connecting: { cookies: string; done: Promise<void> } | null = null;
  let timer: NodeJS.Timeout | null = null;
  let polling: Promise<void> | null = null;
  let watchedAt = 0;
  let failures = 0;
  let signedOut = 0;
  let polls = 0;
  let requestsOff = 0;
  let ended = false;
  let phase = '';
  let cookieTimer: NodeJS.Timeout | null = null;
  let lateCookies = '';

  // ---- Lưu trên máy ----
  function saveState(): void {
    const ids = Object.keys(state.known);
    // Chỉ giữ những cuộc trò chuyện gần đây
    if (ids.length > 500) {
      const keep = new Set(ids.sort((a, b) => state.known[b] - state.known[a]).slice(0, 400));
      state.known = Object.fromEntries(Object.entries(state.known).filter(([k]) => keep.has(k)));
      state.read = Object.fromEntries(Object.entries(state.read).filter(([k]) => keep.has(k)));
    }
    state.hidden = state.hidden.slice(-1000);
    const tmp = `${stateFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, stateFile);
  }

  function flushCookies(): void {
    if (cookieTimer) clearTimeout(cookieTimer);
    cookieTimer = null;
    if (lateCookies) onCookies(lateCookies);
    lateCookies = '';
  }
  const flushIn = (delay: number): void => {
    if (cookieTimer) clearTimeout(cookieTimer);
    cookieTimer = setTimeout(flushCookies, delay);
  };

  /** Vài cookie đổi sau mỗi lần hỏi, gom lại cho đỡ ghi máy */
  function takeCookies(header: string, urgent: boolean): void {
    lateCookies = header;
    if (urgent) flushCookies();
    else cookieTimer ??= setTimeout(flushCookies, 10 * 60_000);
  }

  const keep = (url: string): string => {
    let key = url;
    try {
      const u = new URL(url);
      // Phần sau dấu hỏi là chữ ký đổi liên tục, cùng một ảnh thì đường dẫn vẫn thế
      key = u.pathname;
    } catch {
      return '';
    }
    const id = crypto.createHash('sha1').update(key).digest('hex');
    urls.delete(id);
    urls.set(id, url);
    if (urls.size > 5000) urls.delete(urls.keys().next().value!);
    return `mxc://local/${id}`;
  };

  function cleanFiles(): void {
    try {
      for (const name of fs.readdirSync(mediaDir)) {
        const file = path.join(mediaDir, name);
        if (Date.now() - fs.statSync(file).mtimeMs > KEEP_FILES_MS)
          fs.rmSync(file, { force: true });
      }
    } catch (err) {
      console.warn('[Threads] Không dọn được tệp cũ:', (err as Error).message);
    }
  }

  // ---- Báo ra ngoài ----
  const changed = (id: string): void => hooks.onMessage({ event: 'change', chat: chatKey(id) });

  function report(
    next: 'CONNECTED' | 'TRANSIENT_DISCONNECT' | 'BAD_CREDENTIALS',
    message = ''
  ): void {
    if (ended || (phase === next + message && next !== 'CONNECTED')) return;
    phase = next + message;
    hooks.onMessage({
      event: 'state',
      state: next,
      error: '',
      message,
      history: next === 'CONNECTED',
      ...(me
        ? {
            profile: {
              uid: me.chatUid,
              name: me.name,
              username: me.username,
              avatar: me.picture ? keep(me.picture) : '',
            },
          }
        : {}),
    });
  }

  // ---- Danh sách trò chuyện ----
  const shown = (box: ChatBox): ThreadsMessage[] => {
    const hidden = new Set(state.hidden);
    return box.messages.filter((m) => !hidden.has(m.id));
  };
  const lastTs = (box: ChatBox): number => box.messages.at(-1)?.ts || 0;

  /** Gộp một đoạn tin liền nhau vào phần đã có. false = giữa hai phần còn thiếu tin */
  function merge(box: ChatBox, fresh: ThreadsMessage[]): boolean {
    if (fresh.length === 0) return true;
    const touching = box.messages.length === 0 || fresh[0].ts <= lastTs(box);
    const ids = new Set(fresh.map((m) => m.id));
    const kept = touching ? box.messages.filter((m) => !ids.has(m.id)) : [];
    if (!touching) box.older = undefined;
    box.messages = [...kept, ...fresh].sort(byTime);
    if (box.messages.length > MAX_CACHED && box.older !== undefined) {
      box.messages = box.messages.slice(-MAX_CACHED);
      box.older = undefined;
    }
    return touching;
  }

  function take(thread: Json): ChatBox | null {
    const next = readChat(thread, me!.chatUid, keep, Date.now());
    if (!next) return null;
    const old = boxes.get(next.id);
    const box: ChatBox = old || { ...next, messages: [], loadedAt: 0, hole: false };
    if (old) {
      const { messages: _drop, people, ...rest } = next;
      Object.assign(box, rest, {
        otherReadTs: Math.max(old.otherReadTs, next.otherReadTs),
        seen: { ...old.seen, ...next.seen },
        people: new Map([...old.people, ...people]),
      });
    }
    boxes.set(next.id, box);
    if (!merge(box, next.messages)) box.hole = true;
    return box;
  }

  async function readThread(id: string): Promise<ChatBox> {
    const data = await web!.ask(THREAD, { thread_fbid: id, min_uq_seq_id: null });
    if (!data.get_slide_thread) throw new Error('Không tìm thấy cuộc trò chuyện này trên Threads');
    const thread = flat(data.get_slide_thread);
    const page = readList(thread.messages);
    const box = take({ ...thread, id });
    if (!box) throw new Error('Không mở được cuộc trò chuyện này');
    // Đọc trọn trang mới nhất: tin đã bị thu hồi thì không còn trong đó
    const fresh = page.nodes
      .flatMap((raw) => readMessage(raw, id, me!.chatUid, box.people, keep))
      .sort(byTime);
    if (fresh.length > 0) {
      const from = fresh[0].ts;
      const ids = new Set(fresh.map((m) => m.id));
      box.messages = box.messages.filter((m) => m.ts < from || ids.has(m.id));
    }
    const wasShort = box.messages.length <= fresh.length;
    if (box.older === undefined || wasShort) {
      box.messages = fresh;
      box.older = page.next;
    }
    box.loadedAt = Date.now();
    box.hole = false;
    return box;
  }

  async function readOlder(box: ChatBox): Promise<void> {
    const data = await web!.ask(HISTORY, {
      id: box.id,
      has_live_chats: false,
      first: 20,
      after: box.older,
      before: null,
      last: null,
    });
    const page = readList(flat(data.fetch__SlideThread).messages);
    const more = page.nodes.flatMap((raw) =>
      readMessage(raw, box.id, me!.chatUid, box.people, keep)
    );
    const ids = new Set(box.messages.map((m) => m.id));
    box.messages = [...more.filter((m) => !ids.has(m.id)), ...box.messages].sort(byTime);
    box.older = page.next === box.older ? '' : page.next;
  }

  async function readFolder(folder: 'INBOX' | 'PENDING'): Promise<Json[]> {
    const own = folder === 'INBOX' ? web!.listQuestion() : null;
    const data = own
      ? await web!.ask(own.name, own.variables)
      : await web!.ask(FOLDER, { device_id_for_iris_subscription: web!.device(), folder });
    const mailbox = data.get_slide_mailbox_for_iris_subscription;
    if (!mailbox) return [];
    return readList(obj(mailbox).threads_by_folder).nodes;
  }

  async function readRequests(): Promise<Json[]> {
    if (requestsOff >= 3) return [];
    try {
      const list = await readFolder('PENDING');
      requestsOff = 0;
      return list;
    } catch (err) {
      if (err instanceof ThreadsError && !['refused', 'changed'].includes(err.code)) throw err;
      requestsOff += 1;
      console.warn(`[Threads ${nick.id}] Chưa đọc được mục Yêu cầu:`, (err as Error).message);
      return [];
    }
  }

  // ---- Hỏi tin mới ----
  async function pollOnce(): Promise<void> {
    await web!.open();
    const first = state.since === 0;
    const threads = await readFolder('INBOX');
    if (first || polls % REQUESTS_EVERY === 0) threads.push(...(await readRequests()));
    polls += 1;
    const since = state.since;
    let top = since;
    for (const thread of threads) {
      const id = text(thread.id);
      const before = boxes.get(id);
      const mark = before && signature(before);
      const box = take(thread);
      if (!box) continue;
      const known = state.known[id] ?? since;
      // Danh sách chỉ kèm vài tin cuối: thiếu đoạn giữa thì đọc cả cuộc trò chuyện
      const gap = box.hole || !box.messages[0] || box.messages[0].ts > known;
      if (!first && gap && Math.max(box.ts, lastTs(box)) > known) {
        // Một cuộc trò chuyện không đọc được thì vẫn báo tin có sẵn, không làm rớt cả nick
        await readThread(id).catch((err) => {
          if (!unreadable(err)) throw err;
        });
      }
      const fresh = first ? [] : box.messages.filter((m) => m.ts > known);
      const newest = Math.max(known, lastTs(box));
      state.known[id] = newest;
      top = Math.max(top, newest);
      if (mark !== signature(box)) changed(id);
      for (const m of fresh) {
        if (m.mine) {
          // Trả lời từ máy khác thì các tin trước đó coi như đã đọc
          state.read[id] = Math.max(state.read[id] || 0, m.ts);
        } else if (m.kind !== 'notice' && Date.now() - m.ts < threadsTiming.fresh) {
          hooks.onMessage({
            event: 'message',
            chat: chatKey(id),
            chatName: box.name,
            dm: box.dm,
            message: m,
          });
        }
      }
    }
    state.since = Math.max(top, 1);
    saveState();
  }

  /** Lỗi của riêng một cuộc trò chuyện, không phải của cả nick */
  const unreadable = (err: unknown): boolean =>
    !(err instanceof ThreadsError) || err.code === 'refused' || err.code === 'changed';

  const signature = (box: ChatBox): string =>
    [
      box.name,
      box.avatar,
      box.unread,
      box.otherReadTs,
      JSON.stringify(box.seen),
      box.muted,
      ...box.messages.slice(-3).map((m) => `${m.id}${m.text}${JSON.stringify(m.reactions || '')}`),
    ].join('|');

  function schedule(delay: number, job: () => Promise<void> = poll): void {
    if (timer) clearTimeout(timer);
    timer = ended ? null : setTimeout(() => void job(), delay);
  }

  const nextDelay = (): number => {
    const watching = Date.now() - watchedAt < threadsTiming.watchFor;
    return (watching ? threadsTiming.watching : threadsTiming.idle) * (0.7 + Math.random() * 0.6);
  };

  function poll(): Promise<void> {
    polling ??= (async () => {
      try {
        await pollOnce();
        if (failures > 0) console.log(`[Threads ${nick.id}] Đã nối lại sau ${failures} lần lỗi`);
        failures = 0;
        signedOut = 0;
        if (!phase.startsWith('CONNECTED')) report('CONNECTED');
        schedule(nextDelay());
      } catch (err) {
        if (ended) return;
        onPollError(err as Error);
      }
    })().finally(() => {
      polling = null;
    });
    return polling;
  }

  /** job = việc làm lại sau khi chờ */
  function onPollError(err: Error, job?: () => Promise<void>): void {
    const T = threadsTiming;
    const later = (wait: number): void => schedule(wait * (0.8 + Math.random() * 0.4), job);
    const code = err instanceof ThreadsError ? err.code : '';
    failures += 1;
    if (!code) console.warn(`[Threads ${nick.id}] Lỗi đọc tin:`, err);
    else if (failures <= 5 || failures % 20 === 0)
      console.warn(`[Threads ${nick.id}] Lỗi lần ${failures} (${code}): ${err.message}`);

    if (code === 'signed-out' || code === 'checkpoint') {
      signedOut += 1;
      // Có lúc Threads trả nhầm trang chưa đăng nhập, hỏi lại rồi mới bắt người dùng làm gì đó
      if (code === 'signed-out' && signedOut < SIGNED_OUT_TIMES) {
        later(T.confirm * signedOut);
        return;
      }
      report('BAD_CREDENTIALS', err.message);
    }
    if (phase.startsWith('BAD_CREDENTIALS')) {
      // Người dùng có thể vừa xác minh xong trên trình duyệt, thỉnh thoảng thử lại cookie đang có
      const times = Math.max(0, signedOut - SIGNED_OUT_TIMES);
      later(Math.min(T.maxRecheck, T.recheck * 2 ** Math.min(times, 10)));
      return;
    }
    const offline = code === 'network';
    if (failures >= (offline ? 3 : 2) || code === 'slow-down' || !phase)
      report('TRANSIENT_DISCONNECT', err.message);
    later(
      code === 'slow-down'
        ? T.slowDown
        : Math.min(offline ? T.maxOffline : T.maxRetry, T.retry * 2 ** Math.min(failures - 1, 10))
    );
  }

  /** Có người đang xem: hỏi tin nhanh hơn từ lượt này */
  function watch(): void {
    const was = Date.now() - watchedAt < threadsTiming.watchFor;
    watchedAt = Date.now();
    if (!was && web && failures === 0 && !polling && phase) {
      schedule(Math.min(threadsTiming.watching, 3_000));
    }
  }

  // ---- Đăng nhập ----
  async function connect(cookies: Record<string, string>): Promise<void> {
    // Cookie mới chưa chắc dùng được: đăng nhập xong mới cho ghi đè cookie đang lưu
    let early = '';
    const next: ThreadsWeb = new ThreadsWeb({
      cookies,
      proxy: nick.proxy,
      onCookies: (header, urgent) => {
        if (web === next) takeCookies(header, urgent);
        else early = header;
      },
    });
    let viewer: Viewer;
    try {
      viewer = await next.open(true);
      if (cookies.ds_user_id && viewer.uid !== cookies.ds_user_id) {
        throw new ThreadsError(
          'refused',
          'Cookie không khớp với nick này. Hãy lấy lại toàn bộ cookie.'
        );
      }
    } catch (err) {
      next.close();
      throw err;
    }
    if (ended) {
      next.close();
      throw new Error('Phần tin nhắn Threads đang dừng');
    }
    web?.close();
    web = next;
    me = viewer;
    lateCookies = early;
    // Nick mới được lưu ngay sau bước này, ghi trước thì bị đè mất
    flushIn(threadsTiming.cookies);
    failures = 0;
    signedOut = 0;
    report('CONNECTED');
    // Hộp thư đọc ở lượt hỏi đầu tiên, không bắt người dùng chờ ở bước đăng nhập
    schedule(0);
  }

  function login(cookies: Record<string, string>): Promise<void> {
    const key = JSON.stringify(cookies);
    if (connecting?.cookies === key) return connecting.done;
    const done = connect(cookies).finally(() => {
      if (connecting?.done === done) connecting = null;
    });
    connecting = { cookies: key, done };
    return done;
  }

  /** Chạy lại nick đã đăng nhập từ trước, mất mạng thì tự thử lại */
  async function resume(cookies: Record<string, string>): Promise<void> {
    if (ended || web) return;
    try {
      await login(cookies);
    } catch (err) {
      if (ended || web) return;
      onPollError(err as Error, () => resume(cookies));
    }
  }

  // ---- Lệnh từ web ----
  function online(): ThreadsWeb {
    if (!web || !me) {
      throw new Error('Nick Threads này chưa kết nối xong, chờ một chút rồi thử lại');
    }
    return web;
  }

  async function chats(): Promise<unknown> {
    online();
    watch();
    // Vừa đăng nhập xong, chờ lượt đọc hộp thư đầu tiên
    if (boxes.size === 0) await poll();
    return [...boxes.values()].flatMap((box) => {
      const list = shown(box);
      const last = list.at(-1);
      if (!last) return [];
      const read = Math.max(state.read[box.id] || 0, last.mine ? last.ts : 0);
      const unseen = list.filter((m) => !m.mine && m.kind !== 'notice' && m.ts > read).length;
      return [
        {
          id: chatKey(box.id),
          name: box.name,
          avatar: box.avatar,
          ...(box.faces?.length ? { faces: box.faces } : {}),
          dm: box.dm,
          muted: box.muted,
          unread:
            unseen === 0 || last.ts <= read ? 0 : read ? Math.min(unseen, box.unread) : box.unread,
          ...readState({ ...box, messages: list }, (id) => {
            const person = box.people.get(id);
            return { name: person?.name, avatar: person?.picture ? keep(person.picture) : '' };
          }),
          last,
        },
      ];
    });
  }

  async function messages(p: Params): Promise<ThreadsMessage[]> {
    online();
    const id = chatId(p.chat);
    const limit = Math.min(100, p.limit || 40);
    let box = boxes.get(id);
    if (!p.before) {
      if (!box || box.hole || Date.now() - box.loadedAt > threadsTiming.threadAge) {
        const old = box;
        box = await readThread(id).catch((err) => {
          // Đọc trọn không được thì vẫn cho xem mấy tin cuối đã có
          if (old?.messages.length && unreadable(err)) return old;
          throw err;
        });
      }
      return shown(box).slice(-limit);
    }
    box ??= await readThread(id);
    const earlier = (): ThreadsMessage[] => {
      const list = shown(box!);
      const at = list.findIndex((m) => m.id === p.beforeId);
      return at >= 0 ? list.slice(0, at) : list.filter((m) => m.ts < p.before!);
    };
    if (box.older === undefined) box = await readThread(id);
    for (let i = 0; i < 4 && earlier().length < limit && box.older; i += 1) await readOlder(box);
    return earlier().slice(-limit);
  }

  async function members(chat?: string): Promise<InboxMember[]> {
    const id = chatId(chat);
    const box = boxes.get(id) || (await readThread(id));
    return [...box.people.values()]
      .filter((p) => p.id !== me!.chatUid && p.name)
      .map((p) => ({
        id: `@threads_${p.id}:threads`,
        name: p.name,
        username: p.username,
        avatar: p.picture ? keep(p.picture) : '',
      }));
  }

  async function open(user = ''): Promise<{ chat: string; name: string }> {
    if (!/^\d{5,40}$/.test(user)) throw new Error('Không tìm thấy người này trên Threads');
    if (user === me!.chatUid) throw new Error('Đây chính là nick của bạn');
    for (const box of boxes.values()) {
      if (box.dm && box.people.has(user)) return { chat: chatKey(box.id), name: box.name };
    }
    const can = await web!
      .ask(CAN_MESSAGE, { user_fbid: user, use_offproxy: false })
      .catch((err) => {
        if (err instanceof ThreadsError && (err.code === 'refused' || err.code === 'changed'))
          return {};
        throw err;
      });
    if (flat((can as Json).get_slide_user).search_result_grey_out_reason) {
      throw new Error('Người này không nhận tin nhắn từ nick của bạn trên Threads');
    }
    const data = await web!.ask(
      CREATE,
      { offline_threading_id: offlineId(), recipient_fbid: user },
      true
    );
    const box = take(flat(data.create_slide_1to1_thread));
    if (!box) throw new Error('Threads chưa mở được cuộc trò chuyện với người này');
    return { chat: chatKey(box.id), name: box.name };
  }

  async function send(p: Params): Promise<ThreadsMessage> {
    const id = chatId(p.chat);
    const said = (p.text || '').trim();
    if (p.file) throw new Error('Threads hiện chỉ gửi được chữ, chưa gửi được ảnh và tệp');
    if (!said) throw new Error('Tin nhắn trống');
    const reply = p.replyTo ? splitKey(p.replyTo) : null;
    if (reply && reply.chat !== id) throw new Error('Không tìm thấy tin được trả lời');
    const stamp = offlineId();
    let message: ThreadsMessage | undefined;
    try {
      const data = await web!.ask(
        SEND,
        {
          logging_data: null,
          offline_threading_id: stamp,
          replied_to_message_id: reply?.id ?? null,
          send_silently: false,
          text_body: { sensitive_string_value: said },
          thread_fbid: id,
        },
        true
      );
      const raw = flat(data.send_slide_text_message);
      const people = boxes.get(id)?.people || new Map<string, Person>();
      message = readMessage({ ...raw, sender_fbid: me!.chatUid }, id, me!.chatUid, people, keep)[0];
      if (!message && text(raw.message_id)) {
        message = plain(id, text(raw.message_id), said);
      }
      if (!message) throw new ThreadsError('unsure', 'Threads không trả lời rõ là đã nhận tin');
    } catch (err) {
      if (!(err instanceof ThreadsError) || err.code !== 'unsure') throw refused(id, err as Error);
      // Mất mạng giữa chừng: không gửi lại mà vào xem tin đã nằm trong cuộc trò chuyện chưa
      message = await findSent(id, stamp).catch(() => undefined);
      if (!message) {
        throw new Error(
          'Không chắc tin đã tới Threads chưa. Hãy xem lại cuộc trò chuyện trước khi gửi lại.'
        );
      }
    }
    const box = boxes.get(id);
    if (box && !box.messages.some((m) => m.id === message.id)) {
      box.messages = [...box.messages, message].sort(byTime);
      // Khách có thể vừa nhắn chen vào trước tin này, lượt sau đọc lại cho đủ
      box.hole = true;
    }
    state.read[id] = Math.max(state.read[id] || 0, message.ts);
    saveState();
    changed(id);
    return message;
  }

  const plain = (chat: string, id: string, said: string): ThreadsMessage => ({
    id: messageKey(chat, id),
    ts: Date.now(),
    sender: `@threads_${me!.chatUid}:threads`,
    senderName: me!.name,
    mine: true,
    kind: 'text',
    text: said,
    status: 'sent',
  });

  const refused = (id: string, err: Error): Error =>
    boxes.get(id)?.request && err instanceof ThreadsError && err.code === 'refused'
      ? new Error('Khách này đang ở mục Yêu cầu. Mở Threads bấm Chấp nhận rồi trả lời lại nhé.')
      : err;

  async function findSent(id: string, stamp: string): Promise<ThreadsMessage | undefined> {
    await new Promise((resolve) => setTimeout(resolve, threadsTiming.check));
    const data = await web!.ask(THREAD, { thread_fbid: id, min_uq_seq_id: null });
    const raw = readList(flat(data.get_slide_thread).messages).nodes.find(
      (m) => text(m.offline_threading_id) === stamp
    );
    return raw && readMessage(raw, id, me!.chatUid, boxes.get(id)?.people || new Map(), keep)[0];
  }

  function find(key = ''): { box: ChatBox; id: string; message?: ThreadsMessage } {
    const { chat, id } = splitKey(key);
    const box = boxes.get(chat);
    if (!box) throw new Error('Không tìm thấy tin nhắn này');
    return { box, id, message: box.messages.find((m) => m.id === messageKey(chat, id)) };
  }

  async function react(p: Params): Promise<null> {
    const { box, id, message } = find(p.message);
    const old = message?.reactions?.find((r) => r.mine)?.emoji;
    if (p.emoji) {
      await web!.ask(
        REACT,
        {
          logging_data: null,
          message_id: id,
          offline_threading_id: offlineId(),
          reaction: p.emoji,
        },
        true
      );
    } else if (old) {
      await web!.ask(
        UNREACT,
        { message_id: id, offline_threading_id: offlineId(), reaction: old },
        true
      );
    }
    if (message) {
      const others = (message.reactions || []).filter((r) => !r.mine);
      message.reactions = p.emoji
        ? [...others, { emoji: p.emoji, name: me!.name, mine: true }]
        : others;
    }
    changed(box.id);
    return null;
  }

  async function remove(p: Params): Promise<null> {
    const { box, id } = find(p.message);
    if (p.all) {
      await web!.ask(UNSEND, { message_id: id, offline_threading_id: offlineId() }, true);
      for (const m of box.messages) {
        if (splitKey(m.id).id !== id) continue;
        m.deleted = true;
        m.text = '';
        delete m.media;
      }
    } else {
      state.hidden.push(p.message!);
      saveState();
    }
    changed(box.id);
    return null;
  }

  async function read(p: Params): Promise<null> {
    const id = chatId(p.chat);
    const box = boxes.get(id);
    const last = box?.messages.filter((m) => !m.mine).at(-1);
    if (!box || !last) return null;
    const was = state.read[id] || 0;
    if (last.ts > was) {
      state.read[id] = Math.max(was, last.ts);
      saveState();
      changed(id);
    }
    // Khách ở mục Yêu cầu: chưa chấp nhận thì đừng báo đã xem
    if (p.seen && box.unread > 0 && !box.request) {
      await web!.ask(MARK_READ, { thread_fbid: id, timestamp_ms: String(last.ts) }, true);
      box.unread = 0;
    }
    return null;
  }

  async function search(query = ''): Promise<InboxPerson[]> {
    const name = query.trim().replace(/^@/, '');
    if (!/^[\w.]{1,30}$/.test(name)) return [];
    const p = await web!.person(name);
    if (!p) return [];
    if (!p.id) throw new Error('Người này không nhận tin nhắn trên Threads');
    return [
      {
        id: p.id,
        name: p.name || p.username,
        username: p.username,
        avatar: p.picture ? keep(p.picture) : '',
      },
    ];
  }

  const loading = new Map<string, Promise<string>>();
  async function media(uri = ''): Promise<{ path: string; mime: string; name: string }> {
    const id = /^mxc:\/\/local\/([0-9a-f]{40})$/.exec(uri)?.[1];
    if (!id) throw new Error('Tệp không hợp lệ');
    const file = path.join(mediaDir, id);
    if (!fs.existsSync(file)) {
      const url = urls.get(id);
      if (!url) throw new Error('Tệp này cần mở lại cuộc trò chuyện để tải');
      let job = loading.get(id);
      if (!job) {
        job = (async () => {
          const body = await online().download(url);
          fs.mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
          const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
          await fs.promises.writeFile(tmp, body, { mode: 0o600 });
          await fs.promises.rename(tmp, file);
          return file;
        })().finally(() => loading.delete(id));
        loading.set(id, job);
      }
      await job;
    }
    const head = Buffer.alloc(16);
    const fd = fs.openSync(file, 'r');
    try {
      fs.readSync(fd, head, 0, 16, 0);
    } finally {
      fs.closeSync(fd);
    }
    return { path: file, mime: sniff(head), name: '' };
  }

  async function run(method: string, p: Params): Promise<unknown> {
    if (method === 'login') {
      await login(p.cookies || {});
      return { uid: me!.uid, needPin: false };
    }
    if (method === 'presence') {
      if (p.chat) watch();
      return { online: [], seen: {}, lastSeen: 0 };
    }
    if (method === 'media') return media(p.media);
    online();
    switch (method) {
      case 'chats':
        return chats();
      case 'messages':
        return messages(p);
      case 'members':
        return members(p.chat);
      case 'open':
        return open(p.user);
      case 'search':
        return search(p.query);
      case 'send':
        return send(p);
      case 'react':
        return react(p);
      case 'remove':
        return remove(p);
      case 'read':
        return read(p);
      default:
        throw new Error('Threads chưa có chức năng này');
    }
  }

  // ---- Khởi động ----
  const returning = fs.existsSync(stateFile);
  if (returning) {
    try {
      state = { ...state, ...(JSON.parse(fs.readFileSync(stateFile, 'utf8')) as SavedState) };
    } catch {
      console.warn(`[Threads ${nick.id}] Tệp trạng thái hỏng, đọc lại từ đầu`);
    }
  }
  fs.mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
  // Chờ nickInbox nhận xong engine rồi mới báo sẵn sàng
  setImmediate(() => {
    if (ended) return;
    cleanFiles();
    hooks.onMessage({ event: 'ready', loggedIn: returning });
    if (returning) void resume(cookieMap(nick.cookie));
  });

  function stop(): void {
    if (ended) return;
    ended = true;
    if (timer) clearTimeout(timer);
    flushCookies();
    web?.close();
    // Lượt đang hỏi dở thì chờ xong để không ghi vào thư mục vừa xóa
    void Promise.resolve(polling).finally(() => hooks.onEnd('đã dừng'));
  }

  return {
    write({ id, method, params }) {
      void run(method, (params || {}) as Params)
        .then((result) => hooks.onMessage({ id, result: result ?? null }))
        .catch((err: Error) => hooks.onMessage({ id, error: err.message, code: '' }));
    },
    end: stop,
    kill: () => hooks.onEnd('bị dừng'),
  };
}
