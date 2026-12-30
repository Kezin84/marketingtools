import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import {
  buildBrowserDocumentHeaders,
  DEFAULT_CHROME_USER_AGENT,
  normalizeProxyConfig,
  parseProxyString,
  personalHttpRequest,
  sanitizeHeaderValue,
  testProxyConnection,
  type PersonalProxyConfig,
} from './facebookHttp';
import {
  deletePersonalRecord,
  findPersonalByUid,
  getPersonalRecord,
  listPersonalRecords,
  toPersonalAccountView,
  updatePersonalRecord,
  upsertPersonalRecord,
  type PersonalAccountRecord,
  type PersonalAccountStatus,
  type PersonalAccountView,
  type PersonalAuthMethod,
} from './facebookPersonalStore';
import { unlinkNickPages } from './facebookStore';

const REQUEST_TIMEOUT_MS = 18_000;
const MAX_REDIRECTS = 6;
const AVATAR_CACHE_TTL_MS = 12 * 60 * 60_000;
/** Tránh bấm kiểm tra liên tục trong thời gian quá ngắn gây nghi ngờ từ Facebook */
const CHECK_COOLDOWN_MS = 15_000;
const COOKIE_PRIORITY = ['c_user', 'xs', 'datr', 'sb', 'fr', 'wd', 'presence', 'i_user'];

const RESERVED_SLUGS = new Set([
  'me',
  'home.php',
  'profile.php',
  'login',
  'login.php',
  'checkpoint',
  'bookmarks',
  'settings',
  'notifications',
  'messages',
  'friends',
  'watch',
  'groups',
  'marketplace',
  'gaming',
  'pages',
  'reel',
  'stories',
]);

export interface ParsedCookie {
  header: string;
  cUser: string;
  iUser: string;
  xs: string;
  keys: string[];
  missingDeviceCookies: string[];
}

function cleanUserAgent(ua: string): string {
  return sanitizeHeaderValue(ua).slice(0, 400);
}

function cleanNote(note: string): string {
  return note.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 120);
}

export function isFacebookHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'facebook.com' || host.endsWith('.facebook.com');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelayMs(minMs: number, maxMs: number): number {
  return Math.floor(minMs + Math.random() * (maxMs - minMs));
}

function serializeCookieMap(pairs: Map<string, string>): { header: string; keys: string[] } {
  const orderedKeys = [
    ...COOKIE_PRIORITY.filter((k) => pairs.has(k)),
    ...[...pairs.keys()].filter((k) => !COOKIE_PRIORITY.includes(k)),
  ];
  return {
    header: orderedKeys.map((k) => `${k}=${pairs.get(k)}`).join('; '),
    keys: orderedKeys,
  };
}

function cookieHeaderToMap(header: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = sanitizeHeaderValue(part.slice(0, eq));
    const v = sanitizeHeaderValue(part.slice(eq + 1));
    if (k && v) map.set(k, v);
  }
  return map;
}

/**
 * Hợp nhất các header Set-Cookie mới từ Facebook vào Cookie Jar hiện tại
 * (cập nhật fr, sb, datr, wd, presence hoặc xs mới; không ghi đè giá trị rỗng/deleted).
 */
export function mergeSetCookies(
  currentHeader: string,
  setCookies: string[]
): { header: string; changed: boolean; sessionInvalidated: boolean } {
  if (setCookies.length === 0) {
    return { header: currentHeader, changed: false, sessionInvalidated: false };
  }

  const map = cookieHeaderToMap(currentHeader);
  let sessionInvalidated = false;
  let changed = false;

  for (const rawCookie of setCookies) {
    const segments = rawCookie.split(';').map((s) => s.trim());
    const first = segments[0] || '';
    const eq = first.indexOf('=');
    if (eq <= 0) continue;

    const key = sanitizeHeaderValue(first.slice(0, eq));
    const val = sanitizeHeaderValue(first.slice(eq + 1));
    if (!key || !/^[A-Za-z0-9_.-]{1,100}$/.test(key)) continue;

    let expired = !val || val.toLowerCase() === 'deleted';
    for (const attr of segments.slice(1)) {
      const aEq = attr.indexOf('=');
      if (aEq <= 0) continue;
      const aName = attr.slice(0, aEq).trim().toLowerCase();
      const aVal = attr.slice(aEq + 1).trim();
      if (aName === 'max-age' && Number(aVal) <= 0) expired = true;
      if (aName === 'expires') {
        const ts = Date.parse(aVal);
        if (Number.isFinite(ts) && ts <= Date.now()) expired = true;
      }
    }

    if (expired) {
      if (key === 'c_user' || key === 'xs') {
        sessionInvalidated = true;
      } else if (map.has(key)) {
        map.delete(key);
        changed = true;
      }
      continue;
    }

    // Không cho phép ghi đè c_user sang UID khác
    if (key === 'c_user' && map.get('c_user') && map.get('c_user') !== val) {
      continue;
    }

    if (map.get(key) !== val) {
      map.set(key, val);
      changed = true;
    }
  }

  if (!changed) return { header: currentHeader, changed: false, sessionInvalidated };
  return {
    header: serializeCookieMap(map).header,
    changed: true,
    sessionInvalidated,
  };
}

/**
 * Hỗ trợ nhiều định dạng Cookie phổ biến:
 * - Chuỗi Cookie header: c_user=...; xs=...; datr=...
 * - JSON array từ EditThisCookie / Cookie-Editor / J2TEAM / C3C AppState
 * - File Netscape cookies.txt (7 cột phân tách bằng tab)
 * - Chuỗi ngăn bởi dấu | kiểu uid|pass|2fa|c_user=...; xs=...
 */
