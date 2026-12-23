import { fetchWithAuth, getWorkerBaseUrl } from '@/config/firebase';

/** Bản worker mà hộp thư cần, cũ hơn thì vẫn chạy nhưng thiếu số tin và báo tin ngay. */
export const FACEBOOK_WORKER_VERSION = 16;
/** Từ bản này mới có đăng bài và bình luận */
export const FACEBOOK_POSTS_VERSION = 17;

export interface FacebookStatus {
  version?: number;
  appId: string;
  hasSecret: boolean;
  configId: string;
  connected: boolean;
  needsReconnect: boolean;
  userName: string;
  expiresAt: number;
  /** Nick đã cho app quyền đăng bài, quyền đọc và trả lời bình luận */
  canPost?: boolean;
  canComment?: boolean;
  pages: Array<{ id: string; name: string; enabled: boolean }>;
}

export interface FacebookConversation {
  id: string;
  pageId: string;
  pageName: string;
  customerId: string;
  customerName: string;
  lastText: string;
  lastFromCustomer: boolean;
  updatedAt: number;
  /** Giờ các tin khách nhắn mà Trang chưa trả lời. Worker bản cũ không gửi */
  unanswered?: number[];
  unansweredMore?: boolean;
  lastCustomerAt?: number;
}

/** Đánh dấu riêng của TeleHub, lưu trên worker nên PC và điện thoại thấy giống nhau. */
export interface FacebookFlags {
  pinned?: boolean;
  archived?: boolean;
  /** Giờ hết tắt thông báo, -1 = tắt hẳn */
  mutedUntil?: number;
  doneAt?: number;
  marked?: boolean;
  blocked?: boolean;
  spam?: boolean;
}
export type FacebookFlagPatch = Omit<FacebookFlags, 'blocked' | 'spam'>;
export type FacebookModeration = 'block' | 'unblock' | 'spam';

interface ConversationList {
  items: FacebookConversation[];
  after: string;
  /** Worker bản cũ không gửi */
  flags?: Record<string, FacebookFlags>;
}

export interface FacebookEvents {
  boot: string;
  seq: number;
  /** Các Trang có thay đổi */
  pages: string[];
  commentPages?: string[];
  /** Trang đang phải kiểm tra thưa: id → số giây */
  slow: Record<string, number>;
  needsReconnect: boolean;
}

export interface FacebookMessage {
  id: string;
  text: string;
  fromCustomer: boolean;
  senderName: string;
  createdAt: number;
  attachments: Array<{ kind: 'image' | 'video' | 'file'; url: string; name: string }>;
  replyToId?: string;
  pageReaction?: string;
  customerReaction?: string;
  /** Chỉ có trên web: tin vừa bấm gửi, đang chờ Facebook nhận */
  pending?: boolean;
}

export interface FacebookPost {
  id: string;
  pageId: string;
  pageName: string;
  message: string;
  createdAt: number;
  /** 0 = đã đăng */
  scheduledAt: number;
  permalink: string;
  picture: string;
  comments: number;
  reactions: number;
  shares: number;
}

export interface FacebookPostJob {
  state: 'running' | 'done' | 'failed';
  step: string;
  postId: string;
  error: string;
  /** Mất liên lạc giữa chừng: có thể bài đã lên rồi */
  unsure: boolean;
  warning: string;
}

export interface FacebookComment {
  id: string;
  text: string;
  fromPage: boolean;
  /** Rỗng = Facebook không cho biết tên */
  authorName: string;
  createdAt: number;
  image: string;
  link: string;
  likes: number;
  likedByPage: boolean;
  hidden: boolean;
  canPrivateReply: boolean;
  replies: FacebookComment[];
}
export type FacebookCommentAction = 'like' | 'unlike' | 'hide' | 'unhide' | 'delete' | 'edit';

export type FacebookPersonalAuthMethod = 'cookie' | 'token' | 'both';
export type FacebookPersonalStatus = 'live' | 'checkpoint' | 'expired' | 'error';
export type FacebookPersonalProxyType = 'http' | 'https' | 'socks5';

