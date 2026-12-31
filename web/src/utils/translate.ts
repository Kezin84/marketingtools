import { reactive } from 'vue';
import { callWorker } from '@/utils/facebookApi';
import { findLang, isVietnameseCode, langLabel } from '@/utils/voice/languages';

/**
 * Dịch 2 chiều chuẩn ngữ cảnh cho mọi nền tảng + nhớ ngôn ngữ và chế độ "Tự dịch" riêng cho từng khách.
 */
export type TranslateMode = 'ai_fallback_free' | 'ai' | 'free';

export interface TranslateSettingsView {
  mode: TranslateMode;
  hasAiModel: boolean;
}

export interface TranslateResponse {
  text: string;
  detectedLang: string;
  provider: 'ai' | 'free' | 'same';
  cached: boolean;
}

export interface ChatTranslatePref {
  /** Tự dịch mọi tin nhắn đến (không phải tiếng Việt) sang tiếng Việt */
  autoIn: boolean;
  /** Ngôn ngữ của khách trong cuộc trò chuyện này (mã chuẩn TinyASR, vd "en", "zh-Hans", "ko"), rỗng = chưa xác định */
  lang: string;
  /** true = người dùng tự chọn tay, không tự ghi đè khi phát hiện ngôn ngữ mới */
  manual?: boolean;
}

const PREF_KEY = 'telehub_chat_lang_v1';
const CACHE_KEY = 'telehub_tr_cache_v1';
const MAX_PREFS = 400;
const MAX_CACHE = 600;

// ---- Cấu hình theo từng cuộc trò chuyện ----

const prefs = reactive<Record<string, ChatTranslatePref>>({});
let prefsLoaded = false;

function loadPrefs(): void {
  if (prefsLoaded) return;
  prefsLoaded = true;
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, Partial<ChatTranslatePref>>;
    for (const [k, v] of Object.entries(parsed)) {
      if (k && v) {
        prefs[k] = {
          autoIn: v.autoIn === true,
          lang: typeof v.lang === 'string' ? v.lang : '',
          manual: v.manual === true,
        };
      }
    }
  } catch {
    // Bỏ qua nếu localStorage lỗi
  }
}

function savePrefs(): void {
  try {
    const entries = Object.entries(prefs).slice(-MAX_PREFS);
    localStorage.setItem(PREF_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Bỏ qua
  }
}

const EMPTY_PREF: ChatTranslatePref = { autoIn: false, lang: '' };

export function chatTranslatePref(convKey: string): ChatTranslatePref {
  if (!convKey) return EMPTY_PREF;
  loadPrefs();
  return prefs[convKey] || EMPTY_PREF;
}

export function setChatTranslatePref(convKey: string, patch: Partial<ChatTranslatePref>): void {
  if (!convKey) return;
  loadPrefs();
  const cur = prefs[convKey] || { autoIn: false, lang: '' };
  prefs[convKey] = {
    autoIn: patch.autoIn ?? cur.autoIn,
    lang: patch.lang !== undefined ? patch.lang : cur.lang,
    manual: patch.manual !== undefined ? patch.manual : cur.manual,
  };
  savePrefs();
}

/** Tự ghi nhớ ngôn ngữ khách nói/nhắn (chỉ cập nhật nếu là ngoại ngữ và chủ shop chưa khoá tay) */
export function noteCustomerLang(convKey: string, rawLang?: string): void {
  if (!convKey || !rawLang) return;
  const info = findLang(rawLang);
  if (!info || info.code === 'vi') return;
  loadPrefs();
  const cur = prefs[convKey];
  if (cur?.manual && cur.lang) return;
  if (cur?.lang === info.code) return;
  prefs[convKey] = { autoIn: cur?.autoIn ?? false, lang: info.code, manual: false };
  savePrefs();
}

// ---- Nhận biết nhanh văn bản rõ ràng là tiếng Việt / không cần dịch ----

/** Các chữ cái có dấu đặc trưng chỉ có trong tiếng Việt */
const VI_SPECIFIC_RE =
  /[ăâđêôơưĂÂĐÊÔƠƯạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹẠẢẤẦẨẪẬẮẰẲẴẶẸẺẼẾỀỂỄỆỈỊỌỎỐỒỔỖỘỚỜỞỠỢỤỦỨỪỬỮỰỲỴỶỸ]/;
const URL_ONLY_RE = /^(?:https?:\/\/\S+\s*)+$/i;
/** Chỉ gồm số, dấu câu, khoảng trắng hoặc emoji */
const NO_LETTERS_RE = /^[\p{P}\p{S}\p{N}\p{Z}\s]+$/u;
const NON_LATIN_RE =
  /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0e80-\u0eff\u1780-\u17ff\u0600-\u06ff\u0900-\u097f\u1000-\u109f\u0590-\u05ff\u0370-\u03ff]/;

