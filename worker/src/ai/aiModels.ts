import crypto from 'node:crypto';
import path from 'node:path';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { AiError, askAiList, estimateTokens, type AiConnection, type AiKind } from './aiClient';
import { readEncrypted, writeEncrypted } from './aiStorage';

/**
 * Danh sách model AI, xài gần hết token của model trên rồi mới sang model dưới.
 * Trả lời khách và Spin đều lấy model từ đây.
 */
interface Provider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
}

interface Model {
  id: string;
  provider: string;
  /** Tên gửi sang bên cung cấp */
  model: string;
  kind: AiKind;
  /** Số token được dùng, 0 = không giới hạn */
  quota: number;
  used: number;
  enabled: boolean;
  /** Bên cung cấp báo hết token, dù phần mình đếm vẫn còn */
  spent: boolean;
  lastError: string;
  lastAt: number;
}

interface Store {
  providers: Provider[];
  /** Theo thứ tự dùng */
  models: Model[];
}

const file = path.join(env.dataDir, 'ai-models.enc');
export const DEFAULT_AI_URL = 'https://ark.ap-southeast.bytepluses.com/api/v3';
const FREE_TOKENS = 500_000;
/** Dừng sớm một chút vì phần mình đếm có thể lệch với bên cung cấp */
const SAFE_SHARE = 0.95;
const MAX_MODELS = 50;
const MAX_QUOTA = 1_000_000_000_000;
export const aiModelTiming = {
  save: 1_000,
  /** Sau mức này thì không chuyển sang model khác nữa, vì trên web đang có người chờ */
  giveUp: 50_000,
  /** Lỗi loại nào thì để model nghỉ bao lâu */
  rest: { rate: 60_000, network: 30_000, server: 120_000, auth: 600_000, denied: 600_000, model: 600_000 } as Record<string, number>,
};

let data: Store | null = null;
let timer: NodeJS.Timeout | null = null;
/** Những thứ chỉ cần nhớ khi worker đang chạy */
const live = new Map<string, { restUntil: number; reserved: number; plain: boolean }>();
const liveOf = (id: string) => {
  let l = live.get(id);
  if (!l) live.set(id, (l = { restUntil: 0, reserved: 0, plain: false }));
  return l;
};

const newId = (): string => crypto.randomBytes(6).toString('hex');

const VENDORS: Array<[RegExp, string]> = [
  [/bytepluses\.com$/, 'BytePlus'],
  [/volces\.com$/, 'Volcengine'],
  [/openai\.com$/, 'OpenAI'],
  [/googleapis\.com$/, 'Gemini'],
  [/anthropic\.com$/, 'Claude'],
  [/deepseek\.com$/, 'DeepSeek'],
  [/openrouter\.ai$/, 'OpenRouter'],
  [/groq\.com$/, 'Groq'],
  [/aliyuncs\.com$/, 'Alibaba Cloud'],
  [/x\.ai$/, 'xAI'],
  [/mistral\.ai$/, 'Mistral'],
];
function vendorOf(baseUrl: string): string {
  const host = new URL(baseUrl).hostname;
  return VENDORS.find(([re]) => re.test(host))?.[1] || host;
}

function load(): Store {
  if (data) return data;
  const saved = readEncrypted<Store>(file);
  data = { providers: saved.providers || [], models: saved.models || [] };
  if (!saved.models) adoptOld(data);
  return data;
}

/** Trước đây chỉ có một khóa và một model nằm trong cài đặt chung, chuyển nó thành dòng đầu tiên */
function adoptOld(store: Store): void {
  const old = readEncrypted<{ apiKey: string; baseUrl: string; model: string }>(
    path.join(env.dataDir, 'ai-reply.enc')
  );
  if (!old.apiKey) return;
  const { usage = {} } = readEncrypted<{
    usage: Record<string, { tokensIn: number; tokensOut: number }>;
  }>(path.join(env.dataDir, 'ai-reply-state.enc'));
  const baseUrl = old.baseUrl || DEFAULT_AI_URL;
  const provider = { id: newId(), name: vendorOf(baseUrl), baseUrl, apiKey: old.apiKey };
  store.providers = [provider];
  store.models = [
    {
      ...blank(),
      provider: provider.id,
      model: old.model || 'deepseek-v4-1-flash-economy-261214',
      quota: FREE_TOKENS,
      used: Object.values(usage).reduce((sum, u) => sum + u.tokensIn + u.tokensOut, 0),
    },
  ];
  writeEncrypted(file, store);
}
const blank = (): Model => ({
  id: newId(),
  provider: '',
  model: '',
  kind: 'responses',
  quota: 0,
  used: 0,
  enabled: true,
  spent: false,
  lastError: '',
  lastAt: 0,
});

