/// <reference lib="webworker" />
import {
  ASR_PACKS,
  TINYLID_CANDIDATES,
  findLang,
  packByFile,
  packOfLang,
} from '@/utils/voice/languages';
import { unzipTo } from '@/utils/voice/unzip';

/**
 * Bộ nghe chuyển giọng nói thành chữ TinyASR + nhận diện 78 ngôn ngữ nói TinyLID (Apache-2.0),
 * chạy bằng WebAssembly ngay trên máy này (PC & điện thoại, không cần GPU).
 * Hỗ trợ tải lẻ từng gói ngôn ngữ (~30–37 MB) vào OPFS khi gặp khách nước ngoài, tự xả model cũ
 * khỏi RAM (giữ tối đa 2 gói nạp cùng lúc) để tiết kiệm bộ nhớ.
 */
const FOLDER = 'tinyasr';
const VAD_FILE = 'silero_vad.onnx';
const PARA_FILE = 'tinypar.tpar';
const LID_FILE = 'tinylid.bin';
const DEFAULT_PACK = 'vi.tzf';
const BEAM = 1;
const CHUNK_SAMPLES = 80_000; // 5 giây mỗi lượt đẩy vào bộ giải mã
const LEAD_SILENCE = 2_400; // 150 ms khoảng lặng đầu để VAD không cắt chữ mở đầu
/** Giữ tối đa 2 gói ngôn ngữ trong RAM WASM cùng lúc (~180–220 MB) */
const MAX_LOADED_MODELS = 2;
/** Nghe trực tiếp chế độ tự nhận diện: gom khoảng 2.4 giây âm thanh rồi đoán ngôn ngữ */
const LIVE_DETECT_SAMPLES = 38_400;

const MIRRORS = [
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/',
  'https://dkaraush.github.io/tinyasr/models/',
  'https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/',
];

export interface AsrWord {
  text: string;
  start?: number;
  end?: number;
  join?: boolean;
}

export interface AsrStatusResult {
  installed: boolean;
  hasLid: boolean;
  packs: Array<{ file: string; bytes: number }>;
  bytes: number;
}

export type TinyAsrRequest =
  | { id: number; type: 'status' }
  | { id: number; type: 'download'; pack?: string; includeLid?: boolean }
  | { id: number; type: 'install'; file: File }
  | { id: number; type: 'remove'; pack?: string }
  | { id: number; type: 'warm'; lang?: string }
  | {
      id: number;
      type: 'transcribe';
      pcm: Float32Array;
      lang?: string;
      preferredLang?: string;
      context?: string;
    }
  | { id: number; type: 'live-start'; lang?: string; preferredLang?: string; context?: string }
  | { id: number; type: 'live-audio'; pcm: Float32Array }
  | { id: number; type: 'live-stop' };

export type TinyAsrReply =
  | { id: number; done: true; result: unknown }
  | { id: number; done: true; error: string }
  | { id: number; done: false; progress: number; text?: string; note?: string; lang?: string }
  | { live: true; frozen: string; partial: string; text: string; lang?: string; note?: string };

interface WasmExports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_clock(): number;
  tinyasr_load(
    asr: number,
    asrLen: number,
    vad: number,
    vadLen: number,
    err: number,
    errLen: number
  ): number;
  tinyasr_set_para(m: number, para: number, paraLen: number, err: number, errLen: number): number;
  tinyasr_free(m: number): void;
  tinyasr_file_new(m: number, lang: number, beam: number, err: number, errLen: number): number;
  tinyasr_file_set_context(
    f: number,
    title: number,
    desc: number,
    caption: number,
    score: number
  ): void;
  tinyasr_file_push(f: number, pcm: number, n: number): void;
  tinyasr_file_finish(f: number): void;
  tinyasr_file_next(f: number): number;
  tinyasr_file_position(f: number): number;
  tinyasr_file_free(f: number): void;
  tinyasr_session_new(
    m: number,
    lang: number,
    clock: number,
    beam: number,
    lowCpu: number,
    err: number,
    errLen: number
  ): number;
  tinyasr_session_set_context(
    s: number,
    title: number,
    desc: number,
    caption: number,
    score: number
  ): void;
  tinyasr_session_push(s: number, pcm: number, n: number): number;
  tinyasr_session_finish(s: number): number;
  tinyasr_session_free(s: number): void;
  tinylid_alloc(n: number): number;
  tinylid_dealloc(p: number, n: number): void;
  tinylid_load(model: number, len: number): number;
  tinylid_set_vad(m: number, vad: number, len: number): number;
  tinylid_detect(
    m: number,
    audio: number,
    n: number,
    candidates: number,
    langOut: number,
    langLen: number,
    pOut: number
  ): number;
  tinylid_free(m: number): void;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const folder = async (create = false): Promise<FileSystemDirectoryHandle> =>
  (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create });

