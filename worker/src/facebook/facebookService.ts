import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sentByField, trackSent } from '../autoReply/sentBy';
import { env } from '../config/env';
import type { VoiceInfo } from '../utils/voice';
import { FacebookError, GRAPH_VERSION, graph } from './graphClient';
import {
  getPersonalRecord,
  listPersonalRecords,
  updatePersonalRecord,
} from './facebookPersonalStore';
import {
  isCommentKey,
  clearFacebookConnection,
  deleteCookiePage,
  getFacebookState,
  mergeApiPages,
  updateFacebookState,
  type FacebookFlags,
  type FacebookPage,
} from './facebookStore';

const SCOPES = [
  'pages_show_list',
  'pages_messaging',
  'pages_manage_metadata',
  'pages_read_engagement',
  'business_management',
];
const POST_SCOPES = ['pages_manage_posts', 'pages_read_engagement'];
const COMMENT_SCOPES = ['pages_read_user_content', 'pages_manage_engagement'];
const LOGIN_TTL_MS = 10 * 60_000;
const LIST_CACHE_MS = 8_000;
const MAX_TEXT = 2000;
const AVATAR_TTL_MS = 6 * 60 * 60_000;
const AVATAR_RETRY_MS = 10 * 60_000;
export const MAX_AVATARS = 25;
const MAX_PINS = 10;
const MAX_FLAGS = 3000;
const MAX_HIDDEN = 5000;
const MAX_FILE_MB = 25;

export interface FacebookConversation {
  id: string;
  pageId: string;
  pageName: string;
  customerId: string;
  customerName: string;
  lastText: string;
  lastFromCustomer: boolean;
  updatedAt: number;
  /** Giờ các tin khách nhắn sau câu trả lời cuối của Trang, mới nhất đứng đầu */
  unanswered: number[];
  /** Có thể còn nhiều hơn số đếm được */
  unansweredMore: boolean;
  /** Giờ tin mới nhất của khách, 0 = không có trong các tin gần đây */
  lastCustomerAt: number;
}

export interface FacebookMessage {
  id: string;
  text: string;
  fromCustomer: boolean;
  senderName: string;
  createdAt: number;
  attachments: Array<{ kind: 'image' | 'video' | 'file'; url: string; name: string }>;
  replyToId: string;
  sticker: boolean;
  /** Cảm xúc Trang đã thả */
  pageReaction: string;
  customerReaction: string;
}

const avatarCache = new Map<string, { at: number; url: string; reason: string }>();
const pendingLogins = new Map<string, { redirectUri: string; expiresAt: number }>();
const listCache = new Map<
  string,
  { at: number; value: { items: FacebookConversation[]; after: string } }
>();

export function facebookStatus() {
  const s = getFacebookState();
  return {
    /** Để web biết worker trên điện thoại có đủ chức năng chưa */
    version: 33,
    appId: s.appId,
    hasSecret: Boolean(s.appSecret),
    configId: s.configId,
    connected: Boolean(s.userToken),
    needsReconnect: s.needsReconnect,
    userName: s.userName,
    expiresAt: s.userTokenExpiresAt,
    canPost: hasScopes(POST_SCOPES),
    canComment: hasScopes(COMMENT_SCOPES),
    pages: s.pages.map((p) => ({
      id: p.id,
      name: p.name,
      enabled: p.enabled,
      calls: p.calls === true,
      hasApi: Boolean(p.token),
      viaNickIds: (p.viaNickIds || []).filter((id) => Boolean(getPersonalRecord(id))),
    })),
  };
}

const hasScopes = (wanted: string[]): boolean =>
  wanted.every((x) => getFacebookState().scopes?.includes(x));
export const canReadComments = (): boolean => hasScopes(['pages_read_user_content']);
export const canUsePostApi = (): boolean => hasScopes(POST_SCOPES);
export const canUseCommentApi = (): boolean => hasScopes(COMMENT_SCOPES);
/** Trang có mã truy cập API đang dùng được hay không */
export function hasPageApi(pageId: string): boolean {
  const s = getFacebookState();
  if (!s.userToken || s.needsReconnect) return false;
  return Boolean(s.pages.find((p) => p.id === pageId && p.enabled && p.token));
}

/** Không đọc được thì trả về undefined, không làm hỏng việc đăng nhập. */
async function fetchScopes(userToken: string): Promise<string[] | undefined> {
  try {
    const res = await graph<{ data?: Array<{ permission: string; status: string }> }>(
      'me/permissions',
      { token: userToken, appSecret: getFacebookState().appSecret }
    );
    return (res.data || []).filter((p) => p.status === 'granted').map((p) => p.permission);
  } catch (err) {
    console.warn('[Facebook] Chưa đọc được quyền của app:', (err as Error).message);
    return undefined;
  }
}

