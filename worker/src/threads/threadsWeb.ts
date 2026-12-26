import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import {
  buildBrowserDocumentHeaders,
  personalHttpRequest,
  sanitizeHeaderValue,
  type HttpResponseData,
  type PersonalProxyConfig,
} from '../facebook/facebookHttp';
import { cookieHeader } from '../inbox/cookieInput';
import {
  arr,
  num,
  obj,
  readOperations,
  readPage,
  readPerson,
  text,
  type Json,
  type Operation,
  type PagePerson,
  type ThreadsPage,
} from './threadsPage';

/**
 * Nói chuyện với trang threads.com bằng cookie của nick, đúng những câu mà trang tự hỏi.
 * Threads không mở cổng tin nhắn chính thức nên khi trang đổi, phần này có thể phải sửa theo.
 */

/** Quét tệp mã của trang tốn mạng: tìm đủ thì 1 giờ sau mới quét lại, tìm không ra thì nửa ngày */
export const scanTiming = {
  found: 60 * 60_000,
  missing: 12 * 60 * 60_000,
  broken: 5 * 60_000,
  /** Mở trang một cuộc trò chuyện để tìm mã, không ra thì chờ chừng này */
  thread: 30 * 60_000,
};

export const threadsSite = {
  origin: process.env.THREADS_ORIGIN || 'https://www.threads.com',
  /** Chỉ dùng khi chạy thử với máy chủ giả */
  scripts: process.env.THREADS_SCRIPTS || '',
  media: process.env.THREADS_MEDIA || '',
};

const APP_ID = '238260118697367';
const ASBD_ID = '359341';
const TIMEOUT_MS = 30_000;
const PAGE_AGE_MS = 6 * 60 * 60_000;
const MAX_PAGE_BYTES = 20 * 1024 * 1024;
const SCAN_AT_ONCE = 6;

export type ThreadsErrorCode =
  'signed-out' | 'checkpoint' | 'slow-down' | 'network' | 'unsure' | 'changed' | 'refused';

export class ThreadsError extends Error {
  constructor(
    readonly code: ThreadsErrorCode,
    message: string
  ) {
    super(message);
  }
}

const signedOut = (): ThreadsError =>
  new ThreadsError(
    'signed-out',
    'Phiên đăng nhập đã hết hạn. Hãy lấy lại cookie rồi bấm Đăng nhập lại ở trang Nick Threads.'
  );
const checkpoint = (): ThreadsError =>
  new ThreadsError(
    'checkpoint',
    'Threads đang chờ bạn xác minh nick này. Mở threads.com bằng trình duyệt để xử lý trước.'
  );
const slowDown = (): ThreadsError =>
  new ThreadsError(
    'slow-down',
    'Threads đang chặn vì nick thao tác quá nhanh, nghỉ một lúc rồi thử lại.'
  );
const changed = (): ThreadsError =>
  new ThreadsError('changed', 'Threads vừa đổi trang tin nhắn nên cần cập nhật worker.');

export const LIST = 'BarcelonaMessagesThreadListMailboxQuery';
export const FOLDER = 'WmiSlideResnapshotHandlerQuery';
export const THREAD = 'BarcelonaMessageListContainerQuery';
export const HISTORY = 'BarcelonaMessageListPaginationQuery';
export const SEND = 'WmiSlideTextMessageMutation';
export const CREATE = 'WmiSlideThreadMutationsCreate1To1Mutation';
export const CAN_MESSAGE = 'useBarcelonaNavigateToUserThread_EligibilityQuery';
export const REACT = 'WmiSlideSetReactionMutation';
export const UNREACT = 'WmiSlideRemoveReactionMutation';
export const UNSEND = 'WmiSlideUnsendForEveryoneMessageMutation';
export const MARK_READ = 'WmiSlideThreadMutationsMarkReadMutation';

