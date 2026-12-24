/** Gọi model của BytePlus ModelArk (Responses API) và ép trả về đúng một quyết định. */
export interface AiConnection {
  baseUrl: string;
  apiKey: string;
  model: string;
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
  tokensIn: number;
  tokensOut: number;
}

export class AiError extends Error {
  constructor(
    message: string,
    /** Lỗi tạm thời, thử lại có thể được */
    readonly retryable = false
  ) {
    super(message);
  }
}

export const aiClientTiming = { timeout: 45_000, retry: 3_000 };
const MAX_OUTPUT_TOKENS = 700;
const MAX_REPLY = 1_500;
const ACTIONS: AiAction[] = ['reply', 'human', 'ignore'];

const FORMAT = {
  type: 'json_schema',
  name: 'tra_loi_khach',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ACTIONS },
      text: { type: 'string' },
      reason: { type: 'string' },
    },
    required: ['action', 'text', 'reason'],
    additionalProperties: false,
  },
};

interface ArkResponse {
  status?: string;
  output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { code?: string; message?: string };
}

function explain(status: number, code: string): AiError {
  if (status === 401 || status === 403) {
    return new AiError('Khóa API không đúng hoặc chưa được cấp quyền dùng model này.');
  }
  if (status === 404) return new AiError('Không tìm thấy model này, kiểm tra lại tên model.');
  if (status === 429) {
    return /quota|balance|overdue|limit.?exceeded/i.test(code)
      ? new AiError('Tài khoản BytePlus đã hết hạn mức.')
      : new AiError('BytePlus báo đang gọi quá nhanh.', true);
  }
  if (status >= 500) return new AiError('BytePlus đang lỗi.', true);
  return new AiError(`BytePlus không nhận yêu cầu (${code || `HTTP ${status}`}).`);
}

/** Người bán nhắn tin không dùng ký hiệu markdown */
const clean = (text: string): string =>
  text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#+\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_REPLY);

function parseAnswer(raw: string): Pick<AiAnswer, 'action' | 'text' | 'reason'> {
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new AiError('AI trả lời sai định dạng.', true);
  }
  const action = ACTIONS.find((a) => a === value.action);
  const text = clean(typeof value.text === 'string' ? value.text : '');
  if (!action || (action === 'reply' && !text)) {
    throw new AiError('AI trả lời sai định dạng.', true);
  }
  return {
    action,
    text,
    reason: typeof value.reason === 'string' ? value.reason.trim().slice(0, 200) : '',
  };
}

async function call(
  ai: AiConnection,
  instructions: string,
  turns: AiTurn[],
  plain: boolean
): Promise<AiAnswer> {
  let res: Response;
  try {
    res = await fetch(`${ai.baseUrl}/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ai.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ai.model,
        instructions,
        input: turns.map((t) => ({
          role: t.role,
          content: [{ type: t.role === 'user' ? 'input_text' : 'output_text', text: t.text }],
        })),
        store: false,
        max_output_tokens: plain ? MAX_OUTPUT_TOKENS * 4 : MAX_OUTPUT_TOKENS,
        // Trả lời khách không cần suy luận, bật lên chỉ chậm và tốn thêm token
        ...(plain ? {} : { thinking: { type: 'disabled' }, text: { format: FORMAT } }),
      }),
      signal: AbortSignal.timeout(aiClientTiming.timeout),
    });
  } catch {
    throw new AiError('Điện thoại chạy worker không gọi được BytePlus.', true);
  }
  const data = (await res.json().catch(() => null)) as ArkResponse | null;
  if (!res.ok) {
    // Model khác có thể không nhận định dạng ép sẵn hoặc nút tắt suy luận
    if (res.status === 400 && !plain) return call(ai, instructions, turns, true);
    throw explain(res.status, `${data?.error?.code || ''}`);
  }
  const text = (data?.output || [])
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content || [])
    .filter((c) => c.type === 'output_text')
    .map((c) => c.text || '')
    .join('');
  return {
    ...parseAnswer(text),
    tokensIn: data?.usage?.input_tokens || 0,
    tokensOut: data?.usage?.output_tokens || 0,
  };
}

export async function askAi(ai: AiConnection, instructions: string, turns: AiTurn[]): Promise<AiAnswer> {
  try {
    return await call(ai, instructions, turns, false);
  } catch (err) {
    if (!(err instanceof AiError) || !err.retryable) throw err;
    await new Promise((resolve) => setTimeout(resolve, aiClientTiming.retry));
    return call(ai, instructions, turns, false);
  }
}
