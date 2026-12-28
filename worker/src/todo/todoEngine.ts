import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';

/**
 * Trang Việc cần làm. Hẹn nhắc khách và đơn giao vẫn nằm ở phần của chúng, ở đây chỉ nhớ thêm là
 * mình đang làm dở cái nào.
 */

export type TodoStatus = 'todo' | 'doing' | 'done';
export type TodoRepeat = '' | 'daily' | 'weekly';

export interface TodoStep {
  id: string;
  text: string;
  done: boolean;
}

/** Khách của việc này, có khi việc được tạo từ một tin nhắn */
export interface TodoWho {
  convId: string;
  accountId: string;
  chatId: string;
  chatTitle: string;
  chatUsername: string | null;
  chatType: string;
}

export interface TodoDoc {
  id: string;
  title: string;
  note: string;
  /** Rỗng là việc chung */
  platform: string;
  /** Rỗng là việc của cả nền tảng */
  accountId: string;
  accountNick: string;
  who: TodoWho | null;
  /** 0 là không hẹn ngày */
  dueAt: number;
  /** Báo điện thoại trước bao nhiêu phút, -1 là không báo */
  alertMinutes: number;
  urgent: boolean;
  repeat: TodoRepeat;
  steps: TodoStep[];
  status: TodoStatus;
  /** Đã báo cho giờ hẹn nào rồi, dời giờ thì báo lại */
  alertedFor: number;
  doneAt: number;
  /** Việc lặp lại: lần sau đã được tạo sẵn */
  nextId: string;
  createdAt: number;
  updatedAt: number;
}

const FILE = path.join(env.dataDir, 'todos.json');
const MAX_DONE = 200;
const MAX_OPEN = 1000;
const CHECK_MS = 15_000;
const HOUR = 3600_000;
const PLATFORMS = ['telegram', 'messenger', 'page', 'zalo', 'instagram', 'threads', 'whatsapp'];
const CHAT_TYPES = ['private', 'group', 'supergroup', 'channel'];

let todos: TodoDoc[] = [];
/** Hẹn nhắc và đơn giao đang làm dở: "nhac:mã", "don:mã" */
let doing: string[] = [];
let timer: NodeJS.Timeout | null = null;

