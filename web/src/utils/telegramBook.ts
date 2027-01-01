import { ref } from 'vue';
import type { AccountDoc, ConversationDoc, DialogDoc, MessageDoc } from '@/types';
import { waitForNews } from '@/utils/eventLine';
import { callWorker, qs, WorkerOutdatedError } from '@/utils/facebookApi';

/**
 * Tin Telegram lấy thẳng từ điện thoại, giống Zalo và Facebook, không tốn lượt đọc Firebase.
 * Không gọi được điện thoại thì các store tự quay về đọc bản dự phòng trên Firebase.
 */
interface BookList {
  /** false = điện thoại đang lập danh sách lần đầu */
  ready: boolean;
  boot: string;
  seq: number;
  chats: ConversationDoc[];
  accounts?: AccountDoc[];
}
/** Tin đủ nội dung, hoặc chỉ phần vừa sửa của một tin cũ */
type MessageChange = Partial<MessageDoc> & { id: string };
export interface BookMessages {
  conv: string;
  put: MessageChange[];
  gone: string[];
  cleared: boolean;
}
interface BookEvents {
  boot: string;
  seq: number;
  reload: boolean;
  chats: ConversationDoc[];
  goneChats: string[];
  messages: BookMessages[];
  dialogs: string[];
  accounts: AccountDoc[] | null;
  /** Điện thoại bản cũ không có */
  typing?: BookTyping[];
}
/** id là người đang gõ, name trống = chưa biết tên */
export interface BookTyping {
  conv: string;
  id: string;
  name: string;
  on: boolean;
}

/** asking = chưa biết, direct = lấy thẳng từ điện thoại, reserve = đọc bản dự phòng */
export type BookMode = 'asking' | 'direct' | 'reserve';

export interface BookListener {
  onMode?: (mode: BookMode) => void;
  onChats?: () => void;
  onMessages?: (changes: BookMessages[]) => void;
  /** Vừa nối lại, các hội thoại đang mở phải lấy lại tin */
  onReload?: () => void;
  onDialogs?: (accountIds: string[]) => void;
  onAccounts?: (list: AccountDoc[]) => void;
  /** Chỉ các cuộc đang hiện. undefined = điện thoại bản cũ, không báo ngay được */
  onTyping?: (list: BookTyping[] | undefined) => void;
}

const LIST_MS = 20_000;
/** Mở trang mà điện thoại chưa trả lời chừng này thì hiện bản dự phòng trước */
const PATIENCE_MS = 6_000;
/** Đang chạy mà mất điện thoại chừng này mới đổi sang bản dự phòng, rớt mạng thoáng qua thì thôi */
const LOST_MS = 25_000;
const RETRY_MS = 5_000;
const FILLING_MS = 15_000;
const OUTDATED_MS = 10 * 60_000;

export const bookMode = ref<BookMode>('asking');
const listeners = new Set<BookListener>();
const watched = new Set<string>();
let chats = new Map<string, ConversationDoc>();
let run = 0;
let waiting: AbortController | null = null;
let wake: (() => void) | null = null;

const tell = (act: (l: BookListener) => void): void => listeners.forEach(act);

function setMode(mode: BookMode): void {
  if (bookMode.value === mode) return;
  bookMode.value = mode;
  tell((l) => l.onMode?.(mode));
}

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    wake = () => {
      window.clearTimeout(timer);
      resolve();
    };
  });

const get = <T>(path: string, timeoutMs = LIST_MS): Promise<T> =>
  callWorker<T>(`telegram/book/${path}`, undefined, timeoutMs);

async function addAccount(accountId: string): Promise<void> {
  const list = await get<BookList>(`chats?${qs({ account: accountId })}`);
  for (const c of list.chats) {
    const known = chats.get(c.id);
    if (!known || (known.updatedAt || 0) <= (c.updatedAt || 0)) chats.set(c.id, c);
  }
}

