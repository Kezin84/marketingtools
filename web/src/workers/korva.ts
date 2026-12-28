/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/jspi';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url';
import { sentences, spellOut, toKorvaText } from '@/utils/voice/readText';
import { unzipTo } from '@/utils/voice/unzip';

/**
 * Bộ đọc tiếng Việt KorvaTTS (Apache-2.0), chạy ngay trên card đồ họa của máy này.
 * Bộ tệp nằm trong kho riêng của trình duyệt, chữ gõ vào không đi ra khỏi máy.
 */
const FOLDER = 'korva';
const READY = 'san-sang.json';
const MODELS = ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'] as const;
const NEEDED = [...MODELS.map((m) => `${m}.onnx`), 'tts.json', 'unicode_indexer.json'];
const STEPS = 16;
/** Khoảng lặng giữa hai câu */
const GAP_S = 0.18;
const BASE_SPEED = 1.05;

export type KorvaRequest =
  | { id: number; type: 'voices' }
  | { id: number; type: 'install'; file: File }
  | { id: number; type: 'remove' }
  | { id: number; type: 'warm' }
  | { id: number; type: 'speak'; text: string; voice: string; speed: number };
export type KorvaReply =
  | { id: number; done: true; result: unknown }
  | { id: number; done: true; error: string }
  | { id: number; done: false; progress: number };

interface Style {
  ttl: ort.Tensor;
  dp: ort.Tensor;
}
interface Engine {
  run: Record<(typeof MODELS)[number], ort.InferenceSession>;
  rate: number;
  /** Số mẫu âm thanh của một bước */
  hop: number;
  dim: number;
  letters: number[];
}

ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.wasm.numThreads = 1;

const folder = async (create = false): Promise<FileSystemDirectoryHandle> =>
  (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create });

async function read(name: string): Promise<File> {
  return (await (await folder()).getFileHandle(name)).getFile();
}
const readJson = async <T>(name: string): Promise<T> => JSON.parse(await (await read(name)).text());

/** Rỗng = chưa cài */
async function voices(): Promise<string[]> {
  return readJson<string[]>(READY).catch(() => []);
}

async function remove(): Promise<void> {
  engine = null;
  styles.clear();
  await (
    await navigator.storage.getDirectory()
  )
    .removeEntry(FOLDER, { recursive: true })
    .catch(() => undefined);
}

async function install(file: File, onProgress: (p: number) => void): Promise<string[]> {
  await remove();
  const dir = await folder(true);
  const found: string[] = [];
  try {
    const names = await unzipTo(
      file,
      (path) => {
        const name = path.split('/').pop() || '';
        if (/(^|\/)onnx\/[^/]+$/.test(path) && NEEDED.includes(name)) return name;
        return /(^|\/)voice_styles\/[\w-]+\.json$/.test(path) ? `giong-${name}` : null;
      },
      async (name) => (await dir.getFileHandle(name, { create: true })).createWritable(),
      onProgress
    );
    if (NEEDED.some((n) => !names.includes(n)))
      throw new Error('Đây không phải bộ giọng Korva. Hãy chọn tệp KorvaTTS-giong-noi.zip');
    found.push(...names.flatMap((n) => /^giong-(.+)\.json$/.exec(n)?.[1] || []).sort());
    if (!found.length) throw new Error('Trong tệp này không có giọng nào');
    const mark = await (await dir.getFileHandle(READY, { create: true })).createWritable();
    await mark.write(JSON.stringify(found));
    await mark.close();
  } catch (err) {
    await remove();
    if ((err as Error).name === 'QuotaExceededError')
      throw new Error('Ổ đĩa sắp đầy, cần trống khoảng 1 GB mới cài được bộ giọng');
    throw err;
  }
  return found;
}

let engine: Promise<Engine> | null = null;
const styles = new Map<string, Promise<Style>>();

async function load(): Promise<Engine> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!(await gpu?.requestAdapter()) || !('Suspending' in WebAssembly))
    throw new Error(
      'Máy hoặc trình duyệt này không chạy được giọng AI. Hãy dùng Chrome hoặc Edge bản mới trên máy tính'
    );
  const config = await readJson<{
    ae: { sample_rate: number; base_chunk_size: number };
    ttl: { chunk_compress_factor: number; latent_dim: number };
  }>('tts.json');
  const run = {} as Engine['run'];
  for (const m of MODELS) {
    const model = new Uint8Array(await (await read(`${m}.onnx`)).arrayBuffer());
    run[m] = await ort.InferenceSession.create(model, {
      executionProviders: ['webgpu'],
      graphOptimizationLevel: 'all',
    });
  }
  return {
    run,
    rate: config.ae.sample_rate,
    hop: config.ae.base_chunk_size * config.ttl.chunk_compress_factor,
    dim: config.ttl.latent_dim * config.ttl.chunk_compress_factor,
    letters: await readJson<number[]>('unicode_indexer.json'),
  };
}
function ready(): Promise<Engine> {
  engine ||= load().catch((err) => {
    engine = null;
    throw err;
  });
  return engine;
}

interface RawStyle {
  data: unknown[];
  dims: number[];
}
const toTensor = (s: RawStyle): ort.Tensor =>
  new ort.Tensor(
    'float32',
    Float32Array.from(s.data.flat(Infinity) as number[]),
    s.dims.map(Number)
  );

function styleOf(voice: string): Promise<Style> {
  let style = styles.get(voice);
  if (!style) {
    style = readJson<{ style_ttl: RawStyle; style_dp: RawStyle }>(`giong-${voice}.json`).then(
      (raw) => ({ ttl: toTensor(raw.style_ttl), dp: toTensor(raw.style_dp) })
    );
    styles.set(voice, style);
    style.catch(() => styles.delete(voice));
  }
  return style;
}