export function parseFacebookCookie(rawInput: string): ParsedCookie {
  const raw = rawInput.trim();
  if (!raw) throw new Error('Chưa nhập Cookie Facebook');
  if (raw.length > 64_000) throw new Error('Cookie quá dài');

  const pairs = new Map<string, string>();
  const addPair = (k: unknown, v: unknown) => {
    const key = sanitizeHeaderValue(String(k ?? ''));
    const val = sanitizeHeaderValue(String(v ?? ''));
    if (!key || !val) return;
    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(key)) return;
    if (/[;,]/.test(key)) return;
    pairs.set(key, val);
  };

  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { cookies?: unknown[] }).cookies)
          ? (parsed as { cookies: unknown[] }).cookies
          : null;
      if (list) {
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const domain = typeof obj.domain === 'string' ? obj.domain.toLowerCase() : '';
          if (domain && !domain.includes('facebook.com')) continue;
          addPair(obj.name ?? obj.key, obj.value);
        }
      }
    } catch {
      // Thử các định dạng text bên dưới
    }
  }

  if (pairs.size === 0 && raw.includes('\t')) {
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || (trimmed.startsWith('#') && !trimmed.startsWith('#HttpOnly_'))) continue;
      const cols = trimmed.replace(/^#HttpOnly_/, '').split('\t');
      if (cols.length >= 7 && cols[0].toLowerCase().includes('facebook.com')) {
        addPair(cols[5], cols[6]);
      }
    }
  }

  if (pairs.size === 0) {
    let source = raw;
    if (source.includes('|')) {
      const seg = source
        .split('|')
        .map((s) => s.trim())
        .find((s) => /\bc_user\s*=/i.test(s) && /\bxs\s*=/i.test(s));
      if (seg) source = seg;
    }
    source = source.replace(/^cookie\s*:\s*/i, '');
    for (const part of source.split(/[;\r\n]+/)) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      addPair(trimmed.slice(0, eq), trimmed.slice(eq + 1));
    }
  }

  const cUser = pairs.get('c_user') || '';
  const xs = pairs.get('xs') || '';
  const iUser = pairs.get('i_user') || '';

  if (!/^\d{5,30}$/.test(cUser)) {
    throw new Error('Cookie thiếu trường c_user hợp lệ (UID Facebook)');
  }
  if (!xs || xs.length < 10) {
    throw new Error('Cookie thiếu trường xs hợp lệ (mã phiên đăng nhập)');
  }

  const { header, keys } = serializeCookieMap(pairs);
  const missingDeviceCookies = ['datr', 'sb'].filter((k) => !pairs.has(k));

  return {
    header,
    cUser,
    iUser: /^\d{5,30}$/.test(iUser) ? iUser : '',
    xs,
    keys,
    missingDeviceCookies,
  };
}

/**
 * Chuẩn hóa Access Token cá nhân (EAAG, EAAB, EAAAAU, EAAD6V7, ...).
 */
