import { computed, reactive } from 'vue';
import { fetchWithAuth, getWorkerBaseUrl } from '@/config/firebase';
import workletUrl from '@/utils/voice/asrAudio.worklet.js?url&no-inline';
import type { AsrStatusResult, TinyAsrReply, TinyAsrRequest } from '@/workers/tinyasr';

/**
 * Gọi bộ nghe TinyASR + nhận diện 78 ngôn ngữ TinyLID chạy trong Web Worker trên máy này.
 * Hỗ trợ đủ 75 ngôn ngữ (tự nhận diện & tải gói theo nhu cầu) cho chuyển tin thoại, nói ra chữ và phụ đề cuộc gọi.
 */
type Ask = TinyAsrRequest extends infer R
  ? R extends { id: number }
    ? Omit<R, 'id'>
    : never
  : never;

const TARGET_RATE = 16_000;
/** Ngừng dùng 5 phút thì giải phóng RAM */
const IDLE_MS = 5 * 60_000;
const CACHE_KEY = 'telehub_asr_cache_v2';
const MAX_CACHE = 300;

export const tinyasr = reactive({
  /** false = chưa kiểm tra máy này đã tải bộ nghe chưa */
  checked: false,
  installed: false,
  hasLid: false,
  packs: [] as Array<{ file: string; bytes: number }>,
  bytes: 0,
  /** 0..1 khi đang tải/cài, null = không tải */
  installing: null as number | null,
  installingNote: '',
});

/** Chạy bằng CPU/WASM nên hoạt động trên cả máy tính lẫn điện thoại (chỉ cần HTTPS/OPFS) */
export const tinyasrCanRun =
  typeof WebAssembly === 'object' && Boolean(navigator.storage?.getDirectory);
export const tinyasrReady = computed(() => tinyasrCanRun && tinyasr.installed);

// ---- Bộ nhớ đệm kết quả chuyển chữ (kèm mã ngôn ngữ đã nhận diện) ----

export interface TranscriptEntry {
  text: string;
  lang: string;
}

const memCache = new Map<string, TranscriptEntry>();
let cacheLoaded = false;

export function audioCacheKey(src: string, lang = 'auto'): string {
  if (!src || src.startsWith('blob:') || src.startsWith('data:')) return '';
  try {
    const u = new URL(src, window.location.origin);
    u.searchParams.delete('token');
    u.searchParams.delete('v');
    const base = `${u.pathname}${u.search ? `?${u.searchParams.toString()}` : ''}`;
    return lang && lang !== 'auto' ? `${base}#${lang}` : base;
  } catch {
    return src;
  }
}

function loadCache(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw) as Array<[string, TranscriptEntry | string]>;
    for (const [k, v] of entries) {
      if (!k) continue;
      if (typeof v === 'string') memCache.set(k, { text: v, lang: 'vi' });
      else if (v && typeof v.text === 'string') memCache.set(k, { text: v.text, lang: v.lang || 'vi' });
    }
  } catch {
    // Bỏ qua nếu bộ nhớ cục bộ lỗi
  }
}

function saveCache(): void {
  try {
    const items = [...memCache.entries()].slice(-MAX_CACHE);
    localStorage.setItem(CACHE_KEY, JSON.stringify(items));
  } catch {
    // Bỏ qua khi đầy localStorage
  }
}

export function getCachedTranscript(src: string, lang = 'auto'): TranscriptEntry | null {
  const key = audioCacheKey(src, lang);
  if (!key) return null;
  loadCache();
  return memCache.get(key) || null;
}

export function setCachedTranscript(src: string, entry: TranscriptEntry, lang = 'auto'): void {
  const key = audioCacheKey(src, lang);
  if (!key) return;
  loadCache();
  memCache.delete(key);
  memCache.set(key, entry);
  if (memCache.size > MAX_CACHE) {
    const first = memCache.keys().next().value;
    if (first) memCache.delete(first);
  }
  saveCache();
}

