import { callWorker } from '@/utils/facebookApi';
import { SOCIAL_IDS, SOCIALS, type SocialId } from '@/utils/socialApi';

/** page = Trang Facebook, messenger = nick Facebook cá nhân */
export type AiPlatform = 'telegram' | 'page' | 'messenger' | 'zalo' | SocialId;
/** draft = soạn sẵn chờ duyệt, auto = tự gửi */
export type AiMode = 'off' | 'draft' | 'auto';
export type SpinTone = 'same' | 'friendly' | 'polite' | 'short';
/** Các nền tảng như trên menu, Facebook gồm Trang và nick cá nhân */
export type AiGroup = 'telegram' | 'facebook' | 'zalo' | SocialId;
const SOCIAL_LABEL = Object.fromEntries(
  SOCIAL_IDS.map((id) => [id, SOCIALS[id].name])
) as Record<SocialId, string>;

export const AI_GROUP_LABEL: Record<AiGroup, string> = {
  telegram: 'Telegram',
  facebook: 'Facebook',
  zalo: 'Zalo',
  ...SOCIAL_LABEL,
};
export const AI_PLATFORM_LABEL: Record<AiPlatform, string> = {
  telegram: 'Telegram',
  page: 'Trang Facebook',
  messenger: 'Nick Facebook',
  zalo: 'Zalo',
  ...SOCIAL_LABEL,
};
export const aiGroupOf = (p: AiPlatform): AiGroup =>
  p === 'page' || p === 'messenger' ? 'facebook' : p;

/** Cách gọi một nick: Trang thì ghi là Trang */
export const aiNickLabel = (p: AiPlatform, name: string): string =>
  `${p === 'page' ? 'Trang' : 'Nick'} ${name}`;

export interface AiUsage {
  calls: number;
  tokensIn: number;
  tokensOut: number;
}

export interface AiAccount {
  key: string;
  platform: AiPlatform;
  id: string;
  name: string;
  ready: boolean;
  mode: AiMode;
  note: string;
  /** Tự gửi cả câu AI không chắc, không giữ lại chờ duyệt. Worker cũ không gửi */
  noReview?: boolean;
  sentToday: number;
  /** Hai mục dưới worker cũ không gửi */
  lastError?: string;
  usage?: AiUsage;
}

/** Câu trả lời này từ kịch bản nào, lượt hỏi AI nào. Worker cũ không gửi */
interface AiOrigin {
  script?: string;
  exchange?: string;
}

interface AiChatRef {
  platform: AiPlatform;
  account: string;
  chat: string;
  name: string;
}

export interface AiDraft extends AiChatRef, AiOrigin {
  id: string;
  question: string;
  text: string;
  /** AI thấy cần người thật trả lời */
  human: boolean;
  reason: string;
  createdAt: number;
  url: string;
}

export interface AiLog extends AiChatRef, AiOrigin {
  id: string;
  question: string;
  text: string;
  kind: 'auto' | 'approved' | 'ignored';
  /** Đã gửi luôn nhưng AI thấy bạn nên xem lại, vì sao */
  check?: string;
  at: number;
  url: string;
}

export interface AiState {
  /** Từ bản 2 có kịch bản và nhật ký gửi nhận, từ bản 3 có nhiều model, từ bản 4 có tự gửi không cần duyệt */
  version?: number;
  /** Mã lượt hỏi AI mới nhất */
  lastExchange?: string;
  hasKey: boolean;
  /** Vì sao AI đang ngừng, rỗng = đang chạy. Worker cũ không gửi */
  stopped?: string;
  hasKnowledge: boolean;
  lastError: string;
  accounts: AiAccount[];
  drafts: AiDraft[];
  logs: AiLog[];
  muted: AiChatRef[];
  /** Tính trong hôm nay */
  usage: AiUsage;
}

/** Khách rơi vào tình huống nào thì AI làm theo cách nào */
export interface AiScript {
  id: string;
  group: AiGroup;
  name: string;
  when: string;
  steps: string;
  /** Mã nick được dùng, rỗng = mọi nick của nền tảng */
  accounts: string[];
  enabled: boolean;
}

export type AiAction = 'reply' | 'human' | 'ignore';
export const AI_VERDICT: Record<AiAction, { label: string; cls: string }> = {
  reply: { label: 'Trả lời được', cls: 'bg-emerald-500/15 text-emerald-300' },
  human: { label: 'Chuyển cho bạn', cls: 'bg-amber-500/15 text-amber-300' },
  ignore: { label: 'Không cần trả lời', cls: 'bg-slate-700 text-slate-200' },
};

/** Một lượt hỏi AI */
export interface AiExchange extends AiChatRef {
  id: string;
  at: number;
  ms: number;
  /** customer = khách nhắn tới, redo = bấm soạn lại, test = hỏi thử */
  kind: 'customer' | 'redo' | 'test';
  question: string;
  /** Rỗng = lượt này bị lỗi */
  action: AiAction | '';
  text: string;
  reason: string;
  script: string;
  tokensIn: number;
  tokensOut: number;
  error: string;
}
export interface AiExchangeDetail extends AiExchange {
  model: string;
  tries: number;
  /** Từng đoạn hướng dẫn đã gửi */
  instructions: string[];
  turns: Array<{ role: 'user' | 'assistant'; text: string }>;
  /** Nguyên văn đã gửi, không có khóa API */
  request: string;
  /** Nguyên văn AI trả về */
  raw: string;
}