export function flushAiModels(): void {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  try {
    writeEncrypted(file, load());
  } catch (err) {
    console.warn('[AI] Không lưu được danh sách model:', (err as Error).message);
  }
}
const saveSoon = (): void => {
  timer ??= setTimeout(flushAiModels, aiModelTiming.save);
};
function saveNow(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  writeEncrypted(file, load());
}

const cap = (m: Model): number => (m.quota > 0 ? m.quota * SAFE_SHARE : Infinity);
const isOut = (m: Model): boolean => m.spent || m.used >= cap(m);
const usable = (): Model[] => load().models.filter((m) => m.enabled && !isOut(m));

export const hasAiModel = (): boolean => load().models.length > 0;

/** Vì sao AI đang không chạy được, rỗng = chạy được */
export function aiStopReason(): string {
  const { models } = load();
  if (models.length === 0) return 'Chưa có model AI nào. Thêm ở trang Cài đặt AI.';
  if (usable().length > 0) return '';
  return models.some((m) => m.enabled)
    ? 'Các model AI đã hết token nên AI đang ngừng. Thêm model ở trang Cài đặt AI.'
    : 'Mọi model AI đang tắt. Bật lại ở trang Cài đặt AI.';
}

/** Báo một lần khi một model vừa hết token */
function announceOut(m: Model): void {
  const next = usable()[0];
  void dispatchPushNotification({
    title: next ? 'Một model AI đã hết token' : 'AI đã ngừng vì hết token',
    body: next
      ? `${m.model} đã hết, chuyển sang ${next.model}.`
      : `${m.model} là model cuối cùng còn token. Thêm model ở trang Cài đặt AI để AI chạy tiếp.`,
    fcmTag: 'ai_models',
    conversationId: '',
    accountId: '',
    accountNick: 'AI',
    url: '/ai-settings',
  }).catch((err) => console.warn('[AI] Lỗi gửi thông báo:', (err as Error).message));
}

function connect(m: Model, alone: boolean): AiConnection {
  const p = load().providers.find((x) => x.id === m.provider);
  if (!p) throw new AiError('Model này không còn khóa API.', 'setup');
  const l = liveOf(m.id);
  return {
    baseUrl: p.baseUrl,
    apiKey: p.apiKey,
    model: m.model,
    kind: m.kind,
    vendor: p.name,
    alone,
    plain: l.plain,
    onPlain: () => (l.plain = true),
    onUse: (tokensIn, tokensOut) => use(m, tokensIn + tokensOut),
  };
}

function use(m: Model, tokens: number): void {
  const before = isOut(m);
  m.used += tokens;
  m.lastAt = Date.now();
  if (!before && isOut(m)) announceOut(m);
  saveSoon();
}
function markSpent(m: Model): void {
  if (m.spent) return;
  const before = isOut(m);
  m.spent = true;
  if (!before) announceOut(m);
  saveSoon();
}

/**
 * Chạy một việc bằng model đầu danh sách còn token, model đó hỏng thì chuyển xuống model kế.
 * chars = độ dài phần gửi đi, maxOut = số token trả về tối đa.
 */
export async function withAiModel<T>(
  size: { chars: number; maxOut: number },
  work: (ai: AiConnection) => Promise<T>
): Promise<T> {
  const need = estimateTokens(size.chars) + size.maxOut;
  const startedAt = Date.now();
  const tried = new Set<string>();
  const deadProviders = new Set<string>();
  let last: AiError | null = null;
  for (;;) {
    if (last && Date.now() - startedAt > aiModelTiming.giveUp) break;
    // Phần token còn lại không đủ cho lượt này thì coi như hết, để không lố sang phần tính tiền
    for (const m of usable()) if (m.quota > 0 && m.used + need > cap(m)) markSpent(m);
    const left = usable().filter((m) => !tried.has(m.id) && !deadProviders.has(m.provider));
    if (left.length === 0) break;
    const now = Date.now();
    const fits = (m: Model): boolean => m.used + liveOf(m.id).reserved + need <= cap(m);
    // Model đang nghỉ vì lỗi vẫn được thử khi không còn model nào khác
    const m =
      left.find((x) => liveOf(x.id).restUntil <= now && fits(x)) ||
      left.find((x) => liveOf(x.id).restUntil <= now) ||
      left.reduce((a, b) => (liveOf(b.id).restUntil < liveOf(a.id).restUntil ? b : a));
    tried.add(m.id);
    const l = liveOf(m.id);
    l.reserved += need;
    try {
      const result = await work(connect(m, left.length === 1));
      l.restUntil = 0;
      if (m.lastError) {
        m.lastError = '';
        saveSoon();
      }
      return result;
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      last = err;
      m.lastError = err.message;
      m.lastAt = Date.now();
      saveSoon();
      if (err.fault === 'quota') markSpent(m);
      else l.restUntil = Date.now() + (aiModelTiming.rest[err.fault] || 0);
      // Sai khóa hoặc không có mạng thì các model cùng bên cũng hỏng như vậy
      if (err.fault === 'auth' || err.fault === 'network') deadProviders.add(m.provider);
    } finally {
      l.reserved -= need;
    }
  }
  const stop = aiStopReason();
  if (stop) {
    const err = new AiError(stop, 'setup');
    err.exchange = last?.exchange;
    throw err;
  }
  throw last || new AiError('Chưa gọi được model AI nào, thử lại sau.', 'server');
}