// ---- Giao tiếp với Web Worker ----

export interface LiveUpdate {
  frozen: string;
  partial: string;
  text: string;
  lang?: string;
  note?: string;
}

let worker: Worker | null = null;
let count = 0;
let idle = 0;
let liveListener: ((u: LiveUpdate) => void) | null = null;
let liveActive = false;

interface ProgressInfo {
  progress: number;
  text?: string;
  note?: string;
  lang?: string;
}

const waiting = new Map<
  number,
  {
    resolve: (v: unknown) => void;
    reject: (e: Error) => void;
    onProgress?: (info: ProgressInfo) => void;
  }
>();

function applyStatus(s: AsrStatusResult): void {
  tinyasr.installed = s.installed;
  tinyasr.hasLid = s.hasLid;
  tinyasr.packs = s.packs;
  tinyasr.bytes = s.bytes;
}

function scheduleIdle(): void {
  window.clearTimeout(idle);
  if (!waiting.size && !liveActive) idle = window.setTimeout(stopWorker, IDLE_MS);
}

function stopWorker(): void {
  window.clearTimeout(idle);
  liveActive = false;
  liveListener = null;
  worker?.terminate();
  worker = null;
}

function startWorker(): Worker {
  const w = new Worker(new URL('../../workers/tinyasr.ts', import.meta.url), { type: 'module' });
  w.onmessage = (ev: MessageEvent<TinyAsrReply>) => {
    const r = ev.data;
    if ('live' in r) {
      liveListener?.({
        frozen: r.frozen,
        partial: r.partial,
        text: r.text,
        lang: r.lang,
        note: r.note,
      });
      return;
    }
    const job = waiting.get(r.id);
    if (!job) return;
    if (!r.done) {
      return job.onProgress?.({
        progress: r.progress,
        text: r.text,
        note: r.note,
        lang: r.lang,
      });
    }
    waiting.delete(r.id);
    scheduleIdle();
    if ('error' in r) job.reject(new Error(r.error));
    else job.resolve(r.result);
  };
  w.onerror = () => {
    stopWorker();
    for (const job of waiting.values()) job.reject(new Error('Bộ nghe vừa bị lỗi, hãy thử lại'));
    waiting.clear();
  };
  return w;
}

function ask<T>(
  req: Ask,
  onProgress?: (info: ProgressInfo) => void,
  transfer: Transferable[] = []
): Promise<T> {
  window.clearTimeout(idle);
  worker ||= startWorker();
  const id = ++count;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
    worker!.postMessage({ ...req, id }, transfer);
  });
}

let checking: Promise<void> | null = null;
export function checkTinyAsr(force = false): Promise<void> {
  if (!tinyasrCanRun) tinyasr.checked = true;
  if (tinyasr.checked && !force) return Promise.resolve();
  checking = ask<AsrStatusResult>({ type: 'status' })
    .then(applyStatus)
    .catch(() => undefined)
    .finally(() => {
      tinyasr.checked = true;
    });
  return checking;
}

const downloadingMap = new Map<string, Promise<void>>();
export async function downloadTinyAsr(pack = 'vi.tzf'): Promise<void> {
  if (!tinyasrCanRun) {
    throw new Error(
      'Trình duyệt này không hỗ trợ bộ nghe cục bộ. Hãy mở bằng HTTPS trên Chrome/Safari/Edge.'
    );
  }
  await checkTinyAsr();
  if (tinyasr.packs.some((p) => p.file === pack) && tinyasr.hasLid) return;
  const inflight = downloadingMap.get(pack);
  if (inflight) return inflight;
  tinyasr.installing = 0;
  tinyasr.installingNote = '';
  const job = ask<AsrStatusResult>({ type: 'download', pack, includeLid: true }, (info) => {
    tinyasr.installing = info.progress;
    if (info.note) tinyasr.installingNote = info.note;
  })
    .then((s) => {
      applyStatus(s);
      void navigator.storage.persist?.();
    })
    .finally(() => {
      tinyasr.installing = null;
      tinyasr.installingNote = '';
      downloadingMap.delete(pack);
    });
  downloadingMap.set(pack, job);
  return job;
}

