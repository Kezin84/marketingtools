import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { sentByField, trackSent } from '../autoReply/sentBy';
import { env } from '../config/env';
import { getNotificationSettings } from '../db/firebase';
import type { PersonalProxyConfig } from '../facebook/facebookHttp';
import { resolveUpload, type UploadedFile } from '../facebook/facebookService';
import { bulkKnows, bulkTalk } from '../outreach/bulkReplies';
import type { CallInfo } from '../utils/callInfo';
import { pushChat, type ChatPush } from '../utils/chatPush';
import { voiceBars } from '../utils/voice';

/**
 * Tin nhắn của nick Messenger, Instagram, WhatsApp và Threads. Trừ Threads, phần nói chuyện
 * với máy chủ nằm ở chương trình riêng (thư mục messenger/, biên dịch thành dist/bin/fbmsg), mỗi nick một
 * tiến trình để proxy và dữ liệu tách hẳn nhau. Threads chạy ngay trong worker (thư mục threads/).
 */
const BINARY = process.env.FBMSG_PATH || path.join(env.workerRoot, 'dist', 'bin', 'fbmsg');
const MAX_FILE_MB = 25;
const MAX_RECENT = 100;

export interface InboxNick {
  id: string;
  name: string;
  note: string;
  proxy?: PersonalProxyConfig;
  cookie: string;
  inboxEnabled?: boolean;
}

/** Tên và ảnh của chính nick, chương trình con báo mỗi khi nối được */
export interface InboxProfile {
  /** Mã của nick trong tin nhắn, có thể khác mã trong cookie */
  uid: string;
  name: string;
  username: string;
  avatar: string;
}

export interface InboxPerson {
  id: string;
  name: string;
  username: string;
  avatar: string;
}

/** Phần nói chuyện với máy chủ của một nick: nhận lệnh {id, method, params}, trả lời và báo tin qua hooks */
export interface InboxEngine {
  write: (msg: { id: number; method: string; params: unknown }) => void;
  /** Dừng êm, xong thì gọi onEnd */
  end: () => void;
  kill: () => void;
}

export interface EngineHooks {
  onMessage: (msg: Record<string, unknown>) => void;
  onLog: (line: string) => void;
  onEnd: (reason: string) => void;
}

export interface EngineInput {
  nick: InboxNick;
  dir: string;
  hooks: EngineHooks;
}

export interface NickInboxOptions {
  platform: 'messenger' | 'instagram' | 'threads' | 'whatsapp';
  /** Bỏ trống thì chạy chương trình fbmsg */
  launch?: (input: EngineInput) => InboxEngine;
  /** Tên trong nhật ký và tên nhóm mặc định */
  name: string;
  /** Tên công ty hiện trong câu báo lỗi */
  service: string;
  /** Thư mục con trong data/ */
  dir: string;
  alertTag: string;
  /** Trang mở khi bấm thông báo */
  path: string;
  cookieHelp: string;
  /** Một tin dài tối đa bao nhiêu ký tự */
  maxText: number;
  get: (id: string) => InboxNick | undefined;
  list: () => InboxNick[];
  setEnabled: (id: string, on: boolean) => void;
  /** Thiếu cookie thì ném lỗi */
  cookies: (r: InboxNick) => Record<string, string>;
  onProfile?: (id: string, profile: InboxProfile) => void;
  /** Lý do lỗi riêng của nền tảng, xét trước phần chung */
  reasons?: Array<[RegExp, string]>;
  onLink?: (id: string, event: LinkEvent) => void;
  /** Tin về cuộc gọi, null = chương trình của nick vừa dừng */
  onCall?: (id: string, event: InboxCallEvent | null) => void;
}

/** Cuộc gọi WhatsApp, xem messenger/whatsapp_calls.go */
export interface InboxCallEvent {
  event: 'call' | 'call-media';
  call: string;
  step?: 'incoming' | 'ringing' | 'accepted' | 'ready' | 'muted' | 'video' | 'refused' | 'ended';
  chat?: string;
  name?: string;
  avatar?: string;
  video?: boolean;
  on?: boolean;
  end?: string;
  note?: string;
  /** Loại gói tiếng, hình như trong calls/mediaLink.ts */
  kind?: number;
  ms?: number;
  /** Số lần xoay 90 độ để hình đứng thẳng */
  turn?: number;
  data?: string;
}

/** Mã liên kết WhatsApp: qr và code là đang chờ quét, done và failed là xong */
export interface LinkEvent {
  ref: string;
  step: 'qr' | 'code' | 'done' | 'failed';
  /** Nội dung mã QR hoặc mã 8 ký tự */
  data?: string;
  /** Số vừa liên kết */
  uid?: string;
  error?: string;
}
/** Kết quả mở link mời: chat = đã ở trong nhóm, invite = chưa vào, waiting = chờ trưởng nhóm duyệt */
export interface GroupLink {
  chat?: string;
  name?: string;
  waiting?: boolean;
  invite?: { name: string; about: string; members: number; approval: boolean };
}
export interface LinkRequest {
  ref: string;
  phone: string;
  /** Đăng nhập lại: chỉ nhận đúng số này */
  expect: string;
  /** Các số đã có trong app */
  known: string[];
}

export const inboxTiming = {
  firstStart: 10_000,
  startGap: 4_000,
  ready: 60_000,
  call: 85_000,
  restart: 5_000,
  maxRestart: 5 * 60_000,
  stop: 10_000,
  /** Báo hết phiên thì tự đăng nhập lại bằng cookie đang lưu, qua các lần này vẫn hỏng mới báo người dùng */
  confirm: [60_000, 3 * 60_000],
  /** Đã báo người dùng thì vẫn thỉnh thoảng thử lại, càng lâu càng thưa */
  recheck: 30 * 60_000,
  maxRecheck: 6 * 60 * 60_000,
  /** Nối lại mà giữ được chừng này mới tính là nick đã ổn */
  stable: 10 * 60_000,
  hold: 25_000,
  /** Khách vừa được nhắn hàng loạt có tin mới thì chờ chút rồi mới đọc */
  bulk: 1_500,
  /** Gom nhiều thay đổi liền nhau rồi mới báo web một lần */
  settle: 300,
  typingGap: 3_000,
  presence: 8_000,
};

export type InboxPhase = 'starting' | 'connecting' | 'connected' | 'logged_out' | 'error';

