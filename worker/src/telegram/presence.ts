import bigInt from 'big-integer';
import { Api, TelegramClient } from 'teleproto';
import { Raw } from 'teleproto/events';
import { accountManager } from './accountManager';
import { convIdOf, noteTyping } from './chatBook';

/** Trạng thái hoạt động của người đang chat. Chỉ giữ trong bộ nhớ, không ghi Firestore. */
export const presenceTiming = {
  /** Mỗi nick hỏi Telegram nhiều nhất một lần trong khoảng này, và chỉ khi web đang mở Inbox */
  refresh: 45_000,
  /** Telegram nhắc lại "đang nhập" sau mỗi 5 giây */
  typing: 7_000,
  invoke: 8_000,
  /** Web hỏi 5 giây một lần về các cuộc đang hiện, quá chừng này là đã rời đi */
  shown: 20_000,
};
const BATCH = 100;

interface AccountPresence {
  users: Map<string, { status?: Api.TypeUserStatus; bot: boolean; at: number }>;
  typing: Map<string, number>;
  /** Cuộc đang hiện trên web. Chỉ báo ai đang gõ ở những cuộc này, nhóm đông không làm web bận */
  shown: Map<string, number>;
  loading: Promise<void> | null;
}
const accounts = new Map<string, AccountPresence>();

function presenceOf(accountId: string): AccountPresence {
  let p = accounts.get(accountId);
  if (!p) {
    p = { users: new Map(), typing: new Map(), shown: new Map(), loading: null };
    accounts.set(accountId, p);
  }
  return p;
}

export function formatUserStatusLabel(status?: Api.TypeUserStatus): {
  label: string;
  isOnline: boolean;
} {
  if (!status) return { label: 'Ngoại tuyến', isOnline: false };
  if (
    status instanceof Api.UserStatusOnline &&
    (!status.expires || status.expires * 1000 > Date.now())
  ) {
    return { label: 'Đang hoạt động', isOnline: true };
  }
  if (status instanceof Api.UserStatusOnline || status instanceof Api.UserStatusOffline) {
    // Quá hạn "đang hoạt động" mà Telegram không báo gì thêm thì coi như đã rời đi lúc đó
    const sec = status instanceof Api.UserStatusOnline ? status.expires : status.wasOnline;
    if (!sec) return { label: 'Ngoại tuyến', isOnline: false };
    const diffMin = Math.floor((Date.now() - sec * 1000) / 60_000);
    if (diffMin < 1) return { label: 'Vừa mới truy cập', isOnline: false };
    if (diffMin < 60) return { label: `Truy cập ${diffMin} phút trước`, isOnline: false };
    const fmt = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    }).format(new Date(sec * 1000));
    return { label: `Truy cập lần cuối ${fmt}`, isOnline: false };
  }
  if (status instanceof Api.UserStatusRecently) {
    return { label: 'Truy cập gần đây', isOnline: false };
  }
  if (status instanceof Api.UserStatusLastWeek) {
    return { label: 'Truy cập trong tuần qua', isOnline: false };
  }
  if (status instanceof Api.UserStatusLastMonth) {
    return { label: 'Truy cập trong tháng qua', isOnline: false };
  }
  return { label: 'Lâu không hoạt động', isOnline: false };
}

const names = new Map<string, string>();
const MAX_NAMES = 2_000;
/** Tên người đang gõ trong nhóm, mỗi người chỉ hỏi một lần */
async function nameOf(client: TelegramClient, userId: string): Promise<string> {
  const known = names.get(userId);
  if (known !== undefined) return known;
  if (names.size > MAX_NAMES) names.clear();
  names.set(userId, '');
  try {
    const user = await client.getEntity(bigInt(userId));
    if (user instanceof Api.User)
      names.set(userId, [user.firstName, user.lastName].filter(Boolean).join(' '));
  } catch {
    // Người lạ chưa gặp trong phiên, web tự tìm tên trong các tin đã tải
  }
  return names.get(userId) || '';
}

/** Mã nhóm theo cách ghi chung của app: nhóm thường là -id, nhóm lớn và kênh là -100id */
function onGroupTyping(
  accountId: string,
  client: TelegramClient,
  update: Api.UpdateChatUserTyping | Api.UpdateChannelUserTyping
): void {
  if (!(update.fromId instanceof Api.PeerUser)) return;
  const chatId =
    update instanceof Api.UpdateChatUserTyping
      ? `-${update.chatId.toString()}`
      : `-100${update.channelId.toString()}`;
  const shownAt = presenceOf(accountId).shown.get(chatId) || 0;
  if (Date.now() - shownAt > presenceTiming.shown) return;
  const user = update.fromId.userId.toString();
  const conv = convIdOf(accountId, chatId);
  const on = update.action instanceof Api.SendMessageTypingAction;
  noteTyping(conv, user, on, names.get(user));
  if (on && !names.has(user))
    void nameOf(client, user).then((name) => name && noteTyping(conv, user, true, name));
}