export function parseFacebookToken(rawInput: string): string {
  let raw = rawInput.trim().replace(/^["']+|["']+$/g, '');
  if (!raw) throw new Error('Chưa nhập Access Token Facebook');

  const urlMatch = raw.match(/(?:[?&#]|^)access_token=([A-Za-z0-9_|-]+)/i);
  if (urlMatch) {
    raw = urlMatch[1];
  } else if (raw.includes('|') && !/^\d+\|[A-Za-z0-9_-]+$/.test(raw)) {
    const seg = raw
      .split('|')
      .map((s) => s.trim())
      .find((s) => /^EA[A-Za-z0-9_-]{25,}$/.test(s));
    if (seg) raw = seg;
  }

  const clean = sanitizeHeaderValue(raw);
  if (!/^[A-Za-z0-9_|-]{20,2500}$/.test(clean)) {
    throw new Error('Access Token không đúng định dạng (thường bắt đầu bằng EAA...)');
  }
  return clean;
}

export function resolveProxyInput(
  input?: string | Partial<PersonalProxyConfig> | null,
  existing?: PersonalProxyConfig
): PersonalProxyConfig | undefined {
  if (input === undefined) return existing;
  if (input === null) return undefined;

  if (typeof input === 'string') {
    const parsed = parseProxyString(input);
    return parsed.enabled ? parsed : undefined;
  }

  if (!input.enabled) return undefined;

  // Giữ lại mật khẩu cũ nếu người dùng chỉnh sửa host/port/user mà để trống mật khẩu
  const sameServer =
    existing?.enabled &&
    existing.host === sanitizeHeaderValue(String(input.host || '')) &&
    existing.port === Math.floor(Number(input.port || 0));
  const password =
    input.password !== undefined && input.password !== ''
      ? input.password
      : sameServer
        ? existing?.password
        : undefined;

  return normalizeProxyConfig({
    enabled: true,
    type: input.type || existing?.type || 'http',
    host: input.host || '',
    port: input.port || 0,
    username: input.username,
    password,
  });
}

function unescapeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw.replace(/\\\//g, '/');
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

export function isCheckpointUrl(urlStr: string): boolean {
  return /\/(checkpoint|two_step_verification|authentication|confirmemail)(\/|\?|$)/i.test(urlStr);
}

export function isLoginUrl(urlStr: string): boolean {
  return /facebook\.com\/(login(\.php|\/|\?|$)|r\.php)/i.test(urlStr);
}

function extractVanityUsername(finalUrl: string): string {
  try {
    const u = new URL(finalUrl);
    if (!isFacebookHost(u.hostname)) return '';
    const segments = u.pathname.split('/').filter(Boolean);
    if (segments.length !== 1) return '';
    const slug = segments[0];
    if (RESERVED_SLUGS.has(slug.toLowerCase())) return '';
    if (!/^[A-Za-z0-9.]{3,80}$/.test(slug)) return '';
    return slug;
  } catch {
    return '';
  }
}

export function extractCookieHtmlSignals(html: string): {
  userId: string;
  accountId: string;
  name: string;
  fbDtsg: string;
  lsd: string;
  avatarUrl: string;
  looksCheckpoint: boolean;
  looksLoggedOut: boolean;
} {
  let userId = '';
  let accountId = '';
  let name = '';

  const cuiIdx = html.indexOf('CurrentUserInitialData');
  if (cuiIdx >= 0) {
    const slice = html.slice(cuiIdx, cuiIdx + 2500);
    const uidM = slice.match(/"USER_ID"\s*:\s*"(\d+)"/);
    const accM = slice.match(/"ACCOUNT_ID"\s*:\s*"(\d+)"/);
    const nameM = slice.match(/"NAME"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (uidM) userId = uidM[1];
    if (accM) accountId = accM[1];
    if (nameM && nameM[1]) name = unescapeJsonString(nameM[1]).trim();
  }

  if (!userId) {
    const uidFallback = html.match(/"USER_ID"\s*:\s*"(\d+)"/);
    if (uidFallback) userId = uidFallback[1];
  }
  if (!accountId) {
    const accFallback = html.match(/"ACCOUNT_ID"\s*:\s*"(\d+)"/);
    if (accFallback) accountId = accFallback[1];
  }

  let fbDtsg = '';
  for (const re of [
    /"DTSGInitialData"\s*,\s*\[\s*\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/,
    /"DTSGInitData"\s*,\s*\[\s*\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/,
    /name="fb_dtsg"\s+value="([^"]+)"/,
    /"dtsg"\s*:\s*\{\s*"token"\s*:\s*"([^"]+)"/,
    /"fb_dtsg"\s*:\s*"([^"]+)"/,
  ]) {
    const m = html.match(re);
    if (m && m[1]) {
      fbDtsg = unescapeJsonString(m[1]);
      break;
    }
  }

  let lsd = '';
  for (const re of [
    /"LSD"\s*,\s*\[\s*\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/,
    /name="lsd"\s+value="([^"]+)"/,
  ]) {
    const m = html.match(re);
    if (m && m[1]) {
      lsd = unescapeJsonString(m[1]);
      break;
    }
  }

  let avatarUrl = '';
  for (const re of [
    /"profilePicLarge"\s*:\s*\{\s*"uri"\s*:\s*"(https:\\\/\\\/scontent[^"]+)"/,
    /"profilePicMedium"\s*:\s*\{\s*"uri"\s*:\s*"(https:\\\/\\\/scontent[^"]+)"/,
    /"profile_picture"\s*:\s*\{\s*"uri"\s*:\s*"(https:\\\/\\\/scontent[^"]+)"/,
    /"actor_photo"\s*:\s*\{\s*"uri"\s*:\s*"(https:\\\/\\\/scontent[^"]+)"/,
    /<meta\s+property="og:image"\s+content="(https:\/\/scontent[^"]+)"/i,
  ]) {
    const m = html.match(re);
    if (m && m[1]) {
      const candidate = decodeHtmlEntities(unescapeJsonString(m[1]));
      if (/^https:\/\//i.test(candidate)) {
        avatarUrl = candidate;
        break;
      }
    }
  }

  if (!name) {
    const titleM = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleM) {
      const cleaned = decodeHtmlEntities(titleM[1])
        .replace(/^\(\d+\+?\)\s*/, '')
        .replace(/\s*[|\-–]\s*Facebook\s*$/i, '')
        .trim();
      if (
        cleaned &&
        !/^(facebook|log\s*in|đăng\s*nhập|error|lỗi|security\s*check)/i.test(cleaned)
      ) {
        name = cleaned;
      }
    }
  }

  const looksCheckpoint =
    /id="checkpointSubmitButton"|checkpoint_title|\/checkpoint\/block|two_step_verification\/authentication/i.test(
      html
    );
  const looksLoggedOut =
    userId === '0' || (/name="email"[\s\S]{0,600}name="pass"/i.test(html) && !userId);

  return { userId, accountId, name, fbDtsg, lsd, avatarUrl, looksCheckpoint, looksLoggedOut };
}

export async function fetchFacebookPageWithCookie(
  startUrl: string,
  cookieHeader: string,
  userAgent: string,
  proxy?: PersonalProxyConfig
): Promise<{
  finalUrl: string;
  status: number;
  html: string;
  cookieHeader: string;
  cookieChanged: boolean;
  sessionInvalidated: boolean;
}> {
  let currentUrl = startUrl;
  let activeCookie = cookieHeader;
  let cookieChanged = false;
  let sessionInvalidated = false;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsedUrl = new URL(currentUrl);
    const headers = buildBrowserDocumentHeaders(
      userAgent,
      isFacebookHost(parsedUrl.hostname) ? { Cookie: activeCookie } : {}
    );

    const res = await personalHttpRequest(currentUrl, {
      method: 'GET',
      headers,
      proxy,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });

    if (isFacebookHost(parsedUrl.hostname) && res.setCookies.length > 0) {
      const merged = mergeSetCookies(activeCookie, res.setCookies);
      if (merged.changed) {
        activeCookie = merged.header;
        cookieChanged = true;
      }
      if (merged.sessionInvalidated) {
        sessionInvalidated = true;
      }
    }

    if (res.status >= 300 && res.status < 400) {
      const locHeader = res.headers.location;
      const loc = Array.isArray(locHeader) ? locHeader[0] : locHeader;
      if (!loc) break;
      const nextUrl = new URL(loc, currentUrl).toString();
      if (isCheckpointUrl(nextUrl) || isLoginUrl(nextUrl)) {
        return {
          finalUrl: nextUrl,
          status: res.status,
          html: '',
          cookieHeader: activeCookie,
          cookieChanged,
          sessionInvalidated,
        };
      }
      if (!isFacebookHost(new URL(nextUrl).hostname)) {
        return {
          finalUrl: nextUrl,
          status: res.status,
          html: '',
          cookieHeader: activeCookie,
          cookieChanged,
          sessionInvalidated,
        };
      }
      currentUrl = nextUrl;
      continue;
    }

    return {
      finalUrl: currentUrl,
      status: res.status,
      html: res.body.toString('utf8'),
      cookieHeader: activeCookie,
      cookieChanged,
      sessionInvalidated,
    };
  }

  return {
    finalUrl: currentUrl,
    status: 302,
    html: '',
    cookieHeader: activeCookie,
    cookieChanged,
    sessionInvalidated,
  };
}