export interface InboxState {
  phase: InboxPhase;
  error: string;
  /** Đã nhập mã PIN nên đọc được tin mã hóa cũ */
  history: boolean;
}

/** Một chỗ tag người trong tin, vị trí tính theo chuỗi của JavaScript */
export interface InboxMention {
  id: string;
  offset: number;
  length: number;
}
/** Người trong nhóm để tag */
export type InboxMember = Pick<InboxPerson, 'id' | 'name' | 'avatar'> & {
  username?: string;
  phone?: string;
  /** Mã thật trên nền tảng, khi khác mã dùng để nhắn tin */
  uid?: string;
};
/** Mã người dùng nằm trong mã thành viên, rỗng = không nhắn riêng được */
export const memberUser = (member: string): string =>
  /^@(?:fb|threads)_([^:]+):/.exec(member)?.[1] || '';

export interface InboxMessage {
  id: string;
  ts: number;
  sender: string;
  senderName: string;
  mine: boolean;
  kind: string;
  text: string;
  /** Đường dẫn/mã tệp đính kèm (ảnh, video, tin thoại) khi nền tảng trả về trong lịch sử tin */
  media?: string;
  /** failed = máy chủ không nhận */
  status?: string;
  error?: string;
  call?: CallInfo;
}

/** Nhãn dán của nền tảng: bộ và mã, có đủ thì bên kia thấy đúng là nhãn dán */
export interface InboxSticker {
  network: string;
  id: string;
  pack: string;
  emoji?: string;
}
/** Một tin kèm phần tệp, chương trình tin nhắn trả về khi hỏi riêng */
export interface InboxMediaMessage extends InboxMessage {
  media?: string;
  mime?: string;
  width?: number;
  height?: number;
  sticker?: InboxSticker;
  gif?: boolean;
}
export interface InboxStickerPack {
  url: string;
  title: string;
  avatar?: string;
}
export interface InboxStickerItem extends InboxSticker {
  label: string;
  media: string;
  mime: string;
  width: number;
  height: number;
}

type RecentEvent = { seq: number; account: string; chat: string } & (
  | {
      type: 'message';
      accountName: string;
      chatName: string;
      dm: boolean;
      name: string;
      text: string;
      at: number;
    }
  | { type: 'error'; text: string }
);

interface Session {
  id: string;
  engine: InboxEngine;
  ready: Promise<{ loggedIn: boolean }>;
  calls: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
  exited: Promise<void>;
  stopping: boolean;
  needPin: boolean;
  startedAt: number;
}

interface InboxListener {
  /** Tin riêng người khác vừa gửi tới, không tính nhóm */
  onMessage: (id: string, chat: string, message: InboxMessage) => void;
  onChange: (id: string, chat: string) => void;
}
export interface PinResult {
  outcome: 'ok' | 'wrong' | 'no-backup' | 'not-ready' | 'failed';
  attemptsLeft: number;
}

const KIND_LABEL: Record<string, string> = {
  image: '[Ảnh]',
  video: '[Video]',
  audio: '[Tin thoại]',
  file: '[Tệp]',
  sticker: '[Nhãn dán]',
};

const PHASES: Record<string, InboxPhase> = {
  CONNECTED: 'connected',
  BAD_CREDENTIALS: 'logged_out',
  LOGGED_OUT: 'logged_out',
  UNKNOWN_ERROR: 'error',
};

export interface InboxEvents {
  boot: string;
  seq: number;
  states: Record<string, InboxState>;
  /** chat rỗng = trạng thái của nick thay đổi */
  changes: Array<{ account: string; chat: string }>;
  recent: RecentEvent[];
  /** Ai vừa gõ (on) hoặc vừa dừng */
  typing: Array<{ account: string; chat: string; on: boolean } & Typer>;
}

/** Người đang gõ. Nền tảng không cho biết là ai thì để trống */
export interface Typer {
  user: string;
  name: string;
  avatar: string;
}
const NOBODY: Typer = { user: '', name: '', avatar: '' };

const isChat = (v: string): boolean => /^![^\s]{1,200}$/.test(v);

const SIGNED_OUT =
  /META_TOKEN_ERROR|cookie-removed|not-logged-in|redirected-to-login|user-id-is-zero|unauthorized/i;

const reasonsOf = (service: string, help: string): Array<[RegExp, string]> => [
  [/MISSING_COOKIES/, `Cookie bị thiếu. ${help}`],
  [
    /CHECKPOINT|SUSPENDED|account-restricted/i,
    `${service} đang khóa tạm nick này (checkpoint). Mở ${service} bằng trình duyệt để xử lý trước.`,
  ],
  [
    /CHALLENGE|CONSENT/i,
    `${service} đang chờ bạn xác nhận gì đó. Mở ${service} bằng trình duyệt để xác nhận trước.`,
  ],
  [SIGNED_OUT, `Phiên đăng nhập đã hết hạn. ${help}`],
  [
    /RATE_LIMITED/,
    `${service} đang chặn đăng nhập quá nhiều lần từ mạng này. Chờ ít phút rồi thử lại.`,
  ],
  [
    /PIN_EXHAUSTED/,
    `Nhập sai mã PIN quá nhiều lần nên ${service} đã khóa. Đặt lại mã PIN trong app Messenger rồi thử lại.`,
  ],
  [
    /INBOX_LOAD_FAILED|inbox-load-failed/,
    `${service} chưa mở được hộp thư của nick này. Thử lại sau ít phút.`,
  ],
  [
    /unsupported (media|message) type|media too large/i,
    `${service} không nhận loại tệp này hoặc tệp quá lớn.`,
  ],
  [/proxy|socks/i, 'Không kết nối được qua proxy của nick này.'],
  [/not match cookies/, `Cookie không khớp với nick này. ${help}`],
  [
    /transient|connect-error|timeout|no such host|connection (refused|reset)|unreachable/i,
    `Mất kết nối tới ${service}, đang tự nối lại.`,
  ],
];

export const cookieMap = (header: string): Record<string, string> =>
  Object.fromEntries(
    header
      .split(';')
      .map((part) => [
        part.slice(0, part.indexOf('=')).trim(),
        part.slice(part.indexOf('=') + 1).trim(),
      ])
      .filter(([k]) => k)
  );