async function listen(): Promise<void> {
  const mine = ++run;
  let boot = '';
  let seq = 0;
  let lostAt = 0;
  const slow = window.setTimeout(() => {
    if (mine === run && bookMode.value === 'asking') setMode('reserve');
  }, PATIENCE_MS);

  while (mine === run) {
    waiting = null;
    try {
      if (!boot) {
        const list = await get<BookList>('chats');
        if (mine !== run) break;
        if (!list.ready) {
          setMode('reserve');
          await pause(FILLING_MS);
          continue;
        }
        chats = new Map(list.chats.map((c) => [c.id, c]));
        await Promise.all([...watched].map(addAccount));
        if (mine !== run) break;
        ({ boot, seq } = list);
        lostAt = 0;
        setMode('direct');
        tell((l) => {
          l.onAccounts?.(list.accounts || []);
          l.onChats?.();
          l.onReload?.();
          l.onDialogs?.([]);
        });
      }
      waiting = new AbortController();
      const res = await waitForNews<BookEvents>(
        'telegram/events',
        { since: String(seq), boot },
        waiting
      );
      if (mine !== run) break;
      if (res.reload) {
        boot = '';
        continue;
      }
      seq = res.seq;
      lostAt = 0;
      const back = bookMode.value !== 'direct';
      setMode('direct');
      for (const c of res.chats) chats.set(c.id, c);
      for (const id of res.goneChats) chats.delete(id);
      const { accounts } = res;
      tell((l) => {
        l.onTyping?.(res.typing);
        if (accounts) l.onAccounts?.(accounts);
        if (back || res.chats.length || res.goneChats.length) l.onChats?.();
        if (back) l.onReload?.();
        else if (res.messages.length) l.onMessages?.(res.messages);
        if (back || res.dialogs.length) l.onDialogs?.(back ? [] : res.dialogs);
      });
    } catch (err) {
      if (mine !== run) break;
      if (err instanceof WorkerOutdatedError) {
        boot = '';
        setMode('reserve');
        await pause(OUTDATED_MS);
      } else if (!waiting?.signal.aborted) {
        lostAt ||= Date.now();
        if (bookMode.value === 'asking' || Date.now() - lostAt > LOST_MS) setMode('reserve');
        await pause(RETRY_MS);
      }
    }
  }
  window.clearTimeout(slow);
}

function onVisible(): void {
  // Vừa quay lại trang: lượt chờ cũ có thể đã đứt lúc máy ngủ
  if (document.hidden) return;
  waiting?.abort();
  wake?.();
}

/** Trả về cách thôi nghe. Người nghe đầu tiên thì mở đường, người cuối cùng thôi thì đóng */
export function openTelegramBook(listener: BookListener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    void listen();
  } else if (bookMode.value !== 'asking') listener.onMode?.(bookMode.value);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onVisible);
    run++;
    waiting?.abort();
    wake?.();
    chats = new Map();
    watched.clear();
    bookMode.value = 'asking';
  };
}

export const bookChats = (): ConversationDoc[] => [...chats.values()];

/** Cần đủ cuộc trò chuyện của một nick, không chỉ các cuộc gần đây */
export async function watchBookAccount(accountId: string): Promise<void> {
  if (watched.has(accountId)) return;
  watched.add(accountId);
  if (bookMode.value !== 'direct') return;
  try {
    await addAccount(accountId);
    tell((l) => l.onChats?.());
  } catch {
    // Bấm lại nick này thì hỏi lại
    watched.delete(accountId);
  }
}
export const isBookWatched = (accountId: string): boolean => watched.has(accountId);

export const bookChat = (id: string) => get<ConversationDoc | null>(`chat?${qs({ id })}`);
export const bookMessages = (chat: string) => get<MessageDoc[]>(`messages?${qs({ chat })}`);
/** Lần đầu điện thoại phải chép cả danh sách về máy nên chờ lâu hơn */
export const bookDialogs = (account: string) =>
  get<DialogDoc[]>(`dialogs?${qs({ account })}`, 90_000);
export const saveBookChat = (id: string, patch: { note?: string; unreadCount?: number }) =>
  callWorker<ConversationDoc | null>('telegram/book/chat', { id, ...patch }, LIST_MS);
