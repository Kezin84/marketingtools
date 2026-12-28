import { dispatchPushNotification } from '../db/firebase';
import {
  classifyQuestion,
  DEFAULT_ASK_REPLIES,
  DEFAULT_FOLLOW_HTML,
  DEFAULT_MENU_FOOTER,
  DEFAULT_MENU_INTRO,
  hasHtmlContent,
  isClosingMessage,
  isMenuNumber,
  joinMenuParts,
  joinReplyParts,
  matchAskSets,
  MENU_BUTTON,
  menuButtons,
  normalizeAskSets,
  normalizeMenuOptions,
  renderMenuList,
  resolveMenuChoice,
  type MenuChoice,
  type ReplyPart,
} from '../telegram/autoReplyMenu';
import type {
  AutoReplyActivityItem,
  AutoReplyAskAnswer,
  AutoReplyAskSet,
  AutoReplyFollowStep,
  AutoReplyKind,
  AutoReplyMenuOption,
  AutoReplyRuleConfig,
  AutoReplySettingsDoc,
} from '../types';
import { expandSpin } from '../utils/spintax';
import {
  chatParts,
  partOfKind,
  withoutParts,
  type ChatPart,
  type ChatPartState,
} from './chatParts';
import { sendingAs } from './sentBy';

/**
 * Phần tự động trả lời dùng chung cho Telegram và Facebook: khi nào chào, trả lời gì, nhắc ai, hỏi lại lúc nào.
 * Cách đọc và gửi tin của từng nơi nằm ở AutoReplyChannel.
 */
export type MsgId = string | number;
/** Đối chiếu với mã các tin máy đã tự gửi cho khách này */
export type IsAutoMessage = (autoIds: readonly MsgId[]) => boolean;

export interface ChannelMessage {
  mine: boolean;
  at: number;
  isAuto: IsAutoMessage;
}

export interface OutgoingPart extends ReplyPart {
  /** Tên các nút khách bấm được, rỗng = không có nút */
  buttons: string[];
}

export interface IncomingDm {
  accountId: string;
  chatId: string;
  text: string;
  hasPhoto: boolean;
  at: number;
  /** Trả null là không được tự trả lời người này */
  describe(rule: AutoReplyRuleConfig): Promise<{ peerName: string; username: string | null } | null>;
  /** Giờ của tin liền trước tin này, null = chưa từng nhắn. Không chắc thì ném lỗi để khỏi chào nhầm */
  olderAt(): Promise<number | null>;
}

export interface AutoReplyChannel {
  /** Đứng đầu mỗi dòng nhật ký */
  tag: string;
  store: {
    loadSettings(): Partial<AutoReplySettingsDoc> | null;
    saveSettings(settings: AutoReplySettingsDoc): void;
    loadState(): Record<string, PeerAutoReplyState> | null;
    saveState(state: Record<string, PeerAutoReplyState>): void;
  };
  /** Tài khoản nào chưa được bật riêng thì coi như tắt */
  optIn?: boolean;
  /** Cho loại trừ khách theo tên hiển thị */
  excludeByName?: boolean;
  /** Số mã tin máy tự gửi cần nhớ cho mỗi khách */
  keepIds?: number;
  hasButtons?(accountId: string): boolean;
  /** Tin cũ hơn mức này thì thôi, tránh trả lời muộn sau khi mất mạng */
  maxAgeMs(accountId: string): number;
  /** Chỉ được nhắn trong khoảng này tính từ tin cuối của khách */
  replyWindowMs?(accountId: string): number | undefined;
  minDelaySec?(accountId: string): number;
  nick(accountId: string): string;
  isArchived(accountId: string, chatId: string): boolean;
  /** Mới nhất đứng đầu. Không hỏi được thì ném lỗi */
  recent(accountId: string, chatId: string, limit: number): Promise<ChannelMessage[]>;
  typing(accountId: string, chatId: string): Promise<void>;
  /** Báo mã từng tin qua onSent để không nhầm với tin chủ nick rep tay */
  send(
    accountId: string,
    chatId: string,
    part: OutgoingPart,
    onSent: (ids: MsgId[]) => void
  ): Promise<void>;
  pushTarget(
    accountId: string,
    chatId: string,
    key: string
  ): { conversationId: string; accountId: string; url?: string };
  /** Lỗi cho thấy tài khoản đang bị siết gửi tin */
  isBlocked(error: string): boolean;
}

export interface AutoReplySnapshot {
  settings: AutoReplySettingsDoc;
  trackedPeers: number;
  pendingCount: number;
  totalGreetingsSent: number;
  totalTimedSent: number;
  totalMenuSent: number;
  menuSupported: true;
  askSupported: true;
  followSupported: true;
  recentActivity: AutoReplyActivityItem[];
}

export interface PeerAutoReplyState {
  lastIncomingAt: number;
  lastOutgoingAt: number;
  lastGreetingSentAt: number;
  lastTimedSentAt: number;
  totalGreetingsSent: number;
  totalTimedSent: number;
  /** Lần cuối chủ nick tự tay nhắn cho khách này */
  lastManualAt?: number;
  /** Lần cuối khách chọn mục chuyển cho người thật */
  humanRequestedAt?: number;
  /** Lần cuối khách nhận hoặc bấm menu; số và từ khoá chỉ có tác dụng trong MENU_SESSION_MS */
  menuActiveAt?: number;
  /** Menu con khách đang đứng, bỏ trống là menu chính */
  menuId?: string;
  totalMenuSent?: number;
  /** Mã các tin máy vừa tự gửi, để không nhầm với tin chủ nick rep tay */
  autoMsgIds?: MsgId[];
  /** Khách đang chờ người thật; chủ nick rep là xoá */
  waiting?: WaitingCustomer;
  /** Lần cuối nick báo khách chờ kiểm tra */
  lastAskCheckAt?: number;
  /** Lần cuối đã trả lời từng bộ từ khoá, để khách nhắc lại tên món không bị gửi lặp */
  askSetAt?: Record<string, number>;
  peerName?: string;
  username?: string | null;
  /** Khách vừa cảm ơn hoặc từ chối: đừng hỏi lại */
  noFollow?: boolean;
  /** Đang đếm giờ hỏi lại; khách nhắn là xoá */
  follow?: FollowProgress;
  lastFollowAt?: number;
  /** Lúc gửi tin hỏi lại đầu tiên của đợt gần nhất */
  followSeqAt?: number;
  /** Tắt riêng cho khách này */
  off?: boolean;
  /** Các phần tắt riêng cho khách này, phần khác vẫn chạy */
  offParts?: ChatPart[];
  /** Nghỉ với khách này tới lúc nào */
  restUntil?: number;
  /** Lần cuối bật lại bằng tay, các lần nghỉ trước đó hết hiệu lực */
  resumedAt?: number;
}

/** Tự động trả lời đang thế nào với một khách */
export interface ChatAutoState {
  /** Nick đang bật */
  account: boolean;
  /** Khách này không bị tắt riêng */
  chat: boolean;
  /** Menu và câu hỏi hàng đang nghỉ tới lúc này, 0 = không nghỉ */
  pausedUntil: number;
  /** Cài đặt của nick làm khách này bị bỏ qua */
  skip: '' | 'excluded' | 'archived';
  /** Chủ nick cho máy nghỉ với khách này tới lúc nào, 0 = không nghỉ */
  restUntil: number;
  parts: ChatPartState[];
}

interface FollowProgress {
  since: number;
  step: number;
}

interface WaitingCustomer {
  since: number;
  /** Tên mục khách chọn, hoặc câu khách hỏi khi asked = true */
  title: string;
  asked?: boolean;
  peerName: string;
  alertsSent: number;
  lastAlertAt: number;
}

interface PendingAutoReplyJob {
  key: string;
  accountId: string;
  chatId: string;
  peerName: string;
  kind: AutoReplyKind;
  detail?: string;
  /** Khách chọn liền mấy mục thì gộp vào đây và gửi lần lượt */
  parts: ReplyPart[];
  choiceIds: string[];
  /** Nút bấm gắn vào tin cuối, chỉ có ở kênh gửi được nút */
  buttons: string[];
  cancelIfManualReply: boolean;
  cancelled: boolean;
  typingTimer: NodeJS.Timeout | null;
  sendTimer: NodeJS.Timeout;
}

