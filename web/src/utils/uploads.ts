import { reactive } from 'vue';
import { buildUploadedMediaUrl, getAuthIdToken, getWorkerBaseUrl } from '@/config/firebase';
import type { MediaAttachment } from '@/types';
import { directBroken, viaDirect } from '@/utils/direct';
import { createLimiter } from '@/utils/outgoing';
import { canShrink, shrinkPhoto } from '@/utils/shrinkPhoto';
import type { VoiceClip } from '@/utils/voice/clip';

/** Tải tệp lên điện thoại ở dưới nền, bắt đầu ngay lúc chọn tệp. */
export interface UploadState {
  phase: 'up' | 'done' | 'failed';
  /** 0 tới 1 */
  sent: number;
  error: string;
  /** Ảnh này thu nhỏ được nên có nút chọn gửi ảnh gốc */
  shrinkable: boolean;
  original: boolean;
}

interface Job {
  file: File;
  preview: string;
  abort: AbortController;
  done: Promise<MediaAttachment>;
}

const TEMP_PREFIX = 'tai-';
export const uploads = reactive(new Map<string, UploadState>());
const jobs = new Map<string, Job>();
/** Nhiều tệp tải cùng lúc quá thì tệp nào cũng chậm */
const slot = createLimiter(3);
let count = 0;

const kindOf = (mime: string): MediaAttachment['kind'] =>
  mime.startsWith('image/') ? 'photo' : mime.startsWith('video/') ? 'video' : 'document';

function post(
  url: string,
  token: string,
  file: File,
  signal: AbortSignal,
  onProgress: (sent: number) => void
): Promise<{ status: number; data: { attachments?: MediaAttachment[]; error?: string } | null }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('files', file);
    // fetch chưa cho biết đã tải lên bao nhiêu
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // Không phải worker trả lời
      }
      resolve({ status: xhr.status, data });
    };
    xhr.onerror = () => reject(new Error('Mất kết nối khi đang tải lên'));
    xhr.onabort = () => reject(new Error('Đã bỏ tệp này'));
    signal.addEventListener('abort', () => xhr.abort());
    xhr.send(form);
  });
}

async function upload(
  file: File,
  signal: AbortSignal,
  onProgress: (sent: number) => void
): Promise<MediaAttachment> {
  const url = `${getWorkerBaseUrl()}/api/media/upload`;
  const send = async (to: string) => {
    const res = await post(to, await getAuthIdToken(), file, signal, onProgress);
    return res.status === 401
      ? post(to, await getAuthIdToken(true), file, signal, onProgress)
      : res;
  };
  const fast = await viaDirect(url);
  const { status, data } = await send(fast).catch((err) => {
    if (fast === url || signal.aborted) throw err;
    directBroken();
    return send(url);
  });
  const done = data?.attachments?.[0];
  if (!done) throw new Error(data?.error || `Tải lên thất bại (HTTP ${status})`);
  return done;
}

function begin(id: string): Promise<MediaAttachment> {
  const job = jobs.get(id)!;
  const state = uploads.get(id)!;
  job.abort.abort();
  const abort = new AbortController();
  job.abort = abort;
  Object.assign(state, { phase: 'up', sent: 0, error: '' });
  const done = slot(async () => {
    if (abort.signal.aborted) throw new Error('Đã bỏ tệp này');
    const file = state.original ? job.file : await shrinkPhoto(job.file);
    return upload(file, abort.signal, (sent) => {
      if (job.abort === abort) state.sent = sent;
    });
  });
  job.done = done;
  done.then(
    () => job.abort === abort && Object.assign(state, { phase: 'done', sent: 1 }),
    (err: Error) =>
      job.abort === abort && Object.assign(state, { phase: 'failed', error: err.message })
  );
  return done;
}

/** Trả về ngay để hiện lên, tệp tải tiếp ở dưới nền */
export function startUploads(files: File[]): MediaAttachment[] {
  return files.map((file) => {
    const id = `${TEMP_PREFIX}${Date.now()}-${++count}`;
    jobs.set(id, {
      file,
      preview: URL.createObjectURL(file),
      abort: new AbortController(),
      done: Promise.reject(new Error('Chưa tải')),
    });
    jobs.get(id)!.done.catch(() => undefined);
    uploads.set(id, {
      phase: 'up',
      sent: 0,
      error: '',
      shrinkable: canShrink(file),
      original: false,
    });
    void begin(id).catch(() => undefined);
    return {
      id,
      filename: '',
      originalName: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      kind: kindOf(file.type),
      spoiler: false,
    };
  });
}

export const startVoice = ({ file, ms, wave }: VoiceClip): MediaAttachment => ({
  ...startUploads([file])[0],
  voice: { ms, wave },
});

/** Chờ tệp tải xong. Lần trước lỗi thì tải lại. */
export async function uploaded(att: MediaAttachment): Promise<MediaAttachment> {
  const job = jobs.get(att.id);
  if (!job) return att;
  const done = await (uploads.get(att.id)?.phase === 'failed' ? begin(att.id) : job.done);
  return { ...done, spoiler: att.spoiler, ...(att.voice ? { voice: att.voice } : {}) };
}

export const retryUpload = (id: string): void => void begin(id).catch(() => undefined);

export function setOriginal(id: string, original: boolean): void {
  const state = uploads.get(id);
  if (!state || state.original === original) return;
  state.original = original;
  retryUpload(id);
}

/** Bỏ tệp chưa gửi */
export function dropUpload(id: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.abort.abort();
  URL.revokeObjectURL(job.preview);
  jobs.delete(id);
  uploads.delete(id);
}

/** Ảnh xem trước: bản trên máy này nếu có, không thì bản đã tải lên điện thoại */
export const previewUrl = (att: MediaAttachment, idToken: string): string =>
  jobs.get(att.id)?.preview || buildUploadedMediaUrl(att.filename, idToken);