/** Mã số lệnh lấy từ trang công khai của Threads ngày 25/12/2026. Hỏng thì tự tìm mã mới trong trang. */
const COVER = [
  'BarcelonaReportedMessageCoverEnabled',
  'BarcelonaMessagesHasLiveChatQnA',
  'BarcelonaHasLiveChatCardRedesign',
];
const LIVE = [...COVER, 'BarcelonaMessagesHasLiveChatMessaging'];
const KNOWN: Record<string, Operation> = {
  [FOLDER]: { id: '40744872368494060', flags: LIVE },
  [SEND]: { id: '29519499080993582', flags: COVER },
  [CREATE]: { id: '30343868048553256', flags: LIVE },
  [CAN_MESSAGE]: { id: '29865997976317941', flags: [] },
  [REACT]: { id: '30181807461409156', flags: [] },
  [UNREACT]: { id: '39784047317877706', flags: [] },
  [UNSEND]: { id: '29219538821013908', flags: [] },
  [MARK_READ]: { id: '28922846890740640', flags: [] },
};
const SEARCHED = [THREAD, HISTORY];
const FLAGS = [
  'BarcelonaHasLiveChatCreationWithoutCommunity',
  'BarcelonaHasLiveChatPinnedTrendCard',
  'BarcelonaMessagingHasMetaAIBot',
];

const operationsFile = (): string => path.join(env.dataDir, 'threads-operations.json');
let operations: Record<string, Operation> | null = null;
let scanning: Promise<void> | null = null;
let scanAfter = 0;

function known(): Record<string, Operation> {
  if (!operations) {
    try {
      operations = JSON.parse(fs.readFileSync(operationsFile(), 'utf8')) as Record<
        string,
        Operation
      >;
    } catch {
      operations = {};
    }
  }
  return { ...KNOWN, ...operations };
}

function remember(found: Record<string, Operation>): void {
  operations = { ...operations, ...found };
  try {
    fs.writeFileSync(operationsFile(), JSON.stringify(operations), { mode: 0o600 });
  } catch (err) {
    console.warn('[Threads] Không lưu được mã lệnh:', (err as Error).message);
  }
}

export interface ThreadsWebOptions {
  cookies: Record<string, string>;
  proxy?: PersonalProxyConfig;
  onCookies?: (header: string, urgent: boolean) => void;
}

export interface Viewer {
  /** Số ds_user_id */
  uid: string;
  /** Mã trong tin nhắn */
  chatUid: string;
  name: string;
  username: string;
  picture: string;
}

const refersTo = (location: unknown): 'login' | 'checkpoint' | '' => {
  const raw = Array.isArray(location) ? location[0] : location;
  if (typeof raw !== 'string') return '';
  let where = '';
  try {
    where = new URL(raw, threadsSite.origin).pathname;
  } catch {
    return '';
  }
  if (
    /^\/(challenge|checkpoint|auth_platform|consent)(\/|$)|^\/(accounts\/)?(login\/two_|suspended|disabled)/.test(
      where
    )
  )
    return 'checkpoint';
  return /^\/(login|accounts\/(login|logout|onetap|signup))(\/|$)/.test(where) ? 'login' : '';
};

export class ThreadsWeb {
  private readonly jar: Map<string, string>;
  private page: ThreadsPage | null = null;
  private pageAt = 0;
  private viewer: Viewer | null = null;
  private opening: Promise<Viewer> | null = null;
  private looking: Promise<void> | null = null;
  private lookAfter = 0;
  private count = 0;
  private closed = false;

  constructor(private readonly opt: ThreadsWebOptions) {
    this.jar = new Map(Object.entries(opt.cookies));
  }

  close(): void {
    this.closed = true;
  }