interface CustomerQuestion {
  text: string;
  /** Câu trả lời mặc định, khi không khớp bộ từ khoá nào */
  answer?: AutoReplyAskAnswer;
  sets?: AutoReplyAskSet[];
  /** Đang ngoài giờ: trả lời khách nhưng không nhắc chủ nick */
  quiet?: boolean;
}

interface AutoReplyTarget {
  accountId: string;
  chatId: string;
  key: string;
  peerName: string;
  accountNick: string;
  rule: AutoReplyRuleConfig;
}

const FOLLOW_MAX_STEPS = 3;
const MENU_SESSION_MS = 24 * 3600_000;
const MULTI_PART_GAP_MS = 900;
const MAX_QUEUED_CHOICES = 9;
/** "Chờ chút mình kiểm tra" nói một lần là đủ, khách hỏi dồn cũng không lặp lại */
const ASK_REPEAT_GAP_MS = 30 * 60_000;
/** Chỉ hỏi lại người mới nhắn cho mình gần đây, và cách nhau đủ lâu để không thành spam */
const FOLLOW_RECENT_MS = 7 * 86_400_000;
const FOLLOW_REARM_MS = 3 * 86_400_000;
const FOLLOW_STALE_MS = 2 * 86_400_000;
const FOLLOW_GAP_MS = 60_000;
const FOLLOW_BLOCK_MS = 24 * 3600_000;
const WAIT_CHECK_MS = 15_000;
const WAIT_MAX_AGE_MS = 24 * 3600_000;
/** Khách (hoặc máy tự động phía khách) nhắn dồn quá mức này thì ngừng menu */
const MENU_LOOP_WINDOW_MS = 10 * 60_000;
const MENU_LOOP_MAX = 15;

const ASK_ANSWER_LABELS: Record<AutoReplyAskAnswer, string> = {
  check: 'báo chờ',
  yes: 'trả lời có',
  no: 'trả lời không',
};

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function createDefaultAutoReplyRule(): AutoReplyRuleConfig {
  return {
    enabled: false,
    useDefault: true,
    greetingEnabled: true,
    greetingForNew: true,
    greetingForReturning: true,
    returningDays: 14,
    greetingHtml: '',
    greetingAttachments: [],
    timedEnabled: false,
    timedStartTime: '22:00',
    timedEndTime: '07:00',
    timedDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    timedCooldownHours: 6,
    timedPriorityOverGreeting: true,
    timedHtml: '',
    timedAttachments: [],
    delayMinSec: 3,
    delayMaxSec: 6,
    simulateTyping: true,
    cancelIfManualReply: true,
    skipArchived: true,
    skipBots: true,
    skipOwnAccounts: true,
    excludedTargets: [],
    timezone: 'Asia/Ho_Chi_Minh',
    menuEnabled: false,
    menuIntro: DEFAULT_MENU_INTRO,
    menuAttachments: [],
    menuOptions: [],
    menuFooter: DEFAULT_MENU_FOOTER,
    menuPauseHours: 12,
    waitAlertEnabled: true,
    waitAlertMinutes: 10,
    waitAlertTimes: 3,
    askEnabled: false,
    askDefault: 'check',
    askReplies: { ...DEFAULT_ASK_REPLIES },
    askPhotos: true,
    askSets: [],
    followEnabled: false,
    followAfter: 'auto',
    followSteps: [{ delayMinutes: 180, html: DEFAULT_FOLLOW_HTML, attachments: [] }],
    followStartTime: '08:00',
    followEndTime: '21:00',
    followDailyMax: 30,
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.max(min, Math.min(max, Math.round(Number(value)) || fallback));
}

function normalizeHm(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value) ? value : fallback;
}

function normalizeFollowSteps(raw: unknown): AutoReplyFollowStep[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is Partial<AutoReplyFollowStep> => Boolean(s) && typeof s === 'object')
    .map((s) => ({
      delayMinutes: clampInt(s.delayMinutes, 10, 43_200, 180),
      html: typeof s.html === 'string' ? s.html : '',
      attachments: Array.isArray(s.attachments) ? s.attachments : [],
    }))
    .filter((s) => hasRuleContent(s.html, s.attachments))
    .slice(0, FOLLOW_MAX_STEPS);
}

function normalizeRule(raw?: Partial<AutoReplyRuleConfig> | null): AutoReplyRuleConfig {
  const base = createDefaultAutoReplyRule();
  if (!raw) return base;
  const delayMin = Math.max(0, Math.min(120, Number(raw.delayMinSec ?? base.delayMinSec)));
  const delayMax = Math.max(delayMin, Math.min(180, Number(raw.delayMaxSec ?? base.delayMaxSec)));
  const days =
    Array.isArray(raw.timedDaysOfWeek) && raw.timedDaysOfWeek.length > 0
      ? raw.timedDaysOfWeek.map(Number).filter((n) => n >= 0 && n <= 6)
      : base.timedDaysOfWeek;
  return {
    enabled: Boolean(raw.enabled),
    useDefault: raw.useDefault !== false,
    greetingEnabled: raw.greetingEnabled !== false,
    greetingForNew: raw.greetingForNew !== false,
    greetingForReturning: raw.greetingForReturning !== false,
    returningDays: Math.max(1, Math.min(365, Number(raw.returningDays ?? base.returningDays))),
    greetingHtml: typeof raw.greetingHtml === 'string' ? raw.greetingHtml : '',
    greetingAttachments: Array.isArray(raw.greetingAttachments) ? raw.greetingAttachments : [],
    timedEnabled: Boolean(raw.timedEnabled),
    timedStartTime:
      typeof raw.timedStartTime === 'string' && /^\d{2}:\d{2}$/.test(raw.timedStartTime)
        ? raw.timedStartTime
        : base.timedStartTime,
    timedEndTime:
      typeof raw.timedEndTime === 'string' && /^\d{2}:\d{2}$/.test(raw.timedEndTime)
        ? raw.timedEndTime
        : base.timedEndTime,
    timedDaysOfWeek: days.length > 0 ? days : base.timedDaysOfWeek,
    timedCooldownHours: Math.max(
      0.5,
      Math.min(168, Number(raw.timedCooldownHours ?? base.timedCooldownHours))
    ),
    timedPriorityOverGreeting: raw.timedPriorityOverGreeting !== false,
    timedHtml: typeof raw.timedHtml === 'string' ? raw.timedHtml : '',
    timedAttachments: Array.isArray(raw.timedAttachments) ? raw.timedAttachments : [],
    delayMinSec: delayMin,
    delayMaxSec: delayMax,
    simulateTyping: raw.simulateTyping !== false,
    cancelIfManualReply: raw.cancelIfManualReply !== false,
    skipArchived: raw.skipArchived !== false,
    skipBots: raw.skipBots !== false,
    skipOwnAccounts: raw.skipOwnAccounts !== false,
    excludedTargets: Array.isArray(raw.excludedTargets)
      ? raw.excludedTargets.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : [],
    timezone: typeof raw.timezone === 'string' && raw.timezone.trim() ? raw.timezone.trim() : base.timezone,
    menuEnabled: Boolean(raw.menuEnabled),
    menuIntro: typeof raw.menuIntro === 'string' ? raw.menuIntro : base.menuIntro,
    menuAttachments: Array.isArray(raw.menuAttachments) ? raw.menuAttachments : [],
    menuOptions: normalizeMenuOptions(raw.menuOptions),
    menuFooter: typeof raw.menuFooter === 'string' ? raw.menuFooter : base.menuFooter,
    menuPauseHours: Math.max(
      0.5,
      Math.min(168, Number(raw.menuPauseHours ?? base.menuPauseHours) || base.menuPauseHours)
    ),
    waitAlertEnabled: raw.waitAlertEnabled !== false,
    waitAlertMinutes: clampInt(raw.waitAlertMinutes, 1, 1440, base.waitAlertMinutes),
    waitAlertTimes: clampInt(raw.waitAlertTimes, 1, 10, base.waitAlertTimes),
    askEnabled: Boolean(raw.askEnabled),
    askDefault: raw.askDefault === 'yes' || raw.askDefault === 'no' ? raw.askDefault : 'check',
    askReplies: {
      check: String(raw.askReplies?.check || '').trim() || base.askReplies.check,
      yes: String(raw.askReplies?.yes || '').trim() || base.askReplies.yes,
      no: String(raw.askReplies?.no || '').trim() || base.askReplies.no,
    },
    askPhotos: raw.askPhotos !== false,
    askSets: normalizeAskSets(raw.askSets),
    followEnabled: Boolean(raw.followEnabled),
    followAfter: raw.followAfter === 'all' ? 'all' : 'auto',
    followSteps: normalizeFollowSteps(raw.followSteps ?? base.followSteps),
    followStartTime: normalizeHm(raw.followStartTime, base.followStartTime),
    followEndTime: normalizeHm(raw.followEndTime, base.followEndTime),
    followDailyMax: clampInt(raw.followDailyMax, 1, 200, base.followDailyMax),
  };
}

