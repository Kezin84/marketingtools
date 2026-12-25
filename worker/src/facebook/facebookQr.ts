import crypto from 'node:crypto';
import {
  buildBrowserDocumentHeaders,
  personalHttpRequest,
  type HttpResponseData,
  type PersonalProxyConfig,
} from './facebookHttp';
import {
  extractCookieHtmlSignals,
  isCheckpointUrl,
  isFacebookHost,
  loginPersonalAccount,
  mergeSetCookies,
  resolveProxyInput,
} from './facebookPersonal';
import {
  findPersonalByUid,
  getPersonalRecord,
  type PersonalAccountView,
} from './facebookPersonalStore';
import { dig, errorOf, parseLines } from './personalWeb';

/**
 * Đăng nhập nick cá nhân bằng mã QR của trang đăng nhập facebook.com: worker xin mã, web hiện mã,
 * người dùng quét bằng điện thoại đang có nick rồi nhập mã chữ. Đồng ý xong Facebook trả cookie
 * như một trình duyệt mới, từ đó đi tiếp như khi dán cookie.
 * Mỗi lúc chỉ có một mã, xin mã mới thì mã cũ bị hủy.
 */
type QrStatus = 'waiting' | 'finishing' | 'done' | 'expired' | 'declined' | 'failed';

export interface FacebookQrInput {
  accountId: string;
  note?: string;
  userAgent?: string;
  proxy?: string | Partial<PersonalProxyConfig> | null;
}

export interface FacebookQrView {
  job: string;
  status: QrStatus;
  /** Địa chỉ nằm trong mã QR, web tự vẽ thành hình */
  url: string;
  /** Mã chữ phải nhập trên điện thoại */
  code: string;
  secondsLeft: number;
  error: string;
  account: PersonalAccountView | null;
}

interface QrJob {
  id: string;
  input: FacebookQrInput;
  userAgent: string;
  proxy?: PersonalProxyConfig;
  cookie: string;
  lsd: string;
  waterfallId: string;
  context: string;
  url: string;
  code: string;
  status: QrStatus;
  expiresAt: number;
  error: string;
  account: PersonalAccountView | null;
  cancelled: boolean;
  onLogin: (accountId: string) => void;
}

const LOGIN_URL = 'https://www.facebook.com/login/';
const GRAPHQL_URL = 'https://www.facebook.com/api/graphql/';
/** Số hiệu lệnh trên trang đăng nhập facebook.com, lấy 25/12/2026 */
const POLL = { name: 'CometLoggedOutQrCodeLoginComponentMutation', doc: '29258817180446993' };
const REFRESH = { name: 'CometLoggedOutQrCodeLoginComponentRefreshMutation', doc: '28934383112906874' };
/** Trang của Facebook cũng hỏi 5 giây một lần */
const POLL_MS = 5_000;
/** Mã hết hạn thì tự đổi mã mới, quá chừng này mà chưa ai quét thì thôi */
const JOB_LIFE_MS = 10 * 60_000;
const TIMEOUT_MS = 15_000;
const MAX_NETWORK_ERRORS = 5;
const MAX_HOPS = 8;

const CHANGED = 'Facebook đã đổi cách đăng nhập bằng QR, cần cập nhật worker. Tạm thời hãy dùng Cookie.';

let current: QrJob | null = null;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function cookieValue(header: string, name: string): string {
  const pair = header.split('; ').find((c) => c.startsWith(`${name}=`));
  return pair ? pair.slice(name.length + 1) : '';
}

const signedIn = (job: QrJob) =>
  /^\d{5,30}$/.test(cookieValue(job.cookie, 'c_user')) && cookieValue(job.cookie, 'xs').length >= 10;

function keepCookies(job: QrJob, res: HttpResponseData): void {
  job.cookie = mergeSetCookies(job.cookie, res.setCookies).header;
}

function toView(job: QrJob): FacebookQrView {
  return {
    job: job.id,
    status: job.status,
    url: job.url,
    code: job.code,
    secondsLeft: Math.max(0, Math.ceil((job.expiresAt - Date.now()) / 1000)),
    error: job.error,
    account: job.account,
  };
}

