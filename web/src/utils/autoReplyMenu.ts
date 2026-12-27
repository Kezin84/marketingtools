import type { InjectionKey } from 'vue';
import type {
  AccountDoc,
  AutoReplyActivityItem,
  AutoReplyAskAnswer,
  AutoReplyAskSet,
  AutoReplyFollowStep,
  AutoReplyMenuOption,
  AutoReplyRuleConfig,
  AutoReplySettingsDoc,
} from '@/types';
import { SOCIALS, type SocialId } from '@/utils/socialApi';

/** Ô soạn nội dung chỉ dùng chữ thường, đường dẫn và ảnh */
export const PLAIN_TEXT_EDITOR: InjectionKey<boolean> = Symbol('plainTextEditor');

/** Nơi gửi tin. facebook = Mẫu chung, dùng cho cả Trang lẫn nick Facebook */
export type AutoReplyChannel = 'telegram' | 'facebook' | 'page' | 'nick' | 'zalo' | SocialId;
/** Nick cá nhân ngoài Telegram: phải bật tay từng nick, luôn chờ vài giây rồi mới trả lời */
export const isNickChannel = (channel: AutoReplyChannel): boolean =>
  !['telegram', 'facebook', 'page'].includes(channel);
export const channelName = (channel: AutoReplyChannel): string =>
  channel === 'telegram'
    ? 'Telegram'
    : channel === 'zalo'
      ? 'Zalo'
      : channel in SOCIALS
        ? SOCIALS[channel as SocialId].name
        : 'Facebook';

export interface AutoReplyAccount {
  id: string;
  name: string;
  channel: AutoReplyChannel;
  group?: string;
  /** Ảnh đại diện: nick Telegram lấy theo tài khoản, còn lại là đường dẫn */
  acc?: AccountDoc;
  src?: string;
  /** false = đang mất kết nối */
  live?: boolean;
}

export interface AutoReplyStatus {
  settings?: AutoReplySettingsDoc;
  trackedPeers?: number;
  pendingCount?: number;
  totalGreetingsSent?: number;
  totalTimedSent?: number;
  totalMenuSent?: number;
  menuSupported?: boolean;
  askSupported?: boolean;
  followSupported?: boolean;
  recentActivity?: AutoReplyActivityItem[];
}

export const whoOf = (channel: AutoReplyChannel): string =>
  channel === 'page' ? 'Trang' : channel === 'facebook' ? 'Trang hoặc nick' : 'nick';

/** Trang chỉ được nhắn trong 24 giờ từ tin cuối của khách, worker chừa lại 15 phút */
export const PAGE_FOLLOW_LIMIT_MINUTES = 24 * 60 - 15;

// Giữ khớp với worker/src/telegram/autoReplyMenu.ts
export const MENU_MAX_OPTIONS = 9;
export const MENU_MAX_DEPTH = 3;
export const DEFAULT_MENU_INTRO = 'Bạn cần gì ạ? Nhắn số giúp mình nhé:';
export const DEFAULT_MENU_FOOTER = 'Nhắn 0 để xem lại menu.';

export const DEFAULT_ASK_REPLIES: Record<AutoReplyAskAnswer, string> = {
  check: 'Dạ {name} chờ chút, mình kiểm tra rồi báo lại ngay ạ.',
  yes: 'Dạ có ạ. {name} chờ chút, mình nhắn lại ngay nhé.',
  no: 'Dạ món này bên mình chưa có ạ. {name} cần món khác cứ nhắn mình nhé.',
};

export const FOLLOW_MAX_STEPS = 3;
export const DEFAULT_FOLLOW_HTML = 'Dạ {name} ơi, bạn cần mình hỗ trợ thêm gì không ạ?';

const BUTTON_LIMIT = 20;
/** Tên nút khách thấy trên Messenger */
export function menuButtons(options: AutoReplyMenuOption[]): string[] {
  return options.map((o, i) => {
    const chars = Array.from(`${i + 1}. ${o.title.trim().replace(/\s+/g, ' ') || '…'}`);
    return chars.length > BUTTON_LIMIT ? `${chars.slice(0, BUTTON_LIMIT - 1).join('')}…` : chars.join('');
  });
}

let idCounter = 0;

export function createMenuOption(patch: Partial<AutoReplyMenuOption> = {}): AutoReplyMenuOption {
  return {
    id: `m${Date.now().toString(36)}${(++idCounter).toString(36)}`,
    title: '',
    keywords: [],
    action: 'reply',
    replyHtml: '',
    replyAttachments: [],
    children: [],
    ...patch,
  };
}

