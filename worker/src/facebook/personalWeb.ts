import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildBrowserDocumentHeaders,
  personalHttpRequest,
  type HttpResponseData,
} from './facebookHttp';
import {
  checkPersonalAccount,
  fetchFacebookPageWithCookie,
  isCheckpointUrl,
  isLoginUrl,
  mergeSetCookies,
} from './facebookPersonal';
import {
  getPersonalRecord,
  updatePersonalRecord,
  type PersonalAccountRecord,
} from './facebookPersonalStore';
import { resolveUpload, type UploadedFile } from './facebookService';

/** Gọi trang web Facebook bằng cookie của nick, dùng chung cho đăng bài và bình luận. */

const HTTP_TIMEOUT_MS = 45_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_PHOTO_MB = 10;

/** Lệnh đã gửi đi nhưng không biết kết quả */
export class UnsureError extends Error {}

/** Facebook dùng số này để đối chiếu với fb_dtsg */
const jazoest = (token: string): string =>
  `2${[...token].reduce((sum, c) => sum + (c.codePointAt(0) || 0), 0)}`;

/** Xác nhận nick còn đăng nhập và lấy mã phiên mới. */
export async function openSession(accountId: string): Promise<PersonalAccountRecord> {
  // Mở trang chủ một lần để biết nick còn sống và lấy mã phiên mới
  const view = await checkPersonalAccount(accountId, { skipCooldown: true });
  if (view.status !== 'live') throw new Error(view.lastError || 'Nick này không còn đăng nhập');
  const rec = getPersonalRecord(accountId);
  if (!rec?.cookie) throw new Error('Nick này chưa có cookie nên không dùng được');
  if (!rec.fbDtsg || !rec.lsd) throw new Error('Không lấy được mã phiên của nick, hãy dán lại cookie');
  const acting = rec.cookie.match(/(?:^|;\s*)i_user=(\d+)/)?.[1];
  if (acting && acting !== rec.uid) {
    throw new Error('Cookie này đang chuyển sang Trang hoặc hồ sơ khác. Hãy chuyển về nick chính rồi lấy lại cookie.');
  }
  return rec;
}

/** Mở một trang như trình duyệt, trả về HTML. */
export async function openPage(
  accountId: string,
  url: string
): Promise<{ html: string; finalUrl: string }> {
  const rec = getPersonalRecord(accountId);
  if (!rec?.cookie) throw new Error('Nick này chưa có cookie');
  const res = await fetchFacebookPageWithCookie(url, rec.cookie, rec.userAgent, rec.proxy);
  if (isCheckpointUrl(res.finalUrl)) {
    throw new Error('Facebook đòi xác minh nick. Mở Facebook trên điện thoại để xác minh rồi thử lại.');
  }
  if (res.sessionInvalidated || isLoginUrl(res.finalUrl)) {
    throw new Error('Nick đã bị đăng xuất, hãy dán cookie mới.');
  }
  // Người dùng vừa dán cookie mới thì không ghi đè
  if (res.cookieChanged && getPersonalRecord(accountId)?.cookie === rec.cookie) {
    updatePersonalRecord(accountId, { cookie: res.cookieHeader, cookieUpdatedAt: Date.now() });
  }
  if (res.status !== 200) throw new Error(`Facebook trả mã ${res.status}`);
  return { html: res.html, finalUrl: res.finalUrl };
}

/** body rỗng và không có contentType = lệnh đọc (GET) */
export async function send(
  rec: PersonalAccountRecord,
  url: string,
  body: string | Buffer,
  contentType: string,
  timeoutMs: number,
  extra: Record<string, string> = {}
): Promise<HttpResponseData> {
  const headers = buildBrowserDocumentHeaders(rec.userAgent, {
    Cookie: getPersonalRecord(rec.id)?.cookie || rec.cookie,
  });
  delete headers['Upgrade-Insecure-Requests'];
  delete headers['Sec-Fetch-User'];
  delete headers['Cache-Control'];
  const reading = !contentType;
  const res = await personalHttpRequest(url, {
    method: reading ? 'GET' : 'POST',
    headers: {
      ...headers,
      Accept: '*/*',
      Referer: 'https://www.facebook.com/',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': url.startsWith('https://www.') ? 'same-origin' : 'same-site',
      'X-FB-LSD': rec.lsd,
      ...(reading
        ? {}
        : {
            Origin: 'https://www.facebook.com',
            'Content-Type': contentType,
            'Content-Length': String(Buffer.byteLength(body)),
          }),
      ...extra,
    },
    ...(reading ? {} : { body }),
    proxy: rec.proxy,
    timeoutMs,
  });
  const latest = getPersonalRecord(rec.id);
  if (latest?.cookie && res.setCookies.length > 0) {
    const merged = mergeSetCookies(latest.cookie, res.setCookies);
    if (merged.changed && !merged.sessionInvalidated) {
      updatePersonalRecord(rec.id, { cookie: merged.header, cookieUpdatedAt: Date.now() });
    }
  }
  return res;
}

/** Facebook trả một hoặc nhiều dòng JSON, đứng sau "for (;;);" */
export function parseLines(body: Buffer): Array<Record<string, unknown>> {
  return body
    .toString('utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        const v: unknown = JSON.parse(line.trim().replace(/^for \(;;\);/, ''));
        return v && typeof v === 'object' ? [v as Record<string, unknown>] : [];
      } catch {
        return [];
      }
    });
}

