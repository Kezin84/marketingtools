/** Đọc trang đầu của tệp Excel (.xlsx) hoặc tệp CSV, trả về từng dòng, từng ô dạng chữ. */

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_TEXT = 80 * 1024 * 1024;

export async function readSheet(file: File): Promise<string[][]> {
  if (file.size > MAX_BYTES) throw new Error('Tệp tối đa 10 MB');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error('Đây là tệp Excel đời cũ. Mở bằng Excel, lưu lại dạng .xlsx rồi chọn lại.');
  }
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  return readCsv(new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes));
}

export function readCsv(text: string): string[][] {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const count = (c: string): number => first.split(c).length;
  const cut = ['\t', ';', ','].sort((a, b) => count(b) - count(a))[0]!;
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === cut || c === '\n') {
      rows[rows.length - 1]!.push(cell);
      cell = '';
      if (c === '\n') rows.push([]);
    } else if (c !== '\r') cell += c;
  }
  rows[rows.length - 1]!.push(cell);
  return rows;
}

// ---- Tệp .xlsx là một gói nén chứa các tệp XML ----

async function readXlsx(bytes: Uint8Array<ArrayBuffer>): Promise<string[][]> {
  const open = unzip(bytes);
  const book = xml(await open('xl/workbook.xml'));
  const sheet = tags(book, 'sheet')[0];
  const rels = links(await open('xl/_rels/workbook.xml.rels'));
  const target = (sheet && rels.get(relId(sheet))) || 'worksheets/sheet1.xml';
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  const page = xml(await open(path));
  if (!page) throw new Error('Không đọc được tệp này. Lưu lại dạng .xlsx rồi thử lại.');

  const shared = tags(xml(await open('xl/sharedStrings.xml')), 'si').map(textOf);
  // Ô ghi tên nhưng gắn link trang cá nhân thì lấy cả link
  const relPath = path.replace(/([^/]+)$/, '_rels/$1.rels');
  const linkRels = links(await open(relPath));
  const linked = new Map<string, string[]>();
  for (const h of tags(page, 'hyperlink')) {
    const url = linkRels.get(relId(h));
    const row = /\d+/.exec(h.getAttribute('ref') || '')?.[0];
    if (url && row) linked.set(row, [...(linked.get(row) || []), url]);
  }
  return tags(page, 'row').map((row) => {
    const cells = tags(row, 'c').map((c) => {
      const type = c.getAttribute('t');
      if (type === 'inlineStr') return textOf(c);
      const v = tags(c, 'v')[0]?.textContent || '';
      return type === 's' ? shared[Number(v)] || '' : v;
    });
    const extra = (linked.get(row.getAttribute('r') || '') || []).filter((u) => !cells.includes(u));
    return [...cells, ...extra];
  });
}

const xml = (text: string): Document | null =>
  text ? new DOMParser().parseFromString(text, 'application/xml') : null;
const tags = (root: Document | Element | null, name: string): Element[] =>
  root ? [...root.getElementsByTagNameNS('*', name)] : [];
/** Bỏ phần phiên âm mà Excel tiếng Nhật chèn thêm */
const textOf = (e: Element): string =>
  tags(e, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh')
    .map((t) => t.textContent || '')
    .join('');
const relId = (e: Element): string =>
  [...e.attributes].find((a) => a.localName === 'id' && a.prefix)?.value || '';
const links = (text: string): Map<string, string> =>
  new Map(
    tags(xml(text), 'Relationship').map((r) => [
      r.getAttribute('Id') || '',
      r.getAttribute('Target') || '',
    ])
  );

/** Trả về hàm mở một tệp trong gói, không có tệp đó thì ra chuỗi rỗng */
function unzip(bytes: Uint8Array<ArrayBuffer>): (name: string) => Promise<string> {
  const view = new DataView(bytes.buffer);
  const broken = new Error('Tệp Excel này bị hỏng hoặc có mật khẩu');
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw broken;
  const files = new Map<string, { at: number; size: number; packed: boolean }>();
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) throw broken;
    const nameLen = view.getUint16(p + 28, true);
    files.set(new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)), {
      at: view.getUint32(p + 42, true),
      size: view.getUint32(p + 20, true),
      packed: view.getUint16(p + 10, true) === 8,
    });
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return async (name) => {
    const f = files.get(name);
    if (!f) return '';
    if (f.at + 30 > bytes.length) throw broken;
    const from = f.at + 30 + view.getUint16(f.at + 26, true) + view.getUint16(f.at + 28, true);
    const body = bytes.subarray(from, from + f.size);
    if (!f.packed) return new TextDecoder().decode(body);
    const reader = new Blob([body])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'))
      .pipeThrough(new TextDecoderStream())
      .getReader();
    let out = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return out;
      out += value;
      if (out.length > MAX_TEXT) {
        void reader.cancel();
        throw new Error('Tệp có quá nhiều dữ liệu, hãy tách nhỏ ra');
      }
    }
  };
}