export function normalizeSettings(raw?: Partial<AutoReplySettingsDoc> | null): AutoReplySettingsDoc {
  const defaultRule = normalizeRule(raw?.defaultRule);
  defaultRule.useDefault = false;
  const byAccount: Record<string, AutoReplyRuleConfig> = {};
  if (raw?.byAccount && typeof raw.byAccount === 'object') {
    for (const [accId, rule] of Object.entries(raw.byAccount)) {
      byAccount[accId] = normalizeRule(rule);
    }
  }
  return {
    defaultRule,
    byAccount,
    updatedAt: Number(raw?.updatedAt || Date.now()),
  };
}

function parseHmToMinutes(hm: string): number {
  const [hStr, mStr] = hm.split(':');
  const h = Number(hStr) || 0;
  const m = Number(mStr) || 0;
  return Math.max(0, Math.min(23, h)) * 60 + Math.max(0, Math.min(59, m));
}

function isInsideScheduledWindow(rule: AutoReplyRuleConfig, nowDate = new Date()): boolean {
  const tz = rule.timezone || 'Asia/Ho_Chi_Minh';
  let todayDay = nowDate.getDay();
  let hour = nowDate.getHours();
  let minute = nowDate.getMinutes();

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(nowDate);
    for (const p of parts) {
      if (p.type === 'weekday' && p.value in WEEKDAY_MAP) todayDay = WEEKDAY_MAP[p.value];
      if (p.type === 'hour') hour = Number(p.value) % 24;
      if (p.type === 'minute') minute = Number(p.value);
    }
  } catch {
    // Fallback to system local time
  }

  const nowMin = hour * 60 + minute;
  const startMin = parseHmToMinutes(rule.timedStartTime);
  const endMin = parseHmToMinutes(rule.timedEndTime);
  const allowedDays = rule.timedDaysOfWeek || [0, 1, 2, 3, 4, 5, 6];

  if (startMin === endMin) {
    return allowedDays.includes(todayDay);
  }
  if (startMin < endMin) {
    // Same-day window (e.g. 11:30 -> 13:30)
    return allowedDays.includes(todayDay) && nowMin >= startMin && nowMin < endMin;
  }
  // Overnight window (e.g. 22:00 -> 07:00)
  const yesterdayDay = (todayDay + 6) % 7;
  return (
    (nowMin >= startMin && allowedDays.includes(todayDay)) ||
    (nowMin < endMin && allowedDays.includes(yesterdayDay))
  );
}

