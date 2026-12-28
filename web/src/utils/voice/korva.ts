import { computed, reactive } from 'vue';
import type { KorvaReply, KorvaRequest } from '@/workers/korva';

/** Gọi bộ đọc Korva đang chạy riêng, để khung chat không bị khựng. */
type Ask = KorvaRequest extends infer R
  ? R extends { id: number }
    ? Omit<R, 'id'>
    : never
  : never;

const NAMES: Record<string, string> = {
  bao_kim: 'Bảo Kim',
  khanh_vy: 'Khánh Vy',
  ngoc_huyen: 'Ngọc Huyền',
  phuong_linh: 'Phương Linh',
  quynh_nhu: 'Quỳnh Như',
  gia_bao: 'Gia Bảo',
  hoang_nam: 'Hoàng Nam',
  huu_dat: 'Hữu Đạt',
  quang_huy: 'Quang Huy',
  thanh_phong: 'Thanh Phong',
};
const MEN = ['gia_bao', 'hoang_nam', 'huu_dat', 'quang_huy', 'thanh_phong'];
export const isMan = (voice: string): boolean => MEN.includes(voice);
export const voiceName = (voice: string): string => NAMES[voice] || voice.replace(/_/g, ' ');

/** Bộ đọc chiếm hơn 1 GB bộ nhớ card đồ họa, lâu không dùng thì trả lại */
const IDLE_MS = 5 * 60_000;

export const korva = reactive({
  /** false = chưa xem máy này đã cài chưa */
  checked: false,
  voices: [] as string[],
  /** 0 tới 1 khi đang cài, null = không cài */
  installing: null as number | null,
});
/** Điện thoại không chạy nổi, trang mở bằng http thường thì trình duyệt không cho */
export const korvaCanRun =
  'gpu' in navigator &&
  Boolean(navigator.storage?.getDirectory) &&
  !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
export const korvaReady = computed(() => korvaCanRun && korva.voices.length > 0);

let worker: Worker | null = null;
let count = 0;
let idle = 0;
const waiting = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }
>();

function stop(): void {
  window.clearTimeout(idle);
  worker?.terminate();
  worker = null;
}
function start(): Worker {
  const w = new Worker(new URL('../../workers/korva.ts', import.meta.url), { type: 'module' });
  w.onmessage = (ev: MessageEvent<KorvaReply>) => {
    const r = ev.data;
    const job = waiting.get(r.id);
    if (!job) return;
    if (!r.done) return job.onProgress?.(r.progress);
    waiting.delete(r.id);
    if (!waiting.size) idle = window.setTimeout(stop, IDLE_MS);
    if ('error' in r) job.reject(new Error(r.error));
    else job.resolve(r.result);
  };
  w.onerror = () => {
    stop();
    for (const job of waiting.values()) job.reject(new Error('Bộ giọng vừa bị lỗi, hãy thử lại'));
    waiting.clear();
  };
  return w;
}

function ask<T>(req: Ask, onProgress?: (p: number) => void): Promise<T> {
  window.clearTimeout(idle);
  worker ||= start();
  const id = ++count;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
    worker!.postMessage({ ...req, id });
  });
}

let checking: Promise<void> | null = null;
export function checkKorva(): Promise<void> {
  if (!korvaCanRun) korva.checked = true;
  if (korva.checked) return Promise.resolve();
  checking ||= ask<string[]>({ type: 'voices' })
    .then((list) => void (korva.voices = list))
    .catch(() => undefined)
    .finally(() => (korva.checked = true));
  return checking;
}

export async function installKorva(file: File): Promise<void> {
  if (korva.installing !== null) return;
  korva.installing = 0;
  korva.voices = [];
  try {
    korva.voices = await ask<string[]>({ type: 'install', file }, (p) => (korva.installing = p));
    // Trình duyệt đừng tự xóa khi ổ đĩa đầy
    void navigator.storage.persist?.();
  } finally {
    korva.installing = null;
  }
}

export async function removeKorva(): Promise<void> {
  await ask({ type: 'remove' });
  stop();
  korva.voices = [];
}

/** Nạp sẵn lúc mở bảng, bấm nghe thử là có liền */
export const warmKorva = (): void => void ask({ type: 'warm' }).catch(() => undefined);

export const speak = (
  text: string,
  voice: string,
  speed: number
): Promise<{ pcm: Float32Array<ArrayBuffer>; rate: number }> =>
  ask({ type: 'speak', text, voice, speed });