const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const newId = (kind: string): string =>
  `${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

function save(): void {
  try {
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ todos, doing }, null, 2), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch (err) {
    console.error('[Todo] Không ghi được danh sách việc:', (err as Error).message);
    throw new Error('Điện thoại không lưu được việc này, kiểm tra bộ nhớ còn trống.');
  }
}

export function loadTodosFromDisk(): void {
  if (!fs.existsSync(FILE)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8')) as {
      todos?: TodoDoc[];
      doing?: string[];
    };
    todos = Array.isArray(raw.todos) ? raw.todos : [];
    doing = Array.isArray(raw.doing) ? raw.doing : [];
    console.log(`[Todo] Đã nạp ${todos.length} việc cần làm từ ổ cứng.`);
  } catch (err) {
    // Giữ lại bản hỏng để còn cứu, không để lần ghi sau đè mất
    fs.renameSync(FILE, `${FILE}.hong-${Date.now()}`);
    console.error('[Todo] File việc cần làm bị hỏng, đã cất riêng:', (err as Error).message);
  }
}

export const getTodosSnapshot = (): { todos: TodoDoc[]; doing: string[] } => ({ todos, doing });

function readSteps(raw: unknown): TodoStep[] {
  return (Array.isArray(raw) ? raw : [])
    .map((s: Partial<TodoStep> | null) => ({
      id: text(s?.id, 60) || newId('buoc'),
      text: text(s?.text, 200),
      done: s?.done === true,
    }))
    .filter((s) => s.text)
    .slice(0, 50);
}

function readWho(raw: unknown): TodoWho | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Partial<TodoWho>;
  const who: TodoWho = {
    convId: text(w.convId, 350),
    accountId: text(w.accountId, 80),
    chatId: text(w.chatId, 250),
    chatTitle: text(w.chatTitle, 120),
    chatUsername: text(w.chatUsername, 80) || null,
    chatType: CHAT_TYPES.includes(String(w.chatType)) ? String(w.chatType) : 'private',
  };
  return who.convId && who.accountId && who.chatId ? who : null;
}

/** Chỉ đọc những ô được gửi lên, ô nào không gửi thì giữ nguyên */
function readPatch(raw: Record<string, unknown>): Partial<TodoDoc> {
  const patch: Partial<TodoDoc> = {};
  if (raw.title !== undefined) {
    patch.title = text(raw.title, 300);
    if (!patch.title) throw new Error('Việc cần có tên.');
  }
  if (raw.note !== undefined) patch.note = text(raw.note, 2000);
  if (raw.platform !== undefined) {
    const platform = text(raw.platform, 20);
    if (platform && !PLATFORMS.includes(platform)) throw new Error('Nền tảng không hợp lệ.');
    patch.platform = platform;
    patch.accountId = platform ? text(raw.accountId, 80) : '';
    patch.accountNick = patch.accountId ? text(raw.accountNick, 120) : '';
  }
  if (raw.who !== undefined) patch.who = readWho(raw.who);
  if (raw.dueAt !== undefined) {
    const at = Number(raw.dueAt);
    if (!Number.isFinite(at) || at < 0) throw new Error('Giờ hẹn không hợp lệ.');
    patch.dueAt = at;
  }
  if (raw.alertMinutes !== undefined) {
    const n = Math.round(Number(raw.alertMinutes));
    patch.alertMinutes = Number.isFinite(n) ? Math.min(10_080, Math.max(-1, n)) : 0;
  }
  if (raw.urgent !== undefined) patch.urgent = raw.urgent === true;
  if (raw.repeat !== undefined) {
    patch.repeat = raw.repeat === 'daily' || raw.repeat === 'weekly' ? raw.repeat : '';
  }
  if (raw.steps !== undefined) patch.steps = readSteps(raw.steps);
  if (raw.status === 'todo' || raw.status === 'doing' || raw.status === 'done') {
    patch.status = raw.status;
  }
  return patch;
}

/** Lần sau của việc lặp lại: cùng giờ, vào ngày gần nhất còn ở phía trước */
export function nextDue(dueAt: number, repeat: TodoRepeat, now: number): number {
  const d = new Date(dueAt);
  const days = repeat === 'weekly' ? 7 : 1;
  do d.setDate(d.getDate() + days);
  while (d.getTime() <= now);
  return d.getTime();
}

function finish(todo: TodoDoc, now: number): void {
  todo.doneAt = now;
  if (!todo.repeat || !todo.dueAt) return;
  const next: TodoDoc = {
    ...todo,
    id: newId('viec'),
    dueAt: nextDue(todo.dueAt, todo.repeat, now),
    steps: todo.steps.map((s) => ({ ...s, done: false })),
    status: 'todo',
    alertedFor: 0,
    doneAt: 0,
    nextId: '',
    createdAt: now,
    updatedAt: now,
  };
  todo.nextId = next.id;
  todos.unshift(next);
}

/** Bấm nhầm Xong rồi kéo lại thì bỏ lần sau vừa tạo, không thì có hai việc giống nhau */
function reopen(todo: TodoDoc): void {
  const next = todos.find((t) => t.id === todo.nextId);
  if (next && next.status === 'todo' && next.updatedAt === next.createdAt) {
    todos = todos.filter((t) => t !== next);
  } else if (next) {
    // Lần sau đã được sửa hoặc đang làm thì để nó lặp tiếp, việc này chỉ còn một lần
    todo.repeat = '';
  }
  todo.nextId = '';
  todo.doneAt = 0;
}

/** Tạo mới hoặc sửa một việc */
export function saveTodo(raw: Record<string, unknown>): {
  todo: TodoDoc;
  todos: TodoDoc[];
} {
  const patch = readPatch(raw);
  const now = Date.now();
  const id = text(raw.id, 80);
  let todo = todos.find((t) => t.id === id);
  if (id && !todo) throw new Error('Việc này không còn trong danh sách.');
  if ((patch.repeat ?? todo?.repeat) && !(patch.dueAt ?? todo?.dueAt)) {
    // Bỏ giờ hẹn thì cũng hết lặp lại
    if (patch.repeat) throw new Error('Việc lặp lại cần có ngày giờ.');
    patch.repeat = '';
  }
  if (!todo) {
    if (!patch.title) throw new Error('Việc cần có tên.');
    if (todos.filter((t) => t.status !== 'done').length >= MAX_OPEN) {
      throw new Error(`Danh sách đã có ${MAX_OPEN} việc chưa xong, hãy dọn bớt.`);
    }
    todo = {
      id: newId('viec'),
      title: '',
      note: '',
      platform: '',
      accountId: '',
      accountNick: '',
      who: null,
      dueAt: 0,
      alertMinutes: 0,
      urgent: false,
      repeat: '',
      steps: [],
      status: 'todo',
      alertedFor: 0,
      doneAt: 0,
      nextId: '',
      createdAt: now,
      updatedAt: now,
    };
    todos.unshift(todo);
  }
  const before = todo.status;
  Object.assign(todo, patch);
  // Hẹn vào giờ đã qua thì đừng báo ngay lập tức
  if (patch.dueAt !== undefined && patch.dueAt <= now) todo.alertedFor = patch.dueAt;
  if (before !== 'done' && todo.status === 'done') finish(todo, now);
  else if (before === 'done' && todo.status !== 'done') reopen(todo);
  if (id) todo.updatedAt = Math.max(now, todo.createdAt + 1);
  const done = todos.filter((t) => t.status === 'done').sort((a, b) => b.doneAt - a.doneAt);
  const old = new Set(done.slice(MAX_DONE));
  if (old.size) todos = todos.filter((t) => !old.has(t));
  save();
  return { todo, todos };
}

export function deleteTodo(id: string): { deleted: boolean } {
  const before = todos.length;
  todos = todos.filter((t) => t.id !== id);
  if (todos.length !== before) save();
  return { deleted: todos.length !== before };
}

/** Kéo hẹn nhắc hoặc đơn giao vào cột Đang làm, hoặc ra khỏi cột đó */
export function setTodoDoing(key: string, on: boolean): { doing: string[] } {
  if (!/^(nhac|don):.{1,100}$/.test(key)) throw new Error('Không rõ đang làm việc nào.');
  doing = doing.filter((k) => k !== key);
  // Việc đã xong lâu thì mã nằm lại cũng vô hại, chỉ giữ cho khỏi dài mãi
  if (on) doing = [...doing, key].slice(-300);
  save();
  return { doing };
}

const clock = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function checkTodos(now = Date.now()): void {
  let changed = false;
  for (const t of todos) {
    if (t.status === 'done' || !t.dueAt || t.alertMinutes < 0 || t.alertedFor === t.dueAt) continue;
    if (now < t.dueAt - t.alertMinutes * 60_000) continue;
    t.alertedFor = t.dueAt;
    changed = true;
    // Điện thoại vừa tắt lâu bật lại thì không báo dồn việc cũ
    if (now - t.dueAt > 12 * HOUR) continue;
    void dispatchPushNotification({
      title: t.dueAt > now ? `${clock(t.dueAt)} có việc cần làm` : 'Tới giờ làm việc này',
      body: [t.title, t.who?.chatTitle || t.accountNick].filter(Boolean).join('\n'),
      fcmTag: `todo-${t.id}`,
      conversationId: t.who?.convId || '',
      accountId: t.accountId,
      accountNick: t.accountNick,
      url: `/todos?id=${encodeURIComponent(t.id)}`,
      look: { platform: 'app' },
    });
  }
  if (changed) save();
}

export function startTodoAlerts(): void {
  if (timer) return;
  timer = setInterval(() => {
    try {
      checkTodos();
    } catch (err) {
      console.warn('[Todo] Lỗi nhắc việc:', (err as Error).message);
    }
  }, CHECK_MS);
}

export function stopTodoAlerts(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
