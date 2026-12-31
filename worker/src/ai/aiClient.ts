/**
 * Gọi model AI và ép trả về đúng một quyết định.
 * Có hai kiểu gọi: Responses của BytePlus, và chat/completions mà nhiều nhà cung cấp dùng chung.
 */
export type AiKind = 'responses' | 'chat';

export interface AiConnection {
  baseUrl: string;
  apiKey: string;
  model: string;
  kind: AiKind;
  /** Tên bên cung cấp, để ghi vào câu báo lỗi */
  vendor: string;
  /** Không còn model nào khác để chuyển sang nên lỗi tạm thời thì gọi lại chính nó */
  alone?: boolean;
  /** Đã biết model này không nhận định dạng ép sẵn */
  plain?: boolean;
  onPlain?(): void;
  /** Gọi sau mỗi lần tốn token, kể cả khi câu trả về không dùng được */
  onUse?(tokensIn: number, tokensOut: number): void;
}

export interface AiTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** reply = trả lời được, human = cần người thật, ignore = không cần trả lời */
export type AiAction = 'reply' | 'human' | 'ignore';

export interface AiAnswer {
  action: AiAction;
  text: string;
  reason: string;
  /** Số của kịch bản AI đã làm theo, 0 = không dùng kịch bản nào */
  script: number;
  tokensIn: number;
  tokensOut: number;
}

/** Ghi lại đã gửi gì và nhận gì, kể cả khi lỗi */
export interface AiTrace {
  /** Số lần gọi, có thể phải gọi lại */
  tries: number;
  /** Gọi kiểu đơn giản vì model không nhận định dạng ép sẵn */
  plain: boolean;
  /** Nguyên văn AI trả về */
  raw: string;
}

/** quota = hết token, rate = gọi quá nhanh, auth = sai khóa, model = không có model này,
 * network = không gọi được, server = bên kia lỗi, format = trả lời sai định dạng, request = không nhận yêu cầu */
export type AiFault =
  | 'quota'
  | 'rate'
  | 'auth'
  | 'denied'
  | 'model'
  | 'network'
  | 'server'
  | 'format'
  | 'request'
  | 'setup';
const RETRYABLE: AiFault[] = ['rate', 'network', 'server', 'format'];

export class AiError extends Error {
  /** Mã lượt hỏi trong nhật ký */
  exchange?: string;
  constructor(
    message: string,
    readonly fault: AiFault,
    readonly status = 0
  ) {
    super(message);
  }
  /** Lỗi tạm thời, thử lại có thể được */
  get retryable(): boolean {
    return RETRYABLE.includes(this.fault);
  }
}

export const aiClientTiming = { timeout: 45_000, retry: 3_000 };
export const MAX_OUTPUT_TOKENS = 700;
const MAX_REPLY = 1_500;
const MAX_RAW = 20_000;
const ACTIONS: AiAction[] = ['reply', 'human', 'ignore'];

/** Khuôn JSON bắt model trả về đúng */
interface JsonFormat {
  name: string;
  schema: object;
}

const ANSWER_FORMAT: JsonFormat = {
  name: 'tra_loi_khach',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ACTIONS },
      text: { type: 'string' },
      reason: { type: 'string' },
      script: { type: 'string' },
    },
    required: ['action', 'text', 'reason', 'script'],
    additionalProperties: false,
  },
};

const LIST_FORMAT: JsonFormat = {
  name: 'danh_sach_cau',
  schema: {
    type: 'object',
    properties: { items: { type: 'array', items: { type: 'string' } } },
    required: ['items'],
    additionalProperties: false,
  },
};

const TRANSLATE_FORMAT: JsonFormat = {
  name: 'dich_tin_nhan',
  schema: {
    type: 'object',
    properties: {
      lang: { type: 'string' },
      text: { type: 'string' },
    },
    required: ['lang', 'text'],
    additionalProperties: false,
  },
};

