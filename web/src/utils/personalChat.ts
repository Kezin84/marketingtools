import { computed, ref, watch, type Ref } from 'vue';
import { useRouter } from 'vue-router';
import { uploadMediaFiles } from '@/config/firebase';
import { MAX_FACEBOOK_FILE_BYTES } from '@/stores/facebook';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import { announceFacebook } from '@/utils/facebookAlert';
import { WorkerOutdatedError, type UploadedFile } from '@/utils/facebookApi';
import type {
  MessengerChat,
  MessengerEvents,
  MessengerMessage,
  MessengerRecent,
  MessengerState,
} from '@/utils/messengerApi';
import { formatRelativeTime } from '@/utils/time';

const RETRY_MS = 5_000;
const OUTDATED_RETRY_MS = 60_000;
/** Chưa nick nào bật tin nhắn thì chỉ thỉnh thoảng hỏi lại */
const IDLE_MS = 30_000;
/** Đang tải lịch sử cũ thì tin về dồn dập, không tải lại danh sách quá dày */
const MIN_GAP_MS = 600;
const MAX_FILES = 10;
const PAGE = 40;
const PRESENCE_MS = 30_000;
/** Không thấy báo gõ tiếp sau chừng này thì coi như đã dừng */
const TYPING_MS = 7_000;