export function createSampleMenu(): AutoReplyMenuOption[] {
  return [
    createMenuOption({ title: 'Xem menu, bảng giá', keywords: ['giá', 'menu'] }),
    createMenuOption({
      title: 'Đặt hàng',
      keywords: ['đặt', 'mua'],
      action: 'human',
      replyHtml: 'Dạ {name} cho mình xin món, số lượng, địa chỉ và số điện thoại. Nhân viên sẽ xác nhận đơn ngay ạ.',
    }),
    createMenuOption({ title: 'Phí ship, khu vực giao', keywords: ['ship', 'giao'] }),
    createMenuOption({
      title: 'Gặp nhân viên',
      keywords: ['nhân viên', 'tư vấn'],
      action: 'human',
      replyHtml: 'Dạ {name} chờ chút, nhân viên sẽ nhắn lại ngay ạ.',
    }),
  ];
}

export function cloneMenuOptions(options: AutoReplyMenuOption[] | undefined): AutoReplyMenuOption[] {
  return (options || []).map((o) => ({
    ...o,
    keywords: [...(o.keywords || [])],
    replyAttachments: (o.replyAttachments || []).map((a) => ({ ...a })),
    children: cloneMenuOptions(o.children),
  }));
}

function hasContent(o: AutoReplyMenuOption): boolean {
  return o.replyHtml.replace(/<[^>]+>/g, '').trim().length > 0 || o.replyAttachments.length > 0;
}

/** Điều còn thiếu của riêng mục này, null là đủ */
export function getMenuOptionProblem(o: AutoReplyMenuOption): string | null {
  if (!o.title.trim()) return 'chưa có tên';
  if (o.action === 'reply' && !hasContent(o)) return 'chưa có nội dung trả lời';
  if (o.action === 'submenu' && o.children.length === 0) return 'menu con chưa có mục nào';
  return null;
}

function findOptionsProblem(options: AutoReplyMenuOption[], prefix: string): string | null {
  for (const [i, o] of options.entries()) {
    const label = `${prefix}${i + 1}`;
    const problem = getMenuOptionProblem(o);
    if (problem) return `Mục ${label}${o.title.trim() ? ` "${o.title.trim()}"` : ''} ${problem}.`;
    if (o.action === 'submenu') {
      const inner = findOptionsProblem(o.children, `${label}.`);
      if (inner) return inner;
    }
  }
  return null;
}

export function findMenuProblem(rule: AutoReplyRuleConfig): string | null {
  if (!rule.menuEnabled) return null;
  if (rule.menuOptions.length === 0) return 'Menu lựa chọn đang bật nhưng chưa có mục nào.';
  return findOptionsProblem(rule.menuOptions, '');
}

export const ASK_MAX_SETS = 100;

export function createAskSet(): AutoReplyAskSet {
  return {
    id: createMenuOption().id,
    name: '',
    keywords: [],
    onlyQuestions: false,
    replyHtml: '',
    replyAttachments: [],
    handoff: true,
  };
}

export function cloneAskSets(sets: AutoReplyAskSet[] | undefined): AutoReplyAskSet[] {
  return (sets || []).map((s) => ({
    ...s,
    keywords: [...(s.keywords || [])],
    replyAttachments: (s.replyAttachments || []).map((a) => ({ ...a })),
  }));
}

export function getAskSetProblem(s: AutoReplyAskSet): string | null {
  if (s.keywords.length === 0) return 'chưa có từ khoá';
  const hasText = s.replyHtml.replace(/<[^>]+>/g, '').trim().length > 0;
  return hasText || s.replyAttachments.length > 0 ? null : 'chưa có câu trả lời';
}

export function findAskProblem(rule: AutoReplyRuleConfig): string | null {
  if (!rule.askEnabled) return null;
  for (const [i, s] of rule.askSets.entries()) {
    const problem = getAskSetProblem(s);
    if (problem) return `Bộ từ khoá ${i + 1}${s.name.trim() ? ` "${s.name.trim()}"` : ''} ${problem}.`;
  }
  return null;
}

export function cloneFollowSteps(steps: AutoReplyFollowStep[] | undefined): AutoReplyFollowStep[] {
  return (steps || []).map((s) => ({ ...s, attachments: (s.attachments || []).map((a) => ({ ...a })) }));
}

export function findFollowProblem(rule: AutoReplyRuleConfig): string | null {
  if (!rule.followEnabled) return null;
  if (rule.followSteps.length === 0) return 'Phần hỏi lại khách đang bật nhưng chưa có lần nào.';
  const i = rule.followSteps.findIndex(
    (s) => !s.html.replace(/<[^>]+>/g, '').trim() && s.attachments.length === 0
  );
  return i < 0 ? null : `Hỏi lại lần ${i + 1} chưa có nội dung.`;
}
