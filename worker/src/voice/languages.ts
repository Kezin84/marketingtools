/**
 * Danh mục 36 gói mô hình (75+ ngôn ngữ) của TinyASR cho worker Node.js
 * để tinylid tự nhận diện giọng nói và tải đúng gói khi AI Auto-Reply gặp khách nước ngoài.
 */
export interface WorkerAsrPack {
  file: string;
  langs: readonly string[];
}

export const WORKER_ASR_PACKS: readonly WorkerAsrPack[] = [
  { file: 'vi.tzf', langs: ['vi'] },
  { file: 'en-ru-uk.tzf', langs: ['en', 'ru', 'uk'] },
  { file: 'zh.tzf', langs: ['zh-Hans', 'zh-Hant'] },
  { file: 'ko.tzf', langs: ['ko'] },
  { file: 'ja.tzf', langs: ['ja', 'ja-Hira', 'ja-Kana'] },
  { file: 'th-lo.tzf', langs: ['th', 'lo'] },
  { file: 'en-km.tzf', langs: ['km'] },
  { file: 'id-ms.tzf', langs: ['id', 'ms'] },
  { file: 'yue.tzf', langs: ['yue'] },
  { file: 'my.tzf', langs: ['my'] },
  { file: 'fr-de.tzf', langs: ['fr', 'de'] },
  { file: 'en-es-it-pt.tzf', langs: ['es', 'it', 'pt'] },
  {
    file: 'ar.tzf',
    langs: [
      'ar',
      'ar-EG',
      'ar-Levantine',
      'ar-Gulf',
      'ar-IQ',
      'ar-MA',
      'ar-DZ',
      'ar-TN',
      'ar-LY',
      'ar-SD',
      'ar-YE',
      'ar-MR',
    ],
  },
  { file: 'hi-mr-ur.tzf', langs: ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'] },
  { file: 'tr-az.tzf', langs: ['tr', 'az'] },
  { file: 'pl-cs-sk.tzf', langs: ['pl', 'cs', 'sk'] },
  {
    file: 'nl-sv-no-da-is-af.tzf',
    langs: ['nl', 'sv', 'no-Bokmål', 'no-Nynorsk', 'da', 'is', 'af'],
  },
  { file: 'bg-sr-hr-bs-sl-mk.tzf', langs: ['bg', 'sr', 'sr_latn', 'hr', 'bs', 'sl', 'mk'] },
  { file: 'hu-fi-et.tzf', langs: ['hu', 'fi', 'et'] },
  { file: 'ro-sq.tzf', langs: ['ro', 'sq'] },
  { file: 'el.tzf', langs: ['el'] },
  { file: 'he.tzf', langs: ['he'] },
  { file: 'fa.tzf', langs: ['fa'] },
  { file: 'bn.tzf', langs: ['bn'] },
  { file: 'gu-bn-pa-si-or-as.tzf', langs: ['gu', 'pa', 'si', 'or', 'as'] },
  { file: 'ta-te-kn-ml.tzf', langs: ['ta', 'te', 'kn', 'ml'] },
  { file: 'ka-hy.tzf', langs: ['ka', 'hy'] },
  { file: 'lt-lv.tzf', langs: ['lt', 'lv'] },
  { file: 'be.tzf', langs: ['be'] },
  { file: 'kk-ky.tzf', langs: ['kk', 'ky'] },
  { file: 'uz.tzf', langs: ['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'] },
  { file: 'mn.tzf', langs: ['mn'] },
  { file: 'tg.tzf', langs: ['tg'] },
  { file: 'tk.tzf', langs: ['tk'] },
  { file: 'tt-ba.tzf', langs: ['tt', 'ba'] },
  { file: 'ku.tzf', langs: ['ku-Kurmanji', 'ku-Sorani'] },
  { file: 'am.tzf', langs: ['am'] },
];

const LANG_NAMES: Record<string, string> = {
  vi: 'Tiếng Việt',
  en: 'Tiếng Anh',
  'zh-hans': 'Tiếng Trung',
  'zh-hant': 'Tiếng Trung (Phồn thể)',
  ko: 'Tiếng Hàn',
  ja: 'Tiếng Nhật',
  ru: 'Tiếng Nga',
  uk: 'Tiếng Ukraina',
  th: 'Tiếng Thái',
  lo: 'Tiếng Lào',
  km: 'Tiếng Khmer',
  id: 'Tiếng Indonesia',
  ms: 'Tiếng Malaysia',
  yue: 'Tiếng Quảng Đông',
  my: 'Tiếng Myanmar',
  fr: 'Tiếng Pháp',
  de: 'Tiếng Đức',
  es: 'Tiếng Tây Ban Nha',
  it: 'Tiếng Ý',
  pt: 'Tiếng Bồ Đào Nha',
  ar: 'Tiếng Ả Rập',
  hi: 'Tiếng Hindi',
  tr: 'Tiếng Thổ Nhĩ Kỳ',
  pl: 'Tiếng Ba Lan',
  nl: 'Tiếng Hà Lan',
  sv: 'Tiếng Thụy Điển',
  he: 'Tiếng Do Thái',
  fa: 'Tiếng Ba Tư',
  bn: 'Tiếng Bengal',
  ur: 'Tiếng Urdu',
};

const ALIAS: Record<string, string> = {
  zh: 'zh-Hans',
  'zh-cn': 'zh-Hans',
  'zh-tw': 'zh-Hant',
  no: 'no-Bokmål',
  nb: 'no-Bokmål',
  uz: 'uz-Latn',
  ku: 'ku-Kurmanji',
};

const BY_LANG = new Map<string, { code: string; file: string }>();
const PRIMARY_CODES: string[] = [];
for (const p of WORKER_ASR_PACKS) {
  for (const code of p.langs) {
    const low = code.toLowerCase();
    if (!BY_LANG.has(low)) BY_LANG.set(low, { code, file: p.file });
  }
  // Đưa mã chuẩn đầu tiên của mỗi ngôn ngữ vào danh sách ứng viên tinylid
  for (const code of p.langs) {
    if (!code.includes('-') || ['zh-Hans', 'no-Bokmål', 'uz-Latn', 'ku-Kurmanji'].includes(code)) {
      if (!PRIMARY_CODES.includes(code)) PRIMARY_CODES.push(code);
    }
  }
}

export const WORKER_LID_CANDIDATES = PRIMARY_CODES.join(',');

export function resolveWorkerAsrLang(raw?: string): { code: string; file: string } {
  const key = (raw || 'vi').trim().toLowerCase().replace('_', '-');
  const hit = BY_LANG.get(key) || (ALIAS[key] ? BY_LANG.get(ALIAS[key].toLowerCase()) : undefined);
  if (hit) return hit;
  const base = key.split('-')[0];
  return (
    BY_LANG.get(base) ||
    (ALIAS[base] ? BY_LANG.get(ALIAS[base].toLowerCase()) : undefined) || {
      code: 'vi',
      file: 'vi.tzf',
    }
  );
}

export function workerLangLabel(code: string): string {
  const low = code.toLowerCase();
  return LANG_NAMES[low] || LANG_NAMES[low.split('-')[0]] || code.toUpperCase();
}