function escapeHtmlBasic(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function applyAutoReplyVariables(
  html: string,
  vars: { peerName: string; accountNick: string }
): string {
  const safePeer = escapeHtmlBasic(vars.peerName || 'bạn');
  const safeNick = escapeHtmlBasic(vars.accountNick || '');
  return html
    .replace(/\{name\}/gi, safePeer)
    .replace(/\{customer_name\}/gi, safePeer)
    .replace(/\{nick\}/gi, safeNick);
}

function hasRuleContent(html: string, attachments: unknown[]): boolean {
  const plain = html.replace(/<[^>]+>/g, '').trim();
  return plain.length > 0 || (Array.isArray(attachments) && attachments.length > 0);
}

function emptyPeerState(): PeerAutoReplyState {
  return {
    lastIncomingAt: 0,
    lastOutgoingAt: 0,
    lastGreetingSentAt: 0,
    lastTimedSentAt: 0,
    totalGreetingsSent: 0,
    totalTimedSent: 0,
  };
}

function isExcludedPeer(
  rule: AutoReplyRuleConfig,
  chatId: string,
  username: string | null | undefined,
  peerName = ''
): boolean {
  const excluded = new Set(rule.excludedTargets);
  return (
    excluded.has(chatId.toLowerCase()) ||
    Boolean(username && (excluded.has(username) || excluded.has(`@${username}`))) ||
    Boolean(peerName && excluded.has(peerName.trim().toLowerCase()))
  );
}

const resting = (st: PeerAutoReplyState | undefined): boolean => (st?.restUntil || 0) > Date.now();

function isMenuKind(kind: AutoReplyKind): boolean {
  return kind === 'menu' || kind === 'menu_human' || kind === 'ask';
}

/** Khách đang chờ mình trả lời, không phải mình chờ khách */
function leavesCustomerWaiting(job: PendingAutoReplyJob): boolean {
  return (
    job.kind === 'menu_human' ||
    job.kind === 'timed' ||
    job.choiceIds.some((id) => id.startsWith('ask:'))
  );
}

/** Menu nghỉ tới lúc nào vì chủ nick vừa rep hoặc khách xin gặp người thật, 0 = không nghỉ */
function menuPausedUntil(state: PeerAutoReplyState, rule: AutoReplyRuleConfig, now: number): number {
  const since = Math.max(state.lastManualAt || 0, state.humanRequestedAt || 0);
  const until = since + rule.menuPauseHours * 3600_000;
  return since > (state.resumedAt || 0) && until > now ? until : 0;
}
const isMenuPaused = (state: PeerAutoReplyState, rule: AutoReplyRuleConfig, now: number): boolean =>
  menuPausedUntil(state, rule, now) > 0;

function renderRootMenu(rule: AutoReplyRuleConfig): string {
  const intro = hasHtmlContent(rule.menuIntro) ? rule.menuIntro : '';
  return renderMenuList(rule.menuOptions, intro, true);
}

function buildChoiceParts(rule: AutoReplyRuleConfig, choice: MenuChoice): ReplyPart[] {
  if (choice.type === 'root') {
    return joinMenuParts('', [], renderRootMenu(rule), choice.withMedia ? rule.menuAttachments : []);
  }
  const { option } = choice;
  if (option.action === 'submenu') {
    const intro = hasHtmlContent(option.replyHtml) ? '' : `<b>${escapeHtmlBasic(option.title)}</b>`;
    return joinReplyParts(
      option.replyHtml,
      option.replyAttachments,
      renderMenuList(option.children, intro, false)
    );
  }
  const hasReply = hasRuleContent(option.replyHtml, option.replyAttachments);
  const footer =
    option.action === 'reply' && hasReply ? escapeHtmlBasic(rule.menuFooter.trim()) : '';
  return joinReplyParts(option.replyHtml, option.replyAttachments, footer);
}

/** Nút khách bấm được sau khi chọn: các mục con, hoặc nút quay lại menu */
function choiceButtons(rule: AutoReplyRuleConfig, choice: MenuChoice): string[] {
  if (choice.type === 'root') return menuButtons(rule.menuOptions, true);
  const { option } = choice;
  if (option.action === 'submenu') return menuButtons(option.children, false);
  return option.action === 'reply' ? [MENU_BUTTON] : [];
}

function describeQuestion(msg: IncomingDm): string {
  const text = msg.text.replace(/\s+/g, ' ').trim();
  const snippet = text.length > 80 ? `${text.slice(0, 77)}...` : text;
  return [msg.hasPhoto ? '[Hình ảnh]' : '', snippet].filter(Boolean).join(' ');
}

function readQuestion(rule: AutoReplyRuleConfig, msg: IncomingDm): CustomerQuestion | null {
  const kind = classifyQuestion(msg.text);
  if (!kind && !(msg.hasPhoto && rule.askPhotos)) return null;
  return {
    text: describeQuestion(msg),
    // Ảnh không kèm câu hỏi khác thì coi như hỏi còn món trong ảnh không
    answer: kind === 'other' ? 'check' : rule.askDefault,
  };
}

function renderParts(parts: ReplyPart[], target: AutoReplyTarget): ReplyPart[] {
  const vars = { peerName: target.peerName, accountNick: target.accountNick };
  return parts.map((p) => ({
    html: applyAutoReplyVariables(expandSpin(p.html, { html: true }), vars),
    attachments: [...p.attachments],
  }));
}

export type AutoReplyEngine = ReturnType<typeof createAutoReplyEngine>;

export function createAutoReplyEngine(channel: AutoReplyChannel) {
  const { tag } = channel;

  let currentSettings: AutoReplySettingsDoc = normalizeSettings();
  const peerStates = new Map<string, PeerAutoReplyState>();
  const pendingJobs = new Map<string, PendingAutoReplyJob>();
  /** Đang tự gửi: tạm giữ các tin gửi đi vừa thấy, gửi xong mới biết tin nào là rep tay */
  const autoSends = new Map<string, { active: number; held: IsAutoMessage[] }>();
  const menuReplyTimes = new Map<string, number[]>();
  const recentActivity: AutoReplyActivityItem[] = [];
  let stateSaveTimer: NodeJS.Timeout | null = null;
  /** Các khách đang chờ, để khỏi quét hết peerStates mỗi lượt */
  const waitingKeys = new Set<string>();
  let waitTimer: NodeJS.Timeout | null = null;
  const followKeys = new Set<string>();
  const lastFollowByAccount = new Map<string, number>();
  const followBlockedUntil = new Map<string, number>();
  let activityCounter = 0;
  let checkingFollows = false;
  let checkingWaiting = false;

  const isExcluded = (
    rule: AutoReplyRuleConfig,
    chatId: string,
    username: string | null | undefined,
    peerName: string | undefined
  ): boolean => isExcludedPeer(rule, chatId, username, channel.excludeByName ? peerName : '');

  function load(): void {
    try {
      const saved = channel.store.loadSettings();
      if (saved) currentSettings = normalizeSettings(saved);
    } catch {
      // Keep defaults if settings file is corrupted
    }

    try {
      const parsed = channel.store.loadState();
      if (parsed) {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === 'object') {
            peerStates.set(k, v);
            if (v.waiting) waitingKeys.add(k);
            if (v.follow) followKeys.add(k);
          }
        }
        startWaitTimer();
        console.log(
          `${tag} Đã nạp ${peerStates.size} trạng thái khách DM từ ổ cứng (0 lượt đọc Firestore).`
        );
      }
    } catch {
      // Ignore corrupted state cache
    }
  }

  function saveSettingsToDisk(): void {
    try {
      channel.store.saveSettings(currentSettings);
    } catch {
      // Ignore disk cache write errors
    }
  }

  function scheduleSaveStateToDisk(): void {
    if (stateSaveTimer) return;
    stateSaveTimer = setTimeout(() => {
      stateSaveTimer = null;
      try {
        channel.store.saveState(Object.fromEntries(peerStates.entries()));
      } catch {
        // Ignore disk write errors
      }
    }, 1500);
  }

  function applySettings(raw: Partial<AutoReplySettingsDoc>): AutoReplySettingsDoc {
    currentSettings = normalizeSettings(raw);
    saveSettingsToDisk();
    return currentSettings;
  }

  function stop(): void {
    if (waitTimer) clearInterval(waitTimer);
    waitTimer = null;
    for (const job of pendingJobs.values()) {
      job.cancelled = true;
      if (job.typingTimer) clearTimeout(job.typingTimer);
      clearTimeout(job.sendTimer);
    }
    pendingJobs.clear();
    if (stateSaveTimer) {
      clearTimeout(stateSaveTimer);
      stateSaveTimer = null;
      try {
        channel.store.saveState(Object.fromEntries(peerStates.entries()));
      } catch {
        // Ignore shutdown flush errors
      }
    }
  }

  function pushActivity(item: Omit<AutoReplyActivityItem, 'id' | 'createdAt'>): void {
    recentActivity.unshift({
      ...item,
      id: `ar_${Date.now()}_${++activityCounter}`,
      createdAt: Date.now(),
    });
    if (recentActivity.length > 60) {
      recentActivity.length = 60;
    }
  }

  function snapshot(): AutoReplySnapshot {
    let totalGreetingsSent = 0;
    let totalTimedSent = 0;
    let totalMenuSent = 0;
    for (const s of peerStates.values()) {
      totalGreetingsSent += s.totalGreetingsSent || 0;
      totalTimedSent += s.totalTimedSent || 0;
      totalMenuSent += s.totalMenuSent || 0;
    }
    return {
      settings: currentSettings,
      trackedPeers: peerStates.size,
      pendingCount: pendingJobs.size,
      totalGreetingsSent,
      totalTimedSent,
      totalMenuSent,
      menuSupported: true,
      askSupported: true,
      followSupported: true,
      recentActivity: recentActivity.slice(0, 30),
    };
  }

  function getEffectiveRuleForAccount(accountId: string): AutoReplyRuleConfig {
    const accRule = currentSettings.byAccount[accountId];
    if (!accRule) {
      // Kênh phải bật tay từng tài khoản thì mẫu chung không tự bật cho ai
      return channel.optIn
        ? { ...currentSettings.defaultRule, enabled: false }
        : currentSettings.defaultRule;
    }
    if (accRule.useDefault) {
      return {
        ...currentSettings.defaultRule,
        enabled: accRule.enabled,
        useDefault: true,
      };
    }
    return accRule;
  }

  /** Khách bị tắt riêng hoặc đang nghỉ thì coi như nick đang tắt, tắt phần nào thì bỏ phần đó */
  function ruleFor(accountId: string, key: string): AutoReplyRuleConfig {
    const rule = getEffectiveRuleForAccount(accountId);
    const st = peerStates.get(key);
    if (st?.off || resting(st)) return { ...rule, enabled: false };
    return withoutParts(rule, st?.offParts);
  }

  /** Bỏ tin đang chờ gửi */
  function dropPending(key: string): PendingAutoReplyJob | undefined {
    const job = pendingJobs.get(key);
    if (!job) return undefined;
    job.cancelled = true;
    if (job.typingTimer) clearTimeout(job.typingTimer);
    clearTimeout(job.sendTimer);
    pendingJobs.delete(key);
    return job;
  }

  /** Sửa thẳng trạng thái của khách trong RAM rồi hẹn ghi xuống ổ cứng */
  function updatePeerState(key: string, patch: Partial<PeerAutoReplyState>): PeerAutoReplyState {
    const next = { ...(peerStates.get(key) || emptyPeerState()), ...patch };
    peerStates.set(key, next);
    scheduleSaveStateToDisk();
    return next;
  }

  /**
   * Call whenever the user manually sends a DM (via SUPER SONAI Web, Phone, or Telegram Desktop).
   * Immediately cancels any pending delayed auto-reply for that peer so we never double-reply,
   * and pauses the menu for that customer.
   *
   * `isAuto` is given when the channel echoes an outgoing message; it may be one of our own auto-replies.
   */
  function manual(accountId: string, chatId: string, isAuto?: IsAutoMessage): void {
    const key = `${accountId}__${chatId}`;
    const now = Date.now();

    if (isAuto) {
      if (isAuto(peerStates.get(key)?.autoMsgIds || [])) return;
      const sending = autoSends.get(key);
      if (sending) {
        sending.held.push(isAuto);
        return;
      }
    }

    updatePeerState(key, { lastOutgoingAt: now, lastManualAt: now });
    clearWaiting(key);
    clearFollow(key);
    if (getEffectiveRuleForAccount(accountId).followAfter === 'all') armFollow(accountId, key);

    const pending = pendingJobs.get(key);
    if (pending && (pending.cancelIfManualReply || isMenuKind(pending.kind) || pending.kind === 'follow')) {
      dropPending(key);

      const accountNick = channel.nick(accountId);
      pushActivity({
        accountId,
        accountNick,
        chatId,
        peerName: pending.peerName,
        kind: pending.kind,
        detail: pending.detail,
        status: 'cancelled_manual',
      });
      console.log(
        `${tag}[${accountNick}] Đã huỷ tự động trả lời cho "${pending.peerName}" vì bạn vừa rep tay.`
      );
    }
  }

  function startWaitTimer(): void {
    if (waitTimer || waitingKeys.size + followKeys.size === 0) return;
    waitTimer = setInterval(() => {
      void checkWaitingCustomers();
      void checkFollowUps();
    }, WAIT_CHECK_MS);
  }

  function stopWaitTimerIfIdle(): void {
    if (waitTimer && waitingKeys.size + followKeys.size === 0) {
      clearInterval(waitTimer);
      waitTimer = null;
    }
  }

  function clearWaiting(key: string): void {
    if (!waitingKeys.delete(key)) return;
    updatePeerState(key, { waiting: undefined });
    stopWaitTimerIfIdle();
  }

  function clearFollow(key: string): void {
    if (!followKeys.delete(key)) return;
    updatePeerState(key, { follow: undefined });
    stopWaitTimerIfIdle();
  }

  /** Mình vừa nhắn xong và đang tới lượt khách: bắt đầu đếm giờ */
  function armFollow(accountId: string, key: string): void {
    const rule = ruleFor(accountId, key);
    const state = peerStates.get(key);
    const now = Date.now();
    if (
      !state ||
      !rule.enabled ||
      !rule.followEnabled ||
      rule.followSteps.length === 0 ||
      state.noFollow ||
      state.waiting ||
      now - (state.lastIncomingAt || 0) > FOLLOW_RECENT_MS ||
      now - (state.followSeqAt || 0) < FOLLOW_REARM_MS
    ) {
      return;
    }
    updatePeerState(key, { follow: { since: now, step: 0 } });
    followKeys.add(key);
    startWaitTimer();
  }

  function countRecentFollows(accountId: string, now: number): number {
    let n = 0;
    for (const [key, s] of peerStates) {
      if (key.startsWith(`${accountId}__`) && now - (s.lastFollowAt || 0) < 24 * 3600_000) n++;
    }
    return n;
  }

  /** Khách im lặng quá thời gian đã đặt thì nhắn hỏi lại */
  async function checkFollowUps(): Promise<void> {
    if (checkingFollows) return;
    checkingFollows = true;
    try {
      for (const key of [...followKeys]) {
        const state = peerStates.get(key);
        const follow = state?.follow;
        const splitAt = key.indexOf('__');
        const accountId = key.slice(0, splitAt);
        const chatId = key.slice(splitAt + 2);
        const rule = ruleFor(accountId, key);
        const step = follow && rule.followSteps[follow.step];
        const now = Date.now();

        if (!state || !follow || !step || !rule.enabled || !rule.followEnabled || state.waiting) {
          clearFollow(key);
          continue;
        }
        const dueAt = follow.since + step.delayMinutes * 60_000;
        if (now < dueAt || pendingJobs.has(key)) continue;
        if (
          now - dueAt > FOLLOW_STALE_MS ||
          isExcluded(rule, chatId, state.username, state.peerName) ||
          now - state.lastIncomingAt > (channel.replyWindowMs?.(accountId) ?? Infinity) ||
          (rule.skipArchived && channel.isArchived(accountId, chatId))
        ) {
          clearFollow(key);
          continue;
        }
        const inHours = isInsideScheduledWindow(
          {
            ...rule,
            timedStartTime: rule.followStartTime,
            timedEndTime: rule.followEndTime,
            timedDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          },
          new Date(now)
        );
        if (
          !inHours ||
          now < (followBlockedUntil.get(accountId) || 0) ||
          now - (lastFollowByAccount.get(accountId) || 0) < FOLLOW_GAP_MS ||
          countRecentFollows(accountId, now) >= rule.followDailyMax
        ) {
          continue;
        }

        // Hỏi lại xem tin cuối có đúng là của mình không, phòng khi worker lỡ mất tin khách
        let last: ChannelMessage | undefined;
        try {
          last = (await channel.recent(accountId, chatId, 1))[0];
        } catch {
          continue; // Không chắc thì chưa gửi, lượt sau kiểm tra lại
        }
        if (peerStates.get(key)?.follow !== follow || pendingJobs.has(key)) continue;
        const lastIsAuto = last?.mine && last.isAuto(state.autoMsgIds || []);
        if (!last?.mine || (rule.followAfter === 'auto' && !lastIsAuto)) {
          clearFollow(key);
          continue;
        }

        lastFollowByAccount.set(accountId, now);
        scheduleAutoReply(
          {
            accountId,
            chatId,
            key,
            peerName: state.peerName || 'bạn',
            accountNick: channel.nick(accountId),
            rule,
          },
          {
            kind: 'follow',
            detail: `lần ${follow.step + 1}/${rule.followSteps.length}`,
            parts: [{ html: step.html, attachments: step.attachments }],
            choiceIds: [],
          }
        );
      }
    } finally {
      checkingFollows = false;
    }
  }

  function finishFollowStep(accountId: string, key: string, sentAt: number): void {
    const state = peerStates.get(key);
    const follow = state?.follow;
    updatePeerState(key, {
      lastFollowAt: sentAt,
      ...(!follow || follow.step === 0 ? { followSeqAt: sentAt } : {}),
    });
    if (!follow) return; // Khách vừa nhắn trong lúc đang gửi
    const nextStep = follow.step + 1;
    if (nextStep < getEffectiveRuleForAccount(accountId).followSteps.length) {
      updatePeerState(key, { follow: { since: sentAt, step: nextStep } });
    } else {
      clearFollow(key);
    }
  }

  /** Hỏi lại kênh chat: chủ nick có thể đã rep lúc worker mất mạng nên không thấy tin gửi đi */
  async function hasReplied(
    accountId: string,
    chatId: string,
    state: PeerAutoReplyState,
    since: number
  ): Promise<boolean> {
    try {
      const recent = await channel.recent(accountId, chatId, 10);
      return recent.some((m) => m.mine && m.at > since && !m.isAuto(state.autoMsgIds || []));
    } catch {
      return false; // Không hỏi được thì thà nhắc dư còn hơn bỏ sót khách
    }
  }

  /** Nhắc lại chủ nick khi khách chọn gặp người thật mà quá số phút đã đặt chưa ai rep */
  async function checkWaitingCustomers(): Promise<void> {
    if (checkingWaiting) return;
    checkingWaiting = true;
    try {
      for (const key of [...waitingKeys]) {
        const state = peerStates.get(key);
        const waiting = state?.waiting;
        const splitAt = key.indexOf('__');
        const accountId = key.slice(0, splitAt);
        const chatId = key.slice(splitAt + 2);
        const rule = ruleFor(accountId, key);
        const now = Date.now();

        if (
          !state ||
          !waiting ||
          !rule.enabled ||
          !(rule.menuEnabled || rule.askEnabled) ||
          !rule.waitAlertEnabled ||
          waiting.alertsSent >= rule.waitAlertTimes ||
          now - waiting.since > WAIT_MAX_AGE_MS
        ) {
          clearWaiting(key);
          continue;
        }
        if (now - Math.max(waiting.since, waiting.lastAlertAt) < rule.waitAlertMinutes * 60_000) {
          continue;
        }

        const replied = await hasReplied(accountId, chatId, state, waiting.since);
        // Trong lúc hỏi, chủ nick có thể vừa rep hoặc khách vừa chọn lại
        if (peerStates.get(key)?.waiting !== waiting) continue;
        if (replied) {
          manual(accountId, chatId);
          continue;
        }

        const accountNick = channel.nick(accountId);
        const nth = waiting.alertsSent + 1;
        updatePeerState(key, { waiting: { ...waiting, alertsSent: nth, lastAlertAt: now } });
        const minutes = Math.max(1, Math.floor((now - waiting.since) / 60_000));
        const waited =
          minutes < 60
            ? `${minutes} phút`
            : `${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ''}`;
        void dispatchPushNotification({
          title: `[${accountNick}] ${waiting.peerName} chờ ${waited} chưa ai rep`,
          body: `${waiting.asked ? 'Khách hỏi' : 'Khách đã chọn'} "${waiting.title}". Nhắc lần ${nth}/${rule.waitAlertTimes}.`,
          fcmTag: `${key}_wait_${waiting.since}_${nth}`,
          ...channel.pushTarget(accountId, chatId, key),
          accountNick,
        }).catch((err) => console.warn(`${tag} Lỗi nhắc khách chờ:`, (err as Error).message));
        pushActivity({
          accountId,
          accountNick,
          chatId,
          peerName: waiting.peerName,
          kind: 'wait_alert',
          detail: `${waiting.title}, chờ ${waited}`,
          status: 'sent',
        });
      }
    } finally {
      checkingWaiting = false;
    }
  }

  function beginAutoSend(key: string): void {
    const cur = autoSends.get(key);
    if (cur) cur.active += 1;
    else autoSends.set(key, { active: 1, held: [] });
  }

  function endAutoSend(accountId: string, chatId: string, sentOk: boolean): void {
    const key = `${accountId}__${chatId}`;
    const cur = autoSends.get(key);
    if (!cur) return;
    cur.active -= 1;
    if (cur.active > 0) return;
    autoSends.delete(key);
    // Gửi lỗi giữa chừng thì không biết chắc tin nào của máy, nên không coi là rep tay
    if (!sentOk) return;
    for (const isAuto of cur.held) manual(accountId, chatId, isAuto);
  }

  function isMenuLooping(key: string, now: number): boolean {
    const recent = (menuReplyTimes.get(key) || []).filter((t) => now - t < MENU_LOOP_WINDOW_MS);
    recent.push(now);
    menuReplyTimes.set(key, recent);
    return recent.length > MENU_LOOP_MAX;
  }

  /** Mỗi tin khách nhắn riêng đều đi qua đây */
  async function incoming(msg: IncomingDm): Promise<void> {
    const { accountId, chatId, text } = msg;
    const key = `${accountId}__${chatId}`;
    const now = Date.now();

    // Khách nhắn lại rồi thì thôi hỏi, kể cả khi tin hỏi đang chờ gửi
    clearFollow(key);
    if (pendingJobs.get(key)?.kind === 'follow') dropPending(key);

    // Ignore very old catch-up messages on reconnect
    if (now - msg.at > channel.maxAgeMs(accountId)) return;

    const rule = ruleFor(accountId, key);
    if (!rule.enabled) {
      // Still track lastIncomingAt silently so returning-customer math stays accurate when enabled later
      const st = peerStates.get(key);
      if (st) {
        st.lastIncomingAt = now;
        scheduleSaveStateToDisk();
      }
      return;
    }

    // 1. Hard safety filters
    const who = await msg.describe(rule);
    if (!who) return;
    const { peerName, username } = who;
    if (isExcluded(rule, chatId, username, peerName)) return;
    const accountNick = channel.nick(accountId);

    // Snapshot previous state BEFORE updating lastIncomingAt
    const prevState: PeerAutoReplyState = { ...(peerStates.get(key) || emptyPeerState()) };

    // Update incoming timestamp immediately
    updatePeerState(key, {
      lastIncomingAt: now,
      peerName,
      username,
      noFollow: isClosingMessage(text),
    });

    // 2. Menu: khách nhắn số/từ khoá của một mục thì trả lời đúng mục đó, ưu tiên hơn tin theo giờ
    const paused = isMenuPaused(prevState, rule, now);
    const menuReady = rule.menuEnabled && rule.menuOptions.length > 0 && !paused;
    const hasButtons = Boolean(channel.hasButtons?.(accountId));
    const choice = menuReady
      ? resolveMenuChoice({
          options: rule.menuOptions,
          currentMenuId: prevState.menuId,
          sessionActive: now - (prevState.menuActiveAt || 0) < MENU_SESSION_MS,
          text,
          buttons: hasButtons,
        })
      : null;
    const target = { accountId, chatId, key, peerName, accountNick, rule };

    // Bộ từ khoá riêng cụ thể hơn từ khoá của menu nên được ưu tiên; chỉ nhắn số thì vẫn là chọn menu
    const sets =
      rule.askEnabled && !paused && !isMenuNumber(text)
        ? matchAskSets(rule.askSets, text).filter(
            (s) => now - (prevState.askSetAt?.[s.id] || 0) >= ASK_REPEAT_GAP_MS
          )
        : [];

    if (choice?.type === 'option' && (sets.length === 0 || choice.button)) {
      handleMenuChoice(target, choice);
      return;
    }

    const timedHasContent = hasRuleContent(rule.timedHtml, rule.timedAttachments);
    const inTimedWindow =
      rule.timedEnabled && timedHasContent && isInsideScheduledWindow(rule, new Date(now));

    // Khách hỏi hàng/hỏi giá/gửi ảnh món. Trong khung giờ nghỉ thì để tin theo giờ trả lời,
    // tránh hẹn "báo lại ngay" lúc nửa đêm. Bộ từ khoá là thông tin có sẵn nên giờ nào cũng trả lời
    const question =
      sets.length > 0
        ? { text: describeQuestion(msg), sets, quiet: inTimedWindow }
        : rule.askEnabled && !paused && !inTimedWindow && !choice
          ? readQuestion(rule, msg)
          : null;

    // Burst coalescing: if an auto-reply is already queued for this peer, don't double-schedule!
    if (pendingJobs.has(key)) {
      if (question) handleQuestion(target, question);
      return;
    }

    // 3. Evaluate Scheduled Time-Window Auto-Reply
    const timedCooldownMs = rule.timedCooldownHours * 3600_000;
    const shouldSendTimed =
      inTimedWindow && now - (prevState.lastTimedSentAt || 0) >= timedCooldownMs;

    // 4. Evaluate Greeting Message (New customer vs Returning customer after X days)
    let greetingKind: 'greeting_new' | 'greeting_returning' | null = null;
    const greetingHasContent = hasRuleContent(rule.greetingHtml, rule.greetingAttachments);
    const greetingReady = rule.greetingEnabled && greetingHasContent;
    // Tắt tin chào mà vẫn bật menu thì menu được gửi cho cả khách mới lẫn khách cũ quay lại
    const greetForNew = rule.greetingEnabled ? rule.greetingForNew : menuReady;
    const greetForReturning = rule.greetingEnabled ? rule.greetingForReturning : menuReady;
    const returningMs = rule.returningDays * 86_400_000;

    if (
      (greetingReady || menuReady) &&
      (greetForNew || greetForReturning) &&
      !(shouldSendTimed && rule.timedPriorityOverGreeting)
    ) {
      // Respect returning-days cooldown so we never re-greet the same customer twice in the same window
      const greetedRecently =
        prevState.lastGreetingSentAt > 0 && now - prevState.lastGreetingSentAt < returningMs;

      if (!greetedRecently) {
        const lastInteractionAt = Math.max(
          prevState.lastIncomingAt || 0,
          prevState.lastOutgoingAt || 0
        );

        if (lastInteractionAt === 0) {
          // First time Worker sees this DM — check the real chat history to avoid false positives on active chats!
          try {
            const olderAt = await msg.olderAt();
            if (olderAt === null) {
              if (greetForNew) {
                greetingKind = 'greeting_new';
              }
            } else {
              if (greetForReturning && now - olderAt >= returningMs) {
                greetingKind = 'greeting_returning';
              }
            }
          } catch {
            // If history lookup fails transiently, fail safe (skip rather than falsely spam)
          }
        } else {
          if (greetForReturning && now - lastInteractionAt >= returningMs) {
            greetingKind = 'greeting_returning';
          }
        }
      }
    }

    // 5. Decide final action (priority rule)
    const useTimed = shouldSendTimed && (!greetingKind || rule.timedPriorityOverGreeting);
    if (!useTimed && !greetingKind) {
      // Khách nhắn "menu" hoặc "0" để xem lại
      if (question) handleQuestion(target, question);
      else if (choice?.type === 'root') handleMenuChoice(target, choice);
      return;
    }
    // A menu reply may have been queued while we were reading the chat history above
    if (pendingJobs.has(key)) {
      if (question) handleQuestion(target, question);
      return;
    }

    const sendGreetingBody = !useTimed && greetingReady;
    const parts = joinMenuParts(
      useTimed ? rule.timedHtml : sendGreetingBody ? rule.greetingHtml : '',
      useTimed ? rule.timedAttachments : sendGreetingBody ? rule.greetingAttachments : [],
      menuReady ? renderRootMenu(rule) : '',
      rule.menuAttachments
    );
    if (menuReady) updatePeerState(key, { menuActiveAt: now, menuId: '' });
    scheduleAutoReply(target, {
      kind: useTimed ? 'timed' : greetingKind!,
      parts,
      choiceIds: [],
      buttons: menuReady ? menuButtons(rule.menuOptions, true) : [],
    });
    // Khách mới hỏi hàng ngay câu đầu: chào xong trả lời luôn câu hỏi
    if (question) handleQuestion(target, question);
  }

  function handleQuestion(target: AutoReplyTarget, question: CustomerQuestion): void {
    const { key, rule, peerName } = target;
    const now = Date.now();
    const state = peerStates.get(key) || emptyPeerState();

    // Khách hỏi thêm khi đang chờ thì giữ nguyên mốc chờ, chỉ đổi sang câu mới nhất
    const sets = question.sets || [];
    const needsHuman = !question.quiet && (sets.length === 0 || sets.some((s) => s.handoff));
    if (rule.waitAlertEnabled && needsHuman) {
      const base = state.waiting || { since: now, alertsSent: 0, lastAlertAt: 0 };
      updatePeerState(key, { waiting: { ...base, title: question.text, asked: true, peerName } });
      waitingKeys.add(key);
      startWaitTimer();
    }

    if (sets.length > 0) {
      replyWithSets(target, question, sets);
      return;
    }

    const answer = question.answer || 'check';
    if (answer === 'check' && now - (state.lastAskCheckAt || 0) < ASK_REPEAT_GAP_MS) return;

    const choiceId = `ask:${answer}`;
    const pending = pendingJobs.get(key);
    if (pending?.choiceIds.includes(choiceId)) return;
    if (isMenuLooping(key, now)) {
      updatePeerState(key, { humanRequestedAt: now });
      return;
    }
    if (answer === 'check') updatePeerState(key, { lastAskCheckAt: now });

    const parts: ReplyPart[] = [
      { html: escapeHtmlBasic(rule.askReplies[answer]), attachments: [] },
    ];
    const detail = `${question.text} (${ASK_ANSWER_LABELS[answer]})`;
    queueAskReply(target, { detail, parts, choiceIds: [choiceId] });
  }

  /** Gộp vào tin đang chờ gửi nếu có, không thì hẹn gửi mới */
  function queueAskReply(
    target: AutoReplyTarget,
    plan: { detail: string; parts: ReplyPart[]; choiceIds: string[] }
  ): void {
    const pending = pendingJobs.get(target.key);
    if (!pending) {
      scheduleAutoReply(target, { kind: 'ask', ...plan });
      return;
    }
    pending.parts.push(...renderParts(plan.parts, target));
    pending.choiceIds.push(...plan.choiceIds);
    pending.detail = [pending.detail, plan.detail].filter(Boolean).join(', ');
  }

  function replyWithSets(
    target: AutoReplyTarget,
    question: CustomerQuestion,
    sets: AutoReplyAskSet[]
  ): void {
    const { key } = target;
    const now = Date.now();
    if (isMenuLooping(key, now)) {
      updatePeerState(key, { humanRequestedAt: now });
      return;
    }
    const recent = Object.entries(peerStates.get(key)?.askSetAt || {}).filter(
      ([, at]) => now - at < ASK_REPEAT_GAP_MS
    );
    const fresh = sets.filter((s) => !recent.some(([id]) => id === s.id));
    if (fresh.length === 0) return;
    updatePeerState(key, {
      askSetAt: Object.fromEntries([...recent, ...fresh.map((s) => [s.id, now] as const)]),
    });
    queueAskReply(target, {
      detail: `${question.text} (${fresh.map((s) => s.name || s.keywords[0]).join(', ')})`,
      parts: fresh.map((s) => ({ html: s.replyHtml, attachments: s.replyAttachments })),
      // "ask:" nghĩa là khách còn chờ mình, nên không đếm giờ hỏi lại khách
      choiceIds: fresh.map((s) => (s.handoff ? `ask:set:${s.id}` : `set:${s.id}`)),
    });
  }

  function handleMenuChoice(target: AutoReplyTarget, choice: MenuChoice): void {
    const { key, rule, accountId, accountNick, chatId, peerName } = target;
    const now = Date.now();
    const option: AutoReplyMenuOption | null = choice.type === 'option' ? choice.option : null;
    const choiceId = option?.id || 'root';

    const pending = pendingJobs.get(key);
    if (pending) {
      // Tin chào đang chờ gửi đã kèm menu rồi; mục vừa chọn xong thì không gửi lặp
      if (!isMenuKind(pending.kind) || pending.choiceIds.includes(choiceId)) return;
      if (pending.choiceIds.length >= MAX_QUEUED_CHOICES) return;
    }

    if (isMenuLooping(key, now)) {
      updatePeerState(key, { humanRequestedAt: now });
      console.warn(
        `${tag}[${accountNick}] "${peerName}" nhắn quá dồn, tạm dừng menu ${rule.menuPauseHours} giờ.`
      );
      return;
    }

    const isHuman = option?.action === 'human';
    updatePeerState(key, {
      menuActiveAt: now,
      ...(choice.type === 'root' ? { menuId: '' } : {}),
      ...(option?.action === 'submenu' ? { menuId: option.id } : {}),
      ...(isHuman ? { humanRequestedAt: now, menuId: '' } : {}),
    });

    if (isHuman) {
      if (rule.waitAlertEnabled) {
        const title = option!.title;
        updatePeerState(key, {
          waiting: { since: now, title, peerName, alertsSent: 0, lastAlertAt: 0 },
        });
        waitingKeys.add(key);
        startWaitTimer();
      }
      void dispatchPushNotification({
        title: `[${accountNick}] ${peerName} cần gặp người thật`,
        body: `Khách chọn "${option!.title}". Menu tự động nghỉ ${rule.menuPauseHours} giờ với khách này.`,
        fcmTag: `${key}_human`,
        ...channel.pushTarget(accountId, chatId, key),
        accountNick,
      }).catch((err) => console.warn(`${tag} Lỗi báo khách cần gặp người thật:`, (err as Error).message));
    }

    const kind: AutoReplyKind = isHuman ? 'menu_human' : 'menu';
    const detail = option?.title || 'Menu chính';
    const parts = buildChoiceParts(rule, choice);
    const buttons = choiceButtons(rule, choice);

    if (pending) {
      pending.parts.push(...renderParts(parts, target));
      pending.choiceIds.push(choiceId);
      // Đã xin gặp người thật thì bỏ nút, menu nghỉ rồi bấm cũng không ai trả lời
      if (isHuman || buttons.length > 0) pending.buttons = buttons;
      pending.detail = [pending.detail, detail].filter(Boolean).join(', ');
      if (isHuman) pending.kind = kind;
      return;
    }
    if (parts.length === 0) {
      // Mục chuyển người thật có thể để trống lời nhắn: vẫn dừng menu và báo chủ nick
      if (isHuman) {
        pushActivity({ accountId, accountNick, chatId, peerName, kind, detail, status: 'sent' });
      }
      return;
    }
    scheduleAutoReply(target, { kind, detail, parts, choiceIds: [choiceId], buttons });
  }

  function scheduleAutoReply(
    target: AutoReplyTarget,
    plan: {
      kind: AutoReplyKind;
      detail?: string;
      parts: ReplyPart[];
      choiceIds: string[];
      buttons?: string[];
    }
  ): void {
    const { accountId, chatId, key, peerName, accountNick, rule } = target;

    // 6. Schedule human-like random delay (default 3–6s) + Typing simulation
    const floor = channel.minDelaySec?.(accountId) || 0;
    const minMs = Math.round(Math.max(rule.delayMinSec, floor) * 1000);
    const maxMs = Math.round(Math.max(rule.delayMaxSec, floor && floor + 4) * 1000);
    const delayMs =
      maxMs > minMs ? minMs + Math.floor(Math.random() * (maxMs - minMs + 1)) : minMs;

    const job: PendingAutoReplyJob = {
      key,
      accountId,
      chatId,
      peerName,
      kind: plan.kind,
      detail: plan.detail,
      parts: renderParts(plan.parts, target),
      choiceIds: plan.choiceIds,
      buttons: plan.buttons || [],
      cancelIfManualReply: rule.cancelIfManualReply,
      cancelled: false,
      typingTimer: null,
      sendTimer: null as unknown as NodeJS.Timeout,
    };

    if (rule.simulateTyping && delayMs >= 1200) {
      const typingStartMs = Math.max(400, Math.floor(delayMs * 0.35));
      job.typingTimer = setTimeout(async () => {
        if (job.cancelled) return;
        try {
          await channel.typing(accountId, chatId);
        } catch {
          // Ignore typing indicator errors
        }
      }, typingStartMs);
    }

    job.sendTimer = setTimeout(() => {
      void sendAutoReplyJob(job, accountNick, delayMs);
    }, delayMs);

    pendingJobs.set(key, job);
  }

  async function sendAutoReplyJob(
    job: PendingAutoReplyJob,
    accountNick: string,
    delayMs: number
  ): Promise<void> {
    const { key, accountId, chatId, peerName } = job;
    pendingJobs.delete(key);
    if (job.typingTimer) clearTimeout(job.typingTimer);
    if (job.cancelled) return;

    const { kind, detail } = job;
    const startedAt = Date.now();
    let sentOk = false;

    // Protect our own outgoing echo from being mistaken for a manual reply
    beginAutoSend(key);
    try {
      for (let i = 0; i < job.parts.length; i++) {
        if (i > 0) {
          await new Promise((resolve) => setTimeout(resolve, MULTI_PART_GAP_MS));
          // Chủ nick vừa rep tay hoặc vừa tắt giữa hai tin thì thôi phần còn lại
          const st = peerStates.get(key);
          if (st?.off || resting(st) || (st?.lastManualAt || 0) >= startedAt) break;
        }
        const isLast = i === job.parts.length - 1;
        const buttons = isLast && channel.hasButtons?.(accountId) ? job.buttons : [];
        await sendingAs('reply', () =>
          channel.send(accountId, chatId, { ...job.parts[i], buttons }, (ids) => {
            const known = peerStates.get(key)?.autoMsgIds || [];
            updatePeerState(key, { autoMsgIds: [...known, ...ids].slice(-(channel.keepIds || 30)) });
          })
        );
      }
      sentOk = true;

      const st = peerStates.get(key) || emptyPeerState();
      const sentAt = Date.now();
      updatePeerState(key, {
        lastOutgoingAt: sentAt,
        ...(kind === 'timed'
          ? { lastTimedSentAt: sentAt, totalTimedSent: (st.totalTimedSent || 0) + 1 }
          : isMenuKind(kind)
            ? { totalMenuSent: (st.totalMenuSent || 0) + 1 }
            : kind === 'follow'
              ? {}
            : { lastGreetingSentAt: sentAt, totalGreetingsSent: (st.totalGreetingsSent || 0) + 1 }),
      });

      if (kind === 'follow') finishFollowStep(accountId, key, sentAt);
      else if (!leavesCustomerWaiting(job) && (st.lastIncomingAt || 0) <= startedAt) {
        armFollow(accountId, key);
      }

      pushActivity({ accountId, accountNick, chatId, peerName, kind, detail, status: 'sent' });
      console.log(
        `${tag}[${accountNick}] ✅ Đã tự động gửi (${kind}) tới "${peerName}" sau ${(delayMs / 1000).toFixed(1)}s.`
      );
    } catch (err) {
      const errMsg = (err as Error).message || 'Lỗi gửi tin tự động';
      if (kind === 'follow') {
        clearFollow(key);
        // Đang bị siết: nghỉ hỏi lại 24 giờ cho mọi khách của nick
        if (channel.isBlocked(errMsg)) {
          followBlockedUntil.set(accountId, Date.now() + FOLLOW_BLOCK_MS);
        }
      }
      pushActivity({
        accountId,
        accountNick,
        chatId,
        peerName,
        kind,
        detail,
        status: 'failed',
        error: errMsg,
      });
      console.warn(`${tag}[${accountNick}] ❌ Lỗi gửi tới "${peerName}":`, errMsg);
    } finally {
      endAutoSend(accountId, chatId, sentOk);
    }
  }

  /**
   * Bot đơn hàng xin trả lời thay cho tin này. Áp dụng y các điều kiện chặn của tự động trả lời;
   * được phép thì dọn các tin đang chờ gửi để khách không nhận hai câu cùng lúc.
   */
  async function takeOver(msg: IncomingDm, starting: boolean): Promise<{ peerName: string } | null> {
    const { accountId, chatId, text } = msg;
    const key = `${accountId}__${chatId}`;
    const now = Date.now();
    if (now - msg.at > channel.maxAgeMs(accountId)) return null;
    const rule = ruleFor(accountId, key);
    if (!rule.enabled) return null;
    const who = await msg.describe(rule);
    if (!who || isExcluded(rule, chatId, who.username, who.peerName)) return null;
    if (isMenuPaused(peerStates.get(key) || emptyPeerState(), rule, now)) return null;
    if (starting) {
      // Bộ từ khoá riêng và tin theo giờ là câu trả lời đã soạn sẵn nên được ưu tiên
      if (classifyQuestion(text) !== 'stock') return null;
      if (rule.askEnabled && matchAskSets(rule.askSets, text).length > 0) return null;
      if (rule.timedEnabled && isInsideScheduledWindow(rule, new Date(now))) return null;
    }

    clearFollow(key);
    clearWaiting(key);
    dropPending(key);
    updatePeerState(key, {
      lastIncomingAt: now,
      lastOutgoingAt: now,
      peerName: who.peerName,
      username: who.username,
    });
    return { peerName: who.peerName };
  }

  /** Lần cuối chủ nick tự nhắn cho khách này mà lúc đó máy không thấy, để menu không chen vào */
  function noteManualAt(accountId: string, chatId: string, at: number): void {
    const key = `${accountId}__${chatId}`;
    if (at > (peerStates.get(key)?.lastManualAt || 0)) updatePeerState(key, { lastManualAt: at });
  }

  function chatState(accountId: string, chatId: string): ChatAutoState {
    const rule = getEffectiveRuleForAccount(accountId);
    const st = peerStates.get(`${accountId}__${chatId}`) || emptyPeerState();
    const now = Date.now();
    const on = withoutParts(rule, st.offParts);
    return {
      account: rule.enabled,
      chat: !st.off,
      pausedUntil: on.menuEnabled || on.askEnabled ? menuPausedUntil(st, rule, now) : 0,
      restUntil: resting(st) ? st.restUntil! : 0,
      parts: chatParts(rule, st.offParts),
      skip: isExcluded(rule, chatId, st.username, st.peerName)
        ? 'excluded'
        : rule.skipArchived && channel.isArchived(accountId, chatId)
          ? 'archived'
          : '',
    };
  }

  /** Bật, tắt cho riêng một khách. Bật lại thì menu cũng hết nghỉ. */
  function setChat(accountId: string, chatId: string, on: boolean): void {
    const key = `${accountId}__${chatId}`;
    if (on) {
      updatePeerState(key, { off: undefined, resumedAt: Date.now() });
      return;
    }
    updatePeerState(key, { off: true });
    dropPending(key);
    clearWaiting(key);
    clearFollow(key);
  }

  /** Bật, tắt một phần cho riêng một khách */
  function setChatPart(accountId: string, chatId: string, part: ChatPart, on: boolean): void {
    const key = `${accountId}__${chatId}`;
    const rest = (peerStates.get(key)?.offParts || []).filter((p) => p !== part);
    const offParts = on ? rest : [...rest, part];
    updatePeerState(key, { offParts: offParts.length > 0 ? offParts : undefined });
    if (on) return;
    const pending = pendingJobs.get(key);
    // Tin chào đang chờ có thể đã gộp thêm câu trả lời từ khoá hoặc mục menu
    const merged = (part === 'ask' || part === 'menu') && pending && pending.choiceIds.length > 0;
    if (pending && (merged || partOfKind(pending.kind) === part)) dropPending(key);
    if (part === 'follow') clearFollow(key);
  }

  /** Cho máy nghỉ với một khách tới lúc nào, 0 = chạy lại. Khách nhắn trong lúc nghỉ thì chủ nick tự trả lời */
  function restChat(accountId: string, chatId: string, until: number): void {
    const key = `${accountId}__${chatId}`;
    updatePeerState(key, { restUntil: until || undefined });
    if (!until) return;
    dropPending(key);
    clearWaiting(key);
    clearFollow(key);
  }

  return {
    load,
    stop,
    chatState,
    setChat,
    setChatPart,
    restChat,
    applySettings,
    snapshot,
    incoming,
    takeOver,
    manual,
    noteManualAt,
    checkFollowUps,
    checkWaitingCustomers,
    isEnabled: (accountId: string): boolean => getEffectiveRuleForAccount(accountId).enabled,
    knows: (accountId: string, chatId: string): boolean => peerStates.has(`${accountId}__${chatId}`),
    isArchived: channel.isArchived,
    /** Có tin tự động đang chờ gửi cho khách này */
    isBusy: (accountId: string, chatId: string): boolean =>
      pendingJobs.has(`${accountId}__${chatId}`),
    /** Tin này có phải do máy tự gửi không */
    isAuto: (accountId: string, chatId: string, isAuto: IsAutoMessage): boolean =>
      isAuto(peerStates.get(`${accountId}__${chatId}`)?.autoMsgIds || []),
  };
}