export function needsVietnameseTranslation(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2 || URL_ONLY_RE.test(s) || NO_LETTERS_RE.test(s)) return false;
  if (NON_LATIN_RE.test(s)) return true;
  if (VI_SPECIFIC_RE.test(s)) return false;
  // Các câu cực ngắn không dấu phổ biến (ok, haha, hi...) không tự động dịch nếu quá ngắn
  return s.length >= 3;
}

// ---- Bộ nhớ đệm bản dịch phía trình duyệt ----

interface CachedTranslation {
  text: string;
  lang: string;
  provider: 'ai' | 'free' | 'same';
}

const memCache = reactive<Record<string, CachedTranslation>>({});
let cacheLoaded = false;

function loadCache(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw) as Array<[string, CachedTranslation]>;
    for (const [k, v] of entries) if (k && v?.text) memCache[k] = v;
  } catch {
    // Bỏ qua
  }
}

function saveCache(): void {
  try {
    const entries = Object.entries(memCache).slice(-MAX_CACHE);
    localStorage.setItem(CACHE_KEY, JSON.stringify(entries));
  } catch {
    // Bỏ qua
  }
}

function makeKey(dir: 'in' | 'out', target: string, text: string): string {
  return `${dir}|${target.toLowerCase()}|${text.trim()}`;
}

export function getCachedTranslation(
  text: string,
  targetLang = 'vi',
  direction: 'in' | 'out' = 'in'
): CachedTranslation | null {
  loadCache();
  return memCache[makeKey(direction, targetLang, text)] || null;
}

// ---- Gọi API worker (có chống gọi trùng song song) ----

const inflight = new Map<string, Promise<TranslateResponse>>();

export const translateApi = {
  settings: () => callWorker<TranslateSettingsView>('ai/translate/settings'),
  saveSettings: (mode: TranslateMode) =>
    callWorker<TranslateSettingsView>('ai/translate/settings', { mode }),
};

export async function translateMessage(opts: {
  text: string;
  targetLang: string;
  direction?: 'in' | 'out';
  sourceLang?: string;
  context?: string[];
  convKey?: string;
  force?: boolean;
}): Promise<TranslateResponse> {
  const clean = opts.text.trim();
  const direction = opts.direction || 'in';
  const targetInfo = findLang(opts.targetLang);
  const targetCode = targetInfo?.translateCode || opts.targetLang || 'vi';
  const targetName = targetInfo?.name || langLabel(opts.targetLang);
  const key = makeKey(direction, targetCode, clean);

  if (!opts.force) {
    const hit = getCachedTranslation(clean, targetCode, direction);
    if (hit) {
      if (direction === 'in' && opts.convKey && hit.lang) noteCustomerLang(opts.convKey, hit.lang);
      return { text: hit.text, detectedLang: hit.lang, provider: hit.provider, cached: true };
    }
  }

  const pending = inflight.get(key);
  if (pending) return pending;

  const job = callWorker<TranslateResponse>(
    'ai/translate',
    {
      text: clean,
      targetLang: targetCode,
      targetName,
      sourceLang: opts.sourceLang,
      direction,
      context: opts.context,
    },
    45_000
  )
    .then((res) => {
      const detected = findLang(res.detectedLang)?.code || res.detectedLang || '';
      const sameAsTarget =
        direction === 'in' && targetCode === 'vi' && isVietnameseCode(detected);
      const saved: CachedTranslation = {
        text: res.text,
        lang: detected,
        provider: sameAsTarget ? 'same' : res.provider,
      };
      loadCache();
      memCache[key] = saved;
      saveCache();
      if (direction === 'in' && opts.convKey && detected && !isVietnameseCode(detected)) {
        noteCustomerLang(opts.convKey, detected);
      }
      return { ...res, detectedLang: detected, provider: saved.provider };
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, job);
  return job;
}