  /** Trả về false nếu Threads vừa xóa phiên đăng nhập */
  private keepCookies(setCookies: string[]): boolean {
    let urgent = false;
    let any = false;
    let alive = true;
    for (const line of setCookies) {
      const [pair, ...attrs] = line.split(';');
      const eq = pair.indexOf('=');
      const name = sanitizeHeaderValue(pair.slice(0, eq));
      const value = sanitizeHeaderValue(pair.slice(eq + 1)).replace(/^"(.*)"$/, '$1');
      if (eq <= 0 || !/^[\w.-]{1,100}$/.test(name)) continue;
      const domain = attrs.map((a) => a.trim()).find((a) => /^domain=/i.test(a));
      if (domain && !/threads\.(com|net)$/i.test(domain)) continue;
      // Phiên hỏng thì Threads xóa cookie. Giữ bản đang có để lần sau vẫn báo đúng là đã đăng xuất
      if (
        !value ||
        /^deleted$/i.test(value) ||
        attrs.some((a) => /^\s*max-age=(0+|-\d+)$/i.test(a))
      ) {
        if (name === 'sessionid') alive = false;
        continue;
      }
      if (this.jar.get(name) === value) continue;
      if (name === 'ds_user_id') continue;
      this.jar.set(name, value);
      any = true;
      urgent ||= name === 'sessionid' || name === 'csrftoken';
    }
    if (any && !this.closed) this.opt.onCookies?.(cookieHeader(this.jar), urgent);
    return alive;
  }

  private async http(
    url: string,
    init: { headers: Record<string, string>; body?: string; maxBytes?: number; timeoutMs?: number }
  ): Promise<HttpResponseData> {
    if (this.closed) throw new ThreadsError('network', 'Phần tin nhắn Threads đang dừng');
    try {
      return await personalHttpRequest(url, {
        method: init.body === undefined ? 'GET' : 'POST',
        headers: init.headers,
        ...(init.body === undefined ? {} : { body: init.body }),
        proxy: this.opt.proxy,
        timeoutMs: init.timeoutMs ?? TIMEOUT_MS,
        maxBytes: init.maxBytes ?? MAX_PAGE_BYTES,
      });
    } catch (err) {
      throw new ThreadsError(
        'network',
        this.opt.proxy?.enabled
          ? 'Không kết nối được tới Threads qua proxy của nick này.'
          : `Mất kết nối tới Threads, đang tự nối lại. (${(err as Error).message.slice(0, 120)})`
      );
    }
  }

  private async openPage(where: string): Promise<{ status: number; html: string }> {
    let url = `${threadsSite.origin}${where}`;
    for (let hop = 0; hop < 4; hop += 1) {
      const res = await this.http(url, {
        headers: buildBrowserDocumentHeaders('', { Cookie: cookieHeader(this.jar) }),
      });
      const alive = this.keepCookies(res.setCookies);
      if (res.status === 429) throw slowDown();
      if (!alive && refersTo(res.headers.location) !== 'checkpoint') throw signedOut();
      if (res.status >= 300 && res.status < 400) {
        const to = refersTo(res.headers.location);
        if (to === 'checkpoint') throw checkpoint();
        if (to === 'login') throw signedOut();
        const next = new URL(String(res.headers.location || '/'), url);
        // Không mang cookie sang trang khác
        if (next.origin !== new URL(threadsSite.origin).origin) throw changed();
        url = next.toString();
        continue;
      }
      if (res.status >= 500) {
        throw new ThreadsError(
          'network',
          `Threads đang trục trặc (mã ${res.status}), sẽ tự thử lại.`
        );
      }
      return { status: res.status, html: res.body.toString('utf8') };
    }
    throw changed();
  }

