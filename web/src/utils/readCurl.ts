/** Lấy địa chỉ, khóa và tên model từ lệnh mẫu mà các bên cung cấp AI cho sẵn (curl hoặc Python). */
export interface CurlParts {
  baseUrl: string;
  /** Rỗng = lệnh mẫu chỉ ghi chữ giữ chỗ */
  apiKey: string;
  model: string;
}

const first = (text: string, ...patterns: RegExp[]): string => {
  for (const re of patterns) {
    const found = re.exec(text)?.[1]?.trim();
    if (found) return found;
  }
  return '';
};
/** Chữ giữ chỗ như $ARK_API_KEY, <your key>, sk-xxxx */
const isPlaceholder = (key: string): boolean =>
  !/^[\x21-\x7e]{10,}$/.test(key) || /[$<>{}%]|your|api_?key|x{4,}|\*{3,}|\.{3}/i.test(key);

export function readCurl(raw: string): CurlParts {
  // Bỏ dấu xuống dòng của Mac, Windows và dấu \" khi lệnh bọc trong ngoặc kép
  const text = raw.replace(/[\\^`]\r?\n/g, ' ').replace(/\\"/g, '"');
  const link = first(text, /(https?:\/\/[^\s'"`\\]+)/);
  if (!link) throw new Error('Không thấy địa chỉ https:// trong đoạn này. Chép lại cả lệnh mẫu nhé.');
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new Error('Địa chỉ trong đoạn này không đúng.');
  }
  if (/\/(images|contents|embeddings|audio|videos?)(\/|$)/.test(url.pathname)) {
    throw new Error('Lệnh này để tạo ảnh, video hoặc việc khác. App cần model trả lời bằng chữ.');
  }
  const model = first(text, /["']?\bmodel["']?\s*[:=]\s*["']([^"']+)["']/);
  const key = first(
    text,
    /Authorization["']?\s*:\s*["']?Bearer\s+([^\s'"]+)/i,
    /(?:x-goog-api-key|x-api-key|api-key)["']?\s*:\s*["']?([^\s'"]+)/i,
    /api_?key\s*=\s*["']([^"']+)["']/i
  );
  const keyOr = (more = ''): string => {
    const found = key || more;
    return isPlaceholder(found) ? '' : found;
  };

  // Hai bên này có kiểu riêng, đổi sang địa chỉ dùng kiểu chung của họ
  if (url.hostname === 'generativelanguage.googleapis.com') {
    return {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: keyOr(url.searchParams.get('key') || ''),
      model: model || first(url.pathname, /\/models\/([^:/]+)/),
    };
  }
  if (url.hostname === 'api.anthropic.com') {
    return { baseUrl: 'https://api.anthropic.com/v1', apiKey: keyOr(), model };
  }
  return {
    baseUrl: `${url.origin}${url.pathname}`.replace(/\/+$/, ''),
    apiKey: keyOr(),
    model: isPlaceholder(`${model}----------`) ? '' : model,
  };
}
