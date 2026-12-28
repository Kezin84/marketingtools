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
  offset = 0
): Promise<PeoplePage> {
  if (platform === 'telegram') {
    return callWorker<PeoplePage>(
      `telegram/book/members?${qs({ account, chat, q, offset: String(offset) })}`
    );
  }
  if (platform !== 'zalo') return whole(await inboxOf(platform).members(account, chat));
  try {
    return { ...(await zaloChatApi.people(account, chat)), next: null };
  } catch (err) {
    if (!(err instanceof WorkerOutdatedError)) throw err;
    return whole(await zaloChatApi.members(account, chat));
  }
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