export async function installTinyAsr(file: File): Promise<void> {
  if (tinyasr.installing !== null) return;
  tinyasr.installing = 0;
  tinyasr.installingNote = 'Đang giải nén...';
  try {
    const s = await ask<AsrStatusResult>({ type: 'install', file }, (info) => {
      tinyasr.installing = info.progress;
    });
    applyStatus(s);
    void navigator.storage.persist?.();
  } finally {
    tinyasr.installing = null;
    tinyasr.installingNote = '';
  }
}

export async function removeTinyAsr(pack?: string): Promise<void> {
  const s = await ask<AsrStatusResult>({ type: 'remove', pack });
  if (!pack) stopWorker();
  applyStatus(s);
}

export const warmTinyAsr = (lang = 'vi'): void =>
  void ask({ type: 'warm', lang }).catch(() => undefined);

// ---- Tải & giải mã tệp âm thanh sang PCM 16 kHz một kênh ----

function isExternalUrl(src: string): boolean {
  if (!src.startsWith('http://') && !src.startsWith('https://')) return false;
  const workerBase = getWorkerBaseUrl();
  if (workerBase && src.startsWith(workerBase)) return false;
  return !src.startsWith(window.location.origin);
}

async function fetchAudioBuffer(src: string): Promise<ArrayBuffer> {
  try {
    const res = await fetch(src);
    if (res.ok) return await res.arrayBuffer();
    if (!isExternalUrl(src)) throw new Error(`Không tải được tin thoại (${res.status})`);
  } catch (err) {
    if (!isExternalUrl(src)) {
      throw new Error((err as Error).message || 'Không tải được tệp tin thoại');
    }
  }
  const proxy = `${getWorkerBaseUrl()}/api/voice/audio?url=${encodeURIComponent(src)}`;
  const res = await fetchWithAuth(proxy);
  if (!res.ok) {
    const msg = await res.json().catch(() => ({ error: '' }));
    throw new Error((msg as { error?: string }).error || 'Không tải được tệp tin thoại');
  }
  return res.arrayBuffer();
}

export async function decodeToPcm16k(buf: ArrayBuffer): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, 48_000);
  const decoded = await ctx.decodeAudioData(buf.slice(0)).catch(() => null);
  if (!decoded) throw new Error('Trình duyệt không giải mã được định dạng âm thanh này');
  const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const out = new OfflineAudioContext(1, frames, TARGET_RATE);
  const src = out.createBufferSource();
  src.buffer = decoded;
  src.connect(out.destination);
  src.start();
  const rendered = await out.startRendering();
  return rendered.getChannelData(0).slice();
}

export async function transcribePcm16k(
  pcm: Float32Array,
  opts?: {
    lang?: string;
    preferredLang?: string;
    context?: string;
    onProgress?: (info: ProgressInfo) => void;
  }
): Promise<TranscriptEntry> {
  const copy = new Float32Array(pcm);
  const res = await ask<TranscriptEntry>(
    {
      type: 'transcribe',
      pcm: copy,
      lang: opts?.lang || 'auto',
      preferredLang: opts?.preferredLang,
      context: opts?.context,
    },
    (info) => {
      if (info.note) {
        tinyasr.installing = info.progress;
        tinyasr.installingNote = info.note;
      } else if (tinyasr.installing !== null && !downloadingMap.size) {
        tinyasr.installing = null;
        tinyasr.installingNote = '';
      }
      opts?.onProgress?.(info);
    },
    [copy.buffer]
  );
  if (!downloadingMap.size) {
    tinyasr.installing = null;
    tinyasr.installingNote = '';
  }
  void checkTinyAsr(true);
  return { text: res.text.trim(), lang: res.lang || 'vi' };
}

