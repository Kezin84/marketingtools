import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import type { BrowserContext, Page, Response } from 'playwright-core';
import {
  embeddedData,
  findNewFriends,
  judgeInvite,
  mergePeople,
  NO_PROFILE,
  profileUrl,
  readCommenters,
  readGroupName,
  readLists,
  pageVariables,
  readProfile,
  readSharers,
  relationOf,
  type FoundPerson,
} from '../../worker/src/facebook/peopleParse.js';
import {
  isPaused,
  markScriptStarted,
  notifySlotFreed,
  registerScript,
  releaseScript,
  startedWorkflowCount,
} from './automationRegistry.js';
import { getCamoufoxStatus, launchProfileBrowser } from './browserLauncher.js';
import { isProfileBusy } from './runner.js';
import {
  DATA_DIR,
  getProfile,
  getSettings,
  listProfiles,
  pushLog,
  updateProfile,
  writeJsonAtomic,
} from './store.js';
import { inspectFacebookSession } from './surfEngine.js';
import type { BrowserProfileRecord, ProfileStatus } from './types.js';

/**
 * Tìm người, kết bạn bằng trình duyệt ảo. Danh sách và hàng chờ nằm trên điện thoại,
 * máy tính chỉ tới lấy từng việc, mở đúng hồ sơ của nick, làm xong thì báo lại.
 */

type Raw = Record<string, unknown>;
type Task = { id: string; nickUid: string } & (
  | {
      kind: 'scan';
      what: 'post' | 'group';
      urls: string[];
      wants: { comments: boolean; reactions: boolean; shares: boolean };
      limit: number;
    }
  | { kind: 'invite'; uid: string; url: string }
  | { kind: 'check'; uids: string[] }
);

const POLL_MS = 15_000;
const NAME = 'Tìm người, kết bạn';
const linkPath = path.join(DATA_DIR, 'phone-link.json');

interface PhoneLink {
  url: string;
  key: string;
}
let link: PhoneLink | null = null;
let linkError = '';
let linkedAt = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let asking = false;

function loadLink(): PhoneLink | null {
  if (!link && fs.existsSync(linkPath)) {
    try {
      link = JSON.parse(fs.readFileSync(linkPath, 'utf8')) as PhoneLink;
    } catch {
      link = null;
    }
  }
  return link;
}

/** Web gửi sang địa chỉ điện thoại và mã riêng, làm một lần */
export async function setPhoneLink(rawUrl: string, key: string): Promise<void> {
  const url = new URL(rawUrl);
  if (!/^https?:$/.test(url.protocol)) throw new Error('Địa chỉ điện thoại không đúng');
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Mã nối không đúng');
  link = { url: url.href.replace(/\/+$/, ''), key };
  writeJsonAtomic(linkPath, link);
  await ask();
}
export const phoneLinkView = () => ({
  linked: Boolean(loadLink()),
  url: loadLink()?.url || '',
  /** Lần nói chuyện được với điện thoại gần nhất */
  at: linkedAt,
  error: linkError,
});

