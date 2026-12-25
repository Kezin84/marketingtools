import crypto from 'node:crypto';
import path from 'node:path';
import { env } from '../config/env';
import { requestBody, type AiAction, type AiKind, type AiTurn } from './aiClient';
import { DEFAULT_AI_URL } from './aiModels';
import type { AiPlatform } from './aiReply';
import { groupOf } from './aiScripts';
import { readEncrypted, writeEncrypted } from './aiStorage';

/** Nhật ký từng lượt hỏi AI: đã gửi gì đi, nhận gì về. */
export interface AiExchangeSummary {
  id: string;
  platform: AiPlatform;
  account: string;
  /** Rỗng = hỏi thử trên web */
  chat: string;
  name: string;
  at: number;
  ms: number;
  /** customer = khách nhắn tới, redo = bạn bấm soạn lại, test = hỏi thử */
  kind: 'customer' | 'redo' | 'test';
  question: string;
  action: AiAction | '';
  text: string;
  reason: string;
  /** Tên kịch bản AI đã làm theo */
  script: string;
  tokensIn: number;
  tokensOut: number;
  error: string;
}

interface Stored extends AiExchangeSummary {
  model: string;
  /** Kiểu gọi và địa chỉ, lượt ghi từ bản cũ không có hai mục này */
  api?: AiKind;
  baseUrl?: string;
  plain: boolean;
  tries: number;
  /** Dấu của từng đoạn hướng dẫn, chữ nằm ở texts vì các lượt gần như giống nhau */
  parts: string[];
  turns: AiTurn[];
  raw: string;
}
export type NewExchange = Omit<Stored, 'id' | 'parts'> & { instructions: string[] };

const file = path.join(env.dataDir, 'ai-reply-exchanges.enc');
const MAX_TOTAL = 300;
/** Nick đông khách không được đẩy hết lượt của nick khác ra */
const MAX_PER_ACCOUNT = 60;
const MAX_AGE_MS = 7 * 86_400_000;
export const aiExchangeTiming = { save: 3_000 };

interface Journal {
  items: Stored[];
  texts: Record<string, string>;
}
let data: Journal | null = null;
let timer: NodeJS.Timeout | null = null;
const load = (): Journal => (data ??= { items: [], texts: {}, ...readEncrypted<Journal>(file) });

function prune(): void {
  const d = load();
  const perAccount = new Map<string, number>();
  d.items = d.items
    .filter((x) => {
      const key = `${x.platform}:${x.account}`;
      const n = (perAccount.get(key) || 0) + 1;
      perAccount.set(key, n);
      return n <= MAX_PER_ACCOUNT && Date.now() - x.at < MAX_AGE_MS;
    })
    .slice(0, MAX_TOTAL);
  const used = new Set(d.items.flatMap((x) => x.parts));
  for (const hash of Object.keys(d.texts)) if (!used.has(hash)) delete d.texts[hash];
}

export function flushAiExchanges(): void {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  try {
    writeEncrypted(file, load());
  } catch (err) {
    console.warn('[AI] Không lưu được nhật ký:', (err as Error).message);
  }
}
const save = (): void => {
  timer ??= setTimeout(flushAiExchanges, aiExchangeTiming.save);
};

export function addAiExchange({ instructions, ...x }: NewExchange): string {
  const d = load();
  const id = crypto.randomBytes(8).toString('hex');
  const parts = instructions.map((text) => {
    const hash = crypto.createHash('sha256').update(text).digest('base64url').slice(0, 16);
    d.texts[hash] = text;
    return hash;
  });
  d.items.unshift({ ...x, id, parts });
  prune();
  save();
  return id;
}

/** Bỏ hết lượt hỏi của một cuộc trò chuyện, dùng khi nó bị ẩn */
export function forgetAiExchanges(platform: AiPlatform, account: string, chat: string): void {
  const d = load();
  const next = d.items.filter(
    (x) => x.platform !== platform || x.account !== account || x.chat !== chat
  );
  if (next.length === d.items.length) return;
  d.items = next;
  prune();
  save();
}

export const latestAiExchange = (): string => load().items[0]?.id || '';

/** account rỗng = mọi nick của nền tảng */
export function listAiExchanges(group: string, account: string): { items: AiExchangeSummary[] } {
  return {
    items: load()
      .items.filter(
        (x) =>
          Date.now() - x.at < MAX_AGE_MS &&
          groupOf(x.platform) === group &&
          (!account || `${x.platform}:${x.account}` === account)
      )
      .map(({ model: _m, plain: _p, tries: _t, parts: _i, turns: _u, raw: _r, api: _a, baseUrl: _b, ...rest }) => rest),
  };
}

export function readAiExchange(id: string) {
  const d = load();
  const found = d.items.find((x) => x.id === id);
  if (!found) throw new Error('Lượt này đã quá cũ nên không còn lưu');
  const { parts, ...x } = found;
  const instructions = parts.map((hash) => d.texts[hash] || '');
  return {
    ...x,
    instructions,
    request: JSON.stringify(
      requestBody(
        { model: x.model, kind: x.api || 'responses', baseUrl: x.baseUrl || DEFAULT_AI_URL },
        instructions.join('\n\n'),
        x.turns,
        x.plain
      ),
      null,
      2
    ),
  };
}
