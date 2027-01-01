import { computed, effectScope, ref, shallowRef, watch, type Ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useChatNamesStore } from '@/stores/chatNames';
import { MAX_FACEBOOK_FILE_BYTES } from '@/stores/facebook';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment, VoiceInfo } from '@/types';
import { crmConvId } from '@/utils/crmTarget';
import { findMarks, type ChatMember, type MentionMark } from '@/utils/chatMentions';
import { announceFacebook } from '@/utils/facebookAlert';
import { WorkerOutdatedError, type UploadedFile } from '@/utils/facebookApi';
import type {
  MessengerChat,
  MessengerEvents,
  MessengerMessage,
  MessengerRecent,
  MessengerState,
} from '@/utils/messengerApi';
import {
  createChatCache,
  createOutbox,
  createPendingBook,
  holdPage,
  isTempId,
  newTempId,
  sendFileFrom,
  swapTemp,
} from '@/utils/outgoing';
import { timeSend, type SendTimer } from '@/utils/sendNotes';
import { dropUpload, previewUrl, startUploads, startVoice, uploaded } from '@/utils/uploads';
import type { VoiceClip } from '@/utils/voice/clip';
import { timeAgoAt } from '@/utils/clock';
import { createReadQueue, pageVisible } from '@/utils/readQueue';
import {
  loadSticker,
  stickerApi,
  type StickerItem,
  type StickerPlatform,
  type StickerRef,
} from '@/utils/telegramStickers';
import { createTypingBook, typingText, type Typer } from '@/utils/typing';

const RETRY_MS = 5_000;
const OUTDATED_RETRY_MS = 60_000;
/** Chưa nick nào bật tin nhắn thì chỉ thỉnh thoảng hỏi lại */
const IDLE_MS = 30_000;
/** Đang tải lịch sử cũ thì tin về dồn dập, không tải lại danh sách quá dày */
const MIN_GAP_MS = 600;
const MAX_FILES = 10;
const PAGE = 40;
/** Danh sách hay tin tải chậm thì vẫn nghe tin tiếp, không chờ quá chừng này */
const MAX_WAIT_MS = 5_000;
/** Gửi xong chừng này mà danh sách chưa có tin đó thì tự hỏi lại */
const ROW_CHECK_MS = 4_000;
/** Tải sẵn tin của chừng này cuộc trò chuyện trên cùng, để bấm vào là có ngay */
const WARM_TOP = 15;
const WARM_AT_ONCE = 2;
const WARM_SOON_MS = 400;
/** Tin đang về dồn dập thì chờ lắng xuống rồi mới tải lại */
const WARM_QUIET_MS = 2_000;
const MEMBERS_TTL_MS = 5 * 60_000;
const PRESENCE_MS = 30_000;
/** Vừa mở trang, worker còn đang hỏi dần từng người nên mấy lần đầu hỏi lại sớm */
const PRESENCE_SOON_MS = 8_000;
const PRESENCE_SOON_TIMES = 3;

export interface PersonalChatRow extends MessengerChat {
  account: string;
  accountName: string;
  /** Tên trên nền tảng, khi name là tên mình tự đặt */
  realName: string;
}
/** all = thu hồi với mọi người, mine = xóa ở phía mình trên Zalo, local = chỉ mất trên SUPER SONAI */
export type RemoveScope = 'all' | 'mine' | 'local';
export interface PersonalPresence {
  online: Record<string, string[]>;
  /** Lần cuối hoạt động của từng người, theo nick rồi tới cuộc trò chuyện. Worker cũ không có */
  seen?: Record<string, Record<string, number>>;
  lastSeen: number;
}
export type PersonalChatState = Pick<MessengerState, 'phase' | 'error'>;
export type PersonalChatEvents<S> = Omit<MessengerEvents, 'states'> & {
  states: Record<string, S>;
  /** Ai đang gõ, on = false là vừa dừng. Worker cũ không có */
  typing?: Array<{
    account: string;
    chat: string;
    on?: boolean;
    /** Trống = không rõ ai, chat riêng thì là người kia */
    user?: string;
    name?: string;
    avatar?: string;
  }>;
};

export interface PersonalChatOptions<S extends PersonalChatState> {
  api: {
    events: (
      since: number,
      boot: string,
      abort: AbortController,
      wait: boolean
    ) => Promise<PersonalChatEvents<S>>;
    chats: (account: string) => Promise<MessengerChat[]>;
    messages: (
      account: string,
      chat: string,
      before?: MessengerMessage
    ) => Promise<MessengerMessage[]>;
    /** Người trong nhóm để tag */
    members: (account: string, chat: string) => Promise<ChatMember[]>;
    send: (
      account: string,
      input: {
        chat: string;
        text: string;
        replyTo?: string;
        file?: UploadedFile;
        mentions?: MentionMark[];
      }
    ) => Promise<MessengerMessage>;
    react: (account: string, chat: string, message: string, emoji: string) => Promise<unknown>;
    remove: (
      account: string,
      chat: string,
      message: string,
      scope: RemoveScope
    ) => Promise<unknown>;
    read: (account: string, chat: string, seen: boolean) => Promise<unknown>;
    /** online = mã cuộc trò chuyện của người đang hoạt động, theo từng nick. lastSeen = 0 là không rõ */
    presence: (account: string, chat: string) => Promise<PersonalPresence>;
  };
  /** Tên nền tảng, dùng khi ghi lý do gửi chậm */
  service: string;
  /** Kho nhãn dán và GIF dùng trong khung chat */
  stickers: Exclude<StickerPlatform, 'telegram' | 'page'>;
  nickName: (account: string) => string;
  /** Cuộc nào được tự tải sẵn. Cuộc phải hỏi máy chủ của nền tảng thì chỉ tải khi rê chuột tới. */
  autoWarm?: (row: PersonalChatRow) => boolean;
  /** Nền tảng này gửi được tag người trong nhóm, bỏ trống = được */
  canTag?: boolean;
  /** Trang mở khi bấm vào thông báo */
  path: string;
  alertTag: string;
  tooBig: string;
  /** Tab đang ẩn thì hỏi theo nhịp này, không giữ kết nối chờ */
  hiddenPollMs?: number;
  /** Cuộc đang mở mà biến khỏi danh sách thì đóng lại */
  closeWhenGone?: boolean;
  onEvents?: (events: PersonalChatEvents<S>) => void;
}