export interface PersonalChatRow extends MessengerChat {
  account: string;
  accountName: string;
}
/** all = thu hồi với mọi người, mine = xóa ở phía mình trên Zalo, local = chỉ mất trên TeleHub */
export type RemoveScope = 'all' | 'mine' | 'local';
export interface PersonalPresence {
  online: Record<string, string[]>;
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
    send: (
      account: string,
      input: { chat: string; text: string; replyTo?: string; file?: UploadedFile }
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
  nickName: (account: string) => string;
  /** Trang mở khi bấm vào thông báo */
  path: string;
  alertTag: string;
  tooBig: string;
  /** Tab đang ẩn thì hỏi theo nhịp này, không giữ kết nối chờ */
  hiddenPollMs?: number;
  onEvents?: (events: PersonalChatEvents<S>) => void;
}

const keyOf = (account: string, chat: string): string => `${account}|${chat}`;

/** Phần tin nhắn nick cá nhân dùng chung cho Messenger và Zalo. */
export function createPersonalChat<S extends PersonalChatState>(options: PersonalChatOptions<S>) {
  const { api } = options;
  const toast = useToastStore();
  const router = useRouter();

  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const states = ref<Record<string, S>>({}) as Ref<Record<string, S>>;
  const chats = ref<Record<string, MessengerChat[]>>({});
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
  const sending = ref(false);
  const uploading = ref(false);
  const viewing = ref(false);
  const enabledIds = computed(() => Object.keys(states.value));
  const rows = computed<PersonalChatRow[]>(() =>
    enabledIds.value
      .flatMap((account) =>
        (chats.value[account] || []).map((c) => ({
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
  const lastSeen = ref({ key: '', ts: 0 });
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
  /** Dòng trạng thái của người đang mở chat, text rỗng = không biết */
  const activity = computed((): { text: string; on: boolean } => {
    const target = active.value;
    if (!target || !activeRow.value?.dm) return { text: '', on: false };
    if (isTyping(target.account, target.chat)) return { text: 'Đang nhập...', on: true };
    if (isOnline(target.account, target.chat)) return { text: 'Đang hoạt động', on: true };
    const { key, ts } = lastSeen.value;
    const known = key === activeKey.value && ts > 0;
    return { text: known ? `Truy cập ${formatRelativeTime(ts).toLowerCase()}` : '', on: false };
  });

  /** Chỉ hỏi khi đang mở trang tin nhắn */
  async function loadPresence(): Promise<void> {
    if (presenceTimer) window.clearTimeout(presenceTimer);
    presenceTimer = null;
    const run = ++presenceRun;
    if (!viewing.value) return;
    let next = PRESENCE_MS;
    if (!document.hidden && enabledIds.value.length > 0) {
      const key = activeKey.value;
      try {
        const res = await api.presence(active.value?.account || '', active.value?.chat || '');
        if (run !== presenceRun) return;
        online.value = res.online;
        lastSeen.value = { key, ts: res.lastSeen };
      } catch (err) {
        if (run !== presenceRun) return;
        online.value = {};
        lastSeen.value = { key: '', ts: 0 };
        // Worker cũ chưa có phần này thì thỉnh thoảng mới hỏi lại
        if (err instanceof WorkerOutdatedError) next = 10 * PRESENCE_MS;
      }
    }
    presenceTimer = window.setTimeout(() => void loadPresence(), next);
  }
  watch([viewing, activeKey, () => enabledIds.value.length], () => void loadPresence());

  async function loadChats(account: string): Promise<void> {
    const list = await api.chats(account);
    if (states.value[account]) chats.value = { ...chats.value, [account]: list };
  }

  async function loadMessages(silent = false): Promise<void> {
    const target = active.value;
    if (!target) return;
    const key = activeKey.value;
    if (!silent) messagesLoading.value = true;
    try {
      const page = await api.messages(target.account, target.chat);
      if (activeKey.value !== key) return;
      const first = page[0];
      const ids = new Set(page.map((m) => m.id));
      // Giữ phần tin cũ đã kéo thêm phía trên
      const older = first ? messages.value.filter((m) => m.ts <= first.ts && !ids.has(m.id)) : [];
      if (older.length === 0) hasOlder.value = page.length >= PAGE;
      messages.value = [...older, ...page];
      messagesError.value = '';
    } catch (err) {
      if (activeKey.value === key) messagesError.value = (err as Error).message;
    } finally {
      if (activeKey.value === key) messagesLoading.value = false;
    }
    void markRead();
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
    active.value = target;
    messages.value = [];
    messagesError.value = '';
    messagesLoading.value = false;
    hasOlder.value = false;
    replyingTo.value = null;
    if (target) void loadMessages();
  }

  /** Mở xem chỉ xóa số chưa đọc trên TeleHub, người kia không thấy "Đã xem". */
  async function markRead(): Promise<void> {
    const row = activeRow.value;
    if (!row || row.unread === 0 || !viewing.value || document.hidden) return;
    await api.read(row.account, row.id, false).catch(() => {});
  }

  /** Bấm nút đã xem ở danh sách: cũng chỉ xóa số trên TeleHub */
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

  function putMessage(key: string, m: MessengerMessage): void {
    if (activeKey.value !== key) return;
    // Worker có thể đã báo tin này trước khi lệnh gửi trả lời
    if (!messages.value.some((x) => x.id === m.id)) messages.value = [...messages.value, m];
  }

  async function send(text: string): Promise<void> {
    const target = active.value;
    const key = activeKey.value;
    const clean = text.trim();
    let files = [...activeStaged.value];
    if (!target || (!clean && files.length === 0) || sending.value || uploading.value) return;
    const reply = replyingTo.value;
    sending.value = true;
    drafts.value = { ...drafts.value, [key]: '' };
    setStaged(key, []);
    replyingTo.value = null;
    try {
      while (files.length > 0) {
        const f = files[0];
        const file = { filename: f.filename, mimeType: f.mimeType, name: f.originalName };
        putMessage(key, await api.send(target.account, { chat: target.chat, text: '', file }));
        files = files.slice(1);
      }
      if (clean) {
        putMessage(
          key,
          await api.send(target.account, {
            chat: target.chat,
            text: clean,
            replyTo: reply?.id,
          })
        );
      }
    } catch (err) {
      // Phần chưa gửi trả về ô nhập, giữ cả phần vừa gõ thêm
      if (files.length > 0) setStaged(key, [...files, ...(staged.value[key] || [])]);
      if (clean) {
        const typed = drafts.value[key];
        drafts.value = { ...drafts.value, [key]: typed ? `${clean}\n${typed}` : clean };
        if (activeKey.value === key && !replyingTo.value) replyingTo.value = reply;
      }
      toast.error((err as Error).message);
    } finally {
      sending.value = false;
    }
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
        { all: 'Đã thu hồi tin nhắn', mine: 'Đã xóa ở phía bạn', local: 'Đã xóa khỏi TeleHub' }[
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
        // Nick đang khởi động lại thì chưa đọc được, lát nữa đổi trạng thái sẽ tải lại
        await Promise.all([...touched].map((id) => loadChats(id).catch(() => {})));
        if (run !== listenRun) return;
        const open = active.value;
        const restarted = boot !== '' && boot !== res.boot;
        if (
          open &&
          (restarted ||
            res.changes.some(
              (c) => c.account === open.account && (!c.chat || c.chat === open.chat)
            ))
        ) {
          await loadMessages(true);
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
    void markRead();
  }

  function setViewing(on: boolean): void {
    viewing.value = on;
    if (on) void markRead();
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
    loadState.value = 'idle';
    states.value = {};
    chats.value = {};
    drafts.value = {};
    staged.value = {};
    selectedAccount.value = 'all';
    select(null);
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
    messagesLoading,
    messagesError,
    hasOlder,
    olderLoading,
    drafts,
    replyingTo,
    sending,
    uploading,
    activity,
    isOnline,
    isTyping,
    nickName: options.nickName,
    loadChats,
    loadMessages,
    loadOlder,
    select,
    clearUnread,
    markSeen,
    stageFiles,
    unstage,
    send,
    react,
    remove,
    nudge,
    setViewing,
    start,
    stop,
  };
}
