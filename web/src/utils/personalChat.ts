import { computed, ref, watch, type Ref } from 'vue';
import { useRouter } from 'vue-router';
import { buildUploadedMediaUrl, uploadMediaFiles } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { MAX_FACEBOOK_FILE_BYTES } from '@/stores/facebook';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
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
  isTempId,
  newTempId,
} from '@/utils/outgoing';
import { timeAgoAt } from '@/utils/clock';
import { createReadQueue, pageVisible } from '@/utils/readQueue';
import {
  loadSticker,
  stickerApi,
  type StickerItem,
  type StickerPlatform,
  type StickerRef,
} from '@/utils/telegramStickers';

const RETRY_MS = 5_000;
const OUTDATED_RETRY_MS = 60_000;
/** Chưa nick nào bật tin nhắn thì chỉ thỉnh thoảng hỏi lại */
const IDLE_MS = 30_000;
/** Đang tải lịch sử cũ thì tin về dồn dập, không tải lại danh sách quá dày */
const MIN_GAP_MS = 600;
const MAX_FILES = 10;
const PAGE = 40;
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
/** Không thấy báo gõ tiếp sau chừng này thì coi như đã dừng */
const TYPING_MS = 7_000;

export interface PersonalChatRow extends MessengerChat {
  account: string;
  accountName: string;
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
  typing?: Array<{ account: string; chat: string; on?: boolean }>;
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
  onEvents?: (events: PersonalChatEvents<S>) => void;
}

