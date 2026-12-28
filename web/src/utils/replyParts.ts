import type { Component } from 'vue';
import {
  BellRing,
  Hand,
  History,
  KeyRound,
  ListOrdered,
  Moon,
  Shield,
  UserCheck,
  Undo2,
} from 'lucide-vue-next';
import type { AutoReplyMenuOption, AutoReplyRuleConfig, MediaAttachment } from '@/types';
import {
  getAskSetProblem,
  getMenuOptionProblem,
  PAGE_FOLLOW_LIMIT_MINUTES,
} from '@/utils/autoReplyMenu';

/** Từng phần của trang Trả lời theo mẫu, mỗi phần là một dòng trong cột giữa. */
export type ReplyPart =
  'new' | 'returning' | 'menu' | 'timed' | 'ask' | 'follow' | 'handoff' | 'safety' | 'log';

export const PART_LOOK: Record<ReplyPart, { title: string; icon: Component }> = {
  new: { title: 'Khách mới nhắn lần đầu', icon: Hand },
  returning: { title: 'Khách cũ quay lại', icon: Undo2 },
  menu: { title: 'Menu cho khách chọn', icon: ListOrdered },
  timed: { title: 'Ngoài giờ làm', icon: Moon },
  ask: { title: 'Khách hỏi trúng từ khoá', icon: KeyRound },
  follow: { title: 'Khách im lặng thì hỏi lại', icon: BellRing },
  handoff: { title: 'Khi cần người thật', icon: UserCheck },
  safety: { title: 'Thời gian chờ và người bỏ qua', icon: Shield },
  log: { title: 'Đã trả lời gần đây', icon: History },
};

/** Phần có nút gạt */
export type SwitchPart = 'new' | 'returning' | 'menu' | 'timed' | 'ask' | 'follow';
export const canSwitch = (p: ReplyPart): p is SwitchPart =>
  !['handoff', 'safety', 'log'].includes(p);

export function partOn(rule: AutoReplyRuleConfig, part: SwitchPart): boolean {
  switch (part) {
    case 'new':
      return rule.greetingEnabled && rule.greetingForNew;
    case 'returning':
      return rule.greetingEnabled && rule.greetingForReturning;
    case 'menu':
      return rule.menuEnabled;
    case 'timed':
      return rule.timedEnabled;
    case 'ask':
      return rule.askEnabled;
    default:
      return rule.followEnabled;
  }
}

export function setPart(rule: AutoReplyRuleConfig, part: SwitchPart, on: boolean): void {
  if (part === 'new' || part === 'returning') {
    const other = partOn(rule, part === 'new' ? 'returning' : 'new');
    rule.greetingEnabled = on || other;
    // Cả hai cùng tắt thì chỉ tắt tin chào, để menu vẫn gửi được cho khách mới và khách cũ
    if (!rule.greetingEnabled) return;
    rule.greetingForNew = part === 'new' ? on : other;
    rule.greetingForReturning = part === 'returning' ? on : other;
  } else if (part === 'menu') rule.menuEnabled = on;
  else if (part === 'timed') rule.timedEnabled = on;
  else if (part === 'ask') rule.askEnabled = on;
  else rule.followEnabled = on;
}

