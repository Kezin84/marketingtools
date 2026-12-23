import crypto from 'node:crypto';
import { env } from '../config/env';
import { dispatchPushNotification, getNotificationSettings } from '../db/firebase';
import { formatExternalPushNotification } from '../utils/notificationFormat';
import {
  dropCommentCache,
  keepCommentCache,
  peekComments,
  recentComments,
} from './facebookComments';
import {
  canReadComments,
  dropListCache,
  ensureScopes,
  flagsOf,
  keepListCache,
  listConversations,
  peekConversations,
  setFlagsListener,
  type FacebookConversation,
} from './facebookService';
import {
  getFacebookState,
  isCommentKey,
  type FacebookFlags,
  type FacebookPage,
} from './facebookStore';
import { FacebookError, pageUsage } from './graphClient';

/**
 * Canh tin nhắn và bình luận mới của các Trang ngay trên máy chạy worker: có tin thì báo cho web đang mở và gửi thông báo.
 * Facebook giới hạn số lần gọi theo số khách của Trang, nên càng gần hết hạn mức thì hỏi càng thưa.
 */
export const watchTiming = {
  tick: 1_000,
  /** Có người đang mở web */
  active: 5_000,
  /** Không ai mở, chỉ cần để gửi thông báo */
  idle: 20_000,
  /** Trang đang bật tự động trả lời thì khách không nên phải chờ lâu */
  autoReply: 8_000,
  commentActive: 30_000,
  commentIdle: 60_000,
  hold: 25_000,
  listenerTtl: 40_000,
  rateLimitPause: 10 * 60_000,
};
const SLOW_MS = 60_000;

type Kind = 'chat' | 'comment';
const keyOf = (kind: Kind, pageId: string): string => `${kind}:${pageId}`;

interface Watched {
  kind: Kind;
  pageId: string;
  busy: boolean;
  checkedAt: number;
  signature: string;
  primed: boolean;
  /** Tin của khách tới giờ này coi như đã báo */
  baseline: number;
  notifiedAt: Map<string, number>;
  failures: number;
  pausedUntil: number;
}

const boot = crypto.randomBytes(6).toString('hex');
const watched = new Map<string, Watched>();
const changedAt = new Map<string, number>();
const waiters = new Set<() => void>();
let seq = 1;
let activeAt = 0;
let timer: NodeJS.Timeout | null = null;

const enabledPages = (): FacebookPage[] => {
  const s = getFacebookState();
  return s.userToken && !s.needsReconnect ? s.pages.filter((p) => p.enabled) : [];
};

interface ChatListener {
  wants: (pageId: string) => boolean;
  onChats: (pageId: string, items: FacebookConversation[]) => void;
}
let chatListener: ChatListener | null = null;
/** Phần tự động trả lời nghe ké danh sách trò chuyện mỗi khi Trang có thay đổi */
export function setChatListener(listener: ChatListener | null): void {
  chatListener = listener;
}

function bump(kind: Kind, pageId: string): void {
  changedAt.set(keyOf(kind, pageId), ++seq);
  for (const wake of [...waiters]) wake();
}

// Facebook tính hạn mức tin nhắn và bình luận riêng nhau
const usageOf = (kind: Kind, pageId: string) =>
  pageUsage(kind === 'chat' ? pageId : `feed:${pageId}`);

function intervalFor(kind: Kind, pageId: string): number {
  const active = Date.now() - activeAt < watchTiming.listenerTtl;
  const base =
    kind === 'chat'
      ? active
        ? watchTiming.active
        : chatListener?.wants(pageId)
          ? watchTiming.autoReply
          : watchTiming.idle
      : active
        ? watchTiming.commentActive
        : watchTiming.commentIdle;
  const used = usageOf(kind, pageId)?.percent || 0;
  if (used >= 90) return Math.max(base, 180_000);
  if (used >= 70) return Math.max(base, SLOW_MS);
  if (used >= 40) return Math.max(base, 20_000);
  return base;
}

function canNotify(f: FacebookFlags | undefined): boolean {
  if (!f) return true;
  const muted = f.mutedUntil === -1 || (f.mutedUntil || 0) > Date.now();
  return !muted && !f.archived && !f.blocked && !f.spam;
}

