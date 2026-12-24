import { callWorker } from '@/utils/facebookApi';

/** page = Trang Facebook, messenger = nick Facebook cá nhân */
export type AiPlatform = 'telegram' | 'page' | 'messenger' | 'zalo';
/** draft = soạn sẵn chờ duyệt, auto = tự gửi */
export type AiMode = 'off' | 'draft' | 'auto';
/** Ba nền tảng như trên menu, Facebook gồm Trang và nick cá nhân */
export type AiGroup = 'telegram' | 'facebook' | 'zalo';

export const AI_PLATFORM_LABEL: Record<AiPlatform, string> = {
  telegram: 'Telegram',
  page: 'Trang Facebook',
  messenger: 'Nick Facebook',
  zalo: 'Zalo',
};
export const aiGroupOf = (p: AiPlatform): AiGroup =>
  p === 'page' || p === 'messenger' ? 'facebook' : p;

export interface AiAccount {
  key: string;
  platform: AiPlatform;
  id: string;
  name: string;
  ready: boolean;
  mode: AiMode;
  note: string;
  sentToday: number;
}

interface AiChatRef {
  platform: AiPlatform;
  account: string;
  chat: string;
  name: string;
}

export interface AiDraft extends AiChatRef {
  id: string;
  question: string;
  text: string;
  /** AI thấy cần người thật trả lời */
  human: boolean;
  reason: string;
  createdAt: number;
  url: string;
}

export interface AiLog extends AiChatRef {
  id: string;
  question: string;
  text: string;
  kind: 'auto' | 'approved' | 'ignored';
  at: number;
  url: string;
}

export interface AiState {
  hasKey: boolean;
  hasKnowledge: boolean;
  lastError: string;
  accounts: AiAccount[];
  drafts: AiDraft[];
  logs: AiLog[];
  muted: AiChatRef[];
  /** Tính trong hôm nay */
  usage: { calls: number; tokensIn: number; tokensOut: number };
}

export interface AiSettings {
  baseUrl: string;
  model: string;
  knowledge: string;
  style: string;
  waitSec: number;
  pauseMinutes: number;
  dailyMax: number;
  /** Mấy ký tự cuối của khóa đang lưu, rỗng = chưa có khóa */
  keyTail: string;
  maxKnowledge: number;
}

export interface AiTestResult {
  action: 'reply' | 'human' | 'ignore';
  text: string;
  reason: string;
  tokensIn: number;
  tokensOut: number;
  ms: number;
}

/** Hỏi AI có thể phải chờ và thử lại một lần */
const ASK_TIMEOUT_MS = 110_000;

export const aiApi = {
  state: () => callWorker<AiState>('ai/state'),
  settings: () => callWorker<AiSettings>('ai/settings'),
  /** apiKey rỗng = giữ khóa đang lưu */
  saveSettings: (input: Omit<AiSettings, 'keyTail' | 'maxKnowledge'> & { apiKey: string }) =>
    callWorker<AiSettings>('ai/settings', input),
  setAccounts: (keys: string[], patch: { mode?: AiMode; note?: string }) =>
    callWorker<AiState>('ai/accounts', { keys, ...patch }),
  send: (id: string, text: string) => callWorker<null>('ai/draft/send', { id, text }, 100_000),
  drop: (id: string) => callWorker<null>('ai/draft/drop', { id }),
  redo: (id: string, hint: string) =>
    callWorker<AiDraft>('ai/draft/redo', { id, hint }, ASK_TIMEOUT_MS),
  mute: (chat: AiChatRef, on: boolean) => callWorker<null>('ai/mute', { ...chat, on }),
  test: (account: string, text: string) =>
    callWorker<AiTestResult>('ai/test', { account, text }, ASK_TIMEOUT_MS),
};
