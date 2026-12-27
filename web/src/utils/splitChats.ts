import { computed, inject, provide, ref, type InjectionKey } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { useFacebookStore } from '@/stores/facebook';
import { useInboxStore } from '@/stores/inbox';
import { paneKey, useSplitStore, type PaneChat } from '@/stores/split';
import { useTelegramReadsStore } from '@/stores/telegramReads';
import type { ConversationDoc } from '@/types';
import { useChatPlatform, type ChatPlatformId } from '@/utils/chatPlatform';
import type { FacebookConversation } from '@/utils/facebookApi';
import { messengerPreview } from '@/utils/messengerApi';
import type { PersonalChatRow } from '@/utils/personalChat';
import { plainName } from '@/utils/plainName';
import type { PlatformTab } from '@/utils/platform';
import { SOCIAL_IDS } from '@/utils/socialApi';
import { seenOf, type SeenState } from '@/utils/viewers';

/** Một khách trong cột trái của trang chia màn hình */
export interface SplitRow extends PaneChat {
  key: string;
  tab: PlatformTab;
  text: string;
  sender: string;
  group: boolean;
  at: number;
  unread: number;
  /** Có tin mới nhưng không rõ mấy tin */
  someUnread: boolean;
  muted: boolean;
  /** Lưu trữ, spam, đã chặn: chỉ hiện khi tìm */
  aside: boolean;
  /** Khách nhắn từ lúc nào mà chưa được trả lời, 0 = không phải chờ */
  waitingSince: number;
  src?: string;
  faces?: string[];
  telegram?: { hasPhoto: boolean; color: string };
  /** Tin cuối là của mình: đã có ai xem chưa. Page Facebook không báo việc này */
  read: SeenState | null;
}

/** Quá mốc này mà chưa ai trả lời thì coi như chuyện đã xong, không nhắc nữa */
const WAIT_MAX_MS = 3 * 24 * 60 * 60_000;
const DONE_KEY = 'telehub_split_done';

function loadDone(): Record<string, number> {
  try {
    const all = JSON.parse(localStorage.getItem(DONE_KEY) || '{}') as Record<string, number>;
    return Object.fromEntries(
      Object.entries(all).filter(([, at]) => Date.now() - Number(at) < WAIT_MAX_MS)
    );
  } catch {
    return {};
  }
}
/** Khách đã bấm "Khỏi trả lời", kèm giờ tin cuối lúc bấm. Khách nhắn thêm thì hiện lại. */
const done = ref(loadDone());