/** Một phần của lần bấm gửi: một tệp, hoặc phần chữ */
interface OutgoingPart {
  lane: string;
  chat: string;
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
  const router = useRouter();

  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const states = ref<Record<string, S>>({}) as Ref<Record<string, S>>;
  const chats = ref<Record<string, MessengerChat[]>>({});
  /** Vừa mở để nhắn người mới, chưa có tin nào nên worker chưa liệt kê */
  const fresh = ref<{ account: string; chat: MessengerChat } | null>(null);
  const selectedAccount = ref('all');
  const active = ref<{ account: string; chat: string } | null>(null);
  const messages = ref<MessengerMessage[]>([]);
  const messagesLoading = ref(false);
  const messagesError = ref('');
  const hasOlder = ref(false);
  const olderLoading = ref(false);
  const drafts = ref<Record<string, string>>({});
  const staged = ref<Record<string, MediaAttachment[]>>({});
  const replyingTo = ref<MessengerMessage | null>(null);
  const uploading = ref(false);
  const pending = createPendingBook<MessengerMessage>(
    (real, temp) =>
      real.mine &&
      (temp.kind === 'text'
        ? real.kind === 'text' && real.text.trim() === temp.text
        : !['text', 'notice'].includes(real.kind))
  );
  const cache = createChatCache<{ messages: MessengerMessage[]; hasOlder: boolean }>();
  const viewing = ref(false);
  const enabledIds = computed(() => Object.keys(states.value));
  const withFresh = (account: string, list: MessengerChat[]): MessengerChat[] => {
    const f = fresh.value;
    return f?.account === account && !list.some((c) => c.id === f.chat.id)
      ? [f.chat, ...list]
      : list;
  };
  const rows = computed<PersonalChatRow[]>(() =>
    enabledIds.value
      .flatMap((account) =>
        withFresh(account, chats.value[account] || []).map((c) => ({
          ...c,
          account,
          accountName: options.nickName(account),
        }))
      )
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.last.ts - a.last.ts)
  );
  const activeKey = computed(() =>
    active.value ? keyOf(active.value.account, active.value.chat) : ''
  );
  const activeRow = computed(
    () => rows.value.find((r) => keyOf(r.account, r.id) === activeKey.value) || null
  );
  const activeStaged = computed(() => staged.value[activeKey.value] || []);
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

  const typing = ref<Record<string, boolean>>({});
  const typingTimers = new Map<string, number>();
  const online = ref<Record<string, string[]>>({});
  const seen = ref<Record<string, Record<string, number>>>({});
  const lastSeen = ref({ key: '', ts: 0 });
  let presenceCount = 0;
  let presenceTimer: number | null = null;
  let presenceRun = 0;

  function setTyping(key: string, on: boolean): void {
    window.clearTimeout(typingTimers.get(key));
    typingTimers.delete(key);
    if (on)
      typingTimers.set(
        key,
        window.setTimeout(() => setTyping(key, false), TYPING_MS)
      );
    if (Boolean(typing.value[key]) !== on) typing.value = { ...typing.value, [key]: on };
  }

  const isTyping = (account: string, id: string): boolean =>
    typing.value[keyOf(account, id)] === true;
  const isOnline = (account: string, id: string): boolean =>
    online.value[account]?.includes(id) || false;
  /** Lần cuối người kia hoạt động, 0 = không biết. Họ nhắn sau mốc đó thì tính theo tin nhắn */
  function lastActive(row: PersonalChatRow): number {
    if (!row.dm) return 0;
    const key = keyOf(row.account, row.id);
    const known = Math.max(
      seen.value[row.account]?.[row.id] || 0,
      key === lastSeen.value.key ? lastSeen.value.ts : 0
    );
    return known && Math.max(known, row.last.mine ? 0 : row.last.ts);
  }
  /** Tin gần nhất của người đang mở chat, trong những tin đã tải */
  const lastFromThem = computed(
    () => [...messages.value].reverse().find((m) => !m.mine && m.kind !== 'notice')?.ts || 0
  );
  /** Dòng trạng thái của người đang mở chat, text rỗng = không biết */
  const activity = computed((): { text: string; on: boolean } => {
    const target = active.value;
    const row = activeRow.value;
    if (!target || !row?.dm) return { text: '', on: false };
    if (isTyping(target.account, target.chat)) return { text: 'Đang nhập...', on: true };
    if (isOnline(target.account, target.chat)) return { text: 'Đang hoạt động', on: true };
    const at = lastActive(row);
    if (at) return { text: `Hoạt động ${timeAgoAt(at)}`, on: false };
    // Người kia ẩn trạng thái, hoặc nền tảng không cho xem
    const wrote = lastFromThem.value;
    return { text: wrote ? `Nhắn lần cuối ${timeAgoAt(wrote)}` : '', on: false };
  });

  /** Chỉ hỏi khi đang mở trang tin nhắn */
  async function loadPresence(): Promise<void> {
    if (presenceTimer) window.clearTimeout(presenceTimer);
    presenceTimer = null;
    const run = ++presenceRun;
    if (!viewing.value) {
      presenceCount = 0;
      return;
    }
    let next = presenceCount++ < PRESENCE_SOON_TIMES ? PRESENCE_SOON_MS : PRESENCE_MS;
    if (!document.hidden && enabledIds.value.length > 0) {
      const key = activeKey.value;
      try {
        const res = await api.presence(active.value?.account || '', active.value?.chat || '');
        if (run !== presenceRun) return;
        online.value = res.online;
        seen.value = res.seen || {};
        lastSeen.value = { key, ts: res.lastSeen };
      } catch (err) {
        if (run !== presenceRun) return;
        online.value = {};
        seen.value = {};
        lastSeen.value = { key: '', ts: 0 };
        // Worker cũ chưa có phần này thì thỉnh thoảng mới hỏi lại
        if (err instanceof WorkerOutdatedError) next = 10 * PRESENCE_MS;
      }
    }
    presenceTimer = window.setTimeout(() => void loadPresence(), next);
  }
  watch([viewing, activeKey, () => enabledIds.value.length], () => void loadPresence());

  const reads = createReadQueue();
  const isWatching = (account: string, chat: string): boolean =>
    viewing.value && pageVisible.value && activeKey.value === keyOf(account, chat);
  function sendRead(account: string, c: MessengerChat): void {
    reads.add(keyOf(account, c.id), `${c.last.id}:${c.unread}`, () =>
      api.read(account, c.id, false)
    );
  }

  async function loadChats(account: string): Promise<void> {
    // Tin tới đúng cuộc trò chuyện đang xem thì là đã xem, số chưa đọc không được nhảy lên
    const list = (await api.chats(account)).map((c) => {
      if (!(c.unread > 0) || !isWatching(account, c.id)) return c;
      sendRead(account, c);
      return { ...c, unread: 0 };
    });
    if (states.value[account]) chats.value = { ...chats.value, [account]: list };
  }

  /** Trả về false nếu chưa tải được */
  async function loadMessages(silent = false): Promise<boolean> {
    const target = active.value;
    if (!target) return true;
    const key = activeKey.value;
    if (!silent) messagesLoading.value = true;
    try {
      // Vừa mở mà đang tải sẵn dở thì chờ luôn lượt đó, trừ khi giữa chừng đã có tin mới
      const ready = silent || stale.has(key) ? undefined : await warming.get(key);
      if (activeKey.value !== key) return true;
      const page = ready || (await api.messages(target.account, target.chat));
      if (activeKey.value !== key) return true;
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
    if (row.hidden || key === activeKey.value || warming.has(key)) return;
    if (cache.get(key) && !stale.has(key)) return;
    stale.delete(key);
    const run = warmRun;
    const job = api.messages(row.account, row.id).catch(() => undefined);
    warming.set(key, job);
    const page = await job;
    if (warming.get(key) === job) warming.delete(key);
    const now = rowOf(key);
    if (run !== warmRun || !page?.length || key === activeKey.value || !now || now.hidden) return;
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
      if (!c.chat || key === activeKey.value) continue;
      const row = rowOf(key);
      if (row && !row.hidden) stale.add(key);
      else cache.drop(key);
    }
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
    remember();
    pending.release();
    if (target) reads.forget(keyOf(target.account, target.chat));
    active.value = target;
    const row = activeRow.value;
    const saved = row && !row.hidden ? cache.get(activeKey.value) : undefined;
    messages.value = [...(saved?.messages || []), ...pending.of(activeKey.value)];
    messagesError.value = '';
    messagesLoading.value = false;
    hasOlder.value = saved?.hasOlder || false;
    replyingTo.value = null;
    if (target) void loadMessages();
  }

  /** Mở cuộc trò chuyện riêng với một người, kể cả khi hai bên chưa nhắn gì */
  async function openNew(
    account: string,
    { chat, name, avatar }: { chat: string; name: string; avatar: string }
  ): Promise<void> {
    await loadChats(account);
    fresh.value = {
      account,
      chat: {
        id: chat,
        name,
        avatar,
        dm: true,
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
    select({ account, chat });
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
  // Vừa mở, hoặc vừa quay lại tab mà còn số chưa đọc
  watch(
    () => {
      const row = activeRow.value;
      return row && row.unread > 0 && isWatching(row.account, row.id) ? row : null;
    },
    (row) => {
      if (row) markRead(row);
    }
  );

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

  function setStaged(key: string, list: MediaAttachment[]): void {
    staged.value = { ...staged.value, [key]: list };
  }

  async function stageFiles(files: File[]): Promise<void> {
    const key = activeKey.value;
    if (!key || uploading.value || files.length === 0) return;
    const ok = files.filter((f) => f.size <= MAX_FACEBOOK_FILE_BYTES);
    if (ok.length < files.length) toast.error(options.tooBig);
    const room = MAX_FILES - (staged.value[key]?.length || 0);
    if (ok.length > room) toast.error(`Mỗi lần gửi tối đa ${MAX_FILES} tệp`);
    if (ok.length === 0 || room <= 0) return;
    uploading.value = true;
    try {
      const uploaded = await uploadMediaFiles(ok.slice(0, room));
      setStaged(key, [...(staged.value[key] || []), ...uploaded]);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      uploading.value = false;
    }
  }

  function unstage(fileId: string): void {
    setStaged(
      activeKey.value,
      activeStaged.value.filter((f) => f.id !== fileId)
    );
  }

  const post = createOutbox<OutgoingPart>(
    async ({ chat, target, tempId, text, file, sticker, reply, mentions }) => {
      const sent = sticker
        ? await stickerApi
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
        : await api.send(target.account, {
            chat: target.chat,
            text,
            ...(file
              ? {
                  file: {
                    filename: file.filename,
                    mimeType: file.mimeType,
                    name: file.originalName,
                  },
                }
              : { replyTo: reply?.id }),
            ...(mentions?.length ? { mentions } : {}),
          });
      if (activeKey.value === chat) {
        messages.value = pending.settle(chat, tempId, sent, messages.value);
      } else pending.take(chat, tempId);
    },
    (parts, err) => {
      const { chat } = parts[0];
      // Phần nào đã thấy hiện lên rồi thì coi như đã gửi, không trả lại để khỏi gửi hai lần
      const back = parts.filter((p) => pending.take(chat, p.tempId));
      const gone = new Set(back.map((p) => p.tempId));
      if (activeKey.value === chat) {
        messages.value = messages.value.filter((m) => !gone.has(m.id));
      }
      // Phần chưa gửi trả về ô nhập, giữ cả phần vừa gõ thêm
      const files = back.flatMap((p) => p.file || []);
      if (files.length > 0) setStaged(chat, [...files, ...(staged.value[chat] || [])]);
      const texts = [...back.map((p) => p.text), drafts.value[chat] || ''].filter(Boolean);
      drafts.value = { ...drafts.value, [chat]: texts.join('\n') };
      const reply = back.find((p) => p.reply)?.reply;
      if (reply && activeKey.value === chat && !replyingTo.value) replyingTo.value = reply;
      toast.error(err.message);
    }
  );

  // ---- Tag người trong nhóm ----

  const memberLists = new Map<string, { at: number; list: Promise<ChatMember[]> }>();
  /** Những người đã chọn trong từng cuộc trò chuyện. Giữ lại để tin gửi lỗi soạn lại vẫn còn tag */
  const chosen = new Map<string, ChatMember[]>();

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
    const target = active.value;
    const chat = activeKey.value;
    const clean = text.trim();
    const files = activeStaged.value;
    if (!target || (!clean && files.length === 0) || uploading.value) return;
    const base = { lane: target.account, chat, target };
    const reply = replyingTo.value;
    const parts: OutgoingPart[] = files.map((file) => ({
      ...base,
      tempId: newTempId(),
      text: '',
      file,
      reply: null,
    }));
    if (clean) {
      const mentions = findMarks(clean, taggedHere());
      parts.push({ ...base, tempId: newTempId(), text: clean, reply, mentions });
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
      ...(p.file
        ? { localUrl: buildUploadedMediaUrl(p.file.filename, authStore.idToken || '') }
        : {}),
      ...(p.reply ? { replyTo: p.reply.id } : {}),
    }));
    pending.add(chat, shown, messages.value);
    messages.value = [...messages.value, ...shown];
    drafts.value = { ...drafts.value, [chat]: '' };
    setStaged(chat, []);
    replyingTo.value = null;
    post(parts);
  }

  /** Tên nick khi gọi kho nhãn dán */
  const stickerAccount = (account: string): string => `${options.stickers}:${account}`;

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
    if (activeKey.value === chat) messages.value = [...messages.value, shown];
    post([
      {
        lane: target.account,
        chat,
        target,
        tempId: shown.id,
        text: '',
        sticker: ref,
        reply,
      },
    ]);
  }

  /** Ảnh, tệp vừa gửi thì dùng bản có sẵn, khỏi tải lại */
  const localUrlOf = (m: MessengerMessage): string =>
    m.localUrl || pending.tempOf(m.id)?.localUrl || '';
  /** Loại tệp thật đang hiện: bản có sẵn trên máy có thể khác bản máy chủ trả về */
  const mimeOf = (m: MessengerMessage): string => pending.tempOf(m.id)?.mime || m.mime || '';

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
        { all: 'Đã thu hồi tin nhắn', mine: 'Đã xóa ở phía bạn', local: 'Đã xóa khỏi SUPER SONAI' }[
          scope
        ]
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  function announce(list: MessengerRecent[]): void {
    for (const e of list) {
      if (e.type === 'error') {
        if (activeKey.value === keyOf(e.account, e.chat)) toast.error(e.text);
        continue;
      }
      // Tin nhóm chỉ hiện số chưa đọc, giống bên Telegram
      if (!e.dm) continue;
      announceFacebook(
        { id: e.account, name: e.accountName },
        [
          {
            id: `${options.alertTag}_${keyOf(e.account, e.chat)}`,
            name: e.name,
            avatarUrl: '',
            text: e.text,
            count: 1,
            at: e.at,
            url: `${options.path}?acc=${encodeURIComponent(e.account)}&chat=${encodeURIComponent(e.chat)}`,
            onScreen: viewing.value && activeKey.value === keyOf(e.account, e.chat),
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

  /** Nick và cuộc trò chuyện đang mở có tin mới mà chưa tải được. Worker chỉ báo một lần nên phải tự nhớ. */
  const missedAccounts = new Set<string>();
  let missedOpen = '';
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
  async function refreshOpen(): Promise<void> {
    const key = activeKey.value;
    if (await loadMessages(true)) {
      if (missedOpen === key) missedOpen = '';
      return;
    }
    missedOpen = key;
    retryMissedLater();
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
      const open = active.value;
      if (!open || missedOpen !== activeKey.value) missedOpen = '';
      else if (ready(open.account)) void refreshOpen();
      else retryMissedLater();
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
        // Có tin mới của người đó thì hết đang gõ
        for (const c of res.changes) setTyping(keyOf(c.account, c.chat), false);
        for (const t of res.typing || []) setTyping(keyOf(t.account, t.chat), t.on !== false);
        options.onEvents?.(res);
        loadState.value = 'ready';
        loadError.value = '';
        const on = (id: string) => Boolean(res.states[id]);
        chats.value = Object.fromEntries(Object.entries(chats.value).filter(([id]) => on(id)));
        if (selectedAccount.value !== 'all' && !on(selectedAccount.value)) {
          selectedAccount.value = 'all';
        }
        if (active.value && !on(active.value.account)) select(null);

        const touched = new Set(res.changes.map((c) => c.account).filter(on));
        for (const id of enabledIds.value) if (!chats.value[id]) touched.add(id);
        await Promise.all([...touched].map(refreshChats));
        if (run !== listenRun) return;
        noteChanges(res.changes);
        if (touched.size > 0) warmLater(boot ? WARM_QUIET_MS : WARM_SOON_MS);
        const open = active.value;
        const restarted = boot !== '' && boot !== res.boot;
        if (
          open &&
          (restarted ||
            res.changes.some(
              (c) => c.account === open.account && (!c.chat || c.chat === open.chat)
            ))
        ) {
          await refreshOpen();
        }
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
    void listen();
  }

  function stop(): void {
    document.removeEventListener('visibilitychange', onVisible);
    listenRun++;
    nudge();
    presenceRun++;
    if (presenceTimer) window.clearTimeout(presenceTimer);
    for (const key of [...typingTimers.keys()]) setTyping(key, false);
    online.value = {};
    seen.value = {};
    loadState.value = 'idle';
    states.value = {};
    chats.value = {};
    fresh.value = null;
    drafts.value = {};
    staged.value = {};
    selectedAccount.value = 'all';
    select(null);
    reads.clear();
    window.clearTimeout(missedTimer);
    missedAccounts.clear();
    missedOpen = '';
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
    loadState,
    loadError,
    states,
    chats,
    selectedAccount,
    active,
    activeKey,
    activeRow,
    activeStaged,
    rows,
    enabledIds,
    unreadCount,
    unreadByAccount,
    messages,
    viewKey: pending.viewKey,
    localUrlOf,
    mimeOf,
    stickerAccount,
    messagesLoading,
    messagesError,
    hasOlder,
    olderLoading,
    drafts,
    replyingTo,
    uploading,
    activity,
    isOnline,
    isTyping,
    lastActive,
    nickName: options.nickName,
    loadChats,
    loadMessages,
    loadOlder,
    select,
    openNew,
    clearUnread,
    markSeen,
    stageFiles,
    unstage,
    canTag: options.canTag !== false,
    loadMembers,
    taggedHere,
    tag,
    send,
    sendSticker,
    react,
    remove,
    nudge,
    warm,
    setViewing,
    start,
    stop,
  };
}