/** Chạy fbmsg cho một nick, nói chuyện bằng từng dòng JSON */
function runFbmsg(platform: string, proxy: string, { dir, hooks }: EngineInput): InboxEngine {
  if (!fs.existsSync(BINARY)) {
    throw new Error(
      'Worker trên điện thoại chưa có phần tin nhắn cá nhân. Hãy cài gói cập nhật mới.'
    );
  }
  // tar trên Windows không giữ quyền chạy
  if (process.platform !== 'win32') fs.chmodSync(BINARY, 0o700);
  const child = spawn(BINARY, [], {
    cwd: dir,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      PREFIX: process.env.PREFIX,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP,
      GOMEMLIMIT: '160MiB',
      TELEHUB_PLATFORM: platform,
      TELEHUB_FB_DIR: dir,
      TELEHUB_FB_PROXY: proxy,
    },
  });
  readline.createInterface({ input: child.stderr }).on('line', hooks.onLog);
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    hooks.onMessage(msg);
  });
  child.stdin.on('error', () => {});
  child.on('error', (err) => hooks.onEnd(err.message));
  child.on('exit', (code, signal) => hooks.onEnd(`mã thoát ${signal || code}`));
  return {
    write: (msg) => void child.stdin.write(`${JSON.stringify(msg)}\n`),
    end: () => void child.stdin.end(),
    kill: () => void child.kill('SIGKILL'),
  };
}

export type NickInbox = ReturnType<typeof createNickInbox>;