function notify(n: {
  pageId: string;
  pageName: string;
  name: string;
  text: string;
  tag: string;
  url: string;
}): void {
  const settings = getNotificationSettings();
  if (!settings.notifyDm) return;
  const push = formatExternalPushNotification(settings.displayFormat, {
    accountId: n.pageId,
    isPrivate: true,
    isArchived: false,
    accountNick: n.pageName,
    senderName: n.name,
    chatTitle: n.name,
    messageText: n.text,
  });
  void dispatchPushNotification({
    title: `[${n.pageName}] ${n.name}`,
    body: n.text,
    fcmTitle: push.title,
    fcmBody: push.body,
    fcmEnabled: push.enabled && !push.muted,
    fcmTag: push.groupByChat ? n.tag : `${n.tag}_${Date.now()}`,
    conversationId: '',
    accountId: n.pageId,
    accountNick: n.pageName,
    url: n.url,
  }).catch((err) => console.warn('[Facebook] Lỗi gửi thông báo:', (err as Error).message));
}

interface Incoming {
  id: string;
  at: number;
  alert: () => void;
}

/** Báo những gì mới hơn lần trước. Lần đầu chỉ ghi nhận, không báo lại chuyện cũ. */
function handleIncoming(w: Watched, list: Incoming[]): void {
  if (!w.primed) {
    w.baseline = list.reduce((max, x) => Math.max(max, x.at), 0);
    w.primed = true;
    return;
  }
  for (const x of list) {
    if (x.at <= (w.notifiedAt.get(x.id) ?? w.baseline)) continue;
    w.notifiedAt.set(x.id, x.at);
    x.alert();
  }
}

async function loadChats(pageId: string): Promise<Incoming[]> {
  dropListCache(pageId);
  const { items } = await listConversations(pageId);
  chatListener?.onChats(pageId, items);
  const flags = flagsOf(pageId);
  return items.map((c: FacebookConversation) => ({
    id: c.id,
    at: c.lastCustomerAt,
    alert: () => {
      if (!c.lastFromCustomer || !canNotify(flags[c.id])) return;
      notify({
        pageId,
        pageName: c.pageName,
        name: c.customerName,
        text: c.lastText,
        tag: `fb_${c.id}`,
        url: `/facebook?conv=${encodeURIComponent(c.id)}`,
      });
    },
  }));
}

async function loadComments(pageId: string): Promise<Incoming[]> {
  dropCommentCache(pageId);
  const { posts } = await recentComments(pageId);
  return posts.flatMap(({ post, comments }) =>
    comments
      .flatMap((top) => [top, ...top.replies].map((c) => ({ c, top })))
      .filter(({ c }) => !c.fromPage)
      .map(({ c, top }) => ({
        id: c.id,
        at: c.createdAt,
        alert: () =>
          notify({
            pageId,
            pageName: post.pageName,
            name: c.authorName || 'Khách Facebook',
            text: `💬 ${c.text || '[Ảnh hoặc nhãn dán]'}`,
            tag: `fbc_${c.id}`,
            url: `/facebook/comments?page=${pageId}&post=${post.id}&comment=${top.id}`,
          }),
      }))
  );
}

const SOURCES: Record<
  Kind,
  {
    peek: (pageId: string) => Promise<string>;
    keep: (pageId: string) => void;
    load: (pageId: string) => Promise<Incoming[]>;
  }
> = {
  chat: { peek: peekConversations, keep: keepListCache, load: loadChats },
  comment: { peek: peekComments, keep: keepCommentCache, load: loadComments },
};