export function attachPresenceListener(accountId: string, client: TelegramClient): void {
  client.addEventHandler(
    (update: Api.TypeUpdate) => {
      const p = presenceOf(accountId);
      if (update instanceof Api.UpdateUserStatus) {
        const id = update.userId.toString();
        const known = p.users.get(id);
        // Chỉ theo dõi người đang có trong danh sách chat trên web
        if (known) p.users.set(id, { ...known, status: update.status });
      } else if (update instanceof Api.UpdateUserTyping) {
        const id = update.userId.toString();
        const on = update.action instanceof Api.SendMessageTypingAction;
        if (on) p.typing.set(id, Date.now());
        else p.typing.delete(id);
        if (Date.now() - (p.shown.get(id) || 0) < presenceTiming.shown)
          noteTyping(convIdOf(accountId, id), id, on);
      } else if (
        update instanceof Api.UpdateChatUserTyping ||
        update instanceof Api.UpdateChannelUserTyping
      ) {
        onGroupTyping(accountId, client, update);
      }
    },
    new Raw({
      types: [
        Api.UpdateUserStatus,
        Api.UpdateUserTyping,
        Api.UpdateChatUserTyping,
        Api.UpdateChannelUserTyping,
      ],
    })
  );
}

/** Tin đã tới thì hết đang nhập */
export function clearTyping(accountId: string, chatId: string, userId = chatId): void {
  accounts.get(accountId)?.typing.delete(chatId);
  noteTyping(convIdOf(accountId, chatId), userId, false);
}

async function refresh(accountId: string, p: AccountPresence, chatIds: string[]): Promise<void> {
  const client = accountManager.getClient(accountId);
  if (!client?.connected) return;
  const inputs: Api.InputUser[] = [];
  for (const id of chatIds) {
    // Đánh dấu cả khi không hỏi được, để không hỏi dồn dập
    p.users.set(id, { bot: false, ...p.users.get(id), at: Date.now() });
    try {
      // Chỉ tra trong phiên đăng nhập, không tốn lượt gọi Telegram
      const peer = client.session.getInputEntity(bigInt(id));
      if (peer instanceof Api.InputPeerUser) {
        inputs.push(new Api.InputUser({ userId: peer.userId, accessHash: peer.accessHash }));
      }
    } catch {
      // Chưa gặp người này trong phiên
    }
  }
  for (let i = 0; i < inputs.length; i += BATCH) {
    const users = await client.invoke(new Api.users.GetUsers({ id: inputs.slice(i, i + BATCH) }));
    for (const u of users) {
      if (!(u instanceof Api.User)) continue;
      p.users.set(u.id.toString(), {
        status: u.status,
        bot: Boolean(u.bot || u.self || u.support),
        at: Date.now(),
      });
    }
  }
}

export interface ChatPresence {
  on: boolean;
  text: string;
  typing: boolean;
}

/** Khóa kết quả là `${accountId}__${chatId}`. Người không rõ trạng thái thì không có trong kết quả. */
export async function getTelegramPresence(
  items: Array<{ accountId: string; chatId: string }>
): Promise<Record<string, ChatPresence>> {
  const byAccount = new Map<string, Set<string>>();
  const seenAt = Date.now();
  for (const { accountId, chatId } of items) {
    if (accountId && /^-?\d{1,19}$/.test(chatId) && accountManager.getClient(accountId))
      presenceOf(accountId).shown.set(chatId, seenAt);
    // Mã số dương là người, nhóm và kênh là số âm
    if (!accountId || !/^\d{1,19}$/.test(chatId)) continue;
    byAccount.set(accountId, (byAccount.get(accountId) || new Set()).add(chatId));
  }

  const now = Date.now();
  const loads: Array<Promise<void>> = [];
  for (const [accountId, ids] of byAccount) {
    if (!accountManager.getClient(accountId)) continue;
    const p = presenceOf(accountId);
    const fresh = (id: string): boolean =>
      now - (p.users.get(id)?.at || 0) < presenceTiming.refresh;
    if (!p.loading && [...ids].some((id) => !fresh(id))) {
      p.loading = refresh(accountId, p, [...ids])
        .catch((err: Error) => console.warn(`[Presence][${accountId}] ${err.message}`))
        .finally(() => (p.loading = null));
    }
    if (p.loading) loads.push(p.loading);
  }
  if (loads.length > 0) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(loads),
      new Promise((resolve) => (timer = setTimeout(resolve, presenceTiming.invoke))),
    ]);
    clearTimeout(timer);
  }

  const out: Record<string, ChatPresence> = {};
  for (const [accountId, ids] of byAccount) {
    const p = accounts.get(accountId);
    for (const id of ids) {
      const user = p?.users.get(id);
      const typing = Date.now() - (p?.typing.get(id) || 0) < presenceTiming.typing;
      if (!typing && (!user?.status || user.bot)) continue;
      const { label, isOnline } = formatUserStatusLabel(user?.status);
      out[`${accountId}__${id}`] = { on: isOnline, text: user?.status ? label : '', typing };
    }
  }
  return out;
}