export function createNickInbox(opt: NickInboxOptions) {
  const { service } = opt;
  const root = path.join(env.dataDir, opt.dir);
  const reasons = [...(opt.reasons || []), ...reasonsOf(service, opt.cookieHelp)];
  const label = (r?: InboxNick): string => r?.note || r?.name || service;

  const sessions = new Map<string, Session>();
  const states = new Map<string, InboxState>();
  const retries = new Map<string, { failures: number; timer: NodeJS.Timeout | null }>();
  /** Nick bị báo hết phiên. times = số lần đã thử, timer = đang chờ hoặc đang thử, okAt = lúc nối lại được */
  const revivals = new Map<string, { times: number; timer: NodeJS.Timeout | null; okAt: number }>();
  /** Threads tự lo việc này, WhatsApp không dùng cookie */
  const canRevive = opt.platform === 'messenger' || opt.platform === 'instagram';
  const busy = new Set<string>();
  let callId = 0;

  const boot = crypto.randomBytes(6).toString('hex');
  const changedAt = new Map<string, { account: string; chat: string; seq: number }>();
  const recent: RecentEvent[] = [];
  const typing = new Map<
    string,
    { account: string; chat: string; on: boolean; seq: number; at: number } & Typer
  >();
  const waiters = new Set<() => void>();
  let seq = 1;
  let settleTimer: NodeJS.Timeout | null = null;

  let listener: InboxListener | null = null;
  const setInboxListener = (next: InboxListener | null): void => {
    listener = next;
  };
  function wake(): void {
    settleTimer ??= setTimeout(() => {
      settleTimer = null;
      for (const fn of [...waiters]) fn();
    }, inboxTiming.settle);
  }

  function bump(account: string, chat = ''): void {
    changedAt.set(`${account}|${chat}`, { account, chat, seq: ++seq });
    wake();
  }

  function setState(id: string, patch: Partial<InboxState>): void {
    const before = states.get(id) || {
      phase: 'starting',
      error: '',
      history: false,
    };
    const next = { ...before, ...patch };
    states.set(id, next);
    if (
      next.phase !== before.phase ||
      next.error !== before.error ||
      next.history !== before.history
    ) {
      bump(id);
    }
  }

  const dirOf = (id: string): string => {
    if (!/^[\w-]+$/.test(id)) throw new Error('Mã nick không hợp lệ');
    return path.join(root, id);
  };

  function explain(code: string, message: string): string {
    const hit = reasons.find(([re]) => re.test(code)) || reasons.find(([re]) => re.test(message));
    return hit ? hit[1] : message;
  }

  function proxyUrl(r: InboxNick): string {
    const p = r.proxy;
    if (!p?.enabled || !p.host || !p.port) return '';
    const auth = p.username
      ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password || '')}@`
      : '';
    return `${p.type}://${auth}${p.host}:${p.port}`;
  }

  function push(
    account: InboxNick,
    n: Pick<ChatPush, 'dm' | 'text' | 'tag' | 'url' | 'ref' | 'system'> & { title: string }
  ): void {
    // Giống Telegram: tin nhóm thường không kêu điện thoại, chỉ hiện số chưa đọc trên web
    if (!n.dm || !getNotificationSettings().notifyDm) return;
    const { title, ...rest } = n;
    const nick = label(account);
    pushChat({
      ...rest,
      platform: opt.platform,
      account: account.id,
      nick,
      sender: title,
      chatTitle: title,
      botTitle: `[${nick}] ${title}`,
    });
  }

  function onIncoming(
    id: string,
    ev: { chat: string; chatName: string; dm: boolean; message: InboxMediaMessage }
  ): void {
    const account = opt.get(id);
    if (!account) return;
    const m = ev.message;
    const name = m.senderName || `Người dùng ${service}`;
    const chatName = ev.dm ? name : ev.chatName || `Nhóm ${opt.name}`;
    const text = m.text || KIND_LABEL[m.kind] || '[Tin nhắn]';
    stopTyping(id, ev.chat, ev.dm ? '' : m.sender);
    if (ev.dm) {
      listener?.onMessage(id, ev.chat, m);
    }
    recent.push({
      type: 'message',
      seq: ++seq,
      account: id,
      chat: ev.chat,
      accountName: label(account),
      chatName,
      dm: ev.dm,
      name,
      text,
      at: m.ts,
    });
    if (recent.length > MAX_RECENT) recent.shift();
    wake();
    push(account, {
      dm: ev.dm,
      title: chatName,
      text,
      tag: `${opt.alertTag}_${id}_${ev.chat}`,
      url: `${opt.path}?acc=${encodeURIComponent(id)}&chat=${encodeURIComponent(ev.chat)}`,
      ref: { c: ev.chat, ...(m.kind === 'image' && m.media ? { m: m.media } : {}) },
    });
  }

  /** Đang gõ thì máy chủ báo đi báo lại, chỉ chuyển cho web mỗi vài giây một lần */
  function onTyping(account: string, chat: string, on: boolean, who: Typer): void {
    const key = `${account}|${chat}|${who.user}`;
    const last = typing.get(key);
    if (on ? last?.on && Date.now() - last.at < inboxTiming.typingGap : !last?.on) return;
    typing.set(key, { account, chat, on, seq: ++seq, at: Date.now(), ...who });
    wake();
  }
  /** Tin đã tới thì người đó hết gõ. user trống = mọi người trong cuộc này */
  function stopTyping(account: string, chat: string, user: string): void {
    for (const { on, account: a, chat: c, user: u, name, avatar } of [...typing.values()]) {
      if (on && a === account && c === chat && (!user || u === user))
        onTyping(account, chat, false, { user: u, name, avatar });
    }
  }

  /** Khách vừa được nhắn hàng loạt mà có tin mới: đọc vài tin cuối để ghi vào đợt gửi */
  const bulkTimers = new Map<string, NodeJS.Timeout>();
  function noteBulk(id: string, chat: string): void {
    const key = `${id}|${chat}`;
    if (bulkTimers.has(key) || !bulkKnows(opt.platform, id, chat)) return;
    const read = async (): Promise<void> => {
      bulkTimers.delete(key);
      const list = (await inboxMessages(id, chat, 0, '').catch(() => null)) as
        | Array<InboxMessage & { sentBy?: string }>
        | null;
      bulkTalk(
        opt.platform,
        id,
        chat,
        (list || [])
          .filter((m) => m.kind !== 'notice' && m.status !== 'failed' && m.sentBy !== 'greet')
          .map((m) => ({
            mine: m.mine,
            text: m.text || KIND_LABEL[m.kind] || '[Tin nhắn]',
            at: m.ts,
            auto: Boolean(m.sentBy && m.sentBy !== 'ai-ok'),
          }))
      );
    };
    bulkTimers.set(key, setTimeout(() => void read(), inboxTiming.bulk));
  }

  function onEvent(s: Session, ev: Record<string, unknown>): void {
    const id = s.id;
    switch (ev.event) {
      case 'change':
        bump(id, String(ev.chat));
        listener?.onChange(id, String(ev.chat));
        noteBulk(id, String(ev.chat));
        break;
      case 'message':
        onIncoming(id, ev as unknown as Parameters<typeof onIncoming>[1]);
        noteBulk(id, String(ev.chat));
        break;
      case 'typing':
        onTyping(id, String(ev.chat), Number(ev.ms) > 0, {
          ...NOBODY,
          ...(ev.user
            ? {
                user: String(ev.user),
                name: String(ev.name || ''),
                avatar: String(ev.avatar || ''),
              }
            : {}),
        });
        break;
      case 'error':
        recent.push({
          type: 'error',
          seq: ++seq,
          account: id,
          chat: String(ev.chat),
          text: explain('', String(ev.message)),
        });
        if (recent.length > MAX_RECENT) recent.shift();
        wake();
        break;
      case 'call':
      case 'call-media':
        opt.onCall?.(id, ev as unknown as InboxCallEvent);
        break;
      case 'link':
        opt.onLink?.(id, {
          ref: String(ev.ref),
          step: ev.step as LinkEvent['step'],
          data: String(ev.data || ''),
          uid: String(ev.uid || ''),
          error:
            ev.step === 'failed'
              ? explain(String(ev.code || ''), String(ev.message || ev.code || ''))
              : '',
        });
        break;
      case 'state': {
        if (ev.profile) opt.onProfile?.(id, ev.profile as InboxProfile);
        if (!ev.state) {
          setState(id, { history: ev.history === true });
          break;
        }
        const code = String(ev.error || '');
        // Vẫn nhận tin bình thường, chỉ cần nhắc chủ mở điện thoại
        const warning = code === 'wa-phone-offline';
        const phase = warning ? 'connected' : PHASES[String(ev.state)] || 'connecting';
        const was = states.get(id)?.phase;
        const error =
          (phase === 'connected' && !warning) || (!code && !ev.message)
            ? ''
            : explain(code, String(ev.message || code));
        if (phase !== was && phase !== 'connected' && code) {
          console.warn(`[${opt.name} ${id}] Rớt kết nối: ${code}`);
        }
        if (phase === 'logged_out' && canRevive && opt.get(id)?.inboxEnabled) {
          signedOut(id, error, SIGNED_OUT.test(code));
          break;
        }
        // Đang chờ đăng nhập lại thì chỉ nghe khi đã nối được, thư viện có thể tự nối lại trước
        const revival = revivals.get(id);
        if (revival?.timer) {
          if (phase !== 'connected') break;
          clearTimeout(revival.timer);
          revival.timer = null;
          revival.okAt = Date.now();
        }
        setState(id, { phase, history: ev.history === true, error });
        if (phase === 'logged_out' && was !== 'logged_out') announceLost(id, error);
        break;
      }
    }
  }

  function announceLost(id: string, error: string): void {
    const account = opt.get(id);
    if (!account?.inboxEnabled) return;
    push(account, {
      dm: true,
      system: true,
      title: `Mất kết nối tin nhắn ${service}`,
      text: error,
      tag: `${opt.alertTag}_state_${id}`,
      url: `${opt.path}?acc=${encodeURIComponent(id)}`,
    });
  }

  /**
   * Thư viện chỉ cần gặp một lần báo hết phiên là bỏ cookie và nằm im, dù cookie vẫn còn dùng được.
   * unsure = có thể là báo nhầm, thử lại vài lần rồi mới báo người dùng.
   */
  function signedOut(id: string, error: string, unsure: boolean): void {
    const { confirm, recheck, maxRecheck, stable } = inboxTiming;
    const r = revivals.get(id) || { times: 0, timer: null, okAt: 0 };
    if (r.timer) return;
    if (r.okAt && Date.now() - r.okAt > stable) r.times = 0;
    r.okAt = 0;
    if (!unsure) r.times = Math.max(r.times, confirm.length);
    revivals.set(id, r);
    const late = r.times - confirm.length;
    if (late >= 0) {
      const told = states.get(id)?.phase === 'logged_out';
      if (!told) setState(id, { phase: 'logged_out', error });
      // Vào lại được rồi lại bị đẩy ra thì lần đầu đã báo
      if (!told && late === 0) announceLost(id, error);
    } else if (error === expired()) {
      setState(id, {
        phase: 'connecting',
        error: `${service} vừa báo hết phiên, đang thử nối lại cho chắc.`,
      });
    } else setState(id, { phase: 'error', error });
    const wait =
      late < 0 ? confirm[r.times] : Math.min(maxRecheck, recheck * 2 ** Math.min(late, 10));
    r.timer = setTimeout(() => void revive(id), wait);
  }
  const expired = (): string => explain('not-logged-in', '');

  function cancelRevival(id: string): void {
    const r = revivals.get(id);
    if (r?.timer) clearTimeout(r.timer);
    revivals.delete(id);
  }

  /** Người dùng vừa tự đăng nhập mà hỏng: họ biết rồi, chỉ hẹn thử lại chứ không báo thêm */
  function retryLater(id: string, error: string): void {
    setState(id, { phase: 'logged_out', error });
    signedOut(id, error, false);
  }

  /** Đăng nhập lại bằng cookie đang lưu */
  async function revive(id: string): Promise<void> {
    const r = revivals.get(id);
    const account = opt.get(id);
    if (!r || !account?.inboxEnabled) return void revivals.delete(id);
    if (busy.has(id)) {
      r.timer = setTimeout(() => void revive(id), inboxTiming.maxRestart);
      return;
    }
    busy.add(id);
    try {
      await login(account);
      if (revivals.get(id) !== r) return;
      // Vẫn nhớ số lần: vừa nối lại đã bị đẩy ra nữa thì phải tới lúc báo người dùng
      r.timer = null;
      r.times += 1;
      r.okAt = Date.now();
      if (states.get(id)?.phase !== 'connected') setState(id, { phase: 'connecting', error: '' });
      console.log(`[${opt.name} ${id}] Đăng nhập lại bằng cookie đang lưu được`);
    } catch (err) {
      const { message } = err as Error;
      console.warn(`[${opt.name} ${id}] Đăng nhập lại chưa được: ${message}`);
      if (revivals.get(id) !== r) return;
      r.timer = null;
      // Mất mạng thì chưa biết cookie còn hay hết nên không tính
      const offline =
        message === explain('transient', '') || /^Chưa nối được|quá lâu|proxy/.test(message);
      if (!offline) r.times += 1;
      signedOut(id, message, true);
    } finally {
      busy.delete(id);
    }
  }

  /** Nhật ký của chương trình con: chỉ in dòng lỗi. Trả về lý do nếu đây là lỗi làm chương trình dừng. */
  function logLine(id: string, line: string): string {
    try {
      const j = JSON.parse(line) as {
        level?: string;
        message?: string;
        error?: string;
      };
      if (j.level === 'error' || j.level === 'fatal' || j.level === 'panic') {
        const detail = j.error ? `: ${String(j.error).slice(0, 200)}` : '';
        console.warn(`[${opt.name} ${id}] ${j.message || ''}${detail}`);
      }
      return '';
    } catch {
      return line.slice(0, 300);
    }
  }

  const launchFbmsg = (input: EngineInput): InboxEngine =>
    runFbmsg(opt.platform, proxyUrl(input.nick), input);

  function startSession(r: InboxNick): Session {
    const running = sessions.get(r.id);
    if (running) return running;
    const id = r.id;
    const dir = dirOf(id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

    setState(id, { phase: 'starting', error: '' });
    let markReady: (v: { loggedIn: boolean }) => void = () => {};
    let markFailed: (e: Error) => void = () => {};
    const ready = new Promise<{ loggedIn: boolean }>((resolve, reject) => {
      markReady = resolve;
      markFailed = reject;
    });
    ready.catch(() => {});
    let markExited: () => void = () => {};
    const exited = new Promise<void>((resolve) => (markExited = resolve));
    const s: Session = {
      id,
      engine: { write: () => {}, end: () => {}, kill: () => {} },
      ready,
      calls: new Map(),
      exited,
      stopping: false,
      needPin: false,
      startedAt: Date.now(),
    };
    sessions.set(id, s);
    const readyTimer = setTimeout(() => {
      markFailed(new Error('Phần tin nhắn cá nhân khởi động quá lâu'));
      s.engine.kill();
    }, inboxTiming.ready);

    let fatal = '';
    const onMessage = (msg: Record<string, unknown>): void => {
      if (msg.event === 'ready') {
        clearTimeout(readyTimer);
        markReady({ loggedIn: msg.loggedIn === true });
      } else if (msg.event) {
        onEvent(s, msg);
      } else {
        const call = s.calls.get(Number(msg.id));
        s.calls.delete(Number(msg.id));
        if (typeof msg.error === 'string')
          call?.reject(new Error(explain(String(msg.code || ''), msg.error)));
        else call?.resolve(msg.result ?? null);
      }
    };

    let ended = false;
    const onEnd = (reason: string): void => {
      if (ended) return;
      ended = true;
      clearTimeout(readyTimer);
      const error = new Error(`Phần tin nhắn cá nhân vừa dừng (${reason})`);
      markFailed(error);
      for (const call of s.calls.values()) call.reject(error);
      s.calls.clear();
      if (sessions.get(id) === s) sessions.delete(id);
      markExited();
      opt.onCall?.(id, null);
      if (s.stopping) return;
      console.warn(`[${opt.name} ${id}] Tiến trình dừng: ${reason}`);
      setState(id, { phase: 'error', error: error.message });
      opt.onLink?.(id, { ref: '', step: 'failed', error: error.message });
      scheduleRestart(id, Date.now() - s.startedAt > inboxTiming.maxRestart);
    };
    try {
      s.engine = (opt.launch || launchFbmsg)({
        nick: r,
        dir,
        hooks: {
          onMessage,
          onLog: (line) => void (fatal ||= logLine(id, line)),
          onEnd: (reason) => onEnd(fatal || reason),
        },
      });
    } catch (err) {
      clearTimeout(readyTimer);
      sessions.delete(id);
      throw err;
    }
    return s;
  }

  function scheduleRestart(id: string, wasStable: boolean): void {
    if (!opt.get(id)?.inboxEnabled) return;
    const r = retries.get(id) || { failures: 0, timer: null };
    r.failures = wasStable ? 1 : r.failures + 1;
    if (r.timer) clearTimeout(r.timer);
    const wait = Math.min(inboxTiming.maxRestart, inboxTiming.restart * 2 ** (r.failures - 1));
    r.timer = setTimeout(() => {
      r.timer = null;
      void resume(id);
    }, wait);
    retries.set(id, r);
  }

  function cancelRestart(id: string): void {
    cancelRevival(id);
    const r = retries.get(id);
    if (r?.timer) clearTimeout(r.timer);
    retries.delete(id);
  }

  async function call<T>(
    s: Session,
    method: string,
    params: unknown = {},
    slowMessage = `${service} trả lời quá lâu, hãy thử lại`
  ): Promise<T> {
    await s.ready;
    const id = ++callId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        s.calls.delete(id);
        reject(new Error(slowMessage));
      }, inboxTiming.call);
      s.calls.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      s.engine.write({ id, method, params });
    });
  }

  async function stopSession(id: string): Promise<void> {
    cancelRestart(id);
    const s = sessions.get(id);
    if (!s) return;
    s.stopping = true;
    s.engine.end();
    const killer = setTimeout(() => s.engine.kill(), inboxTiming.stop);
    await s.exited;
    clearTimeout(killer);
  }

  async function login(r: InboxNick): Promise<{ needPin: boolean }> {
    const cookies = opt.cookies(r);
    const s = startSession(r);
    const slow = r.proxy?.enabled
      ? `Chưa nối được tới ${service} qua proxy của nick này. Kiểm tra lại proxy rồi thử lại.`
      : `Chưa nối được tới ${service}, hãy thử lại sau ít phút.`;
    const res = await call<{ uid: string; needPin: boolean }>(s, 'login', { cookies }, slow);
    s.needPin = res.needPin;
    return { needPin: res.needPin };
  }

  /** Chạy lại nick đã bật: phiên cũ còn thì dùng tiếp, không thì đăng nhập bằng cookie đang lưu. */
  async function resume(id: string): Promise<void> {
    const r = opt.get(id);
    if (!r?.inboxEnabled || busy.has(id)) return;
    try {
      const s = startSession(r);
      const { loggedIn } = await s.ready;
      if (!loggedIn) await login(r);
    } catch (err) {
      const { message } = err as Error;
      if (canRevive && sessions.has(id)) return signedOut(id, message, true);
      setState(id, { phase: 'error', error: message });
      if (!sessions.has(id) && !retries.get(id)?.timer) scheduleRestart(id, false);
    }
  }

  async function exclusive<T>(id: string, fn: (r: InboxNick) => Promise<T>): Promise<T> {
    const r = opt.get(id);
    if (!r) throw new Error('Không tìm thấy nick cá nhân này');
    if (busy.has(id)) throw new Error('Nick này đang được xử lý, chờ một chút');
    busy.add(id);
    try {
      return await fn(r);
    } finally {
      busy.delete(id);
    }
  }

  function enableInbox(id: string): Promise<{ needPin: boolean }> {
    return exclusive(id, async (r) => {
      opt.cookies(r);
      const waiting = revivals.get(id)?.timer;
      cancelRestart(id);
      try {
        const res = await login(r);
        opt.setEnabled(id, true);
        return res;
      } catch (err) {
        if (!r.inboxEnabled) {
          await stopSession(id);
          await wipe(id);
        } else {
          setState(id, { phase: 'error', error: (err as Error).message });
          if (waiting) retryLater(id, (err as Error).message);
        }
        throw err;
      }
    });
  }

  /** Mã PIN chỉ chuyển thẳng cho Facebook, không lưu và không tự thử lại vì sai nhiều lần là bị khóa. */
  function submitInboxPin(id: string, pin: string): Promise<PinResult> {
    if (!/^\d{6}$/.test(pin)) throw new Error('Mã PIN phải đúng 6 chữ số');
    return exclusive(id, async (r) => {
      if (!r.inboxEnabled) throw new Error('Hãy bật tin nhắn cho nick này trước');
      const s = sessions.get(id);
      if (!s?.needPin && !(await login(r)).needPin) {
        return {
          outcome: states.get(id)?.history ? 'ok' : 'no-backup',
          attemptsLeft: -1,
        };
      }
      const now = sessions.get(id);
      if (!now) throw new Error('Phần tin nhắn cá nhân vừa dừng, hãy thử lại');
      const res = await call<PinResult>(now, 'pin', { pin });
      if (res.outcome === 'ok' || res.outcome === 'no-backup') now.needPin = false;
      return res;
    });
  }

  async function wipe(id: string): Promise<void> {
    await fs.promises.rm(dirOf(id), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
    states.delete(id);
    for (const [key, c] of changedAt) if (c.account === id) changedAt.delete(key);
    for (const [key, t] of typing) if (t.account === id) typing.delete(key);
    bump(id);
  }

  /**
   * Thử cookie trước, đăng nhập được mới gọi save để lưu nick. Nick đang chạy mà cookie mới hỏng
   * thì phiên cũ vẫn chạy tiếp.
   */
  async function signIn(r: InboxNick, save: () => void): Promise<void> {
    const { id } = r;
    if (busy.has(id)) throw new Error('Nick này đang được xử lý, chờ một chút');
    busy.add(id);
    const known = opt.get(id);
    const moved = Boolean(known && proxyUrl(known) !== proxyUrl(r));
    const waiting = revivals.get(id)?.timer;
    const lost = states.get(id)?.error || '';
    cancelRestart(id);
    try {
      if (moved) await stopSession(id);
      await login(r);
      save();
      bump(id);
    } catch (err) {
      if (!known) {
        await stopSession(id);
        await wipe(id);
      } else {
        if (moved) await stopSession(id);
        if (!sessions.has(id)) scheduleRestart(id, false);
        else if (waiting) retryLater(id, lost);
      }
      throw err;
    } finally {
      busy.delete(id);
    }
  }

  /**
   * Xin mã liên kết. Từ lúc này nick bị giữ cho tới khi gọi endLink, vì đang có mã chờ quét.
   */
  async function startLink(
    r: InboxNick,
    req: LinkRequest
  ): Promise<{ step: 'qr' | 'code'; data: string }> {
    const { id } = r;
    if (busy.has(id)) throw new Error('Nick này đang được xử lý, chờ một chút');
    busy.add(id);
    cancelRestart(id);
    try {
      return await call(
        startSession(r),
        'link',
        req,
        r.proxy?.enabled
          ? `Chưa nối được tới ${service} qua proxy của nick này. Kiểm tra lại proxy rồi thử lại.`
          : `Chưa nối được tới ${service}, hãy thử lại sau ít phút.`
      );
    } catch (err) {
      await endLink(id, false);
      throw err;
    }
  }

  /** Liên kết không xong thì nick mới bị xóa sạch, nick cũ chạy tiếp phiên đang có */
  async function endLink(id: string, linked: boolean): Promise<void> {
    try {
      if (linked) return;
      const s = sessions.get(id);
      if (!opt.get(id)) {
        await stopSession(id);
        await wipe(id);
      } else if (s) await call(s, 'cancel-link').catch(() => undefined);
      else scheduleRestart(id, false);
    } finally {
      busy.delete(id);
      bump(id);
    }
  }

  /** Báo máy chủ gỡ phiên này. Không được cũng thôi, chủ nick vẫn tự gỡ được trên điện thoại. */
  async function unlinkInbox(id: string): Promise<void> {
    const s = sessions.get(id);
    if (!s) return;
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, inboxTiming.stop);
    });
    await Promise.race([call(s, 'unlink').catch(() => undefined), slow]);
    clearTimeout(timer);
  }

  /** Tắt là xóa luôn tin đã lưu trên điện thoại. Tin trên Facebook không bị ảnh hưởng. */
  function disableInbox(id: string): Promise<void> {
    return exclusive(id, async () => {
      opt.setEnabled(id, false);
      await stopSession(id);
      await wipe(id);
    });
  }

  /** Gọi sau khi xóa nick. */
  async function forgetInbox(id: string): Promise<void> {
    await stopSession(id);
    await wipe(id);
  }

  /** Vừa đổi cookie: đăng nhập lại phần tin nhắn bằng cookie mới. */
  function reloginInbox(id: string): void {
    if (!opt.get(id)?.inboxEnabled) return;
    void exclusive(id, async (r) => {
      cancelRestart(id);
      await stopSession(id);
      await login(r);
    }).catch((err) => {
      setState(id, { phase: 'error', error: (err as Error).message });
      if (canRevive && sessions.has(id)) retryLater(id, (err as Error).message);
    });
  }

  /** Vừa đổi proxy: chạy lại qua đường mới. */
  async function restartInbox(id: string): Promise<void> {
    if (!opt.get(id)?.inboxEnabled) return;
    await stopSession(id);
    await resume(id);
  }

  function active(id: string): Session {
    if (!opt.get(id)?.inboxEnabled) throw new Error('Nick này chưa bật tin nhắn');
    const s = sessions.get(id);
    if (!s)
      throw new Error(states.get(id)?.error || 'Phần tin nhắn của nick này đang khởi động lại');
    return s;
  }

  /** Lệnh riêng của một nền tảng, như gọi điện */
  const inboxAsk = async (id: string, method: string, params: unknown): Promise<unknown> =>
    call(active(id), method, params);
  /** Gửi mà không chờ trả lời */
  const inboxTell = (id: string, method: string, params: unknown): void =>
    sessions.get(id)?.engine.write({ id: 0, method, params });

  const inboxReady = (id: string): boolean => states.get(id)?.phase === 'connected';

  const inboxHasHistory = (id: string): boolean =>
    opt.platform === 'messenger' || opt.platform === 'whatsapp'
      ? Boolean(states.get(id)?.history)
      : inboxReady(id);

  const inboxChats = (id: string): Promise<unknown> => call(active(id), 'chats');

  const scopeOf = (id: string, chat: string): string => `${opt.platform}:${id}:${chat}`;

  async function inboxMessages(
    id: string,
    chat: string,
    before: number,
    beforeId: string
  ): Promise<unknown> {
    if (!isChat(chat)) throw new Error('Thiếu cuộc trò chuyện');
    const list = await call<InboxMessage[] | null>(active(id), 'messages', {
      chat,
      before,
      beforeId,
      limit: 40,
    });
    return list?.map((m) => ({
      ...m,
      ...sentByField(scopeOf(id, chat), { id: m.id, mine: m.mine, text: m.text, at: m.ts }),
    }));
  }

  /** Người trong nhóm, không có chính nick này */
  function inboxMembers(id: string, chat: string): Promise<InboxMember[]> {
    if (!isChat(chat)) throw new Error('Thiếu cuộc trò chuyện');
    return call(active(id), 'members', { chat });
  }

  /** Tìm người theo tên người dùng, ở WhatsApp là số điện thoại hoặc tên trong danh bạ */
  const inboxSearch = (id: string, query: string): Promise<InboxPerson[]> =>
    call(active(id), 'search', { query });

  /** Mở cuộc trò chuyện riêng theo UID, kể cả người chưa từng nhắn */
  const inboxOpen = (id: string, user: string): Promise<{ chat: string; name: string }> =>
    call(active(id), 'open', { user });

  /** Người trong danh sách thành viên có mã kiểu @fb_123:abc, chỉ lấy phần giữa */
  function inboxPerson(id: string, member: string): Promise<{ chat: string; name: string }> {
    const user = memberUser(member);
    if (!user) throw new Error('Không nhắn riêng được với người này');
    return inboxOpen(id, user);
  }

  /** Đổi tên nhóm cho mọi người trong nhóm */
  async function inboxRename(id: string, chat: string, name: string): Promise<void> {
    if (!isChat(chat)) throw new Error('Thiếu cuộc trò chuyện');
    await call(active(id), 'rename', { chat, name });
  }

  /** Nhóm trong link mời. Chưa ở trong nhóm mà join = false thì chỉ trả về thông tin nhóm */
  const inboxGroupLink = (id: string, query: string, join: boolean): Promise<GroupLink> =>
    call(active(id), 'group', { query, join });

  async function inboxSend(
    id: string,
    input: {
      chat: string;
      text: string;
      replyTo: string;
      file?: UploadedFile;
      mentions?: InboxMention[];
    }
  ): Promise<unknown> {
    if (!isChat(input.chat)) throw new Error('Thiếu cuộc trò chuyện');
    if (input.text.trim().length > opt.maxText) {
      throw new Error(
        `${opt.name} chỉ nhận tối đa ${opt.maxText.toLocaleString('vi-VN')} ký tự mỗi tin. Hãy tách ra nhiều tin.`
      );
    }
    const s = active(id);
    const { file, ...rest } = input;
    const upload = file && (await resolveUpload(file, MAX_FILE_MB));
    const track = trackSent(scopeOf(id, input.chat), input.text);
    const sent = await call<InboxMessage | null>(s, 'send', {
      ...rest,
      ...(file && upload
        ? {
            file: upload.path,
            name: file.name || file.filename,
            mime: upload.mime,
            ...(file.voice
              ? { voice: { ms: file.voice.ms, wave: voiceBars(file.voice).map((h) => h * 8) } }
              : {}),
          }
        : {}),
    });
    track(sent?.id || '');
    return sent;
  }

  /** Gửi nhãn dán hoặc GIF đã có sẵn trên điện thoại */
  async function inboxSendMedia(
    id: string,
    input: {
      chat: string;
      replyTo: string;
      file: string;
      name: string;
      mime: string;
      width: number;
      height: number;
      sticker?: InboxSticker;
      gif?: boolean;
    }
  ): Promise<unknown> {
    if (!isChat(input.chat)) throw new Error('Thiếu cuộc trò chuyện');
    return call(active(id), 'send', { ...input, text: '' });
  }

  const inboxMessage = (id: string, message: string): Promise<InboxMediaMessage> =>
    call(active(id), 'message', { message });

  /** Các bộ nhãn dán nick đang có trong app */
  const inboxStickerPacks = (id: string): Promise<InboxStickerPack[]> =>
    call(active(id), 'sticker-packs');

  const inboxStickerPack = (
    id: string,
    url: string
  ): Promise<{ pack: InboxStickerPack; items: InboxStickerItem[] }> =>
    call(active(id), 'sticker-pack', { url });

  const inboxReact = (id: string, message: string, emoji: string): Promise<unknown> =>
    call(active(id), 'react', { message, emoji });

  /** all = thu hồi với mọi người, không thì chỉ xóa khỏi SUPER SONAI */
  const inboxRemove = (id: string, message: string, all: boolean): Promise<unknown> =>
    call(active(id), 'remove', { message, all });

  const inboxRead = (id: string, chat: string, seen: boolean): Promise<unknown> =>
    call(active(id), 'read', { chat, seen });

  async function inboxMedia(
    id: string,
    media: string
  ): Promise<{ path: string; mime: string; name: string }> {
    if (!/^mxc:\/\/(direct|local)\/[\w-]+$/.test(media)) throw new Error('Tệp không hợp lệ');
    const res = await call<{ path: string; mime: string; name: string }>(active(id), 'media', {
      media,
    });
    if (path.dirname(path.resolve(res.path)) !== path.join(dirOf(id), 'media'))
      throw new Error('Tệp không hợp lệ');
    return res;
  }

  /**
   * Ai đang hoạt động và lần cuối hoạt động của từng người, theo từng nick đang nối.
   * lastSeen là của người đang mở chat, 0 = không rõ. Bản fbmsg cũ chưa có lệnh này hay chưa có
   * seen, nick lỗi hay chậm thì coi như không biết.
   */
  async function inboxPresence(
    account: string,
    chat: string
  ): Promise<{
    online: Record<string, string[]>;
    seen: Record<string, Record<string, number>>;
    lastSeen: number;
  }> {
    const online: Record<string, string[]> = {};
    const seen: Record<string, Record<string, number>> = {};
    let lastSeen = 0;
    const all = [...sessions].filter(([id]) => inboxReady(id));
    await Promise.all(
      all.map(async ([id, s]) => {
        let timer: NodeJS.Timeout | undefined;
        const res = await Promise.race([
          call<{ online: string[]; seen?: Record<string, number>; lastSeen: number }>(
            s,
            'presence',
            { chat: id === account ? chat : '' }
          ).catch(() => null),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), inboxTiming.presence);
          }),
        ]);
        clearTimeout(timer);
        if (!res) return;
        online[id] = res.online;
        seen[id] = res.seen || {};
        if (id === account) lastSeen = res.lastSeen;
      })
    );
    return { online, seen, lastSeen };
  }

  function collect(since: number, sameBoot: boolean): InboxEvents {
    const on = opt.list().filter((r) => r.inboxEnabled);
    return {
      boot,
      seq,
      states: Object.fromEntries(
        on.map((r) => [r.id, states.get(r.id) || { phase: 'starting', error: '', history: false }])
      ),
      changes: sameBoot
        ? [...changedAt.values()]
            .filter((c) => c.seq > since)
            .map(({ account, chat }) => ({ account, chat }))
        : on.map((r) => ({ account: r.id, chat: '' })),
      recent: sameBoot ? recent.filter((e) => e.seq > since) : [],
      typing: sameBoot
        ? [...typing.values()]
            .filter((t) => t.seq > since)
            .map(({ account, chat, on, user, name, avatar }) => ({
              account,
              chat,
              on,
              user,
              name,
              avatar,
            }))
        : [],
    };
  }

  /** Web gọi và chờ: có tin mới thì trả lời ngay, không có thì trả lời rỗng sau ít giây. */
  async function waitForInboxEvents(
    since: number,
    clientBoot: string,
    onClose: (fn: () => void) => void
  ): Promise<InboxEvents> {
    const sameBoot = clientBoot === boot;
    const now = collect(since, sameBoot);
    const news = now.changes.length + now.recent.length + now.typing.length;
    if (!sameBoot || news > 0) return now;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(hold);
        waiters.delete(done);
        resolve();
      };
      const hold = setTimeout(done, inboxTiming.hold);
      waiters.add(done);
      onClose(done);
    });
    return collect(since, true);
  }

  function startPersonalInboxes(): void {
    // Chờ một chút để tiến trình của lần chạy trước kịp tắt hẳn
    const on = opt.list().filter((r) => r.inboxEnabled);
    on.forEach((r, i) => {
      setTimeout(() => void resume(r.id), inboxTiming.firstStart + i * inboxTiming.startGap);
    });
  }

  async function stopPersonalInboxes(): Promise<void> {
    await Promise.all([...sessions.keys()].map(stopSession));
  }

  return {
    platform: opt.platform,
    maxText: opt.maxText,
    setInboxListener,
    enableInbox,
    submitInboxPin,
    signIn,
    startLink,
    endLink,
    unlinkInbox,
    disableInbox,
    forgetInbox,
    reloginInbox,
    restartInbox,
    inboxReady,
    inboxAsk,
    inboxTell,
    inboxHasHistory,
    inboxChats,
    inboxMessages,
    inboxMembers,
    inboxSearch,
    inboxOpen,
    inboxPerson,
    inboxRename,
    inboxGroupLink,
    inboxSend,
    inboxSendMedia,
    inboxMessage,
    inboxStickerPacks,
    inboxStickerPack,
    inboxReact,
    inboxRemove,
    inboxRead,
    inboxMedia,
    inboxPresence,
    waitForInboxEvents,
    startPersonalInboxes,
    stopPersonalInboxes,
  };
}
