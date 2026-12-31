import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readEncrypted, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';
import { getPersonalRecord } from './facebookPersonalStore';
import { cleanPostUrl, isNickBusy } from './personalComments';
import { inviteStates, nickOffline, type InviteWay } from './peopleInvites';
import { mergePeople, type FoundPerson } from './peopleParse';
import { scanGroup, scanPost, StoppedError, type PostWants, type ScanSink } from './peopleWeb';

/** Các lần quét người: thành viên nhóm, hoặc người bình luận, thả cảm xúc, chia sẻ dưới bài. Chỉ quét khi người dùng bấm. */

export type ScanKind = 'post' | 'group';
type ScanState = 'waiting' | 'running' | 'done' | 'failed' | 'stopped';

export interface ScanSource {
  url: string;
  name: string;
  done: boolean;
}
export interface PeopleScan {
  id: string;
  title: string;
  kind: ScanKind;
  nick: string;
  way: InviteWay;
  sources: ScanSource[];
  wants: PostWants;
  /** Lấy tối đa mỗi nhóm */
  limit: number;
  state: ScanState;
  /** Đang làm gì */
  step: string;
  notes: string[];
  error: string;
  count: number;
  /** Người dùng tên ẩn danh, không mời được */
  hidden: number;
  createdAt: number;
  finishedAt: number;
}
interface People {
  people: Map<string, FoundPerson>;
  hidden: Set<string>;
  dirty: boolean;
}

const MAX_SCANS = 40;
const MAX_PEOPLE = 10_000;
const MAX_LINKS = 20;
const MAX_GROUPS = 10;
const MAX_LIMIT = 5_000;
const SAVE_MS = 20_000;
const TICK_MS = 2_000;

const dir = path.join(env.dataDir, 'facebook-people');
const listPath = path.join(env.dataDir, 'facebook-people.enc');
const peoplePath = (id: string): string => path.join(dir, `${id}.enc`);
let scans: PeopleScan[] | null = null;
const opened = new Map<string, People>();
const stopping = new Set<string>();
const busy = new Set<string>();
let timer: NodeJS.Timeout | null = null;
let savedAt = 0;
let rev = Date.now();

const load = (): PeopleScan[] => (scans ??= readEncrypted<PeopleScan[]>(listPath) || []);
function saveList(): void {
  writeEncrypted(listPath, load());
  rev++;
}
function find(id: string): PeopleScan {
  const s = load().find((x) => x.id === id);
  if (!s) throw new Error('Không tìm thấy lần quét này');
  return s;
}
function peopleOf(id: string): People {
  let p = opened.get(id);
  if (!p) {
    const raw = readEncrypted<{ people: FoundPerson[]; hidden: string[] }>(peoplePath(id));
    p = {
      people: new Map((raw?.people || []).map((x) => [x.uid, x])),
      hidden: new Set(raw?.hidden || []),
      dirty: false,
    };
    opened.set(id, p);
  }
  return p;
}
/** Ghi những danh sách vừa đổi, rồi bỏ khỏi bộ nhớ những lần quét đã xong */
function savePeople(): void {
  savedAt = Date.now();
  for (const [id, p] of opened) {
    if (p.dirty) {
      fs.mkdirSync(dir, { recursive: true });
      writeEncrypted(peoplePath(id), { people: [...p.people.values()], hidden: [...p.hidden] });
      p.dirty = false;
    }
    if (load().find((s) => s.id === id)?.state !== 'running') opened.delete(id);
  }
}

// ---- Xem ----

export const scanRev = (): number => rev;
export const listScans = () =>
  load().map((s) => ({ ...s, offline: s.state === 'waiting' ? nickOffline(s.nick, s.way) : '' }));

export function readScan(id: string) {
  const scan = find(id);
  const people = [...peopleOf(id).people.values()];
  return { scan, people, states: inviteStates(new Set(people.map((p) => p.uid))) };
}

// ---- Tạo và điều khiển ----

