import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';

/** Tên riêng của các cuộc trò chuyện, để tệp nhỏ này riêng vì phần thông báo cũng cần đọc. */
export interface ChatName {
  name: string;
  /** Tên lúc chưa đổi */
  was: string;
  /** Nền tảng cũng đang giữ tên này */
  shared?: boolean;
}

const FILE = path.join(env.dataDir, 'chat-names.json');
const MAX = 5000;
let names: Record<string, ChatName> | null = null;

/** Giống mã khách bên web: Telegram là "nick__chat", nền tảng khác có tên ở đầu */
export const nameKey = (platform: string, account: string, chat: string): string =>
  `${platform === 'telegram' ? '' : `${platform}:`}${account}__${chat}`;

function read(): Record<string, ChatName> {
  if (names) return names;
  names = {};
  if (!fs.existsSync(FILE)) return names;
  try {
    names = (JSON.parse(fs.readFileSync(FILE, 'utf8')) as { names?: typeof names }).names || {};
  } catch (err) {
    console.error('[tên] Tệp tên cuộc trò chuyện bị hỏng, giữ lại bản cũ:', (err as Error).message);
    fs.renameSync(FILE, `${FILE}.hong-${Date.now()}`);
  }
  return names;
}

export const namesFile = {
  all: read,
  get: (key: string): ChatName | undefined => read()[key],
  set(key: string, value: ChatName | null): void {
    const { [key]: _old, ...rest } = read();
    if (value && Object.keys(rest).length >= MAX) throw new Error('Đã đổi quá nhiều tên');
    const next = value ? { ...rest, [key]: value } : rest;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(`${FILE}.tmp`, JSON.stringify({ names: next }), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(`${FILE}.tmp`, FILE);
    names = next;
  },
};

/** Tên riêng của cuộc trò chuyện trong thông báo, rỗng là chưa đổi. Trang thì khách nằm ở u */
export const chatNameOf = (
  platform: string,
  account: string,
  ref?: { c: string; u?: string }
): string =>
  ref?.c
    ? read()[nameKey(platform, account, platform === 'page' ? `${ref.c}:${ref.u}` : ref.c)]?.name ||
      ''
    : '';
