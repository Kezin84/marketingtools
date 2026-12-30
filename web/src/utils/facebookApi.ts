import type { AutoReplySettingsDoc, VoiceInfo } from '@/types';
import type { AutoReplyStatus } from '@/utils/autoReplyMenu';
import { fetchWithAuth, getWorkerBaseUrl } from '@/config/firebase';
import { rememberTook } from '@/utils/sendNotes';

/** Bản worker mà hộp thư cần, cũ hơn thì vẫn chạy nhưng thiếu số tin và báo tin ngay. */
export const FACEBOOK_WORKER_VERSION = 16;
/** Từ bản này mới có đăng bài và bình luận */
export const FACEBOOK_POSTS_VERSION = 17;
export const FACEBOOK_EXTRAS_VERSION = 25;
export const FACEBOOK_SEEN_VERSION = 30;
export const FACEBOOK_CALLS_VERSION = 31;
/** Từ bản này có lấy danh sách Trang trực tiếp từ nick cá nhân dùng cookie */
export const FACEBOOK_COOKIE_PAGES_VERSION = 32;
/** Từ bản này Trang cookie đăng được bài lên tường và đọc, trả lời bình luận */
export const FACEBOOK_COOKIE_POST_COMMENT_VERSION = 33;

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
  pages: Array<{
    id: string;
    name: string;
    enabled: boolean;
    calls?: boolean;
    /** false = Trang lấy từ nick cookie, chưa nối API */
    hasApi?: boolean;
    /** Các nick cá nhân quản lý Trang này qua cookie */
    viaNickIds?: string[];
  }>;
}

export interface FacebookConversation {
  id: string;
  pageId: string;
  pageName: string;
  customerId: string;
  customerName: string;
  /** Tên trên Facebook, khi customerName là tên mình tự đặt */
  realName?: string;
  lastText: string;
  lastFromCustomer: boolean;
  updatedAt: number;
  /** Giờ các tin khách nhắn mà Trang chưa trả lời. Worker bản cũ không gửi */
  unanswered?: number[];
  unansweredMore?: boolean;
  lastCustomerAt?: number;
}