export interface AiSettings {
  baseUrl: string;
  model: string;
  knowledge: string;
  style: string;
  waitSec: number;
  pauseMinutes: number;
  dailyMax: number;
  /** Tự trả lời đúng ngôn ngữ khách đang nhắn (mặc định bật) */
  autoLanguage?: boolean;
  /** Mấy ký tự cuối của khóa đang lưu, rỗng = chưa có khóa */
  keyTail: string;
  maxKnowledge: number;
}

/** Một bên cung cấp AI đang có khóa */
export interface AiProvider {
  id: string;
  name: string;
  baseUrl: string;
  /** Mấy ký tự cuối của khóa */
  keyTail: string;
}

export interface AiModel {
  id: string;
  provider: string;
  model: string;
  /** Số token được dùng, 0 = không giới hạn */
  quota: number;
  used: number;
  enabled: boolean;
  /** Đã hết token */
  out: boolean;
  /** Hết do bên cung cấp báo, không phải do số đếm */
  spent: boolean;
  /** Lượt hỏi kế tiếp sẽ dùng model này */
  active: boolean;
  /** Đang nghỉ vì vừa lỗi, 0 = không nghỉ */
  restUntil: number;
  lastError: string;
  lastAt: number;
}

export interface AiModelsView {
  /** Vì sao AI đang ngừng, rỗng = đang chạy */
  stopped: string;
  providers: AiProvider[];
  /** Theo thứ tự dùng */
  models: AiModel[];
}

export interface AiModelInput {
  /** Có = sửa model này */
  id?: string;
  baseUrl: string;
  /** Rỗng = dùng khóa đã lưu của địa chỉ này */
  apiKey: string;
  model: string;
  quota: number;
  /** Bỏ trống = giữ số đang đếm */
  used?: number;
  /** Lưu luôn dù gọi thử không được */
  force?: boolean;
}

export interface AiTestResult extends AiOrigin {
  action: AiAction;
  text: string;
  reason: string;
  tokensIn: number;
  tokensOut: number;
  ms: number;
}

/** Hỏi AI có thể phải chờ và thử lại một lần */
const ASK_TIMEOUT_MS = 110_000;
/** Gọi thử một model, sai kiểu gọi thì worker thử thêm kiểu kia */
const TRY_TIMEOUT_MS = 190_000;
/** Spin có thể hỏi hai lượt vì lượt đầu viết sai số hoặc link */
const SPIN_TIMEOUT_MS = 200_000;

export const aiApi = {
  state: () => callWorker<AiState>('ai/state'),
  settings: () => callWorker<AiSettings>('ai/settings'),
  /** Khóa và model chỉ gửi cho worker cũ, apiKey rỗng = giữ khóa đang lưu */
  saveSettings: (
    input: Pick<AiSettings, 'knowledge' | 'style' | 'waitSec' | 'pauseMinutes' | 'dailyMax'> &
      Partial<Pick<AiSettings, 'baseUrl' | 'model' | 'autoLanguage'>> & { apiKey?: string }
  ) =>
    callWorker<AiSettings>('ai/settings', input),
  models: () => callWorker<AiModelsView>('ai/models'),
  saveModel: (input: AiModelInput) =>
    callWorker<AiModelsView>('ai/models/save', input, TRY_TIMEOUT_MS),
  switchModel: (id: string, on: boolean) => callWorker<AiModelsView>('ai/models/switch', { id, on }),
  orderModels: (ids: string[]) => callWorker<AiModelsView>('ai/models/order', { ids }),
  testModel: (id: string) => callWorker<AiModelsView>('ai/models/test', { id }, TRY_TIMEOUT_MS),
  deleteModel: (id: string) => callWorker<AiModelsView>('ai/models/delete', { id }),
  changeKey: (provider: string, apiKey: string) =>
    callWorker<AiModelsView>('ai/models/key', { provider, apiKey }, TRY_TIMEOUT_MS),
  setAccounts: (keys: string[], patch: { mode?: AiMode; note?: string; noReview?: boolean }) =>
    callWorker<AiState>('ai/accounts', { keys, ...patch }),
  send: (id: string, text: string) => callWorker<null>('ai/draft/send', { id, text }, 100_000),
  drop: (id: string) => callWorker<null>('ai/draft/drop', { id }),
  redo: (id: string, hint: string) =>
    callWorker<AiDraft>('ai/draft/redo', { id, hint }, ASK_TIMEOUT_MS),
  mute: (chat: AiChatRef, on: boolean) => callWorker<null>('ai/mute', { ...chat, on }),
  scripts: () => callWorker<{ items: AiScript[] }>('ai/scripts'),
  saveScript: (script: Omit<AiScript, 'id'> & { id?: string }) =>
    callWorker<{ items: AiScript[]; id: string }>('ai/scripts/save', script),
  deleteScript: (id: string) => callWorker<{ items: AiScript[] }>('ai/scripts/delete', { id }),
  /** account rỗng = mọi nick của nền tảng */
  exchanges: (group: AiGroup, account: string) =>
    callWorker<{ items: AiExchange[] }>('ai/exchanges', { group, account }),
  exchange: (id: string) => callWorker<AiExchangeDetail>('ai/exchange', { id }),
  /** Viết lại một đoạn thành nhiều câu cùng ý */
  spin: (input: {
    text: string;
    count: number;
    tone: SpinTone;
    html: boolean;
    oneLine: boolean;
    many: boolean;
    max: number;
    avoid: string[];
  }) => callWorker<{ options: string[] }>('ai/spin', input, SPIN_TIMEOUT_MS),
  test: (account: string, text: string) =>
    callWorker<AiTestResult>('ai/test', { account, text }, ASK_TIMEOUT_MS),
};
