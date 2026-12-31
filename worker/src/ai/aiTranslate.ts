import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { askAiTranslate } from './aiClient';
import { hasAiModel, withAiModel } from './aiModels';

/**
 * Dịch tin nhắn 2 chiều chuẩn ngữ cảnh bán hàng cho toàn bộ 7 nền tảng + cuộc gọi:
 * - ai_fallback_free (mặc định): ưu tiên dàn AI Model đang có (hiểu tiếng lóng Việt, giữ giá/link/mã đơn,
 *   kèm ngữ cảnh 3–5 tin gần nhất); tự dự phòng sang dịch nhanh miễn phí nếu chưa cài hoặc hết quota AI.
 * - ai: chỉ dùng AI Model.
 * - free: chỉ dùng dịch nhanh miễn phí (0 đồng).
 */
export type TranslateMode = 'ai_fallback_free' | 'ai' | 'free';
export type TranslateDirection = 'in' | 'out';

export interface TranslateSettings {
  mode: TranslateMode;
}

export interface TranslateInput {
  text: string;
  targetLang: string;
  targetName?: string;
  sourceLang?: string;
  direction?: TranslateDirection;
  /** Vài tin gần nhất trong cuộc trò chuyện để AI dịch đúng ngữ cảnh và xưng hô */
  context?: string[];
  mode?: TranslateMode;
}

export interface TranslateResult {
  text: string;
  detectedLang: string;
  provider: 'ai' | 'free' | 'same';
  cached: boolean;
}

const SETTINGS_PATH = path.join(env.dataDir, 'translate-settings.json');
const CACHE_PATH = path.join(env.dataDir, 'translate-cache.json');
const MAX_TEXT = 3_000;
const MAX_CACHE = 2_000;
const MODES: readonly TranslateMode[] = ['ai_fallback_free', 'ai', 'free'];

let settings: TranslateSettings | null = null;
function loadSettings(): TranslateSettings {
  if (settings) return settings;
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) as Partial<TranslateSettings>;
    const mode = MODES.includes(raw.mode as TranslateMode)
      ? (raw.mode as TranslateMode)
      : 'ai_fallback_free';
    settings = { mode };
  } catch {
    settings = { mode: 'ai_fallback_free' };
  }
  return settings;
}

export function translateSettingsView() {
  return {
    mode: loadSettings().mode,
    hasAiModel: hasAiModel(),
  };
}

export function saveTranslateSettings(raw: Record<string, unknown>) {
  const next = MODES.includes(raw.mode as TranslateMode)
    ? (raw.mode as TranslateMode)
    : loadSettings().mode;
  settings = { mode: next };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings), 'utf8');
  return translateSettingsView();
}

// ---- Bộ nhớ đệm kết quả dịch trên đĩa ----

interface CacheItem {
  text: string;
  detectedLang: string;
  provider: 'ai' | 'free';
}

let cacheMap: Map<string, CacheItem> | null = null;
let saveTimer: NodeJS.Timeout | null = null;

function loadCache(): Map<string, CacheItem> {
  if (cacheMap) return cacheMap;
  cacheMap = new Map();
  try {
    const list = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8')) as Array<[string, CacheItem]>;
    for (const [k, v] of list) if (k && v && typeof v.text === 'string') cacheMap.set(k, v);
  } catch {
    // Chưa có cache
  }
  return cacheMap;
}