  /** Mở trang tin nhắn để biết ai đang đăng nhập và lấy mã phiên mới */
  open(force = false): Promise<Viewer> {
    if (!force && this.viewer && Date.now() - this.pageAt < PAGE_AGE_MS) {
      return Promise.resolve(this.viewer);
    }
    this.opening ??= this.load().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async load(): Promise<Viewer> {
    const { html } = await this.openPage('/messages');
    const page = readPage(html);
    if (!page.shared) throw changed();
    const v = page.shared.viewer;
    if (!v || !text(v.id)) throw signedOut();
    const chatUid = text(v.interop_messaging_user_fbid);
    if (!chatUid) {
      throw new ThreadsError(
        'refused',
        'Nick này chưa dùng tin nhắn trên Threads. Mở app Threads, vào mục Tin nhắn một lần rồi đăng nhập lại.'
      );
    }
    if (!page.dtsg) throw changed();
    this.page = page;
    this.pageAt = Date.now();
    this.viewer = {
      uid: text(v.id),
      chatUid,
      name: text(v.full_name) || text(v.username),
      username: text(v.username),
      picture: text(v.profile_pic_url),
    };
    return this.viewer;
  }

  /** Câu hỏi trang tự hỏi để lấy danh sách trò chuyện */
  listQuestion(): { name: string; variables: Json } | null {
    const q = this.page?.queries.get(LIST);
    return q ? { name: LIST, variables: q.variables } : null;
  }

  device(): string {
    return this.page?.mqttDevice || this.page?.shared?.deviceId || '';
  }

  private operation(name: string): Operation | undefined {
    const q = this.page?.queries.get(name);
    return q ? { id: q.id, flags: [] } : known()[name];
  }

  /** Đọc các tệp mã của trang để tìm mã số lệnh. Tốn vài MB nên chỉ làm khi thiếu hoặc mã cũ bị từ chối. */
  private scan(names: string[]): Promise<void> {
    if (scanning) return scanning;
    if (Date.now() < scanAfter) return Promise.resolve();
    const files = this.page?.scripts || [];
    const missing = new Set(names);
    let at = 0;
    let failed = 0;
    const read = async (): Promise<void> => {
      while (at < files.length && missing.size > 0 && !this.closed) {
        const url = files[at++];
        const res = await this.http(
          threadsSite.scripts ? threadsSite.scripts + new URL(url).pathname : url,
          {
            headers: {
              'User-Agent': buildBrowserDocumentHeaders()['User-Agent'],
              Accept: '*/*',
              'Accept-Encoding': 'gzip, deflate, br',
              Referer: `${threadsSite.origin}/`,
            },
          }
        ).catch(() => null);
        if (res?.status !== 200) {
          failed += 1;
          continue;
        }
        const found = readOperations(res.body.toString('utf8'), [...missing]);
        for (const name of Object.keys(found)) missing.delete(name);
        if (Object.keys(found).length > 0) remember(found);
      }
    };
    scanning = Promise.all(Array.from({ length: SCAN_AT_ONCE }, read))
      .then(() => {
        if (missing.size > 0)
          console.warn(`[Threads] Chưa tìm thấy lệnh: ${[...missing].join(', ')}`);
      })
      .finally(() => {
        const { found, broken, missing: none } = scanTiming;
        scanAfter =
          Date.now() + (missing.size === 0 ? found : failed > 0 || this.closed ? broken : none);
        scanning = null;
      });
    return scanning;
  }

  /**
   * Trang chung không kèm mã của lệnh đọc trò chuyện. Mở trang của chính cuộc trò chuyện đó thì có,
   * vì trang phải tự hỏi câu này. Chỉ mở trang thôi thì khách chưa thấy "đã xem".
   */
  private look(thread: string): Promise<void> {
    if (this.looking) return this.looking;
    if (Date.now() < this.lookAfter) return Promise.resolve();
    this.lookAfter = Date.now() + scanTiming.thread;
    this.looking = this.openPage(`/messages/t/${thread}/`)
      .then(({ html }) => {
        const page = readPage(html);
        const found: Record<string, Operation> = {};
        for (const name of SEARCHED) {
          const q = page.queries.get(name);
          if (!q) continue;
          const flags = Object.keys(q.variables).flatMap(
            (k) => /^__relay_internal__pv__(\w+)relayprovider$/.exec(k)?.[1] || []
          );
          found[name] = { id: q.id, flags };
        }
        if (Object.keys(found).length > 0) remember(found);
        // Trang này có thể kèm tệp mã mà trang chung không có
        const old = new Set(this.page!.scripts);
        const more = page.scripts.filter((u) => !old.has(u));
        if (more.length > 0) {
          this.page!.scripts = [...more, ...old];
          scanAfter = 0;
        }
      })
      .finally(() => {
        this.looking = null;
      });
    return this.looking;
  }

  /** Tìm mã mới cho một lệnh, cách nhẹ trước cách nặng sau */
  private async renew(name: string, variables: Json): Promise<void> {
    const before = this.operation(name)?.id;
    if (this.page?.queries.has(name)) await this.open(true);
    const thread = text(variables.thread_fbid) || text(variables.id);
    if (SEARCHED.includes(name) && /^\d{5,40}$/.test(thread)) await this.look(thread);
    if (this.operation(name)?.id === before) await this.scan([...new Set([name, ...SEARCHED])]);
  }

  /**
   * Hỏi Threads một câu. write = lệnh có tác dụng thật (gửi, thu hồi…): mất mạng giữa chừng thì không gửi lại,
   * báo mã "unsure" để nơi gọi tự kiểm tra.
   */
  async ask(name: string, variables: Json, write = false): Promise<Json> {
    await this.open();
    let renewed = false;
    let scanned = false;
    for (;;) {
      if (!this.operation(name)) {
        if (scanned) throw changed();
        scanned = true;
        await this.renew(name, variables);
        if (!this.operation(name)) throw changed();
      }
      try {
        return await this.post(name, this.operation(name)!, variables, write);
      } catch (err) {
        if (!(err instanceof ThreadsError)) throw err;
        // Mã phiên trong trang cũ dần: mở lại trang một lần rồi hỏi lại. Lệnh này chắc chắn chưa chạy
        if (err.code === 'signed-out' && !renewed) {
          renewed = true;
          await this.open(true);
          continue;
        }
        // Trang vẫn mở được bằng nick này nên không phải hết phiên
        if (err.code === 'signed-out') {
          throw new ThreadsError(
            'refused',
            'Threads từ chối yêu cầu này, hãy thử lại sau ít phút.'
          );
        }
        if (err.code === 'changed' && !scanned) {
          scanned = true;
          await this.renew(name, variables);
          continue;
        }
        throw err;
      }
    }
  }

  private async post(name: string, op: Operation, variables: Json, write: boolean): Promise<Json> {
    const page = this.page!;
    const site = page.site;
    const flags = Object.fromEntries(
      [...FLAGS, ...op.flags].map((f) => [`__relay_internal__pv__${f}relayprovider`, false])
    );
    const fromPage = Object.fromEntries(
      Object.entries(page.queries.get(LIST)?.variables || {}).filter(([k]) =>
        k.startsWith('__relay_internal__')
      )
    );
    this.count += 1;
    const body = new URLSearchParams({
      av: page.actor && page.actor !== '0' ? page.actor : this.viewer!.uid,
      __user: '0',
      __a: '1',
      __req: this.count.toString(36),
      __hs: text(site.haste_session),
      dpr: '1',
      __ccg: 'EXCELLENT',
      __rev: text(site.client_revision),
      __hsi: text(site.hsi),
      __comet_req: text(site.comet_env) || '122',
      fb_dtsg: page.dtsg,
      jazoest: `2${[...page.dtsg].reduce((sum, c) => sum + (c.codePointAt(0) || 0), 0)}`,
      lsd: page.lsd,
      __spin_r: text(site.__spin_r),
      __spin_b: text(site.__spin_b),
      __spin_t: text(site.__spin_t),
      fb_api_caller_class: 'RelayModern',
      fb_api_req_friendly_name: name,
      server_timestamps: 'true',
      variables: JSON.stringify({ ...flags, ...fromPage, ...variables }),
      doc_id: op.id,
    }).toString();
    const headers = buildBrowserDocumentHeaders('', {
      Accept: '*/*',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': String(Buffer.byteLength(body)),
      Origin: threadsSite.origin,
      Referer: `${threadsSite.origin}/messages`,
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      'X-CSRFToken': this.jar.get('csrftoken') || page.csrf,
      'X-IG-App-ID': APP_ID,
      'X-ASBD-ID': ASBD_ID,
      'X-FB-LSD': page.lsd,
      'X-FB-Friendly-Name': name,
      ...(page.bloks ? { 'X-BLOKS-VERSION-ID': page.bloks } : {}),
      Cookie: cookieHeader(this.jar),
    });
    for (const h of ['Upgrade-Insecure-Requests', 'Sec-Fetch-User', 'Cache-Control', 'Dpr'])
      delete headers[h];
    let res: HttpResponseData;
    try {
      res = await this.http(`${threadsSite.origin}/api/graphql`, { headers, body });
    } catch (err) {
      if (write && !this.closed) throw new ThreadsError('unsure', (err as Error).message);
      throw err;
    }
    const alive = this.keepCookies(res.setCookies);
    if (res.status === 429) throw slowDown();
    const to = refersTo(res.headers.location);
    const raw = res.body.toString('utf8');
    const head = raw.slice(0, 2000);
    if (to === 'checkpoint' || /checkpoint_required|challenge_required/.test(head))
      throw checkpoint();
    if (
      !alive ||
      to === 'login' ||
      res.status === 401 ||
      res.status === 403 ||
      /login_required/.test(head)
    ) {
      throw signedOut();
    }
    const answer = decode(raw);
    if (!answer) {
      throw new ThreadsError(
        write ? 'unsure' : 'network',
        `Threads trả lời khác thường (mã ${res.status}), sẽ tự thử lại.`
      );
    }
    const data = obj(answer.data);
    // Có khi vừa có kết quả vừa kèm lời phàn nàn về một mục nhỏ
    if (Object.values(data).some((v) => v !== null && v !== undefined)) return data;
    const error = refusal(answer);
    if (error) throw error;
    return data;
  }

  /** Tìm người theo đúng tên người dùng, qua trang cá nhân của họ */
  async person(username: string): Promise<PagePerson | null> {
    await this.open();
    const { status, html } = await this.openPage(`/@${encodeURIComponent(username)}`);
    return status === 404 ? null : readPerson(html, username);
  }

  /** Tải ảnh, video từ kho ảnh của Meta. Kho này không cần cookie nên không gửi */
  async download(url: string): Promise<Buffer> {
    const u = new URL(url);
    if (
      u.protocol !== 'https:' ||
      !/\.(cdninstagram\.com|fbcdn\.net|fbsbx\.com)$/.test(u.hostname)
    ) {
      throw new Error('Tệp không hợp lệ');
    }
    const res = await this.http(threadsSite.media ? threadsSite.media + u.pathname : url, {
      headers: {
        'User-Agent': buildBrowserDocumentHeaders()['User-Agent'],
        Accept: 'image/avif,image/webp,image/png,image/*,video/*;q=0.8,*/*;q=0.5',
        Referer: `${threadsSite.origin}/`,
      },
      maxBytes: 60 * 1024 * 1024,
      timeoutMs: 70_000,
    });
    if (res.status !== 200) throw new Error('Tệp này không còn trên Threads');
    return res.body;
  }
}

/** Threads trả một hoặc nhiều dòng JSON, có khi đứng sau "for (;;);" */
function decode(raw: string): Json | null {
  const line = raw.replace(/^for \(;;\);/, '').trim();
  for (const part of [line, line.split('\n', 1)[0]]) {
    try {
      const v: unknown = JSON.parse(part);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Json;
    } catch {
      // Thử cách còn lại
    }
  }
  return null;
}

function refusal(answer: Json): ThreadsError | null {
  const errors = arr(answer.errors).map(obj);
  if (answer.error && !Array.isArray(answer.errors)) {
    errors.push({
      code: answer.error,
      message: answer.errorSummary,
      description: answer.errorDescription,
    });
  }
  if (errors.length === 0) return null;
  const codes = errors.flatMap((e) => [num(e.code), num(e.api_error_code)]).filter(Boolean);
  const said = errors
    .flatMap((e) => [text(e.summary), text(e.description), text(e.message)])
    .filter(Boolean)
    .join(' - ')
    .slice(0, 250);
  if (codes.some((c) => c === 1357001 || c === 1357004)) return signedOut();
  if (codes.some((c) => c === 1675004 || c === 1390008)) return slowDown();
  if (/checkpoint|challenge/i.test(said)) return checkpoint();
  if (/document.*(not found|does not exist)|persisted ?query|coerc|was not provided/i.test(said))
    return changed();
  return new ThreadsError('refused', `Threads không nhận: ${said || `mã ${codes.join(', ')}`}`);
}

/** Số ngẫu nhiên theo giờ mà mọi tin gửi đi phải kèm */
export const offlineId = (): string =>
  ((BigInt(Date.now()) << 22n) | BigInt(crypto.randomInt(0, 2 ** 22))).toString();