export interface CookieVerifyResult {
  status: PersonalAccountStatus;
  uid: string;
  name: string;
  username: string;
  profileUrl: string;
  avatarUrl: string;
  fbDtsg: string;
  lsd: string;
  updatedCookie: string;
  cookieChanged: boolean;
  error: string;
}

/**
 * Kiểm tra phiên Cookie tối giản request để hạn chế Checkpoint:
 * - Gọi 1 request duy nhất tới https://www.facebook.com/ (trả sẵn tên, UID, fb_dtsg, lsd, avatar).
 * - Khi đăng nhập mới (light=false), chỉ gọi thêm /me (sau khoảng nghỉ nhỏ) nếu trang chủ chưa đủ tên/dtsg.
 * - Khi check live định kỳ (light=true), chỉ gọi đúng 1 request duy nhất.
 */
export async function verifyCookieSession(
  cookieHeader: string,
  cUser: string,
  opts: { userAgent?: string; proxy?: PersonalProxyConfig; light?: boolean } = {}
): Promise<CookieVerifyResult> {
  const ua = cleanUserAgent(opts.userAgent || '') || DEFAULT_CHROME_USER_AGENT;
  const endpoints = opts.light
    ? ['https://www.facebook.com/']
    : ['https://www.facebook.com/', 'https://www.facebook.com/me'];

  let activeCookie = cookieHeader;
  let cookieChanged = false;
  let bestName = '';
  let bestUsername = '';
  let bestAvatar = '';
  let bestDtsg = '';
  let bestLsd = '';
  let verifiedUid = '';

  for (let i = 0; i < endpoints.length; i++) {
    if (i > 0) {
      await sleep(randomDelayMs(800, 1_500));
    }
    const url = endpoints[i];
    const res = await fetchFacebookPageWithCookie(url, activeCookie, ua, opts.proxy);
    activeCookie = res.cookieHeader;
    if (res.cookieChanged) cookieChanged = true;

    if (isCheckpointUrl(res.finalUrl)) {
      return {
        status: 'checkpoint',
        uid: cUser,
        name: bestName,
        username: bestUsername,
        profileUrl: `https://www.facebook.com/profile.php?id=${cUser}`,
        avatarUrl: bestAvatar,
        fbDtsg: bestDtsg,
        lsd: bestLsd,
        updatedCookie: activeCookie,
        cookieChanged,
        error: 'Nick đang bị Checkpoint hoặc yêu cầu xác minh danh tính trên Facebook.',
      };
    }

    if (res.sessionInvalidated || isLoginUrl(res.finalUrl)) {
      return {
        status: 'expired',
        uid: cUser,
        name: bestName,
        username: bestUsername,
        profileUrl: `https://www.facebook.com/profile.php?id=${cUser}`,
        avatarUrl: bestAvatar,
        fbDtsg: bestDtsg,
        lsd: bestLsd,
        updatedCookie: cookieHeader,
        cookieChanged: false,
        error: 'Cookie đã hết hạn hoặc nick đã đăng xuất trên Facebook.',
      };
    }

    const sig = extractCookieHtmlSignals(res.html);

    if (sig.looksCheckpoint) {
      return {
        status: 'checkpoint',
        uid: cUser,
        name: sig.name || bestName,
        username: bestUsername,
        profileUrl: `https://www.facebook.com/profile.php?id=${cUser}`,
        avatarUrl: sig.avatarUrl || bestAvatar,
        fbDtsg: sig.fbDtsg || bestDtsg,
        lsd: sig.lsd || bestLsd,
        updatedCookie: activeCookie,
        cookieChanged,
        error: 'Nick đang bị Checkpoint hoặc yêu cầu xác minh danh tính trên Facebook.',
      };
    }

    if (sig.looksLoggedOut) {
      return {
        status: 'expired',
        uid: cUser,
        name: bestName,
        username: bestUsername,
        profileUrl: `https://www.facebook.com/profile.php?id=${cUser}`,
        avatarUrl: bestAvatar,
        fbDtsg: bestDtsg,
        lsd: bestLsd,
        updatedCookie: cookieHeader,
        cookieChanged: false,
        error: 'Cookie không hợp lệ hoặc phiên đăng nhập đã hết hạn.',
      };
    }

    if (sig.name && !bestName) bestName = sig.name;
    if (sig.fbDtsg && !bestDtsg) bestDtsg = sig.fbDtsg;
    if (sig.lsd && !bestLsd) bestLsd = sig.lsd;
    if (sig.avatarUrl && !bestAvatar) bestAvatar = sig.avatarUrl;
    if (url.endsWith('/me')) {
      const slug = extractVanityUsername(res.finalUrl);
      if (slug) bestUsername = slug;
    }

    const detectedUid =
      sig.userId && sig.userId !== '0'
        ? sig.userId
        : sig.accountId && sig.accountId !== '0'
          ? sig.accountId
          : '';
    if (detectedUid) {
      verifiedUid = cUser || detectedUid;
      // Chỉ cần trang chủ đã trả đủ tên hoặc đang check nhanh -> dừng ngay, không gọi thêm URL thứ 2
      if (opts.light || (bestName && bestDtsg)) break;
    }
  }

  if (!verifiedUid && !bestDtsg) {
    return {
      status: 'expired',
      uid: cUser,
      name: bestName,
      username: bestUsername,
      profileUrl: `https://www.facebook.com/profile.php?id=${cUser}`,
      avatarUrl: bestAvatar,
      fbDtsg: bestDtsg,
      lsd: bestLsd,
      updatedCookie: cookieHeader,
      cookieChanged: false,
      error: 'Không xác nhận được phiên đăng nhập từ Cookie này (cookie có thể đã hết hạn hoặc bị chặn).',
    };
  }

  const finalUid = verifiedUid || cUser;
  return {
    status: 'live',
    uid: finalUid,
    name: bestName || `Facebook User ${finalUid}`,
    username: bestUsername,
    profileUrl: bestUsername
      ? `https://www.facebook.com/${bestUsername}`
      : `https://www.facebook.com/profile.php?id=${finalUid}`,
    avatarUrl: bestAvatar,
    fbDtsg: bestDtsg,
    lsd: bestLsd,
    updatedCookie: activeCookie,
    cookieChanged,
    error: '',
  };
}