interface ApiResponse {
  output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  choices?: Array<{ message?: { content?: string | Array<{ text?: string }> | null } }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    prompt_tokens?: number;
    completion_tokens?: number;
  };
  error?: { code?: string | number; type?: string; message?: string };
}

function explain(status: number, error: ApiResponse['error'], vendor: string): AiError {
  const code = `${error?.code || error?.type || ''}`;
  const message = error?.message || '';
  // Cùng là 429 nhưng có loại chờ chút là hết, có loại là hết token hẳn
  const quota =
    status === 402 ||
    /SetLimitExceeded|QuotaExhausted|insufficient|Overdue/i.test(code) ||
    (/^QuotaExceeded$/i.test(code) && /exhausted/i.test(message));
  if (quota && (status === 402 || status === 403 || status === 429)) {
    return new AiError(`${vendor} báo model này đã hết token.`, 'quota', status);
  }
  if (status === 401) return new AiError(`Khóa API ${vendor} không đúng hoặc đã bị xóa.`, 'auth', status);
  if (status === 403) {
    return new AiError(`Khóa API ${vendor} chưa được cấp quyền dùng model này.`, 'denied', status);
  }
  if (status === 404) {
    return /NotOpen/i.test(code)
      ? new AiError(`Model này chưa được bật trên trang ${vendor}.`, 'model', status)
      : new AiError(`${vendor} không có model này, kiểm tra lại tên model và địa chỉ.`, 'model', status);
  }
  if (status === 429) return new AiError(`${vendor} báo đang gọi quá nhanh.`, 'rate', status);
  if (status >= 500) return new AiError(`${vendor} đang lỗi.`, 'server', status);
  // Có bên báo sai khóa bằng mã 400
  if (/api.?key/i.test(message) && /invalid|not valid/i.test(message)) {
    return new AiError(`Khóa API ${vendor} không đúng hoặc đã bị xóa.`, 'auth', status);
  }
  return new AiError(
    `${vendor} không nhận yêu cầu (${code || `HTTP ${status}`}).`,
    'request',
    status
  );
}

/** Người bán nhắn tin không dùng ký hiệu markdown */
const clean = (text: string): string =>
  text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#+\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_REPLY);

function parseAnswer(raw: string): Omit<AiAnswer, 'tokensIn' | 'tokensOut'> {
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new AiError('AI trả lời sai định dạng.', 'format');
  }
  const action = ACTIONS.find((a) => a === value.action);
  const text = clean(typeof value.text === 'string' ? value.text : '');
  if (!action || (action === 'reply' && !text)) {
    throw new AiError('AI trả lời sai định dạng.', 'format');
  }
  return {
    action,
    text,
    reason: typeof value.reason === 'string' ? value.reason.trim().slice(0, 200) : '',
    script: Number(/\d+/.exec(String(value.script ?? ''))?.[0] || 0),
  };
}

interface Question {
  instructions: string;
  turns: AiTurn[];
  format: JsonFormat;
  maxTokens: number;
  /** Kiểu đơn giản có khi phải chừa chỗ cho phần suy luận */
  plainTokens: number;
}

/** Các bên hiểu nút tắt suy luận này, bên khác thấy lạ là từ chối cả yêu cầu */
const THINKING_SWITCH = /bytepluses\.com|volces\.com/;