function noise(n: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const r = Math.sqrt(-2 * Math.log(1 - Math.random()));
    const a = 2 * Math.PI * Math.random();
    out[i] = r * Math.cos(a);
    if (i + 1 < n) out[i + 1] = r * Math.sin(a);
  }
  return out;
}

/** Bỏ tiếng lụp bụp bộ đọc hay để lại ở cuối câu, rồi cho nhỏ dần */
function cleanTail(wav: Float32Array, rate: number): Float32Array {
  const frame = Math.round(0.02 * rate);
  const pause = Math.round(0.05 * rate);
  let quietFrom = -1;
  let quiet = 0;
  let cut = -1;
  for (
    let i = Math.max(0, wav.length - Math.round(0.6 * rate));
    i < wav.length - frame;
    i += frame
  ) {
    let sum = 0;
    for (let k = i; k < i + frame; k++) sum += wav[k] * wav[k];
    if (Math.sqrt(sum / frame) < 0.01) {
      if (quiet === 0) quietFrom = i;
      quiet += frame;
    } else {
      if (quiet >= pause) cut = quietFrom;
      quiet = 0;
    }
  }
  if (quiet >= pause) cut = quietFrom;
  let out = wav;
  if (cut >= 0) {
    const after = wav.subarray(cut + pause);
    const peak = after.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
    if (peak < 0.05 || (after.length <= 0.35 * rate && peak >= 0.4))
      out = wav.slice(0, cut + pause);
  }
  const fade = Math.min(out.length, Math.round(0.03 * rate));
  for (let i = 0; i < fade; i++) out[out.length - fade + i] *= 1 - (i + 1) / fade;
  return out;
}

async function sayOne(
  e: Engine,
  style: Style,
  sentence: string,
  speed: number
): Promise<Float32Array> {
  const ids = [...toKorvaText(sentence)].flatMap((c) => {
    const id = e.letters[c.codePointAt(0)!];
    return id >= 0 ? [BigInt(id)] : [];
  });
  const text = {
    text_ids: new ort.Tensor('int64', BigInt64Array.from(ids), [1, ids.length]),
    text_mask: new ort.Tensor('float32', new Float32Array(ids.length).fill(1), [1, 1, ids.length]),
  };
  const first = async (m: (typeof MODELS)[number], feeds: ort.InferenceSession.FeedsType) =>
    (await e.run[m].run(feeds))[e.run[m].outputNames[0]];
  const length = await first('duration_predictor', { ...text, style_dp: style.dp });
  const seconds = (length.data as Float32Array)[0] / speed;
  const emb = await first('text_encoder', { ...text, style_ttl: style.ttl });
  const samples = Math.floor(seconds * e.rate);
  const n = Math.max(1, Math.ceil(samples / e.hop));
  let latent: ort.Tensor = new ort.Tensor('float32', noise(e.dim * n), [1, e.dim, n]);
  const mask = new ort.Tensor('float32', new Float32Array(n).fill(1), [1, 1, n]);
  const total = new ort.Tensor('float32', Float32Array.of(STEPS), [1]);
  for (let i = 0; i < STEPS; i++) {
    latent = await first('vector_estimator', {
      noisy_latent: latent,
      text_emb: emb,
      style_ttl: style.ttl,
      text_mask: text.text_mask,
      latent_mask: mask,
      current_step: new ort.Tensor('float32', Float32Array.of(i), [1]),
      total_step: total,
    });
  }
  const wav = (await first('vocoder', { latent })).data as Float32Array;
  return cleanTail(wav.slice(0, samples), e.rate);
}

/** Lượt đọc mới nhất. Lượt cũ đang dở thì bỏ, khỏi bắt người dùng chờ. */
let newest = 0;

async function speak(
  id: number,
  input: { text: string; voice: string; speed: number }
): Promise<{ pcm: Float32Array; rate: number }> {
  const list = sentences(spellOut(input.text));
  if (!list.length) throw new Error('Chưa có chữ nào để đọc');
  const e = await ready();
  const style = await styleOf(input.voice);
  const gap = new Float32Array(Math.round(GAP_S * e.rate));
  const parts: Float32Array[] = [];
  for (const s of list) {
    if (id !== newest) throw new Error('Đã bỏ');
    if (parts.length) parts.push(gap);
    parts.push(await sayOne(e, style, s, BASE_SPEED * input.speed));
  }
  const pcm = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) {
    pcm.set(p, at);
    at += p.length;
  }
  return { pcm, rate: e.rate };
}

/** Card đồ họa chỉ làm một việc một lúc */
let queue: Promise<unknown> = Promise.resolve();

self.onmessage = (ev: MessageEvent<KorvaRequest>) => {
  const req = ev.data;
  if (req.type === 'speak') newest = req.id;
  const reply = (r: KorvaReply, move: Transferable[] = []): void => self.postMessage(r, move);
  queue = queue.then(async () => {
    try {
      if (req.type === 'speak') {
        const result = await speak(req.id, req);
        return reply({ id: req.id, done: true, result }, [result.pcm.buffer]);
      }
      const result =
        req.type === 'voices'
          ? await voices()
          : req.type === 'install'
            ? await install(req.file, (progress) => reply({ id: req.id, done: false, progress }))
            : await (req.type === 'warm' ? ready().then(() => null) : remove());
      reply({ id: req.id, done: true, result });
    } catch (err) {
      reply({ id: req.id, done: true, error: (err as Error).message || 'Bộ giọng bị lỗi' });
    }
  });
};