// ---- Web ----

/** Không bao giờ gửi khóa ra web, chỉ gửi mấy ký tự cuối để nhận ra */
export function aiModelsView() {
  const { providers, models } = load();
  const now = Date.now();
  const inUse = usable().find((m) => liveOf(m.id).restUntil <= now) || usable()[0];
  return {
    stopped: models.length > 0 ? aiStopReason() : '',
    providers: providers.map(({ apiKey, ...p }) => ({ ...p, keyTail: apiKey.slice(-4) })),
    models: models.map((m) => ({
      id: m.id,
      provider: m.provider,
      model: m.model,
      quota: m.quota,
      used: m.used,
      enabled: m.enabled,
      out: isOut(m),
      spent: m.spent,
      active: m === inUse,
      restUntil: liveOf(m.id).restUntil > now ? liveOf(m.id).restUntil : 0,
      lastError: m.lastError,
      lastAt: m.lastAt,
    })),
  };
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Trả về địa chỉ gốc và kiểu gọi nếu trong địa chỉ có ghi */
function readUrl(raw: string): { baseUrl: string; kind?: AiKind } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Địa chỉ API không đúng');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Địa chỉ API phải bắt đầu bằng https://');
  }
  const full = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  const baseUrl = full.replace(/\/(responses|chat\/completions)$/, '');
  if (full === baseUrl) return { baseUrl };
  return { baseUrl, kind: full.endsWith('/responses') ? 'responses' : 'chat' };
}
function readKey(raw: unknown): string {
  // Chép nhầm cả chữ Bearer thì bỏ đi
  const key = text(raw).replace(/^Bearer\s+/i, '');
  if (key && !/^[\x21-\x7e]{10,400}$/.test(key)) throw new Error('Khóa API không đúng định dạng');
  return key;
}
function readAmount(raw: unknown, what: string): number {
  const n = Number(raw);
  if (raw === '' || raw === null || !Number.isFinite(n) || n < 0 || n > MAX_QUOTA) {
    throw new Error(`${what} không đúng`);
  }
  return Math.round(n);
}

/** Gọi thử một câu ngắn. Sai kiểu gọi thì thử kiểu kia, trả về kiểu dùng được */
async function probe(ai: AiConnection): Promise<AiKind> {
  const once = async (kind: AiKind): Promise<void> => {
    const { items } = await askAiList(
      { ...ai, kind },
      'Trả về JSON dạng {"items": ["ok"]}, không kèm lời giải thích.',
      'Trả lời ok.',
      600
    );
    if (items.length === 0) {
      throw new AiError('Model này có trả lời nhưng sai định dạng app cần, chọn model khác.', 'format');
    }
  };
  try {
    await once(ai.kind);
    return ai.kind;
  } catch (err) {
    if (!(err instanceof AiError) || (err.fault !== 'model' && err.fault !== 'request')) throw err;
    const other: AiKind = ai.kind === 'chat' ? 'responses' : 'chat';
    try {
      await once(other);
      return other;
    } catch (second) {
      // Kiểu kia báo rõ hơn thì lấy lỗi của nó, còn không thì lỗi đầu mới là lỗi thật
      throw second instanceof AiError && second.fault === 'quota' ? second : err;
    }
  }
}

function dropUnusedProviders(store: Store): void {
  store.providers = store.providers.filter((p) => store.models.some((m) => m.provider === p.id));
}

