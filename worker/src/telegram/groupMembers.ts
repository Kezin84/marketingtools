import bigInt from 'big-integer';
import { Api, type TelegramClient } from 'teleproto';
import { accountManager } from './accountManager';
import { entityHasPhoto } from './dialogSync';
import { formatUserStatusLabel } from './presence';

/** Danh sách thành viên của một nhóm Telegram, tải từng trang như app. */
export interface GroupMember {
  id: string;
  name: string;
  username: string | null;
  /** Số điện thoại nếu người dùng để công khai hoặc có trong danh bạ */
  phone: string | null;
  hasPhoto: boolean;
  bot: boolean;
  premium: boolean;
  /** Chính nick này */
  me: boolean;
  role: 'owner' | 'admin' | '';
  /** Chức danh nhóm tự đặt cho người này */
  title: string;
  status: string;
  online: boolean;
}
export interface MemberPage {
  members: GroupMember[];
  /** Số người trong nhóm, 0 = không rõ */
  total: number;
  /** Trang sau bắt đầu từ đây, null = hết */
  next: number | null;
  /** Nhóm ẩn danh sách: chỉ có quản trị và người nhắn gần đây */
  hidden: boolean;
}

const PAGE = 100;
const RECENT_MESSAGES = 200;
const TTL_MS = 60_000;
const MAX_CACHED = 100;
const cache = new Map<string, { at: number; job: Promise<MemberPage> }>();

type Role = Pick<GroupMember, 'role' | 'title'>;

function roleOf(p: unknown): Role {
  const title = (p as { rank?: string } | undefined)?.rank || '';
  if (p instanceof Api.ChannelParticipantCreator || p instanceof Api.ChatParticipantCreator) {
    return { role: 'owner', title };
  }
  if (p instanceof Api.ChannelParticipantAdmin || p instanceof Api.ChatParticipantAdmin) {
    return { role: 'admin', title };
  }
  return { role: '', title };
}

