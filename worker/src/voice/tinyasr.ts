import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { threadId, Worker } from 'node:worker_threads';
import { env } from '../config/env';
import { hasFfmpeg } from './decodeAudio';
import {
  WORKER_ASR_PACKS,
  WORKER_LID_CANDIDATES,
  resolveWorkerAsrLang,
  workerLangLabel,
} from './languages';

/**
 * Chạy TinyASR + TinyLID WebAssembly ngay trong Node.js (không cần Rust/C++, chạy được trên cả
 * Windows lẫn điện thoại) để AI Auto-Reply nghe hiểu tin thoại đủ 75 ngôn ngữ trên mọi nền tảng.
 */
const ASR_DIR = path.join(env.dataDir, 'asr');
const CONFIG_PATH = path.join(ASR_DIR, 'config.json');
const CACHE_PATH = path.join(ASR_DIR, 'cache.json');
const WASM_PATH = path.join(env.workerRoot, 'assets', 'tinyasr.wasm');
const VAD_FILE = 'silero_vad.onnx';
const PARA_FILE = 'tinypar.tpar';
const LID_FILE = 'tinylid.bin';
const DEFAULT_PACK = 'vi.tzf';
const BEAM = 1;
const CHUNK_SAMPLES = 80_000;
const LEAD_SILENCE = 2_400;
/** Giữ tối đa 2 gói ngôn ngữ trong RAM cùng lúc, ngừng dùng 3 phút thì xả toàn bộ */
const MAX_LOADED_MODELS = 2;
const IDLE_MS = 3 * 60_000;
const MAX_CACHE = 1_000;
/** Một tin thoại nghe quá lâu thì bỏ, khách vẫn được trả lời như chưa nghe */
const JOB_TIMEOUT_MS = 90_000;
/** Thiếu gói ngôn ngữ thì chờ tải tối đa chừng này, tải chưa xong để dành cho lần sau */
const PACK_WAIT_MS = 45_000;
/** Tin vừa nghe hỏng thì chưa thử lại ngay, tránh tải đi tải lại */
const RETRY_AFTER_MS = 10 * 60_000;

const MIRRORS = [
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/',
  'https://dkaraush.github.io/tinyasr/models/',
  'https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/',
];

interface WasmExports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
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
  tinyasr_file_free(f: number): void;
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

interface AsrWord {
  text: string;
  join?: boolean;
}

interface WorkerAsrConfig {
  enabled: boolean;
}

export interface WorkerTranscript {
  text: string;
  lang: string;
  label: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function ensureDir(): void {
  if (!fs.existsSync(ASR_DIR)) fs.mkdirSync(ASR_DIR, { recursive: true });
}

function modelFilePath(name: string): string {
  return path.join(ASR_DIR, name);
}

// ---- Cấu hình & bộ nhớ đệm kết quả gỡ băng ----

let config: WorkerAsrConfig | null = null;
function loadConfig(): WorkerAsrConfig {
  if (config) return config;
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<WorkerAsrConfig>;
    config = { enabled: raw.enabled !== false };
  } catch {
    config = { enabled: true };
  }
  return config;
}

/** Chỉ nghe khi người dùng đã tải bộ nghe, không tự tải lúc khách đang chờ trả lời */
export function isWorkerAsrEnabled(): boolean {
  return loadConfig().enabled && fs.existsSync(WASM_PATH) && isWorkerAsrInstalled();
}

export function setWorkerAsrEnabled(enabled: boolean): void {
  ensureDir();
  config = { enabled };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config), 'utf8');
  if (!enabled) stopThread();
}