export function dig(value: unknown, ...keys: string[]): unknown {
  return keys.reduce<unknown>(
    (v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined),
    value
  );
}

export function errorOf(lines: Array<Record<string, unknown>>): string {
  for (const line of lines) {
    const first = Array.isArray(line.errors)
      ? line.errors.find((e) => dig(e, 'severity') !== 'WARNING') || line.errors[0]
      : undefined;
    if (!first && !line.error) continue;
    const code = Number(
      dig(first, 'api_error_code') || dig(first, 'code') || dig(line.error, 'code') || line.error || 0
    );
    const text = [
      dig(first, 'summary'),
      dig(first, 'description'),
      dig(first, 'message'),
      line.errorSummary,
      line.errorDescription,
      dig(line.error, 'message'),
    ]
      .filter((x): x is string => typeof x === 'string' && x !== '')
      .join(' - ')
      .slice(0, 300);
    if (code === 368) return `Facebook đang tạm chặn nick này làm việc này. Nghỉ vài ngày rồi thử lại. (${text})`;
    if (code === 1357001) return 'Nick đã bị đăng xuất, hãy dán cookie mới.';
    if (/checkpoint|confirm your identity|verify your identity/i.test(text)) {
      return 'Facebook đòi xác minh nick. Mở Facebook trên điện thoại để xác minh rồi thử lại.';
    }
    if (/document.*(not found|does not exist)|persisted ?query|coerc|was not provided/i.test(text)) {
      return `Facebook đã đổi trang web, cần cập nhật worker. Tạm thời làm thẳng trên Facebook. (${text})`;
    }
    return `Facebook báo lỗi: ${text || `mã ${code}`}`;
  }
  return '';
}

export const commonParams = (rec: PersonalAccountRecord): Record<string, string> => ({
  av: rec.uid,
  __user: rec.uid,
  __a: '1',
  __comet_req: '15',
  fb_dtsg: rec.fbDtsg,
  jazoest: jazoest(rec.fbDtsg),
  lsd: rec.lsd,
});

/** Tải ảnh lên bằng nick, trả về mã ảnh để gắn vào bài hoặc bình luận */
export async function uploadPhoto(rec: PersonalAccountRecord, file: UploadedFile): Promise<string> {
  const { path: source, mime } = await resolveUpload(file, MAX_PHOTO_MB);
  const boundary = `----WebKitFormBoundary${crypto.randomBytes(12).toString('hex')}`;
  const field = (name: string, value: string) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
  const name = `photo${path.extname(file.filename).replace(/[^.\w]/g, '')}`;
  const body = Buffer.concat([
    Buffer.from(
      field('source', '8') +
        field('profile_id', rec.uid) +
        field('waterfallxapp', 'comet') +
        field('upload_id', `jsc_c_${crypto.randomBytes(3).toString('hex')}`) +
        `--${boundary}\r\nContent-Disposition: form-data; name="farr"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`
    ),
    await fs.promises.readFile(source),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const query = new URLSearchParams(commonParams(rec));
  const res = await send(
    rec,
    `https://upload.facebook.com/ajax/react_composer/attachments/photo/upload?${query}`,
    body,
    `multipart/form-data; boundary=${boundary}`,
    UPLOAD_TIMEOUT_MS
  );
  const lines = parseLines(res.body);
  const id = dig(lines[0], 'payload', 'photoID');
  if (typeof id === 'string' || typeof id === 'number') return String(id);
  throw new Error(`Chưa tải được ảnh lên. ${errorOf(lines) || `Facebook trả mã ${res.status}`}`);
}

export const relayVars = (
  providers: Record<string, boolean | number | string>
): Record<string, boolean | number | string> =>
  Object.fromEntries(
    Object.entries(providers).map(([k, v]) => [`__relay_internal__pv__${k}relayprovider`, v])
  );

type Lines = Array<Record<string, unknown>>;

/** Gửi một lệnh ghi. Chỉ gửi một lần, không tự gửi lại. */
export async function mutate(
  rec: PersonalAccountRecord,
  name: string,
  docId: string,
  variables: Record<string, unknown>
): Promise<{ lines: Lines; res: HttpResponseData }> {
  const body = new URLSearchParams({
    ...commonParams(rec),
    fb_api_caller_class: 'RelayModern',
    fb_api_req_friendly_name: name,
    server_timestamps: 'true',
    variables: JSON.stringify(variables),
    doc_id: docId,
  }).toString();
  try {
    const res = await send(
      rec,
      'https://www.facebook.com/api/graphql/',
      body,
      'application/x-www-form-urlencoded',
      HTTP_TIMEOUT_MS,
      { 'X-FB-Friendly-Name': name }
    );
    return { lines: parseLines(res.body), res };
  } catch (err) {
    throw new UnsureError(`Mất kết nối lúc đang gửi: ${(err as Error).message}`);
  }
}

/** Lệnh ghi không có kết quả như mong đợi: lỗi rõ ràng hay là không chắc */
export function mutationError(lines: Lines, res: HttpResponseData): Error {
  const error = errorOf(lines);
  if (error) return new Error(error);
  const location = String(res.headers.location || '');
  if (res.status >= 300 && res.status < 400 && /checkpoint|login/.test(location)) {
    return new Error('Facebook đòi đăng nhập hoặc xác minh lại nick này.');
  }
  return new UnsureError(`Facebook trả lời khác thường (mã ${res.status}).`);
}