/** Kết nối có từ bản cũ thì chưa ghi lại quyền. */
export async function ensureScopes(): Promise<void> {
  const { userToken, scopes } = getFacebookState();
  if (userToken && !scopes) updateFacebookState({ scopes: await fetchScopes(userToken) });
}

export function saveFacebookConfig(input: { appId: string; appSecret: string; configId: string }) {
  const s = getFacebookState();
  if (!/^\d{5,25}$/.test(input.appId)) throw new Error('App ID phải là dãy số');
  if (input.configId && !/^\d{5,25}$/.test(input.configId)) {
    throw new Error('Mã cấu hình (Configuration ID) phải là dãy số');
  }
  if (input.appSecret && !/^[0-9a-f]{32}$/i.test(input.appSecret)) {
    throw new Error('App Secret không đúng dạng (32 ký tự chữ và số)');
  }
  const changedApp = s.appId !== input.appId;
  if (changedApp && !input.appSecret) throw new Error('Đổi App ID thì phải nhập App Secret của app đó');
  if (changedApp && s.userToken) clearFacebookConnection();
  updateFacebookState({
    appId: input.appId,
    configId: input.configId,
    ...(input.appSecret ? { appSecret: input.appSecret } : {}),
  });
  listCache.clear();
}

/** full = xin thêm quyền đăng bài và bình luận */
export function createLoginUrl(redirectUri: string, full = false): string {
  const s = getFacebookState();
  if (!s.appId || !s.appSecret) throw new Error('Chưa nhập App ID và App Secret');
  let target: URL;
  try {
    target = new URL(redirectUri);
  } catch {
    throw new Error('Địa chỉ quay lại không hợp lệ');
  }
  const isLocal = ['localhost', '127.0.0.1'].includes(target.hostname);
  if (target.protocol !== 'https:' && !isLocal) throw new Error('Đăng nhập Facebook cần trang HTTPS');

  const now = Date.now();
  for (const [key, item] of pendingLogins) if (item.expiresAt < now) pendingLogins.delete(key);
  const state = crypto.randomBytes(24).toString('hex');
  pendingLogins.set(state, { redirectUri, expiresAt: now + LOGIN_TTL_MS });

  const url = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  url.searchParams.set('client_id', s.appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('response_type', 'code');
  // "Đăng nhập cho doanh nghiệp" dùng config_id thay cho scope
  if (s.configId) url.searchParams.set('config_id', s.configId);
  else {
    const extra = full || hasScopes(POST_SCOPES) || hasScopes(COMMENT_SCOPES);
    const scopes = extra ? [...SCOPES, ...POST_SCOPES, ...COMMENT_SCOPES] : SCOPES;
    url.searchParams.set('scope', [...new Set(scopes)].join(','));
  }
  // Quyền từng bị từ chối thì Facebook chỉ hỏi lại khi có dòng này
  if (full) url.searchParams.set('auth_type', 'rerequest');
  return url.toString();
}

export async function completeLogin(code: string, state: string): Promise<void> {
  const pending = pendingLogins.get(state);
  pendingLogins.delete(state);
  if (!pending || pending.expiresAt < Date.now()) {
    throw new Error('Phiên đăng nhập đã hết hạn, hãy bấm đăng nhập lại');
  }
  const s = getFacebookState();
  const res = await graph<{ access_token: string }>('oauth/access_token', {
    params: {
      client_id: s.appId,
      client_secret: s.appSecret,
      redirect_uri: pending.redirectUri,
      code,
    },
  });
  await connectWithUserToken(res.access_token);
}

export async function connectWithUserToken(shortToken: string): Promise<void> {
  const { appId, appSecret } = getFacebookState();
  if (!appId || !appSecret) throw new Error('Chưa nhập App ID và App Secret');
  const long = await graph<{ access_token: string; expires_in?: number }>('oauth/access_token', {
    params: {
      grant_type: 'fb_exchange_token',
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortToken,
    },
  });
  const token = long.access_token;
  const me = await graph<{ id: string; name: string }>('me', {
    token,
    appSecret,
    params: { fields: 'id,name' },
  });
  const [pages, scopes] = await Promise.all([fetchPages(token), fetchScopes(token)]);
  updateFacebookState({
    scopes,
    userId: me.id,
    userName: me.name,
    userToken: token,
    userTokenExpiresAt: long.expires_in ? Date.now() + long.expires_in * 1000 : 0,
    needsReconnect: false,
    pages,
  });
  listCache.clear();
  avatarCache.clear();
}

async function fetchPages(userToken: string): Promise<FacebookPage[]> {
  const { appSecret } = getFacebookState();
  const incoming: Array<{ id: string; name: string; token: string }> = [];
  let after = '';
  for (let i = 0; i < 10; i++) {
    const res = await graph<{
      data: Array<{ id: string; name: string; access_token?: string }>;
      paging?: { next?: string; cursors?: { after?: string } };
    }>('me/accounts', {
      token: userToken,
      appSecret,
      params: { fields: 'id,name,access_token', limit: '100', ...(after ? { after } : {}) },
    });
    for (const p of res.data) {
      if (p.access_token) incoming.push({ id: p.id, name: p.name, token: p.access_token });
    }
    after = res.paging?.next ? res.paging.cursors?.after || '' : '';
    if (!after) break;
  }
  return mergeApiPages(incoming);
}

export async function refreshPages(): Promise<void> {
  const { userToken } = getFacebookState();
  if (!userToken) throw new Error('Chưa đăng nhập Facebook');
  const [pages, scopes] = await guarded(() =>
    Promise.all([fetchPages(userToken), fetchScopes(userToken)])
  );
  updateFacebookState({
    pages,
    scopes: scopes ?? getFacebookState().scopes,
    needsReconnect: false,
  });
  listCache.clear();
}

export function setEnabledPages(ids: string[]): void {
  const wanted = new Set(ids);
  updateFacebookState({
    pages: getFacebookState().pages.map((p) => ({ ...p, enabled: wanted.has(p.id) })),
  });
  listCache.clear();
}

/** Xoá một Trang lấy từ cookie khỏi danh sách và gỡ dấu quản lý tương ứng. */
export function removeCookiePage(pageId: string): void {
  deleteCookiePage(pageId);
  listCache.clear();
  for (const rec of listPersonalRecords()) {
    if (!rec.pageRoles?.[pageId]) continue;
    const { [pageId]: _removed, ...rest } = rec.pageRoles;
    updatePersonalRecord(rec.id, { pageRoles: rest });
  }
}

/** Gỡ app khỏi nick Facebook để mã cũ chết hẳn, rồi xóa mã trên máy. */
export async function disconnectFacebook(): Promise<{ revoked: boolean }> {
  const { userToken, appSecret } = getFacebookState();
  let revoked = false;
  if (userToken) {
    try {
      await graph('me/permissions', { token: userToken, appSecret, method: 'DELETE' });
      revoked = true;
    } catch (err) {
      revoked = err instanceof FacebookError && err.isTokenDead;
    }
  }
  clearFacebookConnection();
  listCache.clear();
  avatarCache.clear();
  return { revoked };
}

export const tokenTiming = { checkGap: 10 * 60_000 };
let checkedAt = 0;
let checking: Promise<void> | null = null;

/**
 * Facebook chê mã của một Trang chưa chắc là cả kết nối đã hỏng, có khi nick vừa mất quyền ở riêng Trang đó.
 * Hỏi lại bằng mã của nick: vẫn dùng được thì chỉ lấy mã mới cho các Trang, các Trang khác chạy bình thường.
 */
async function checkConnection(): Promise<void> {
  const { userToken, appSecret } = getFacebookState();
  if (!userToken) return;
  try {
    await graph('me', { token: userToken, appSecret, params: { fields: 'id' } });
    const fresh = new Map((await fetchPages(userToken)).map((p) => [p.id, p.token]));
    const s = getFacebookState();
    if (s.userToken !== userToken) return;
    updateFacebookState({
      needsReconnect: false,
      pages: s.pages.map((p) => ({ ...p, token: fresh.get(p.id) || p.token })),
    });
  } catch (err) {
    const dead = err instanceof FacebookError && err.isTokenDead;
    console.warn('[Facebook] Kiểm tra lại kết nối:', (err as Error).message);
    if (dead && getFacebookState().userToken === userToken)
      updateFacebookState({ needsReconnect: true });
  }
}

/** Mỗi lần gọi cách nhau một quãng, để một Trang hỏng hẳn không làm hỏi Facebook liên tục */
export function recheckConnection(): Promise<void> {
  if (checking) return checking;
  if (Date.now() - checkedAt < tokenTiming.checkGap) return Promise.resolve();
  checkedAt = Date.now();
  checking = checkConnection().finally(() => {
    checking = null;
  });
  return checking;
}

export async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof FacebookError && err.isTokenDead && !getFacebookState().needsReconnect) {
      await recheckConnection();
    }
    throw err;
  }
}

