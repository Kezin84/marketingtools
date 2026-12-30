import type { API } from 'zca-js';
import { wait } from '../autoReply/plainSend';
import type { InboxMember } from '../inbox/nickInbox';
import { askZalo, isZaloLocked, requireLive, zaloFriendChats, zaloWriters } from './zaloChat';

/** Đọc danh sách nhóm và thành viên nhóm mà nick đang tham gia. Chỉ đọc, không đổi gì trên Zalo. */

export interface ZaloGroup {
  /** g + mã nhóm */
  chat: string;
  name: string;
  avatar: string;
  total: number;
  /** Nick này là trưởng hoặc phó nhóm */
  admin: boolean;
  /** Trưởng nhóm không cho thành viên xem danh sách */
  locked: boolean;
}
export interface ZaloGroupMember {
  uid: string;
  /** Rỗng = chưa đọc được tên */
  name: string;
  avatar: string;
  role: 'owner' | 'deputy' | 'member';
  friend: boolean;
}

type GroupInfo = Awaited<ReturnType<API['getGroupInfo']>>['gridInfoMap'][string];
interface Profile {
  name: string;
  avatar: string;
}

const GROUP_BATCH = 50;
const NAME_BATCH = 50;
const MAX_NAMES = 20_000;
export const zaloGroupTiming = {
  /** Nghỉ giữa hai lần hỏi tên để không dồn dập lên Zalo */
  gap: 400,
  /** Nhóm rất đông thì trả về phần đã đọc, bấm quét lại sẽ đọc tiếp phần còn thiếu */
  names: 75_000,
  /** Đang gõ chữ @ thì không chờ lâu, đọc được bao nhiêu tên đưa bấy nhiêu */
  tagNames: 5_000,
};

/** Tên đã đọc, theo nick vì mã người dùng của mỗi nick một khác */
const profiles = new Map<string, Profile>();