export interface TokenVerifyResult {
  status: PersonalAccountStatus;
  uid: string;
  name: string;
  profileUrl: string;
  avatarUrl: string;
  tokenAppName: string;
  scopes: string[];
  error: string;
}

async function graphPersonalGet<T>(
  pathName: string,
  token: string,
  params: Record<string, string> = {},
  proxy?: PersonalProxyConfig
): Promise<{ ok: true; data: T } | { ok: false; code: number; subcode: number; message: string }> {
  const url = new URL(`https://graph.facebook.com/${pathName}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await personalHttpRequest(url.toString(), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate, br',
    },
    proxy,
    timeoutMs: REQUEST_TIMEOUT_MS,
  });

  type GraphBody = T & { error?: { message?: string; code?: number; error_subcode?: number } };
  const parseBody = (): GraphBody | null => {
    try {
      return JSON.parse(res.body.toString('utf8')) as GraphBody;
    } catch {
      return null;
    }
  };
  const data = parseBody();

  if (res.status < 200 || res.status >= 300 || !data || data.error) {
    return {
      ok: false,
      code: Number(data?.error?.code || 0),
      subcode: Number(data?.error?.error_subcode || 0),
      message: String(data?.error?.message || `HTTP ${res.status}`),
    };
  }
  return { ok: true, data };
}

function classifyGraphError(
  code: number,
  subcode: number,
  raw: string
): {
  status: PersonalAccountStatus;
  message: string;
} {
  if (code === 190 && subcode === 459) {
    return {
      status: 'checkpoint',
      message: 'Nick đang bị Checkpoint (mã 190/459). Hãy mở Facebook xác minh danh tính.',
    };
  }
  if (code === 190 && [460, 463, 467].includes(subcode)) {
    return {
      status: 'expired',
      message: 'Access Token đã hết hạn hoặc nick đã đổi mật khẩu / đăng xuất.',
    };
  }
  if (code === 190) {
    return {
      status: 'expired',
      message: `Access Token không hợp lệ hoặc đã hết hạn (${raw}).`,
    };
  }
  if (code === 368) {
    return {
      status: 'checkpoint',
      message: `Tài khoản đang bị Facebook tạm hạn chế (${raw}).`,
    };
  }
  return {
    status: 'error',
    message: `Facebook báo lỗi: ${raw}`,
  };
}

export async function verifyAccessToken(
  token: string,
  opts: { proxy?: PersonalProxyConfig; includeMeta?: boolean } = {}
): Promise<TokenVerifyResult> {
  interface MeResponse {
    id?: string;
    name?: string;
    picture?: { data?: { url?: string } };
  }

  let meRes = await graphPersonalGet<MeResponse>(
    'me',
    token,
    { fields: 'id,name,picture.type(large)' },
    opts.proxy
  );
  if (!meRes.ok && meRes.code === 100) {
    meRes = await graphPersonalGet<MeResponse>('me', token, { fields: 'id,name' }, opts.proxy);
  }

  if (!meRes.ok) {
    const classified = classifyGraphError(meRes.code, meRes.subcode, meRes.message);
    return {
      status: classified.status,
      uid: '',
      name: '',
      profileUrl: '',
      avatarUrl: '',
      tokenAppName: '',
      scopes: [],
      error: classified.message,
    };
  }

  const uid = String(meRes.data.id || '').trim();
  const name = String(meRes.data.name || '').trim() || `Facebook User ${uid}`;
  const rawAvatar = meRes.data.picture?.data?.url || '';
  const avatarUrl = /^https:\/\//i.test(rawAvatar) ? rawAvatar : '';

  if (!uid) {
    return {
      status: 'error',
      uid: '',
      name: '',
      profileUrl: '',
      avatarUrl: '',
      tokenAppName: '',
      scopes: [],
      error: 'Token không trả về UID tài khoản cá nhân.',
    };
  }

  let tokenAppName = '';
  let scopes: string[] = [];

  // Chỉ lấy tên app & danh sách quyền lúc đăng nhập mới, không gọi dư lúc check live định kỳ
  if (opts.includeMeta !== false) {
    const [appRes, permRes] = await Promise.all([
      graphPersonalGet<{ id?: string; name?: string }>(
        'app',
        token,
        { fields: 'id,name' },
        opts.proxy
      ).catch(() => null),
      graphPersonalGet<{ data?: Array<{ permission: string; status: string }> }>(
        'me/permissions',
        token,
        {},
        opts.proxy
      ).catch(() => null),
    ]);
    tokenAppName = appRes && appRes.ok ? String(appRes.data.name || '').trim() : '';
    scopes =
      permRes && permRes.ok
        ? (permRes.data.data || [])
            .filter((p) => p.status === 'granted')
            .map((p) => p.permission)
        : [];
  }

  return {
    status: 'live',
    uid,
    name,
    profileUrl: `https://www.facebook.com/profile.php?id=${uid}`,
    avatarUrl,
    tokenAppName,
    scopes,
    error: '',
  };
}

