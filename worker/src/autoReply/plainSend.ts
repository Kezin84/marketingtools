import crypto from 'node:crypto';
import fs from 'node:fs';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { applyVariables } from '../telegram/formatHelper';
import type { MediaAttachment } from '../types';
import type { IsAutoMessage, MsgId, OutgoingPart } from './engine';

/** Đồ dùng chung cho các kênh chỉ gửi được chữ thường: Messenger, Zalo, Instagram. */

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const MAX_TEXT = 2000;
/** Tin ảnh không có chữ để đối chiếu, nên so theo giờ gửi */
const FILE_MATCH_MS = 90_000;

export function readEncrypted<T>(file: string): T | null {
  if (!fs.existsSync(file)) return null;
  return decryptJson<T>(JSON.parse(fs.readFileSync(file, 'utf8')) as EncryptedBlob);
}

export function writeEncrypted(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(value)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const decodeHtml = (s: string): string =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** Không có chữ đậm, nghiêng: bỏ hết thẻ, đường dẫn thì ghi ra cạnh chữ */
export function htmlToPlain(html: string): string {
  const strip = (s: string): string => s.replace(/<[^>]+>/g, '');
  return decodeHtml(
    strip(
      html
        .replace(/\r\n/g, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, url: string, inner: string) => {
          const label = strip(inner).trim();
          return !label || label === url ? url : `${label} (${url})`;
        })
    )
  ).trim();
}

export function splitText(text: string, max = MAX_TEXT): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = [head.lastIndexOf('\n'), head.lastIndexOf(' ')].find((i) => i > max / 2) ?? max;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export const textMark = (text: string): string =>
  `t:${crypto.createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('base64url').slice(0, 12)}`;

/** Nhận ra tin máy tự gửi: theo mã, theo nội dung, tin chỉ có ảnh thì theo giờ gửi */
export const matchAuto =
  (m: { id: string; text: string; at: number }): IsAutoMessage =>
  (ids) =>
    ids.includes(m.id) ||
    (m.text.trim()
      ? ids.includes(textMark(m.text))
      : ids.some(
          (x) =>
            typeof x === 'string' && x.startsWith('f:') && Math.abs(Number(x.slice(2)) - m.at) < FILE_MATCH_MS
        ));

const toUpload = (a: MediaAttachment): UploadFile => ({
  filename: a.filename,
  mimeType: a.mimeType,
  name: a.originalName || a.filename,
});

export interface UploadFile {
  filename: string;
  mimeType: string;
  name: string;
}

/** Gửi ảnh trước, chữ sau để nút bấm nằm dưới cùng. Ghi dấu trước khi gửi, lỡ mất mạng vẫn nhận ra tin của mình. */
export async function sendParts(
  part: OutgoingPart,
  onSent: (ids: MsgId[]) => void,
  send: {
    file: (file: UploadFile) => Promise<string>;
    text: (text: string, buttons: string[]) => Promise<string>;
  },
  maxText = MAX_TEXT
): Promise<void> {
  for (const a of part.attachments) {
    try {
      onSent([await send.file(toUpload(a))]);
    } finally {
      onSent([`f:${Date.now()}`]);
    }
  }
  // {date} và {time} chèn từ ô soạn
  const texts = splitText(htmlToPlain(applyVariables(part.html)), maxText);
  for (const [i, text] of texts.entries()) {
    onSent([textMark(text)]);
    onSent([await send.text(text, i === texts.length - 1 ? part.buttons : [])]);
  }
}

/** Việc cùng khóa thì làm lần lượt, việc trước lỗi không ảnh hưởng việc sau */
export function createSerial() {
  const chains = new Map<string, Promise<unknown>>();
  return function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (chains.get(key) || Promise.resolve()).then(fn, fn);
    const settled = next
      .catch(() => undefined)
      .then(() => {
        if (chains.get(key) === settled) chains.delete(key);
      });
    chains.set(key, settled);
    return next;
  };
}

export const NICK_LIMITS = { hour: 20, day: 100, strikes: 3 };

