import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Zalo, ZaloApiError, type API } from 'zca-js';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { parseZaloSession, type ZaloCookie } from './zaloCookie';

/**
 * Nick Zalo cá nhân đăng nhập bằng cookie của Zalo Web. Zalo không có API chính thức cho nick cá nhân
 * nên dùng zca-js, thư viện gọi đúng các lệnh mà Zalo Web gọi.
 */
export type ZaloStatus = 'live' | 'expired' | 'error';

interface ZaloRecord {
  id: string;
  uid: string;
  name: string;
  avatarUrl: string;
  phone: string;
  note: string;
  cookies: ZaloCookie[];
  imei: string;
  userAgent: string;
  status: ZaloStatus;
  lastError: string;
  addedAt: number;
  lastCheckedAt: number;
  cookieUpdatedAt: number;
}

/** Gửi ra web, không có giá trị cookie hay mã thiết bị */
export type ZaloAccountView = Omit<ZaloRecord, 'cookies' | 'imei' | 'userAgent'> & { cookieNames: string[] };

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
const TIMEOUT_MS = 20_000;
/** Zalo giữ yêu cầu chờ quét mã QR rất lâu mới trả lời */
const QR_WAIT_MS = 110_000;
const UPLOAD_MS = 90_000;
/** Đăng nhập dồn dập dễ bị Zalo để ý */
const CHECK_GAP_MS = 30_000;
const ZALO_HOSTS = ['zalo.me', 'zaloapp.com', 'zadn.vn', 'zdn.vn'];

/** Không nối được tới Zalo: chưa biết cookie còn sống hay không */
export class ZaloNetworkError extends Error {}

const filePath = path.join(env.dataDir, 'zalo-accounts.enc');
let records: ZaloRecord[] | null = null;
const busy = new Set<string>();
export const zaloLoginTiming = { secondTry: 5_000 };

/** Phần tin nhắn đăng ký vào đây để dùng luôn phiên vừa đăng nhập, khỏi đăng nhập thêm lần nữa */
interface ChatHooks {
  onLogin: (id: string, api: API) => void;
  onRemove: (id: string) => void;
  /** Phiên đang nhận tin của nick, nếu có */
  liveApi: (id: string) => API | undefined;
}
let chat: ChatHooks | null = null;
export function setZaloChatHooks(hooks: ChatHooks): void {
  chat = hooks;
}

function load(): ZaloRecord[] {
  if (!records) {
    records = fs.existsSync(filePath)
      ? decryptJson<ZaloRecord[]>(JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob)
      : [];
  }
  return records;
}

function save(next: ZaloRecord[]): void {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(next)), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmp, filePath);
  records = next;
}

function toView(r: ZaloRecord): ZaloAccountView {
  const { cookies, imei: _imei, userAgent: _userAgent, ...rest } = r;
  return { ...rest, cookieNames: [...new Set(cookies.map((c) => c.name))] };
}

export const listZaloAccounts = (): ZaloAccountView[] => load().map(toView);

export function requireRecord(id: string): ZaloRecord {
  const rec = load().find((r) => r.id === id);
  if (!rec) throw new Error('Không tìm thấy nick Zalo này');
  return rec;
}

/** Thư viện chỉ được gọi tới máy chủ của Zalo */
async function zaloFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const timeoutMs = url.pathname.includes('/qr/waiting-')
    ? QR_WAIT_MS
    : /\/(upload|gif)$/.test(url.pathname)
      ? UPLOAD_MS
      : TIMEOUT_MS;
  if (
    url.protocol !== 'https:' ||
    !ZALO_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))
  ) {
    throw new Error(`Địa chỉ lạ: ${url.hostname}`);
  }
  try {
    const res = await fetch(input, {
      ...init,
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(init?.signal ? [init.signal] : [])]),
    });
    if (res.status >= 500 || res.status === 429)
      throw new ZaloNetworkError(`Zalo đang bận (HTTP ${res.status}), thử lại sau`);
    return res;
  } catch (err) {
    if (err instanceof ZaloNetworkError) throw err;
    const timeout = (err as Error).name === 'TimeoutError';
    throw new ZaloNetworkError(
      timeout ? 'Zalo phản hồi quá chậm, thử lại sau' : 'Điện thoại chạy worker không nối được tới Zalo'
    );
  }
}

export const createZaloClient = (): Zalo =>
  new Zalo({
    checkUpdate: false,
    logging: false,
    // Nhận cả tin mình gửi từ điện thoại
    selfListen: true,
    polyfill: zaloFetch as typeof fetch,
  });

