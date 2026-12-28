import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { env } from '../config/env';
import { readEncrypted, textMark, writeEncrypted } from './plainSend';

/**
 * Sổ ghi tin nào do máy gửi, để web gắn nhãn. Nơi tự gửi bọc việc của mình trong sendingAs(), các hàm
 * gửi của từng nền tảng tự ghi lại. Tin gửi ngoài sendingAs() là người gửi, không có nhãn.
 */
export type SentBy =
  /** AI tự gửi */
  | 'ai'
  /** AI soạn, người dùng duyệt rồi gửi */
  | 'ai-ok'
  /** Tự động trả lời theo menu */
  | 'reply'
  | 'greet'
  | 'order'
  /** Bài hẹn giờ */
  | 'post';

const MAX = 20_000;
const SAVE_MS = 10_000;
/** Mã lúc gửi có khi khác mã lúc nhận về, nên đối chiếu thêm nội dung và giờ gửi */
const BEFORE_MS = 60_000;
const AFTER_MS = 3 * 60_000;
const file = path.join(env.dataDir, 'sent-by.enc');

const current = new AsyncLocalStorage<SentBy>();
export const sendingAs = <T>(by: SentBy, work: () => Promise<T>): Promise<T> =>
  current.run(by, work);

/** Việc đang gửi là của máy nào, người dùng tự gửi thì không có */
export const senderNow = (): SentBy | undefined => current.getStore();

let marks: Map<string, { by: SentBy; at: number }> | null = null;
let timer: NodeJS.Timeout | null = null;

function load() {
  if (marks) return marks;
  try {
    marks = new Map(
      Object.entries(readEncrypted<Record<string, { by: SentBy; at: number }>>(file) || {})
    );
  } catch (err) {
    console.warn('[Nhãn tin] Không đọc được sổ cũ:', (err as Error).message);
    marks = new Map();
  }
  return marks;
}

function put(key: string, by: SentBy, at: number): void {
  const all = load();
  all.delete(key); // Ghi lại ở cuối để tin cũ nhất bị bỏ trước
  all.set(key, { by, at });
  for (const oldest of all.keys()) {
    if (all.size <= MAX) break;
    all.delete(oldest);
  }
  timer ??= setTimeout(flushSentBy, SAVE_MS);
}

export function flushSentBy(): void {
  if (!timer || !marks) return;
  clearTimeout(timer);
  timer = null;
  try {
    writeEncrypted(file, Object.fromEntries(marks));
  } catch (err) {
    console.warn('[Nhãn tin] Không lưu được:', (err as Error).message);
  }
}

const idKey = (scope: string, id: string | number): string => `${scope}|${id}`;
/** Tin chỉ có ảnh thì không có chữ để đối chiếu, chỉ còn giờ gửi */
const textKey = (scope: string, text: string): string =>
  `${scope}|${text.trim() ? textMark(text) : 'f:'}`;

/**
 * Gọi ngay trước khi gửi, rồi đưa mã tin cho hàm trả về. scope là cuộc trò chuyện, text là chữ của tin,
 * bỏ trống text khi mã tin của nền tảng luôn đúng.
 */
export function trackSent(scope: string, text?: string): (...ids: Array<string | number>) => void {
  const by = current.getStore();
  const key = text === undefined ? '' : textKey(scope, text);
  if (!by) {
    // Người dùng tự gõ lại đúng câu máy vừa gửi
    if (key) load().delete(key);
    return () => undefined;
  }
  const at = Date.now();
  if (key) put(key, by, at);
  return (...ids) => {
    for (const id of ids) if (id) put(idKey(scope, id), by, at);
  };
}

export function sentByField(
  scope: string,
  m: { id: string | number; mine: boolean; text: string; at: number }
): { sentBy?: SentBy } {
  if (!m.mine) return {};
  const known = load().get(idKey(scope, m.id));
  if (known) return { sentBy: known.by };
  const near = load().get(textKey(scope, m.text));
  if (!near || m.at < near.at - BEFORE_MS || m.at > near.at + AFTER_MS) return {};
  put(idKey(scope, m.id), near.by, near.at);
  return { sentBy: near.by };
}