/** Đánh dấu riêng của SUPER SONAI, lưu trên worker nên PC và điện thoại thấy giống nhau. */
export interface FacebookFlags {
  pinned?: boolean;
  archived?: boolean;
  /** Giờ hết tắt thông báo, -1 = tắt hẳn */
  mutedUntil?: number;
  doneAt?: number;
  /** Đã mở xem tới tin có giờ này, vẫn có thể chưa trả lời */
  seenAt?: number;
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
  attachments: Array<{
    kind: 'image' | 'video' | 'file';
    url: string;
    name: string;
    /** Chỉ có trên web: tin thoại vừa gửi */
    voice?: VoiceInfo;
  }>;
  replyToId?: string;
  pageReaction?: string;
  customerReaction?: string;
  /** Tin do AI hoặc phần tự động gửi. Worker cũ không gửi */
  sentBy?: string;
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

/** Một lượt đăng nhập nick cá nhân bằng mã QR */
export interface FacebookQr {
  job: string;
  status: 'waiting' | 'finishing' | 'done' | 'expired' | 'declined' | 'failed';
  url: string;
  code: string;
  secondsLeft: number;
  error: string;
  account: FacebookPersonalAccount | null;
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
  /** Theo mã Trang: nick có quản lý Trang đó không. Worker bản cũ không gửi */
  pageRoles?: Record<string, { manages: boolean; at: number }>;
}

export interface TaggedItem {
  id: string;
  name: string;
}
/** Phần gắn thêm vào bài đăng */
export interface PostExtras {
  /** Trang được nhắc tên (bài của Trang) hoặc bạn bè đi cùng (bài của nick) */
  tags: TaggedItem[];
  /** Vị trí là một Trang Facebook có địa chỉ */
  place: TaggedItem | null;
  /** Mã cảm xúc của Facebook */
  feeling: string;
}
export interface FoundPage extends TaggedItem {
  address: string;
}

export interface UploadedFile {
  filename: string;
  mimeType: string;
  name: string;
  /** Mô tả ảnh cho người khiếm thị */
  alt?: string;
  /** Có thì gửi như tin thoại, không phải tệp đính kèm */
  voice?: VoiceInfo;
}

/** Bài đăng lên tường nick cá nhân */
export interface PersonalPost {
  id: string;
  accountId: string;
  /** remind = tới giờ thì nhắc, người dùng tự đăng. auto = worker tự đăng bằng cookie */
  mode: 'remind' | 'auto';
  text: string;
  files: UploadedFile[];
  audience: 'EVERYONE' | 'FRIENDS' | 'SELF';
  at: number;
  createdAt: number;
  doneAt: number;
  state: 'scheduled' | 'running' | 'due' | 'done' | 'failed';
  error: string;
  /** Mất liên lạc giữa chừng: có thể bài đã lên rồi */
  unsure: boolean;
  url: string;
  extras?: PostExtras;
}

/** Bài được bình luận định kỳ cho nổi lên lại */
export type BumpPlace = 'group' | 'page' | 'nick';
export interface BumpActor {
  kind: 'nick' | 'page';
  id: string;
  /** Nick đang quản lý Trang */
  via: string;
}
export interface Sticker {
  id: string;
  label: string;
  url: string;
}
export interface StickerPack {
  id: string;
  name: string;
  icon: string;
}
export interface BumpLine {
  id: string;
  text: string;
  file: UploadedFile | null;
  sticker: Sticker | null;
}
/** Phần người dùng sửa được */
export interface BumpSetup {
  mode: 'auto' | 'remind';
  actors: BumpActor[];
  lines: BumpLine[];
  everyHours: number;
  perDay: number;
  fromHour: number;
  toHour: number;
}
export interface BumpPost extends BumpSetup {
  id: string;
  url: string;
  place: BumpPlace;
  placeName: string;
  pageId: string;
  readerId: string;
  text: string;
  picture: string;
  createdAt: number;
  on: boolean;
  nextAt: number;
  lastAt: number;
  error: string;
  due: { actor: BumpActor | null; lineId: string; text: string } | null;
}
export interface BumpLog {
  id: string;
  postId: string;
  actorKey: string;
  actorName: string;
  text: string;
  media: '' | 'photo' | 'video' | 'sticker';
  at: number;
  state: 'done' | 'failed' | 'unsure' | 'skipped';
  error: string;
  url: string;
  by: 'auto' | 'trial' | 'remind';
}
export interface BumpState {
  posts: BumpPost[];
  log: BumpLog[];
  proven: Record<string, BumpPlace[]>;
  stopped: Record<string, { at: number; reason: string }>;
  /** Mã bài đang được chấm */
  running: string;
  limits: { perActorDay: number; perPostDay: number; minEveryHours: number };
}

export type StoryKind = 'story' | 'reel';
/** Một story hoặc reel của một acc. Các acc cùng lượt đăng có chung batchId */
export interface StoryJob {
  id: string;
  batchId: string;
  kind: StoryKind;
  target: 'page' | 'nick';
  targetId: string;
  targetName: string;
  text: string;
  files: UploadedFile[];
  at: number;
  gapMs: number;
  createdAt: number;
  doneAt: number;
  /** due = nick cá nhân tới giờ, chờ mình tự đăng */
  state: 'scheduled' | 'running' | 'due' | 'done' | 'failed';
  step: string;
  error: string;
  /** Mất liên lạc giữa chừng: có thể đã lên rồi */
  unsure: boolean;
  warning: string;
  url: string;
}

export interface PersonalComment {
  id: string;
  /** Rỗng = bình luận gốc */
  parentId: string;
  /** Rỗng = vừa gửi từ đây, chưa trả lời tiếp được */
  feedbackId: string;
  authorId: string;
  authorName: string;
  mine: boolean;
  text: string;
  hasMedia: boolean;
  createdAt: number;
}

export interface PersonalWallPost {
  id: string;
  url: string;
  text: string;
  createdAt: number;
  /** 0 = mới thấy bài, chưa đọc bình luận */
  readAt: number;
  error: string;
  comments: PersonalComment[];
}

/** Nhóm mà nick hoặc Trang đã tham gia */
export interface JoinedGroups {
  groups: Array<{ id: string; name: string; url: string }>;
  /** false = có thể còn nhóm chưa đọc được, lý do ở note */
  complete: boolean;
  note: string;
}

export interface PersonalWall {
  readAt: number;
  posts: PersonalWallPost[];
}

/** Không nhận được trả lời của worker, nên không biết việc đã xong hay chưa. */
export class WorkerUnreachableError extends Error {}

/** Worker trên điện thoại đang chạy bản cũ, chưa có phần được gọi. */
export class WorkerOutdatedError extends Error {
  constructor() {
    super('Điện thoại đang chạy bản cũ, chưa có phần này');
  }
}

/** path tính từ /api/ của worker */
export async function callWorker<T>(
  path: string,
  body?: unknown,
  timeoutMs = 60_000,
  abort = new AbortController()
): Promise<T> {
  let res: Response;
  const timer = window.setTimeout(() => abort.abort(), timeoutMs);
  // Kẹt ở bước lấy phiên đăng nhập thì cũng phải thôi chờ, không thì phần nghe tin đứng luôn
  const stopped = new Promise<never>((_, reject) => {
    const stop = (): void => reject(new Error('Đã thôi chờ'));
    if (abort.signal.aborted) stop();
    else abort.signal.addEventListener('abort', stop, { once: true });
  });
  try {
    res = await Promise.race([
      fetchWithAuth(`${getWorkerBaseUrl()}/api/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: abort.signal,
      }),
      stopped,
    ]);
  } catch {
    window.clearTimeout(timer);
    throw new WorkerUnreachableError('Không kết nối được điện thoại');
  }
  const data = (await res.json().catch(() => null)) as { result?: T; error?: string } | null;
  window.clearTimeout(timer);
  if (res.status === 404 && !data) throw new WorkerOutdatedError();
  if (!data) throw new WorkerUnreachableError(`Điện thoại báo lỗi HTTP ${res.status}`);
  if (!res.ok) throw new Error(data.error || `Điện thoại báo lỗi HTTP ${res.status}`);
  rememberTook(data.result, res);
  return data.result as T;
}

export const call = <T>(
  path: string,
  body?: unknown,
  timeoutMs?: number,
  abort?: AbortController
): Promise<T> => callWorker<T>(`facebook/${path}`, body, timeoutMs, abort);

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
  removeCookiePage: (pageId: string) => call<FacebookStatus>('pages/remove', { pageId }),
  /** Bật, tắt gọi điện cho một Trang. base = địa chỉ web để Meta báo cuộc gọi về */
  setPageCalls: (pageId: string, on: boolean, base: string) =>
    call<FacebookStatus>('page-calls', { pageId, on, base }),
  disconnect: () => call<{ revoked: boolean; status: FacebookStatus }>('disconnect', {}),
  conversations: (pageId: string, after = '') =>
    call<ConversationList>(`conversations?${qs({ pageId, after })}`),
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
  /** Chỉ ẩn khỏi SUPER SONAI, trên Facebook vẫn còn */
  hideMessage: (pageId: string, messageId: string) =>
    call<null>('messages/hide', { pageId, messageId }),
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
    call<{ items: FacebookPost[]; after: string }>(`posts?${qs({ pageId, kind, after })}`, undefined, 120_000),
  /** Tìm Trang để gắn thẻ hoặc làm vị trí. q là tên, link hoặc mã số */
  findPages: (q: string, places: boolean) =>
    call<{ items: FoundPage[]; note: string }>(
      `pages/find?${qs({ q, places: places ? '1' : '' })}`
    ),
  /** Gọi lại cùng jobId thì worker không đăng thêm lần nữa */
  createPost: (input: {
    jobId: string;
    pageId: string;
    message: string;
    files: UploadedFile[];
    scheduleAt: number;
    firstComment: string;
    extras: PostExtras;
  }) => call<FacebookPostJob>('posts/create', input),
  postJob: (id: string) => call<FacebookPostJob>(`posts/job?${qs({ id })}`),
  updatePost: (
    pageId: string,
    postId: string,
    patch: { message?: string; scheduleAt?: number; publishNow?: boolean }
  ) => call<null>('posts/update', { pageId, postId, ...patch }),
  deletePost: (pageId: string, postId: string) => call<null>('posts/delete', { pageId, postId }),

  autoReply: () => call<AutoReplyStatus>('auto-reply'),
  saveAutoReply: (settings: AutoReplySettingsDoc) =>
    call<AutoReplySettingsDoc>('auto-reply/settings', { settings }),

  stories: () => call<StoryJob[]>('stories'),
  /** Gọi lại cùng batchId thì worker trả về lượt đã có, không đăng thêm */
  createStories: (input: {
    batchId: string;
    kind: StoryKind;
    targets: Array<{ type: 'page' | 'nick'; id: string }>;
    text: string;
    files: UploadedFile[];
    /** 0 = ngay bây giờ */
    at: number;
    gapMinutes: number;
  }) => call<StoryJob[]>('stories/create', input),
  deleteStories: (ids: string[]) => call<null>('stories/delete', { ids }),
  retryStories: (ids: string[]) => call<null>('stories/retry', { ids }),
  doneStory: (id: string) => call<null>('stories/done', { id }),

  recentComments: (pageId: string) =>
    call<{
      posts: Array<{ post: FacebookPost; comments: FacebookComment[] }>;
      done: Record<string, number>;
    }>(`comments/recent?${qs({ pageId })}`, undefined, 170_000),
  postComments: (pageId: string, postId: string, after = '') =>
    call<{ comments: FacebookComment[]; after: string; done: Record<string, number> }>(
      `comments/post?${qs({ pageId, postId, after })}`,
      undefined,
      90_000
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
  personalExportSession: (id: string) =>
    call<{
      id: string;
      uid: string;
      name: string;
      note: string;
      cookie: string;
      proxy: {
        enabled: true;
        type: 'http' | 'https' | 'socks5';
        host: string;
        port: number;
        username?: string;
        password?: string;
      } | null;
    }>('personal/export-session', { id }, 25_000),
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
  personalQrStart: (input: {
    accountId?: string;
    note?: string;
    userAgent?: string;
    proxy?: FacebookPersonalProxyInput;
  }) => call<FacebookQr>('personal/qr/start', input),
  personalQrStatus: (job: string) => call<FacebookQr>('personal/qr/status', { job }, 15_000),
  personalQrCancel: (job: string) => call<null>('personal/qr/cancel', { job }, 15_000),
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
  personalPosts: () => call<PersonalPost[]>('personal/posts'),
  createPersonalPost: (
    input: Pick<
      PersonalPost,
      'id' | 'accountId' | 'mode' | 'text' | 'files' | 'audience' | 'at' | 'extras'
    >
  ) => call<PersonalPost>('personal/posts/create', input),
  /** Chỉ sửa được bài chưa tới giờ */
  updatePersonalPost: (id: string, patch: { at?: number; text?: string }) =>
    call<PersonalPost>('personal/posts/update', { id, ...patch }),
  deletePersonalPost: (id: string) => call<null>('personal/posts/delete', { id }),
  donePersonalPost: (id: string) => call<null>('personal/posts/done', { id }),
  bump: () => call<BumpState>('bump'),
  addBump: (input: { pageId: string; postId: string } | { nickId: string; url: string }) =>
    call<BumpPost>('bump/add', input, 90_000),
  saveBump: (id: string, patch: Partial<BumpSetup> & { on?: boolean }) =>
    call<BumpPost>('bump/save', { id, patch }),
  deleteBump: (id: string) => call<null>('bump/delete', { id }),
  /** Gửi thật một bình luận */
  trialBump: (id: string, actor: BumpActor, lineId: string) =>
    call<BumpLog>('bump/trial', { id, actor, lineId }, 240_000),
  answerBump: (id: string, done: boolean) => call<BumpPost>('bump/answer', { id, done }),
  resumeBump: (key: string) => call<null>('bump/resume', { key }),
  stickers: (input: { nickId: string; packId?: string; query?: string }) =>
    call<{ packs?: StickerPack[]; stickers?: Sticker[] }>('bump/stickers', input, 90_000),
  personalGroups: (id: string) => call<JoinedGroups>('personal/groups', { id }, 170_000),
  checkPageRole: (id: string, pageId: string) =>
    call<FacebookPersonalAccount[]>('personal/page-role', { id, pageId }, 170_000),
  /** Đọc danh sách Trang mà nick cá nhân đang quản lý bằng cookie */
  importNickPages: (id: string) =>
    call<{
      found: number;
      added: number;
      pages: Array<{ id: string; profileId: string; name: string }>;
      status: FacebookStatus;
      accounts: FacebookPersonalAccount[];
    }>('personal/pages', { id }, 170_000),
  /** id = nick đang quản lý Trang */
  pageGroups: (id: string, pageId: string) =>
    call<JoinedGroups>('personal/page-groups', { id, pageId }, 170_000),
  personalWall: (id: string) => call<PersonalWall>(`personal/comments?${qs({ id })}`),
  refreshPersonalWall: (id: string) =>
    call<PersonalWall>('personal/comments/refresh', { id }, 170_000),
  addPersonalWallPost: (id: string, url: string) =>
    call<PersonalWall>('personal/comments/add', { id, url }),
  reloadPersonalWallPost: (id: string, postId: string) =>
    call<PersonalWall>('personal/comments/reload', { id, postId }),
  replyPersonalComment: (
    id: string,
    input: { postId: string; commentId: string; text: string; photo?: UploadedFile }
  ) =>
    call<PersonalWall>('personal/comments/reply', { id, ...input }, input.photo ? 180_000 : 90_000),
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