async function call<T>(name: string, body: Raw): Promise<T> {
  const to = loadLink();
  if (!to) throw new Error('Chưa nối với điện thoại');
  const res = await fetch(`${to.url}/api/facebook-pc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PC-Key': to.key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result?: T;
    error?: string;
  } | null;
  if (!data?.ok) throw new Error(data?.error || `Điện thoại trả mã ${res.status}`);
  return data.result as T;
}

const BLOCKED: ProfileStatus[] = ['login_required', 'checkpoint'];

async function ask(): Promise<void> {
  if (asking || !loadLink()) return;
  asking = true;
  try {
    const all = listProfiles().filter((p) => p.fbUid);
    const usable = all.filter((p) => !BLOCKED.includes(p.status));
    const room =
      !isPaused() &&
      getCamoufoxStatus().installed &&
      startedWorkflowCount() < Math.max(1, getSettings().concurrency);
    const idle = room ? usable.filter((p) => !isProfileBusy(p.id)) : [];
    const task = await call<Task | null>('next', {
      nicks: usable.map((p) => p.fbUid),
      idle: idle.map((p) => p.fbUid),
    });
    linkedAt = Date.now();
    linkError = '';
    const profile = task && idle.find((p) => p.fbUid === task.nickUid);
    if (task && profile) void work(task, profile);
  } catch (err) {
    linkError = (err as Error).message;
  } finally {
    asking = false;
  }
}

export function startPhoneTasks(): void {
  timer ??= setInterval(() => void ask(), POLL_MS);
}
export function stopPhoneTasks(): void {
  if (timer) clearInterval(timer);
  timer = null;
  stopPhoneJobs();
}
/** Dừng những việc đang làm, việc sau vẫn nhận bình thường */
export function stopPhoneJobs(): void {
  for (const j of jobs) j.stop();
}

// ---- Một việc ----

class Halt extends Error {}
/** Lỗi do riêng người được mời */
class PersonFault extends Error {}
/** Đã bấm nút nhưng không biết kết quả */
class Unsure extends Error {}

const rand = (min: number, max: number): number => min + Math.random() * (max - min);

class Job {
  stopped = false;
  context: BrowserContext | null = null;
  step = 'Đang mở trình duyệt';
  constructor(readonly profile: BrowserProfileRecord) {}
  stop(): void {
    this.stopped = true;
    void this.context?.close().catch(() => undefined);
  }
  async rest(minMs: number, maxMs: number): Promise<void> {
    const end = Date.now() + rand(minMs, maxMs);
    while (Date.now() < end || (isPaused() && !this.stopped)) {
      if (this.stopped) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (this.stopped) throw new Halt('Đã dừng trên máy tính');
  }
}
const jobs = new Set<Job>();

const patch = (id: string, p: Parameters<typeof updateProfile>[1]): void => {
  if (getProfile(id)) updateProfile(id, p);
};

async function work(task: Task, profile: BrowserProfileRecord): Promise<void> {
  const job = new Job(profile);
  const runId = `phone_${crypto.randomBytes(4).toString('hex')}`;
  const startedAt = Date.now();
  const before = profile.status;
  let after: ProfileStatus = before;
  let problem = '';
  jobs.add(job);
  registerScript({
    runId,
    targetId: profile.id,
    started: false,
    stop: () => job.stop(),
    context: () => job.context,
    statusBefore: () => before,
    live: () => ({
      profileId: profile.id,
      mode: 'script',
      workflowName: NAME,
      startedAt,
      targetSec: 0,
      elapsedSec: 0,
      scrollCount: 0,
      expandedCount: 0,
      photosViewed: 0,
      likesDone: 0,
      currentAction: job.step,
    }),
  });
  markScriptStarted(runId);
  patch(profile.id, { status: 'surfing', lastError: '' });
  try {
    job.context = await launchProfileBrowser(profile, { headless: getSettings().headless });
    job.context.on('close', () => (job.stopped = true));
    const page = job.context.pages()[0] || (await job.context.newPage());
    const feed = new Feed(page);
    const open = async (url: string): Promise<unknown[]> => {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await job.rest(2_500, 5_000);
      const look = await inspectFacebookSession(job.context!, page);
      if (look.state !== 'ready') {
        after = look.state;
        problem = look.reason;
        throw new Error(
          look.state === 'checkpoint'
            ? 'Facebook đòi xác minh nick. Mở nick trong Trình duyệt ảo để xác minh rồi chạy tiếp.'
            : 'Nick đã bị đăng xuất trong Trình duyệt ảo, hãy đăng nhập lại.'
        );
      }
      return embeddedData(await page.content());
    };
    if (task.kind === 'scan') await scan(task, job, page, feed, open);
    else if (task.kind === 'invite') await invite(task, job, page, feed, open);
    else {
      job.step = 'Đang xem ai đã đồng ý';
      const root = await open(
        `https://www.facebook.com/profile.php?id=${task.nickUid}&sk=friends_recent`
      );
      await call('checked', { id: task.id, uids: findNewFriends(root, task.uids) });
    }
    if (BLOCKED.includes(after)) after = 'ready';
  } catch (err) {
    const halted = job.stopped || err instanceof Halt;
    // Điện thoại bảo dừng thì đó không phải lỗi
    const message = job.stopped ? 'Đã dừng trên máy tính' : halted ? '' : (err as Error).message;
    if (!halted) pushLog('warn', `${NAME}: ${message}`, { id: profile.id, name: profile.name });
    const fault = err instanceof PersonFault ? 'person' : err instanceof Unsure ? 'unsure' : '';
    const report =
      task.kind === 'scan'
        ? call('scanned', { id: task.id, done: true, error: message })
        : task.kind === 'invite'
          ? call('invited', { id: task.id, error: message, fault })
          : call('checked', { id: task.id, uids: [] });
    await report.catch(() => undefined);
  } finally {
    await job.context?.close().catch(() => undefined);
    jobs.delete(job);
    patch(profile.id, { status: after, lastError: problem || profile.lastError });
    releaseScript(runId);
    notifySlotFreed();
  }
}

