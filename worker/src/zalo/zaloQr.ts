import crypto from 'node:crypto';
import { LoginQRCallbackEventType, type LoginQRCallbackEvent } from 'zca-js';
import {
  createZaloClient,
  DEFAULT_USER_AGENT,
  readSession,
  requireRecord,
  saveSession,
  ZaloNetworkError,
  type ZaloAccountView,
} from './zaloAccounts';

/**
 * Đăng nhập bằng mã QR như Zalo Web: worker xin mã, web hiện mã, người dùng quét bằng app Zalo.
 * Mỗi lúc chỉ có một mã, xin mã mới thì mã cũ bị hủy.
 */
type QrStatus = 'waiting' | 'scanned' | 'done' | 'expired' | 'declined' | 'failed';

interface QrJob {
  id: string;
  /** Ảnh PNG dạng base64 */
  image: string;
  status: QrStatus;
  expiresAt: number;
  scannedBy: string;
  error: string;
  account: ZaloAccountView | null;
  /** Người dùng đã bỏ mã này: không lưu nick nữa dù quét xong */
  cancelled: boolean;
  abort: () => void;
}

export interface ZaloQrView {
  job: string;
  status: QrStatus;
  scannedBy: string;
  secondsLeft: number;
  error: string;
  account: ZaloAccountView | null;
}

/** Thư viện tự hủy mã sau 100 giây */
const QR_LIFE_MS = 100_000;

let current: QrJob | null = null;

function toView(job: QrJob): ZaloQrView {
  return {
    job: job.id,
    status: job.status,
    scannedBy: job.scannedBy,
    secondsLeft: Math.max(0, Math.ceil((job.expiresAt - Date.now()) / 1000)),
    error: job.error,
    account: job.account,
  };
}

async function run(
  job: QrJob,
  note: string,
  target: ReturnType<typeof requireRecord> | undefined,
  onImage: () => void
) {
  const userAgent = target?.userAgent || DEFAULT_USER_AGENT;
  let imei = '';
  const api = await createZaloClient().loginQR(
    { userAgent, language: 'vi' },
    (event: LoginQRCallbackEvent) => {
      switch (event.type) {
        case LoginQRCallbackEventType.QRCodeGenerated:
          job.abort = () => void event.actions.abort();
          if (job.cancelled) return job.abort();
          job.image = event.data.image;
          job.expiresAt = Date.now() + QR_LIFE_MS;
          return onImage();
        case LoginQRCallbackEventType.QRCodeScanned:
          job.status = 'scanned';
          job.scannedBy = event.data.display_name || '';
          return;
        case LoginQRCallbackEventType.QRCodeExpired:
          job.status = 'expired';
          return;
        case LoginQRCallbackEventType.QRCodeDeclined:
          job.status = 'declined';
          // Thư viện không tự kết thúc khi bị từ chối
          return void event.actions.abort();
        case LoginQRCallbackEventType.GotLoginInfo:
          imei = event.data.imei;
      }
    }
  );
  const session = await readSession(api);
  if (job.cancelled) return;
  job.account = saveSession(api, session, { cookies: session.cookies, imei, userAgent }, note, target);
  job.status = 'done';
}

export async function startZaloQr(targetId: string, note: string): Promise<ZaloQrView & { image: string }> {
  const target = targetId ? requireRecord(targetId) : undefined;
  if (current) cancelZaloQr(current.id);
  const job: QrJob = {
    id: crypto.randomUUID(),
    image: '',
    status: 'waiting',
    expiresAt: Date.now() + QR_LIFE_MS,
    scannedBy: '',
    error: '',
    account: null,
    cancelled: false,
    abort: () => undefined,
  };
  current = job;

  await new Promise<void>((resolve, reject) => {
    run(job, note, target, resolve).catch((err: Error) => {
      if (job.cancelled) return reject(new Error('Mã này đã bị hủy'));
      if (job.status === 'waiting' || job.status === 'scanned') {
        console.warn('[zalo] Đăng nhập QR lỗi:', err.message.split('\n')[0]);
        const wrongAccount = err.message.startsWith('Đây là nick khác');
        job.error =
          err instanceof ZaloNetworkError || wrongAccount
            ? err.message
            : 'Zalo không hoàn tất đăng nhập, hãy lấy mã mới';
        job.status = 'failed';
      }
      // Đã hiện mã rồi thì lời hứa này xong từ trước, web xem kết quả qua zaloQrStatus
      reject(new Error(job.image ? job.error : 'Chưa lấy được mã QR từ Zalo, thử lại sau ít phút'));
    });
  });
  return { ...toView(job), image: job.image };
}

export function zaloQrStatus(id: string): ZaloQrView {
  if (!current || current.id !== id) throw new Error('Mã này không còn dùng được, hãy lấy mã mới');
  return toView(current);
}

export function cancelZaloQr(id: string): void {
  if (!current || current.id !== id) return;
  current.cancelled = true;
  current.abort();
  current = null;
}
