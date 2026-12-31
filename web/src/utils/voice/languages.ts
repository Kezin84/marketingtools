/**
 * Danh mục đầy đủ 36 gói mô hình (75+ ngôn ngữ & biến thể chữ viết) của TinyASR
 * kèm tên tiếng Việt và mã ngôn ngữ chuẩn cho dịch thuật hai chiều.
 */
export interface AsrPackInfo {
  /** Tên tệp mô hình không nén trong OPFS, ví dụ "vi.tzf" */
  file: string;
  /** Dung lượng tải (.gz) ước tính tính bằng MB */
  mb: number;
  /** Tên ngắn của gói */
  label: string;
  /** Các mã ngôn ngữ mà gói này nhận diện được (đúng chuẩn TinyASR v10) */
  langs: readonly string[];
}

export interface LangInfo {
  /** Mã ngôn ngữ chuẩn của TinyASR (vd: "vi", "en", "zh-Hans", "ko") */
  code: string;
  /** Tên tiếng Việt dễ hiểu cho nhân viên bán hàng */
  name: string;
  /** Nhãn ngắn 2-3 ký tự hiển thị trên nút/huy hiệu */
  short: string;
  /** Mã gửi sang bộ dịch thuật (Google / AI) */
  translateCode: string;
  /** Tệp gói TinyASR chứa ngôn ngữ này */
  pack: string;
  /** Ghim lên đầu danh sách vì hay gặp khách ở Việt Nam */
  pinned?: boolean;
}