/** Dữ liệu trang tự tải về khi cuộn hoặc bấm, đọc ngay trong cửa sổ, không gọi thêm lệnh nào */
class Feed {
  take: (lines: unknown[], name: string) => void = () => undefined;
  constructor(page: Page) {
    page.on('response', (res) => void this.read(res));
  }
  private async read(res: Response): Promise<void> {
    if (!/facebook\.com\/api\/graphql/.test(res.url())) return;
    const text = await res.text().catch(() => '');
    const lines = text.split('\n').flatMap((l) => {
      try {
        return [JSON.parse(l.trim().replace(/^for \(;;\);/, '')) as unknown];
      } catch {
        return [];
      }
    });
    if (!lines.length) return;
    const name = /fb_api_req_friendly_name=(\w+)/.exec(res.request().postData() || '')?.[1] || '';
    this.take(lines, name);
  }
}

/** Bấm vào nút có chữ khớp, không có thì trả về false */
async function press(page: Page, name: RegExp, inside = ''): Promise<boolean> {
  const root = inside ? page.locator(inside).first() : page;
  for (const role of ['button', 'menuitem', 'link'] as const) {
    const spot = root.getByRole(role, { name }).first();
    if (!(await spot.isVisible().catch(() => false))) continue;
    try {
      await spot.click({ timeout: 6_000 });
      return true;
    } catch {
      // Bị che hoặc vừa biến mất
    }
  }
  return false;
}

/** Cuộn bằng con lăn, trong hộp đang mở nếu có */
async function wheel(page: Page, inDialog: boolean): Promise<void> {
  const box = inDialog
    ? await page
        .locator('[role="dialog"]')
        .last()
        .boundingBox()
        .catch(() => null)
    : null;
  const size = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const x = box ? box.x + box.width / 2 : size.w / 2;
  const y = box ? box.y + box.height * 0.65 : size.h * 0.6;
  await page.mouse.move(x + rand(-40, 40), y + rand(-30, 30), { steps: 4 });
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, rand(160, 320));
    await new Promise((r) => setTimeout(r, rand(40, 110)));
  }
}

type Open = (url: string) => Promise<unknown[]>;

