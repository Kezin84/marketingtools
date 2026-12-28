import { callWorker, WorkerOutdatedError } from '@/utils/facebookApi';

let known: Promise<unknown> | null = null;

/** Gói cũ trên điện thoại không biết tin thoại, gửi là thành tệp đính kèm nên phải chặn trước */
export async function needVoicePackage(): Promise<void> {
  known ||= callWorker('voice/ready');
  try {
    await known;
  } catch (err) {
    known = null;
    throw err instanceof WorkerOutdatedError
      ? new Error('Cần cài gói mới trên điện thoại mới gửi được ghi âm')
      : err;
  }
}
