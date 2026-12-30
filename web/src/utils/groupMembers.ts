import { callWorker, qs, WorkerOutdatedError } from '@/utils/facebookApi';
import type { CrmPlatform } from '@/utils/crmTarget';
import { createInboxApi, MESSENGER_BASE } from '@/utils/messengerApi';
import { socialInboxBase } from '@/utils/socialApi';
import { zaloChatApi } from '@/utils/zaloApi';

/** Nền tảng có nhóm: Page Facebook chỉ nhắn riêng */
export type GroupPlatform = Exclude<CrmPlatform, 'page'>;

/** Một người trong nhóm, dùng chung cho mọi nền tảng. */
export interface GroupPerson {
  id: string;
  /** Rỗng = chưa đọc được tên */
  name: string;
  avatar?: string;
  /** Chỉ Telegram: ảnh hỏi theo mã người */
  hasPhoto?: boolean;
  username?: string | null;
  /** SĐT công khai (Telegram) hoặc SĐT thành viên (WhatsApp) */
  phone?: string | null;
  /** Mã thật trên nền tảng khi khác mã nội bộ (vd IGID của Instagram) */
  uid?: string;
  bot?: boolean;
  premium?: boolean;
  friend?: boolean;
  role?: 'owner' | 'admin' | '';
  /** Chức danh nhóm tự đặt */
  title?: string;
  status?: string;
  online?: boolean;
  /** Chính nick này */
  me?: boolean;
}
export interface PeoplePage {
  members: GroupPerson[];
  /** 0 = không rõ */
  total: number;
  /** Trang sau bắt đầu từ đây, null = hết */
  next: number | null;
  /** Nhóm giấu danh sách: chỉ thấy một phần */
  hidden: boolean;
}

const inboxOf = (platform: Exclude<GroupPlatform, 'telegram' | 'zalo'>) =>
  createInboxApi(platform === 'messenger' ? MESSENGER_BASE : socialInboxBase(platform));

const whole = (members: GroupPerson[]): PeoplePage => ({
  members,
  total: 0,
  next: null,
  hidden: false,
});

/** Telegram tìm trên máy chủ và tải từng trang, các nền tảng kia trả về một lần đủ cả nhóm */
export async function readPeople(
  platform: GroupPlatform,
  account: string,
  chat: string,
  q = '',
  offset = 0,
  full = false
): Promise<PeoplePage> {
  if (platform === 'telegram') {
    return callWorker<PeoplePage>(
      `telegram/book/members?${qs({ account, chat, q, offset: String(offset) })}`
    );
  }
  if (platform !== 'zalo') return whole(await inboxOf(platform).members(account, chat));
  try {
    return { ...(await zaloChatApi.people(account, chat, full)), next: null };
  } catch (err) {
    if (!(err instanceof WorkerOutdatedError)) throw err;
    return whole(await zaloChatApi.members(account, chat));
  }
}

export interface ReadAllPeopleOptions {
  /** Dữ liệu các trang đã tải sẵn để tiếp tục từ đó thay vì gọi lại từ đầu */
  initial?: GroupPerson[];
  initialTotal?: number;
  initialNext?: number | null;
  initialHidden?: boolean;
  /** Giới hạn an toàn tối đa mỗi lần xuất (tránh quá tải trình duyệt / Telegram FloodWait) */
  maxMembers?: number;
  /** Nghỉ nhẹ giữa các trang Telegram (ms) */
  pageGapMs?: number;
  /** Trả về true để dừng sớm và giữ nguyên danh sách đã tải được */
  shouldStop?: () => boolean;
  onProgress?: (info: { loaded: number; total: number }) => void;
}

export interface ReadAllPeopleResult {
  members: GroupPerson[];
  total: number;
  /** Trang kế tiếp nếu dừng sớm (Telegram), null = đã hết */
  next: number | null;
  hidden: boolean;
  /** true nếu dừng giữa chừng, chạm giới hạn hoặc gặp lỗi sau khi đã có một phần dữ liệu */
  partial: boolean;
  stopped: boolean;
  note: string;
}

const DEFAULT_MAX_EXPORT = 5_000;
const DEFAULT_PAGE_GAP_MS = 350;