async function readOpfs(name: string): Promise<File | null> {
  try {
    return await (await (await folder()).getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

async function getStatus(): Promise<AsrStatusResult> {
  const [vad, para, lid] = await Promise.all([
    readOpfs(VAD_FILE),
    readOpfs(PARA_FILE),
    readOpfs(LID_FILE),
  ]);
  const packs: Array<{ file: string; bytes: number }> = [];
  let bytes = (vad?.size || 0) + (para?.size || 0) + (lid?.size || 0);
  if (vad && vad.size > 100_000) {
    for (const p of ASR_PACKS) {
      const f = await readOpfs(p.file);
      if (f && f.size > 1_000_000) {
        packs.push({ file: p.file, bytes: f.size });
        bytes += f.size;
      }
    }
  }
  return {
    installed: packs.length > 0,
    hasLid: Boolean(lid && lid.size > 500_000),
    packs,
    bytes,
  };
}

function joinWords(words: AsrWord[]): string {
  let out = '';
  for (const w of words) {
    const t = w.text || '';
    if (!t) continue;
    if (out && !w.join && !out.endsWith('\n') && !t.startsWith('\n')) out += ' ';
    out += t;
  }
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

// ---- Trạng thái WASM & bộ nhớ đệm model (LRU) ----

let wasm: WasmExports | null = null;
let wasmInit: Promise<void> | null = null;
let vadBytes: Uint8Array | null = null;
let paraBytes: Uint8Array | null = null;
let lidPtr = 0;
const loadedModels = new Map<string, number>();

// Trạng thái phiên nghe trực tiếp
let sessionPtr = 0;
let liveLang = 'vi';
let liveContext: string | undefined;
let liveAutoDetect = false;
let livePreferred = 'vi';
let livePendingChunks: Float32Array[] = [];
let livePendingSamples = 0;
let liveDetecting = false;
let liveFrozen: AsrWord[] = [];
let liveOpen: AsrWord[] = [];
let liveTail: AsrWord[] = [];

const memBytes = (): Uint8Array => new Uint8Array(wasm!.memory.buffer);

function readCStr(ptr: number): string {
  if (!ptr || !wasm) return '';
  const m = memBytes();
  let end = ptr;
  while (m[end]) end++;
  return decoder.decode(m.subarray(ptr, end));
}

function putBytes(bytes: Uint8Array): [number, number] {
  const ptr = wasm!.tinyasr_alloc(bytes.length);
  memBytes().set(bytes, ptr);
  return [ptr, bytes.length];
}

function putCStr(text: string): [number, number] {
  return putBytes(encoder.encode(`${text}\0`));
}

function freeBuf([ptr, len]: [number, number]): void {
  if (ptr) wasm!.tinyasr_dealloc(ptr, len);
}

function withPcm<T>(pcm: Float32Array, fn: (ptr: number) => T): T {
  const byteLen = pcm.length * 4;
  const ptr = wasm!.tinyasr_alloc(byteLen);
  new Float32Array(wasm!.memory.buffer, ptr, pcm.length).set(pcm);
  try {
    return fn(ptr);
  } finally {
    wasm!.tinyasr_dealloc(ptr, byteLen);
  }
}

function freeLiveSession(): void {
  if (sessionPtr && wasm) wasm.tinyasr_session_free(sessionPtr);
  sessionPtr = 0;
  liveAutoDetect = false;
  liveDetecting = false;
  livePendingChunks = [];
  livePendingSamples = 0;
  liveFrozen = [];
  liveOpen = [];
  liveTail = [];
}

function unloadModel(file: string): void {
  const ptr = loadedModels.get(file);
  if (ptr && wasm) wasm.tinyasr_free(ptr);
  loadedModels.delete(file);
}

function unloadAll(): void {
  freeLiveSession();
  if (wasm) {
    for (const ptr of loadedModels.values()) wasm.tinyasr_free(ptr);
    if (lidPtr) wasm.tinylid_free(lidPtr);
  }
  loadedModels.clear();
  lidPtr = 0;
  vadBytes = null;
  paraBytes = null;
  wasm = null;
  wasmInit = null;
}

async function fetchWasmBytes(): Promise<ArrayBuffer> {
  const base = new URL('/asr/', self.location.origin).href;
  try {
    const r = await fetch(`${base}tinyasr-relaxed.wasm`);
    if (r.ok) {
      const buf = await r.arrayBuffer();
      if (WebAssembly.validate(buf)) return buf;
    }
  } catch {
    // Dự phòng sang bản SIMD128 tiêu chuẩn
  }
  const res = await fetch(`${base}tinyasr.wasm`);
  if (!res.ok) throw new Error('Không tải được nhân xử lý giọng nói');
  return res.arrayBuffer();
}

async function ensureWasm(): Promise<void> {
  if (wasm) return;
  if (wasmInit) return wasmInit;
  wasmInit = (async () => {
    const buf = await fetchWasmBytes();
    const inst = await WebAssembly.instantiate(buf, {
      env: { now: () => performance.now() / 1000 },
    });
    wasm = inst.instance.exports as unknown as WasmExports;
  })().catch((err) => {
    wasmInit = null;
    throw err;
  });
  return wasmInit;
}

// ---- Tải tệp từ HuggingFace / GitHub vào OPFS ----

async function downloadFileToOpfs(
  dir: FileSystemDirectoryHandle,
  gzName: string,
  outName: string,
  onPart: (fraction: number) => void
): Promise<number> {
  let lastErr: unknown = null;
  for (const base of MIRRORS) {
    try {
      const res = await fetch(`${base}${gzName}`);
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get('content-length') || 0);
      let loaded = 0;
      const counter = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
        transform(chunk, controller) {
          loaded += chunk.byteLength;
          if (total > 0) onPart(Math.min(1, loaded / total));
          controller.enqueue(chunk);
        },
      });
      const unpacked = res.body.pipeThrough(counter).pipeThrough(new DecompressionStream('gzip'));
      const fh = await dir.getFileHandle(outName, { create: true });
      const writable = await fh.createWritable();
      await unpacked.pipeTo(writable);
      const saved = await fh.getFile();
      if (saved.size < 10_000) throw new Error('Tệp tải về bị thiếu dữ liệu');
      onPart(1);
      return saved.size;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `Không tải được ${outName}: ${(lastErr as Error)?.message || 'Kiểm tra kết nối mạng'}`
  );
}

async function ensureBaseFiles(
  needLid: boolean,
  onProgress?: (p: number, note: string) => void
): Promise<void> {
  const dir = await folder(true);
  const [vad, para, lid] = await Promise.all([
    readOpfs(VAD_FILE),
    readOpfs(PARA_FILE),
    needLid ? readOpfs(LID_FILE) : Promise.resolve(null),
  ]);
  const missing: Array<{ name: string; gz: string; label: string }> = [];
  if (!vad || vad.size < 100_000) missing.push({ name: VAD_FILE, gz: 'silero_vad.onnx.gz', label: 'bộ lọc giọng' });
  if (!para || para.size < 50_000) missing.push({ name: PARA_FILE, gz: 'tinypar.tpar.gz', label: 'bộ ngắt đoạn' });
  if (needLid && (!lid || lid.size < 500_000)) {
    missing.push({ name: LID_FILE, gz: 'tinylid.bin.gz', label: 'bộ nhận diện 78 ngôn ngữ' });
  }
  for (let i = 0; i < missing.length; i++) {
    const m = missing[i];
    await downloadFileToOpfs(dir, m.gz, m.name, (part) => {
      onProgress?.((i + part) / missing.length, `Đang tải ${m.label}...`);
    });
  }
}

async function ensurePackFile(
  packFile: string,
  onProgress?: (p: number, note: string) => void
): Promise<File> {
  const existing = await readOpfs(packFile);
  if (existing && existing.size > 1_000_000) return existing;
  const info = packByFile(packFile);
  const label = info ? `${info.label} (~${Math.round(info.mb)} MB)` : packFile;
  const dir = await folder(true);
  await downloadFileToOpfs(dir, `${packFile}.gz`, packFile, (part) => {
    onProgress?.(part, `Đang tải gói ${label}`);
  });
  const saved = await readOpfs(packFile);
  if (!saved) throw new Error(`Không đọc được gói ${packFile}`);
  return saved;
}

async function downloadPack(
  packFile: string,
  includeLid: boolean,
  onProgress: (p: number, note?: string) => void
): Promise<AsrStatusResult> {
  try {
    await ensureBaseFiles(includeLid, (p, note) => onProgress(p * 0.15, note));
    await ensurePackFile(packFile, (p, note) => onProgress(0.15 + p * 0.85, note));
    onProgress(1);
    return getStatus();
  } catch (err) {
    if ((err as Error).name === 'QuotaExceededError') {
      throw new Error('Bộ nhớ trống trên máy không đủ, hãy xoá bớt gói ngôn ngữ ít dùng');
    }
    throw err;
  }
}

async function installZip(
  file: File,
  onProgress: (p: number) => void
): Promise<AsrStatusResult> {
  const dir = await folder(true);
  const validPacks = new Set(ASR_PACKS.map((p) => p.file));
  const allowed = new Set<string>([VAD_FILE, PARA_FILE, LID_FILE, ...validPacks]);
  const saved = await unzipTo(
    file,
    (p) => {
      const name = p.split('/').pop() || '';
      return allowed.has(name) ? name : null;
    },
    async (name) => (await dir.getFileHandle(name, { create: true })).createWritable(),
    onProgress
  );
  if (!saved.some((n) => validPacks.has(n))) {
    throw new Error('Tệp zip không chứa gói ngôn ngữ TinyASR (.tzf) nào');
  }
  return getStatus();
}

async function removeFiles(packFile?: string): Promise<AsrStatusResult> {
  if (packFile) {
    unloadModel(packFile);
    try {
      await (await folder()).removeEntry(packFile);
    } catch {
      // Không có tệp để xoá
    }
    return getStatus();
  }
  unloadAll();
  await (
    await navigator.storage.getDirectory()
  )
    .removeEntry(FOLDER, { recursive: true })
    .catch(() => undefined);
  return getStatus();
}

// ---- Nạp TinyLID & Model TinyASR ----

async function ensureVadAndPara(): Promise<void> {
  await ensureWasm();
  if (!vadBytes) {
    const vf = await readOpfs(VAD_FILE);
    if (!vf) throw new Error('Chưa có tệp lọc giọng Silero VAD');
    vadBytes = new Uint8Array(await vf.arrayBuffer());
  }
  if (!paraBytes) {
    const pf = await readOpfs(PARA_FILE);
    if (pf && pf.size > 50_000) paraBytes = new Uint8Array(await pf.arrayBuffer());
  }
}

async function ensureLid(onProgress?: (p: number, note: string) => void): Promise<number> {
  await ensureBaseFiles(true, onProgress);
  await ensureVadAndPara();
  if (lidPtr) return lidPtr;
  const lf = await readOpfs(LID_FILE);
  if (!lf) throw new Error('Không tải được bộ nhận diện ngôn ngữ tinylid');
  const bytes = new Uint8Array(await lf.arrayBuffer());
  const ptr = wasm!.tinylid_alloc(bytes.length);
  memBytes().set(bytes, ptr);
  const h = wasm!.tinylid_load(ptr, bytes.length);
  wasm!.tinylid_dealloc(ptr, bytes.length);
  if (!h) throw new Error('Tệp tinylid.bin bị hỏng, hãy tải lại');
  if (vadBytes) {
    const vp = wasm!.tinylid_alloc(vadBytes.length);
    memBytes().set(vadBytes, vp);
    wasm!.tinylid_set_vad(h, vp, vadBytes.length);
    wasm!.tinylid_dealloc(vp, vadBytes.length);
  }
  lidPtr = h;
  return h;
}

function detectLanguage(pcm: Float32Array): { lang: string; prob: number } | null {
  if (!lidPtr || !wasm || pcm.length < 4_000) return null;
  // Chỉ cần tối đa 30 giây đầu tiên để nhận diện ngôn ngữ
  const slice = pcm.length > 480_000 ? pcm.subarray(0, 480_000) : pcm;
  const candBuf = putCStr(TINYLID_CANDIDATES);
  const langOut = wasm.tinyasr_alloc(48);
  const pOut = wasm.tinyasr_alloc(4);
  memBytes()[langOut] = 0;
  try {
    const rc = withPcm(slice, (p) =>
      wasm!.tinylid_detect(lidPtr, p, slice.length, candBuf[0], langOut, 48, pOut)
    );
    if (rc !== 1) return null;
    const raw = readCStr(langOut);
    const prob = new Float32Array(wasm.memory.buffer, pOut, 1)[0] || 0;
    const resolved = findLang(raw)?.code;
    return resolved ? { lang: resolved, prob } : null;
  } finally {
    freeBuf(candBuf);
    wasm.tinyasr_dealloc(langOut, 48);
    wasm.tinyasr_dealloc(pOut, 4);
  }
}

async function ensureModelForLang(
  langCode: string,
  onProgress?: (p: number, note: string) => void
): Promise<{ ptr: number; lang: string; file: string }> {
  const info = findLang(langCode) || findLang('vi')!;
  const pack = packOfLang(info.code);
  await ensureBaseFiles(false);
  const modelFile = await ensurePackFile(pack.file, onProgress);
  await ensureVadAndPara();

  const existing = loadedModels.get(pack.file);
  if (existing) {
    // Đẩy lên cuối hàng đợi LRU
    loadedModels.delete(pack.file);
    loadedModels.set(pack.file, existing);
    return { ptr: existing, lang: info.code, file: pack.file };
  }

  // Giải phóng bớt model cũ nếu đã nạp đủ giới hạn
  while (loadedModels.size >= MAX_LOADED_MODELS) {
    const oldest = loadedModels.keys().next().value;
    if (!oldest) break;
    unloadModel(oldest);
  }

  const modelBuf = new Uint8Array(await modelFile.arrayBuffer());
  const a = putBytes(modelBuf);
  const v = putBytes(vadBytes!);
  const errPtr = wasm!.tinyasr_alloc(256);
  memBytes()[errPtr] = 0;
  const ptr = wasm!.tinyasr_load(a[0], a[1], v[0], v[1], errPtr, 256);
  freeBuf(a);
  freeBuf(v);
  const errMsg = readCStr(errPtr);
  wasm!.tinyasr_dealloc(errPtr, 256);
  if (!ptr) throw new Error(errMsg || `Không nạp được gói ${pack.label}`);
  if (paraBytes) {
    const pb = putBytes(paraBytes);
    const pe = wasm!.tinyasr_alloc(256);
    wasm!.tinyasr_set_para(ptr, pb[0], pb[1], pe, 256);
    freeBuf(pb);
    wasm!.tinyasr_dealloc(pe, 256);
  }
  loadedModels.set(pack.file, ptr);
  return { ptr, lang: info.code, file: pack.file };
}

// ---- Chuyển ghi âm thành chữ (file, hỗ trợ tự nhận diện 75 ngôn ngữ) ----

async function transcribeFile(
  pcm: Float32Array,
  langOpt: string | undefined,
  preferredLang: string | undefined,
  context: string | undefined,
  onUpdate: (progress: number, text?: string, note?: string, lang?: string) => void
): Promise<{ text: string; lang: string }> {
  freeLiveSession();
  let chosenLang = langOpt && langOpt !== 'auto' ? findLang(langOpt)?.code || 'vi' : '';

  if (!chosenLang) {
    onUpdate(0.02, undefined, 'Đang nhận diện ngôn ngữ...');
    await ensureLid((p, note) => onUpdate(p * 0.12, undefined, note));
    const detected = detectLanguage(pcm);
    // Nếu không rõ (hoặc âm quá ngắn) thì dùng ngôn ngữ ưu tiên của cuộc trò chuyện (mặc định tiếng Việt)
    chosenLang =
      detected && detected.prob >= 0.25
        ? detected.lang
        : findLang(preferredLang)?.code || detected?.lang || 'vi';
    onUpdate(0.15, undefined, undefined, chosenLang);
  }

  const loaded = await ensureModelForLang(chosenLang, (p, note) =>
    onUpdate(0.15 + p * 0.35, undefined, note, chosenLang)
  );

  const langBuf = putCStr(loaded.lang);
  const errPtr = wasm!.tinyasr_alloc(512);
  memBytes()[errPtr] = 0;
  const handle = wasm!.tinyasr_file_new(loaded.ptr, langBuf[0], BEAM, errPtr, 512);
  freeBuf(langBuf);
  const errMsg = readCStr(errPtr);
  wasm!.tinyasr_dealloc(errPtr, 512);
  if (!handle) throw new Error(errMsg || 'Không khởi tạo được phiên chuyển chữ');

  try {
    if (context?.trim()) {
      const ctxBuf = putCStr(context.trim().slice(0, 2000));
      wasm!.tinyasr_file_set_context(handle, ctxBuf[0], 0, 0, 0);
      freeBuf(ctxBuf);
    }
    const padded = new Float32Array(LEAD_SILENCE + pcm.length);
    padded.set(pcm, LEAD_SILENCE);
    const totalSec = padded.length / 16_000;
    const words: AsrWord[] = [];

    const drain = (): void => {
      for (let ptr = wasm!.tinyasr_file_next(handle); ptr; ptr = wasm!.tinyasr_file_next(handle)) {
        const raw = readCStr(ptr);
        if (!raw) continue;
        words.push(...(JSON.parse(raw) as AsrWord[]));
        const pos = wasm!.tinyasr_file_position(handle);
        const ratio = totalSec > 0 ? Math.min(0.99, Math.max(0, pos / totalSec)) : 1;
        onUpdate(0.5 + ratio * 0.49, joinWords(words), undefined, loaded.lang);
      }
    };

    for (let off = 0; off < padded.length; off += CHUNK_SAMPLES) {
      const slice = padded.subarray(off, Math.min(off + CHUNK_SAMPLES, padded.length));
      withPcm(slice, (p) => wasm!.tinyasr_file_push(handle, p, slice.length));
      drain();
    }
    wasm!.tinyasr_file_finish(handle);
    drain();
    const text = joinWords(words);
    onUpdate(1, text, undefined, loaded.lang);
    return { text, lang: loaded.lang };
  } finally {
    wasm!.tinyasr_file_free(handle);
  }
}

// ---- Nhận diện trực tiếp (nói ra chữ & phụ đề cuộc gọi đa ngôn ngữ) ----

interface LiveEvent {
  type: 'commit' | 'replace' | 'partial' | 'eou';
  words?: AsrWord[];
  open?: AsrWord[];
  tail?: AsrWord[];
}

function applyLiveEvents(raw: string): { frozen: string; partial: string; text: string } | null {
  if (!raw) return null;
  const list = JSON.parse(raw) as LiveEvent[];
  if (!list.length) return null;
  let changed = false;
  for (const ev of list) {
    if (ev.type === 'commit' && ev.words) {
      liveFrozen.push(...ev.words);
      liveOpen = [];
      liveTail = [];
      changed = true;
    } else if (ev.type === 'replace' && ev.words) {
      liveFrozen = [...ev.words];
      liveOpen = [];
      liveTail = [];
      changed = true;
    } else if (ev.type === 'partial') {
      liveOpen = ev.open || [];
      liveTail = ev.tail || [];
      changed = true;
    }
  }
  if (!changed) return null;
  return {
    frozen: joinWords(liveFrozen),
    partial: joinWords([...liveOpen, ...liveTail]),
    text: joinWords([...liveFrozen, ...liveOpen, ...liveTail]),
  };
}

async function openLiveHandle(langCode: string, context?: string): Promise<void> {
  const loaded = await ensureModelForLang(langCode, (_p, note) => {
    self.postMessage({
      live: true,
      frozen: joinWords(liveFrozen),
      partial: '',
      text: joinWords(liveFrozen),
      lang: langCode,
      note,
    } satisfies TinyAsrReply);
  });
  const langBuf = putCStr(loaded.lang);
  const errPtr = wasm!.tinyasr_alloc(512);
  memBytes()[errPtr] = 0;
  const ptr = wasm!.tinyasr_session_new(
    loaded.ptr,
    langBuf[0],
    wasm!.tinyasr_clock(),
    BEAM,
    0,
    errPtr,
    512
  );
  freeBuf(langBuf);
  const errMsg = readCStr(errPtr);
  wasm!.tinyasr_dealloc(errPtr, 512);
  if (!ptr) throw new Error(errMsg || 'Không mở được phiên nghe trực tiếp');
  if (context?.trim()) {
    const ctxBuf = putCStr(context.trim().slice(0, 2000));
    wasm!.tinyasr_session_set_context(ptr, ctxBuf[0], 0, 0, 0);
    freeBuf(ctxBuf);
  }
  sessionPtr = ptr;
  liveLang = loaded.lang;
}

async function startLive(
  langOpt?: string,
  preferredLang?: string,
  context?: string
): Promise<{ lang: string }> {
  freeLiveSession();
  liveContext = context;
  livePreferred = findLang(preferredLang)?.code || 'vi';
  if (langOpt === 'auto') {
    await ensureLid();
    liveAutoDetect = true;
    liveLang = 'auto';
    return { lang: 'auto' };
  }
  const target = findLang(langOpt || 'vi')?.code || 'vi';
  await openLiveHandle(target, context);
  return { lang: liveLang };
}

async function pushLive(pcm: Float32Array): Promise<void> {
  if (!pcm.length) return;
  if (liveAutoDetect) {
    livePendingChunks.push(pcm);
    livePendingSamples += pcm.length;
    if (liveDetecting || livePendingSamples < LIVE_DETECT_SAMPLES) return;
    liveDetecting = true;
    try {
      const joined = new Float32Array(livePendingSamples);
      let off = 0;
      for (const c of livePendingChunks) {
        joined.set(c, off);
        off += c.length;
      }
      const detected = detectLanguage(joined);
      // Nếu chưa thấy tiếng nói và mới thu dưới 10 giây thì chờ thêm
      if (!detected && livePendingSamples < 160_000) {
        liveDetecting = false;
        return;
      }
      const chosen =
        detected && detected.prob >= 0.25 ? detected.lang : detected?.lang || livePreferred;
      const replay = livePendingChunks;
      livePendingChunks = [];
      livePendingSamples = 0;
      liveAutoDetect = false;
      await openLiveHandle(chosen, liveContext);
      self.postMessage({
        live: true,
        frozen: '',
        partial: '',
        text: '',
        lang: liveLang,
      } satisfies TinyAsrReply);
      for (const ch of replay) {
        const raw = readCStr(withPcm(ch, (p) => wasm!.tinyasr_session_push(sessionPtr, p, ch.length)));
        const snap = applyLiveEvents(raw);
        if (snap) self.postMessage({ live: true, ...snap, lang: liveLang } satisfies TinyAsrReply);
      }
    } finally {
      liveDetecting = false;
    }
    return;
  }
  if (!sessionPtr || !wasm) return;
  const raw = readCStr(withPcm(pcm, (p) => wasm!.tinyasr_session_push(sessionPtr, p, pcm.length)));
  const snap = applyLiveEvents(raw);
  if (snap) self.postMessage({ live: true, ...snap, lang: liveLang } satisfies TinyAsrReply);
}

async function stopLive(): Promise<{ text: string; lang: string }> {
  // Nếu dừng trước khi đủ 2.4 giây tự nhận diện thì vẫn nhận diện nốt phần đã thu
  if (liveAutoDetect && livePendingSamples > 4_000) {
    const joined = new Float32Array(livePendingSamples);
    let off = 0;
    for (const c of livePendingChunks) {
      joined.set(c, off);
      off += c.length;
    }
    const detected = detectLanguage(joined);
    const chosen = detected?.lang || livePreferred;
    const replay = livePendingChunks;
    livePendingChunks = [];
    livePendingSamples = 0;
    liveAutoDetect = false;
    try {
      await openLiveHandle(chosen, liveContext);
      for (const ch of replay) {
        const raw = readCStr(withPcm(ch, (p) => wasm!.tinyasr_session_push(sessionPtr, p, ch.length)));
        applyLiveEvents(raw);
      }
    } catch {
      freeLiveSession();
      return { text: '', lang: chosen };
    }
  }
  if (!sessionPtr || !wasm) {
    const lang = liveLang;
    const text = joinWords(liveFrozen);
    freeLiveSession();
    return { text, lang };
  }
  const raw = readCStr(wasm.tinyasr_session_finish(sessionPtr));
  applyLiveEvents(raw);
  const text = joinWords([...liveFrozen, ...liveOpen, ...liveTail]);
  const lang = liveLang;
  freeLiveSession();
  return { text, lang };
}

// ---- Hàng đợi tuần tự ----

let queue: Promise<unknown> = Promise.resolve();

self.onmessage = (ev: MessageEvent<TinyAsrRequest>) => {
  const req = ev.data;
  if (req.type === 'live-audio') {
    queue = queue.then(async () => {
      try {
        await pushLive(req.pcm);
      } catch {
        // Bỏ qua khung lỗi lẻ khi đang phát trực tiếp
      }
    });
    return;
  }
  const reply = (r: TinyAsrReply): void => self.postMessage(r);
  queue = queue.then(async () => {
    try {
      let result: unknown = null;
      if (req.type === 'status') {
        result = await getStatus();
      } else if (req.type === 'download') {
        result = await downloadPack(
          req.pack || DEFAULT_PACK,
          req.includeLid !== false,
          (progress, note) => reply({ id: req.id, done: false, progress, note })
        );
      } else if (req.type === 'install') {
        result = await installZip(req.file, (progress) =>
          reply({ id: req.id, done: false, progress })
        );
      } else if (req.type === 'remove') {
        result = await removeFiles(req.pack);
      } else if (req.type === 'warm') {
        await ensureModelForLang(req.lang || 'vi');
      } else if (req.type === 'transcribe') {
        result = await transcribeFile(
          req.pcm,
          req.lang,
          req.preferredLang,
          req.context,
          (progress, text, note, lang) =>
            reply({ id: req.id, done: false, progress, text, note, lang })
        );
      } else if (req.type === 'live-start') {
        result = await startLive(req.lang, req.preferredLang, req.context);
      } else if (req.type === 'live-stop') {
        result = await stopLive();
      }
      reply({ id: req.id, done: true, result });
    } catch (err) {
      reply({
        id: req.id,
        done: true,
        error: (err as Error).message || 'Bộ nghe chuyển chữ gặp lỗi',
      });
    }
  });
};