/** Một phần của lần bấm gửi: một tệp, hoặc phần chữ */
interface OutgoingPart {
  chat: string;
  timer: SendTimer;
  target: { account: string; chat: string };
  tempId: string;
  text: string;
  file?: MediaAttachment;
  /** Nhãn dán hoặc GIF, worker tự lấy tệp */
  sticker?: StickerRef;
  reply: MessengerMessage | null;
  mentions?: MentionMark[];
}

const fileKind = (mime: string): MessengerMessage['kind'] =>
  (['image', 'video', 'audio'] as const).find((k) => mime.startsWith(`${k}/`)) || 'file';

const keyOf = (account: string, chat: string): string => `${account}|${chat}`;

/** Phần tin nhắn nick cá nhân dùng chung cho Messenger và Zalo. */
export function createPersonalChat<S extends PersonalChatState>(options: PersonalChatOptions<S>) {
  const { api } = options;
  const toast = useToastStore();
  const authStore = useAuthStore();
  const names = useChatNamesStore();
  const router = useRouter();

  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const states = ref<Record<string, S>>({}) as Ref<Record<string, S>>;
  const chats = ref<Record<string, MessengerChat[]>>({});
  /** Vừa mở để nhắn người mới, chưa có tin nào nên worker chưa liệt kê */
  const fresh = ref<{ account: string; chat: MessengerChat } | null>(null);
  const selectedAccount = ref('all');
  const drafts = ref<Record<string, string>>({});
  const staged = ref<Record<string, MediaAttachment[]>>({});
  const pending = createPendingBook<MessengerMessage>(
    (real, temp) =>
      real.mine &&
      (temp.kind === 'text'
        ? real.kind === 'text' && real.text.trim() === temp.text
        : !['text', 'notice'].includes(real.kind))
  );
  const cache = createChatCache<{ messages: MessengerMessage[]; hasOlder: boolean }>();
  const viewing = ref(false);
  /** Trang tin nhắn đứng đầu, sau đó là các ô của trang chia màn hình */
  const sessions = shallowRef<Session[]>([]);
  const openIn = (key: string): Session[] =>
    sessions.value.filter((x) => x.open.activeKey.value === key);
  const isOpen = (key: string): boolean => openIn(key).length > 0;
  const enabledIds = computed(() => Object.keys(states.value));
  const withFresh = (account: string, list: MessengerChat[]): MessengerChat[] => {
    const f = fresh.value;
    return f?.account === account && !list.some((c) => c.id === f.chat.id)
      ? [f.chat, ...list]
      : list;
  };

  /** Tin vừa bấm gửi, hiện ngay ở danh sách. base là mã tin cuối của cuộc đó lúc bấm. */
  interface SentRow {
    base: string;
    message: MessengerMessage;
  }
  const sentRows = ref<Record<string, SentRow>>({});
  /** Danh sách từ điện thoại chưa có tin vừa gửi */
  const isAhead = ({ base, message }: SentRow, last: MessengerMessage): boolean =>
    last.id === base ||
    (last.mine && last.id !== message.id && (isTempId(message.id) || last.ts < message.ts));
  function withSent(account: string, c: MessengerChat): MessengerChat {
    const sent = sentRows.value[keyOf(account, c.id)];
    if (!sent || !isAhead(sent, c.last)) return c;
    const last = { ...sent.message, ts: Math.max(sent.message.ts, c.last.ts) };
    return { ...c, last, unread: 0 };
  }
  function dropSentRow(key: string): void {
    const { [key]: _gone, ...rest } = sentRows.value;
    sentRows.value = rest;
  }

  const rows = computed<PersonalChatRow[]>(() =>
    enabledIds.value
      .flatMap((account) =>
        withFresh(account, chats.value[account] || []).map((c) => ({
          ...withSent(account, c),
          name: names.of(crmConvId(options.stickers, account, c.id), c.name),
          realName: c.name,
          account,
          accountName: options.nickName(account),
        }))
      )
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.last.ts - a.last.ts)
  );
  const unreadByAccount = computed<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const r of rows.value) {
      if (r.unread > 0 && !r.muted && !r.hidden) map[r.account] = (map[r.account] || 0) + 1;
    }
    return map;
  });
  const unreadCount = computed(() =>
    Object.values(unreadByAccount.value).reduce((sum, n) => sum + n, 0)
  );

  // ---- Trạng thái hoạt động ----

  const typing = createTypingBook();
  const online = ref<Record<string, string[]>>({});
  const seen = ref<Record<string, Record<string, number>>>({});
  /** Theo từng cuộc trò chuyện đã mở */
  const lastSeen = ref<Record<string, number>>({});
  let presenceCount = 0;
  let presenceTimer: number | null = null;
  let presenceRun = 0;

  function noteTyping(res: PersonalChatEvents<S>): void {
    // Có tin mới của người đó thì hết đang gõ. Trong nhóm thì điện thoại báo riêng từng người
    for (const { account, chat } of res.changes) {
      const key = keyOf(account, chat);
      const group = chats.value[account]?.some((c) => c.id === chat && !c.dm);
      if (group) typing.stop(key, '');
      else typing.clear(key);
    }
    for (const t of res.typing || []) {
      const key = keyOf(t.account, t.chat);
      const id = t.user || '';
      if (t.on === false) typing.stop(key, id);
      else typing.start(key, { id, name: t.name || '', avatar: t.avatar || '' });
    }
  }

  const typersOf = (account: string, id: string): Typer[] => typing.of(keyOf(account, id));
  const isOnline = (account: string, id: string): boolean =>
    online.value[account]?.includes(id) || false;
  /** Lần cuối người kia hoạt động, 0 = không biết. Họ nhắn sau mốc đó thì tính theo tin nhắn */
  function lastActive(row: PersonalChatRow): number {
    if (!row.dm) return 0;
    const key = keyOf(row.account, row.id);
    const known = Math.max(seen.value[row.account]?.[row.id] || 0, lastSeen.value[key] || 0);
    return known && Math.max(known, row.last.mine ? 0 : row.last.ts);
  }
  /** Có trang tin nhắn hoặc ô nào đang hiện */
  const watched = computed(() => viewing.value || sessions.value.length > 1);
  /** Cuộc đang được đọc, để hỏi riêng lần cuối hoạt động của người đó */
  const readingKey = computed(
    () => sessions.value.find((x) => x.reading.value)?.open.activeKey.value || ''
  );
  /** Chỉ hỏi khi đang mở trang tin nhắn */
  async function loadPresence(): Promise<void> {
    if (presenceTimer) window.clearTimeout(presenceTimer);
    presenceTimer = null;
    const run = ++presenceRun;
    if (!watched.value) {
      presenceCount = 0;
      return;
    }
    let next = presenceCount++ < PRESENCE_SOON_TIMES ? PRESENCE_SOON_MS : PRESENCE_MS;
    if (!document.hidden && enabledIds.value.length > 0) {
      const key = readingKey.value;
      const target = key ? openIn(key)[0]?.open.active.value : null;
      try {
        const res = await api.presence(target?.account || '', target?.chat || '');
        if (run !== presenceRun) return;
        online.value = res.online;
        seen.value = res.seen || {};
        lastSeen.value = { ...lastSeen.value, [key]: res.lastSeen };
      } catch (err) {
        if (run !== presenceRun) return;
        online.value = {};
        seen.value = {};
        lastSeen.value = {};
        // Worker cũ chưa có phần này thì thỉnh thoảng mới hỏi lại
        if (err instanceof WorkerOutdatedError) next = 10 * PRESENCE_MS;
      }
    }
    presenceTimer = window.setTimeout(() => void loadPresence(), next);
  }
  watch([watched, readingKey, () => enabledIds.value.length], () => void loadPresence());

  const reads = createReadQueue();
  const isWatching = (account: string, chat: string): boolean =>
    pageVisible.value && openIn(keyOf(account, chat)).some((x) => x.reading.value);
  function sendRead(account: string, c: MessengerChat): void {
    reads.add(keyOf(account, c.id), `${c.last.id}:${c.unread}`, () =>
      api.read(account, c.id, false)
    );
  }

  /** Lượt hỏi danh sách của từng nick, lượt cũ về trễ thì bỏ */
  const asked = new Map<string, number>();
  const applied = new Map<string, number>();

  async function loadChats(account: string): Promise<void> {
    const no = (asked.get(account) || 0) + 1;
    asked.set(account, no);
    // Tin tới đúng cuộc trò chuyện đang xem thì là đã xem, số chưa đọc không được nhảy lên
    const list = (await api.chats(account)).map((c) => {
      if (!(c.unread > 0) || !isWatching(account, c.id)) return c;
      sendRead(account, c);
      return { ...c, unread: 0 };
    });
    if (!states.value[account] || no < (applied.get(account) || 0)) return;
    applied.set(account, no);
    chats.value = { ...chats.value, [account]: list };
    for (const c of list) {
      const key = keyOf(account, c.id);
      const sent = sentRows.value[key];
      if (sent && !isAhead(sent, c.last)) dropSentRow(key);
    }
  }

  function showInRow(target: { account: string; chat: string }, message: MessengerMessage): void {
    const last = (chats.value[target.account] || []).find((c) => c.id === target.chat)?.last;
    sentRows.value = {
      ...sentRows.value,
      [keyOf(target.account, target.chat)]: { base: last?.id || '', message },
    };
  }
  /** Gửi xong: đổi sang tin thật, danh sách mãi chưa có thì hỏi lại chứ không chờ báo */
  function settleRow(account: string, key: string, tempId: string, real: MessengerMessage): void {
    const sent = sentRows.value[key];
    if (sent?.message.id !== tempId) return;
    sentRows.value = { ...sentRows.value, [key]: { ...sent, message: real } };
    window.setTimeout(() => {
      if (sentRows.value[key]?.message.id === real.id) void refreshChats(account);
    }, ROW_CHECK_MS);
  }

  /** Cuộc đang mở ở hai chỗ thì một lượt làm mới chỉ tải một lần */
  type PageRequests = Map<string, Promise<MessengerMessage[]>>;
  function latestPage(
    target: { account: string; chat: string },
    shared?: PageRequests
  ): Promise<MessengerMessage[]> {
    const key = keyOf(target.account, target.chat);
    const job = shared?.get(key) || api.messages(target.account, target.chat);
    shared?.set(key, job);
    return job;
  }

  // ---- Tải sẵn tin, chỉ đọc nên không ảnh hưởng số chưa đọc và "Đã xem" ----

  /** Lượt tải sẵn đang chạy, lỗi thì ra undefined */
  const warming = new Map<string, Promise<MessengerMessage[] | undefined>>();
  /** Đã có tin mới kể từ lần tải sẵn */
  const stale = new Set<string>();
  let warmRun = 0;
  let warmTimer = 0;

  const rowOf = (key: string): PersonalChatRow | undefined =>
    rows.value.find((r) => keyOf(r.account, r.id) === key);

  async function warm(row: PersonalChatRow): Promise<void> {
    const key = keyOf(row.account, row.id);
    if (row.hidden || isOpen(key) || warming.has(key)) return;
    if (cache.get(key) && !stale.has(key)) return;
    stale.delete(key);
    const run = warmRun;
    const job = api.messages(row.account, row.id).catch(() => undefined);
    warming.set(key, job);
    const page = await job;
    if (warming.get(key) === job) warming.delete(key);
    const now = rowOf(key);
    if (run !== warmRun || !page?.length || isOpen(key) || !now || now.hidden) return;
    cache.put(key, { messages: page, hasOlder: page.length >= PAGE });
  }

  async function warmTop(): Promise<void> {
    const run = warmRun;
    const queue = rows.value
      .filter((r) => selectedAccount.value === 'all' || r.account === selectedAccount.value)
      .slice(0, WARM_TOP)
      .filter((r) => !options.autoWarm || options.autoWarm(r));
    const work = async (): Promise<void> => {
      while (run === warmRun && viewing.value && !document.hidden) {
        const row = queue.shift();
        if (!row) return;
        await warm(row);
      }
    };
    await Promise.all(Array.from({ length: WARM_AT_ONCE }, work));
  }

  function warmLater(ms: number): void {
    window.clearTimeout(warmTimer);
    if (viewing.value) warmTimer = window.setTimeout(() => void warmTop(), ms);
  }
  watch([viewing, selectedAccount], () => warmLater(WARM_SOON_MS));

  /** Cuộc trò chuyện khác vừa thay đổi: bản đang giữ đã cũ, còn cuộc bị xóa hoặc bị ẩn thì bỏ hẳn */
  function noteChanges(changes: Array<{ account: string; chat: string }>): void {
    for (const c of changes) {
      const key = keyOf(c.account, c.chat);
      if (!c.chat || isOpen(key)) continue;
      const row = rowOf(key);
      if (row && !row.hidden) stale.add(key);
      else cache.drop(key);
    }
  }

  /** Mở cuộc trò chuyện với một người hoặc một nhóm, kể cả khi hai bên chưa nhắn gì */
  async function openNew(
    account: string,
    {
      chat,
      name,
      avatar = '',
      dm = true,
      text = '',
    }: { chat: string; name: string; avatar?: string; dm?: boolean; text?: string }
  ): Promise<void> {
    await loadChats(account);
    fresh.value = {
      account,
      chat: {
        id: chat,
        name,
        avatar,
        dm,
        muted: false,
        unread: 0,
        otherReadTs: 0,
        last: {
          id: '',
          ts: Date.now(),
          senderName: '',
          mine: false,
          kind: 'notice',
          text: 'Chưa có tin nhắn',
        },
      },
    };
    // Chữ điền sẵn trong link, đang soạn dở thì giữ nguyên
    const key = keyOf(account, chat);
    if (text && !drafts.value[key]) drafts.value = { ...drafts.value, [key]: text };
    select({ account, chat });
  }

  /** Mở xem chỉ xóa số chưa đọc trên SUPER SONAI, người kia không thấy "Đã xem". */
  function markRead(row: PersonalChatRow): void {
    sendRead(row.account, row);
    chats.value = {
      ...chats.value,
      [row.account]: (chats.value[row.account] || []).map((c) =>
        c.id === row.id ? { ...c, unread: 0 } : c
      ),
    };
  }
  /** Bấm nút đã xem ở danh sách: cũng chỉ xóa số trên SUPER SONAI */
  async function clearUnread(row: PersonalChatRow, quiet = false): Promise<boolean> {
    try {
      await api.read(row.account, row.id, false);
    } catch (err) {
      if (!quiet) toast.error((err as Error).message);
      return false;
    }
    chats.value = {
      ...chats.value,
      [row.account]: (chats.value[row.account] || []).map((c) =>
        c.id === row.id && c.last.id === row.last.id ? { ...c, unread: 0 } : c
      ),
    };
    return true;
  }

  function setStaged(key: string, list: MediaAttachment[]): void {
    staged.value = { ...staged.value, [key]: list };
  }

  const post = createOutbox<OutgoingPart>(
    async ({ chat, timer, target, tempId, text, file, sticker, reply, mentions }) => {
      timer.onTurn();
      const ready = file && (await holdPage(uploaded(file)));
      if (ready) timer.onUploaded();
      const work = sticker
        ? stickerApi
            .sendTo(stickerAccount(target.account), {
              chat: target.chat,
              item: sticker,
              replyTo: reply?.id,
            })
            .catch((err: unknown) => {
              throw err instanceof WorkerOutdatedError
                ? new Error('Cần cài gói mới trên điện thoại mới gửi được nhãn dán và GIF')
                : err;
            })
        : ready
          ? holdPage(
              sendFileFrom(`${options.stickers}:${target.account}`, () =>
                api.send(target.account, {
                  chat: target.chat,
                  text,
                  file: {
                    filename: ready.filename,
                    mimeType: ready.mimeType,
                    name: ready.originalName,
                    ...(ready.voice ? { voice: ready.voice } : {}),
                  },
                })
              )
            )
          : api.send(target.account, {
              chat: target.chat,
              text,
              replyTo: reply?.id,
              ...(mentions?.length ? { mentions } : {}),
            });
      const sent = await work;
      timer.done(sent, options.service);
      settleRow(target.account, chat, tempId, sent);
      const open = openIn(chat);
      if (!open.length) return void pending.take(chat, tempId);
      pending.settle(chat, tempId, sent);
      for (const x of open) {
        x.open.messages.value = swapTemp(x.open.messages.value, tempId, sent);
      }
    },
    (parts, err) => {
      const { chat } = parts[0];
      for (const p of parts) p.timer.drop();
      if (parts.some((p) => p.tempId === sentRows.value[chat]?.message.id)) dropSentRow(chat);
      // Phần nào đã thấy hiện lên rồi thì coi như đã gửi, không trả lại để khỏi gửi hai lần
      const back = parts.filter((p) => pending.take(chat, p.tempId));
      const gone = new Set(back.map((p) => p.tempId));
      for (const { open } of openIn(chat)) {
        open.messages.value = open.messages.value.filter((m) => !gone.has(m.id));
      }
      // Phần chưa gửi trả về ô nhập, giữ cả phần vừa gõ thêm
      const files = back.flatMap((p) => p.file || []);
      if (files.length > 0) setStaged(chat, [...files, ...(staged.value[chat] || [])]);
      const texts = [...back.map((p) => p.text), drafts.value[chat] || ''].filter(Boolean);
      drafts.value = { ...drafts.value, [chat]: texts.join('\n') };
      const reply = back.find((p) => p.reply)?.reply;
      for (const { open } of openIn(chat)) {
        if (reply && !open.replyingTo.value) open.replyingTo.value = reply;
      }
      toast.error(err.message);
    }
  );

  // ---- Tag người trong nhóm ----

  const memberLists = new Map<string, { at: number; list: Promise<ChatMember[]> }>();
  /** Những người đã chọn trong từng cuộc trò chuyện. Giữ lại để tin gửi lỗi soạn lại vẫn còn tag */
  const chosen = new Map<string, ChatMember[]>();

  /** Tên nick khi gọi kho nhãn dán */
  const stickerAccount = (account: string): string => `${options.stickers}:${account}`;

  /** Ảnh, tệp vừa gửi thì dùng bản có sẵn, khỏi tải lại */
  const localUrlOf = (m: MessengerMessage): string =>
    m.localUrl || pending.tempOf(m.id)?.localUrl || '';
  /** Loại tệp thật đang hiện: bản có sẵn trên máy có thể khác bản máy chủ trả về */
  const mimeOf = (m: MessengerMessage): string => pending.tempOf(m.id)?.mime || m.mime || '';
  const voiceOf = (m: MessengerMessage): VoiceInfo | undefined =>
    m.voice || pending.tempOf(m.id)?.voice;

  // ---- Cuộc trò chuyện đang mở. Trang tin nhắn có một, trang chia màn hình mỗi ô có một ----

  /** Có onGone = một ô của trang chia màn hình */
  function createSession(onGone?: () => void) {
    /** Đang thật sự đọc, chỉ khi đó tin mới được tính là đã xem */
    const reading = onGone ? ref(false) : viewing;
    const missed = ref(false);
    const active = ref<{ account: string; chat: string } | null>(null);
    const messages = ref<MessengerMessage[]>([]);
    const messagesLoading = ref(false);
    const messagesError = ref('');
    const hasOlder = ref(false);
    const olderLoading = ref(false);
    const replyingTo = ref<MessengerMessage | null>(null);

    const activeKey = computed(() =>
      active.value ? keyOf(active.value.account, active.value.chat) : ''
    );
    const activeRow = computed(
      () => rows.value.find((r) => keyOf(r.account, r.id) === activeKey.value) || null
    );
    const activeStaged = computed(() => staged.value[activeKey.value] || []);

    /** Tin gần nhất của người đang mở chat, trong những tin đã tải */
    const lastFromThem = computed(
      () => [...messages.value].reverse().find((m) => !m.mine && m.kind !== 'notice')?.ts || 0
    );
    /** Dòng trạng thái của người đang mở chat, text rỗng = không biết */
    const activity = computed((): { text: string; on: boolean } => {
      const target = active.value;
      const row = activeRow.value;
      if (!target || !row) return { text: '', on: false };
      const typers = typersOf(target.account, target.chat);
      if (typers.length) return { text: typingText(typers, row.dm), on: true };
      if (!row.dm) return { text: '', on: false };
      if (isOnline(target.account, target.chat)) return { text: 'Đang hoạt động', on: true };
      const at = lastActive(row);
      if (at) return { text: `Hoạt động ${timeAgoAt(at)}`, on: false };
      // Người kia ẩn trạng thái, hoặc nền tảng không cho xem
      const wrote = lastFromThem.value;
      return { text: wrote ? `Nhắn lần cuối ${timeAgoAt(wrote)}` : '', on: false };
    });

    /** Lượt tải cũ về trễ thì bỏ */
    let loadNo = 0;
    let shownNo = 0;

    /** Trả về false nếu chưa tải được */
    async function loadMessages(silent = false, shared?: PageRequests): Promise<boolean> {
      const target = active.value;
      if (!target) return true;
      const key = activeKey.value;
      const no = ++loadNo;
      if (!silent) messagesLoading.value = true;
      try {
        // Vừa mở mà đang tải sẵn dở thì chờ luôn lượt đó, trừ khi giữa chừng đã có tin mới
        const ready = silent || stale.has(key) ? undefined : await warming.get(key);
        if (activeKey.value !== key) return true;
        const page = ready || (await latestPage(target, shared));
        if (activeKey.value !== key || no < shownNo) return true;
        shownNo = no;
        const first = page[0];
        const ids = new Set(page.map((m) => m.id));
        // Giữ phần tin cũ đã kéo thêm phía trên
        // Trang mới không nối liền với phần đang có thì bỏ phần cũ, không thì thiếu tin ở giữa
        const joined = page.length < PAGE || messages.value.some((m) => ids.has(m.id));
        const older =
          first && joined
            ? messages.value.filter((m) => m.ts <= first.ts && !ids.has(m.id) && !isTempId(m.id))
            : [];
        if (older.length === 0) hasOlder.value = page.length >= PAGE;
        pending.absorb(key, page);
        messages.value = [...older, ...page, ...pending.of(key)];
        messagesError.value = '';
      } catch (err) {
        if (activeKey.value === key) messagesError.value = (err as Error).message;
        return activeKey.value !== key;
      } finally {
        if (activeKey.value === key) messagesLoading.value = false;
      }
      return true;
    }

    async function loadOlder(): Promise<void> {
      const target = active.value;
      if (!target || olderLoading.value || !hasOlder.value || !messages.value[0]) return;
      const key = activeKey.value;
      olderLoading.value = true;
      try {
        const page = await api.messages(target.account, target.chat, messages.value[0]);
        if (activeKey.value !== key) return;
        hasOlder.value = page.length >= PAGE;
        const known = new Set(messages.value.map((m) => m.id));
        messages.value = [...page.filter((m) => !known.has(m.id)), ...messages.value];
      } catch (err) {
        toast.error((err as Error).message);
      } finally {
        olderLoading.value = false;
      }
    }

    function select(target: { account: string; chat: string } | null): void {
      if (target && activeKey.value === keyOf(target.account, target.chat)) return;
      const left = activeKey.value;
      remember();
      if (target) reads.forget(keyOf(target.account, target.chat));
      active.value = target;
      missed.value = false;
      if (left && !isOpen(left)) pending.release(left);
      const row = activeRow.value;
      const saved = row && !row.hidden ? cache.get(activeKey.value) : undefined;
      messages.value = [...(saved?.messages || []), ...pending.of(activeKey.value)];
      messagesError.value = '';
      messagesLoading.value = false;
      hasOlder.value = saved?.hasOlder || false;
      replyingTo.value = null;
      if (target) void loadMessages();
    }

    /** Giữ lại tin của cuộc trò chuyện sắp rời đi. Trò chuyện ẩn thì không giữ. */
    function remember(): void {
      const key = activeKey.value;
      const list = messages.value.filter((m) => !isTempId(m.id));
      if (!activeRow.value || activeRow.value.hidden || list.length === 0) return cache.drop(key);
      stale.delete(key);
      cache.put(key, {
        messages: list.slice(-PAGE),
        hasOlder: hasOlder.value || list.length > PAGE,
      });
    }

    // Vừa mở, hoặc vừa quay lại tab mà còn số chưa đọc
    watch(
      () => {
        const row = activeRow.value;
        return row && row.unread > 0 && reading.value && pageVisible.value ? row : null;
      },
      (row) => {
        if (row) markRead(row);
      }
    );

    /** Không truyền gì = cuộc trò chuyện đang mở */
    async function markSeen(row = activeRow.value): Promise<void> {
      if (!row) return;
      try {
        await api.read(row.account, row.id, true);
        toast.success(`Đã báo "đã xem" cho ${row.name}`);
      } catch (err) {
        toast.error((err as Error).message);
      }
    }

    /** Thêm tệp đã có sẵn trên điện thoại, lấy từ Kho nội dung */
    function stageUploaded(files: MediaAttachment[]): void {
      const key = activeKey.value;
      if (!key) return;
      const ok = files.filter((f) => f.size <= MAX_FACEBOOK_FILE_BYTES);
      if (ok.length < files.length) toast.error(options.tooBig);
      const list = [...(staged.value[key] || []), ...ok];
      if (list.length > MAX_FILES) toast.error(`Mỗi lần gửi tối đa ${MAX_FILES} tệp`);
      setStaged(key, list.slice(0, MAX_FILES));
    }

    function stageFiles(files: File[]): void {
      const key = activeKey.value;
      if (!key || files.length === 0) return;
      const ok = files.filter((f) => f.size <= MAX_FACEBOOK_FILE_BYTES);
      if (ok.length < files.length) toast.error(options.tooBig);
      const room = MAX_FILES - (staged.value[key]?.length || 0);
      if (ok.length > room) toast.error(`Mỗi lần gửi tối đa ${MAX_FILES} tệp`);
      if (ok.length === 0 || room <= 0) return;
      setStaged(key, [...(staged.value[key] || []), ...startUploads(ok.slice(0, room))]);
    }

    function unstage(fileId: string): void {
      dropUpload(fileId);
      setStaged(
        activeKey.value,
        activeStaged.value.filter((f) => f.id !== fileId)
      );
    }

    /** Người trong nhóm đang mở */
    function loadMembers(): Promise<ChatMember[]> {
      const target = active.value;
      if (!target) return Promise.resolve([]);
      const key = activeKey.value;
      const known = memberLists.get(key);
      if (known && Date.now() - known.at < MEMBERS_TTL_MS) return known.list;
      const list = api.members(target.account, target.chat);
      memberLists.set(key, { at: Date.now(), list });
      // Lỗi hoặc chưa có ai thì lần sau hỏi lại
      const forget = (): void => void memberLists.delete(key);
      list.then((found) => found.length === 0 && forget(), forget);
      return list;
    }
    const taggedHere = (): ChatMember[] => chosen.get(activeKey.value) || [];
    function tag(member: ChatMember): void {
      const rest = taggedHere().filter((m) => m.id !== member.id);
      chosen.set(activeKey.value, [...rest, member]);
    }

    /** Hiện tin ngay rồi gửi lần lượt ở dưới nền, gõ và gửi tiếp được luôn */
    function send(text: string): void {
      const files = activeStaged.value;
      if (!active.value || (!text.trim() && files.length === 0)) return;
      const chat = activeKey.value;
      push(text.trim(), files);
      drafts.value = { ...drafts.value, [chat]: '' };
      setStaged(chat, []);
      replyingTo.value = null;
    }
    /** Tin thoại đi riêng, tệp và chữ đang soạn vẫn để đó. usedText = đọc từ chính chữ đang soạn */
    function sendVoice(clip: VoiceClip, usedText: boolean): void {
      if (!active.value) return;
      push('', [startVoice(clip)]);
      if (usedText) drafts.value = { ...drafts.value, [activeKey.value]: '' };
    }
    function push(clean: string, files: MediaAttachment[]): void {
      const target = active.value;
      const chat = activeKey.value;
      if (!target) return;
      const part = (file?: MediaAttachment) => {
        const tempId = newTempId();
        return { chat, target, tempId, timer: timeSend(tempId, file ? [file.id] : []), file };
      };
      const reply = replyingTo.value;
      const parts: OutgoingPart[] = files.map((file) => ({
        ...part(file),
        text: '',
        reply: null,
      }));
      if (clean) {
        const mentions = findMarks(clean, taggedHere());
        parts.push({ ...part(), text: clean, reply, mentions });
      }
      const now = Date.now();
      const shown = parts.map((p): MessengerMessage => ({
        id: p.tempId,
        ts: now,
        senderName: '',
        mine: true,
        kind: p.file ? fileKind(p.file.mimeType) : 'text',
        text: p.text,
        status: 'sending',
        ...(p.file ? { fileName: p.file.originalName } : {}),
        ...(p.file ? { localUrl: previewUrl(p.file, authStore.idToken || '') } : {}),
        ...(p.file?.voice ? { voice: p.file.voice } : {}),
        ...(p.reply ? { replyTo: p.reply.id } : {}),
      }));
      pending.add(chat, shown, messages.value);
      showInRow(target, shown[shown.length - 1]);
      messages.value = [...messages.value, ...shown];
      post(parts);
    }

    /** Gửi nhãn dán hoặc GIF chọn từ bảng, hiện ngay bằng hình đang có trên bảng */
    async function sendSticker(item: StickerItem, gif: boolean): Promise<void> {
      const target = active.value;
      const chat = activeKey.value;
      if (!target) return;
      // Zalo không cho gửi nhãn dán kèm trả lời, giữ lại để trả lời bằng chữ
      const reply = options.stickers === 'zalo' && !gif ? null : replyingTo.value;
      if (reply) replyingTo.value = null;
      const ref: StickerRef = { id: item.id, set: item.set };
      const file = await loadSticker(
        stickerAccount(target.account),
        ref,
        gif ? 'small' : 'full'
      ).catch(() => null);
      const video = file?.blob.type === 'video/mp4';
      const shown: MessengerMessage = {
        id: newTempId(),
        ts: Date.now(),
        senderName: '',
        mine: true,
        kind: !gif ? 'sticker' : video ? 'video' : 'image',
        text: '',
        status: 'sending',
        ...(gif ? { gif } : {}),
        ...(item.w && item.h ? { width: item.w, height: item.h } : {}),
        ...(file ? { mime: file.blob.type, localUrl: URL.createObjectURL(file.blob) } : {}),
        ...(reply ? { replyTo: reply.id } : {}),
      };
      pending.add(chat, [shown], activeKey.value === chat ? messages.value : []);
      showInRow(target, shown);
      if (activeKey.value === chat) messages.value = [...messages.value, shown];
      post([
        {
          chat,
          timer: timeSend(shown.id),
          target,
          tempId: shown.id,
          text: '',
          sticker: ref,
          reply,
        },
      ]);
    }

    async function react(message: MessengerMessage, emoji: string): Promise<void> {
      const target = active.value;
      if (!target) return;
      const mine = message.reactions?.find((r) => r.mine)?.emoji;
      try {
        await api.react(target.account, target.chat, message.id, mine === emoji ? '' : emoji);
      } catch (err) {
        toast.error((err as Error).message);
      }
    }

    async function remove(message: MessengerMessage, scope: RemoveScope): Promise<void> {
      const target = active.value;
      if (!target) return;
      const key = activeKey.value;
      try {
        await api.remove(target.account, target.chat, message.id, scope);
        if (activeKey.value === key) {
          messages.value =
            scope === 'all'
              ? messages.value.map((m) =>
                  m.id === message.id ? { ...m, deleted: true, text: '', media: undefined } : m
                )
              : messages.value.filter((m) => m.id !== message.id);
          if (replyingTo.value?.id === message.id) replyingTo.value = null;
        }
        toast.success(
          {
            all: 'Đã thu hồi tin nhắn',
            mine: 'Đã xóa ở phía bạn',
            local: 'Đã xóa khỏi SUPER SONAI',
          }[scope]
        );
      } catch (err) {
        toast.error((err as Error).message);
      }
    }

    /** Có tin mới mà chưa tải được thì tự thử lại, vì worker chỉ báo một lần */
    async function refresh(shared?: PageRequests): Promise<void> {
      const key = activeKey.value;
      if (await loadMessages(true, shared)) {
        if (activeKey.value === key) missed.value = false;
        return;
      }
      missed.value = true;
      retryMissedLater();
    }

    if (options.closeWhenGone) {
      // Bị ẩn, bị xóa ở nơi khác thì đóng lại, không để khung chat trống
      watch(activeRow, (row, old) => {
        if (row || !old || activeKey.value !== keyOf(old.account, old.id)) return;
        if (!onGone) select(null);
        else if (states.value[old.account]) onGone();
      });
    }

    return {
      reading,
      /** Cuộc này bị đóng từ chỗ khác */
      gone: onGone || (() => select(null)),
      missed,
      refresh,
      open: {
        active,
        activeKey,
        activeRow,
        activeStaged,
        messages,
        messagesLoading,
        messagesError,
        hasOlder,
        olderLoading,
        replyingTo,
        activity,
        loadMessages,
        loadOlder,
        select,
        markSeen,
        stageFiles,
        stageUploaded,
        unstage,
        loadMembers,
        taggedHere,
        tag,
        send,
        sendSticker,
        sendVoice,
        react,
        remove,
      },
    };
  }
  type Session = ReturnType<typeof createSession>;

  const main = createSession();
  const { select } = main.open;
  sessions.value = [main];

  /** Mở thêm một cuộc trò chuyện cho một ô, không đụng tới trang tin nhắn */
  function openPane(target: { account: string; chat: string }, onGone: () => void) {
    const scope = effectScope(true);
    const session = scope.run(() => createSession(onGone)) as Session;
    sessions.value = [...sessions.value, session];
    session.open.select(target);
    return {
      open: session.open,
      setReading(on: boolean): void {
        session.reading.value = on;
      },
      close(): void {
        session.open.select(null);
        sessions.value = sessions.value.filter((x) => x !== session);
        scope.stop();
      },
    };
  }

  /** Đóng một cuộc trò chuyện ở mọi chỗ đang mở */
  function closeChat(account: string, chat: string): void {
    for (const x of openIn(keyOf(account, chat))) x.gone();
  }

  function announce(list: MessengerRecent[]): void {
    for (const e of list) {
      if (e.type === 'error') {
        if (isOpen(keyOf(e.account, e.chat))) toast.error(e.text);
        continue;
      }
      // Tin nhóm chỉ hiện số chưa đọc, giống bên Telegram
      if (!e.dm) continue;
      announceFacebook(
        { id: e.account, name: e.accountName },
        [
          {
            id: `${options.alertTag}_${keyOf(e.account, e.chat)}`,
            name: names.of(crmConvId(options.stickers, e.account, e.chat), e.name),
            avatarUrl: '',
            text: e.text,
            count: 1,
            at: e.at,
            url: `${options.path}?acc=${encodeURIComponent(e.account)}&chat=${encodeURIComponent(e.chat)}`,
            onScreen: openIn(keyOf(e.account, e.chat)).some((x) => x !== main || viewing.value),
          },
        ],
        (url) => void router.push(url)
      );
    }
  }

  let listenRun = 0;
  let listening: AbortController | null = null;
  let wakeUp: (() => void) | null = null;

  function pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = window.setTimeout(done, ms);
      function done(): void {
        window.clearTimeout(timer);
        wakeUp = null;
        resolve();
      }
      wakeUp = done;
    });
  }
  function nudge(): void {
    listening?.abort();
    wakeUp?.();
  }

  /** Nick có tin mới mà chưa tải được. Worker chỉ báo một lần nên phải tự nhớ. */
  const missedAccounts = new Set<string>();
  let missedTimer = 0;

  async function refreshChats(account: string): Promise<void> {
    try {
      await loadChats(account);
      missedAccounts.delete(account);
    } catch {
      missedAccounts.add(account);
      retryMissedLater();
    }
  }
  function retryMissedLater(): void {
    window.clearTimeout(missedTimer);
    missedTimer = window.setTimeout(() => {
      // Nick đang khởi động lại thì chưa đọc được, chờ nối xong mới thử
      const ready = (id: string) => states.value[id]?.phase === 'connected';
      for (const id of missedAccounts) {
        if (!states.value[id]) missedAccounts.delete(id);
        else if (ready(id)) void refreshChats(id);
        else retryMissedLater();
      }
      for (const x of sessions.value) {
        const open = x.open.active.value;
        if (!open || !x.missed.value) continue;
        if (ready(open.account)) void x.refresh();
        else retryMissedLater();
      }
    }, RETRY_MS);
  }

  async function listen(): Promise<void> {
    const run = ++listenRun;
    let boot = '';
    let seq = 0;
    while (run === listenRun) {
      const abort = new AbortController();
      listening = abort;
      try {
        const waiting = !options.hiddenPollMs || !document.hidden;
        const res = await api.events(seq, boot, abort, waiting);
        if (run !== listenRun) return;
        states.value = res.states;
        noteTyping(res);
        options.onEvents?.(res);
        loadState.value = 'ready';
        loadError.value = '';
        const on = (id: string) => Boolean(res.states[id]);
        chats.value = Object.fromEntries(Object.entries(chats.value).filter(([id]) => on(id)));
        if (selectedAccount.value !== 'all' && !on(selectedAccount.value)) {
          selectedAccount.value = 'all';
        }
        // Ô của trang chia màn hình thì giữ chỗ, nick bật lại là xem tiếp
        const mine = main.open.active.value;
        if (mine && !on(mine.account)) select(null);

        const touched = new Set(res.changes.map((c) => c.account).filter(on));
        const back = enabledIds.value.filter((id) => !chats.value[id]);
        for (const id of back) touched.add(id);
        const warmIn = boot ? WARM_QUIET_MS : WARM_SOON_MS;
        const lists = Promise.all([...touched].map(refreshChats)).then(() => {
          if (run !== listenRun) return;
          noteChanges(res.changes);
          if (touched.size > 0) warmLater(warmIn);
        });
        const restarted = boot !== '' && boot !== res.boot;
        const shared: PageRequests = new Map();
        const changed = (x: Session): boolean => {
          const open = x.open.active.value;
          if (!open || !on(open.account)) return false;
          return (
            restarted ||
            (x !== main && back.includes(open.account) && !x.open.messagesLoading.value) ||
            res.changes.some((c) => c.account === open.account && (!c.chat || c.chat === open.chat))
          );
        };
        const opened = sessions.value.filter(changed).map((x) => x.refresh(shared));
        // Một chỗ tải chậm không được làm các cuộc khác ngừng nhận tin
        await Promise.race([
          Promise.all([lists, ...opened]),
          new Promise((done) => window.setTimeout(done, MAX_WAIT_MS)),
        ]);
        if (run !== listenRun) return;
        announce(res.recent);
        boot = res.boot;
        seq = res.seq;
        if (run !== listenRun) return;
        if (enabledIds.value.length === 0) await pause(IDLE_MS);
        else if (options.hiddenPollMs && document.hidden) await pause(options.hiddenPollMs);
        else if (res.changes.length > 0) await pause(MIN_GAP_MS);
      } catch (err) {
        if (run !== listenRun) return;
        if (abort.signal.aborted) continue;
        const outdated = err instanceof WorkerOutdatedError;
        if (outdated || loadState.value !== 'ready') {
          loadState.value = outdated ? 'outdated' : 'error';
          loadError.value = (err as Error).message;
        }
        await pause(outdated ? OUTDATED_RETRY_MS : RETRY_MS);
      }
    }
  }

  function onVisible(): void {
    if (document.hidden) return;
    nudge();
    warmLater(WARM_QUIET_MS);
  }

  function setViewing(on: boolean): void {
    viewing.value = on;
  }

  function start(): void {
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    void listen();
  }

  function stop(): void {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onVisible);
    listenRun++;
    nudge();
    presenceRun++;
    if (presenceTimer) window.clearTimeout(presenceTimer);
    typing.clear();
    online.value = {};
    seen.value = {};
    lastSeen.value = {};
    loadState.value = 'idle';
    states.value = {};
    chats.value = {};
    fresh.value = null;
    sentRows.value = {};
    drafts.value = {};
    staged.value = {};
    selectedAccount.value = 'all';
    for (const x of sessions.value) x.open.select(null);
    reads.clear();
    window.clearTimeout(missedTimer);
    missedAccounts.clear();
    warmRun++;
    window.clearTimeout(warmTimer);
    warming.clear();
    stale.clear();
    memberLists.clear();
    chosen.clear();
    cache.clear();
    pending.clear();
  }

  return {
    ...main.open,
    openPane,
    closeChat,
    loadState,
    loadError,
    states,
    chats,
    selectedAccount,
    rows,
    enabledIds,
    unreadCount,
    unreadByAccount,
    viewKey: pending.viewKey,
    localUrlOf,
    mimeOf,
    voiceOf,
    stickerAccount,
    drafts,
    isOnline,
    typersOf,
    lastActive,
    nickName: options.nickName,
    loadChats,
    openNew,
    clearUnread,
    canTag: options.canTag !== false,
    nudge,
    warm,
    setViewing,
    start,
    stop,
  };
}