export interface FacebookPersonalProxyInput {
  enabled: boolean;
  type: FacebookPersonalProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface FacebookPersonalProxyTestResult {
  ip: string;
  country: string;
  isp: string;
  latencyMs: number;
  summary: string;
}

export interface FacebookPersonalAccount {
  id: string;
  uid: string;
  name: string;
  username: string;
  profileUrl: string;
  hasAvatar: boolean;
  authMethod: FacebookPersonalAuthMethod;
  hasCookie: boolean;
  hasToken: boolean;
  hasDtsg: boolean;
  cookiePreview: string;
  cookieKeys: string[];
  missingDeviceCookies: string[];
  tokenPreview: string;
  userAgent: string;
  proxyEnabled: boolean;
  proxySummary: string;
  proxyType: FacebookPersonalProxyType | '';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyHasAuth: boolean;
  note: string;
  tokenAppName: string;
  scopes: string[];
  status: FacebookPersonalStatus;
  lastError: string;
  addedAt: number;
  updatedAt: number;
  lastCheckedAt: number;
  cookieUpdatedAt: number;
  /** Worker bản cũ không gửi */
  inboxEnabled?: boolean;
}

export interface UploadedFile {
  filename: string;
  mimeType: string;
  name: string;
}

/** Không nhận được trả lời của worker, nên không biết việc đã xong hay chưa. */
export class WorkerUnreachableError extends Error {}

/** Worker trên điện thoại đang chạy bản cũ, chưa có phần Facebook. */
export class WorkerOutdatedError extends Error {
  constructor() {
    super('Worker trên điện thoại chưa cập nhật phần Facebook');
  }
}

export async function call<T>(
  path: string,
  body?: unknown,
  timeoutMs = 60_000,
  abort = new AbortController()
): Promise<T> {
  let res: Response;
  const timer = window.setTimeout(() => abort.abort(), timeoutMs);
  try {
    res = await fetchWithAuth(`${getWorkerBaseUrl()}/api/facebook/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abort.signal,
    });
  } catch {
    window.clearTimeout(timer);
    throw new WorkerUnreachableError('Không kết nối được worker trên điện thoại');
  }
  const data = (await res.json().catch(() => null)) as { result?: T; error?: string } | null;
  window.clearTimeout(timer);
  if (res.status === 404 && !data) throw new WorkerOutdatedError();
  if (!data) throw new WorkerUnreachableError(`Worker báo lỗi HTTP ${res.status}`);
  if (!res.ok) throw new Error(data.error || `Worker báo lỗi HTTP ${res.status}`);
  return data.result as T;
}

export const qs = (params: Record<string, string>) => new URLSearchParams(params).toString();

export const facebookApi = {
  status: () => call<FacebookStatus>('status'),
  saveConfig: (input: { appId: string; appSecret: string; configId: string }) =>
    call<FacebookStatus>('config', input),
  /** full = xin thêm quyền đăng bài và bình luận */
  loginUrl: (redirectUri: string, full = false) =>
    call<{ url: string }>('login-url', { redirectUri, full }),
  completeLogin: (code: string, state: string) =>
    call<FacebookStatus>('login-complete', { code, state }),
  connectToken: (token: string) => call<FacebookStatus>('connect-token', { token }),
  refreshPages: () => call<FacebookStatus>('refresh-pages', {}),
  setPages: (enabledIds: string[]) => call<FacebookStatus>('pages', { enabledIds }),
  disconnect: () => call<{ revoked: boolean; status: FacebookStatus }>('disconnect', {}),
  conversations: (pageId: string, after = '') =>
    call<ConversationList>(`conversations?${qs({ pageId, after })}`),
  /** Chờ tin mới: worker giữ yêu cầu tới khi có thay đổi, tối đa khoảng 25 giây */
  events: (since: number, boot: string, active: boolean, abort: AbortController) =>
    call<FacebookEvents>(
      `events?${qs({ since: String(since), boot, active: active ? '1' : '0' })}`,
      undefined,
      45_000,
      abort
    ),
  messages: (pageId: string, conversationId: string) =>
    call<FacebookMessage[]>(`messages?${qs({ pageId, conversationId })}`),
  avatars: (pageId: string, ids: string[]) =>
    call<{ urls: Record<string, string>; reason: string }>(
      `avatars?${qs({ pageId, ids: ids.join(',') })}`
    ),
  send: (pageId: string, customerId: string, text: string, replyToId = '') =>
    call<{ messageId: string }>('send', { pageId, customerId, text, replyToId }),
  sendAttachment: (
    pageId: string,
    customerId: string,
    file: { filename: string; mimeType: string; name: string }
  ) => call<{ messageId: string }>('send-attachment', { pageId, customerId, ...file }, 120_000),
  react: (pageId: string, customerId: string, messageId: string, reaction: string) =>
    call<null>('react', { pageId, customerId, messageId, reaction }),
  setFlags: (pageId: string, conversationId: string, patch: FacebookFlagPatch) =>
    call<FacebookFlags>('flags', { pageId, conversationId, ...patch }),
  moderate: (
    pageId: string,
    conversationId: string,
    customerId: string,
    kind: FacebookModeration
  ) => call<FacebookFlags>('moderate', { pageId, conversationId, customerId, kind }),
  seen: (pageId: string, customerId: string) => call<null>('seen', { pageId, customerId }),

  posts: (pageId: string, kind: 'published' | 'scheduled', after = '') =>
    call<{ items: FacebookPost[]; after: string }>(`posts?${qs({ pageId, kind, after })}`),
  /** Gọi lại cùng jobId thì worker không đăng thêm lần nữa */
  createPost: (input: {
    jobId: string;
    pageId: string;
    message: string;
    files: UploadedFile[];
    scheduleAt: number;
    firstComment: string;
  }) => call<FacebookPostJob>('posts/create', input),
  postJob: (id: string) => call<FacebookPostJob>(`posts/job?${qs({ id })}`),
  updatePost: (
    pageId: string,
    postId: string,
    patch: { message?: string; scheduleAt?: number; publishNow?: boolean }
  ) => call<null>('posts/update', { pageId, postId, ...patch }),
  deletePost: (pageId: string, postId: string) => call<null>('posts/delete', { pageId, postId }),

  recentComments: (pageId: string) =>
    call<{
      posts: Array<{ post: FacebookPost; comments: FacebookComment[] }>;
      done: Record<string, number>;
    }>(`comments/recent?${qs({ pageId })}`),
  postComments: (pageId: string, postId: string, after = '') =>
    call<{ comments: FacebookComment[]; after: string; done: Record<string, number> }>(
      `comments/post?${qs({ pageId, postId, after })}`
    ),
  writeComment: (pageId: string, targetId: string, text: string, photo?: UploadedFile) =>
    call<{ id: string }>('comments/write', { pageId, targetId, text, photo }, 120_000),
  privateReply: (pageId: string, commentId: string, text: string) =>
    call<null>('comments/private', { pageId, commentId, text }),
  actOnComment: (pageId: string, commentId: string, action: FacebookCommentAction, text = '') =>
    call<null>('comments/act', { pageId, commentId, action, text }),
  /** commentId rỗng = mọi bình luận của Trang tới giờ đó */
  commentsDone: (pageId: string, commentId: string, at: number) =>
    call<null>('comments/done', { pageId, commentId, at }),

  // Nick cá nhân (Cookie / Access Token)
  personalList: () => call<FacebookPersonalAccount[]>('personal'),
  personalTestProxy: (proxy: string | FacebookPersonalProxyInput, accountId?: string) =>
    call<FacebookPersonalProxyTestResult>('personal/test-proxy', { proxy, accountId }, 30_000),
  personalLogin: (input: {
    mode: FacebookPersonalAuthMethod;
    cookie?: string;
    token?: string;
    note?: string;
    userAgent?: string;
    proxy?: string | FacebookPersonalProxyInput | null;
    accountId?: string;
  }) =>
    call<{
      account: FacebookPersonalAccount;
      updated: boolean;
      accounts: FacebookPersonalAccount[];
    }>('personal/login', input),
  personalCheck: (id: string) =>
    call<{ account: FacebookPersonalAccount; accounts: FacebookPersonalAccount[] }>(
      'personal/check',
      { id }
    ),
  personalUpdate: (
    id: string,
    patch: {
      note?: string;
      userAgent?: string;
      proxy?: string | FacebookPersonalProxyInput | null;
      clearCookie?: boolean;
      clearToken?: boolean;
    }
  ) =>
    call<{ account: FacebookPersonalAccount; accounts: FacebookPersonalAccount[] }>(
      'personal/update',
      { id, ...patch }
    ),
  personalDelete: (id: string) =>
    call<{ deleted: boolean; accounts: FacebookPersonalAccount[] }>('personal/delete', { id }),
};

export const facebookInboxUrl = (pageId: string): string =>
  `https://business.facebook.com/latest/inbox/all?asset_id=${encodeURIComponent(pageId)}`;

/** Ảnh đại diện của Trang là công khai, trình duyệt tải thẳng, không cần mã truy cập. */
export const facebookPagePicture = (pageId: string): string =>
  `https://graph.facebook.com/${encodeURIComponent(pageId)}/picture?type=normal`;

/** Ảnh đại diện nick cá nhân đi qua worker proxy để không lộ token/cookie ra trình duyệt. */
export const facebookPersonalAvatarUrl = (
  id: string,
  idToken: string,
  cacheVersion?: number
): string => {
  const v = cacheVersion ? `&v=${encodeURIComponent(String(cacheVersion))}` : '';
  return `${getWorkerBaseUrl()}/api/facebook/personal/${encodeURIComponent(id)}/avatar?token=${encodeURIComponent(idToken)}${v}`;
};