const slugOf = (url: string): string => /facebook\.com\/groups\/([\w.-]+)/i.exec(url)?.[1] || '';

export interface NewScan {
  kind: ScanKind;
  nick: string;
  way: InviteWay;
  sources: Array<{ url: string; name: string }>;
  wants: PostWants;
  limit: number;
}

export function createScan(input: NewScan): PeopleScan {
  if (!getPersonalRecord(input.nick)) throw new Error('Hãy chọn nick để quét');
  const group = input.kind === 'group';
  const seen = new Set<string>();
  const sources: ScanSource[] = [];
  for (const s of input.sources) {
    let { url } = s;
    if (group) {
      const slug = slugOf(url);
      if (!slug) throw new Error(`Đây không phải link nhóm: ${url.slice(0, 80)}`);
      url = `https://www.facebook.com/groups/${slug}`;
    } else url = cleanPostUrl(url);
    if (seen.has(url)) continue;
    seen.add(url);
    sources.push({ url, name: s.name, done: false });
  }
  if (!sources.length) throw new Error(group ? 'Hãy chọn nhóm' : 'Hãy dán link bài viết');
  const max = group ? MAX_GROUPS : MAX_LINKS;
  if (sources.length > max) throw new Error(`Mỗi lần quét tối đa ${max} ${group ? 'nhóm' : 'bài'}`);
  const { wants } = input;
  if (!group && !wants.comments && !wants.reactions && !wants.shares)
    throw new Error('Hãy chọn lấy ai');
  const what = group ? 'nhóm' : 'bài viết';
  const scan: PeopleScan = {
    id: crypto.randomUUID(),
    title:
      sources.length > 1
        ? `${sources.length} ${what}`
        : sources[0]!.name || (group ? slugOf(sources[0]!.url) : 'Bài viết'),
    kind: input.kind,
    nick: input.nick,
    way: input.way,
    sources,
    wants,
    limit: Math.min(MAX_LIMIT, Math.max(10, Math.round(input.limit) || 500)),
    state: 'waiting',
    step: '',
    notes: [],
    error: '',
    count: 0,
    hidden: 0,
    createdAt: Date.now(),
    finishedAt: 0,
  };
  load().unshift(scan);
  const extra = load()
    .filter((s) => s.state !== 'waiting' && s.state !== 'running')
    .slice(MAX_SCANS);
  for (const s of extra) removeScan(s.id);
  saveList();
  tick();
  return scan;
}

function removeScan(id: string): void {
  scans = load().filter((s) => s.id !== id);
  opened.delete(id);
  fs.rmSync(peoplePath(id), { force: true });
}

export type ScanAction = 'stop' | 'again' | 'delete' | 'rename';
export function controlScan(id: string, action: ScanAction, title = '') {
  const s = find(id);
  if (action === 'rename') {
    if (!title) throw new Error('Hãy ghi tên');
    s.title = title;
  }
  if (action === 'stop' || action === 'delete') {
    if (s.state === 'running') stopping.add(id);
    else if (s.state === 'waiting') Object.assign(s, { state: 'stopped', finishedAt: Date.now() });
  }
  if (action === 'delete') removeScan(id);
  if (action === 'again') {
    if (s.state === 'running' || s.state === 'waiting') throw new Error('Đang quét rồi');
    stopping.delete(id);
    // Người đã quét được vẫn giữ, chỉ thêm người mới
    Object.assign(s, { state: 'waiting', step: '', notes: [], error: '', finishedAt: 0 });
    for (const x of s.sources) x.done = false;
  }
  saveList();
  tick();
  return listScans();
}

// ---- Chạy ----