function bodyOf(ai: Pick<AiConnection, 'baseUrl' | 'model' | 'kind'>, q: Question, plain: boolean): object {
  // Trả lời khách không cần suy luận, bật lên chỉ chậm và tốn thêm token
  const thinking =
    !plain && THINKING_SWITCH.test(ai.baseUrl) ? { thinking: { type: 'disabled' } } : {};
  const max = plain ? q.plainTokens : q.maxTokens;
  if (ai.kind === 'chat') {
    return {
      model: ai.model,
      messages: [
        { role: 'system', content: q.instructions },
        ...q.turns.map((t) => ({ role: t.role, content: t.text })),
      ],
      // Riêng OpenAI đã đổi tên mục này
      [/\/\/api\.openai\.com/.test(ai.baseUrl) ? 'max_completion_tokens' : 'max_tokens']: max,
      ...thinking,
      ...(plain
        ? {}
        : { response_format: { type: 'json_schema', json_schema: { strict: true, ...q.format } } }),
    };
  }
  return {
    model: ai.model,
    instructions: q.instructions,
    input: q.turns.map((t) => ({
      role: t.role,
      content: [{ type: t.role === 'user' ? 'input_text' : 'output_text', text: t.text }],
    })),
    store: false,
    max_output_tokens: max,
    ...thinking,
    ...(plain ? {} : { text: { format: { type: 'json_schema', strict: true, ...q.format } } }),
  };
}

const answerQuestion = (instructions: string, turns: AiTurn[]): Question => ({
  instructions,
  turns,
  format: ANSWER_FORMAT,
  maxTokens: MAX_OUTPUT_TOKENS,
  plainTokens: MAX_OUTPUT_TOKENS * 4,
});

/** Đúng những gì gửi đi, không có khóa API */
export const requestBody = (
  ai: Pick<AiConnection, 'baseUrl' | 'model' | 'kind'>,
  instructions: string,
  turns: AiTurn[],
  plain: boolean
): object => bodyOf(ai, answerQuestion(instructions, turns), plain);

/** Tiếng Việt khoảng 2-3 ký tự một token, tính dư cho chắc */
export const estimateTokens = (chars: number): number => Math.ceil(chars / 2);

interface RawAnswer {
  text: string;
  tokensIn: number;
  tokensOut: number;
}

function textOf(data: ApiResponse | null): string {
  const content = data?.choices?.[0]?.message?.content;
  const text = Array.isArray(content)
    ? content.map((c) => c.text || '').join('')
    : content ||
      (data?.output || [])
        .filter((o) => o.type === 'message')
        .flatMap((o) => o.content || [])
        .filter((c) => c.type === 'output_text')
        .map((c) => c.text || '')
        .join('');
  // Có model viết cả phần suy nghĩ vào câu trả lời
  return text.replace(/<think>[\s\S]*?<\/think>/g, '');
}

async function post(ai: AiConnection, request: object, trace: AiTrace): Promise<RawAnswer> {
  trace.tries++;
  trace.raw = '';
  const sent = JSON.stringify(request);
  let res: Response;
  let body: string;
  try {
    res = await fetch(`${ai.baseUrl}/${ai.kind === 'chat' ? 'chat/completions' : 'responses'}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ai.apiKey}`, 'Content-Type': 'application/json' },
      body: sent,
      // Không mang khóa sang địa chỉ khác
      redirect: 'error',
      signal: AbortSignal.timeout(aiClientTiming.timeout),
    });
    body = await res.text();
  } catch (err) {
    if ((err as Error).name === 'TimeoutError') {
      // Bên kia có thể vẫn tính token cho lần này
      ai.onUse?.(estimateTokens(sent.length), 0);
      throw new AiError(`${ai.vendor} trả lời quá lâu.`, 'server');
    }
    throw new AiError(`Điện thoại chạy worker không gọi được ${ai.vendor}.`, 'network');
  }
  trace.raw = body.slice(0, MAX_RAW);
  let data: ApiResponse | null = null;
  try {
    const parsed = JSON.parse(body) as ApiResponse | ApiResponse[] | null;
    data = Array.isArray(parsed) ? parsed[0] : parsed;
  } catch {
    // Không phải JSON thì xử lý như không có gì
  }
  if (!res.ok) throw explain(res.status, data?.error, ai.vendor);
  const text = textOf(data);
  if (text) trace.raw = text.slice(0, MAX_RAW);
  const u = data?.usage;
  const tokensIn = u?.input_tokens ?? u?.prompt_tokens ?? estimateTokens(sent.length);
  const tokensOut = u?.output_tokens ?? u?.completion_tokens ?? estimateTokens(text.length);
  ai.onUse?.(tokensIn, tokensOut);
  return { text, tokensIn, tokensOut };
}

