import { reactive } from 'vue';
import type { BulkDmMessageVariant } from '@/types';
import type { CrmPlatform } from '@/utils/crmTarget';
import type { OutreachFile } from '@/utils/outreachApi';

/** Đợt nhắn đang soạn, dùng chung cho mọi nền tảng. */
export type BulkSource = 'crm' | 'chats' | 'group' | 'paste';
/** Gửi bằng nhiều nick của cùng nền tảng */
export const MANY = '*';

export interface BulkNick {
  id: string;
  name: string;
  /** Vì sao chưa gửi được, rỗng = đang chạy */
  offline: string;
  /** Đã nhắn mấy người trong 24 giờ, Telegram không đếm */
  today?: number;
}

/** Một người nhận */
export interface BulkTarget {
  key: string;
  /** Mã đưa cho điện thoại: số, link, mã cuộc trò chuyện */
  to: string;
  name: string;
  avatar: string;
  /** Nick phải gửi, rỗng = nick nào cũng được */
  account: string;
  /** Hết giờ này thì nền tảng không cho nhắn nữa, 0 = không giới hạn */
  until: number;
  ref: string;
  /** Telegram, không kèm @ */
  username: string;
  chatId: string;
  /** Telegram: nick dùng để tải ảnh đại diện, rỗng = không có ảnh */
  photoBy: string;
  tags: string[];
  /** Tin cuối của cuộc trò chuyện, 0 = chưa nhắn hoặc không rõ */
  at: number;
  /** Khách nhắn mà chưa ai trả lời */
  waiting: boolean;
  /** Quản trị viên của nhóm */
  admin: boolean;
  /** Mã hồ sơ khách hàng, rỗng = chưa rõ */
  crmId: string;
}
export const makeTarget = (t: Partial<BulkTarget> & Pick<BulkTarget, 'to'>): BulkTarget => ({
  key: `${t.account || ''}|${t.to}`,
  name: '',
  avatar: '',
  account: '',
  until: 0,
  ref: '',
  username: '',
  chatId: '',
  photoBy: '',
  tags: [],
  at: 0,
  waiting: false,
  admin: false,
  crmId: '',
  ...t,
});

/** Một mẫu tin. Telegram dùng chữ có định dạng, các nền tảng khác dùng chữ thường và tệp */
export interface BulkVariant extends BulkDmMessageVariant {
  text: string;
  files: OutreachFile[];
}
/** Ai được chọn: theo nhãn, cộng người bấm thêm, trừ người bỏ ra */
export interface BulkPick {
  chips: string[];
  plus: string[];
  minus: string[];
}

export interface BulkForm {
  name: string;
  /** null = chưa bấm chọn, tự lấy mục hợp nhất */
  source: BulkSource | null;
  picks: Record<BulkSource, BulkPick>;
  list: string;
  group: { account: string; chat: string; name: string; people: BulkTarget[]; note: string } | null;
  /** Nick chia nhau gửi, null = mọi nick đang chạy */
  nicks: string[] | null;
  variants: BulkVariant[];
  at: number;
  random: boolean;
  minSec: number | '';
  maxSec: number | '';
  perNick: number | '';
  typing: boolean;
  skipSent: boolean;
  /** 0 = từ trước tới giờ */
  skipDays: number;
  skipKnown: boolean;
  skipBad: boolean;
  /** null = tự chọn theo nguồn khách */
  tags: string[] | null;
  /** 0 = gửi ngay */
  startAt: number;
}

export const MAX_VARIANTS = 6;
let last = 0;
export const makeVariant = (from?: Partial<BulkVariant>): BulkVariant => ({
  html: '',
  attachments: [],
  linkPreview: true,
  silent: false,
  invertMedia: false,
  text: '',
  files: [],
  label: '',
  ...from,
  id: `var_${Date.now()}_${++last}`,
});
export const isFilled = (platform: CrmPlatform, v: BulkVariant): boolean =>
  platform === 'telegram'
    ? Boolean(v.html.trim() || v.attachments.length)
    : Boolean(v.text.trim() || v.files.length);

const emptyPick = (all = false): BulkPick => ({ chips: all ? ['all'] : [], plus: [], minus: [] });
/** Đổi nick hay sang trang khác quay lại vẫn còn */
const forms = reactive<Record<string, BulkForm>>({});
export function bulkForm(platform: CrmPlatform, account: string): BulkForm {
  const key = `${platform}:${account}`;
  const [minSec, maxSec, perNick] =
    platform === 'page' ? [15, 40, 200] : platform === 'telegram' ? [45, 90, 30] : [120, 240, 20];
  forms[key] ??= {
    name: '',
    source: null,
    picks: {
      crm: emptyPick(),
      chats: emptyPick(),
      group: emptyPick(true),
      paste: emptyPick(true),
    },
    list: '',
    group: null,
    nicks: null,
    variants: [makeVariant()],
    at: 0,
    random: false,
    minSec,
    maxSec,
    perNick,
    typing: true,
    skipSent: true,
    skipDays: 0,
    skipKnown: true,
    skipBad: true,
    tags: null,
    startAt: 0,
  };
  // Đọc lại từ forms: kết quả của ??= là bản gốc, sửa vào đó màn hình không đổi theo
  return forms[key];
}
/** Các bản đang soạn khác có sẵn nội dung, để chép sang */
export const otherForms = (platform: CrmPlatform, account: string): Array<[string, BulkForm]> =>
  Object.entries(forms)
    .filter(([k, f]) => {
      const mine = k.startsWith(`${platform}:`) && k !== `${platform}:${account}`;
      return mine && f.variants.some((v) => isFilled(platform, v));
    })
    .map(([k, f]) => [k.slice(platform.length + 1), f]);

/** Gửi xong thì bỏ danh sách, giữ lại nội dung và cách gửi */
export function clearPeople(form: BulkForm): void {
  form.name = '';
  form.list = '';
  form.group = null;
  form.startAt = 0;
  form.picks = {
    crm: emptyPick(),
    chats: emptyPick(),
    group: emptyPick(true),
    paste: emptyPick(true),
  };
}