export function listPersonalAccounts(): PersonalAccountView[] {
  return listPersonalRecords().map(toPersonalAccountView);
}

export interface ExportedPersonalSession {
  id: string;
  uid: string;
  name: string;
  note: string;
  cookie: string;
  proxy: PersonalProxyConfig | null;
}

/**
 * Trả cookie + proxy của đúng 1 nick theo yêu cầu chủ động từ admin để nạp sang Trình duyệt ảo PC.
 * Không gọi trong danh sách chung; route đã bọc ALLOWED_ADMIN_EMAIL + Cache-Control: no-store.
 */
export function exportPersonalSessionForBrowser(id: string): ExportedPersonalSession {
  const rec = getPersonalRecord(id);
  if (!rec) throw new Error('Không tìm thấy nick Facebook này');
  if (!rec.cookie) {
    throw new Error('Nick này chưa có cookie Facebook (chỉ mới lưu Token hoặc đã xóa cookie)');
  }
  console.log(`[fb-personal] Export session for PC Browser: ${rec.name || rec.uid} (${rec.id})`);
  const proxy =
    rec.proxy?.enabled && rec.proxy.host && rec.proxy.port
      ? {
          enabled: true,
          type: rec.proxy.type,
          host: rec.proxy.host,
          port: rec.proxy.port,
          ...(rec.proxy.username ? { username: rec.proxy.username } : {}),
          ...(rec.proxy.password ? { password: rec.proxy.password } : {}),
        }
      : null;
  return {
    id: rec.id,
    uid: rec.uid,
    name: rec.name,
    note: rec.note,
    cookie: rec.cookie,
    proxy,
  };
}

export interface LoginPersonalInput {
  mode: PersonalAuthMethod;
  cookie?: string;
  token?: string;
  note?: string;
  userAgent?: string;
  proxy?: string | Partial<PersonalProxyConfig> | null;
  accountId?: string;
}

function avatarCachePath(id: string): string {
  const safe = id.replace(/[^A-Za-z0-9_-]/g, '');
  return path.join(env.cacheDir, `fb_personal_${safe}.jpg`);
}

function clearAvatarCache(id: string): void {
  try {
    const p = avatarCachePath(id);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // Bỏ qua lỗi xóa file cache
  }
}

export async function testPersonalProxy(
  input: string | Partial<PersonalProxyConfig> | null,
  accountId?: string
): Promise<{ ip: string; country: string; isp: string; latencyMs: number; summary: string }> {
  const existing = accountId ? getPersonalRecord(accountId)?.proxy : undefined;
  const resolved = resolveProxyInput(input, existing);
  if (!resolved?.enabled) throw new Error('Chưa nhập địa chỉ Proxy để kiểm tra');
  const res = await testProxyConnection(resolved);
  return {
    ...res,
    summary: `${resolved.type.toUpperCase()}://${resolved.host}:${resolved.port}`,
  };
}

export async function loginPersonalAccount(
  input: LoginPersonalInput
): Promise<{ account: PersonalAccountView; updated: boolean }> {
  const mode: PersonalAuthMethod =
    input.mode === 'cookie' || input.mode === 'token' || input.mode === 'both'
      ? input.mode
      : 'cookie';
  const existingById = input.accountId ? getPersonalRecord(input.accountId) : undefined;
  let parsedCookie: ParsedCookie | null = null;
  if (mode === 'cookie' || mode === 'both') parsedCookie = parseFacebookCookie(input.cookie || '');

  // Cookie cho biết UID từ trước, nên nick đã lưu vẫn đi đúng Proxy và User-Agent của nó
  const known = existingById || (parsedCookie ? findPersonalByUid(parsedCookie.cUser) : undefined);
  const userAgent = cleanUserAgent(input.userAgent || known?.userAgent || '');
  const proxy = resolveProxyInput(input.proxy, known?.proxy);

  let parsedToken = '';
  let cookieRes: CookieVerifyResult | null = null;
  let tokenRes: TokenVerifyResult | null = null;

  if (parsedCookie) {
    cookieRes = await verifyCookieSession(parsedCookie.header, parsedCookie.cUser, {
      userAgent,
      proxy,
      light: false,
    });
    if (cookieRes.status !== 'live') {
      throw new Error(cookieRes.error || 'Cookie không đăng nhập được');
    }
  }

  if (mode === 'token' || mode === 'both') {
    parsedToken = parseFacebookToken(input.token || '');
    tokenRes = await verifyAccessToken(parsedToken, { proxy, includeMeta: true });
    if (tokenRes.status !== 'live') {
      throw new Error(tokenRes.error || 'Access Token không hợp lệ');
    }
  }

  if (cookieRes && tokenRes && cookieRes.uid !== tokenRes.uid) {
    throw new Error(
      `Cookie (UID ${cookieRes.uid}) và Access Token (UID ${tokenRes.uid}) không thuộc cùng một nick Facebook.`
    );
  }

  const uid = tokenRes?.uid || cookieRes?.uid || '';
  if (!uid) throw new Error('Không xác định được UID tài khoản Facebook');

  if (existingById && existingById.uid && existingById.uid !== uid) {
    throw new Error(
      `Thông tin vừa nhập thuộc nick UID ${uid}, không khớp với nick đang sửa (UID ${existingById.uid}).`
    );
  }

  const existing = existingById || findPersonalByUid(uid);
  const now = Date.now();
  const finalCookie = cookieRes?.updatedCookie || parsedCookie?.header || existing?.cookie || '';
  const finalToken = parsedToken || existing?.token || '';
  const finalMethod: PersonalAuthMethod =
    finalCookie && finalToken ? 'both' : finalCookie ? 'cookie' : 'token';
  const finalProxy = input.proxy !== undefined ? proxy : existing?.proxy;

  const record: PersonalAccountRecord = {
    id: existing?.id || `fbp_${uid}`,
    uid,
    name: tokenRes?.name || cookieRes?.name || existing?.name || `Facebook User ${uid}`,
    username: cookieRes?.username || existing?.username || '',
    profileUrl:
      cookieRes?.profileUrl ||
      existing?.profileUrl ||
      tokenRes?.profileUrl ||
      `https://www.facebook.com/profile.php?id=${uid}`,
    avatarUrl: tokenRes?.avatarUrl || cookieRes?.avatarUrl || existing?.avatarUrl || '',
    authMethod: finalMethod,
    cookie: finalCookie,
    token: finalToken,
    fbDtsg: cookieRes?.fbDtsg || existing?.fbDtsg || '',
    lsd: cookieRes?.lsd || existing?.lsd || '',
    userAgent: userAgent || existing?.userAgent || '',
    proxy: finalProxy,
    note: input.note !== undefined ? cleanNote(input.note) : existing?.note || '',
    tokenAppName: tokenRes?.tokenAppName || existing?.tokenAppName || '',
    scopes: tokenRes ? tokenRes.scopes : existing?.scopes || [],
    status: 'live',
    lastError: '',
    addedAt: existing?.addedAt || now,
    updatedAt: now,
    lastCheckedAt: now,
    cookieUpdatedAt:
      cookieRes?.cookieChanged || parsedCookie ? now : existing?.cookieUpdatedAt || 0,
    inboxEnabled: existing?.inboxEnabled,
    pageRoles: existing?.pageRoles,
  };

  upsertPersonalRecord(record);
  clearAvatarCache(record.id);
  return { account: toPersonalAccountView(record), updated: Boolean(existing) };
}