async function scan(
  task: Extract<Task, { kind: 'scan' }>,
  job: Job,
  page: Page,
  feed: Feed,
  open: Open
): Promise<void> {
  const book = new Map<string, FoundPerson>();
  let sent = new Map<string, string>();
  const hidden = new Set<string>();
  const notes: string[] = [];
  let failed = '';
  let good = 0;
  const viewer = task.nickUid;

  /** Gửi những người mới hoặc vừa có thêm thông tin về điện thoại */
  const push = async (more: Raw = {}): Promise<void> => {
    const now = new Map([...book.values()].map((p) => [p.uid, JSON.stringify(p)]));
    const people = [...book.values()].filter(
      (p) => p.uid !== viewer && sent.get(p.uid) !== now.get(p.uid)
    );
    const { go } = await call<{ go: boolean }>('scanned', {
      id: task.id,
      people,
      hidden: [...hidden],
      notes,
      step: job.step,
      ...more,
    });
    sent = now;
    if (!go) throw new Halt('Đã dừng');
  };
  /** Làm lại một động tác tới khi không ra thêm ai nữa */
  const drain = async (
    act: () => Promise<void>,
    full: () => boolean,
    count = () => book.size
  ): Promise<void> => {
    let last = count();
    let calm = 0;
    for (let i = 0; i < 1_500 && calm < 6 && !full(); i++) {
      await act();
      await job.rest(1_300, 2_900);
      if (count() > last) {
        last = count();
        calm = 0;
      } else calm++;
      if (i % 5 === 4) await push();
    }
    await push();
  };
  const never = (): boolean => false;

  for (const [index, url] of task.urls.entries()) {
    try {
      feed.take = () => undefined;
      job.step = task.what === 'group' ? 'Đang mở nhóm' : 'Đang mở bài';
      if (task.what === 'group') {
        const start = book.size;
        const take = (root: unknown): void => {
          for (const l of readLists(root, 'member')) mergePeople(book, l.people);
        };
        feed.take = take;
        const root = await open(`${url}/members`);
        take(root);
        const { groupId } = pageVariables(root);
        job.step = 'Đang đọc thành viên';
        await push({ source: index, name: readGroupName(root, groupId) });
        const full = (): boolean => book.size - start >= task.limit;
        await drain(() => wheel(page, false), full);
        if (book.size === start) {
          throw new Error('Facebook không cho nick này xem thành viên. Nick phải ở trong nhóm.');
        }
        if (!full())
          notes.push('Facebook chỉ cho xem tới đây. Nhóm đông thường không cho xem hết.');
      } else {
        const root = await open(url);
        const first = readCommenters(root);
        let seen = 0;
        const takeComments = (lines: unknown): void => {
          const got = readCommenters(lines);
          for (const id of got.hidden) hidden.add(id);
          mergePeople(book, got.people);
          seen += got.count;
        };
        const title = (await page.title().catch(() => '')).replace(/^\(\d+\)\s*/, '').split(' | ');
        await push({ source: index, name: (title[1] || title[0] || '').slice(0, 80) });
        if (task.wants.comments) {
          job.step = 'Đang đọc bình luận';
          for (const id of first.hidden) hidden.add(id);
          mergePeople(book, first.people);
          feed.take = takeComments;
          if (await press(page, /^(Phù hợp nhất|Most relevant|Mới nhất|Newest)$/i)) {
            await job.rest(700, 1_400);
            if (!(await press(page, /^(Tất cả bình luận|All comments)/i)))
              await page.keyboard.press('Escape');
            await job.rest(1_500, 2_500);
          }
          await drain(
            async () => {
              const more = await press(
                page,
                /^(Xem thêm bình luận|View more comments|Xem các bình luận trước|View previous comments|Xem (tất cả )?\d+ (phản hồi|câu trả lời)|View (all )?\d+ repl(y|ies))/i
              );
              if (!more) await wheel(page, (await page.locator('[role="dialog"]').count()) > 0);
            },
            never,
            () => seen
          );
        }
        const dialog = async (
          label: string,
          name: RegExp,
          take: (lines: unknown) => void
        ): Promise<void> => {
          job.step = label;
          feed.take = take;
          const start = book.size;
          await page.keyboard.press('Home').catch(() => undefined);
          await job.rest(600, 1_200);
          if (!(await press(page, name))) {
            notes.push(
              `${label.replace('Đang đọc', 'Không thấy nút xem')}. Bài có thể chưa có, hoặc Facebook ẩn.`
            );
            return;
          }
          await job.rest(1_500, 2_800);
          await drain(
            () => wheel(page, true),
            never,
            () => book.size - start + touched
          );
          await page.keyboard.press('Escape').catch(() => undefined);
          await job.rest(500, 1_000);
        };
        /** Người đã có sẵn mà xuất hiện thêm lần nữa vẫn tính là danh sách còn đang chạy */
        let touched = 0;
        if (task.wants.reactions) {
          await dialog(
            'Đang đọc cảm xúc',
            /^(Tất cả cảm xúc|All reactions|Xem ai đã bày tỏ cảm xúc|See who reacted)/i,
            (lines) => {
              for (const l of readLists(lines, 'reaction')) {
                if (l.key !== 'reactors') continue;
                touched += l.people.length;
                mergePeople(book, l.people);
              }
            }
          );
        }
        if (task.wants.shares) {
          await dialog(
            'Đang đọc người chia sẻ',
            /^\d[\d.,KkNn ]*(lượt chia sẻ|shares?)$/i,
            (lines) => {
              const { people } = readSharers(lines);
              touched += people.length;
              mergePeople(book, people);
            }
          );
        }
      }
      good++;
    } catch (err) {
      if (err instanceof Halt || job.stopped) throw err;
      failed = (err as Error).message;
      if (/xác minh|đăng xuất/.test(failed)) throw err;
      if (task.urls.length > 1) notes.push(`${url}: ${failed}`);
    }
  }
  feed.take = () => undefined;
  await push({ done: true, error: good ? '' : failed }).catch((err: Error) => {
    if (!(err instanceof Halt)) throw err;
  });
  pushLog('ok', `${NAME}: quét được ${book.size} người`, {
    id: job.profile.id,
    name: job.profile.name,
  });
}