/** Thêm model, hoặc sửa model có mã id. force = lưu luôn dù gọi thử không được */
export async function saveAiModel(raw: Record<string, unknown>): Promise<ReturnType<typeof aiModelsView>> {
  const store = load();
  const before = store.models.find((m) => m.id === raw.id);
  if (raw.id && !before) throw new Error('Không tìm thấy model này');
  if (!before && store.models.length >= MAX_MODELS) throw new Error(`Tối đa ${MAX_MODELS} model`);
  const old = before && store.providers.find((p) => p.id === before.provider);

  const { baseUrl, kind } = readUrl(text(raw.baseUrl) || old?.baseUrl || DEFAULT_AI_URL);
  const key = readKey(raw.apiKey);
  const model = text(raw.model);
  if (!/^[\w.:/@-]{2,160}$/.test(model)) throw new Error('Tên model không đúng');
  const quota = readAmount(raw.quota, 'Số token được dùng');
  // Không gửi lên = giữ số đang đếm
  const used = raw.used === undefined ? null : readAmount(raw.used, 'Số token đã dùng');

  // Cùng địa chỉ thì dùng lại khóa đã lưu, đổi địa chỉ thì không được mang khóa cũ theo
  const known = store.providers.filter((p) => p.baseUrl === baseUrl);
  const provider: Provider =
    (key ? known.find((p) => p.apiKey === key) : known.find((p) => p === old) || known[0]) ||
    { id: newId(), name: vendorOf(baseUrl), baseUrl, apiKey: key };
  if (!provider.apiKey) throw new Error('Nhập khóa API của bên này');
  if (store.models.some((m) => m !== before && m.provider === provider.id && m.model === model)) {
    throw new Error('Model này đã có trong danh sách');
  }

  const changed = !before || before.model !== model || before.provider !== provider.id;
  const next: Model = {
    ...(before || blank()),
    provider: provider.id,
    model,
    kind: kind || (before && !changed ? before.kind : /bytepluses\.com/.test(baseUrl) ? 'responses' : 'chat'),
    quota,
  };
  let tested = 0;
  if (changed && raw.force !== true) {
    next.kind = await probe({
      baseUrl,
      apiKey: provider.apiKey,
      model,
      kind: next.kind,
      vendor: provider.name,
      onUse: (a, b) => (tested += a + b),
    });
  }
  if (changed) {
    live.delete(next.id);
    next.lastError = '';
  }
  // Sửa số token nghĩa là người dùng biết model này còn dùng được
  if (changed || !before || before.quota !== quota || used !== null) next.spent = false;
  next.used = (used ?? before?.used ?? 0) + tested;

  if (!store.providers.includes(provider)) store.providers.push(provider);
  if (before) {
    if (!store.models.includes(before)) throw new Error('Model này vừa bị xóa');
    Object.assign(before, next);
  } else store.models.push(next);
  dropUnusedProviders(store);
  saveNow();
  return aiModelsView();
}

function findModel(id: unknown): Model {
  const m = load().models.find((x) => x.id === id);
  if (!m) throw new Error('Không tìm thấy model này');
  return m;
}

export function switchAiModel(id: string, enabled: boolean): ReturnType<typeof aiModelsView> {
  findModel(id).enabled = enabled;
  saveNow();
  return aiModelsView();
}

export function deleteAiModel(id: string): ReturnType<typeof aiModelsView> {
  const store = load();
  const m = findModel(id);
  store.models = store.models.filter((x) => x !== m);
  live.delete(id);
  dropUnusedProviders(store);
  saveNow();
  return aiModelsView();
}

export function orderAiModels(ids: string[]): ReturnType<typeof aiModelsView> {
  const store = load();
  const at = (m: Model): number => {
    const i = ids.indexOf(m.id);
    return i < 0 ? ids.length : i;
  };
  store.models = [...store.models].sort((a, b) => at(a) - at(b));
  saveNow();
  return aiModelsView();
}

export async function testAiModel(id: string): Promise<ReturnType<typeof aiModelsView>> {
  const m = findModel(id);
  try {
    m.kind = await probe({ ...connect(m, true) });
    m.lastError = '';
    m.spent = false;
    liveOf(id).restUntil = 0;
  } catch (err) {
    if (!(err instanceof AiError)) throw err;
    m.lastError = err.message;
    if (err.fault === 'quota') markSpent(m);
    throw err;
  } finally {
    saveNow();
  }
  return aiModelsView();
}

/** Đổi khóa của một bên, dùng cho mọi model của bên đó */
export async function changeAiKey(id: string, rawKey: string): Promise<ReturnType<typeof aiModelsView>> {
  const store = load();
  const p = store.providers.find((x) => x.id === id);
  if (!p) throw new Error('Không tìm thấy bên cung cấp này');
  const apiKey = readKey(rawKey);
  if (!apiKey) throw new Error('Chưa nhập khóa mới');
  const mine = store.models.filter((m) => m.provider === id);
  try {
    await probe({ ...connect(mine[0], true), apiKey });
  } catch (err) {
    // Khóa đúng mà model hết token hay bên kia đang bận thì vẫn đổi được
    if (!(err instanceof AiError) || err.fault === 'auth') throw err;
  }
  p.apiKey = apiKey;
  for (const m of mine) {
    m.lastError = '';
    liveOf(m.id).restUntil = 0;
  }
  saveNow();
  return aiModelsView();
}