export async function checkPersonalAccount(
  id: string,
  opts: { skipCooldown?: boolean } = {}
): Promise<PersonalAccountView> {
  const rec = getPersonalRecord(id);
  if (!rec) throw new Error('Không tìm thấy nick cá nhân này');

  if (!opts.skipCooldown && rec.lastCheckedAt) {
    const elapsed = Date.now() - rec.lastCheckedAt;
    if (elapsed < CHECK_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((CHECK_COOLDOWN_MS - elapsed) / 1000));
      throw new Error(
        `Nick này vừa kiểm tra xong — đợi thêm ${waitSec} giây để tránh gửi yêu cầu liên tục tới Facebook.`
      );
    }
  }

  let cookieRes: CookieVerifyResult | null = null;
  let tokenRes: TokenVerifyResult | null = null;

  if (rec.cookie) {
    try {
      cookieRes = await verifyCookieSession(rec.cookie, rec.uid, {
        userAgent: rec.userAgent,
        proxy: rec.proxy,
        light: true,
      });
    } catch (err) {
      cookieRes = {
        status: 'error',
        uid: rec.uid,
        name: rec.name,
        username: rec.username,
        profileUrl: rec.profileUrl,
        avatarUrl: '',
        fbDtsg: '',
        lsd: '',
        updatedCookie: rec.cookie,
        cookieChanged: false,
        error: (err as Error).message,
      };
    }
  }

  if (rec.token) {
    try {
      tokenRes = await verifyAccessToken(rec.token, {
        proxy: rec.proxy,
        includeMeta: false,
      });
    } catch (err) {
      tokenRes = {
        status: 'error',
        uid: rec.uid,
        name: rec.name,
        profileUrl: rec.profileUrl,
        avatarUrl: '',
        tokenAppName: rec.tokenAppName,
        scopes: rec.scopes,
        error: (err as Error).message,
      };
    }
  }

  let status: PersonalAccountStatus = 'error';
  let lastError = '';

  if (cookieRes && tokenRes) {
    if (cookieRes.status === 'live' && tokenRes.status === 'live') {
      status = 'live';
    } else if (cookieRes.status === 'checkpoint' || tokenRes.status === 'checkpoint') {
      status = 'checkpoint';
      lastError = cookieRes.status === 'checkpoint' ? cookieRes.error : tokenRes.error;
    } else if (cookieRes.status === 'live') {
      status = 'live';
      lastError = `Cookie còn sống, nhưng Token báo lỗi: ${tokenRes.error}`;
    } else if (tokenRes.status === 'live') {
      status = 'live';
      lastError = `Token còn sống, nhưng Cookie báo lỗi: ${cookieRes.error}`;
    } else if (cookieRes.status === 'expired' || tokenRes.status === 'expired') {
      status = 'expired';
      lastError = `${cookieRes.error} | ${tokenRes.error}`;
    } else {
      status = 'error';
      lastError = cookieRes.error || tokenRes.error;
    }
  } else if (cookieRes) {
    status = cookieRes.status;
    lastError = cookieRes.error;
  } else if (tokenRes) {
    status = tokenRes.status;
    lastError = tokenRes.error;
  }

  // Vừa dán Cookie/Token mới trong lúc đang kiểm tra: bỏ kết quả của bản cũ, không ghi đè
  const latest = getPersonalRecord(id);
  if (!latest) throw new Error('Không tìm thấy nick cá nhân này');
  if (latest.cookie !== rec.cookie || latest.token !== rec.token) {
    return toPersonalAccountView(latest);
  }

  const now = Date.now();
  const shouldSaveRotatedCookie =
    Boolean(cookieRes && cookieRes.status === 'live' && cookieRes.cookieChanged && cookieRes.updatedCookie);

  const updated = updatePersonalRecord(id, {
    name:
      (tokenRes?.status === 'live' && tokenRes.name) ||
      (cookieRes?.status === 'live' && cookieRes.name) ||
      rec.name,
    username: (cookieRes?.status === 'live' && cookieRes.username) || rec.username,
    profileUrl: (cookieRes?.status === 'live' && cookieRes.profileUrl) || rec.profileUrl,
    avatarUrl:
      (tokenRes?.status === 'live' && tokenRes.avatarUrl) ||
      (cookieRes?.status === 'live' && cookieRes.avatarUrl) ||
      rec.avatarUrl,
    ...(shouldSaveRotatedCookie
      ? { cookie: cookieRes!.updatedCookie, cookieUpdatedAt: now }
      : {}),
    fbDtsg: cookieRes?.status === 'live' && cookieRes.fbDtsg ? cookieRes.fbDtsg : rec.fbDtsg,
    lsd: cookieRes?.status === 'live' && cookieRes.lsd ? cookieRes.lsd : rec.lsd,
    status,
    lastError,
    lastCheckedAt: now,
  });

  if (status === 'live') clearAvatarCache(id);
  return toPersonalAccountView(updated);
}