const words = (v: unknown): string => {
  const e = ((v as Raw)?.errors as Raw[] | undefined)?.[0];
  if (!e) return '';
  const text = [e.summary, e.description, e.message]
    .filter((x) => typeof x === 'string' && x)
    .join(' - ');
  return Number(e.api_error_code || e.code) === 368
    ? `Facebook đang tạm chặn nick này làm việc này. Nghỉ vài ngày rồi thử lại. (${text})`
    : `Facebook báo lỗi: ${text}`;
};

async function invite(
  task: Extract<Task, { kind: 'invite' }>,
  job: Job,
  page: Page,
  feed: Feed,
  open: Open
): Promise<void> {
  job.step = 'Đang mở trang cá nhân';
  const root = await open(task.url || profileUrl(task.uid));
  const who = readProfile(root, task.nickUid, task.uid);
  if (!who) throw new PersonFault(NO_PROFILE);
  const done = (state: string, note = ''): Promise<unknown> =>
    call('invited', { id: task.id, state, note, uid: who.uid, name: who.name, avatar: who.avatar });
  const { why } = await call<{ why: string }>('invited', { id: task.id, ask: true, uid: who.uid });
  if (why) return void (await done('already', why));
  const { already, person, error } = judgeInvite(who.relation);
  if (already) return void (await done('already', already));
  if (person) throw new PersonFault(person);
  if (error) throw new Error(error);

  job.step = `Đang mời ${who.name}`;
  let state = '';
  let refused = '';
  feed.take = (lines, name) => {
    if (!name.includes('FriendRequestSend')) return;
    for (const l of lines) {
      const list = ((l as Raw).data as Raw | undefined)?.friend_request_send as Raw | undefined;
      const people = Array.isArray(list?.friend_requestees)
        ? (list.friend_requestees as Raw[])
        : [];
      const now = relationOf(people.find((p) => p.id === who.uid)?.friendship_status);
      if (now === 'sent') state ||= 'sent';
      if (now === 'friends') state ||= 'friend';
      if (!state) refused ||= words(l);
    }
  };
  await job.rest(2_500, 7_000);
  const add = /^(Thêm bạn bè|Add friend|Kết bạn)/i;
  if (!(await press(page, add, '[role="main"]'))) {
    throw new Error('Không thấy nút Thêm bạn bè, Facebook có thể vừa đổi trang web.');
  }
  for (let i = 0; i < 24 && !state && !refused; i++) await job.rest(450, 550);
  if (state) return void (await done(state));
  // Facebook hiện hộp hỏi lại hoặc cảnh báo thì không bấm tiếp
  const box = await page
    .locator('[role="dialog"]')
    .last()
    .innerText({ timeout: 1_500 })
    .catch(() => '');
  if (box.trim()) throw new Error(`Facebook báo: ${box.replace(/\s+/g, ' ').trim().slice(0, 200)}`);
  if (refused) throw new Error(refused);
  const again = readProfile(await open(task.url || profileUrl(who.uid)), task.nickUid, who.uid);
  if (again?.relation === 'sent') return void (await done('sent'));
  throw new Unsure('Đã bấm Thêm bạn bè nhưng Facebook không cho biết kết quả');
}