/** Giới hạn tin tự gửi của nick cá nhân: gửi dồn dập là dễ bị khóa nhất */
export function createNickGuard(timing: { nickGap: number; nickPause: number }) {
  let sent: Record<string, number[]> = {};
  const health = new Map<string, { strikes: number; pausedUntil: number }>();
  const serial = createSerial();

  function check(id: string): void {
    const now = Date.now();
    const sends = (sent[id] || []).filter((t) => now - t < DAY);
    sent[id] = sends;
    const pausedUntil = health.get(id)?.pausedUntil || 0;
    if (now < pausedUntil) {
      const minutes = Math.ceil((pausedUntil - now) / 60_000);
      throw new Error(`Nick gửi lỗi liên tiếp nên tạm nghỉ, còn ${minutes} phút`);
    }
    if (sends.length >= NICK_LIMITS.day) {
      throw new Error(`Nick đã tự gửi đủ ${NICK_LIMITS.day} tin trong 24 giờ`);
    }
    if (sends.filter((t) => now - t < HOUR).length >= NICK_LIMITS.hour) {
      throw new Error(`Nick đã tự gửi đủ ${NICK_LIMITS.hour} tin trong một giờ`);
    }
  }

  return {
    load: (saved: Record<string, number[]> | undefined): void => {
      sent = saved || {};
    },
    dump: (): Record<string, number[]> => sent,
    /** Gọi turn() trước mỗi tin để giãn cách và đếm */
    run: (id: string, work: (turn: () => Promise<void>) => Promise<void>): Promise<void> =>
      serial(id, async () => {
        check(id);
        try {
          await work(async () => {
            const sends = (sent[id] ??= []);
            const gap = (sends.at(-1) || 0) + timing.nickGap - Date.now();
            if (gap > 0) await wait(gap);
            sends.push(Date.now());
          });
          health.delete(id);
        } catch (err) {
          const strikes = (health.get(id)?.strikes || 0) + 1;
          const paused = strikes >= NICK_LIMITS.strikes;
          health.set(id, {
            strikes: paused ? 0 : strikes,
            pausedUntil: paused ? Date.now() + timing.nickPause : 0,
          });
          throw err;
        }
      }),
  };
}

/** Nhớ đã xét tới tin nào của từng cuộc trò chuyện, để mỗi tin chỉ xét một lần */
export function createNewsReader() {
  const cursors = new Map<string, { at: number; ids: Set<string> }>();
  function takeNew<T extends { id: string }>(
    key: string,
    start: number,
    list: T[],
    timeOf: (m: T) => number
  ): T[] {
    const cur = cursors.get(key);
    const from = cur?.at ?? start;
    const fresh = list.filter(
      (m) => timeOf(m) > from || (cur && timeOf(m) === from && !cur.ids.has(m.id))
    );
    const at = Math.max(from, ...fresh.map(timeOf));
    const ids = new Set(list.filter((m) => timeOf(m) === at).map((m) => m.id));
    cursors.set(key, { at, ids: cur?.at === at ? new Set([...cur.ids, ...ids]) : ids });
    return fresh;
  }
  return { takeNew, forget: (key: string) => void cursors.delete(key) };
}

const FILE_LABELS: Record<string, string> = {
  image: '[Ảnh]',
  video: '[Video]',
  audio: '[Tin thoại]',
  file: '[Tệp]',
  sticker: '[Nhãn dán]',
};
export const withFileLabel = (text: string, kinds: string[]): string =>
  [...new Set(kinds.map((k) => FILE_LABELS[k] || ''))].concat(text).filter(Boolean).join(' ');

/** Mã các tin vừa gửi, bỏ mã giả của phần chữ và tệp */
export async function collectIds(
  send: (onSent: (ids: MsgId[]) => void) => Promise<void>
): Promise<string[]> {
  const ids: MsgId[] = [];
  await send((next) => ids.push(...next));
  return ids.map(String).filter((id) => !/^[tf]:/.test(id));
}