export const ASR_PACKS: readonly AsrPackInfo[] = [
  { file: 'vi.tzf', mb: 35.1, label: 'Tiếng Việt', langs: ['vi'] },
  { file: 'en-ru-uk.tzf', mb: 31.9, label: 'Anh, Nga, Ukraina', langs: ['en', 'ru', 'uk'] },
  { file: 'zh.tzf', mb: 35.5, label: 'Trung (Giản thể & Phồn thể)', langs: ['zh-Hans', 'zh-Hant'] },
  { file: 'ko.tzf', mb: 36.0, label: 'Tiếng Hàn', langs: ['ko'] },
  { file: 'ja.tzf', mb: 37.0, label: 'Tiếng Nhật', langs: ['ja', 'ja-Hira', 'ja-Kana'] },
  { file: 'th-lo.tzf', mb: 35.1, label: 'Thái, Lào', langs: ['th', 'lo'] },
  { file: 'en-km.tzf', mb: 28.7, label: 'Khmer (Campuchia)', langs: ['km'] },
  { file: 'id-ms.tzf', mb: 29.9, label: 'Indonesia, Malaysia', langs: ['id', 'ms'] },
  { file: 'yue.tzf', mb: 37.9, label: 'Quảng Đông (Hồng Kông)', langs: ['yue'] },
  { file: 'my.tzf', mb: 34.2, label: 'Myanmar (Miến Điện)', langs: ['my'] },
  { file: 'fr-de.tzf', mb: 30.8, label: 'Pháp, Đức', langs: ['fr', 'de'] },
  {
    file: 'en-es-it-pt.tzf',
    mb: 30.7,
    label: 'Tây Ban Nha, Ý, Bồ Đào Nha',
    langs: ['es', 'it', 'pt'],
  },
  {
    file: 'ar.tzf',
    mb: 29.8,
    label: 'Ả Rập (chuẩn & 11 phương ngữ)',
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
  {
    file: 'hi-mr-ur.tzf',
    mb: 30.4,
    label: 'Hindi, Marathi, Urdu',
    langs: ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'],
  },
  { file: 'tr-az.tzf', mb: 29.9, label: 'Thổ Nhĩ Kỳ, Azerbaijan', langs: ['tr', 'az'] },
  { file: 'pl-cs-sk.tzf', mb: 30.3, label: 'Ba Lan, Séc, Slovakia', langs: ['pl', 'cs', 'sk'] },
  {
    file: 'nl-sv-no-da-is-af.tzf',
    mb: 36.5,
    label: 'Hà Lan, Thụy Điển, Na Uy, Đan Mạch, Iceland, Afrikaans',
    langs: ['nl', 'sv', 'no-Bokmål', 'no-Nynorsk', 'da', 'is', 'af'],
  },
  {
    file: 'bg-sr-hr-bs-sl-mk.tzf',
    mb: 35.8,
    label: 'Bulgaria, Serbia, Croatia, Bosnia, Slovenia, Macedonia',
    langs: ['bg', 'sr', 'sr_latn', 'hr', 'bs', 'sl', 'mk'],
  },
  { file: 'hu-fi-et.tzf', mb: 36.2, label: 'Hungary, Phần Lan, Estonia', langs: ['hu', 'fi', 'et'] },
  { file: 'ro-sq.tzf', mb: 35.1, label: 'Romania, Albania', langs: ['ro', 'sq'] },
  { file: 'el.tzf', mb: 34.2, label: 'Hy Lạp', langs: ['el'] },
  { file: 'he.tzf', mb: 36.1, label: 'Do Thái (Hebrew)', langs: ['he'] },
  { file: 'fa.tzf', mb: 34.2, label: 'Ba Tư (Persian)', langs: ['fa'] },
  { file: 'bn.tzf', mb: 34.2, label: 'Bengal (Bangladesh)', langs: ['bn'] },
  {
    file: 'gu-bn-pa-si-or-as.tzf',
    mb: 36.5,
    label: 'Gujarati, Punjabi, Sinhala, Odia, Assamese',
    langs: ['gu', 'pa', 'si', 'or', 'as'],
  },
  {
    file: 'ta-te-kn-ml.tzf',
    mb: 37.0,
    label: 'Tamil, Telugu, Kannada, Malayalam',
    langs: ['ta', 'te', 'kn', 'ml'],
  },
  { file: 'ka-hy.tzf', mb: 35.1, label: 'Gruzia, Armenia', langs: ['ka', 'hy'] },
  { file: 'lt-lv.tzf', mb: 35.1, label: 'Litva, Latvia', langs: ['lt', 'lv'] },
  { file: 'be.tzf', mb: 35.1, label: 'Belarus', langs: ['be'] },
  { file: 'kk-ky.tzf', mb: 36.0, label: 'Kazakh, Kyrgyz', langs: ['kk', 'ky'] },
  { file: 'uz.tzf', mb: 32.6, label: 'Uzbek', langs: ['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'] },
  { file: 'mn.tzf', mb: 35.0, label: 'Mông Cổ', langs: ['mn'] },
  { file: 'tg.tzf', mb: 35.0, label: 'Tajik', langs: ['tg'] },
  { file: 'tk.tzf', mb: 35.0, label: 'Turkmen', langs: ['tk'] },
  { file: 'tt-ba.tzf', mb: 36.0, label: 'Tatar, Bashkir', langs: ['tt', 'ba'] },
  { file: 'ku.tzf', mb: 35.1, label: 'Kurd (Kurmanji, Sorani)', langs: ['ku-Kurmanji', 'ku-Sorani'] },
  { file: 'am.tzf', mb: 35.0, label: 'Amharic (Ethiopia)', langs: ['am'] },
];

const RAW_LANGS: Array<[string, string, string, string, boolean?]> = [
  // Nhóm ghim đầu — các ngoại ngữ hay gặp nhất ở Việt Nam
  ['vi', 'Tiếng Việt', 'VI', 'vi', true],
  ['en', 'Tiếng Anh', 'EN', 'en', true],
  ['zh-Hans', 'Tiếng Trung (Giản thể)', 'ZH', 'zh-CN', true],
  ['zh-Hant', 'Tiếng Trung (Phồn thể)', 'TW', 'zh-TW', true],
  ['ko', 'Tiếng Hàn', 'KO', 'ko', true],
  ['ja', 'Tiếng Nhật', 'JA', 'ja', true],
  ['ru', 'Tiếng Nga', 'RU', 'ru', true],
  ['th', 'Tiếng Thái', 'TH', 'th', true],
  ['km', 'Tiếng Khmer (Campuchia)', 'KM', 'km', true],
  ['lo', 'Tiếng Lào', 'LO', 'lo', true],
  ['id', 'Tiếng Indonesia', 'ID', 'id', true],
  ['ms', 'Tiếng Malaysia', 'MS', 'ms', true],
  ['yue', 'Tiếng Quảng Đông', 'HK', 'zh-TW', true],
  ['my', 'Tiếng Myanmar', 'MY', 'my', true],
  ['fr', 'Tiếng Pháp', 'FR', 'fr', true],
  ['de', 'Tiếng Đức', 'DE', 'de', true],
  ['es', 'Tiếng Tây Ban Nha', 'ES', 'es', true],
  ['pt', 'Tiếng Bồ Đào Nha', 'PT', 'pt', true],
  ['it', 'Tiếng Ý', 'IT', 'it', true],
  ['ar', 'Tiếng Ả Rập', 'AR', 'ar', true],
  ['hi', 'Tiếng Hindi (Ấn Độ)', 'HI', 'hi', true],
  // Các ngôn ngữ còn lại trong đủ 75 ngôn ngữ TinyASR
  ['uk', 'Tiếng Ukraina', 'UK', 'uk'],
  ['nl', 'Tiếng Hà Lan', 'NL', 'nl'],
  ['sv', 'Tiếng Thụy Điển', 'SV', 'sv'],
  ['no-Bokmål', 'Tiếng Na Uy', 'NO', 'no'],
  ['da', 'Tiếng Đan Mạch', 'DA', 'da'],
  ['fi', 'Tiếng Phần Lan', 'FI', 'fi'],
  ['pl', 'Tiếng Ba Lan', 'PL', 'pl'],
  ['cs', 'Tiếng Séc', 'CS', 'cs'],
  ['sk', 'Tiếng Slovakia', 'SK', 'sk'],
  ['tr', 'Tiếng Thổ Nhĩ Kỳ', 'TR', 'tr'],
  ['az', 'Tiếng Azerbaijan', 'AZ', 'az'],
  ['he', 'Tiếng Do Thái (Hebrew)', 'HE', 'iw'],
  ['fa', 'Tiếng Ba Tư (Persian)', 'FA', 'fa'],
  ['el', 'Tiếng Hy Lạp', 'EL', 'el'],
  ['hu', 'Tiếng Hungary', 'HU', 'hu'],
  ['ro', 'Tiếng Romania', 'RO', 'ro'],
  ['bg', 'Tiếng Bulgaria', 'BG', 'bg'],
  ['sr', 'Tiếng Serbia', 'SR', 'sr'],
  ['hr', 'Tiếng Croatia', 'HR', 'hr'],
  ['bs', 'Tiếng Bosnia', 'BS', 'bs'],
  ['sl', 'Tiếng Slovenia', 'SL', 'sl'],
  ['mk', 'Tiếng Macedonia', 'MK', 'mk'],
  ['sq', 'Tiếng Albania', 'SQ', 'sq'],
  ['et', 'Tiếng Estonia', 'ET', 'et'],
  ['lt', 'Tiếng Litva', 'LT', 'lt'],
  ['lv', 'Tiếng Latvia', 'LV', 'lv'],
  ['be', 'Tiếng Belarus', 'BE', 'be'],
  ['is', 'Tiếng Iceland', 'IS', 'is'],
  ['af', 'Tiếng Afrikaans', 'AF', 'af'],
  ['bn', 'Tiếng Bengal', 'BN', 'bn'],
  ['ur', 'Tiếng Urdu', 'UR', 'ur'],
  ['mr', 'Tiếng Marathi', 'MR', 'mr'],
  ['ta', 'Tiếng Tamil', 'TA', 'ta'],
  ['te', 'Tiếng Telugu', 'TE', 'te'],
  ['kn', 'Tiếng Kannada', 'KN', 'kn'],
  ['ml', 'Tiếng Malayalam', 'ML', 'ml'],
  ['gu', 'Tiếng Gujarati', 'GU', 'gu'],
  ['pa', 'Tiếng Punjabi', 'PA', 'pa'],
  ['si', 'Tiếng Sinhala', 'SI', 'si'],
  ['or', 'Tiếng Odia', 'OR', 'or'],
  ['as', 'Tiếng Assamese', 'AS', 'as'],
  ['ka', 'Tiếng Gruzia', 'KA', 'ka'],
  ['hy', 'Tiếng Armenia', 'HY', 'hy'],
  ['kk', 'Tiếng Kazakh', 'KK', 'kk'],
  ['ky', 'Tiếng Kyrgyz', 'KY', 'ky'],
  ['uz-Latn', 'Tiếng Uzbek', 'UZ', 'uz'],
  ['mn', 'Tiếng Mông Cổ', 'MN', 'mn'],
  ['tg', 'Tiếng Tajik', 'TG', 'tg'],
  ['tk', 'Tiếng Turkmen', 'TK', 'tk'],
  ['tt', 'Tiếng Tatar', 'TT', 'tt'],
  ['ba', 'Tiếng Bashkir', 'BA', 'ba'],
  ['ku-Kurmanji', 'Tiếng Kurd (Kurmanji)', 'KU', 'ku'],
  ['ku-Sorani', 'Tiếng Kurd (Sorani)', 'CKB', 'ckb'],
  ['am', 'Tiếng Amharic', 'AM', 'am'],
];

const PACK_BY_LANG = new Map<string, AsrPackInfo>();
for (const p of ASR_PACKS) {
  for (const code of p.langs) PACK_BY_LANG.set(code.toLowerCase(), p);
}

export const ALL_LANGS: readonly LangInfo[] = RAW_LANGS.map(([code, name, short, translateCode, pinned]) => ({
  code,
  name,
  short,
  translateCode,
  pack: PACK_BY_LANG.get(code.toLowerCase())?.file || 'en-ru-uk.tzf',
  pinned,
}));

export const PINNED_LANGS = ALL_LANGS.filter((l) => l.pinned);
export const FOREIGN_LANGS = ALL_LANGS.filter((l) => l.code !== 'vi');

const LANG_MAP = new Map<string, LangInfo>();
for (const l of ALL_LANGS) {
  LANG_MAP.set(l.code.toLowerCase(), l);
  LANG_MAP.set(l.translateCode.toLowerCase(), l);
}
// Ánh xạ các mã ngắn mà tinylid hoặc Google Translate hay trả về
const ALIASES: Record<string, string> = {
  zh: 'zh-Hans',
  'zh-cn': 'zh-Hans',
  'zh-sg': 'zh-Hans',
  'zh-tw': 'zh-Hant',
  'zh-hk': 'zh-Hant',
  cmn: 'zh-Hans',
  iw: 'he',
  no: 'no-Bokmål',
  nb: 'no-Bokmål',
  nn: 'no-Nynorsk',
  uz: 'uz-Latn',
  ku: 'ku-Kurmanji',
  tl: 'en',
  fil: 'en',
};

/** Chuẩn hoá mọi mã ngôn ngữ (từ tinylid, Google, AI) sang thông tin chuẩn của hệ thống */
export function findLang(raw?: string): LangInfo | undefined {
  if (!raw) return undefined;
  const key = raw.trim().toLowerCase().replace('_', '-');
  const exact = LANG_MAP.get(key);
  if (exact) return exact;
  const alias = ALIASES[key];
  if (alias) return LANG_MAP.get(alias.toLowerCase());
  const base = key.split('-')[0];
  return LANG_MAP.get(base) || (ALIASES[base] ? LANG_MAP.get(ALIASES[base].toLowerCase()) : undefined);
}

/** Mã ứng viên đưa vào tinylid_detect (đủ mọi ngôn ngữ TinyASR hỗ trợ) */
export const TINYLID_CANDIDATES = ALL_LANGS.map((l) => l.code).join(',');

export function packOfLang(raw?: string): AsrPackInfo {
  const info = findLang(raw);
  const pack = info ? ASR_PACKS.find((p) => p.file === info.pack) : undefined;
  return pack || ASR_PACKS[0];
}

export function packByFile(file: string): AsrPackInfo | undefined {
  return ASR_PACKS.find((p) => p.file === file);
}

export function langLabel(raw?: string): string {
  if (!raw || raw === 'auto') return 'Tự nhận diện';
  return findLang(raw)?.name || raw.toUpperCase();
}

export function langShort(raw?: string): string {
  if (!raw || raw === 'auto') return 'Tự động';
  return findLang(raw)?.short || raw.slice(0, 3).toUpperCase();
}

export function isVietnameseCode(raw?: string): boolean {
  return findLang(raw)?.code === 'vi';
}