/** Nơi nhận kết quả của một lần quét, dùng cho cả điện thoại lẫn máy tính */
export function scanSink(s: PeopleScan): ScanSink {
  const alive = (): boolean => load().includes(s) && !stopping.has(s.id);
  return {
    add(people) {
      if (!alive()) return false;
      const p = peopleOf(s.id);
      mergePeople(p.people, people);
      p.dirty = true;
      s.count = p.people.size;
      rev++;
      if (Date.now() - savedAt > SAVE_MS) savePeople();
      if (p.people.size < MAX_PEOPLE) return true;
      this.note(`Mỗi lần quét giữ tối đa ${MAX_PEOPLE} người nên đã dừng.`);
      return false;
    },
    hidden(ids) {
      if (!alive()) return;
      const p = peopleOf(s.id);
      for (const id of ids) p.hidden.add(id);
      p.dirty = true;
      s.hidden = p.hidden.size;
    },
    note(text) {
      if (!s.notes.includes(text)) s.notes.push(text);
      rev++;
    },
    step(text) {
      s.step = text;
      rev++;
    },
  };
}

export function beginScan(s: PeopleScan): void {
  Object.assign(s, { state: 'running', step: 'Đang bắt đầu' });
  saveList();
}

/** Đặt tên lần quét theo bài hoặc nhóm đọc được, nếu người dùng chưa có tên nào hay hơn */
export function nameSource(s: PeopleScan, index: number, name: string): void {
  const src = s.sources[index];
  if (!src || !name) return;
  const old = src.name;
  src.name ||= name;
  if (s.sources.length === 1 && !old && (s.title === 'Bài viết' || s.title === slugOf(src.url))) {
    s.title = name;
  }
  rev++;
}

export function endScan(s: PeopleScan, error = ''): void {
  if (!load().includes(s)) return;
  const stopped = stopping.delete(s.id);
  Object.assign(s, {
    state: stopped ? 'stopped' : error ? 'failed' : 'done',
    error: stopped ? '' : error,
    step: '',
    finishedAt: Date.now(),
  });
  savePeople();
  saveList();
}

async function run(s: PeopleScan): Promise<void> {
  const sink = scanSink(s);
  let error = '';
  let ok = 0;
  for (const [i, src] of s.sources.entries()) {
    try {
      const name =
        s.kind === 'post'
          ? await scanPost(s.nick, src.url, s.wants, sink)
          : await scanGroup(s.nick, slugOf(src.url), s.limit, sink);
      nameSource(s, i, name);
      ok++;
    } catch (err) {
      const { message } = err as Error;
      if (err instanceof StoppedError) break;
      if (/tạm chặn|xác minh|đăng xuất|cookie|mã phiên/i.test(message)) {
        endScan(s, message);
        return;
      }
      error = message;
      if (s.sources.length > 1) sink.note(`${src.name || src.url}: ${message}`);
    }
    src.done = true;
    if (!load().includes(s) || stopping.has(s.id)) break;
  }
  endScan(s, ok ? '' : error);
}

/** Lần quét đang chờ máy tính tới lấy */
export const waitingPcScan = (nicks: Set<string>): PeopleScan | undefined =>
  load()
    .filter((s) => s.way === 'pc' && s.state === 'waiting' && nicks.has(s.nick))
    .pop();

function tick(): void {
  if (!timer) return;
  for (const s of [...load()].reverse()) {
    if (s.state !== 'waiting' || s.way !== 'phone') continue;
    if (busy.has(s.nick) || isNickBusy(s.nick)) continue;
    const off = nickOffline(s.nick, 'phone');
    if (off) {
      endScan(s, off);
      continue;
    }
    busy.add(s.nick);
    beginScan(s);
    void run(s)
      .catch((err: Error) => endScan(s, err.message))
      .finally(() => busy.delete(s.nick));
  }
}

export function startScans(): void {
  if (timer) return;
  let cut = false;
  for (const s of load()) {
    if (s.state !== 'running') continue;
    Object.assign(s, {
      state: 'stopped',
      step: '',
      error: 'App trên điện thoại vừa khởi động lại giữa chừng, bấm Quét lại để quét tiếp.',
      finishedAt: Date.now(),
    });
    cut = true;
  }
  if (cut) saveList();
  timer = setInterval(tick, TICK_MS);
}

export function stopScans(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (scans) {
    savePeople();
    saveList();
  }
}