let cacheMap: Map<string, { text: string; lang: string }> | null = null;
function loadCache(): Map<string, { text: string; lang: string }> {
  if (cacheMap) return cacheMap;
  cacheMap = new Map();
  try {
    const list = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8')) as Array<
      [string, string | { text: string; lang: string }]
    >;
    for (const [k, v] of list) {
      if (!k) continue;
      if (typeof v === 'string') cacheMap.set(k, { text: v, lang: 'vi' });
      else if (v && typeof v.text === 'string')
        cacheMap.set(k, { text: v.text, lang: v.lang || 'vi' });
    }
  } catch {
    // Chưa có cache
  }
  return cacheMap;
}

function saveCache(): void {
  if (!cacheMap) return;
  ensureDir();
  const entries = [...cacheMap.entries()].slice(-MAX_CACHE);
  const tmp = `${CACHE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(entries), 'utf8');
  fs.renameSync(tmp, CACHE_PATH);
}

function putCachedTranscript(key: string, text: string, lang: string): void {
  const map = loadCache();
  map.delete(key);
  map.set(key, { text, lang });
  if (map.size > MAX_CACHE) {
    const first = map.keys().next().value;
    if (first) map.delete(first);
  }
  saveCache();
}

// ---- Tải / quản lý các gói ngôn ngữ trong worker/data/asr/ ----

function fileOk(name: string, minBytes: number): boolean {
  try {
    return fs.statSync(modelFilePath(name)).size >= minBytes;
  } catch {
    return false;
  }
}

export function isWorkerAsrInstalled(): boolean {
  return (
    fileOk(VAD_FILE, 100_000) &&
    fileOk(LID_FILE, 500_000) &&
    WORKER_ASR_PACKS.some((p) => fileOk(p.file, 1_000_000))
  );
}

export function workerAsrStatus() {
  let bytes = 0;
  const packs: string[] = [];
  for (const base of [VAD_FILE, PARA_FILE, LID_FILE]) {
    try {
      bytes += fs.statSync(modelFilePath(base)).size;
    } catch {
      // Chưa tải
    }
  }
  for (const p of WORKER_ASR_PACKS) {
    try {
      const sz = fs.statSync(modelFilePath(p.file)).size;
      if (sz >= 1_000_000) {
        bytes += sz;
        packs.push(p.file);
      }
    } catch {
      // Chưa tải
    }
  }
  return {
    enabled: loadConfig().enabled,
    hasWasm: fs.existsSync(WASM_PATH),
    installed: isWorkerAsrInstalled(),
    hasLid: fileOk(LID_FILE, 500_000),
    packs,
    downloading: installing || downloadingFiles.size > 0,
    error: installError,
    bytes,
    hasFfmpeg: hasFfmpeg(),
  };
}

const downloadingFiles = new Map<string, Promise<void>>();

async function downloadFileOnce(gzName: string, outName: string, minBytes: number): Promise<void> {
  if (fileOk(outName, minBytes)) return;
  const inflight = downloadingFiles.get(outName);
  if (inflight) return inflight;
  const job = (async () => {
    ensureDir();
    const dest = modelFilePath(outName);
    const tmp = `${dest}.${threadId}.tmp`;
    let lastErr: unknown = null;
    for (const base of MIRRORS) {
      try {
        const res = await fetch(`${base}${gzName}`, { signal: AbortSignal.timeout(10 * 60_000) });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const nodeStream = Readable.fromWeb(
          res.body as unknown as import('node:stream/web').ReadableStream
        );
        await pipeline(nodeStream, zlib.createGunzip(), fs.createWriteStream(tmp));
        const stat = fs.statSync(tmp);
        if (stat.size < minBytes) throw new Error('Tệp tải về bị thiếu dữ liệu');
        fs.renameSync(tmp, dest);
        return;
      } catch (err) {
        lastErr = err;
        fs.rmSync(tmp, { force: true });
      }
    }
    throw new Error(`Không tải được ${outName}: ${(lastErr as Error)?.message || 'lỗi mạng'}`);
  })().finally(() => {
    downloadingFiles.delete(outName);
  });
  downloadingFiles.set(outName, job);
  return job;
}

export async function ensureWorkerAsrModels(packFile = DEFAULT_PACK): Promise<void> {
  await downloadFileOnce('silero_vad.onnx.gz', VAD_FILE, 100_000);
  await downloadFileOnce('tinypar.tpar.gz', PARA_FILE, 50_000);
  await downloadFileOnce('tinylid.bin.gz', LID_FILE, 500_000);
  if (!fileOk(packFile, 1_000_000)) {
    console.log(`[TinyASR] Đang tải gói ${packFile} cho AI tự nghe tin thoại...`);
    await downloadFileOnce(`${packFile}.gz`, packFile, 1_000_000);
  }
}

let installing = false;
let installError = '';
/** Tải ngầm rồi trả về ngay, web hỏi lại tiến độ qua workerAsrStatus */
export function startWorkerAsrInstall(): void {
  if (installing) return;
  installing = true;
  installError = '';
  void ensureWorkerAsrModels()
    .catch((err) => (installError = (err as Error).message))
    .finally(() => (installing = false));
}

export function removeWorkerAsrModels(): void {
  if (installing || downloadingFiles.size)
    throw new Error('Đang tải bộ nghe, chờ tải xong rồi xoá');
  stopThread();
  for (const base of [VAD_FILE, PARA_FILE, LID_FILE]) {
    fs.rmSync(modelFilePath(base), { force: true });
  }
  for (const p of WORKER_ASR_PACKS) {
    fs.rmSync(modelFilePath(p.file), { force: true });
  }
}

// ---- Nhân WASM (TinyASR + TinyLID, LRU 2 gói ngôn ngữ) ----

let wasm: WasmExports | null = null;
let vadBytes: Buffer | null = null;
let paraBytes: Buffer | null = null;
let lidPtr = 0;
const loadedModels = new Map<string, number>();
let idleTimer: NodeJS.Timeout | null = null;

function unload(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  if (wasm) {
    for (const ptr of loadedModels.values()) wasm.tinyasr_free(ptr);
    if (lidPtr) wasm.tinylid_free(lidPtr);
  }
  loadedModels.clear();
  lidPtr = 0;
  vadBytes = null;
  paraBytes = null;
  wasm = null;
}

function touchIdle(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(unload, IDLE_MS);
  idleTimer.unref?.();
}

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

/** Luồng nghe không tự tải: báo thiếu gói nào để luồng chính tải */
export class MissingPackError extends Error {
  constructor(public readonly file: string) {
    super(`Chưa có gói ${file}`);
  }
}

async function ensureWasmAndBase(): Promise<void> {
  if (!fileOk(VAD_FILE, 100_000)) throw new MissingPackError(DEFAULT_PACK);
  if (!wasm) {
    const wasmBuf = fs.readFileSync(WASM_PATH);
    const inst = await WebAssembly.instantiate(wasmBuf, {
      env: { now: () => performance.now() / 1000 },
    });
    wasm = inst.instance.exports as unknown as WasmExports;
  }
  if (!vadBytes) vadBytes = fs.readFileSync(modelFilePath(VAD_FILE));
  if (!paraBytes && fs.existsSync(modelFilePath(PARA_FILE))) {
    paraBytes = fs.readFileSync(modelFilePath(PARA_FILE));
  }
  touchIdle();
}

async function ensureLid(): Promise<number> {
  await ensureWasmAndBase();
  if (lidPtr) return lidPtr;
  if (!fileOk(LID_FILE, 500_000)) throw new MissingPackError(DEFAULT_PACK);
  const bytes = fs.readFileSync(modelFilePath(LID_FILE));
  const p = wasm!.tinylid_alloc(bytes.length);
  memBytes().set(bytes, p);
  const h = wasm!.tinylid_load(p, bytes.length);
  wasm!.tinylid_dealloc(p, bytes.length);
  if (!h) throw new Error('Không nạp được tinylid.bin');
  if (vadBytes) {
    const vp = wasm!.tinylid_alloc(vadBytes.length);
    memBytes().set(vadBytes, vp);
    wasm!.tinylid_set_vad(h, vp, vadBytes.length);
    wasm!.tinylid_dealloc(vp, vadBytes.length);
  }
  lidPtr = h;
  return h;
}

function detectSpokenLang(pcm: Float32Array): string {
  if (!lidPtr || !wasm || pcm.length < 4_000) return 'vi';
  const slice = pcm.length > 480_000 ? pcm.subarray(0, 480_000) : pcm;
  const candBuf = putCStr(WORKER_LID_CANDIDATES);
  const langOut = wasm.tinyasr_alloc(48);
  const pOut = wasm.tinyasr_alloc(4);
  const pcmPtr = wasm.tinyasr_alloc(slice.length * 4);
  memBytes()[langOut] = 0;
  new Float32Array(wasm.memory.buffer, pcmPtr, slice.length).set(slice);
  try {
    const rc = wasm.tinylid_detect(lidPtr, pcmPtr, slice.length, candBuf[0], langOut, 48, pOut);
    if (rc !== 1) return 'vi';
    const raw = readCStr(langOut);
    const prob = new Float32Array(wasm.memory.buffer, pOut, 1)[0] || 0;
    return prob >= 0.25 && raw ? resolveWorkerAsrLang(raw).code : 'vi';
  } finally {
    wasm.tinyasr_dealloc(pcmPtr, slice.length * 4);
    freeBuf(candBuf);
    wasm.tinyasr_dealloc(langOut, 48);
    wasm.tinyasr_dealloc(pOut, 4);
  }
}

async function ensureModel(packFile: string): Promise<number> {
  await ensureWasmAndBase();
  const existing = loadedModels.get(packFile);
  if (existing) {
    loadedModels.delete(packFile);
    loadedModels.set(packFile, existing);
    touchIdle();
    return existing;
  }
  if (!fileOk(packFile, 1_000_000)) throw new MissingPackError(packFile);
  while (loadedModels.size >= MAX_LOADED_MODELS) {
    const oldest = loadedModels.keys().next().value;
    if (!oldest) break;
    const oldPtr = loadedModels.get(oldest);
    if (oldPtr) wasm!.tinyasr_free(oldPtr);
    loadedModels.delete(oldest);
  }
  const asrBytes = fs.readFileSync(modelFilePath(packFile));
  const a = putBytes(asrBytes);
  const v = putBytes(vadBytes!);
  const errPtr = wasm!.tinyasr_alloc(256);
  memBytes()[errPtr] = 0;
  const ptr = wasm!.tinyasr_load(a[0], a[1], v[0], v[1], errPtr, 256);
  freeBuf(a);
  freeBuf(v);
  const errMsg = readCStr(errPtr);
  wasm!.tinyasr_dealloc(errPtr, 256);
  if (!ptr) throw new Error(errMsg || `Không nạp được gói ${packFile}`);
  if (paraBytes) {
    const pb = putBytes(paraBytes);
    const pe = wasm!.tinyasr_alloc(256);
    wasm!.tinyasr_set_para(ptr, pb[0], pb[1], pe, 256);
    freeBuf(pb);
    wasm!.tinyasr_dealloc(pe, 256);
  }
  loadedModels.set(packFile, ptr);
  touchIdle();
  return ptr;
}

function runPcm(modelPtr: number, lang: string, pcm: Float32Array, context?: string): string {
  const langBuf = putCStr(lang);
  const errPtr = wasm!.tinyasr_alloc(512);
  memBytes()[errPtr] = 0;
  const handle = wasm!.tinyasr_file_new(modelPtr, langBuf[0], BEAM, errPtr, 512);
  freeBuf(langBuf);
  const errMsg = readCStr(errPtr);
  wasm!.tinyasr_dealloc(errPtr, 512);
  if (!handle) throw new Error(errMsg || 'Không mở được phiên TinyASR');
  try {
    if (context?.trim()) {
      const ctxBuf = putCStr(context.trim().slice(0, 2000));
      wasm!.tinyasr_file_set_context(handle, ctxBuf[0], 0, 0, 0);
      freeBuf(ctxBuf);
    }
    const padded = new Float32Array(LEAD_SILENCE + pcm.length);
    padded.set(pcm, LEAD_SILENCE);
    const words: AsrWord[] = [];
    const drain = (): void => {
      for (let p = wasm!.tinyasr_file_next(handle); p; p = wasm!.tinyasr_file_next(handle)) {
        const raw = readCStr(p);
        if (raw) words.push(...(JSON.parse(raw) as AsrWord[]));
      }
    };
    for (let off = 0; off < padded.length; off += CHUNK_SAMPLES) {
      const slice = padded.subarray(off, Math.min(off + CHUNK_SAMPLES, padded.length));
      const ptr = wasm!.tinyasr_alloc(slice.length * 4);
      new Float32Array(wasm!.memory.buffer, ptr, slice.length).set(slice);
      try {
        wasm!.tinyasr_file_push(handle, ptr, slice.length);
      } finally {
        wasm!.tinyasr_dealloc(ptr, slice.length * 4);
      }
      drain();
    }
    wasm!.tinyasr_file_finish(handle);
    drain();
    return joinWords(words);
  } finally {
    wasm!.tinyasr_file_free(handle);
    touchIdle();
  }
}

/** Chỉ gọi trong luồng riêng (asrThread.ts) vì tính toán nặng. Nhận diện ngôn ngữ nói (78 ngôn ngữ) rồi gỡ băng bằng gói TinyASR tương ứng */
export async function transcribePcmWorker(
  pcm: Float32Array,
  context?: string,
  langOpt = 'auto'
): Promise<WorkerTranscript> {
  let target = langOpt && langOpt !== 'auto' ? resolveWorkerAsrLang(langOpt) : null;
  if (!target) {
    await ensureLid();
    target = resolveWorkerAsrLang(detectSpokenLang(pcm));
  }
  const modelPtr = await ensureModel(target.file);
  const text = runPcm(modelPtr, target.code, pcm, context).trim();
  return { text, lang: target.code, label: workerLangLabel(target.code) };
}

// ---- Luồng riêng: nghe một tin mất vài giây, không được làm đứng việc nhận và gửi tin ----

export type AsrThreadReply =
  | { kind: 'done'; result: WorkerTranscript | null }
  | { kind: 'missing'; file: string }
  | { kind: 'error'; error: string };

let thread: Worker | null = null;
let threadIdle: NodeJS.Timeout | null = null;

function stopThread(): void {
  if (threadIdle) clearTimeout(threadIdle);
  threadIdle = null;
  const old = thread;
  thread = null;
  void old?.terminate();
}

function openThread(): Worker {
  const t = new Worker(path.join(__dirname, `asrThread${path.extname(__filename)}`));
  // Luồng lỗi lúc đang rảnh thì bỏ đi mở lại, không để lọt ra làm dừng cả chương trình
  t.on('error', () => undefined);
  t.on('exit', () => {
    if (thread === t) stopThread();
  });
  return t;
}

function askThread(audio: Buffer, context?: string): Promise<AsrThreadReply> {
  if (threadIdle) clearTimeout(threadIdle);
  threadIdle = null;
  const t = (thread ??= openThread());
  return new Promise((resolve) => {
    const finish = (reply: AsrThreadReply, broken = false): void => {
      clearTimeout(timer);
      t.off('message', onMessage);
      t.off('error', onError);
      t.off('exit', onExit);
      if (thread === t) {
        if (broken) stopThread();
        else {
          threadIdle = setTimeout(stopThread, IDLE_MS);
          threadIdle.unref?.();
        }
      }
      resolve(reply);
    };
    const timer = setTimeout(
      () => finish({ kind: 'error', error: 'Nghe quá lâu nên bỏ qua' }, true),
      JOB_TIMEOUT_MS
    );
    const onMessage = (m: AsrThreadReply): void => finish(m);
    const onError = (err: Error): void => finish({ kind: 'error', error: err.message }, true);
    const onExit = (): void => finish({ kind: 'error', error: 'Bộ nghe đã dừng' }, true);
    t.on('message', onMessage);
    t.on('error', onError);
    t.on('exit', onExit);
    t.postMessage({ audio, context });
  });
}

const sleep = (ms: number): Promise<false> =>
  new Promise((resolve) => setTimeout(() => resolve(false), ms).unref?.());

async function listen(audio: Buffer, context?: string): Promise<WorkerTranscript | null> {
  let reply = await askThread(audio, context);
  if (reply.kind === 'missing') {
    const got = await Promise.race([
      ensureWorkerAsrModels(reply.file).then(() => true),
      sleep(PACK_WAIT_MS),
    ]);
    if (!got) throw new Error(`Đang tải gói ${reply.file}, lần sau mới nghe được`);
    reply = await askThread(audio, context);
  }
  if (reply.kind === 'done') return reply.result;
  throw new Error(reply.kind === 'error' ? reply.error : `Chưa có gói ${reply.file}`);
}

/** Mỗi lúc chỉ nghe một tin */
let queue: Promise<unknown> = Promise.resolve();
const inflight = new Map<string, Promise<WorkerTranscript | null>>();
const failedAt = new Map<string, number>();

/**
 * Gỡ băng tin thoại đa ngôn ngữ phục vụ AI Auto-Reply (có bộ nhớ đệm theo mã tin).
 * Trả về null nếu tắt, không giải mã được định dạng, hoặc không có lời nói.
 */
export function transcribeVoiceForAi(
  key: string,
  loadAudio: () => Promise<Buffer | null>,
  context?: string
): Promise<WorkerTranscript | null> {
  if (!isWorkerAsrEnabled()) return Promise.resolve(null);
  const cached = loadCache().get(key);
  if (cached !== undefined) {
    return Promise.resolve(cached.text ? { ...cached, label: workerLangLabel(cached.lang) } : null);
  }
  if (Date.now() - (failedAt.get(key) || 0) < RETRY_AFTER_MS) return Promise.resolve(null);
  const running = inflight.get(key);
  if (running) return running;

  const job = queue.then(async () => {
    try {
      const buf = await loadAudio();
      const res = buf && buf.length >= 32 ? await listen(buf, context) : null;
      if (!res) throw new Error('Không mở được tệp ghi âm');
      putCachedTranscript(key, res.text, res.lang);
      return res.text ? res : null;
    } catch (err) {
      if (failedAt.size > MAX_CACHE) failedAt.clear();
      failedAt.set(key, Date.now());
      console.warn(`[TinyASR] Không gỡ băng được ${key}:`, (err as Error).message);
      return null;
    } finally {
      inflight.delete(key);
    }
  });
  inflight.set(key, job);
  queue = job;
  return job;
}

/** Tải tệp âm thanh từ URL tin cậy (Facebook Page / Zalo) để worker gỡ băng cho AI */
const TRUSTED_AUDIO_HOST =
  /(^|\.)(fbcdn\.net|fbsbx\.com|zdn\.vn|zadn\.vn|zalo\.me|zaloapp\.com|cdninstagram\.com|whatsapp\.net)$/i;

export async function fetchTrustedAudio(rawUrl: string): Promise<Buffer | null> {
  const parsed = URL.canParse(rawUrl) ? new URL(rawUrl) : null;
  if (parsed?.protocol !== 'https:' || !TRUSTED_AUDIO_HOST.test(parsed.hostname)) return null;
  try {
    const res = await fetch(parsed, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 15 * 1024 * 1024) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.byteLength <= 15 * 1024 * 1024 ? buf : null;
  } catch {
    return null;
  }
}