const clean = (uid: unknown): string => String(uid ?? '').split('_')[0];
const picture = (url?: string): string => (/^https:\/\//.test(url || '') ? url! : '');

function remember(id: string, uid: string, name: string, avatar?: string): void {
  if (!uid || !name) return;
  if (profiles.size >= MAX_NAMES) profiles.delete(profiles.keys().next().value!);
  profiles.set(`${id}|${uid}`, { name, avatar: picture(avatar) });
}

function toGroup(gid: string, g: GroupInfo, me: string): ZaloGroup {
  const admin = [g.creatorId, ...(g.adminIds || [])].some((x) => clean(x) === me);
  return {
    chat: `g${gid}`,
    name: g.name || 'Nhóm Zalo',
    avatar: picture(g.fullAvt) || picture(g.avt),
    total: Number(g.totalMember) || g.memVerList?.length || 0,
    admin,
    locked: Number(g.setting?.lockViewMember) === 1 && !admin,
  };
}

/** Nhóm đang ẩn bằng mã PIN thì không đưa ra */
export async function zaloGroups(id: string): Promise<ZaloGroup[]> {
  const { api } = requireLive(id);
  const me = clean(api.getOwnId());
  const ids = Object.keys((await askZalo(api.getAllGroups())).gridVerMap || {});
  const out: ZaloGroup[] = [];
  for (let i = 0; i < ids.length; i += GROUP_BATCH) {
    if (i > 0) await wait(zaloGroupTiming.gap);
    const { gridInfoMap } = await askZalo(api.getGroupInfo(ids.slice(i, i + GROUP_BATCH)));
    for (const [gid, g] of Object.entries(gridInfoMap || {})) out.push(toGroup(gid, g, me));
  }
  return out
    .filter((g) => !isZaloLocked(id, g.chat, ''))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

async function readNames(id: string, api: API, uids: string[], ms: number): Promise<void> {
  const until = Date.now() + ms;
  const missing = uids.filter((uid) => !profiles.has(`${id}|${uid}`));
  for (let i = 0; i < missing.length && Date.now() < until; i += NAME_BATCH) {
    if (i > 0) await wait(zaloGroupTiming.gap);
    try {
      const res = await askZalo(api.getGroupMembersInfo(missing.slice(i, i + NAME_BATCH)));
      for (const [key, p] of Object.entries(res.profiles || {})) {
        remember(id, clean(p.id || key), p.displayName || p.zaloName, p.avatar);
      }
    } catch (err) {
      // Vẫn trả về danh sách, người chưa có tên thì quét lại sau
      console.warn('[zalo] Chưa đọc đủ tên thành viên nhóm:', (err as Error).message);
      return;
    }
  }
}

/** Nhóm và mã các thành viên, uids rỗng khi trưởng nhóm khóa danh sách */
async function readGroup(
  id: string,
  chat: string,
  namesMs: number
): Promise<{ g: GroupInfo; group: ZaloGroup; uids: string[] }> {
  if (!/^g\d+$/.test(chat)) throw new Error('Chưa chọn nhóm');
  const { api } = requireLive(id);
  const me = clean(api.getOwnId());
  const gid = chat.slice(1);
  const g = (await askZalo(api.getGroupInfo(gid))).gridInfoMap?.[gid];
  if (!g) throw new Error('Không đọc được nhóm này, có thể nick đã rời nhóm');
  const group = toGroup(gid, g, me);
  if (group.locked) return { g, group, uids: [] };
  for (const m of g.currentMems || []) remember(id, clean(m.id), m.dName || m.zaloName, m.avatar);
  const uids = new Set(
    [
      g.creatorId,
      ...(g.adminIds || []),
      ...(g.memVerList || []),
      ...(g.memberIds || []),
      ...(g.currentMems || []).map((m) => m.id),
    ].map(clean)
  );
  uids.delete(me);
  const list = [...uids].filter((uid) => /^[1-9]\d*$/.test(uid));
  await readNames(id, api, list, namesMs);
  return { g, group, uids: list };
}

/** Người trong nhóm để tag khi nhắn. Người gọi đã kiểm tra nhóm ẩn. */
export async function zaloTagList(id: string, chat: string): Promise<InboxMember[]> {
  const { group, uids } = await readGroup(id, chat, zaloGroupTiming.tagNames);
  // Trưởng nhóm khóa danh sách thì vẫn tag được người đã nhắn trong nhóm
  if (group.locked) return zaloWriters(id, chat);
  return uids
    .map((uid) => ({ id: uid, ...(profiles.get(`${id}|${uid}`) || { name: '', avatar: '' }) }))
    .filter((m) => m.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

export interface ZaloPeople {
  members: Array<InboxMember & { role: 'owner' | 'admin' | ''; friend?: boolean }>;
  total: number;
  /** Trưởng nhóm khóa danh sách: chỉ có người đã nhắn trong nhóm */
  hidden: boolean;
}

/** Danh sách thành viên cạnh khung chat, gồm cả người chưa đọc được tên. full = đọc kỹ tên để xuất file. */
export async function zaloPeople(id: string, chat: string, full = false): Promise<ZaloPeople> {
  const { g, group, uids } = await readGroup(
    id,
    chat,
    full ? zaloGroupTiming.names : zaloGroupTiming.tagNames
  );
  const total = group.total;
  if (group.locked) {
    const members = zaloWriters(id, chat).map((m) => ({ ...m, role: '' as const }));
    return { members, total, hidden: true };
  }
  const owner = clean(g.creatorId);
  const deputies = new Set((g.adminIds || []).map(clean));
  const friends = full ? await zaloFriendChats(id).catch(() => new Set<string>()) : null;
  return {
    members: uids.map((uid) => ({
      id: uid,
      ...(profiles.get(`${id}|${uid}`) || { name: '', avatar: '' }),
      role: uid === owner ? 'owner' : deputies.has(uid) ? 'admin' : '',
      ...(friends ? { friend: friends.has(`u${uid}`) } : {}),
    })),
    total,
    hidden: false,
  };
}

export async function zaloGroupMembers(
  id: string,
  chat: string
): Promise<{ group: ZaloGroup; members: ZaloGroupMember[] }> {
  if (isZaloLocked(id, chat, '')) throw new Error('Nhóm này đang ẩn bằng mã PIN');
  const { g, group, uids: list } = await readGroup(id, chat, zaloGroupTiming.names);
  if (group.locked) throw new Error('Trưởng nhóm đã khóa xem danh sách thành viên');
  const owner = clean(g.creatorId);
  const deputies = new Set((g.adminIds || []).map(clean));
  const friends = await zaloFriendChats(id).catch(() => new Set<string>());
  return {
    group,
    members: list.map((uid) => ({
      uid,
      name: profiles.get(`${id}|${uid}`)?.name || '',
      avatar: profiles.get(`${id}|${uid}`)?.avatar || '',
      role: uid === owner ? 'owner' : deputies.has(uid) ? 'deputy' : 'member',
      friend: friends.has(`u${uid}`),
    })),
  };
}
