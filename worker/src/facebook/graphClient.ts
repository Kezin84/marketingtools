import crypto from 'node:crypto';

export const GRAPH_VERSION = 'v27.0';
const HOSTS = { main: 'graph.facebook.com', video: 'graph-video.facebook.com' };
const TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 90_000;

const isRateCode = (code: number): boolean =>
  [4, 17, 32, 613].includes(code) || (code >= 80000 && code < 80100);

export class FacebookError extends Error {
  constructor(
    message: string,
    readonly code = 0,
    readonly subcode = 0
  ) {
    super(message);
  }

  get isTokenDead(): boolean {
    return this.code === 190;
  }

  /** Không nhận được trả lời, nên không biết Facebook đã làm hay chưa */
  get isUnsure(): boolean {
    return this.code === 0;
  }

  get isRateLimited(): boolean {
    return isRateCode(this.code);
  }
}

export interface PageUsage {
  /** Phần trăm hạn mức Facebook đã dùng */
  percent: number;
  /** Giờ được gọi lại, 0 = không bị chặn */
  blockedUntil: number;
}
const usageByPage = new Map<string, PageUsage>();
export const pageUsage = (pageId: string): PageUsage | undefined => usageByPage.get(pageId);

function recordUsage(pageId: string, header: string | null): void {
  if (!header) return;
  try {
    const groups = Object.values(JSON.parse(header) as Record<string, Array<Record<string, unknown>>>);
    let percent = 0;
    let waitMinutes = 0;
    for (const u of groups.flat()) {
      for (const key of ['call_count', 'total_time', 'total_cputime']) {
        percent = Math.max(percent, Number(u[key]) || 0);
      }
      waitMinutes = Math.max(waitMinutes, Number(u.estimated_time_to_regain_access) || 0);
    }
    usageByPage.set(pageId, {
      percent,
      blockedUntil: waitMinutes ? Date.now() + waitMinutes * 60_000 : 0,
    });
  } catch {
    // Facebook đổi dạng header thì thôi, vẫn còn mã lỗi giới hạn để biết đường giãn ra
  }
}

function describe(code: number, subcode: number, raw: string): string {
  if (code === 190) return 'Facebook đã hủy phiên kết nối. Hãy đăng nhập Facebook lại.';
  if (subcode === 2018278) {
    return 'Khách nhắn đã quá 24 giờ, Facebook không cho trả lời qua SUPER SONAI. Hãy trả lời trong Meta Business Suite.';
  }
  if (code === 551) return 'Khách này hiện không nhận tin nhắn từ Trang.';
  if (isRateCode(code)) {
    return 'Facebook đang giới hạn số lần gọi. Hãy đợi vài phút rồi thử lại.';
  }
  if (code === 10 || (code >= 200 && code < 300)) {
    return `Facebook chưa cho app quyền làm việc này (app đang thử nghiệm hoặc thiếu quyền). Chi tiết: ${raw}`;
  }
  return `Facebook báo lỗi: ${raw}`;
}

interface GraphOptions {
  token?: string;
  appSecret?: string;
  method?: 'GET' | 'POST' | 'DELETE';
  params?: Record<string, string>;
  body?: unknown;
  /** Gửi kèm tệp */
  form?: FormData;
  timeoutMs?: number;
  host?: keyof typeof HOSTS;
  /** Ghi lại hạn mức đã dùng của Trang này */
  usageFor?: string;
}

export async function graph<T>(pathName: string, opts: GraphOptions = {}): Promise<T> {
  const url = new URL(`https://${HOSTS[opts.host || 'main']}/${GRAPH_VERSION}/${pathName}`);
  for (const [k, v] of Object.entries(opts.params || {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = {};
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
    if (opts.appSecret) {
      url.searchParams.set(
        'appsecret_proof',
        crypto.createHmac('sha256', opts.appSecret).update(opts.token).digest('hex')
      );
    }
  }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
      signal: AbortSignal.timeout(opts.timeoutMs || (opts.form ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS)),
    });
  } catch {
    // Không đưa lỗi gốc ra ngoài: URL có thể chứa App Secret
    throw new FacebookError('Không gọi được Facebook. Kiểm tra mạng của máy chạy worker.');
  }
  if (opts.usageFor) recordUsage(opts.usageFor, res.headers.get('x-business-use-case-usage'));
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: { message?: string; code?: number; error_subcode?: number } })
    | null;
  if (!res.ok || !data || data.error) {
    const code = Number(data?.error?.code || 0);
    const subcode = Number(data?.error?.error_subcode || 0);
    const raw = String(data?.error?.message || `HTTP ${res.status}`);
    throw new FacebookError(describe(code, subcode, raw), code, subcode);
  }
  return data;
}