export async function transcribeAudioUrl(
  src: string,
  opts?: {
    lang?: string;
    preferredLang?: string;
    context?: string;
    force?: boolean;
    onProgress?: (info: ProgressInfo) => void;
  }
): Promise<TranscriptEntry> {
  const reqLang = opts?.lang || 'auto';
  if (!opts?.force) {
    const cached = getCachedTranscript(src, reqLang);
    if (cached) return cached;
  }
  if (!tinyasrCanRun) {
    throw new Error('Trình duyệt này không hỗ trợ bộ nghe cục bộ.');
  }
  const buf = await fetchAudioBuffer(src);
  const pcm = await decodeToPcm16k(buf);
  const entry = await transcribePcm16k(pcm, {
    lang: reqLang,
    preferredLang: opts?.preferredLang,
    context: opts?.context,
    onProgress: opts?.onProgress,
  });
  if (entry.text) setCachedTranscript(src, entry, reqLang);
  return entry;
}

// ---- Phiên nghe trực tiếp (nói ra chữ & phụ đề cuộc gọi đa ngôn ngữ) ----

export interface LiveSession {
  push: (pcm16k: Float32Array) => void;
  stop: () => Promise<TranscriptEntry>;
  cancel: () => void;
}

export async function openLiveSession(opts: {
  lang?: string;
  preferredLang?: string;
  context?: string;
  onUpdate: (u: LiveUpdate) => void;
}): Promise<LiveSession> {
  if (!tinyasrCanRun) {
    throw new Error('Trình duyệt này không hỗ trợ bộ nghe cục bộ.');
  }
  const targetLang = opts.lang || 'vi';
  if (targetLang === 'vi') await downloadTinyAsr('vi.tzf');
  liveActive = true;
  liveListener = opts.onUpdate;
  await ask<{ lang: string }>({
    type: 'live-start',
    lang: targetLang,
    preferredLang: opts.preferredLang,
    context: opts.context,
  });
  void checkTinyAsr(true);
  let closed = false;
  return {
    push(pcm16k: Float32Array) {
      if (closed || !worker) return;
      const copy = new Float32Array(pcm16k);
      worker.postMessage({ id: 0, type: 'live-audio', pcm: copy } satisfies TinyAsrRequest, [
        copy.buffer,
      ]);
    },
    async stop(): Promise<TranscriptEntry> {
      if (closed) return { text: '', lang: targetLang };
      closed = true;
      try {
        const res = await ask<TranscriptEntry>({ type: 'live-stop' });
        return { text: res.text.trim(), lang: res.lang || targetLang };
      } finally {
        liveActive = false;
        liveListener = null;
        scheduleIdle();
      }
    },
    cancel() {
      if (closed) return;
      closed = true;
      liveActive = false;
      liveListener = null;
      void ask({ type: 'live-stop' }).catch(() => undefined);
      scheduleIdle();
    },
  };
}

/** Mở luồng thu 16 kHz từ một MediaStreamTrack bất kỳ (micro hoặc tiếng cuộc gọi) */
export async function tapAudioTrack(
  track: MediaStreamTrack,
  onChunk: (pcm16k: Float32Array, level: number) => void
): Promise<() => void> {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.resume().catch(() => undefined);
  await ctx.audioWorklet.addModule(workletUrl);
  const src = ctx.createMediaStreamSource(new MediaStream([track]));
  const node = new AudioWorkletNode(ctx, 'asr-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
  node.port.onmessage = (ev: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
    onChunk(new Float32Array(ev.data.pcm), ev.data.level);
  };
  src.connect(node);
  return () => {
    node.port.onmessage = null;
    try {
      src.disconnect();
      node.disconnect();
    } catch {
      // Đã ngắt trước đó
    }
    void ctx.close().catch(() => undefined);
  };
}