export function updatePersonalAccountMeta(
  id: string,
  patch: {
    note?: string;
    userAgent?: string;
    proxy?: string | Partial<PersonalProxyConfig> | null;
    clearCookie?: boolean;
    clearToken?: boolean;
  }
): PersonalAccountView {
  const rec = getPersonalRecord(id);
  if (!rec) throw new Error('Không tìm thấy nick cá nhân này');

  const nextCookie = patch.clearCookie ? '' : rec.cookie;
  const nextToken = patch.clearToken ? '' : rec.token;
  if (!nextCookie && !nextToken) {
    throw new Error(
      'Nick phải giữ ít nhất Cookie hoặc Access Token. Nếu muốn bỏ hẳn hãy chọn Xoá nick.'
    );
  }

  const authMethod: PersonalAuthMethod =
    nextCookie && nextToken ? 'both' : nextCookie ? 'cookie' : 'token';
  const nextProxy = patch.proxy !== undefined ? resolveProxyInput(patch.proxy, rec.proxy) : rec.proxy;

  const updated = updatePersonalRecord(id, {
    ...(patch.note !== undefined ? { note: cleanNote(patch.note) } : {}),
    ...(patch.userAgent !== undefined ? { userAgent: cleanUserAgent(patch.userAgent) } : {}),
    ...(patch.proxy !== undefined ? { proxy: nextProxy } : {}),
    cookie: nextCookie,
    token: nextToken,
    ...(patch.clearCookie ? { fbDtsg: '', lsd: '' } : {}),
    ...(patch.clearToken ? { tokenAppName: '', scopes: [] } : {}),
    authMethod,
  });

  return toPersonalAccountView(updated);
}

export function removePersonalAccount(id: string): { deleted: boolean } {
  const deleted = deletePersonalRecord(id);
  if (deleted) {
    clearAvatarCache(id);
    unlinkNickPages(id);
  }
  return { deleted };
}

async function fetchImageFollowRedirects(
  startUrl: string,
  headers: Record<string, string>,
  proxy?: PersonalProxyConfig
): Promise<{ buffer: Buffer; contentType: string } | null> {
  let currentUrl = startUrl;
  for (let hop = 0; hop < 4; hop++) {
    const res = await personalHttpRequest(currentUrl, {
      method: 'GET',
      headers,
      proxy,
      timeoutMs: 10_000,
      maxBytes: 5 * 1024 * 1024,
    });
    if (res.status >= 300 && res.status < 400) {
      const locHeader = res.headers.location;
      const loc = Array.isArray(locHeader) ? locHeader[0] : locHeader;
      if (!loc) return null;
      currentUrl = new URL(loc, currentUrl).toString();
      // Không gửi Authorization token sang CDN scontent sau redirect
      delete headers.Authorization;
      continue;
    }
    const ctHeader = res.headers['content-type'];
    const ct = (Array.isArray(ctHeader) ? ctHeader[0] : ctHeader) || '';
    if (res.status >= 200 && res.status < 300 && ct.startsWith('image/') && res.body.length > 0) {
      return { buffer: res.body, contentType: ct.split(';')[0] || 'image/jpeg' };
    }
    return null;
  }
  return null;
}

export async function getPersonalAvatarBuffer(
  id: string,
  forceRefresh = false
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
  const rec = getPersonalRecord(id);
  if (!rec) return null;

  const cacheFile = avatarCachePath(id);
  if (!forceRefresh && fs.existsSync(cacheFile)) {
    const stat = fs.statSync(cacheFile);
    if (Date.now() - stat.mtimeMs < AVATAR_CACHE_TTL_MS && stat.size > 0) {
      return { buffer: fs.readFileSync(cacheFile), contentType: 'image/jpeg' };
    }
  }

  const candidates: Array<{ url: string; headers: Record<string, string> }> = [];
  if (rec.token) {
    candidates.push({
      url: `https://graph.facebook.com/${encodeURIComponent(rec.uid)}/picture?type=large`,
      headers: { Authorization: `Bearer ${rec.token}`, 'User-Agent': rec.userAgent || DEFAULT_CHROME_USER_AGENT },
    });
  }
  if (rec.avatarUrl && /^https:\/\//i.test(rec.avatarUrl)) {
    candidates.push({
      url: rec.avatarUrl,
      headers: { 'User-Agent': rec.userAgent || DEFAULT_CHROME_USER_AGENT },
    });
  }

  for (const c of candidates) {
    try {
      const img = await fetchImageFollowRedirects(c.url, { ...c.headers }, rec.proxy);
      if (!img) continue;
      try {
        fs.writeFileSync(cacheFile, img.buffer);
      } catch {
        // Bỏ qua lỗi ghi cache
      }
      return img;
    } catch {
      // Thử nguồn kế tiếp
    }
  }

  return null;
}
