import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { formatProxySummary, type PersonalProxyConfig } from './facebookHttp';

export type PersonalAuthMethod = 'cookie' | 'token' | 'both';
export type PersonalAccountStatus = 'live' | 'checkpoint' | 'expired' | 'error';

/** Nick có chuyển sang Trang được không, theo lần thử gần nhất */
export interface PageRole {
  manages: boolean;
  at: number;
}

export interface PersonalAccountRecord {
  id: string;
  uid: string;
  name: string;
  username: string;
  profileUrl: string;
  avatarUrl: string;
  authMethod: PersonalAuthMethod;
  cookie: string;
  token: string;
  fbDtsg: string;
  lsd: string;
  userAgent: string;
  proxy?: PersonalProxyConfig;
  note: string;
  tokenAppName: string;
  scopes: string[];
  status: PersonalAccountStatus;
  lastError: string;
  addedAt: number;
  updatedAt: number;
  lastCheckedAt: number;
  cookieUpdatedAt?: number;
  /** Đang nhận và gửi tin nhắn Messenger cho nick này */
  inboxEnabled?: boolean;
  /** Theo mã Trang */
  pageRoles?: Record<string, PageRole>;
}

/** Dữ liệu an toàn gửi ra web UI — không bao giờ lộ cookie, token hoặc mật khẩu proxy gốc. */
export interface PersonalAccountView {
  id: string;
  uid: string;
  name: string;
  username: string;
  profileUrl: string;
  hasAvatar: boolean;
  authMethod: PersonalAuthMethod;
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
  proxyType: 'http' | 'https' | 'socks5' | '';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyHasAuth: boolean;
  note: string;
  tokenAppName: string;
  scopes: string[];
  status: PersonalAccountStatus;
  lastError: string;
  addedAt: number;
  updatedAt: number;
  lastCheckedAt: number;
  cookieUpdatedAt: number;
  inboxEnabled: boolean;
  pageRoles: Record<string, PageRole>;
}

interface PersonalStoreState {
  accounts: PersonalAccountRecord[];
}

const filePath = path.join(env.dataDir, 'facebook-personal.enc');
let state: PersonalStoreState | null = null;

function loadState(): PersonalStoreState {
  if (!state) {
    if (fs.existsSync(filePath)) {
      const parsed = decryptJson<PersonalStoreState>(
        JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob
      );
      state = {
        accounts: Array.isArray(parsed?.accounts) ? parsed.accounts : [],
      };
    } else {
      state = { accounts: [] };
    }
  }
  return state;
}

function saveState(next: PersonalStoreState): PersonalStoreState {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(encryptJson(next)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  state = next;
  return next;
}

export function extractCookieKeys(cookie: string): string[] {
  if (!cookie) return [];
  const keys: string[] = [];
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k && !keys.includes(k)) keys.push(k);
  }
  return keys;
}

export function missingDeviceCookieNames(cookieKeys: string[]): string[] {
  if (cookieKeys.length === 0) return [];
  const set = new Set(cookieKeys);
  return ['datr', 'sb'].filter((k) => !set.has(k));
}

export function maskCookie(cookie: string): string {
  if (!cookie) return '';
  const parts = cookie
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  const cUser = parts.find((p) => p.startsWith('c_user='))?.slice(7) || '';
  const maskedUid =
    cUser.length > 8 ? `${cUser.slice(0, 4)}•••${cUser.slice(-3)}` : cUser ? '••••' : '';
  const prefix = maskedUid ? `c_user=${maskedUid}; xs=••••` : 'xs=••••';
  return `${prefix} (${parts.length} mục)`;
}

export function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 12) return '••••••••';
  return `${token.slice(0, 6)}••••••${token.slice(-4)}`;
}

export function toPersonalAccountView(r: PersonalAccountRecord): PersonalAccountView {
  const cookieKeys = extractCookieKeys(r.cookie);
  const proxyOn = Boolean(r.proxy?.enabled && r.proxy.host && r.proxy.port);
  return {
    id: r.id,
    uid: r.uid,
    name: r.name,
    username: r.username,
    profileUrl: r.profileUrl,
    hasAvatar: Boolean(r.avatarUrl || r.token),
    authMethod: r.authMethod,
    hasCookie: Boolean(r.cookie),
    hasToken: Boolean(r.token),
    hasDtsg: Boolean(r.fbDtsg),
    cookiePreview: maskCookie(r.cookie),
    cookieKeys,
    missingDeviceCookies: missingDeviceCookieNames(cookieKeys),
    tokenPreview: maskToken(r.token),
    userAgent: r.userAgent,
    proxyEnabled: proxyOn,
    proxySummary: proxyOn ? formatProxySummary(r.proxy) : '',
    proxyType: proxyOn ? r.proxy!.type : '',
    proxyHost: proxyOn ? r.proxy!.host : '',
    proxyPort: proxyOn ? r.proxy!.port : 0,
    proxyUsername: proxyOn ? r.proxy!.username || '' : '',
    proxyHasAuth: proxyOn ? Boolean(r.proxy!.username || r.proxy!.password) : false,
    note: r.note,
    tokenAppName: r.tokenAppName,
    scopes: r.scopes || [],
    status: r.status,
    lastError: r.lastError,
    addedAt: r.addedAt,
    updatedAt: r.updatedAt,
    lastCheckedAt: r.lastCheckedAt,
    cookieUpdatedAt: r.cookieUpdatedAt || 0,
    inboxEnabled: Boolean(r.inboxEnabled),
    pageRoles: r.pageRoles || {},
  };
}

export function listPersonalRecords(): PersonalAccountRecord[] {
  return [...loadState().accounts];
}

export function getPersonalRecord(id: string): PersonalAccountRecord | undefined {
  return loadState().accounts.find((a) => a.id === id);
}

export function findPersonalByUid(uid: string): PersonalAccountRecord | undefined {
  return loadState().accounts.find((a) => a.uid === uid);
}

export function upsertPersonalRecord(record: PersonalAccountRecord): PersonalAccountRecord {
  const current = loadState().accounts;
  const idx = current.findIndex((a) => a.id === record.id || a.uid === record.uid);
  const next = [...current];
  if (idx >= 0) next[idx] = record;
  else next.unshift(record);
  saveState({ accounts: next });
  return record;
}

export function updatePersonalRecord(
  id: string,
  patch: Partial<PersonalAccountRecord>
): PersonalAccountRecord {
  const current = loadState().accounts;
  const idx = current.findIndex((a) => a.id === id);
  if (idx < 0) throw new Error('Không tìm thấy nick cá nhân này');
  const updated: PersonalAccountRecord = {
    ...current[idx],
    ...patch,
    id: current[idx].id,
    updatedAt: Date.now(),
  };
  const next = [...current];
  next[idx] = updated;
  saveState({ accounts: next });
  return updated;
}

export function deletePersonalRecord(id: string): boolean {
  const current = loadState().accounts;
  const next = current.filter((a) => a.id !== id);
  if (next.length === current.length) return false;
  saveState({ accounts: next });
  return true;
}