/** Gom khách của mọi nền tảng thành một danh sách, lấy từ dữ liệu app đang tải sẵn. */
function createSplitChats() {
  const accounts = useAccountsStore();
  const fb = useFacebookStore();
  const inbox = useInboxStore();
  const split = useSplitStore();
  const reads = useTelegramReadsStore();
  const chats = (['messenger', 'zalo', ...SOCIAL_IDS] as ChatPlatformId[]).map((id) => ({
    id,
    p: useChatPlatform(id),
  }));

  const isPerson = (c: ConversationDoc): boolean =>
    c.chatType === 'private' &&
    c.chatId !== '777000' &&
    !/bot$/i.test(c.chatUsername || '') &&
    c.chatId !== accounts.getAccountById(c.accountId)?.telegramUserId;

  const fromTelegram = (c: ConversationDoc): SplitRow => {
    const muted = inbox.isConversationMuted(c);
    return {
      key: c.id,
      tab: 'telegram',
      platform: 'telegram',
      account: c.accountId,
      chat: c.chatId,
      name: c.chatTitle,
      nick: plainName(c.accountNick || ''),
      text: c.lastMessageText || '...',
      sender: c.chatType === 'private' || c.lastMessageOut ? '' : c.lastMessageSender || '',
      group: c.chatType !== 'private',
      at: c.lastMessageAt || 0,
      unread: c.unreadCount || 0,
      someUnread: false,
      muted,
      aside: Boolean(c.archived),
      waitingSince:
        isPerson(c) && !muted && !c.archived && !c.lastMessageOut ? c.lastMessageAt || 0 : 0,
      telegram: { hasPhoto: c.hasPhoto !== false, color: c.accountColor },
      read: reads.seenOf(c),
    };
  };

  const fromPage = (c: FacebookConversation): SplitRow => {
    const flags = fb.flagsFor(c);
    const chat = { platform: 'page' as const, account: c.pageId, chat: c.id };
    const label = fb.isUnseen(c) ? fb.waitingLabel(c) : '';
    const oldest = (c.unanswered || []).filter((at) => at > (flags.doneAt || 0));
    return {
      ...chat,
      key: paneKey(chat),
      tab: 'facebook',
      name: c.customerName,
      nick: plainName(c.pageName),
      page: c,
      text: c.lastText,
      sender: '',
      group: false,
      at: c.updatedAt,
      unread: parseInt(label, 10) || 0,
      someUnread: fb.isUnseen(c),
      muted: fb.isMuted(c),
      aside: Boolean(flags.archived || flags.spam || flags.blocked),
      waitingSince: fb.isWaiting(c) && !fb.isMuted(c) ? Math.min(c.updatedAt, ...oldest) : 0,
      src: fb.avatars[c.customerId],
      read: null,
    };
  };

  const fromPersonal = (
    id: ChatPlatformId,
    p: ReturnType<typeof useChatPlatform>,
    r: PersonalChatRow
  ): SplitRow => {
    const chat = { platform: id, account: r.account, chat: r.id };
    const waits = r.dm && !r.muted && !r.blocked && !r.last.mine && r.last.kind !== 'notice';
    return {
      ...chat,
      key: paneKey(chat),
      tab: id === 'messenger' ? 'facebook' : id,
      name: r.name,
      nick: plainName(r.accountName),
      text: messengerPreview(r.last),
      sender: r.dm || r.last.mine ? '' : r.last.senderName || '',
      group: !r.dm,
      at: r.last.ts,
      unread: r.unread,
      someUnread: false,
      muted: r.muted,
      aside: Boolean(r.blocked),
      waitingSince: waits ? r.last.ts : 0,
      src: p.mediaUrl(r.account, r.avatar),
      faces: p.faces(r),
      read: seenOf(r, p.mediaUrl),
    };
  };

  /** Mới nhất trước. Trò chuyện ẩn của Zalo không bao giờ có ở đây. */
  const rows = computed<SplitRow[]>(() =>
    [
      ...inbox.conversations.map(fromTelegram),
      ...fb.allConversations.map(fromPage),
      ...chats.flatMap(({ id, p }) =>
        p.store.rows.filter((r) => !r.hidden).map((r) => fromPersonal(id, p, r))
      ),
    ].sort((a, b) => b.at - a.at)
  );
  const byKey = computed(() => new Map(rows.value.map((r) => [r.key, r])));

  /** Khách chờ trả lời, ai chờ lâu nằm trên cùng */
  const waiting = computed(() =>
    rows.value
      .filter(
        (r) =>
          r.waitingSince > 0 && Date.now() - r.at < WAIT_MAX_MS && (done.value[r.key] || 0) < r.at
      )
      .sort((a, b) => a.waitingSince - b.waitingSince)
  );
  /** Khách chờ mà chưa mở ở ô nào của màn đang xem */
  const queue = computed(() => {
    const open = new Set(split.shown.flatMap((p) => (p ? [paneKey(p)] : [])));
    return waiting.value.filter((r) => !open.has(r.key));
  });

  function skip(r: SplitRow): void {
    done.value = { ...done.value, [r.key]: r.at };
    localStorage.setItem(DONE_KEY, JSON.stringify(done.value));
  }

  /** Mở khách chờ lâu nhất vào ô */
  function openNext(at: number): void {
    const next = queue.value[0];
    if (next) split.open(toPane(next), at);
  }

  const toPane = ({ platform, account, chat, name, nick, page }: SplitRow): PaneChat => ({
    platform,
    account,
    chat,
    name,
    nick,
    ...(page
      ? { page: { ...page, lastText: '', unanswered: undefined, unansweredMore: undefined } }
      : {}),
  });

  /** Số tin chưa đọc của các cuộc đang mở trong một màn */
  const unreadOf = (panes: (PaneChat | null)[]): number =>
    panes.reduce((sum, p) => {
      const r = p && byKey.value.get(paneKey(p));
      return sum + (r && !r.muted ? r.unread || Number(r.someUnread) : 0);
    }, 0);

  return { rows, byKey, waiting, queue, skip, openNext, toPane, unreadOf };
}

type SplitChats = ReturnType<typeof createSplitChats>;
const KEY: InjectionKey<SplitChats> = Symbol('split-chats');

/** Trang chia màn hình tạo một lần, các phần bên trong dùng chung */
export function provideSplitChats(): SplitChats {
  const chats = createSplitChats();
  provide(KEY, chats);
  return chats;
}
export const useSplitChats = (): SplitChats => inject(KEY)!;