/** Kiểm tra Trang đã được bật, dùng chung cho cả Trang API lẫn Trang cookie. */
export function requireEnabledPage(pageId: string): FacebookPage {
  const page = getFacebookState().pages.find((p) => p.id === pageId && p.enabled);
  if (!page) throw new Error('Trang này chưa được bật trong SUPER SONAI');
  return page;
}

export function requirePage(pageId: string): FacebookPage {
  const page = requireEnabledPage(pageId);
  if (!page.token) {
    throw new Error('Trang này lấy từ nick cookie, chưa có kết nối API cho tính năng này');
  }
  return page;
}

export function assertGraphId(id: string, label: string): void {
  if (!/^[A-Za-z0-9_.:=-]{1,300}$/.test(id)) throw new Error(`${label} không hợp lệ`);
}

interface RawAttachment {
  mime_type?: string;
  name?: string;
  file_url?: string;
  image_data?: { url?: string };
  video_data?: { url?: string };
}
interface RawMessage {
  id: string;
  message?: string;
  created_time: string;
  from?: { id?: string; name?: string };
  sticker?: string;
  attachments?: { data?: RawAttachment[] };
  shares?: { data?: Array<{ link?: string; name?: string; description?: string }> };
  reply_to?: { mid?: string; id?: string };
  reactions?: { data?: RawReaction[] };
}
interface RawReaction {
  reaction?: string;
  emoji?: string;
  users?: Array<{ id?: string }>;
  from?: { id?: string };
}

