import crypto from 'node:crypto';
import path from 'node:path';
import { env } from '../config/env';
import type { AiPlatform } from './aiReply';
import { readEncrypted, writeEncrypted } from './aiStorage';

/** Kịch bản: khách rơi vào tình huống nào thì AI làm theo cách nào. Tách riêng từng nền tảng. */
export const AI_GROUPS = [
  'telegram',
  'facebook',
  'zalo',
  'instagram',
  'threads',
  'whatsapp',
] as const;
export type AiGroup = (typeof AI_GROUPS)[number];
/** Trang và nick Facebook cùng một nền tảng */
export const groupOf = (platform: AiPlatform): AiGroup =>
  platform === 'page' || platform === 'messenger' ? 'facebook' : platform;

const PLATFORMS: Record<AiGroup, AiPlatform[]> = {
  telegram: ['telegram'],
  facebook: ['page', 'messenger'],
  zalo: ['zalo'],
  instagram: ['instagram'],
  threads: ['threads'],
  whatsapp: ['whatsapp'],
};
const ofGroup = (accountKey: string, group: AiGroup): boolean =>
  PLATFORMS[group].some((p) => accountKey.startsWith(`${p}:`));

export interface AiScript {
  id: string;
  group: AiGroup;
  name: string;
  /** Khi nào dùng */
  when: string;
  /** AI làm gì, có thể gồm nhiều bước */
  steps: string;
  /** Mã nick được dùng, rỗng = mọi nick của nền tảng */
  accounts: string[];
  enabled: boolean;
}

const file = path.join(env.dataDir, 'ai-reply-scripts.enc');
const MAX_NAME = 80;
const MAX_WHEN = 500;
const MAX_STEPS = 4_000;
const MAX_PER_GROUP = 50;
/** Cả đống này gửi kèm mỗi lần hỏi AI nên phải có mức trần */
const MAX_ACTIVE = 30_000;

let scripts: AiScript[] | null = null;
const all = (): AiScript[] =>
  (scripts ??= readEncrypted<{ scripts: AiScript[] }>(file).scripts || []);

function store(next: AiScript[]): void {
  writeEncrypted(file, { scripts: next });
  scripts = next;
}

export const listAiScripts = (): { items: AiScript[] } => ({ items: all() });

export const scriptsFor = (platform: AiPlatform, accountKey: string): AiScript[] =>
  all().filter(
    (s) =>
      s.enabled &&
      s.group === groupOf(platform) &&
      (s.accounts.length === 0 || s.accounts.includes(accountKey))
  );

const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

export function saveAiScript(raw: Record<string, unknown>): { items: AiScript[]; id: string } {
  const group = AI_GROUPS.find((g) => g === raw.group);
  if (!group) throw new Error('Thiếu nền tảng');
  const before = all().find((s) => s.id === raw.id);
  if (raw.id && !before) throw new Error('Kịch bản này đã bị xóa');
  const script: AiScript = {
    id: before?.id || crypto.randomBytes(8).toString('hex'),
    group,
    name: text(raw.name, MAX_NAME).replace(/\s+/g, ' '),
    when: text(raw.when, MAX_WHEN),
    steps: text(raw.steps, MAX_STEPS),
    accounts: Array.isArray(raw.accounts)
      ? [...new Set(raw.accounts.filter((a): a is string => typeof a === 'string' && ofGroup(a, group)))]
      : [],
    enabled: raw.enabled !== false,
  };
  if (Array.isArray(raw.accounts) && raw.accounts.length > 0 && script.accounts.length === 0) {
    throw new Error('Các nick đã chọn không thuộc nền tảng này');
  }
  if (!script.name) throw new Error('Chưa đặt tên kịch bản');
  if (!script.when) throw new Error('Chưa ghi khi nào dùng kịch bản');
  if (!script.steps) throw new Error('Chưa ghi AI phải làm gì');
  const next = before
    ? all().map((s) => (s.id === before.id ? script : s))
    : [...all(), script];
  const siblings = next.filter((s) => s.group === group);
  if (siblings.length > MAX_PER_GROUP) {
    throw new Error(`Mỗi nền tảng tối đa ${MAX_PER_GROUP} kịch bản`);
  }
  const active = siblings
    .filter((s) => s.enabled)
    .reduce((sum, s) => sum + s.name.length + s.when.length + s.steps.length, 0);
  if (script.enabled && active > MAX_ACTIVE) {
    throw new Error('Các kịch bản đang bật dài quá, tắt bớt hoặc viết gọn lại');
  }
  store(next);
  return { items: next, id: script.id };
}

export function deleteAiScript(id: string): { items: AiScript[] } {
  store(all().filter((s) => s.id !== id));
  return listAiScripts();
}

/** Đoạn gửi kèm cho AI. Số thứ tự để AI báo lại đã dùng kịch bản nào. */
export function scriptsPrompt(list: AiScript[]): string {
  if (list.length === 0) return '';
  return `KỊCH BẢN:
Khách rơi vào tình huống của kịch bản nào thì làm đúng theo kịch bản đó, kể cả khi nó khác các phần khác. Kịch bản có nhiều bước thì đọc lại cuộc trò chuyện xem đã tới bước nào rồi làm bước kế tiếp, mỗi lần một bước. Không kể cho khách là có kịch bản.

${list
  .map((s, i) => `[Kịch bản ${i + 1}] ${s.name}\nKhi nào: ${s.when}\nLàm: ${s.steps}`)
  .join('\n\n')}`;
}