function toMember(u: Api.User, p?: unknown): GroupMember {
  const { label, isOnline } = formatUserStatusLabel(u.status);
  const rawPhone = typeof u.phone === 'string' ? u.phone.trim() : '';
  return {
    id: String(u.id),
    name:
      [u.firstName, u.lastName].filter(Boolean).join(' ').trim() ||
      (u.deleted ? 'Tài khoản đã xoá' : u.username || `Người dùng ${u.id}`),
    username: u.username || u.usernames?.find((x) => x.active)?.username || null,
    phone: rawPhone ? (rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`) : null,
    hasPhoto: entityHasPhoto(u),
    bot: Boolean(u.bot),
    premium: Boolean(u.premium),
    me: Boolean(u.self),
    ...roleOf(p),
    status: u.bot ? 'Bot' : u.deleted ? '' : label,
    online: !u.bot && !u.deleted && isOnline,
  };
}

const rank = (m: GroupMember): number => (m.role === 'owner' ? 0 : m.role === 'admin' ? 1 : 2);
const adminsFirst = (list: GroupMember[]): GroupMember[] =>
  [...list].sort((a, b) => rank(a) - rank(b));

const plain = (s: string): string =>
  s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const matches = (m: GroupMember, q: string): boolean =>
  plain(m.name).includes(plain(q)) || plain(m.username || '').includes(plain(q.replace(/^@/, '')));

async function readChannel(
  client: TelegramClient,
  channel: Api.TypeInputPeer,
  filter: Api.TypeChannelParticipantsFilter,
  offset: number
): Promise<{ members: GroupMember[]; count: number; got: number }> {
  const res = await client.invoke(
    new Api.channels.GetParticipants({ channel, filter, offset, limit: PAGE, hash: bigInt.zero })
  );
  if (!(res instanceof Api.channels.ChannelParticipants)) return { members: [], count: 0, got: 0 };
  const users = new Map<string, Api.User>();
  for (const u of res.users) if (u instanceof Api.User) users.set(String(u.id), u);
  const members = res.participants.flatMap((p) => {
    const u = 'userId' in p ? users.get(String(p.userId)) : undefined;
    return u ? [toMember(u, p)] : [];
  });
  return { members, count: res.count, got: res.participants.length };
}

/** Người đã nhắn gần đây, dùng khi nhóm ẩn danh sách thành viên */
async function writers(client: TelegramClient, peer: Api.TypeInputPeer): Promise<GroupMember[]> {
  const found = new Map<string, GroupMember>();
  for (const m of await client.getMessages(peer, { limit: RECENT_MESSAGES })) {
    const u = m.sender;
    if (u instanceof Api.User && !u.deleted) found.set(String(u.id), toMember(u));
  }
  return [...found.values()];
}

async function readSupergroup(
  client: TelegramClient,
  peer: Api.TypeInputPeer,
  q: string,
  offset: number
): Promise<MemberPage> {
  const first = offset === 0;
  const admins =
    first && !q
      ? await readChannel(client, peer, new Api.ChannelParticipantsAdmins(), 0).catch(() => null)
      : null;
  try {
    const page = await readChannel(client, peer, new Api.ChannelParticipantsSearch({ q }), offset);
    const known = new Set(admins?.members.map((m) => m.id));
    const next = offset + page.got;
    return {
      members: [
        ...adminsFirst(admins?.members || []),
        ...page.members.filter((m) => !known.has(m.id)),
      ],
      total: q ? 0 : page.count,
      next: page.got > 0 && next < page.count ? next : null,
      hidden: false,
    };
  } catch (err) {
    if (!/CHAT_ADMIN_REQUIRED|PARTICIPANTS_HIDDEN/.test((err as Error).message) || !first) throw err;
    const people = new Map((await writers(client, peer)).map((m) => [m.id, m]));
    for (const m of admins?.members || []) people.set(m.id, m);
    const list = adminsFirst([...people.values()]);
    return {
      members: q ? list.filter((m) => matches(m, q)) : list,
      total: 0,
      next: null,
      hidden: true,
    };
  }
}

async function readBasic(client: TelegramClient, chatId: string, q: string): Promise<MemberPage> {
  const full = await client.invoke(
    new Api.messages.GetFullChat({ chatId: bigInt(chatId.replace('-', '')) })
  );
  const list = full.fullChat instanceof Api.ChatFull ? full.fullChat.participants : undefined;
  if (!(list instanceof Api.ChatParticipants)) {
    throw new Error('Nick này không còn trong nhóm nên không xem được thành viên');
  }
  const users = new Map<string, Api.User>();
  for (const u of full.users) if (u instanceof Api.User) users.set(String(u.id), u);
  const members = list.participants.flatMap((p) => {
    const u = users.get(String(p.userId));
    return u ? [toMember(u, p)] : [];
  });
  return {
    members: adminsFirst(q ? members.filter((m) => matches(m, q)) : members),
    total: q ? 0 : members.length,
    next: null,
    hidden: false,
  };
}

async function read(accountId: string, chatId: string, q: string, offset: number): Promise<MemberPage> {
  const client = accountManager.requireOnlineClient(accountId);
  const peer = await accountManager.resolveInputPeer(client, chatId);
  try {
    if (peer instanceof Api.InputPeerChat) return await readBasic(client, chatId, q);
    if (peer instanceof Api.InputPeerChannel) return await readSupergroup(client, peer, q, offset);
  } catch (err) {
    const message = (err as Error).message;
    const wait = /wait of (\d+) seconds/i.exec(message)?.[1];
    if (wait) throw new Error(`Telegram bắt chờ ${wait} giây rồi mới cho xem tiếp`);
    if (/CHANNEL_PRIVATE|CHAT_FORBIDDEN|USER_NOT_PARTICIPANT/.test(message)) {
      throw new Error('Nick này không còn trong nhóm nên không xem được thành viên');
    }
    throw err;
  }
  throw new Error('Đây không phải là nhóm');
}

export function groupMembers(
  accountId: string,
  chatId: string,
  q = '',
  offset = 0
): Promise<MemberPage> {
  if (!/^-\d+$/.test(chatId)) throw new Error('Chưa chọn nhóm');
  const key = [accountId, chatId, offset, q.toLowerCase()].join('|');
  const known = cache.get(key);
  if (known && Date.now() - known.at < TTL_MS) return known.job;
  const job = read(accountId, chatId, q, offset);
  cache.set(key, { at: Date.now(), job });
  job.catch(() => cache.delete(key));
  if (cache.size > MAX_CACHED) cache.delete([...cache.keys()][0]);
  return job;
}