/** Đọc đầy đủ thành viên của một nhóm để xuất tệp (kéo hết trang Telegram, đọc đủ tên Zalo). */
export async function readAllPeople(
  platform: GroupPlatform,
  account: string,
  chat: string,
  options: ReadAllPeopleOptions = {}
): Promise<ReadAllPeopleResult> {
  const maxMembers = options.maxMembers ?? DEFAULT_MAX_EXPORT;
  const pageGapMs = options.pageGapMs ?? DEFAULT_PAGE_GAP_MS;

  // Zalo: gọi chế độ full để đọc hết tên (và trạng thái bạn bè) cho nhóm đông
  if (platform === 'zalo') {
    const page = await readPeople('zalo', account, chat, '', 0, true);
    options.onProgress?.({ loaded: page.members.length, total: page.total || page.members.length });
    return {
      members: page.members,
      total: page.total || page.members.length,
      next: null,
      hidden: page.hidden,
      partial: false,
      stopped: false,
      note: '',
    };
  }

  // Các nền tảng trả đủ trong 1 lần (Messenger, Instagram, Threads, WhatsApp)
  if (platform !== 'telegram') {
    if (options.initial && options.initial.length > 0) {
      return {
        members: options.initial,
        total: options.initialTotal || options.initial.length,
        next: null,
        hidden: Boolean(options.initialHidden),
        partial: false,
        stopped: false,
        note: '',
      };
    }
    const page = await readPeople(platform, account, chat);
    options.onProgress?.({ loaded: page.members.length, total: page.total || page.members.length });
    return {
      members: page.members,
      total: page.total || page.members.length,
      next: null,
      hidden: page.hidden,
      partial: false,
      stopped: false,
      note: '',
    };
  }

  // Telegram: kéo nối tiếp từ phần đã tải sẵn
  const byId = new Map<string, GroupPerson>();
  for (const m of options.initial || []) byId.set(m.id, m);

  let total = options.initialTotal || 0;
  let hidden = Boolean(options.initialHidden);
  let from: number | null =
    options.initial && options.initial.length > 0 ? (options.initialNext ?? null) : 0;
  let stopped = false;
  let partial = false;
  let note = '';

  options.onProgress?.({ loaded: byId.size, total });

  let fetchedPages = 0;
  while (from !== null && byId.size < maxMembers) {
    if (options.shouldStop?.()) {
      stopped = true;
      partial = true;
      break;
    }
    if (fetchedPages > 0 && pageGapMs > 0) {
      await new Promise((r) => setTimeout(r, pageGapMs));
      if (options.shouldStop?.()) {
        stopped = true;
        partial = true;
        break;
      }
    }
    try {
      const page = await readPeople('telegram', account, chat, '', from);
      fetchedPages += 1;
      for (const m of page.members) byId.set(m.id, m);
      if (page.total > total) total = page.total;
      if (page.hidden) hidden = true;
      options.onProgress?.({ loaded: byId.size, total });
      if (!page.members.length || page.next === null || page.next <= from) {
        from = null;
      } else {
        from = page.next;
      }
    } catch (err) {
      const msg = (err as Error).message || 'Không tải thêm được thành viên';
      if (byId.size > 0) {
        partial = true;
        note = `${msg}. Đã giữ lại ${byId.size.toLocaleString('vi-VN')} người vừa tải được.`;
        break;
      }
      throw err;
    }
  }

  if (from !== null && byId.size >= maxMembers) {
    partial = true;
    note = `Đã chạm giới hạn an toàn ${maxMembers.toLocaleString('vi-VN')} người cho một lần xuất.`;
  }

  return {
    members: [...byId.values()],
    total: total || byId.size,
    next: from,
    hidden,
    partial,
    stopped,
    note,
  };
}

/** Mã cuộc trò chuyện riêng với một người trong nhóm, chưa có thì điện thoại tạo mới */
export async function privateChatOf(
  platform: Exclude<GroupPlatform, 'telegram'>,
  account: string,
  person: GroupPerson
): Promise<string> {
  if (platform === 'zalo') return `u${person.id}`;
  return (await inboxOf(platform).person(account, person.id)).chat;
}