/** Mở trang như trình duyệt, tự theo các lần chuyển trang và giữ cookie nhận được */
async function openPage(
  job: QrJob,
  startUrl: string,
  enough: () => boolean = () => false
): Promise<{ url: string; html: string }> {
  let url = startUrl;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !isFacebookHost(target.hostname)) break;
    const res = await personalHttpRequest(url, {
      headers: buildBrowserDocumentHeaders(job.userAgent, job.cookie ? { Cookie: job.cookie } : {}),
      proxy: job.proxy,
      timeoutMs: TIMEOUT_MS,
    });
    keepCookies(job, res);
    const next = [res.headers.location].flat()[0];
    if (enough() || res.status < 300 || res.status >= 400 || !next) {
      return { url, html: res.body.toString('utf8') };
    }
    url = new URL(next, url).toString();
  }
  return { url, html: '' };
}

/** Gửi một lệnh như trang đăng nhập, lúc chưa có nick nào */
async function ask(
  job: QrJob,
  command: { name: string; doc: string },
  variables: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const body = new URLSearchParams({
    av: '0',
    __user: '0',
    __a: '1',
    __comet_req: '15',
    lsd: job.lsd,
    jazoest: `2${[...job.lsd].reduce((sum, c) => sum + c.charCodeAt(0), 0)}`,
    fb_api_caller_class: 'RelayModern',
    fb_api_req_friendly_name: command.name,
    server_timestamps: 'true',
    variables: JSON.stringify(variables),
    doc_id: command.doc,
  }).toString();
  const headers = buildBrowserDocumentHeaders(job.userAgent, { Cookie: job.cookie });
  delete headers['Upgrade-Insecure-Requests'];
  delete headers['Sec-Fetch-User'];
  delete headers['Cache-Control'];
  const res = await personalHttpRequest(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      ...headers,
      Accept: '*/*',
      Origin: 'https://www.facebook.com',
      Referer: LOGIN_URL,
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      'X-FB-LSD': job.lsd,
      'X-FB-Friendly-Name': command.name,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': String(Buffer.byteLength(body)),
    },
    body,
    proxy: job.proxy,
    timeoutMs: TIMEOUT_MS,
  });
  keepCookies(job, res);
  const lines = parseLines(res.body);
  const data = lines.map((line) => line.data).find((d) => d && typeof d === 'object');
  if (data) return data as Record<string, unknown>;
  // Lỗi phía Facebook lúc quá tải: để vòng chờ hỏi lại
  if (res.status >= 500) throw new Error(`Facebook trả mã ${res.status}`);
  const reason = errorOf(lines);
  throw new FacebookRefusal(!reason || reason.includes('cập nhật worker') ? CHANGED : reason);
}

/** Facebook trả lời rõ là không được, hỏi lại cũng vậy */
class FacebookRefusal extends Error {}

function useCode(job: QrJob, props: unknown): boolean {
  const context = dig(props, 'encrypted_context');
  const url = dig(props, 'qr_code');
  const code = dig(props, 'short_nonce');
  if (typeof context !== 'string' || typeof url !== 'string' || typeof code !== 'string') return false;
  if (!context || !code || !url.startsWith('https://')) return false;
  Object.assign(job, { context, url, code });
  return true;
}

async function newCode(job: QrJob): Promise<void> {
  const data = await ask(job, REFRESH, { source: 'login_page' });
  if (!useCode(job, data.request_qr_code_login_props)) throw new FacebookRefusal(CHANGED);
}

async function open(job: QrJob): Promise<void> {
  const { url, html } = await openPage(job, LOGIN_URL);
  job.lsd = extractCookieHtmlSignals(html).lsd;
  if (!job.lsd) {
    throw new Error(
      isCheckpointUrl(url)
        ? 'Facebook đang chặn mạng này, hãy thử Proxy khác.'
        : 'Chưa mở được trang đăng nhập Facebook, thử lại sau ít phút hoặc dùng Cookie.'
    );
  }
  let props: unknown = null;
  try {
    props = JSON.parse(html.match(/"qr_code_login_data":(\{[^{}]*\})/)?.[1] || 'null');
  } catch {
    // Trang không kèm mã thì xin riêng bên dưới
  }
  if (!useCode(job, props)) await newCode(job);
}