interface Credentials {
  cookies: ZaloCookie[];
  imei: string;
  userAgent: string;
}
interface Session {
  uid: string;
  name: string;
  avatarUrl: string;
  phone: string;
  cookies: ZaloCookie[];
}

/** Cookie sau khi đăng nhập, gồm cả cái Zalo vừa cấp mới */
function cookiesOf(api: API): ZaloCookie[] {
  const now = Date.now();
  return (api.getCookie().toJSON()?.cookies || []).flatMap((c) => {
    const expires = typeof c.expires === 'string' ? Date.parse(c.expires) : NaN;
    if (!c.key || !c.value || expires <= now || !/(^|\.)zalo\.me$/.test(String(c.domain || 'zalo.me')))
      return [];
    return [
      {
        name: c.key,
        value: c.value,
        domain: String(c.domain || 'zalo.me'),
        path: String(c.path || '/'),
      },
    ];
  });
}

async function openApi(cred: Credentials): Promise<API> {
  let api: API;
  try {
    api = await createZaloClient().login({
      // Thư viện sửa thẳng vào mảng này nên đưa bản sao
      cookie: cred.cookies.map((c) => ({ ...c })) as unknown as Parameters<Zalo['login']>[0]['cookie'],
      imei: cred.imei,
      userAgent: cred.userAgent,
      language: 'vi',
    });
  } catch (err) {
    if (err instanceof ZaloNetworkError) throw err;
    // Đứt mạng giữa chừng hoặc Zalo trả lời lạ: đừng vội kết luận cookie hỏng
    if (!(err instanceof ZaloApiError) || err.message.startsWith('Failed to fetch')) {
      console.warn('[zalo] Đăng nhập lỗi:', (err as Error).message);
      throw new ZaloNetworkError('Zalo trả lời không đọc được, thử lại sau');
    }
    throw new Error('Zalo không nhận cookie này. Phiên đã hết hạn hoặc copy thiếu, hãy lấy lại cookie mới.');
  }
  return api;
}

/** Thông tin nick của phiên vừa đăng nhập */
export async function readSession(api: API): Promise<Session> {
  const uid = String(api.getOwnId() || '');
  if (!uid) throw new Error('Zalo không trả về mã tài khoản, hãy đăng nhập lại');
  // Đăng nhập đã xong, không lấy được tên thì vẫn dùng được nick
  const profile = await api
    .fetchAccountInfo()
    .then((res) => res?.profile)
    .catch(() => undefined);
  return {
    uid,
    name: profile?.displayName || profile?.zaloName || '',
    avatarUrl: /^https:\/\//.test(profile?.avatar || '') ? profile!.avatar : '',
    phone: profile?.phoneNumber || '',
    cookies: cookiesOf(api),
  };
}

const cleanNote = (note: string): string =>
  note
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, 120);

async function exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(key)) throw new Error('Đang xử lý, chờ một chút');
  busy.add(key);
  try {
    return await fn();
  } finally {
    busy.delete(key);
  }
}

export interface ZaloLoginInput {
  /** Có = cập nhật cookie cho nick này */
  id: string;
  raw: string;
  note: string;
}

export function loginZalo(input: ZaloLoginInput): Promise<ZaloAccountView> {
  const parsed = parseZaloSession(input.raw);
  const target = input.id ? requireRecord(input.id) : undefined;
  const userAgent = parsed.userAgent || target?.userAgent || DEFAULT_USER_AGENT;

  return exclusive(target?.id || 'login', async () => {
    const cred: Credentials = {
      cookies: parsed.cookies,
      userAgent,
      // Không có thì tạo theo đúng dạng Zalo Web dùng, rồi giữ nguyên cho nick này
      imei:
        parsed.imei ||
        target?.imei ||
        `${crypto.randomUUID()}-${crypto.createHash('md5').update(userAgent).digest('hex')}`,
    };
    const api = await openApi(cred);
    return saveSession(api, await readSession(api), cred, input.note, target);
  });
}

