/** Mở tệp zip lớn mà không phải đọc hết vào bộ nhớ. */
const END = 0x06054b50;
const ENTRY = 0x02014b50;
const END_MAX = 65_557;
const BAD = 'Tệp zip bị hỏng, hãy tải lại';

const view = async (b: Blob): Promise<DataView> => new DataView(await b.arrayBuffer());

/** Tệp nào muốn lấy thì pick trả về tên để lưu. Kết quả là các tên đã lưu. */
export async function unzipTo(
  file: Blob,
  pick: (path: string) => string | null,
  open: (name: string) => Promise<WritableStream<BufferSource>>,
  onProgress: (part: number) => void
): Promise<string[]> {
  const tailAt = Math.max(0, file.size - END_MAX);
  const tail = await view(file.slice(tailAt));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('Đây không phải tệp zip');
  const count = tail.getUint16(end + 10, true);
  const at = tail.getUint32(end + 16, true);
  const list = await view(file.slice(at, at + tail.getUint32(end + 12, true)));

  const chosen: Array<{ name: string; packed: boolean; size: number; full: number; at: number }> =
    [];
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > list.byteLength || list.getUint32(p, true) !== ENTRY) throw new Error(BAD);
    const nameLength = list.getUint16(p + 28, true);
    const path = new TextDecoder().decode(new Uint8Array(list.buffer, p + 46, nameLength));
    const name = pick(path.replace(/\\/g, '/'));
    if (name) {
      chosen.push({
        name,
        packed: list.getUint16(p + 10, true) !== 0,
        size: list.getUint32(p + 20, true),
        full: list.getUint32(p + 24, true),
        at: list.getUint32(p + 42, true),
      });
    }
    p += 46 + nameLength + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
  }

  const total = chosen.reduce((sum, e) => sum + e.full, 0);
  let done = 0;
  for (const e of chosen) {
    const head = await view(file.slice(e.at, e.at + 30));
    if (head.byteLength < 30) throw new Error(BAD);
    const from = e.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const raw = file.slice(from, from + e.size).stream();
    let written = 0;
    const counter = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, out) {
        written += chunk.length;
        onProgress((done + written) / total);
        out.enqueue(chunk);
      },
    });
    const data = e.packed ? raw.pipeThrough(new DecompressionStream('deflate-raw')) : raw;
    await data.pipeThrough(counter).pipeTo(await open(e.name));
    if (written !== e.full) throw new Error(BAD);
    done += e.full;
  }
  return chosen.map((e) => e.name);
}