function flushCache(): void {
  if (!cacheMap) return;
  try {
    const items = [...cacheMap.entries()].slice(-MAX_CACHE);
    const tmp = `${CACHE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(items), 'utf8');
    fs.renameSync(tmp, CACHE_PATH);
  } catch {
    // Bỏ qua lỗi ghi cache
  }
}

function scheduleCacheSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushCache();
  }, 1_500);
  saveTimer.unref?.();
}

function cacheKey(
  mode: TranslateMode,
  direction: TranslateDirection,
  targetLang: string,
  text: string,
  ctxTail: string
): string {
  const h = crypto
    .createHash('sha1')
    .update(`${mode}|${direction}|${targetLang.toLowerCase()}|${text}|${ctxTail}`)
    .digest('hex');
  return h.slice(0, 20);
}

// ---- Chuẩn hoá mã ngôn ngữ cho Google Translate miễn phí ----

const GOOGLE_CODE_MAP: Record<string, string> = {
  'zh-hans': 'zh-CN',
  'zh-hant': 'zh-TW',
  yue: 'zh-TW',
  'no-bokmål': 'no',
  'no-nynorsk': 'no',
  'uz-latn': 'uz',
  'uz-cyrl': 'uz',
  'ku-kurmanji': 'ku',
  'ku-sorani': 'ckb',
  he: 'iw',
  sr_latn: 'sr',
};

function toGoogleLang(raw: string): string {
  const low = raw.trim().toLowerCase().replace('_', '-');
  if (!low || low === 'auto') return 'auto';
  if (GOOGLE_CODE_MAP[low]) return GOOGLE_CODE_MAP[low];
  if (low === 'zh-cn' || low === 'zh-tw') return low === 'zh-cn' ? 'zh-CN' : 'zh-TW';
  return low.split('-')[0];
}

export async function translateFree(
  text: string,
  targetLang: string,
  sourceLang = 'auto'
): Promise<{ text: string; detectedLang: string }> {
  const tl = toGoogleLang(targetLang);
  const sl = toGoogleLang(sourceLang);
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}` +
    `&tl=${encodeURIComponent(tl)}&dt=t`;
  // Gửi chữ trong thân yêu cầu: tin tiếng Việt dài mà để trên địa chỉ thì bị từ chối
  const res = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams({ q: text }),
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Dịch miễn phí tạm bận (${res.status})`);
  const data = (await res.json()) as unknown[];
  const segs = Array.isArray(data?.[0]) ? (data[0] as unknown[]) : [];
  const translated = segs
    .map((s) => (Array.isArray(s) && typeof s[0] === 'string' ? s[0] : ''))
    .join('')
    .trim();
  const detectedLang = typeof data?.[2] === 'string' ? data[2] : sl === 'auto' ? '' : sl;
  if (!translated) throw new Error('Không nhận được bản dịch');
  return { text: translated, detectedLang };
}

async function translateByAi(input: {
  text: string;
  targetLang: string;
  targetName: string;
  sourceLang?: string;
  direction: TranslateDirection;
  context: string[];
}): Promise<{ text: string; detectedLang: string }> {
  const ctxBlock = input.context.length
    ? `\n\nNGỮ CẢNH HỘI THOẠI GẦN ĐÂY (chỉ để hiểu ý và xưng hô, KHÔNG dịch lại phần này):\n${input.context
        .slice(-5)
        .map((c) => `- ${c.slice(0, 250)}`)
        .join('\n')}`
    : '';

  const instructions =
    input.direction === 'out'
      ? [
          `Bạn là phiên dịch viên chăm sóc khách hàng chuyên nghiệp.`,
          `Dịch câu trả lời của người bán sang ${input.targetName} (mã ${input.targetLang}) thật tự nhiên, lịch sự như người bản xứ đang nhắn tin bán hàng.`,
          `Tự hiểu các từ viết tắt tiếng Việt phổ biến khi dịch: "k" = nghìn đồng, "tr" = triệu đồng, "ck" = chuyển khoản, "stk" = số tài khoản, "ib" = nhắn tin, "đc/dc" = được, "ko/k" = không, "sz" = size, "sđt" = số điện thoại, "freeship" = miễn phí giao hàng.`,
          `LUẬT BẮT BUỘC: giữ nguyên chính xác mọi con số, giá tiền, mã đơn hàng, số tài khoản, số điện thoại, đường dẫn URL, tên thương hiệu/sản phẩm. Không thêm lời giải thích, không thêm markdown.`,
          `Trả về JSON gồm "lang" (mã ngôn ngữ gốc, ví dụ "vi") và "text" (chỉ câu đã dịch).`,
        ].join('\n')
      : [
          `Bạn là phiên dịch viên cho nhân viên bán hàng Việt Nam.`,
          `Dịch tin nhắn của khách sang ${input.targetName} (mã ${input.targetLang}) thật tự nhiên, rõ nghĩa, sát ngữ cảnh mua bán.`,
          `Nếu tin nhắn gốc vốn đã là ${input.targetName}, giữ nguyên nguyên văn và ghi đúng mã ngôn ngữ vào "lang".`,
          `LUẬT BẮT BUỘC: giữ nguyên mọi con số, giá tiền, mã đơn, SĐT, link, tên riêng. Không thêm giải thích hay markdown.`,
          `Trả về JSON gồm "lang" (mã ISO ngắn của ngôn ngữ gốc, ví dụ "en", "zh-CN", "ko", "ja", "ru", "th", "km", "vi") và "text" (bản dịch).`,
        ].join('\n');

  const userPayload = `NỘI DUNG CẦN DỊCH:\n${input.text}${ctxBlock}`;
  const maxTokens = Math.min(1_200, Math.max(250, Math.ceil(input.text.length * 1.6)));
  const res = await withAiModel(
    { chars: instructions.length + userPayload.length, maxOut: maxTokens },
    (ai) => askAiTranslate(ai, instructions, userPayload, maxTokens)
  );
  if (!res.text) throw new Error('AI không trả về bản dịch');
  return { text: res.text, detectedLang: res.lang || input.sourceLang || '' };
}

export async function translateText(input: TranslateInput): Promise<TranslateResult> {
  const clean = (input.text || '').trim().slice(0, MAX_TEXT);
  if (!clean) return { text: '', detectedLang: '', provider: 'same', cached: false };

  const targetLang = (input.targetLang || 'vi').trim();
  const targetName = (input.targetName || (targetLang === 'vi' ? 'Tiếng Việt' : targetLang)).trim();
  const direction: TranslateDirection = input.direction === 'out' ? 'out' : 'in';
  const mode = MODES.includes(input.mode as TranslateMode) ? input.mode! : loadSettings().mode;
  const context = Array.isArray(input.context)
    ? input.context.map((s) => String(s || '').trim()).filter(Boolean).slice(-5)
    : [];
  // Chỉ ghép ngữ cảnh vào khoá cache cho chiều đi hoặc khi có ngữ cảnh
  const ctxKey = direction === 'out' ? context.slice(-2).join('\n') : '';
  const key = cacheKey(mode, direction, targetLang, clean, ctxKey);
  const map = loadCache();
  const hit = map.get(key);
  if (hit) {
    return { ...hit, cached: true };
  }

  const put = (item: CacheItem): TranslateResult => {
    map.delete(key);
    map.set(key, item);
    if (map.size > MAX_CACHE) {
      const first = map.keys().next().value;
      if (first) map.delete(first);
    }
    scheduleCacheSave();
    return { ...item, cached: false };
  };

  if (mode === 'free') {
    const res = await translateFree(clean, targetLang, input.sourceLang || 'auto');
    return put({ ...res, provider: 'free' });
  }

  if (hasAiModel()) {
    try {
      const res = await translateByAi({
        text: clean,
        targetLang,
        targetName,
        sourceLang: input.sourceLang,
        direction,
        context,
      });
      return put({ ...res, provider: 'ai' });
    } catch (err) {
      if (mode === 'ai') throw err;
      // Dự phòng sang dịch miễn phí nếu model AI hết quota hoặc lỗi mạng
      console.warn('[Translate] AI lỗi, chuyển sang dịch miễn phí:', (err as Error).message);
    }
  } else if (mode === 'ai') {
    throw new Error('Chưa cài model AI nào. Hãy thêm model ở trang Cài đặt AI hoặc bật chế độ Dịch miễn phí.');
  }

  const fallback = await translateFree(clean, targetLang, input.sourceLang || 'auto');
  return put({ ...fallback, provider: 'free' });
}