/** Thêm nick, hoặc thay phiên của nick đã có. target = chỉ nhận đúng nick này. */
export function saveSession(
  api: API,
  session: Session,
  cred: Credentials,
  note: string,
  target?: { uid: string; name: string }
): ZaloAccountView {
  if (target && session.uid !== target.uid) {
    throw new Error(`Đây là nick khác${session.name ? ` (${session.name})` : ''}, không phải ${target.name}`);
  }
  const now = Date.now();
  const old = load().find((r) => r.uid === session.uid);
  const rec: ZaloRecord = {
    id: old?.id || crypto.randomUUID(),
    uid: session.uid,
    name: session.name || old?.name || 'Nick Zalo',
    avatarUrl: session.avatarUrl || old?.avatarUrl || '',
    phone: session.phone || old?.phone || '',
    note: cleanNote(note) || old?.note || '',
    cookies: session.cookies.length ? session.cookies : cred.cookies,
    imei: cred.imei,
    userAgent: cred.userAgent,
    status: 'live',
    lastError: '',
    addedAt: old?.addedAt || now,
    lastCheckedAt: now,
    cookieUpdatedAt: now,
  };
  save(old ? load().map((r) => (r.id === old.id ? rec : r)) : [...load(), rec]);
  chat?.onLogin(rec.id, api);
  return toView(rec);
}

function update(id: string, change: Partial<ZaloRecord>): ZaloRecord {
  const next = { ...requireRecord(id), ...change };
  save(load().map((r) => (r.id === id ? next : r)));
  return next;
}

/** Ghi lại thông tin mới nhất của phiên đang sống */
async function saveLive(id: string, api: API): Promise<void> {
  const s = await readSession(api);
  const rec = requireRecord(id);
  update(id, {
    name: s.name || rec.name,
    avatarUrl: s.avatarUrl || rec.avatarUrl,
    phone: s.phone || rec.phone,
    ...(s.cookies.length ? { cookies: s.cookies, cookieUpdatedAt: Date.now() } : {}),
    status: 'live',
    lastError: '',
    lastCheckedAt: Date.now(),
  });
}

/** Báo Zalo là phiên còn đang mở, và giữ lại cookie nếu Zalo vừa đổi */
export async function keepZaloSession(id: string, api: API): Promise<void> {
  await api.keepAlive();
  const cookies = cookiesOf(api);
  const old = load().find((r) => r.id === id);
  if (!old || cookies.length === 0 || JSON.stringify(cookies) === JSON.stringify(old.cookies)) return;
  update(id, { cookies, cookieUpdatedAt: Date.now() });
}

/** Zalo từ chối một lần có thể do trục trặc nhất thời, hỏi lại lần nữa rồi mới coi là hết phiên */
async function openSaved(id: string): Promise<API> {
  try {
    return await openApi(requireRecord(id));
  } catch (err) {
    if (err instanceof ZaloNetworkError) throw err;
    await new Promise((resolve) => setTimeout(resolve, zaloLoginTiming.secondTry));
    return openApi(requireRecord(id));
  }
}

async function reopen(id: string): Promise<API> {
  try {
    const api = await openSaved(id);
    await saveLive(id, api);
    return api;
  } catch (err) {
    update(id, {
      status: err instanceof ZaloNetworkError ? 'error' : 'expired',
      lastError: (err as Error).message,
      lastCheckedAt: Date.now(),
    });
    throw err;
  }
}

/** Đăng nhập lại bằng phiên đã lưu. Lỗi ZaloNetworkError thì thử lại được, lỗi khác là phiên đã hỏng. */
export const reopenZalo = (id: string): Promise<API> => exclusive(id, () => reopen(id));

export function checkZaloAccount(id: string): Promise<ZaloAccountView> {
  const rec = requireRecord(id);
  const wait = rec.lastCheckedAt + CHECK_GAP_MS - Date.now();
  if (wait > 0) throw new Error(`Vừa kiểm tra xong, chờ thêm ${Math.ceil(wait / 1000)} giây`);
  return exclusive(id, async () => {
    const live = chat?.liveApi(id);
    const ok = await live?.fetchAccountInfo().then(
      () => true,
      () => false
    );
    if (live && ok) await saveLive(id, live);
    else {
      // Lỗi đã được ghi vào nick, web đọc từ kết quả trả về
      await reopen(id).then(
        (api) => chat?.onLogin(id, api),
        () => undefined
      );
    }
    return toView(requireRecord(id));
  });
}

export function noteZaloAccount(id: string, note: string): ZaloAccountView {
  return toView(update(id, { note: cleanNote(note) }));
}

/** Chỉ xóa trong SUPER SONAI, phiên trên Zalo Web vẫn còn */
export function removeZaloAccount(id: string): void {
  if (busy.has(id)) throw new Error('Đang xử lý nick này, chờ một chút');
  save(load().filter((r) => r.id !== id));
  chat?.onRemove(id);
}