function reactionOf(m: RawMessage, pageId: string, byPage: boolean): string {
  for (const r of m.reactions?.data || []) {
    const ids = [...(r.users || []).map((u) => u.id), r.from?.id].filter(Boolean);
    const emoji = r.emoji || r.reaction || '';
    // Facebook có lúc trả tên ("love") thay vì emoji, tên thì không vẽ được
    if (!/\p{Extended_Pictographic}/u.test(emoji)) continue;
    if (byPage ? ids.includes(pageId) : ids.some((id) => id !== pageId)) return emoji;
  }
  return '';
}

function toAttachments(m: RawMessage): FacebookMessage['attachments'] {
  const list: FacebookMessage['attachments'] = [];
  for (const a of m.attachments?.data || []) {
    const name = a.name || '';
    if (a.image_data?.url) list.push({ kind: 'image', url: a.image_data.url, name });
    else if (a.video_data?.url) list.push({ kind: 'video', url: a.video_data.url, name });
    else if (a.file_url) list.push({ kind: 'file', url: a.file_url, name: name || 'Tệp đính kèm' });
  }
  if (list.length === 0 && m.sticker) list.push({ kind: 'image', url: m.sticker, name: 'Nhãn dán' });
  return list.filter((a) => /^https:\/\//i.test(a.url));
}

/** Bài viết, link hay tin được chia sẻ, chuyển tiếp: Facebook để ở mục riêng, không nằm trong chữ của tin */
function textOf(m: RawMessage): string {
  const lines = [m.message || ''];
  for (const s of m.shares?.data || []) {
    lines.push(s.name || '', s.description || '', /^https?:\/\//i.test(s.link || '') ? s.link! : '');
  }
  const kept = lines.map((l) => l.trim()).filter(Boolean);
  // Link đã có sẵn trong chữ thì không ghi lại
  return kept.filter((l, i) => !kept.slice(0, i).some((before) => before.includes(l))).join('\n');
}

interface RawConversation {
  id: string;
  updated_time: string;
  participants?: { data?: Array<{ id: string; name?: string }> };
  messages?: { data?: RawMessage[] };
}
// Facebook chê lấy nhiều quá thì lấy bớt tin của mỗi khách
const RECENT_LEVELS = [10, 4, 1];
const conversationFields = (messages: number): string =>
  `id,updated_time,participants,messages.limit(${messages}){message,from,created_time}`;

const shortId = (messageId: string): string =>
  crypto.createHash('sha256').update(messageId).digest('base64url').slice(0, 16);
const isHidden = (messageId: string): boolean =>
  Boolean(getFacebookState().hiddenMessages?.includes(shortId(messageId)));

/** Facebook không cho Trang thu hồi tin qua API, nên chỉ ẩn khỏi SUPER SONAI. */
export function hideMessage(pageId: string, messageId: string): void {
  requirePage(pageId);
  if (!messageId || messageId.length > 500) throw new Error('Thiếu tin nhắn');
  if (isHidden(messageId)) return;
  const hidden = getFacebookState().hiddenMessages || [];
  updateFacebookState({ hiddenMessages: [...hidden, shortId(messageId)].slice(-MAX_HIDDEN) });
  dropListCache(pageId);
}

/** Tin không có chữ, trong danh sách thì Facebook không cho biết là loại gì */
export const NO_TEXT = '[Ảnh, nhãn dán, tệp hoặc bài chia sẻ]';

function toConversation(
  c: RawConversation,
  page: FacebookPage,
  limit: number
): FacebookConversation | null {
  const customer = (c.participants?.data || []).find((p) => p.id !== page.id);
  if (!customer) return null;
  const recent = c.messages?.data || [];
  const last = recent[0];
  const isCustomer = (m: RawMessage) => Boolean(m.from?.id && m.from.id !== page.id);
  const timeOf = (m?: RawMessage) => (m ? Date.parse(m.created_time) || 0 : 0);
  const replyAt = recent.findIndex((m) => !isCustomer(m));
  const unanswered = replyAt < 0 ? recent : recent.slice(0, replyAt);
  return {
    id: c.id,
    pageId: page.id,
    pageName: page.name,
    customerId: customer.id,
    customerName: customer.name || 'Khách Facebook',
    lastText: !last
      ? ''
      : isHidden(last.id)
        ? '[Tin đã xóa khỏi SUPER SONAI]'
        : last.message || NO_TEXT,
    lastFromCustomer: Boolean(last && isCustomer(last)),
    updatedAt: Date.parse(c.updated_time) || 0,
    unanswered: unanswered.map(timeOf),
    unansweredMore: unanswered.length === limit,
    lastCustomerAt: timeOf(recent.find(isCustomer)),
  };
}

export async function listConversations(
  pageId: string,
  after = ''
): Promise<{
  items: FacebookConversation[];
  after: string;
  flags: Record<string, FacebookFlags>;
}> {
  const value = await loadConversations(pageId, after);
  const flags = Object.entries(flagsOf(pageId)).filter(([id]) => !isCommentKey(id));
  return { ...value, flags: Object.fromEntries(flags) };
}

async function loadConversations(
  pageId: string,
  after: string
): Promise<{ items: FacebookConversation[]; after: string }> {
  const page = requirePage(pageId);
  if (after) assertGraphId(after, 'Trang tiếp theo');
  const cacheKey = `${pageId}|${after}`;
  const cached = listCache.get(cacheKey);
  if (cached && Date.now() - cached.at < LIST_CACHE_MS) return cached.value;

  const load = (messages: number) =>
    guarded(() =>
      graph<{
        data: RawConversation[];
        paging?: { next?: string; cursors?: { after?: string } };
      }>(`${pageId}/conversations`, {
        token: page.token,
        appSecret: getFacebookState().appSecret,
        params: {
          platform: 'messenger',
          fields: conversationFields(messages),
          limit: '25',
          ...(after ? { after } : {}),
        },
        usageFor: pageId,
      })
    );
  let level = recentLevel.get(pageId) || 0;
  let res: Awaited<ReturnType<typeof load>>;
  for (; ; level++) {
    try {
      res = await load(RECENT_LEVELS[level]);
      break;
    } catch (err) {
      if (!isTooMuchData(err) || level === RECENT_LEVELS.length - 1) throw err;
    }
  }
  recentLevel.set(pageId, level);
  const limit = RECENT_LEVELS[level];
  const raw = after
    ? res.data
    : [...res.data, ...(await loadPinnedOutside(page, res.data, limit))];
  const items = raw
    .map((c) => toConversation(c, page, limit))
    .filter((c): c is FacebookConversation => c !== null);
  const value = { items, after: res.paging?.next ? res.paging.cursors?.after || '' : '' };
  if (listCache.size > 200) listCache.clear();
  listCache.set(cacheKey, { at: Date.now(), value });
  return value;
}

const isTooMuchData = (err: unknown): boolean => err instanceof FacebookError && err.code === 1;
const recentLevel = new Map<string, number>();

/** Hỏi thật nhẹ xem Trang có gì mới không. Không đổi thì danh sách đang nhớ vẫn dùng tiếp. */
export async function peekConversations(pageId: string): Promise<string> {
  const page = requirePage(pageId);
  const res = await guarded(() =>
    graph<{ data: Array<{ id: string; updated_time: string }> }>(`${pageId}/conversations`, {
      token: page.token,
      appSecret: getFacebookState().appSecret,
      params: { platform: 'messenger', fields: 'id,updated_time', limit: '5' },
      usageFor: pageId,
    })
  );
  return res.data.map((c) => `${c.id}@${c.updated_time}`).join('|');
}

export function keepListCache(pageId: string): void {
  const cached = listCache.get(`${pageId}|`);
  if (cached) cached.at = Date.now();
}

/** Khách đã ghim mà lâu không nhắn thì trôi khỏi trang đầu, phải lấy riêng để ghim không bị mất. */
async function loadPinnedOutside(
  page: FacebookPage,
  loaded: RawConversation[],
  limit: number
): Promise<RawConversation[]> {
  const have = new Set(loaded.map((c) => c.id));
  const missing = Object.entries(flagsOf(page.id))
    .filter(([id, f]) => f.pinned && !have.has(id))
    .map(([id]) => id);
  const found = await Promise.all(
    missing.map((id) =>
      graph<RawConversation>(id, {
        token: page.token,
        appSecret: getFacebookState().appSecret,
        params: { fields: conversationFields(limit) },
        usageFor: page.id,
      }).catch(() => null)
    )
  );
  return found.filter((c): c is RawConversation => c !== null);
}

const BASIC_FIELDS = 'id,message,created_time,from';
const MEDIA_FIELDS = `${BASIC_FIELDS},sticker,attachments{mime_type,name,file_url,image_data,video_data}`;
/** Các cách đọc tin, từ đủ nhất tới ít nhất. nested = đọc theo đường của danh sách trò chuyện. */
const MESSAGE_READS = [
  { fields: `${MEDIA_FIELDS},reply_to,reactions,shares{link,name,description}`, nested: false },
  { fields: `${MEDIA_FIELDS},reply_to,reactions`, nested: false },
  { fields: `${MEDIA_FIELDS},reply_to`, nested: false },
  { fields: MEDIA_FIELDS, nested: false },
  { fields: MEDIA_FIELDS, nested: true },
  { fields: BASIC_FIELDS, nested: false },
  { fields: BASIC_FIELDS, nested: true },
];
/** Cách đọc đang dùng được của từng Trang */
const readLevel = new Map<string, number>();

// Facebook chỉ cho xem chi tiết 20 tin gần nhất của mỗi cuộc trò chuyện
const scopeOf = (pageId: string): string => `page:${pageId}`;

export async function listMessages(
  pageId: string,
  conversationId: string
): Promise<FacebookMessage[]> {
  const page = requirePage(pageId);
  assertGraphId(conversationId, 'Cuộc trò chuyện');
  const auth = { token: page.token, appSecret: getFacebookState().appSecret };
  const load = async ({ fields, nested }: (typeof MESSAGE_READS)[number]) => {
    if (!nested) {
      return graph<{ data: RawMessage[] }>(`${conversationId}/messages`, {
        ...auth,
        params: { fields, limit: '20' },
      });
    }
    const conv = await graph<{ messages?: { data: RawMessage[] } }>(conversationId, {
      ...auth,
      params: { fields: `messages.limit(20){${fields}}` },
    });
    return { data: conv.messages?.data || [] };
  };
  let res: { data: RawMessage[] };
  for (let level = readLevel.get(pageId) || 0; ; level++) {
    try {
      res = await guarded(() => load(MESSAGE_READS[level]));
      readLevel.set(pageId, level);
      break;
    } catch (err) {
      // Lỗi 100 có thể chỉ do một trường phụ (vd. báo Trang chưa liên kết Instagram),
      // kèm mã phụ hay không cũng thử bớt dần, vẫn phải đọc được chữ
      const canDrop = err instanceof FacebookError && err.code === 100;
      if (!canDrop || level >= MESSAGE_READS.length - 1) throw err;
    }
  }
  return res.data
    .filter((m) => !isHidden(m.id))
    .map((m) => ({
      ...sentByField(scopeOf(pageId), {
        id: m.id,
        mine: m.from?.id === pageId,
        text: '',
        at: 0,
      }),
      id: m.id,
      text: textOf(m),
      fromCustomer: m.from?.id !== pageId,
      senderName: m.from?.name || '',
      createdAt: Date.parse(m.created_time) || 0,
      attachments: toAttachments(m),
      sticker: Boolean(m.sticker),
      replyToId: m.reply_to?.mid || m.reply_to?.id || '',
      pageReaction: reactionOf(m, pageId, true),
      customerReaction: reactionOf(m, pageId, false),
    }))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Ảnh đại diện khách. Facebook chỉ trả khi app có "Business Asset User Profile Access",
 * nên không lấy được là chuyện thường: trả chuỗi rỗng kèm lý do, không báo lỗi cả danh sách.
 */
export async function getAvatars(
  pageId: string,
  customerIds: string[]
): Promise<{ urls: Record<string, string>; reason: string }> {
  const page = requirePage(pageId);
  const ids = [...new Set(customerIds)].filter((id) => /^\d{1,30}$/.test(id)).slice(0, MAX_AVATARS);
  const { appSecret } = getFacebookState();
  const urls: Record<string, string> = {};
  let reason = '';
  if (avatarCache.size > 5000) avatarCache.clear();

  const queue = [...ids];
  const next = async (): Promise<void> => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const key = `${pageId}:${id}`;
      let hit = avatarCache.get(key);
      const ttl = hit?.url ? AVATAR_TTL_MS : AVATAR_RETRY_MS;
      if (!hit || Date.now() - hit.at > ttl) {
        const customerId = id;
        try {
          const res = await guarded(() =>
            graph<{ profile_pic?: string }>(customerId, {
              token: page.token,
              appSecret,
              params: { fields: 'profile_pic' },
            })
          );
          const url = /^https:\/\//i.test(res.profile_pic || '') ? String(res.profile_pic) : '';
          hit = { at: Date.now(), url, reason: url ? '' : 'Facebook không trả ảnh của khách này' };
        } catch (err) {
          hit = { at: Date.now(), url: '', reason: (err as Error).message };
        }
        avatarCache.set(key, hit);
      }
      urls[id] = hit.url;
      if (!reason) reason = hit.reason;
    }
  };
  await Promise.all(Array.from({ length: 5 }, next));
  return { urls, reason };
}

function requireCustomer(customerId: string): void {
  if (!/^\d{1,30}$/.test(customerId)) throw new Error('Khách không hợp lệ');
}

export function dropListCache(pageId: string): void {
  for (const key of listCache.keys()) if (key.startsWith(`${pageId}|`)) listCache.delete(key);
}

export async function sendText(
  pageId: string,
  customerId: string,
  text: string,
  replyToId = '',
  /** Nút trả lời nhanh, khách bấm là gửi lại đúng tên nút */
  quickReplies: string[] = []
): Promise<{ messageId: string }> {
  const page = requirePage(pageId);
  requireCustomer(customerId);
  if (replyToId) assertGraphId(replyToId, 'Tin được trả lời');
  const clean = text.trim();
  if (!clean) throw new Error('Chưa nhập nội dung');
  if (clean.length > MAX_TEXT) throw new Error(`Tin dài quá ${MAX_TEXT} ký tự`);
  const res = await guarded(() =>
    graph<{ message_id: string }>(`${pageId}/messages`, {
      token: page.token,
      appSecret: getFacebookState().appSecret,
      method: 'POST',
      body: {
        recipient: { id: customerId },
        messaging_type: 'RESPONSE',
        message: {
          text: clean,
          ...(quickReplies.length
            ? {
                quick_replies: quickReplies.map((title) => ({
                  content_type: 'text',
                  title,
                  payload: title,
                })),
              }
            : {}),
        },
        ...(replyToId ? { reply_to: { mid: replyToId } } : {}),
      },
    })
  );
  dropListCache(pageId);
  trackSent(scopeOf(pageId))(res.message_id);
  return { messageId: res.message_id };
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

/** Tệp đã tải lên worker qua /api/media/upload. */
export async function resolveUpload(
  file: UploadedFile,
  maxMb: number
): Promise<{ path: string; mime: string }> {
  if (!file.filename || path.basename(file.filename) !== file.filename || file.filename.startsWith('.')) {
    throw new Error('Tệp không hợp lệ');
  }
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(file.mimeType) ? file.mimeType : 'application/octet-stream';
  const filePath = path.join(env.uploadsDir, file.filename);
  const stat = await fs.promises.stat(filePath).catch(() => null);
  if (!stat?.isFile()) throw new Error('Không tìm thấy tệp, hãy chọn lại');
  if (stat.size > maxMb * 1024 * 1024) throw new Error(`Chỉ gửi được tệp tối đa ${maxMb} MB`);
  return { path: filePath, mime };
}

export async function readUpload(file: UploadedFile, maxMb: number): Promise<Blob> {
  const { path: filePath, mime } = await resolveUpload(file, maxMb);
  return new Blob([new Uint8Array(await fs.promises.readFile(filePath))], { type: mime });
}

export async function sendAttachment(
  pageId: string,
  customerId: string,
  file: UploadedFile
): Promise<{ messageId: string }> {
  const page = requirePage(pageId);
  requireCustomer(customerId);
  const blob = await readUpload(file, MAX_FILE_MB);
  const major = blob.type.split('/')[0];
  const type = ['image', 'video', 'audio'].includes(major) ? major : 'file';
  const form = new FormData();
  form.append('recipient', JSON.stringify({ id: customerId }));
  form.append('messaging_type', 'RESPONSE');
  form.append('message', JSON.stringify({ attachment: { type, payload: {} } }));
  form.append('filedata', blob, file.name || file.filename);
  const res = await guarded(() =>
    graph<{ message_id: string }>(`${pageId}/messages`, {
      token: page.token,
      appSecret: getFacebookState().appSecret,
      method: 'POST',
      form,
    })
  );
  dropListCache(pageId);
  trackSent(scopeOf(pageId))(res.message_id);
  return { messageId: res.message_id };
}

async function senderAction(
  pageId: string,
  customerId: string,
  body: Record<string, unknown>
): Promise<void> {
  const page = requirePage(pageId);
  requireCustomer(customerId);
  await guarded(() =>
    graph(`${pageId}/messages`, {
      token: page.token,
      appSecret: getFacebookState().appSecret,
      method: 'POST',
      body: { recipient: { id: customerId }, ...body },
    })
  );
}

/** reaction rỗng = bỏ cảm xúc đã thả */
export async function reactToMessage(
  pageId: string,
  customerId: string,
  messageId: string,
  reaction: string
): Promise<void> {
  assertGraphId(messageId, 'Tin nhắn');
  if (reaction && (reaction.length > 16 || !/\p{Extended_Pictographic}/u.test(reaction))) {
    throw new Error('Cảm xúc không hợp lệ');
  }
  await senderAction(pageId, customerId, {
    sender_action: reaction ? 'react' : 'unreact',
    payload: { message_id: messageId, ...(reaction ? { reaction } : {}) },
  });
}

export async function markSeen(pageId: string, customerId: string): Promise<void> {
  await senderAction(pageId, customerId, { sender_action: 'mark_seen' });
}

export async function sendTyping(pageId: string, customerId: string): Promise<void> {
  await senderAction(pageId, customerId, { sender_action: 'typing_on' });
}

export function flagsOf(pageId: string): Record<string, FacebookFlags> {
  return Object.fromEntries(
    Object.entries(getFacebookState().flags).filter(([, f]) => f.pageId === pageId)
  );
}

export interface FlagPatch {
  pinned?: boolean;
  archived?: boolean;
  mutedUntil?: number;
  doneAt?: number;
  seenAt?: number;
  marked?: boolean;
}

let onFlagsChanged: (pageId: string, id: string) => void = () => undefined;
export function setFlagsListener(fn: (pageId: string, id: string) => void): void {
  onFlagsChanged = fn;
}

function writeFlags(
  pageId: string,
  conversationId: string,
  patch: Partial<FacebookFlags>
): FacebookFlags {
  const { flags } = getFacebookState();
  const merged = { ...flags[conversationId], ...patch, pageId };
  // Chỉ giữ những gì đang bật cho file gọn
  const clean = Object.fromEntries(
    Object.entries(merged).filter(([, v]) => Boolean(v))
  ) as unknown as FacebookFlags;
  const next = { ...flags };
  delete next[conversationId];
  if (Object.keys(clean).length > 1) next[conversationId] = clean;

  const ids = Object.keys(next);
  if (ids.length > MAX_FLAGS) {
    // Quá nhiều thì bỏ bớt dấu "đã xử lý", "đã xem" cũ nhất, không đụng tới ghim, lưu trữ, chặn
    const minor = new Set(['pageId', 'doneAt', 'seenAt']);
    ids
      .filter((id) => id !== conversationId && !id.startsWith('comments_') && Object.keys(next[id]).every((k) => minor.has(k)))
      .slice(0, ids.length - MAX_FLAGS)
      .forEach((id) => delete next[id]);
  }
  updateFacebookState({ flags: next });
  onFlagsChanged(pageId, conversationId);
  return clean;
}

export function setConversationFlags(
  pageId: string,
  conversationId: string,
  patch: FlagPatch
): FacebookFlags {
  requireEnabledPage(pageId);
  assertGraphId(conversationId, 'Cuộc trò chuyện');
  const current = getFacebookState().flags[conversationId];
  if (patch.pinned && !current?.pinned) {
    const pins = Object.values(flagsOf(pageId)).filter((f) => f.pinned).length;
    if (pins >= MAX_PINS) throw new Error(`Mỗi Trang ghim tối đa ${MAX_PINS} khách`);
    dropListCache(pageId);
  }
  return writeFlags(pageId, conversationId, {
    ...patch,
    // Đưa ra khỏi mục lưu trữ thì thôi coi là spam
    ...(patch.archived === false ? { spam: false } : {}),
  });
}

const MODERATION = {
  block: { action: 'block_user', flags: { blocked: true } },
  unblock: { action: 'unblock_user', flags: { blocked: false } },
  spam: { action: 'move_to_spam', flags: { spam: true, archived: true, pinned: false } },
} as const;

export async function moderateConversation(
  pageId: string,
  conversationId: string,
  customerId: string,
  kind: string
): Promise<FacebookFlags> {
  const page = requirePage(pageId);
  requireCustomer(customerId);
  assertGraphId(conversationId, 'Cuộc trò chuyện');
  if (!Object.hasOwn(MODERATION, kind)) throw new Error('Thao tác không hợp lệ');
  const { action, flags } = MODERATION[kind as keyof typeof MODERATION];
  const res = await guarded(() =>
    graph<{ success?: boolean | string }>(`${pageId}/moderate_conversations`, {
      token: page.token,
      appSecret: getFacebookState().appSecret,
      method: 'POST',
      body: { user_ids: [{ id: customerId }], actions: [action] },
    })
  );
  if (String(res.success) === 'false') throw new Error('Facebook không thực hiện được thao tác này');
  dropListCache(pageId);
  return writeFlags(pageId, conversationId, flags);
}