const plain = (html: string): string =>
  html
    .replace(/<br\s*\/?>|<\/(p|div|blockquote)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const textOrFiles = (html: string, files: MediaAttachment[]): string =>
  plain(html) || (files.length ? `${files.length} ảnh, tệp` : '');

export function waitText(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} ngày`;
  return minutes % 60 === 0 ? `${minutes / 60} giờ` : `${minutes} phút`;
}

/** Dòng nhỏ dưới tên phần, `bad` = còn thiếu nên chưa chạy được */
export function partSub(
  rule: AutoReplyRuleConfig,
  part: ReplyPart
): { text: string; bad?: boolean } {
  switch (part) {
    case 'new': {
      const text = textOrFiles(rule.greetingHtml, rule.greetingAttachments);
      return text ? { text } : { text: 'Chưa soạn lời chào', bad: partOn(rule, 'new') };
    }
    case 'returning':
      return { text: `Sau ${rule.returningDays} ngày không nhắn` };
    case 'menu': {
      const names = rule.menuOptions.map((o) => o.title.trim()).filter(Boolean);
      const bad =
        rule.menuEnabled &&
        (!rule.menuOptions.length || rule.menuOptions.some((o) => getMenuOptionProblem(o)));
      if (!rule.menuOptions.length) return { text: 'Chưa có mục nào', bad };
      return bad
        ? { text: 'Có mục soạn chưa xong', bad }
        : { text: `${rule.menuOptions.length} mục: ${names.join(', ')}` };
    }
    case 'timed':
      return textOrFiles(rule.timedHtml, rule.timedAttachments)
        ? { text: `${rule.timedStartTime} tới ${rule.timedEndTime}` }
        : { text: 'Chưa soạn tin', bad: rule.timedEnabled };
    case 'ask':
      if (rule.askEnabled && rule.askSets.some((s) => getAskSetProblem(s))) {
        return { text: 'Có bộ từ khoá soạn chưa xong', bad: true };
      }
      return {
        text: rule.askSets.length
          ? `${rule.askSets.length} bộ từ khoá`
          : 'Hỏi còn hàng thì trả lời ngay',
      };
    case 'follow':
      return {
        text: `Sau ${rule.followSteps.map((s) => waitText(s.delayMinutes)).join(', rồi ')}`,
      };
    case 'handoff':
      return {
        text: rule.waitAlertEnabled
          ? `Nhắc khi khách chờ quá ${rule.waitAlertMinutes} phút`
          : `Máy nghỉ ${rule.menuPauseHours} giờ`,
      };
    case 'safety':
      return { text: `Chờ ${rule.delayMinSec} tới ${rule.delayMaxSec} giây rồi gửi` };
    default:
      return { text: '' };
  }
}

/** Nhãn dưới mỗi tin xem trước: khách có nhận được tin này không */
export interface SendLabel {
  text: string;
  /** yes = sẽ gửi, wait = chờ người dùng làm nốt, no = không gửi */
  tone: 'yes' | 'wait' | 'no';
}

/** Phần menu khách thấy ở tin này, để biết có gì sửa mà chưa lưu */
export function menuSeen(rule: AutoReplyRuleConfig, key: string): unknown {
  const labels = (list: AutoReplyMenuOption[] = []): string[] => list.map((o) => o.title);
  if (key === 'menu') return [labels(rule.menuOptions), rule.menuFooter];
  if (!key.startsWith('opt:')) return null;
  const option = findOption(rule.menuOptions, key.slice(4));
  return option && [option.title, option.action, labels(option.children)];
}

/** Tin này có được gửi không, chỉ xét nội dung và nút gạt của phần đó. Rỗng = được gửi */
export function whyNotSent(
  rule: AutoReplyRuleConfig,
  part: SwitchPart,
  key: string,
  isPage: boolean
): string {
  const [kind, id = ''] = key.split(':');
  const off = 'Phần này đang tắt nên chưa gửi';
  if (kind === 'menu') {
    if (!rule.menuOptions.length) return 'Menu chưa có mục nào nên chưa gửi';
    if (part === 'timed') {
      if (!textOrFiles(rule.timedHtml, rule.timedAttachments)) return 'Chưa có tin ngoài giờ';
      return rule.timedEnabled ? '' : off;
    }
    // Tắt hẳn tin chào thì menu tự gửi cho khách mới và khách cũ
    const on = part === 'menu' || !rule.greetingEnabled || partOn(rule, part);
    return rule.menuEnabled && on ? '' : off;
  }
  const option = kind === 'opt' ? findOption(rule.menuOptions, id) : null;
  const draft = readDraft(rule, key);
  if (kind !== 'say' && option?.action !== 'submenu') {
    const empty = !draft || !textOrFiles(draft.html, draft.files || []);
    if (empty && option?.action === 'human') return 'Không gửi tin, chỉ báo về máy bạn';
    if (empty) return 'Chưa soạn nên chưa gửi';
  }
  if (!partOn(rule, part)) return off;
  if (kind === 'follow' && isPage) {
    const waited = rule.followSteps
      .slice(0, Number(id) + 1)
      .reduce((sum, s) => sum + s.delayMinutes, 0);
    if (waited > PAGE_FOLLOW_LIMIT_MINUTES) return 'Quá 24 giờ, Facebook không cho Trang gửi';
  }
  return '';
}

/** Tin đang sửa ở cột bên phải */
export interface ReplyDraft {
  key: string;
  label: string;
  hint: string;
  html: string;
  /** Không có = chỗ này chỉ gửi được chữ */
  files?: MediaAttachment[];
}

export function findOption(list: AutoReplyMenuOption[], id: string): AutoReplyMenuOption | null {
  for (const o of list) {
    if (o.id === id) return o;
    const inner = findOption(o.children, id);
    if (inner) return inner;
  }
  return null;
}

const SAY_LABEL = {
  yes: 'câu trả lời Có',
  no: 'câu trả lời Không',
  check: 'câu báo chờ',
} as const;

/** Đọc tin ứng với một khoá. Khoá: greeting, timed, menu, opt:id, ask:id, say:yes, follow:0 */
export function readDraft(rule: AutoReplyRuleConfig, key: string): ReplyDraft | null {
  const [kind, id = ''] = key.split(':');
  switch (kind) {
    case 'greeting':
      return {
        key,
        label: 'tin chào',
        hint: 'VD: Chào {name}, cảm ơn bạn đã nhắn cho {nick}...',
        html: rule.greetingHtml,
        files: rule.greetingAttachments,
      };
    case 'timed':
      return {
        key,
        label: 'tin ngoài giờ',
        hint: 'VD: Chào {name}, hiện bên mình đang nghỉ, sáng mai mình trả lời ngay nhé',
        html: rule.timedHtml,
        files: rule.timedAttachments,
      };
    case 'menu':
      return {
        key,
        label: 'lời dẫn trước menu',
        hint: 'VD: Bạn cần gì ạ? Nhắn số giúp mình nhé:',
        html: rule.menuIntro,
        files: rule.menuAttachments,
      };
    case 'opt': {
      const o = findOption(rule.menuOptions, id);
      return (
        o && {
          key,
          label: `mục "${o.title.trim() || 'chưa đặt tên'}"`,
          hint: 'Câu trả lời khi khách chọn mục này',
          html: o.replyHtml,
          files: o.replyAttachments,
        }
      );
    }
    case 'ask': {
      const s = rule.askSets.find((x) => x.id === id);
      return s
        ? {
            key,
            label: `bộ "${s.name.trim() || s.keywords[0] || 'chưa đặt tên'}"`,
            hint: 'VD: Dạ tôm sú hôm nay còn ạ, 250k/kg.',
            html: s.replyHtml,
            files: s.replyAttachments,
          }
        : null;
    }
    case 'say': {
      const k = id as keyof typeof SAY_LABEL;
      return { key, label: SAY_LABEL[k], hint: 'Câu trả lời', html: rule.askReplies[k] };
    }
    case 'follow': {
      const s = rule.followSteps[Number(id)];
      return s
        ? {
            key,
            label: `tin hỏi lại lần ${Number(id) + 1}`,
            hint: 'VD: Dạ {name} ơi, bạn còn cần mình tư vấn thêm không ạ?',
            html: s.html,
            files: s.attachments,
          }
        : null;
    }
    default:
      return null;
  }
}

export function writeDraft(
  rule: AutoReplyRuleConfig,
  key: string,
  patch: { html?: string; files?: MediaAttachment[] }
): void {
  const [kind, id = ''] = key.split(':');
  const { html, files } = patch;
  if (kind === 'greeting') {
    if (html !== undefined) rule.greetingHtml = html;
    if (files) rule.greetingAttachments = files;
  } else if (kind === 'timed') {
    if (html !== undefined) rule.timedHtml = html;
    if (files) rule.timedAttachments = files;
  } else if (kind === 'menu') {
    if (html !== undefined) rule.menuIntro = html;
    if (files) rule.menuAttachments = files;
  } else if (kind === 'say') {
    if (html !== undefined) rule.askReplies[id as keyof typeof SAY_LABEL] = html;
  } else if (kind === 'follow') {
    const s = rule.followSteps[Number(id)];
    if (s && html !== undefined) s.html = html;
    if (s && files) s.attachments = files;
  } else {
    const item =
      kind === 'opt' ? findOption(rule.menuOptions, id) : rule.askSets.find((x) => x.id === id);
    if (item && html !== undefined) item.replyHtml = html;
    if (item && files) item.replyAttachments = files;
  }
}

/** Tin còn thiếu nội dung trong phần này, rỗng = không có */
export function badDraft(rule: AutoReplyRuleConfig, part: ReplyPart): string {
  if (part === 'follow') {
    const i = rule.followSteps.findIndex((s) => !textOrFiles(s.html, s.attachments));
    return i < 0 ? '' : `follow:${i}`;
  }
  if (part === 'ask') {
    const s = rule.askSets.find(getAskSetProblem);
    return s ? `ask:${s.id}` : '';
  }
  const walk = (list: AutoReplyMenuOption[]): string => {
    for (const o of list) {
      const inner = getMenuOptionProblem(o) ? o.id : walk(o.children);
      if (inner) return inner;
    }
    return '';
  };
  const id = part === 'menu' ? walk(rule.menuOptions) : '';
  return id && `opt:${id}`;
}

/** Tin được chọn sẵn khi mở một phần */
export function firstDraft(rule: AutoReplyRuleConfig, part: ReplyPart): string {
  if (part === 'new' || part === 'returning') return 'greeting';
  if (part === 'menu' || part === 'timed') return part;
  if (part === 'ask')
    return rule.askSets[0] ? `ask:${rule.askSets[0].id}` : `say:${rule.askDefault}`;
  return part === 'follow' ? 'follow:0' : '';
}