/** Model khác có thể không nhận định dạng ép sẵn hoặc nút tắt suy luận, khi đó hỏi kiểu đơn giản */
async function postEither(ai: AiConnection, q: Question, trace: AiTrace): Promise<RawAnswer> {
  trace.plain = Boolean(ai.plain);
  try {
    return await post(ai, bodyOf(ai, q, trace.plain), trace);
  } catch (err) {
    if (trace.plain || !(err instanceof AiError) || err.fault !== 'request') throw err;
    trace.plain = true;
    const answer = await post(ai, bodyOf(ai, q, true), trace);
    ai.plain = true;
    ai.onPlain?.();
    return answer;
  }
}

async function call(
  ai: AiConnection,
  instructions: string,
  turns: AiTurn[],
  trace: AiTrace
): Promise<AiAnswer> {
  const { text, ...tokens } = await postEither(ai, answerQuestion(instructions, turns), trace);
  return { ...parseAnswer(text), ...tokens };
}

/** Hỏi một lần, nhận về danh sách câu chữ */
export async function askAiList(
  ai: AiConnection,
  instructions: string,
  text: string,
  maxTokens: number
): Promise<{ items: string[]; tokensIn: number; tokensOut: number }> {
  const { text: raw, ...tokens } = await postEither(
    ai,
    {
      instructions,
      turns: [{ role: 'user', text }],
      format: LIST_FORMAT,
      maxTokens,
      plainTokens: maxTokens * 3,
    },
    { tries: 0, plain: false, raw: '' }
  );
  let items: unknown;
  try {
    items = (JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { items?: unknown }).items;
  } catch {
    // Trả về danh sách rỗng, nơi gọi tự hỏi lại
  }
  return {
    items: Array.isArray(items) ? items.filter((x): x is string => typeof x === 'string') : [],
    ...tokens,
  };
}

/** Dịch một tin nhắn có ngữ cảnh, trả về mã ngôn ngữ gốc và bản dịch */
export async function askAiTranslate(
  ai: AiConnection,
  instructions: string,
  text: string,
  maxTokens: number
): Promise<{ lang: string; text: string; tokensIn: number; tokensOut: number }> {
  const { text: raw, ...tokens } = await postEither(
    ai,
    {
      instructions,
      turns: [{ role: 'user', text }],
      format: TRANSLATE_FORMAT,
      maxTokens,
      plainTokens: maxTokens * 3,
    },
    { tries: 0, plain: false, raw: '' }
  );
  let lang = '';
  let translated = '';
  try {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(raw.slice(start, end + 1)) as { lang?: unknown; text?: unknown };
      if (typeof parsed.lang === 'string') lang = parsed.lang.trim();
      if (typeof parsed.text === 'string') translated = parsed.text.trim();
    }
  } catch {
    // Dự phòng nếu model trả thẳng văn bản không bọc JSON
  }
  if (!translated) {
    translated = raw
      .replace(/^```[\w-]*\s*|\s*```$/g, '')
      .trim()
      .slice(0, MAX_REPLY);
  }
  return { lang, text: translated, ...tokens };
}

export async function askAi(
  ai: AiConnection,
  instructions: string,
  turns: AiTurn[],
  trace: AiTrace
): Promise<AiAnswer> {
  try {
    return await call(ai, instructions, turns, trace);
  } catch (err) {
    if (!(err instanceof AiError) || !err.retryable) throw err;
    // Còn model khác thì chuyển sang nó nhanh hơn là chờ
    if (!ai.alone && err.fault !== 'format') throw err;
    await new Promise((resolve) => setTimeout(resolve, aiClientTiming.retry));
    return call(ai, instructions, turns, trace);
  }
}