async function finish(job: QrJob, redirect: string): Promise<void> {
  job.status = 'finishing';
  let last = '';
  if (!signedIn(job)) {
    last = (await openPage(job, new URL(redirect || '/', LOGIN_URL).toString(), () => signedIn(job))).url;
  }
  if (job.cancelled) return;
  if (!signedIn(job)) {
    const names = job.cookie.split('; ').map((c) => c.split('=')[0]).join(', ');
    const page = new URL(last || LOGIN_URL).pathname;
    console.warn(`[facebook] QR đã đồng ý nhưng chưa có phiên: trang ${page}, cookie ${names}`);
    throw new Error(
      // Trang này bắt làm captcha, phải do người thật làm trên trình duyệt
      page.startsWith('/two_step_verification/authentication')
        ? 'Điện thoại đã đồng ý, nhưng Facebook bắt làm thêm captcha mà ở đây không làm được. Quét lại cũng vậy, hãy đăng nhập nick này bằng Cookie.'
        : isCheckpointUrl(last)
        ? `Điện thoại đã đồng ý, nhưng Facebook đòi xác minh thêm (trang ${page}). Hãy đăng nhập nick này bằng Cookie.`
        : `Điện thoại đã đồng ý nhưng Facebook chưa cho vào (trang ${page}). Lấy mã mới thử lại hoặc dùng Cookie.`
    );
  }

  const known = job.input.accountId ? undefined : findPersonalByUid(cookieValue(job.cookie, 'c_user'));
  const { account } = await loginPersonalAccount({
    mode: 'cookie',
    cookie: job.cookie,
    note: job.input.note,
    // Phiên này gắn với User-Agent vừa dùng, nick cũ đang lưu kiểu khác thì phải đổi theo
    userAgent: job.userAgent || (known?.userAgent ? buildBrowserDocumentHeaders()['User-Agent'] : undefined),
    proxy: job.input.proxy,
    accountId: job.input.accountId || undefined,
  });
  job.account = account;
  job.status = 'done';
  job.onLogin(account.id);
}

async function watch(job: QrJob): Promise<void> {
  let networkErrors = 0;
  while (!job.cancelled) {
    await sleep(POLL_MS);
    if (job.cancelled) return;
    if (Date.now() >= job.expiresAt) {
      job.status = 'expired';
      return;
    }
    let state: unknown;
    let redirect: unknown;
    try {
      const data = await ask(job, POLL, { encrypted_context: job.context, waterfall_id: job.waterfallId });
      const result = data.xfb_two_step_verification_complete_if_approval_state_allowed;
      state = dig(result, 'state');
      redirect = dig(result, 'redirect_uri');
      if (state === 'EXPIRED' && !job.cancelled) await newCode(job);
      networkErrors = 0;
    } catch (err) {
      if (err instanceof FacebookRefusal || ++networkErrors >= MAX_NETWORK_ERRORS) throw err;
      continue;
    }
    if (job.cancelled) return;
    if (state === 'ALLOWED') return finish(job, typeof redirect === 'string' ? redirect : '');
    if (state === 'DENIED') {
      job.status = 'declined';
      return;
    }
  }
}

export async function startFacebookQr(
  input: FacebookQrInput,
  onLogin: (accountId: string) => void
): Promise<FacebookQrView> {
  const target = input.accountId ? getPersonalRecord(input.accountId) : undefined;
  if (input.accountId && !target) throw new Error('Không tìm thấy nick này, hãy tải lại trang');
  const proxy = resolveProxyInput(input.proxy, target?.proxy);
  if (current) cancelFacebookQr(current.id);
  const job: QrJob = {
    id: crypto.randomUUID(),
    input,
    userAgent: input.userAgent || target?.userAgent || '',
    proxy,
    // Đăng nhập lại thì giữ dấu thiết bị cũ để Facebook không coi là máy lạ
    cookie: (target?.cookie || '')
      .split('; ')
      .filter((c) => /^(datr|sb)=/.test(c))
      .join('; '),
    lsd: '',
    waterfallId: crypto.randomUUID(),
    context: '',
    url: '',
    code: '',
    status: 'waiting',
    expiresAt: Date.now() + JOB_LIFE_MS,
    error: '',
    account: null,
    cancelled: false,
    onLogin,
  };
  current = job;
  try {
    await open(job);
  } catch (err) {
    if (current === job) current = null;
    throw err;
  }
  if (job.cancelled) throw new Error('Mã này đã bị hủy');
  void watch(job).catch((err: Error) => {
    if (job.cancelled) return;
    console.warn('[facebook] Đăng nhập QR lỗi:', err.message.split('\n')[0]);
    job.error = err.message;
    job.status = 'failed';
  });
  return toView(job);
}

export function facebookQrStatus(id: string): FacebookQrView {
  if (!current || current.id !== id) throw new Error('Mã này không còn dùng được, hãy lấy mã mới');
  return toView(current);
}

export function cancelFacebookQr(id: string): void {
  if (!current || current.id !== id) return;
  current.cancelled = true;
  current = null;
}