async function check(w: Watched): Promise<void> {
  const { kind, pageId } = w;
  const source = SOURCES[kind];
  w.busy = true;
  w.checkedAt = Date.now();
  try {
    const signature = await source.peek(pageId);
    if (w.primed && signature === w.signature) {
      source.keep(pageId);
    } else {
      const first = !w.primed;
      handleIncoming(w, await source.load(pageId));
      w.signature = signature;
      if (!first) bump(kind, pageId);
    }
    w.failures = 0;
  } catch (err) {
    w.failures++;
    const limited = err instanceof FacebookError && err.isRateLimited;
    w.pausedUntil = limited
      ? Math.max(usageOf(kind, pageId)?.blockedUntil || 0, Date.now() + watchTiming.rateLimitPause)
      : Date.now() + Math.min(5 * 60_000, watchTiming.active * 2 ** Math.min(w.failures, 6));
    if (w.failures === 1) {
      const what = kind === 'chat' ? 'tin nhắn' : 'bình luận';
      console.warn(
        `[Facebook] Chưa kiểm tra được ${what} của Trang ${pageId}:`,
        (err as Error).message
      );
    }
  } finally {
    w.busy = false;
  }
}

function tick(): void {
  const kinds: Kind[] = canReadComments() ? ['chat', 'comment'] : ['chat'];
  const wanted = enabledPages().flatMap((p) => kinds.map((kind) => ({ kind, pageId: p.id })));
  const on = new Set(wanted.map((x) => keyOf(x.kind, x.pageId)));
  for (const key of watched.keys()) if (!on.has(key)) watched.delete(key);
  const now = Date.now();
  for (const { kind, pageId } of wanted) {
    const key = keyOf(kind, pageId);
    let w = watched.get(key);
    if (!w) {
      w = {
        kind,
        pageId,
        busy: false,
        checkedAt: 0,
        signature: '',
        primed: false,
        baseline: 0,
        notifiedAt: new Map(),
        failures: 0,
        pausedUntil: 0,
      };
      watched.set(key, w);
    }
    if (!w.busy && now >= w.pausedUntil && now - w.checkedAt >= intervalFor(kind, pageId)) {
      void check(w);
    }
  }
}

export function startFacebookWatcher(): void {
  if (timer || !env.allowedAdminEmail) return;
  setFlagsListener((pageId, id) => bump(isCommentKey(id) ? 'comment' : 'chat', pageId));
  void ensureScopes();
  timer = setInterval(tick, watchTiming.tick);
}

export function stopFacebookWatcher(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

export interface FacebookEvents {
  boot: string;
  seq: number;
  /** Các Trang có thay đổi từ lần hỏi trước */
  pages: string[];
  /** Các Trang có bình luận mới hoặc vừa được xử lý */
  commentPages: string[];
  /** Trang đang phải hỏi thưa vì sắp hết hạn mức: id → số giây */
  slow: Record<string, number>;
  needsReconnect: boolean;
}

function collect(since: number, sameBoot: boolean): FacebookEvents {
  const pages = enabledPages().map((p) => p.id);
  const slow: Record<string, number> = {};
  for (const id of pages) {
    const pausedUntil = watched.get(keyOf('chat', id))?.pausedUntil || 0;
    const wait = Math.max(intervalFor('chat', id), pausedUntil - Date.now());
    if (wait >= SLOW_MS) slow[id] = Math.round(wait / 1000);
  }
  const changed = (kind: Kind) =>
    sameBoot ? pages.filter((id) => (changedAt.get(keyOf(kind, id)) || 0) > since) : pages;
  return {
    boot,
    seq,
    pages: changed('chat'),
    commentPages: canReadComments() ? changed('comment') : [],
    slow,
    needsReconnect: getFacebookState().needsReconnect,
  };
}

/** Web gọi và chờ: có thay đổi thì trả lời ngay, không có thì trả lời rỗng sau ít giây. */
export async function waitForEvents(
  since: number,
  clientBoot: string,
  active: boolean,
  onClose: (fn: () => void) => void
): Promise<FacebookEvents> {
  if (active) activeAt = Date.now();
  const sameBoot = clientBoot === boot;
  const now = collect(since, sameBoot);
  if (!sameBoot || now.pages.length > 0 || now.commentPages.length > 0) return now;
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(hold);
      waiters.delete(done);
      resolve();
    };
    const hold = setTimeout(done, watchTiming.hold);
    waiters.add(done);
    onClose(done);
  });
  if (active) activeAt = Date.now();
  return collect(since, true);
}
