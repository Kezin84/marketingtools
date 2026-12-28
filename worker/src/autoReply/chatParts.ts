import type { AutoReplyKind, AutoReplyRuleConfig } from '../types';

/** Các phần của trả lời theo mẫu mà mỗi khách bật tắt riêng được */
export const CHAT_PARTS = ['ask', 'menu', 'greet', 'timed', 'follow'] as const;
export type ChatPart = (typeof CHAT_PARTS)[number];

export interface ChatPartState {
  id: ChatPart;
  /** Nick đang bật phần này */
  nick: boolean;
  /** Không bị tắt riêng với khách này */
  chat: boolean;
  /** Tóm tắt đang cài gì: số bộ từ khoá, số mục, giờ */
  text: string;
}

const PART_OF: Partial<Record<AutoReplyKind, ChatPart>> = {
  greeting_new: 'greet',
  greeting_returning: 'greet',
  timed: 'timed',
  menu: 'menu',
  menu_human: 'menu',
  ask: 'ask',
  follow: 'follow',
};
export const partOfKind = (kind: AutoReplyKind): ChatPart | undefined => PART_OF[kind];

/** Bỏ các phần đã tắt riêng, phần còn lại chạy y như cài đặt của nick */
export function withoutParts(rule: AutoReplyRuleConfig, off: ChatPart[] = []): AutoReplyRuleConfig {
  if (off.length === 0) return rule;
  return {
    ...rule,
    askEnabled: rule.askEnabled && !off.includes('ask'),
    menuEnabled: rule.menuEnabled && !off.includes('menu'),
    greetingEnabled: rule.greetingEnabled && !off.includes('greet'),
    timedEnabled: rule.timedEnabled && !off.includes('timed'),
    followEnabled: rule.followEnabled && !off.includes('follow'),
  };
}

function wait(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} ngày`;
  return minutes % 60 === 0 ? `${minutes / 60} giờ` : `${minutes} phút`;
}

export function chatParts(rule: AutoReplyRuleConfig, off: ChatPart[] = []): ChatPartState[] {
  const greets = [
    rule.greetingForNew ? 'khách mới' : '',
    rule.greetingForReturning ? 'khách cũ quay lại' : '',
  ].filter(Boolean);
  const info: Record<ChatPart, [boolean, string]> = {
    ask: [
      rule.askEnabled,
      rule.askSets.length ? `${rule.askSets.length} bộ từ khoá` : 'Khách hỏi còn hàng, hỏi giá',
    ],
    menu: [rule.menuEnabled && rule.menuOptions.length > 0, `${rule.menuOptions.length} mục`],
    greet: [rule.greetingEnabled && greets.length > 0, greets.join(' và ').replace(/^k/, 'K')],
    timed: [rule.timedEnabled, `${rule.timedStartTime} tới ${rule.timedEndTime}`],
    follow: [
      rule.followEnabled && rule.followSteps.length > 0,
      `Sau ${rule.followSteps.map((s) => wait(s.delayMinutes)).join(', ')}`,
    ],
  };
  return CHAT_PARTS.map((id) => ({
    id,
    nick: info[id][0],
    chat: !off.includes(id),
    text: info[id][0] ? info[id][1] : '',
  }));
}
